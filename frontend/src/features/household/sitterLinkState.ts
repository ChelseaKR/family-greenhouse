import type { SitterLinkSummary } from '@/services/householdService';

/**
 * What a sitter link can actually do *right now*.
 *
 * `SitterLinkSummary.status` is only the revocation flag — it stays `'active'`
 * for a link whose coverage window has already closed, and for one whose
 * window has not opened yet. The backend never honours either (getActiveLink
 * re-checks `startsAt`/`expiresAt` on every read), but rows survive their own
 * expiry in the management list: the DynamoDB TTL carries a three-day buffer
 * past `expiresAt` and the sweeper itself lags. So for the better part of a
 * week after a trip ends, `status === 'active'` describes a link that grants
 * nothing.
 *
 * Listing those under "Active links" told the household that a neighbour could
 * still see their plants when they could not — and, once links can be
 * scheduled ahead of a trip, the same field would claim a not-yet-open link is
 * live today. This resolves the real state from the window instead.
 */
export type SitterLinkState = 'active' | 'scheduled' | 'expired' | 'revoked';

/**
 * The window fields any time-boxed, revocable grant carries. Sitter links and
 * caretaker seats have the same lifecycle for the same reason (a row outlives
 * its window by the TTL buffer), so they resolve their real state here rather
 * than each guessing from `status`.
 */
export interface TimeBoxedGrant {
  status: 'active' | 'revoked';
  startsAt: string;
  expiresAt: string;
}

export function sitterLinkState(link: TimeBoxedGrant, now: number = Date.now()): SitterLinkState {
  if (link.status === 'revoked') return 'revoked';

  const expiresAt = Date.parse(link.expiresAt);
  if (Number.isFinite(expiresAt) && expiresAt <= now) return 'expired';

  const startsAt = link.startsAt ? Date.parse(link.startsAt) : Number.NaN;
  if (Number.isFinite(startsAt) && startsAt > now) return 'scheduled';

  // An unparseable window falls through to 'active' on purpose: we cannot
  // prove the link is dead, and the only control that stops it lives on the
  // rows we show. Hiding it would remove the household's ability to revoke it.
  return 'active';
}

export interface SitterLinkGroups {
  /** Links that grant access now, or will once their window opens. */
  current: SitterLinkSummary[];
  /** Windows that have closed on their own — shown as reassurance, not action. */
  ended: SitterLinkSummary[];
}

/**
 * Split the household's links into the ones that still matter and the ones
 * that have quietly ended. Revoked links stay out of both: the household
 * already acted on those, and re-listing them is noise.
 */
export function groupSitterLinks(
  links: SitterLinkSummary[],
  now: number = Date.now()
): SitterLinkGroups {
  const current: SitterLinkSummary[] = [];
  const ended: SitterLinkSummary[] = [];
  for (const link of links) {
    const state = sitterLinkState(link, now);
    if (state === 'active' || state === 'scheduled') current.push(link);
    else if (state === 'expired') ended.push(link);
  }
  return { current, ended };
}

/**
 * How close to its end a live link has to be before the household is warned.
 * Two days is enough to notice mid-trip and act — make another link and send
 * it — before the sitter's access lapses while the plants still need them.
 */
export const SITTER_LINK_ENDING_SOON_MS = 48 * 60 * 60 * 1000;

/**
 * Whether a link that works RIGHT NOW stops working within the next 48 hours
 * (inclusive). Only an `active` state qualifies: a revoked link was ended on
 * purpose, an expired one is already over, and a scheduled one has not opened
 * yet. An unreadable end is never "ending soon" — we cannot say when it ends,
 * and a warning with no time in it is not one the household can act on.
 */
export function isSitterLinkEndingSoon(link: TimeBoxedGrant, now: number = Date.now()): boolean {
  if (sitterLinkState(link, now) !== 'active') return false;
  const expiresAt = Date.parse(link.expiresAt);
  if (!Number.isFinite(expiresAt)) return false;
  return expiresAt - now <= SITTER_LINK_ENDING_SOON_MS;
}

/**
 * What the household can do about a link that is ending soon, on its plan.
 *
 *  - `newLink`  the plan allows another live link now (Garden and above, under
 *               its cap): start a new one on the day this one ends.
 *  - `upgrade`  the plan's live-link cap is already used. On Seedling that is
 *               the one link, and a second link cannot be queued behind it:
 *               the backend counts a scheduled link as live
 *               (`countLiveSitterLinks` in backend/src/services/sitterPlanGate.ts
 *               counts every active row whose `expiresAt` is still ahead), so
 *               the create request would be refused with 402 until this one ends.
 *  - `none`     the plan is unknown, or a paid plan is at its own cap (the
 *               form's existing cap notice already says to revoke one).
 */
export type EndingSoonNextStep = 'newLink' | 'upgrade' | 'none';

export function endingSoonNextStep(
  limits: { planId: string; maxActive: number } | null,
  liveLinks: number
): EndingSoonNextStep {
  if (!limits) return 'none';
  if (liveLinks < limits.maxActive) return 'newLink';
  return limits.planId === 'seedling' ? 'upgrade' : 'none';
}

/**
 * A link's end as a date AND a time, in the household's own zone when one is
 * set (ADR 0025), else this device's. The zone name is printed with it, so a
 * traveller reading this in another time zone is not off by hours. An unset
 * or unrecognized zone falls back to the device zone rather than throwing.
 */
export function formatSitterLinkEnd(
  expiresAt: string,
  timeZone?: string | null,
  locale?: string
): string {
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return '';
  const options: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  };
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(date);
    } catch {
      // Unrecognized zone: fall through to the device zone.
    }
  }
  return new Intl.DateTimeFormat(locale, options).format(date);
}
