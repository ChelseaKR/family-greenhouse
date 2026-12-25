import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpOnSquareIcon,
  ClipboardDocumentIcon,
  KeyIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';
import { isNativeApp } from '@/lib/platform';
import { PAID_PLANS_PAUSED_ON_WEB } from '@/config/commercialStatus';
import { shareLinkNatively } from '@/services/nativeShare';
import { householdService, type CreatedSitterLink } from '@/services/householdService';
import { billingService, effectivePlanId } from '@/services/billingService';
import { Card, CardHeader } from '@/components/Card';
import { Button } from '@/components/Button';
import { Input } from '@/components/Input';
import { Alert } from '@/components/Alert';
import { getErrorMessage } from '@/services/api';
import { formatDate } from '@/i18n/format';
import { useAuthStore } from '@/store/authStore';
import { useIsHouseholdAdmin } from '@/hooks/useActiveHouseholdRole';
import { useConfirmAction } from '@/hooks/useConfirmAction';
import {
  endingSoonNextStep,
  formatSitterLinkEnd,
  groupSitterLinks,
  isSitterLinkEndingSoon,
  sitterLinkState,
} from './sitterLinkState';
import { SitterGapPrompt } from './SitterGapPrompt';
import { GoingAwayOffer, type GoingAwayReason } from './GoingAwayOffer';
import { SITTER_LINK_MAX_DAYS_CEILING, sitterLinkLimitsFor } from './sitterPlanLimits';
import { toStartOfDayIso, todayLocalDateValue } from './localDates';
import { CHANGE_PLAN_ROUTE } from '@/features/billing/changePlanLink';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * UI for ANY household member to create, copy, and revoke no-account
 * plant-sitter links (ADR 0015 — the traveller is rarely the admin). The
 * revocation model is visible here: an admin may revoke every link, a member
 * only the ones they created, and a link someone else made says who made it.
 * Mirrors the invite-link pattern: the secret token/URL is shown exactly once
 * (right after creation) and never again — the list only shows the link's
 * window + status, so a leaked screenshot of the management page can't be used
 * to access the household. Revoking flips a link to inactive immediately.
 *
 * The window is the whole security model of a sitter link, so this screen
 * treats it as first-class: a link can be scheduled to open on the day the
 * trip starts (the API has always accepted `startsAt`; nothing used to send
 * it, so every link went live the moment it was created), and the list
 * reports each link's real state rather than its revocation flag — see
 * ./sitterLinkState.
 */
interface SitterLinksCardProps {
  householdId: string;
  /** Household roster, used only to name who created a link. */
  members?: ReadonlyArray<{ userId: string; name: string }>;
  /**
   * The household arrived from the dashboard's "Going away soon?" card, so a
   * free household is shown what Garden adds for a trip before it starts the
   * form (see GoingAwayOffer). The free form stays right below it.
   */
  showAwayOffer?: boolean;
  /**
   * The household's IANA zone (ADR 0025), used to say when a link that is
   * ending soon stops working. Unset falls back to this device's zone; the
   * zone name is printed either way.
   */
  timeZone?: string | null;
}

export function SitterLinksCard({
  householdId,
  members = [],
  showAwayOffer = false,
  timeZone = null,
}: SitterLinksCardProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const myUserId = useAuthStore((s) => s.user?.id ?? null);
  const isAdmin = useIsHouseholdAdmin();
  const creatorName = (userId: string): string =>
    members.find((m) => m.userId === userId)?.name ?? t('household.sitterLinks.anotherMember');
  const [created, setCreated] = useState<CreatedSitterLink | null>(null);
  const [copied, setCopied] = useState(false);
  // In the native shells the link goes out through the share sheet.
  const native = isNativeApp();
  const [copyError, setCopyError] = useState(false);
  // Default the window to two weeks out — a typical trip length. Until the
  // member edits it, the default bends to the plan's cap (see `shownDays`).
  const [days, setDays] = useState('14');
  const [daysTouched, setDaysTouched] = useState(false);
  const [startDate, setStartDate] = useState('');
  // The ending-soon "start the new link that day" button fills this field
  // further down the card; focus moves to it so the change is seen and heard.
  const startDateRef = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState('');

  const linksQuery = useQuery({
    queryKey: ['sitter-links', householdId],
    queryFn: () => householdService.listSitterLinks(householdId),
  });

  // The plan sets the longest window and how many links may be live (ADR
  // 0015). Read it so the wall the traveller hits reads as an upgrade prompt
  // while they type, not as a refusal after submitting. An unsettled or
  // failed read is shown as unknown — never assumed to be the free tier, and
  // never presented as unlimited. The backend enforces the cap regardless.
  const subscriptionQuery = useQuery({
    queryKey: ['subscription', householdId],
    queryFn: billingService.getCurrentSubscription,
    staleTime: 60_000,
  });
  const limits = subscriptionQuery.isSuccess
    ? sitterLinkLimitsFor(effectivePlanId(subscriptionQuery.data))
    : null;
  const maxDays = limits?.maxDays ?? SITTER_LINK_MAX_DAYS_CEILING;
  const shownDays =
    !daysTouched && limits && (parseInt(days, 10) || 0) > limits.maxDays
      ? String(limits.maxDays)
      : days;
  const lengthHelp = limits
    ? t('household.sitterLinks.lengthHelpPlan', { days: limits.maxDays })
    : subscriptionQuery.isError
      ? t('household.sitterLinks.lengthHelpUnknown')
      : t('household.sitterLinks.lengthHelpChecking');

  const createMutation = useMutation({
    mutationFn: () => {
      const n = Math.max(1, Math.min(SITTER_LINK_MAX_DAYS_CEILING, parseInt(shownDays, 10) || 14));
      // The length is counted from the day the sitter takes over, not from
      // "now" — otherwise scheduling a link a week ahead of the trip silently
      // spends a week of its own window before anyone needs it.
      const startsAt = startDate ? toStartOfDayIso(startDate) : undefined;
      const from = startsAt ? Date.parse(startsAt) : Date.now();
      const expiresAt = new Date(from + n * DAY_MS).toISOString();
      return householdService.createSitterLink(householdId, {
        expiresAt,
        startsAt,
        label: label.trim() || undefined,
      });
    },
    onSuccess: (link) => {
      setCreated(link);
      setCopied(false);
      setCopyError(false);
      setLabel('');
      setStartDate('');
      queryClient.invalidateQueries({ queryKey: ['sitter-links', householdId] });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (linkId: string) => householdService.revokeSitterLink(householdId, linkId),
    onSuccess: (_data, linkId) => {
      // A revoked link must not stay on screen as "ready" to share.
      setCreated((current) => (current?.id === linkId ? null : current));
      queryClient.invalidateQueries({ queryKey: ['sitter-links', householdId] });
    },
  });

  const { ask: askToRevoke, dialog: revokeDialog } = useConfirmAction();

  const handleCopy = async () => {
    if (created) {
      if (await shareLinkNatively({ url: created.url, dialogTitle: t('common.shareLink') })) return;
      setCopyError(false);
      try {
        await navigator.clipboard.writeText(created.url);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        setCopyError(true);
      }
    }
  };

  // Real state, not the revocation flag: a row stays `status: 'active'` for
  // days after its window closes (the DynamoDB TTL keeps a three-day buffer
  // and the sweeper lags), and listing those as active told the household a
  // neighbour still had access when they did not.
  const { current: currentLinks, ended: endedLinks } = groupSitterLinks(linksQuery.data ?? []);
  // Live = active or scheduled, the same count the backend gates on. Only a
  // SETTLED links read can say the cap is reached; a failed read cannot.
  const atActiveCap =
    limits !== null && linksQuery.isSuccess && currentLinks.length >= limits.maxActive;

  // The "Going away?" upgrade moment (2026-10-23). At most one at a time, the
  // most specific first: the live-link cap, then a length past the plan's
  // longest link, then plain intent from the dashboard. GoingAwayOffer itself
  // renders only for a household whose tier lacks the Away Kit, so a Garden
  // household over its own 90 days is never offered an upgrade that changes
  // nothing. None of them disables the free link: the length can always be
  // set back to the plan's maximum, from the offer itself.
  // A live link that stops working within 48 hours, mid-trip. The soonest
  // one is named; the next step depends on what the plan allows right now.
  const endingSoon =
    currentLinks
      .filter((link) => isSitterLinkEndingSoon(link))
      .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt))[0] ?? null;
  const endingSoonStep = endingSoon
    ? endingSoonNextStep(linksQuery.isSuccess ? limits : null, currentLinks.length)
    : 'none';

  const typedDays = parseInt(shownDays, 10) || 0;
  const overLength = limits !== null && typedDays > limits.maxDays;
  // When the ending-soon notice is already showing the 'second' offer, the
  // form does not repeat it.
  const awayReason: GoingAwayReason | null = atActiveCap
    ? endingSoonStep === 'upgrade'
      ? null
      : 'second'
    : overLength
      ? 'longer'
      : showAwayOffer
        ? 'entry'
        : null;

  return (
    <Card>
      <CardHeader
        title={t('household.sitterLinks.cardTitle')}
        description={t('household.sitterLinks.cardDescription')}
      />

      {!created && awayReason === 'entry' && (
        <div className="mb-4">
          <GoingAwayOffer householdId={householdId} reason="entry" />
        </div>
      )}

      {!created && endingSoon && (
        <div className="mb-4 space-y-3" data-testid="sitter-link-ending-soon">
          <Alert
            variant="warning"
            title={t('household.sitterLinks.endingSoonTitle', {
              label: endingSoon.label || t('household.sitterLinks.untitled'),
            })}
          >
            <p>
              {t('household.sitterLinks.endingSoonWhen', {
                end: formatSitterLinkEnd(endingSoon.expiresAt, timeZone, i18n.language),
              })}
            </p>
            {endingSoonStep === 'newLink' && (
              <>
                <p className="mt-1">{t('household.sitterLinks.endingSoonNewLink')}</p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="mt-2"
                  onClick={() => {
                    setStartDate(todayLocalDateValue(new Date(endingSoon.expiresAt)));
                    startDateRef.current?.focus();
                  }}
                >
                  {t('household.sitterLinks.endingSoonNewLinkAction')}
                </Button>
              </>
            )}
            {endingSoonStep === 'upgrade' && (
              <p className="mt-1">{t('household.sitterLinks.endingSoonSeedling')}</p>
            )}
          </Alert>
          {endingSoonStep === 'upgrade' && (
            <GoingAwayOffer householdId={householdId} reason="second" />
          )}
        </div>
      )}

      {created ? (
        <div className="space-y-3">
          <Alert variant="success" title={t('household.sitterLinks.readyTitle')}>
            {t('household.sitterLinks.readyBody')}
          </Alert>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="text"
              readOnly
              value={created.url}
              className="input flex-1 bg-gray-50"
              aria-label={t('household.share.sitterLinkLabel')}
            />
            <Button
              variant="secondary"
              onClick={handleCopy}
              leftIcon={
                native ? (
                  <ArrowUpOnSquareIcon className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ClipboardDocumentIcon className="h-4 w-4" aria-hidden="true" />
                )
              }
            >
              {native
                ? t('common.shareLink')
                : copied
                  ? t('household.share.copied')
                  : t('household.share.copy')}
            </Button>
          </div>
          {/* Same as the invite link above: the copy SUCCEEDING was announced
              nowhere — only the button's label changed — while the failure
              already had an alert. This link is shown once and never again
              ("for security, we won't show the full link again"), so a sitter
              handoff can be lost on a copy nobody heard land. */}
          <p className="text-sm text-primary-800" role="status">
            {copied ? t('household.share.copiedAnnouncement') : ''}
          </p>
          {copyError && (
            <p className="text-sm text-red-700" role="alert">
              {t('household.share.copyFailed')}
            </p>
          )}
          <p className="text-xs text-gray-600">
            {sitterLinkState(created) === 'scheduled'
              ? t('household.sitterLinks.windowScheduled', {
                  start: formatDate(created.startsAt),
                  end: formatDate(created.expiresAt),
                })
              : t('household.sitterLinks.windowActive', { end: formatDate(created.expiresAt) })}
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setCreated(null);
              setCopyError(false);
            }}
          >
            {t('common.done')}
          </Button>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate(undefined, {
              // In the apps the share sheet opens by itself. The link is shown only
              // once, so it stays on the page after. Nothing on the website.
              onSuccess: ({ url }) =>
                void shareLinkNatively({ url, dialogTitle: t('common.shareLink') }),
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              ref={startDateRef}
              label={t('household.sitterLinks.startsLabel')}
              type="date"
              min={todayLocalDateValue()}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              helperText={t('household.sitterLinks.startsHelp')}
            />
            <Input
              label={t('household.sitterLinks.lengthLabel')}
              type="number"
              min={1}
              max={maxDays}
              value={shownDays}
              onChange={(e) => {
                setDaysTouched(true);
                setDays(e.target.value);
              }}
              helperText={lengthHelp}
            />
            <Input
              className="sm:col-span-2"
              label={t('household.sitterLinks.labelLabel')}
              placeholder={t('household.sitterLinks.labelPlaceholder')}
              value={label}
              maxLength={60}
              onChange={(e) => setLabel(e.target.value)}
              helperText={t('household.sitterLinks.labelHelp')}
            />
          </div>
          {atActiveCap && limits && (
            <Alert variant="info">
              {t('household.sitterLinks.activeCap', { count: limits.maxActive })}
            </Alert>
          )}
          {(awayReason === 'second' || awayReason === 'longer') && (
            <GoingAwayOffer
              householdId={householdId}
              reason={awayReason}
              onUseFreeLength={
                limits
                  ? () => {
                      setDaysTouched(true);
                      setDays(String(limits.maxDays));
                    }
                  : undefined
              }
            />
          )}
          <Button
            type="submit"
            isLoading={createMutation.isPending}
            disabled={atActiveCap}
            leftIcon={<KeyIcon className="h-4 w-4" aria-hidden="true" />}
          >
            {t('household.sitterLinks.create')}
          </Button>
          {/* The ending-soon notice already carries the Garden offer. */}
          {limits?.planId === 'seedling' && awayReason === null && endingSoonStep !== 'upgrade' && (
            <p className="text-xs text-gray-600">
              {t('household.sitterLinks.seedlingHint')}
              {/* No "see plans" link in the apps (Guideline 3.1.1), or while
                  the website sells no plans. */}
              {!native && !PAID_PLANS_PAUSED_ON_WEB && (
                <>
                  {' '}
                  <Link
                    to={CHANGE_PLAN_ROUTE}
                    className="text-primary-700 underline hover:text-primary-800"
                  >
                    {t('household.sitterLinks.seePlans')}
                  </Link>
                </>
              )}
            </p>
          )}
        </form>
      )}

      {/* Before the trip, not after: the brief is only as good as the notes,
          so name the gaps while there is still time to fill them. */}
      {!created && <SitterGapPrompt householdId={householdId} />}

      {createMutation.isError && (
        <Alert variant="error" className="mt-4">
          {getErrorMessage(createMutation.error)}
        </Alert>
      )}

      {linksQuery.isError && (
        // A failed read is not "no outstanding links". Rendering nothing here
        // looked like "you have no live sitter links" while links that still
        // grant access to the household's task list went un-revokable.
        <Alert variant="error" className="mt-6">
          {t('household.sitterLinksLoadFailed')} {getErrorMessage(linksQuery.error)}
        </Alert>
      )}

      {currentLinks.length > 0 && (
        <div className="mt-6">
          <h3 className="text-sm font-medium text-gray-900">
            {t('household.sitterLinks.currentHeading')}
          </h3>
          <ul className="mt-2 divide-y divide-primary-100/60 rounded-lg border border-primary-100/70">
            {currentLinks.map((link) => {
              const scheduled = sitterLinkState(link) === 'scheduled';
              const endsSoon = !scheduled && isSitterLinkEndingSoon(link);
              const mine = link.createdBy === myUserId;
              // Admins revoke anything; a member only what they created.
              const canRevoke = isAdmin || mine;
              return (
                <li key={link.id} className="flex items-center justify-between gap-4 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-gray-900">
                      {link.label || t('household.sitterLinks.untitled')}
                    </p>
                    {!mine && (
                      <p className="text-xs text-gray-600">
                        {t('household.sitterLinks.sharedBy', { name: creatorName(link.createdBy) })}
                      </p>
                    )}
                    <p className="text-xs text-gray-600">
                      {scheduled
                        ? t('household.sitterLinks.windowScheduled', {
                            start: formatDate(link.startsAt),
                            end: formatDate(link.expiresAt),
                          })
                        : endsSoon
                          ? t('household.sitterLinks.windowActive', {
                              end: formatSitterLinkEnd(link.expiresAt, timeZone, i18n.language),
                            })
                          : t('household.sitterLinks.windowActive', {
                              end: formatDate(link.expiresAt),
                            })}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                    {/* State, not status: a scheduled link grants nothing yet,
                        and saying so is the difference between "a neighbour
                        can see our plants" and "they will be able to". */}
                    <span
                      className={
                        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ' +
                        (scheduled
                          ? 'bg-parchment text-gray-700 ring-1 ring-primary-200/50'
                          : endsSoon
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-primary-100 text-primary-900')
                      }
                    >
                      {scheduled
                        ? t('household.sitterLinks.badgeScheduled')
                        : endsSoon
                          ? t('household.sitterLinks.badgeEndingSoon')
                          : t('household.sitterLinks.badgeActive')}
                    </span>
                    {canRevoke ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        isLoading={revokeMutation.isPending && revokeMutation.variables === link.id}
                        onClick={() =>
                          askToRevoke({
                            title: t('household.sitterLinks.revokeConfirmTitle', {
                              label: link.label || t('household.sitterLinks.untitled'),
                            }),
                            message: t('household.sitterLinks.revokeConfirmBody'),
                            confirmLabel: t('caretaker.seats.revoke'),
                            action: () => revokeMutation.mutateAsync(link.id),
                          })
                        }
                        leftIcon={<TrashIcon className="h-4 w-4 text-red-500" aria-hidden="true" />}
                        aria-label={t('household.sitterLinks.revokeAria', {
                          label: link.label || '',
                        }).trim()}
                      >
                        {t('caretaker.seats.revoke')}
                      </Button>
                    ) : (
                      <span className="text-xs text-gray-600">
                        {t('household.sitterLinks.revokeNotYours')}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {revokeDialog}

      {endedLinks.length > 0 && (
        // Reassurance, not an action list: these windows closed on their own,
        // so there is nothing left to revoke. Before this, they were listed as
        // "active" with a live-looking Revoke button beside them.
        <div className="mt-6">
          <h3 className="text-sm font-medium text-gray-900">
            {t('household.sitterLinks.endedHeading')}
          </h3>
          <p className="mt-1 text-xs text-gray-600">{t('household.sitterLinks.endedBody')}</p>
          <ul className="mt-2 space-y-1">
            {endedLinks.slice(0, 3).map((link) => (
              <li key={link.id} className="truncate text-xs text-gray-600">
                {t('household.sitterLinks.endedOn', {
                  label: link.label || t('household.sitterLinks.untitled'),
                  date: formatDate(link.expiresAt),
                })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
