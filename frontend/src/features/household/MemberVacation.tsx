/**
 * Per-member vacation control for the household members list.
 *
 * Shows the member's vacation window when one exists (active or upcoming)
 * with a cancel action, otherwise a "Set vacation" toggle that expands an
 * inline date-range + covered-by form. Visibility mirrors the API rules:
 * you can manage your own window; admins can manage anyone's.
 *
 * Data: one `['tasks', hh, 'vacations']` query shared by every row (same
 * key → a single fetch), mutations invalidate it plus the task lists so
 * "Covering for X" badges refresh immediately.
 */
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { taskService, VacationWindow } from '@/services/taskService';
import { HouseholdMember } from '@/services/householdService';
import { Button } from '@/components/Button';
import { Alert } from '@/components/Alert';
import { getErrorMessage } from '@/services/api';
import { toast } from '@/store/toastStore';
import { useConfirmAction } from '@/hooks/useConfirmAction';
// Local-timezone day boundaries, shared with the sitter-link form.
import { toStartOfDayIso, toEndOfDayIso } from './localDates';
import { TripSitterOffer } from './TripSitterOffer';

interface MemberVacationProps {
  householdId: string;
  member: HouseholdMember;
  members: HouseholdMember[];
  /** Caller may manage this member's window (self or admin). */
  canManage: boolean;
  window: VacationWindow | undefined;
}

export function MemberVacation({
  householdId,
  member,
  members,
  canManage,
  window: vacationWindow,
}: MemberVacationProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  // Opening the form replaces the button that was pressed, and closing it puts
  // the button back. Neither moved focus, so a keyboard user who pressed "Set
  // vacation" was left on nothing, at the top of the tab order, with the form
  // somewhere below (WCAG 2.4.3). Focus now follows: into the first field on
  // open, back to the button on cancel.
  const startDateRef = useRef<HTMLInputElement>(null);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusOnClose = useRef(false);
  useEffect(() => {
    if (formOpen) {
      startDateRef.current?.focus();
    } else if (returnFocusOnClose.current) {
      returnFocusOnClose.current = false;
      openButtonRef.current?.focus();
    }
  }, [formOpen]);
  const coverOptions = members.filter((m) => m.userId !== member.userId);
  const [coveredBy, setCoveredBy] = useState(coverOptions[0]?.userId ?? '');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const invalidate = () => {
    // Vacations + task lists (the "Covering for X" badges live on tasks).
    queryClient.invalidateQueries({ queryKey: ['tasks', householdId] });
  };

  const setMutation = useMutation({
    mutationFn: () =>
      taskService.setVacation({
        userId: member.userId,
        coveredBy,
        startDate: toStartOfDayIso(startDate),
        endDate: toEndOfDayIso(endDate),
      }),
    onSuccess: () => {
      invalidate();
      setFormOpen(false);
    },
    // Without this a rejected setVacation (e.g. endDate before startDate, or a
    // non-admin setting cover for someone else → 403) failed silently: the form
    // just stayed open with no feedback. Mirror cancelMutation's toast.
    onError: (err) => toast.error(getErrorMessage(err)),
  });

  const cancelMutation = useMutation({
    mutationFn: () => taskService.cancelVacation(member.userId),
    onSuccess: invalidate,
    onError: (err) => toast.error(getErrorMessage(err)),
  });

  const { ask: askToCancel, dialog: cancelDialog } = useConfirmAction();

  if (vacationWindow) {
    const nowIso = new Date().toISOString();
    const upcoming = vacationWindow.startDate > nowIso;
    const endLabel = new Date(vacationWindow.endDate).toLocaleDateString();
    const startLabel = new Date(vacationWindow.startDate).toLocaleDateString();
    return (
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center rounded-full bg-accent-50 px-2 py-0.5 text-xs font-medium text-accent-800 ring-1 ring-accent-300/70">
          {upcoming
            ? t('household.vacation.startsOn', { date: startLabel })
            : t('household.vacation.onVacationUntil', { date: endLabel })}
          {vacationWindow.coveredByName && (
            <>
              {' · '}
              {t('household.vacation.coveredByName', { name: vacationWindow.coveredByName })}
            </>
          )}
        </span>
        {canManage && (
          <button
            type="button"
            onClick={() =>
              askToCancel({
                title: t('household.vacation.cancelConfirmTitle', { name: member.name }),
                message: upcoming
                  ? t('household.vacation.cancelConfirmUpcoming', { name: member.name })
                  : t('household.vacation.cancelConfirmActive', { name: member.name }),
                confirmLabel: t('household.vacation.cancelWindow'),
                // Not "Cancel": beside "Cancel vacation" it would say the opposite.
                cancelLabel: t('household.vacation.cancelConfirmKeep'),
                action: () => cancelMutation.mutateAsync(),
              })
            }
            disabled={cancelMutation.isPending}
            className="inline-flex min-h-touch items-center text-xs font-medium text-accent-700 hover:underline disabled:opacity-50"
          >
            {t('household.vacation.cancelWindow')}
          </button>
        )}
        {cancelDialog}
      </div>
    );
  }

  if (!canManage) return null;

  if (!formOpen) {
    return (
      <button
        ref={openButtonRef}
        type="button"
        onClick={() => setFormOpen(true)}
        className="mt-1 inline-flex min-h-touch items-center text-xs font-medium text-primary-700 hover:underline"
      >
        {t('household.vacation.setVacation')}
      </button>
    );
  }

  if (coverOptions.length === 0) {
    return <p className="mt-1 text-xs text-gray-600">{t('household.vacation.noCoverOptions')}</p>;
  }

  return (
    <>
      <form
        className="mt-2 space-y-2 rounded-md border border-primary-100 bg-primary-50/50 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!coveredBy || !startDate || !endDate) return;
          setMutation.mutate();
        }}
      >
        <p className="text-xs text-gray-600">{t('household.vacation.description')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block text-xs font-medium text-gray-700">
            {t('household.vacation.startDateLabel')}
            <input
              ref={startDateRef}
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="input mt-1 block text-sm"
            />
          </label>
          <label className="block text-xs font-medium text-gray-700">
            {t('household.vacation.endDateLabel')}
            <input
              type="date"
              required
              value={endDate}
              min={startDate || undefined}
              onChange={(e) => setEndDate(e.target.value)}
              className="input mt-1 block text-sm"
            />
          </label>
          <label className="block text-xs font-medium text-gray-700">
            {t('household.vacation.coveredByLabel')}
            <select
              value={coveredBy}
              onChange={(e) => setCoveredBy(e.target.value)}
              className="input mt-1 block text-sm"
            >
              {coverOptions.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex gap-2">
          <Button
            type="submit"
            size="sm"
            isLoading={setMutation.isPending}
            disabled={!coveredBy || !startDate || !endDate}
          >
            {t('household.vacation.save')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              returnFocusOnClose.current = true;
              setFormOpen(false);
            }}
          >
            {t('common.cancel')}
          </Button>
        </div>
        {setMutation.isError && <Alert variant="error">{getErrorMessage(setMutation.error)}</Alert>}
      </form>
      {/* The moment of intent: a dated trip has just been typed. #480 */}
      <TripSitterOffer householdId={householdId} startDate={startDate} endDate={endDate} />
    </>
  );
}
