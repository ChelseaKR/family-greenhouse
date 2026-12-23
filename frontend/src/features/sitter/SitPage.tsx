import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Trans, useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { PublicShell } from '@/components/PublicShell';
import { Alert } from '@/components/Alert';
import { Button } from '@/components/Button';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { useMetaTags } from '@/hooks/useMetaTags';
import { sitterService, SitterLinkInactiveError, type SitterTask } from '@/services/sitterService';
import { SitterPhotoBack } from './SitterPhotoBack';
import { formatDate } from '@/i18n/format';
import { dueDayOffset } from '@/utils/date';
import { MapPinIcon } from '@heroicons/react/24/outline';

/**
 * Public, no-account plant-sitting page. A household member shares a
 * time-boxed link before they travel; the sitter opens /sit/{token}, sees the
 * household's due tasks ("Water the Monstera"), and taps Done — without ever
 * creating an account or joining the household.
 *
 * Auth-free by design: it talks to the public GET /sitter/{token} +
 * POST /sitter/{token}/tasks/{taskId}/complete endpoints via the bare-fetch
 * sitterService (no axios interceptors), exactly like the pet-safe page. The
 * endpoints expose no member identity, climate location, or private notes.
 * The current space and short placement note are included as care directions.
 * An expired/revoked link shows a friendly message, not a raw error.
 */

/** Turn a task type + plant name into a warm, plain instruction. */
function instructionFor(task: SitterTask, t: TFunction): string {
  const plant = task.plantName;
  // A task with no plant name gets its own whole sentence ("Riega tu planta"),
  // not the named template with a stand-in dropped in: Spanish would read
  // "Riega la tu planta", and English "Water the this plant". So it reads
  // "Riega tu planta" / "Water your plant".
  if (!plant) {
    switch (task.taskType) {
      case 'water':
      case 'fertilize':
      case 'prune':
      case 'repot':
        return t(`sitter.page.noPlantInstruction.${task.taskType}`);
      default:
        return t('sitter.page.noPlantInstruction.other', { task: task.taskType });
    }
  }
  switch (task.taskType) {
    case 'water':
      return t('caretaker.page.instructionWater', { plant });
    case 'fertilize':
      return t('caretaker.page.instructionFeed', { plant });
    case 'prune':
      return t('caretaker.page.instructionPrune', { plant });
    case 'repot':
      return t('caretaker.page.instructionRepot', { plant });
    default:
      // Custom task types come through as free text — show them as-is.
      return t('caretaker.page.instructionOther', { task: task.taskType, plant });
  }
}

/**
 * The task's day, read the way every signed-in page reads it: by the calendar
 * day in this browser's zone (`dueDayOffset`), not by the API's `overdue`
 * flag. That flag is the instant rule, so a task due at 09:00 came back
 * "overdue" from 09:01 and this page called the household's due-today work
 * "Overdue" every afternoon. `null` (an unreadable date) shows no label rather
 * than a guessed one.
 */
function dueLabel(days: number | null, t: TFunction): string | null {
  if (days === null) return null;
  if (days < 0) return t('caretaker.page.overdue');
  if (days === 0) return t('caretaker.page.dueToday');
  if (days === 1) return t('caretaker.page.dueTomorrow');
  return t('caretaker.page.dueInDays', { count: days });
}

/**
 * The one way off this page to the product, tagged so docs/analytics.md can
 * read whether sitters ever follow it. Fixed text: nothing here may be built
 * from the token. `gaPageLocation` keeps `utm_*`, and scrubs the token from
 * this page's own address and from the referrer the click reports.
 */
const SITTER_FOOTER_HREF = '/?utm_source=sitter_link&utm_medium=referral';

export function SitPage() {
  const { token = '' } = useParams<{ token: string }>();
  const { t } = useTranslation();

  useMetaTags({
    title: t('sitter.page.metaTitle'),
    description: t('sitter.page.metaDescription'),
  });

  const [label, setLabel] = useState<string | null>(null);
  // The end of the coverage window. The API has always returned it; nothing
  // showed it, so a sitter had no way to know how long they were on the hook
  // — or that their access stops on its own.
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [tasks, setTasks] = useState<SitterTask[]>([]);
  // Whether this household's plan includes the printable handoff brief. Only
  // a settled `true` offers the link — an older backend that omits the field,
  // or a plan without it, must not send the sitter to a page that 404s.
  const [briefAvailable, setBriefAvailable] = useState(false);
  // Bumped by "Try again". The link opens inside the iPhone app, which has no
  // reload button, so a failed load needs its own way out.
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'inactive' | 'error'>('loading');
  // taskIds currently being completed (optimistic in-flight), and ones done.
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<Set<string>>(new Set());
  // What the live region says when a row disappears, and where focus goes.
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  // A Done that did not save. It used to fail in silence: the spinner
  // stopped, the row stayed, and the sitter could not tell whether the
  // household saw it.
  const [actionError, setActionError] = useState<string | null>(null);
  const [justCompleted, setJustCompleted] = useState<{ taskId: string; seq: number } | null>(null);
  const completionSeq = useRef(0);
  const doneButtons = useRef(new Map<string, HTMLButtonElement>());
  const summaryRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    sitterService
      .getView(token, controller.signal)
      .then((view) => {
        setLabel(view.label);
        setExpiresAt(view.expiresAt);
        setTasks(view.tasks);
        setBriefAvailable(view.briefAvailable === true);
        setStatus('ready');
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setStatus(err instanceof SitterLinkInactiveError ? 'inactive' : 'error');
      });
    return () => controller.abort();
  }, [token, attempt]);

  const handleComplete = useCallback(
    async (taskId: string) => {
      // Optimistic: mark pending immediately; revert on failure.
      setActionError(null);
      setPending((p) => new Set(p).add(taskId));
      try {
        const task = tasks.find((candidate) => candidate.taskId === taskId);
        if (!task) return;
        await sitterService.completeTask(token, taskId, task.dueDate);
        setDone((d) => new Set(d).add(taskId));
        // The row this sitter just used is about to be removed. Two things
        // vanish with it, and both have to be replaced explicitly: the words
        // (a live region announces insertions, never removals, so a deleted
        // row says nothing at all) and the focus (the removed <li> held it, so
        // it falls to <body> and the next Done button is a full page of Tab
        // presses away). This page IS that one interaction, for a guest with
        // no account to fall back on.
        setStatusMessage(
          t('sitter.markedDone', { plant: task.plantName || instructionFor(task, t) })
        );
        setJustCompleted({ taskId, seq: completionSeq.current++ });
      } catch (err) {
        if (err instanceof SitterLinkInactiveError) {
          // The window closed while the page was open — fall back to the
          // friendly inactive screen rather than leaving a stuck button.
          setStatus('inactive');
          return;
        }
        // Otherwise leave the task actionable so the sitter can retry, and
        // say so: nothing was saved.
        setActionError(t('sitter.completeFailed'));
      } finally {
        setPending((p) => {
          const next = new Set(p);
          next.delete(taskId);
          return next;
        });
      }
    },
    [t, tasks, token]
  );

  // Move focus to the next task's Done button once the completed row is gone
  // — or to the closing summary when that was the last one. Runs after the
  // render that removed the row, which is why it is keyed on a counter rather
  // than on the task id: completing, retrying and completing again must both
  // move focus.
  useEffect(() => {
    if (!justCompleted) return;
    const order = tasks.map((task) => task.taskId);
    const from = order.indexOf(justCompleted.taskId);
    const nextId =
      order.slice(from + 1).find((id) => !done.has(id)) ??
      order.find((id) => !done.has(id)) ??
      null;
    const target = nextId ? doneButtons.current.get(nextId) : summaryRef.current;
    target?.focus();
  }, [done, justCompleted, tasks]);

  const now = new Date();
  const remaining = tasks.filter((t) => !done.has(t.taskId));
  const allDone = status === 'ready' && remaining.length === 0;
  // Same distinction the caretaker page draws (#604): an empty list on arrival
  // is not a sitter who looked after every plant, and telling them it is takes
  // credit for work nobody did on a page they cannot check against.
  const finishedSomething = done.size > 0;

  return (
    <PublicShell width="article" plainHeader>
      {status === 'loading' && (
        <div className="flex min-h-[40vh] items-center justify-center" role="status">
          <LoadingSpinner size="lg" />
          <span className="sr-only">{t('sitter.page.loading')}</span>
        </div>
      )}

      {status === 'inactive' && (
        <div className="mt-8">
          <Alert variant="info" title={t('sitter.page.inactiveTitle')}>
            {t('sitter.page.inactiveBody')}
          </Alert>
        </div>
      )}

      {status === 'error' && (
        <div className="mt-8">
          <Alert variant="error" title={t('common.error')}>
            {t('sitter.page.loadFailed')}
          </Alert>
          <Button className="mt-4" onClick={() => setAttempt((n) => n + 1)}>
            {t('common.retry')}
          </Button>
        </div>
      )}

      {status === 'ready' && (
        <>
          <h1 className="font-serif text-3xl tracking-tight text-ink sm:text-4xl">
            {label ? t('sitter.page.heading', { label }) : t('sitter.page.headingNoLabel')}
          </h1>
          <p className="mt-3 text-base text-gray-600">
            <Trans i18nKey="sitter.page.intro" components={{ strong: <strong /> }} />
          </p>
          {expiresAt && (
            <p className="mt-2 text-sm text-gray-600">
              {t('sitter.coveringUntil', { date: formatDate(expiresAt) })}
            </p>
          )}
          {briefAvailable && (
            <p className="mt-2 text-sm">
              <Link
                to={`/sit/${token}/brief`}
                className="text-primary-700 underline hover:text-primary-800"
              >
                {t('sitter.openBrief')}
              </Link>
            </p>
          )}

          {/* Live region announces completions to screen readers. The Alert
              passes live="off" so its own role="status" does not nest a polite
              region inside this one; the wrapper is what should speak, because
              finishing the last task is a single change to this region. */}
          <div className="mt-10 space-y-3" aria-live="polite">
            {/* Inserted, not toggled: this region reports additions, so the
                sentence about the row that just left has to arrive as new
                content. Plain <p>, no role — a second live region nested in
                this one is the defect #531 fixed. */}
            {statusMessage && <p className="sr-only">{statusMessage}</p>}
            {actionError && (
              <Alert variant="error" live="off">
                {actionError}
              </Alert>
            )}
            {allDone ? (
              <div ref={summaryRef} tabIndex={-1} className="focus:outline-hidden">
                {finishedSomething ? (
                  <Alert variant="success" title={t('sitter.allDoneTitle')} live="off">
                    {t('sitter.allDoneBody')}
                  </Alert>
                ) : (
                  <Alert variant="info" title={t('sitter.nothingDueTitle')} live="off">
                    {t('sitter.nothingDueBody')}
                  </Alert>
                )}
              </div>
            ) : (
              <ul className="space-y-3">
                {remaining.map((task) => {
                  const isPending = pending.has(task.taskId);
                  const location = [task.spaceName, task.placementNote].filter(Boolean).join(' · ');
                  const days = dueDayOffset(task.dueDate, now);
                  const label = dueLabel(days, t);
                  return (
                    <li
                      key={task.taskId}
                      className="flex items-center justify-between gap-4 rounded-xl border border-primary-100/80 bg-white p-4 shadow-journal"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-gray-900">{instructionFor(task, t)}</p>
                        {location && (
                          <p className="mt-1 flex items-start gap-1 text-sm text-primary-800">
                            <MapPinIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>{location}</span>
                          </p>
                        )}
                        {label && (
                          <p
                            className={
                              'mt-0.5 text-sm ' +
                              (days !== null && days < 0 ? 'text-amber-700' : 'text-gray-600')
                            }
                          >
                            {label}
                          </p>
                        )}
                      </div>
                      <Button
                        ref={(node) => {
                          if (node) doneButtons.current.set(task.taskId, node);
                          else doneButtons.current.delete(task.taskId);
                        }}
                        variant="primary"
                        size="sm"
                        isLoading={isPending}
                        onClick={() => handleComplete(task.taskId)}
                        aria-label={t('caretaker.page.doneAria', { task: instructionFor(task, t) })}
                      >
                        {t('common.done')}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Photo-back: the sitter can send a picture home. Hidden entirely
              when the household's plan doesn't include the Away Kit. */}
          <SitterPhotoBack
            token={token}
            tasks={tasks}
            onLinkInactive={() => setStatus('inactive')}
          />

          <p className="mt-10 text-sm text-gray-600">
            <Trans
              i18nKey="sitter.page.footer"
              components={{
                appLink: (
                  <Link
                    to={SITTER_FOOTER_HREF}
                    className="text-primary-700 underline hover:text-primary-800"
                  />
                ),
              }}
            />
          </p>
        </>
      )}
    </PublicShell>
  );
}
