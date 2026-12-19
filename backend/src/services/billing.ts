// Type-only import: erased at compile time. The runtime Stripe SDK is
// dynamically imported inside getStripe() so handlers that merely import
// billing.ts for getHouseholdSubscription (plants, api-keys, households…)
// don't pay Stripe's module-evaluation cost on every cold start.
import type Stripe from 'stripe';
import { randomUUID } from 'node:crypto';
import { UpdateCommand, GetCommand, PutCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { dynamodb, TABLE_NAME } from '../utils/dynamodb.js';
import { logger } from '../utils/logger.js';
import {
  PlanId,
  getPlan,
  isPlanId,
  planRank,
  PLANS,
  isIntervalWithdrawn,
  priceEnvFor,
  allPriceEnvs,
  HOUSEHOLD_CREATED_AT_UNKNOWN,
} from '../models/plans.js';
import { audit } from '../utils/auditLog.js';
import { capture } from '../utils/serverAnalytics.js';
import type { ServerEventProps } from '../utils/serverAnalytics.js';
import { reportAdConversion } from '../utils/adConversions.js';
import { assertPaymentActivityAllowed } from '../config/commercialStatus.js';
import { dispatchBillingEmails } from './billingEmails.js';
import {
  IDENTIFY_TOP_UP_PACK,
  identifyTopUpGrantFromEvent,
  isIdentifyTopUpSession,
  type IdentifyTopUpGrant,
} from '../models/identifyTopUp.js';
import { grantCreditPack } from './identifyCredits.js';
import { giftPurchaseFromEvent, type GiftPurchaseGrant } from '../models/giftSubscriptions.js';
import { grantGiftPurchase } from './giftCodes.js';
import { assertPriceMatchesCatalog, automaticTaxEnabled } from './stripePrices.js';
import { recordBillingTransition } from './householdAudit.js';
import {
  TRIAL_PERIOD_DAYS,
  CHECKOUT_SESSION_LIFETIME_SECONDS,
  STRIPE_MIN_TRIAL_END_LEAD_MS,
  CHECKOUT_TRIAL_END_MIN_LEAD_MS,
  checkoutTrialFor,
  type CheckoutTrial,
} from '../models/checkoutTrial.js';
import { readAppStoreSubscription, type AppStoreSubscription } from '../models/appStore.js';

let cachedClient: Stripe | null = null;

/**
 * Lazy Stripe client. Tests don't need a real key (we don't reach the network
 * in unit tests), and the dev local-server doesn't require Stripe at all.
 * Async because the SDK itself is loaded on first use (cold-start hygiene).
 */
export async function getStripe(): Promise<Stripe> {
  if (cachedClient) return cachedClient;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is required for billing operations');
  const { default: StripeCtor } = await import('stripe');
  cachedClient = new StripeCtor(key);
  return cachedClient;
}

export interface HouseholdSubscription {
  planId: PlanId;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  status?: string;
  currentPeriodEnd?: string;
  /**
   * Tier the household owns permanently through a one-time lifetime purchase.
   *
   * Recorded separately from `planId` because every other billing field
   * describes a SUBSCRIPTION, and a lifetime purchase has none — it clears
   * `stripeSubscriptionId` and `currentPeriodEnd` by design. That left
   * lifetime ownership invisible to both guards that prevent double-paying,
   * each of which keys off "has a live subscription": a lifetime owner was
   * offered a subscription for a tier they already owned, and cancelling it
   * later dropped them to seedling rather than back to what they had paid
   * for permanently. This attribute is never cleared by subscription events,
   * so it survives as the household's entitlement floor.
   */
  lifetimePlanId?: PlanId;
  /**
   * The household's App Store subscription, bought in the iPhone app (ADR
   * 0041). Written only by services/appStoreBilling.ts from Apple's signed
   * transactions and notifications; no Stripe path writes or clears it
   * (`SubscriptionWriteField` excludes it). Entitlement reads it through
   * `appStoreState` in models/appStore.ts. Published as is by GET
   * /billing/me: it carries no transaction id.
   */
  appStore?: AppStoreSubscription;
  /**
   * True once the household has cancelled but the paid period has not yet
   * elapsed. Stripe does not delete a cancelled subscription immediately — it
   * sets `cancel_at_period_end` and keeps serving until the period ends, so
   * `status` stays `active`/`trialing` throughout. Without surfacing this, a
   * household that cancels sees nothing change anywhere in the app and
   * reasonably concludes the cancellation failed.
   */
  cancelAtPeriodEnd?: boolean;
  /**
   * Whether a NEW subscription checkout for this household would include the
   * free trial: either the full 14 days, or (with `checkoutTrialEndsAt`) the
   * rest of a running no-card trial. Derived by `checkoutTrialFor` from the
   * internal `trialConsumedAt` below and `noCardTrialEndsAt`.
   *
   * It exists because the trial is once per HOUSEHOLD, not once per checkout
   * (see `markTrialConsumed` and the `subscription_data` guard in
   * `createCheckoutSession`), and until #602 nothing on the wire said so —
   * so `Settings → Billing` promised "paid plans start with a 14-day free
   * trial" directly above the purchase button of a household that had used
   * its trial and would be charged at once. The UI could not qualify that
   * sentence because there was no field to branch on.
   *
   * The `trialConsumedAt` TIMESTAMP stays internal. A client has no use for
   * that date; the date it does need, the first charge, is
   * `checkoutTrialEndsAt`.
   *
   * Optional on the type so a caller that describes a subscription it has not
   * read this from is not forced to invent an answer — `undefined` means
   * UNKNOWN, never "no trial", and the client renders a sentence that is true
   * either way when it is missing (an older backend, a cached PWA response).
   * `getHouseholdSubscription` always sets it.
   */
  trialAvailable?: boolean;
  /**
   * When a NEW subscription checkout started now would first charge, ISO
   * 8601, for a household on its no-card Garden trial: the checkout's Stripe
   * trial ends on the no-card trial's end date instead of adding 14 days
   * (owner decision, 2026-10-23). Present only in that case — see
   * `checkoutTrialFor`. With `trialAvailable: true` and no date, the
   * checkout carries the full `TRIAL_PERIOD_DAYS`. Derived; never stored.
   */
  checkoutTrialEndsAt?: string;
  /**
   * End of the household's no-card Garden trial (ADR 0027), ISO 8601.
   *
   * Written once, by `householdService.createHousehold`, on a NEW household
   * whose creating account had not had one. The one exception is the
   * operator-run `outageTrialRestart`, once per household whose trial ended
   * during the 2026-09 to 2026-11 email outage (ADR 0027, amendment of
   * 2026-11-19). No Stripe path writes or clears it
   * (`SubscriptionWriteField` excludes it), and it is absent on every household
   * created before the trial existed. Entitlement reads it only through
   * `noCardTrialState` in models/plans.ts, which ignores it whenever the row
   * carries Stripe state. GET /billing/me publishes its derived state rather
   * than this raw value.
   */
  noCardTrialEndsAt?: string;
  /**
   * A redeemed gift (ADR 0028): the tier it grants and when it ends, ISO 8601.
   *
   * Written together, once per redemption, by `giftCodes.redeemGift` in the
   * same transaction that consumes the code. No Stripe path writes or clears
   * either (`SubscriptionWriteField` excludes them). Entitlement reads them
   * only through `giftState` in models/plans.ts. GET /billing/me publishes the
   * derived state beside the raw end date, the way it does the trial.
   */
  giftPlanId?: PlanId;
  giftEndsAt?: string;
  /**
   * Where a `giftPlanId`/`giftEndsAt` grant came from: a purchased gift code
   * (`giftCodes.redeemGift`) or a refer-a-friend bonus
   * (`services/referrals.ts`, ADR 0029). Display-only — `giftState` in
   * models/plans.ts resolves entitlement from `giftPlanId`/`giftEndsAt`
   * alone and never reads this field, so a household missing it (every gift
   * redeemed before this field existed) still resolves correctly; it only
   * changes whether GET /billing/me's `gift.source` says "purchase" or
   * "referral" for a client that wants different copy for each. Absent means
   * "purchase" (the only source before referrals existed), never "unknown".
   */
  giftSource?: 'purchase' | 'referral';
  /**
   * A plan Checkout Session this household was handed and never completed,
   * old enough that `pendingCheckoutState` reads it as `stale` (see
   * `PENDING_CHECKOUT_WINDOW_MS` below) — i.e. Settings → Billing may finally
   * say something about it. `undefined` covers every OTHER case: no marker,
   * a `fresh` one (still refusing a second checkout — nothing has changed
   * for the household to hear about yet), and an `undated` one (a row
   * someone edited by hand, not a shape this code produces, and not one to
   * describe as an ordinary abandoned checkout).
   *
   * `startedAt` is the marker's OWN timestamp — when the household was
   * handed the Session, not when it went stale — for client copy that wants
   * to say roughly when. There is no `planId` here: `claimPendingCheckout`
   * records only the Session id and the moment, never what was being
   * bought, so which tier an abandoned checkout was for is not recoverable
   * from this row without a new field this change does not add.
   *
   * Absence of a live subscription is NOT implied by this field being set,
   * and must not be inferred from it: a LIFETIME purchase attempt can go
   * stale while the household keeps an unrelated subscription running (the
   * ALREADY_SUBSCRIBED guard that would otherwise block a second checkout is
   * deliberately skipped for `interval: 'lifetime'`, see
   * `createCheckoutSession`).
   *
   * Does not, by itself, prove no money will ever move for this Session. A
   * Checkout Session that completed with a payment method that settles
   * later (`checkout.session.completed` with `payment_status: 'unpaid'`,
   * e.g. a bank debit) leaves this SAME marker in place —
   * `applyStripeEvent` only clears it once a delta is actually applied, and
   * an unsettled completion produces none (see `deltaForStripeEvent`, and
   * `docs/billing.md`'s note that "the async event completes delayed
   * one-time payment methods"). Such a Session can still turn into
   * `checkout.session.async_payment_succeeded` well after this field starts
   * reporting the marker `stale`. The ordinary case this field exists to
   * describe — a closed tab, a Session that simply expired unused — is the
   * overwhelming majority, but a caller that renders this as an
   * unconditional "you were not charged" is asserting more than this field
   * can back up on its own.
   */
  staleCheckout?: { startedAt: string };
  /**
   * The household row's `createdAt`, or `HOUSEHOLD_CREATED_AT_UNKNOWN` for a
   * row that exists without a readable one. Read only by entitlement
   * (`withSeedlingGrandfather` in models/plans.ts): a household created before
   * the 2026-10-23 Seedling cut keeps 20 plants (ADR 0040; the member half of that rule ended with ADR 0050).
   * Never written through here (`SubscriptionWriteField` excludes it) and
   * never published by GET /billing/me, which publishes the resulting caps.
   */
  householdCreatedAt?: string;
}

interface HouseholdBillingState extends HouseholdSubscription {
  /** Internal retry marker; never exposed by GET /billing/me. */
  pendingStripeCancellationId?: string;
  /**
   * The plan Checkout Session this household has been handed and Stripe has
   * not yet reported on, with the moment it was handed over. Internal; never
   * exposed by GET /billing/me.
   *
   * Written by `createCheckoutSession` the instant a Session exists, because
   * every other field here is written by the WEBHOOK — and between Stripe
   * redirecting a buyer back to `/settings/billing?status=success` and
   * `checkout.session.completed` landing, the row said nothing about the
   * purchase at all. The live-subscription guard keys off
   * `stripeSubscriptionId`, exactly the field the webhook had not written yet,
   * so a second click in that window passed it and minted a second Session:
   * two subscriptions, both renewing, until someone noticed the extra charge.
   * The marker is what lets the guard refuse during that window.
   *
   * Cleared by the completion webhook in the same write that records the
   * subscription, by `checkout.session.expired` when the endpoint is
   * subscribed to it, and otherwise ignored once it is older than
   * `PENDING_CHECKOUT_WINDOW_MS` (see `pendingCheckoutState`).
   */
  pendingCheckoutSessionId?: string;
  pendingCheckoutAt?: string;
  /**
   * ISO timestamp of the first Stripe-confirmed free trial this household
   * consumed. Internal; never exposed by GET /billing/me. Write-once (see
   * `markTrialConsumed`) and deliberately NOT cleared by cancellation, which
   * is what makes the trial once-per-household rather than once-per-signup.
   */
  trialConsumedAt?: string;
}

async function getHouseholdBillingState(householdId: string): Promise<HouseholdBillingState> {
  const result = await dynamodb.send(
    new GetCommand({
      TableName: TABLE_NAME,
      Key: { PK: `HOUSEHOLD#${householdId}`, SK: 'METADATA' },
    })
  );
  const item = result.Item;
  if (!item) return { planId: 'seedling' };
  return {
    planId: (item.planId as PlanId) ?? 'seedling',
    stripeCustomerId: item.stripeCustomerId as string | undefined,
    stripeSubscriptionId: item.stripeSubscriptionId as string | undefined,
    status: item.subscriptionStatus as string | undefined,
    currentPeriodEnd: item.subscriptionCurrentPeriodEnd as string | undefined,
    lifetimePlanId: item.lifetimePlanId as PlanId | undefined,
    appStore: readAppStoreSubscription(item.appStore),
    cancelAtPeriodEnd: item.subscriptionCancelAtPeriodEnd as boolean | undefined,
    pendingStripeCancellationId: item.pendingStripeCancellationId as string | undefined,
    pendingCheckoutSessionId: item.pendingCheckoutSessionId as string | undefined,
    pendingCheckoutAt: item.pendingCheckoutAt as string | undefined,
    trialConsumedAt: item.trialConsumedAt as string | undefined,
    noCardTrialEndsAt: item.noCardTrialEndsAt as string | undefined,
    giftPlanId: isPlanId(item.giftPlanId) ? item.giftPlanId : undefined,
    giftEndsAt: item.giftEndsAt as string | undefined,
    giftSource: item.giftSource === 'referral' ? 'referral' : undefined,
    householdCreatedAt:
      typeof item.createdAt === 'string' ? item.createdAt : HOUSEHOLD_CREATED_AT_UNKNOWN,
  };
}

export async function getHouseholdSubscription(
  householdId: string,
  now: Date = new Date()
): Promise<HouseholdSubscription> {
  const state = await getHouseholdBillingState(householdId);
  const checkoutTrial = checkoutTrialFor(state, now);
  return {
    planId: state.planId,
    stripeCustomerId: state.stripeCustomerId,
    stripeSubscriptionId: state.stripeSubscriptionId,
    status: state.status,
    currentPeriodEnd: state.currentPeriodEnd,
    lifetimePlanId: state.lifetimePlanId,
    appStore: state.appStore,
    cancelAtPeriodEnd: state.cancelAtPeriodEnd,
    // Derived here, at the one boundary where the internal row becomes the
    // published shape, so there is a single place that decides what a client
    // learns about the trial: the answer, never the date. This is exactly the
    // condition `createCheckoutSession` applies below, read off the same row
    // through the same `checkoutTrialFor`.
    trialAvailable: checkoutTrial.kind !== 'none',
    ...(checkoutTrial.kind === 'until_no_card_trial_end'
      ? { checkoutTrialEndsAt: checkoutTrial.endsAt.toISOString() }
      : {}),
    noCardTrialEndsAt: state.noCardTrialEndsAt,
    giftPlanId: state.giftPlanId,
    giftEndsAt: state.giftEndsAt,
    giftSource: state.giftSource,
    // Same boundary, same reason: derived from the internal marker fields
    // below (never exposed themselves) so there is one place that decides
    // what a client learns about an abandoned checkout — see
    // `HouseholdSubscription.staleCheckout`.
    staleCheckout: staleCheckoutMarker(state),
    householdCreatedAt: state.householdCreatedAt,
  };
}

/**
 * Fields `updateHouseholdSubscription` can write onto the metadata row.
 *
 * `trialAvailable` and `checkoutTrialEndsAt` are excluded because they are
 * DERIVED at read time (`checkoutTrialFor`) and have no attribute of their
 * own. Leaving them in would let a caller persist a second, staler copy of the same fact — and the row already
 * has one authority for it, written write-once by `markTrialConsumed`.
 *
 * `noCardTrialEndsAt` is excluded because no Stripe path may write or clear it
 * (ADR 0027). It is written once, at household creation, and a webhook that
 * could touch it could extend, restart or end an app-side trial that Stripe
 * knows nothing about.
 *
 * `giftPlanId` / `giftEndsAt` / `giftSource` are excluded for the same reason
 * (ADR 0028, and ADR 0029 for `giftSource`): they are written by the
 * redemption transaction or the referral credit, and a Stripe event that
 * could touch them could end a gift somebody paid for or earned.
 *
 * `staleCheckout` is excluded because it too is DERIVED — from
 * `pendingCheckoutSessionId`/`pendingCheckoutAt`, which remain the row's only
 * authority on an in-flight checkout. Allowing it through would let a caller
 * write a `startedAt` that disagrees with the marker it was computed from.
 */
type SubscriptionWriteField =
  | Exclude<
      keyof HouseholdSubscription,
      | 'trialAvailable'
      | 'checkoutTrialEndsAt'
      | 'appStore'
      | 'noCardTrialEndsAt'
      | 'giftPlanId'
      | 'giftEndsAt'
      | 'giftSource'
      | 'staleCheckout'
      | 'householdCreatedAt'
    >
  | 'pendingStripeCancellationId'
  // The pending-checkout marker is CLEARED through here (null → REMOVE) so
  // the clear rides the same write as the entitlement it settles. It is only
  // ever SET by `claimPendingCheckout`, whose conditional write is the guard.
  | 'pendingCheckoutSessionId'
  | 'pendingCheckoutAt';

/**
 * Write subscription fields onto the household metadata row.
 *
 * When `stripeEventCreated` (the Stripe event's `created` unix timestamp) is
 * supplied, the write is conditioned on it being >= the last applied event's
 * timestamp, and the timestamp is stored alongside the fields. That guards
 * against out-of-order webhook delivery: a delayed/retried stale `updated`
 * can no longer clobber a newer `deleted` (or vice versa).
 *
 * Returns `true` when the write was applied, `false` when it was skipped as
 * out-of-order.
 *
 * A field set to `null` is REMOVEd from the row (vs `undefined`, which is
 * simply not written). This is how a lifetime grant clears a household's
 * stale `stripeSubscriptionId`/`currentPeriodEnd` — a one-time purchase has
 * no subscription, so leaving the old id behind would make the row claim a
 * phantom subscription.
 */
export async function updateHouseholdSubscription(
  householdId: string,
  fields: Partial<Record<SubscriptionWriteField, unknown>>,
  stripeEventCreated?: number
): Promise<boolean> {
  const setExpressions: string[] = [];
  const removeExpressions: string[] = [];
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};

  const map: Record<SubscriptionWriteField, string> = {
    planId: 'planId',
    stripeCustomerId: 'stripeCustomerId',
    stripeSubscriptionId: 'stripeSubscriptionId',
    status: 'subscriptionStatus',
    currentPeriodEnd: 'subscriptionCurrentPeriodEnd',
    lifetimePlanId: 'lifetimePlanId',
    cancelAtPeriodEnd: 'subscriptionCancelAtPeriodEnd',
    pendingStripeCancellationId: 'pendingStripeCancellationId',
    pendingCheckoutSessionId: 'pendingCheckoutSessionId',
    pendingCheckoutAt: 'pendingCheckoutAt',
  };

  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    const attr = map[key as SubscriptionWriteField];
    names[`#${attr}`] = attr;
    if (value === null) {
      // Explicit clear → REMOVE the attribute entirely.
      removeExpressions.push(`#${attr}`);
    } else {
      setExpressions.push(`#${attr} = :${attr}`);
      values[`:${attr}`] = value;
    }
  }
  if (setExpressions.length === 0 && removeExpressions.length === 0) return true;

  let conditionExpression: string | undefined;
  if (typeof stripeEventCreated === 'number') {
    setExpressions.push('#lastStripeEventCreated = :lastStripeEventCreated');
    names['#lastStripeEventCreated'] = 'lastStripeEventCreated';
    values[':lastStripeEventCreated'] = stripeEventCreated;
    // <= (not <) so two events minted in the same second still both apply;
    // Stripe's `created` has 1s resolution.
    conditionExpression =
      'attribute_not_exists(lastStripeEventCreated) OR lastStripeEventCreated <= :lastStripeEventCreated';
  }

  const clauses: string[] = [];
  if (setExpressions.length > 0) clauses.push(`SET ${setExpressions.join(', ')}`);
  if (removeExpressions.length > 0) clauses.push(`REMOVE ${removeExpressions.join(', ')}`);

  try {
    await dynamodb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { PK: `HOUSEHOLD#${householdId}`, SK: 'METADATA' },
        UpdateExpression: clauses.join(' '),
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: Object.keys(values).length > 0 ? values : undefined,
        ConditionExpression: conditionExpression,
      })
    );
    return true;
  } catch (err) {
    if (
      conditionExpression &&
      err instanceof Error &&
      err.name === 'ConditionalCheckFailedException'
    ) {
      return false;
    }
    throw err;
  }
}

export interface CheckoutSessionResult {
  url: string;
}

// Billing cadence lives with the plan catalog (models/plans.ts) so the
// catalog can name which cadences it has withdrawn from sale. Re-exported
// here so existing importers keep working.
import type { BillingInterval } from '../models/plans.js';
export type { BillingInterval } from '../models/plans.js';

// Stripe subscription statuses that represent a live, billing subscription —
// as opposed to 'canceled'/'incomplete_expired', which are terminal. Used to
// decide whether a NEW checkout would create a second, concurrent
// subscription alongside one that's already charging the customer.
export const LIVE_SUBSCRIPTION_STATUSES: ReadonlySet<string> = new Set([
  'active',
  'trialing',
  'past_due',
  'unpaid',
  'paused',
]);

/**
 * "Would a new checkout create a second, concurrent subscription?" — the
 * rule `createCheckoutSession` applies inline below, named so gift
 * redemption (ADR 0028) can ask the same question of the same row. A known-
 * dead status is the only thing that says no; an unknown one fails closed.
 */
export function hasLiveStripeSubscription(sub: {
  stripeSubscriptionId?: string | null;
  status?: string | null;
}): boolean {
  return Boolean(
    sub.stripeSubscriptionId && (!sub.status || LIVE_SUBSCRIPTION_STATUSES.has(sub.status))
  );
}

// The trial length, the Session lifetime and the no-stacking rule live in
// models/checkoutTrial.ts so the trial emails (which must not import this
// module's AWS clients) can name the same first-charge date checkout uses.
export {
  TRIAL_PERIOD_DAYS,
  CHECKOUT_SESSION_LIFETIME_SECONDS,
  STRIPE_MIN_TRIAL_END_LEAD_MS,
  CHECKOUT_TRIAL_END_MIN_LEAD_MS,
  checkoutTrialFor,
};
export type { CheckoutTrial };

/**
 * How long `createCheckoutSession` refuses a second plan checkout after
 * handing out a Session that Stripe has not reported on.
 *
 * The Session's own lifetime, plus fifteen minutes for the webhook that
 * follows a completion in the last moments of that lifetime: Stripe normally
 * delivers within seconds, and the allowance covers its first retries when it
 * does not. Any finite window leaves the case where the webhook is later than
 * this; the settings page (BillingSettings `awaitingEntitlement`) tells a
 * returning buyer not to check out again in exactly that case, and this guard
 * is what makes the instruction unnecessary for the ordinary one.
 *
 * Not longer, because an ABANDONED checkout holds the marker for the whole
 * window: Stripe never tells this endpoint that a buyer closed the tab, and
 * `checkout.session.expired` — which would release it at the 30-minute mark —
 * is optional on the endpoint (docs/external-services-setup.md). Forty-five
 * minutes is the longest a household can be refused for a purchase it walked
 * away from. The web copy for the refusal promises release "within the hour";
 * a test pins this constant under that promise.
 */
export const PENDING_CHECKOUT_WINDOW_MS = (CHECKOUT_SESSION_LIFETIME_SECONDS + 15 * 60) * 1000;

export type PendingCheckoutState = 'none' | 'fresh' | 'stale' | 'undated';

/**
 * What the row says about an in-flight plan checkout, as of `now`.
 *
 * Pure and exported so the boundary is testable without DynamoDB.
 *
 *   none    — no marker: nothing has been handed out, or Stripe has since
 *             reported on it and the webhook cleared it.
 *   fresh   — a Session was handed out less than the window ago. Refuse.
 *   stale   — older than the window: it has expired at Stripe by construction
 *             (`expires_at` is shorter than the window), so the only way it
 *             could still turn into a subscription is a webhook later than
 *             the allowance. Proceed; the marker is overwritten by the claim.
 *   undated — an id with no usable timestamp. The claim writes both fields in
 *             one update, so this cannot come from this code; it is a row
 *             someone edited. A marker that cannot be dated is a checkout
 *             that cannot be ruled out, so the caller REFUSES and logs — the
 *             lockout is visible and an operator can remove the attribute,
 *             whereas reading it as `none` would be silent and could bill a
 *             household twice.
 */
export function pendingCheckoutState(
  state: Pick<HouseholdBillingState, 'pendingCheckoutSessionId' | 'pendingCheckoutAt'>,
  now: number = Date.now()
): PendingCheckoutState {
  if (!state.pendingCheckoutSessionId) return 'none';
  const at = state.pendingCheckoutAt ? Date.parse(state.pendingCheckoutAt) : Number.NaN;
  if (Number.isNaN(at)) return 'undated';
  return now - at < PENDING_CHECKOUT_WINDOW_MS ? 'fresh' : 'stale';
}

/**
 * The `HouseholdSubscription.staleCheckout` fact, derived from the same
 * marker `pendingCheckoutState` reads — `undefined` unless that marker is
 * `stale`. `none` and `undated` publish nothing (see the field's own doc for
 * why `undated` is not treated as an ordinary abandoned checkout), and
 * `fresh` publishes nothing because nothing has changed for the household to
 * hear about yet: the second-checkout guard is still the only consequence.
 *
 * Pure and exported so the boundary is testable without DynamoDB — the same
 * reason `pendingCheckoutState` is.
 */
export function staleCheckoutMarker(
  state: Pick<HouseholdBillingState, 'pendingCheckoutSessionId' | 'pendingCheckoutAt'>,
  now: number = Date.now()
): { startedAt: string } | undefined {
  if (pendingCheckoutState(state, now) !== 'stale') return undefined;
  // `pendingCheckoutState` only returns 'stale' once `pendingCheckoutAt` has
  // parsed as a real instant, so this cast names a fact already established,
  // not an assumption.
  return { startedAt: state.pendingCheckoutAt as string };
}

/**
 * Record the Session just handed to this household — atomically, so two
 * requests that both read "no checkout pending" cannot both hand one out.
 *
 * The read in `createCheckoutSession` is the cheap early refusal; this
 * conditional write is the guard. It succeeds when the row carries no marker,
 * when the marker is stale (its Session has expired at Stripe), or when it
 * already names THIS Session — a safe HTTP retry with the same idempotency key
 * gets the same Session back from Stripe and must not be refused for it.
 * Missing `pendingCheckoutAt` fails the comparison, which is the fail-closed
 * `undated` case above expressed in DynamoDB.
 *
 * Failure direction, both branches: the caller never returns a URL it could
 * not record. The Session that was created is not lost to anyone — its URL
 * was never handed out, so nobody can complete it, and it expires on its own
 * within `CHECKOUT_SESSION_LIFETIME_SECONDS`. A checkout this row cannot see
 * is exactly the checkout the guard exists to see.
 */
async function claimPendingCheckout(
  householdId: string,
  sessionId: string,
  now: Date,
  /** The Session this one replaces: one Stripe has just confirmed can never
   * be paid (expired by `settlePendingCheckout`). Admitted only by its exact
   * id, so a marker another request wrote in the meantime still wins. */
  replacing?: string
): Promise<void> {
  const staleBefore = new Date(now.getTime() - PENDING_CHECKOUT_WINDOW_MS).toISOString();
  try {
    await dynamodb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { PK: `HOUSEHOLD#${householdId}`, SK: 'METADATA' },
        UpdateExpression: 'SET #pendingCheckoutSessionId = :id, #pendingCheckoutAt = :at',
        // ISO-8601 UTC timestamps from toISOString() compare as strings in
        // chronological order, which is what makes `< :staleBefore` a date
        // comparison rather than a lexical accident.
        ConditionExpression:
          'attribute_not_exists(#pendingCheckoutSessionId) OR #pendingCheckoutSessionId = :id OR #pendingCheckoutAt < :staleBefore' +
          (replacing ? ' OR #pendingCheckoutSessionId = :replacing' : ''),
        ExpressionAttributeNames: {
          '#pendingCheckoutSessionId': 'pendingCheckoutSessionId',
          '#pendingCheckoutAt': 'pendingCheckoutAt',
        },
        ExpressionAttributeValues: {
          ':id': sessionId,
          ':at': now.toISOString(),
          ':staleBefore': staleBefore,
          ...(replacing ? { ':replacing': replacing } : {}),
        },
      })
    );
  } catch (err) {
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
      // Another request claimed first. Its Session is the one in the buyer's
      // hands; this one is unreachable and expires.
      logger.info(
        { householdId, stripeSessionId: sessionId },
        'checkout_refused_concurrent_claim_lost'
      );
      throw new Error(
        'CHECKOUT_PENDING: A checkout for this household is already in progress. Do not check out again.',
        { cause: err }
      );
    }
    logger.error(
      { err, householdId, stripeSessionId: sessionId },
      'pending_checkout_marker_write_failed'
    );
    throw err;
  }
}

/**
 * Release the marker for ONE named Session — never "whatever is pending".
 * Returns whether it was released. Used by `checkout.session.expired`, an
 * event that can be redelivered, arrive late, or arrive for a Session the
 * household has since replaced; the id condition makes every one of those a
 * no-op instead of a release of someone else's hold.
 */
async function clearPendingCheckout(householdId: string, sessionId: string): Promise<boolean> {
  try {
    await dynamodb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { PK: `HOUSEHOLD#${householdId}`, SK: 'METADATA' },
        UpdateExpression: 'REMOVE #pendingCheckoutSessionId, #pendingCheckoutAt',
        ConditionExpression: '#pendingCheckoutSessionId = :id',
        ExpressionAttributeNames: {
          '#pendingCheckoutSessionId': 'pendingCheckoutSessionId',
          '#pendingCheckoutAt': 'pendingCheckoutAt',
        },
        ExpressionAttributeValues: { ':id': sessionId },
      })
    );
    return true;
  } catch (err) {
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') return false;
    throw err;
  }
}

/**
 * The refusal for a held checkout this code could not check with Stripe. Not
 * CHECKOUT_PENDING: nothing says the household paid, and nothing says it did
 * not. The buyer is told to try again; nothing new was started.
 */
export const CHECKOUT_HOLD_UNVERIFIED = 'CHECKOUT_HOLD_UNVERIFIED';

function holdUnverified(cause: unknown): Error {
  return new Error(
    `${CHECKOUT_HOLD_UNVERIFIED}: Could not confirm the earlier checkout with Stripe. Nothing new was started.`,
    { cause }
  );
}

/**
 * What Stripe says about the Session a FRESH marker names, after making sure
 * it can never be paid if it was left open.
 *
 *   expired       — it can never be paid (it already was expired, or this call
 *                   just expired it). The caller may replace it.
 *   same_attempt  — still open, and minted by this very click
 *                   (`metadata.checkoutAttempt` equals the idempotency key): a
 *                   safe HTTP retry. Left open; Stripe hands the same Session
 *                   back and the claim admits its own id.
 *   complete      — the buyer finished paying (or chose a method that settles
 *                   later). Never replaced.
 *
 * Fails CLOSED. A Session that cannot be retrieved, an expire call that
 * fails (including the race where the buyer completes it in the same
 * instant: Stripe refuses to expire a completed Session), or an expire that
 * does not come back `expired` all throw CHECKOUT_HOLD_UNVERIFIED, and no
 * second Session is created. An open Session is only ever replaced after
 * Stripe itself confirms it is expired, which is what keeps one household
 * from holding two payable Sessions at once.
 */
async function settlePendingCheckout(
  stripe: Stripe,
  householdId: string,
  sessionId: string,
  attemptKey?: string
): Promise<'expired' | 'same_attempt' | 'complete'> {
  let held: Stripe.Checkout.Session;
  try {
    held = await stripe.checkout.sessions.retrieve(sessionId);
  } catch (err) {
    logger.error(
      { err, householdId, stripeSessionId: sessionId },
      'pending_checkout_retrieve_failed'
    );
    throw holdUnverified(err);
  }
  if (held.status === 'expired') return 'expired';
  if (held.status !== 'open') return 'complete';
  if (attemptKey && held.metadata?.checkoutAttempt === attemptKey) return 'same_attempt';
  let expired: Stripe.Checkout.Session;
  try {
    expired = await stripe.checkout.sessions.expire(sessionId);
  } catch (err) {
    logger.error(
      { err, householdId, stripeSessionId: sessionId },
      'pending_checkout_expire_failed'
    );
    throw holdUnverified(err);
  }
  if (expired?.status !== 'expired') {
    logger.error(
      { householdId, stripeSessionId: sessionId, status: expired?.status },
      'pending_checkout_expire_unconfirmed'
    );
    throw holdUnverified(undefined);
  }
  logger.info(
    { householdId, stripeSessionId: sessionId },
    'pending_checkout_expired_for_new_checkout'
  );
  return 'expired';
}

/**
 * POST /billing/checkout/release: the buyer came back from Stripe through
 * `cancel_url`. If the Session the row holds is still open, expire it now so
 * it can never be paid from a stale tab, and so the next plan click goes
 * straight through (`createCheckoutSession` reads it as expired and replaces
 * it).
 *
 * The marker itself is left in place on purpose. The checkout is still the
 * household's most recent unfinished one: the webhook's
 * `checkout.session.expired` clears it if the endpoint is subscribed, and
 * otherwise it goes stale on its usual clock. Removing it here would change
 * when, and whether, the abandoned-checkout email goes out.
 *
 * Nothing pending, an undated marker, or a stale one: nothing to do. A
 * completed Session is reported, never touched.
 */
export async function releasePendingCheckout(
  householdId: string
): Promise<{ state: 'released' | 'nothing_pending' | 'completed' }> {
  assertPaymentActivityAllowed();
  const sub = await getHouseholdBillingState(householdId);
  if (pendingCheckoutState(sub) !== 'fresh' || !sub.pendingCheckoutSessionId) {
    return { state: 'nothing_pending' };
  }
  const stripe = await getStripe();
  const outcome = await settlePendingCheckout(stripe, householdId, sub.pendingCheckoutSessionId);
  return { state: outcome === 'complete' ? 'completed' : 'released' };
}

/**
 * Record that this household has consumed its free trial. Write-once: the
 * condition keeps the FIRST timestamp, so a redelivered or repeated event
 * never rewrites it and never resets the entitlement.
 *
 * Deliberately a separate write from `updateHouseholdSubscription`, for two
 * reasons. It must not be subject to that function's `event.created`
 * out-of-order guard — trial consumption is monotonic, so a late-arriving
 * older event that reveals a trial is still true. And it must survive
 * `customer.subscription.deleted`, which resets planId/status but leaves this
 * attribute alone; that is precisely what stops cancel-and-resubscribe from
 * minting a fresh 14 days forever.
 */
export async function markTrialConsumed(householdId: string): Promise<void> {
  try {
    await dynamodb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { PK: `HOUSEHOLD#${householdId}`, SK: 'METADATA' },
        UpdateExpression: 'SET #trialConsumedAt = :now',
        ConditionExpression: 'attribute_not_exists(#trialConsumedAt)',
        ExpressionAttributeNames: { '#trialConsumedAt': 'trialConsumedAt' },
        ExpressionAttributeValues: { ':now': new Date().toISOString() },
      })
    );
  } catch (err) {
    // Already recorded — keep the original timestamp. Any other error is real
    // and must reach the webhook, which 5xxs so Stripe redelivers.
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') return;
    throw err;
  }
}

/**
 * Household id carried by a webhook event we minted, independent of whether
 * the event resolves to a subscription delta. `deltaForStripeEvent` returns
 * null for events that grant nothing, but a trial can still have started.
 */
function householdIdFromEvent(event: Stripe.Event): string | null {
  const object = event.data.object as unknown as {
    metadata?: Record<string, string> | null;
    client_reference_id?: string | null;
  };
  return object.metadata?.householdId ?? object.client_reference_id ?? null;
}

/**
 * Does this event prove Stripe granted the household a free trial?
 *
 * Pure, and exported so the predicate is testable without DynamoDB. Two
 * sources, because either can arrive first:
 *   - a subscription that is `trialing`, or that carries trial dates at all
 *     (Stripe leaves `trial_start`/`trial_end` populated after the trial ends,
 *     so a converted subscription still reports its consumed trial); and
 *   - a completed subscription-mode Checkout Session that required no payment,
 *     which in subscription mode is what a trial looks like at checkout time.
 */
export function eventConsumesTrial(event: Stripe.Event): boolean {
  if (
    event.type === 'customer.subscription.created' ||
    event.type === 'customer.subscription.updated'
  ) {
    const sub = event.data.object as unknown as {
      status?: string;
      trial_start?: number | null;
      trial_end?: number | null;
    };
    return (
      sub.status === 'trialing' ||
      typeof sub.trial_start === 'number' ||
      typeof sub.trial_end === 'number'
    );
  }
  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded'
  ) {
    const session = event.data.object as unknown as { mode?: string; payment_status?: string };
    return session.mode !== 'payment' && session.payment_status === 'no_payment_required';
  }
  return false;
}

export async function createCheckoutSession(args: {
  householdId: string;
  customerEmail: string;
  planId: PlanId;
  interval?: BillingInterval;
  successUrl: string;
  cancelUrl: string;
  /** Stable per user checkout attempt. Stripe uses this to return the same
   * Session if an HTTP request is safely retried. */
  idempotencyKey?: string;
}): Promise<CheckoutSessionResult> {
  // Commercial hold: fail before configuration, DynamoDB, or Stripe access.
  // Reactivation requires both the repository status file and exact runtime
  // enablement to change under review.
  assertPaymentActivityAllowed();
  const plan = getPlan(args.planId);
  const interval: BillingInterval = args.interval ?? 'month';
  // Withdrawn from sale: the cadence still exists for households already on
  // it (renewals, the portal and entitlement all keep working), but a new
  // checkout must not start one — a stale client or a crafted request reaches
  // here with exactly the body a live button once sent. Refuse before reading
  // configuration or touching Stripe. The handler's schema refuses it first
  // for a well-formed request; this is the guard for any path around it.
  if (isIntervalWithdrawn(plan, interval)) {
    throw new Error(
      `INTERVAL_WITHDRAWN: ${plan.name} is no longer sold at the '${interval}' cadence.`
    );
  }
  // The CURRENT price for the cadence. A legacy price (ADR 0042) is never
  // read here: `priceEnvFor` knows only the slots the tier sells at today,
  // so a repriced tier cannot sell its old amount by accident.
  const priceEnv = priceEnvFor(plan, interval);
  if (!priceEnv) throw new Error(`Plan ${plan.id} is not billable ${interval}ly`);
  const priceId = process.env[priceEnv];
  if (!priceId) throw new Error(`Missing ${priceEnv} for plan ${plan.id}`);

  // getHouseholdBillingState, not getHouseholdSubscription: the trial guard
  // below needs `trialConsumedAt`, which is internal and never exposed by
  // GET /billing/me. Every field the checks below read is on both shapes.
  const sub = await getHouseholdBillingState(args.householdId);
  // A lifetime purchase is an entitlement FLOOR, and it is invisible to the
  // live-subscription guard below because a one-time purchase has no
  // subscription id. Without this check a household that paid outright for
  // Garden would be sold Garden again, or sold a Garden subscription that
  // adds nothing to what it already owns permanently. Upgrading to a strictly
  // higher tier stays allowed; the lifetime marker survives it, so cancelling
  // that upgrade later returns the household to what it bought.
  if (sub.lifetimePlanId && planRank(plan.id) <= planRank(sub.lifetimePlanId)) {
    throw new Error(
      `LIFETIME_ALREADY_OWNED: This household already owns ${getPlan(sub.lifetimePlanId).name} permanently.`
    );
  }
  // A household with a live recurring subscription must change plans through
  // the Stripe billing portal (createPortalSession below), not by checking
  // out again: Stripe customers can hold multiple concurrent subscriptions,
  // and nothing here would replace or cancel the existing one — a second
  // checkout would silently start a SECOND subscription billing alongside
  // the first, indefinitely, until someone notices the extra charge. The
  // lifetime path is exempt: a lifetime purchase's webhook handler already
  // cancels any prior recurring subscription (see applyStripeEvent).
  // A known-dead status is the only thing that permits a new subscription
  // checkout. An UNKNOWN status does not: checkout.session.completed records
  // the subscription id without a status, so between that event and
  // customer.subscription.created the household holds a live subscription the
  // row cannot yet describe. Reading that gap as "no subscription" would let a
  // second one start alongside the first and bill twice, which is exactly what
  // this guard exists to prevent — so it fails closed.
  if (
    interval !== 'lifetime' &&
    sub.stripeSubscriptionId &&
    (!sub.status || LIVE_SUBSCRIPTION_STATUSES.has(sub.status))
  ) {
    throw new Error(
      'ALREADY_SUBSCRIBED: This household already has an active subscription. Use the billing portal to change plans.'
    );
  }
  // A plan checkout this household was handed and Stripe has not reported on
  // yet. This is the guard the two above cannot be: they read fields the
  // WEBHOOK writes, and between a buyer paying at Stripe and that webhook
  // landing the row says nothing — so a second click in that window used to
  // pass both and start a second subscription. It sits after them so a
  // household that is refused for a permanent reason hears that reason, and
  // it covers every cadence: a lifetime purchase racing a pending
  // subscription would leave the household paying for both. The read here is
  // the early refusal; `claimPendingCheckout` below is the atomic one.
  const now = new Date();
  const pending = pendingCheckoutState(sub, now.getTime());
  if (pending === 'undated') {
    logger.error(
      { householdId: args.householdId, stripeSessionId: sub.pendingCheckoutSessionId },
      'pending_checkout_marker_undated_refusing'
    );
  }
  if (pending === 'undated') {
    throw new Error(
      'CHECKOUT_PENDING: A checkout for this household is already in progress. Do not check out again.'
    );
  }
  const stripe = await getStripe();
  // A fresh marker used to be a flat refusal for up to 45 minutes, which
  // locked out a buyer who backed out of Stripe to pick another plan. Ask
  // Stripe instead: an open Session is expired (it can never be paid) and
  // replaced, a completed one is refused as before, and any doubt refuses.
  let replacing: string | undefined;
  if (pending === 'fresh' && sub.pendingCheckoutSessionId) {
    const outcome = await settlePendingCheckout(
      stripe,
      args.householdId,
      sub.pendingCheckoutSessionId,
      args.idempotencyKey
    );
    if (outcome === 'complete') {
      throw new Error(
        'CHECKOUT_PENDING: A checkout for this household is already in progress. Do not check out again.'
      );
    }
    if (outcome === 'expired') replacing = sub.pendingCheckoutSessionId;
  }
  // Never charge an amount the UI did not publish. The configured price id is
  // resolved from env above, but an id is not evidence of a price: a
  // transposed `price_…` in tfvars charges whatever it charges, on whatever
  // cadence it recurs, and neither `stripe_price_ids_are_live` nor anything
  // else compared it to models/plans.ts. This retrieves the price Stripe would
  // actually bill and refuses the checkout unless its amount, currency, and
  // interval match the catalog. Fails closed: a price that cannot be retrieved
  // is a refusal, not an assumption.
  await assertPriceMatchesCatalog(stripe, plan.id, interval, priceId);
  // `interval` is stamped onto metadata for analytics/debugging only —
  // entitlement is resolved from `planId`, never the cadence. A lifetime
  // checkout also records the exact subscription it intends to replace. The
  // webhook must never cancel "whatever subscription happens to be current"
  // when an old Checkout event is delivered after a newer subscription event.
  const metadata: Record<string, string> = {
    householdId: args.householdId,
    planId: plan.id,
    interval,
    ...(interval === 'lifetime' && sub.stripeSubscriptionId
      ? { replacesSubscriptionId: sub.stripeSubscriptionId }
      : {}),
  };

  // Lifetime is a one-time charge: Stripe `mode:'payment'` with NO
  // subscription_data/trial. Month/year stay recurring subscriptions exactly
  // as before. The webhook branches on `session.mode` to mirror this split.
  const common = {
    customer: sub.stripeCustomerId,
    customer_email: sub.stripeCustomerId ? undefined : args.customerEmail,
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: args.successUrl,
    cancel_url: args.cancelUrl,
    client_reference_id: args.householdId,
    // `checkoutAttempt` is on the Session only (not the subscription): it is
    // how `settlePendingCheckout` tells a safe retry of this click from a
    // new click, so a retry is never expired out from under itself.
    metadata: args.idempotencyKey
      ? { ...metadata, checkoutAttempt: args.idempotencyKey }
      : metadata,
    // Bound how long this Session can be paid, so the refusal above has a
    // bound too. See CHECKOUT_SESSION_LIFETIME_SECONDS for why the minimum.
    expires_at: Math.floor(now.getTime() / 1000) + CHECKOUT_SESSION_LIFETIME_SECONDS,
    // Stripe Tax is opt-in because the Stripe account must first have its
    // registrations and product tax code configured. Once enabled, Checkout
    // collects the minimum address fields needed for the calculation.
    automatic_tax: { enabled: automaticTaxEnabled() },
    // Existing customers need this explicit opt-in for Checkout to save the
    // fresh billing address it uses for future automatic-tax calculations.
    customer_update: sub.stripeCustomerId
      ? ({ address: 'auto', name: 'auto' } as const)
      : undefined,
  };
  const createSession = (params: Stripe.Checkout.SessionCreateParams) =>
    args.idempotencyKey
      ? stripe.checkout.sessions.create(params, { idempotencyKey: args.idempotencyKey })
      : stripe.checkout.sessions.create(params);
  // The free trial is once per household, not once per checkout, and it does
  // not stack on the no-card trial. Without the `trialConsumedAt` guard a
  // household could cancel, check out again, and collect another 14 free
  // days, forever — the resubscribe itself is deliberate (see the
  // ALREADY_SUBSCRIBED guard above, which permits a canceled household to
  // return), only the trial is not. `trialConsumedAt` is written by the
  // webhook the first time Stripe confirms a trial and is never cleared by
  // cancellation. A household on its no-card trial gets a Stripe trial that
  // ends when the no-card trial does, not 14 days more (2026-10-23).
  const trial = checkoutTrialFor(sub, now);
  const trialParams: Pick<
    Stripe.Checkout.SessionCreateParams.SubscriptionData,
    'trial_period_days' | 'trial_end'
  > =
    trial.kind === 'card_trial'
      ? { trial_period_days: trial.days }
      : trial.kind === 'until_no_card_trial_end'
        ? { trial_end: Math.floor(trial.endsAt.getTime() / 1000) }
        : {};
  const session =
    interval === 'lifetime'
      ? await createSession({ mode: 'payment', ...common })
      : await createSession({
          mode: 'subscription',
          ...common,
          subscription_data: {
            metadata,
            ...trialParams,
          },
        });
  if (!session.url) throw new Error('Stripe did not return a checkout URL');
  // A Session this row cannot name is a Session the guard cannot see; it is
  // not handed out. Nobody has its URL, and it expires on its own.
  if (!session.id) throw new Error('Stripe did not return a checkout session id');
  try {
    await claimPendingCheckout(args.householdId, session.id, now, replacing);
  } catch (err) {
    // Lost the claim to another request: its Session is the one in the
    // buyer's hands. Expire this one too, so the household never holds two
    // payable Sessions, even unreachable ones. Best effort: its URL never
    // left this function and `expires_at` retires it regardless.
    if (err instanceof Error && err.message.startsWith('CHECKOUT_PENDING')) {
      try {
        await stripe.checkout.sessions.expire(session.id);
      } catch (expireErr) {
        logger.warn(
          { err: expireErr, householdId: args.householdId, stripeSessionId: session.id },
          'checkout_claim_lost_expire_failed'
        );
      }
    }
    throw err;
  }
  return { url: session.url };
}

export async function createPortalSession(
  householdId: string,
  returnUrl: string
): Promise<{ url: string }> {
  // The Stripe portal can permit plan changes depending on dashboard
  // configuration, so it is a payment surface and shares Checkout's gate.
  // Webhooks remain active separately for cancellation and other
  // already-originated subscription-event processing.
  assertPaymentActivityAllowed();
  const sub = await getHouseholdSubscription(householdId);
  if (!sub.stripeCustomerId) {
    throw new Error('No Stripe customer on file for this household');
  }
  const stripe = await getStripe();
  const session = await stripe.billingPortal.sessions.create({
    customer: sub.stripeCustomerId,
    return_url: returnUrl,
  });
  return { url: session.url };
}

/**
 * Resolve a Stripe webhook event into a household subscription update. Pure
 * function — `applySubscriptionEvent` does the DDB write — so the webhook
 * handler can mock this in tests easily.
 */
export interface SubscriptionDelta {
  householdId: string;
  // `null` on stripeSubscriptionId/currentPeriodEnd means "clear this attribute"
  // (REMOVE) — used by a lifetime grant to wipe a prior subscription's stale
  // ids. Other fields keep their normal types.
  fields: Partial<Omit<HouseholdSubscription, 'stripeSubscriptionId' | 'currentPeriodEnd'>> & {
    stripeSubscriptionId?: string | null;
    currentPeriodEnd?: string | null;
  };
}

/**
 * Resolve the planId from event metadata. We stamp `planId` onto both the
 * checkout session and the subscription at creation time, so a missing or
 * unknown value means the event wasn't minted by us (or our metadata
 * contract broke). NEVER default to a paid plan — that would grant paid
 * entitlements off a malformed event. Log loudly and skip instead.
 */
function planIdFromMetadata(
  event: Stripe.Event,
  metadata: Record<string, string> | null | undefined
): PlanId | null {
  const raw = metadata?.planId;
  if (isPlanId(raw)) return raw;
  logger.error(
    { stripeEventId: event.id, type: event.type, planId: raw ?? null },
    'stripe_event_missing_or_unknown_plan_id'
  );
  return null;
}

/**
 * Pull the billing cadence we stamp onto checkout-session and subscription
 * metadata at creation time (see createCheckoutSession). Enum-only — returns
 * undefined when absent or not one of our known values, so analytics never
 * carries free text. `lifetime` (`mode: 'payment'`) is a real cadence here:
 * createCheckoutSession stamps it like the recurring ones, so the confirmed
 * conversion event records one-time purchases with their true cadence.
 */
function intervalFromEvent(event: Stripe.Event): 'month' | 'year' | 'lifetime' | undefined {
  const metadata = (event.data.object as unknown as { metadata?: Record<string, string> | null })
    .metadata;
  const raw = metadata?.interval;
  return raw === 'month' || raw === 'year' || raw === 'lifetime' ? raw : undefined;
}

/**
 * The Stripe subscription status held immediately BEFORE this event, read from
 * `data.previous_attributes` — the diff Stripe attaches to every `updated`
 * event describing what the fields were before the change.
 *
 * Returns `undefined` when `status` is absent from the diff, which is the
 * common case and the important one: it means this event did not change the
 * status at all. Renewals, plan changes, metadata edits, `cancel_at_period_end`
 * toggles and payment-method updates all arrive as `customer.subscription.updated`
 * with the status untouched, and every one of them must be silent for revenue.
 *
 * Reading the previous status off the EVENT rather than off our stored row is
 * deliberate. The row is last-write-wins across an at-least-once delivery
 * stream, so a redelivered or racing event could observe a row that already
 * says `active` and conclude a transition it did not witness — or miss one it
 * did. `previous_attributes` is immutable and travels with the delivery, so the
 * same event always decides the same way however many times it arrives.
 */
function previousStatusFromEvent(event: Stripe.Event): string | undefined {
  const previous = (event.data as unknown as { previous_attributes?: { status?: string } | null })
    .previous_attributes;
  return previous?.status;
}

/**
 * Bucket a Stripe subscription status into the closed enum the analytics rail
 * accepts. Unknown/new Stripe statuses collapse to `other` rather than leaking
 * an unbounded string into the log stream.
 */
function bucketPreviousStatus(status: string): NonNullable<ServerEventProps['from']> {
  switch (status) {
    case 'trialing':
    case 'past_due':
    case 'unpaid':
    case 'incomplete':
    case 'paused':
      return status;
    default:
      return 'other';
  }
}

/**
 * Bucket Stripe's `cancellation_details.reason` for the churn event. Stripe
 * leaves it null for subscriptions that simply ended, so `undefined` is a
 * normal outcome and means "Stripe recorded no reason", not "no reason".
 */
function churnReasonFromEvent(event: Stripe.Event): ServerEventProps['churnReason'] {
  const reason = (
    event.data.object as unknown as {
      cancellation_details?: { reason?: string | null } | null;
    }
  ).cancellation_details?.reason;
  if (!reason) return undefined;
  if (reason === 'cancellation_requested') return 'requested';
  if (reason === 'payment_failed') return 'payment_failed';
  if (reason === 'payment_disputed') return 'payment_disputed';
  return 'other';
}

/**
 * Reverse-map a live Stripe price id back to our planId via the per-tier price
 * env vars. A plan change made in the Stripe billing portal swaps the
 * subscription's price but never re-stamps OUR metadata, so resolving plan
 * from the metadata alone would keep entitlement on the old tier. Deriving it
 * from the price the subscription actually carries fixes that. Returns null
 * when the price isn't one of ours (env unset — e.g. local/test — or a price
 * we don't sell), so callers fall back to metadata.
 *
 * Reads the tier's LEGACY price envs too (ADR 0042): a household that bought
 * Garden at $4.99 renews on that Stripe price for as long as it stays
 * subscribed, and its renewal events must keep resolving to Garden after the
 * tier is sold at $2.99 — otherwise the first renewal after the repricing
 * would drop a paying household to the free tier.
 */
function planIdFromPriceId(priceId: string | null | undefined): PlanId | null {
  if (!priceId) return null;
  for (const plan of Object.values(PLANS)) {
    for (const env of allPriceEnvs(plan)) {
      if (process.env[env] === priceId) return plan.id;
    }
  }
  return null;
}

export function deltaForStripeEvent(event: Stripe.Event): SubscriptionDelta | null {
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const session = event.data.object;
      // An identification top-up is a one-time payment that changes NOTHING
      // on the subscription row: no plan, no cadence, no customer write. It
      // is applied by `applyStripeEvent` before this function is consulted;
      // returning null here keeps an unpaid (deferred) top-up from being
      // read as a malformed lifetime purchase and logged as one.
      if (isIdentifyTopUpSession(session)) return null;
      const householdId = session.metadata?.householdId ?? session.client_reference_id ?? '';
      if (!householdId) return null;
      const planId = planIdFromMetadata(event, session.metadata);
      if (!planId) return null;
      const stripeCustomerId =
        typeof session.customer === 'string' ? session.customer : session.customer?.id;
      // Be defensive reading `mode`/`payment_status` — cast the object.
      const mode = (session as unknown as { mode?: string }).mode;
      const paymentStatus = (session as unknown as { payment_status?: string }).payment_status;
      if (mode === 'payment') {
        // Lifetime one-time purchase. Only grant entitlement once Stripe says
        // the charge is paid; deferred/async payment methods complete later.
        // No subscription is created, so we CLEAR any stale stripeSubscriptionId
        // and currentPeriodEnd (a prior subscriber upgrading to lifetime would
        // otherwise leave a phantom subscription on the row — and a later
        // subscription.deleted for that old sub would wrongly downgrade this
        // now-permanent household). `applyStripeEvent` also cancels the old
        // Stripe subscription so no such events ever fire. Entitlement is
        // permanent and resolves off planId alone.
        if (paymentStatus !== 'paid') return null;
        return {
          householdId,
          fields: {
            planId,
            stripeCustomerId,
            status: 'active',
            stripeSubscriptionId: null,
            currentPeriodEnd: null,
            // Durable record of what was bought outright. Every other field
            // here describes a subscription and is cleared or overwritten by
            // later subscription events; this one is what lets the household
            // fall back to the tier it actually paid for.
            lifetimePlanId: planId,
            // No subscription remains, so any pending cancellation notice
            // from the replaced one must not linger.
            cancelAtPeriodEnd: false,
          },
        };
      }
      // mode==='subscription' (or undefined → treat as subscription for
      // back-compat with the existing recurring checkout flow).
      //
      // The same rigour the lifetime branch above applies: a completed Session
      // is not evidence that anything was paid. When the first invoice fails,
      // Stripe still completes the Session — with `payment_status: 'unpaid'`
      // and a subscription whose status is `incomplete`. Stamping 'active'
      // there handed a household full paid caps for a subscription that had
      // collected nothing.
      //
      // Only two payment_status values mean the household is entitled:
      //   'paid'                → money settled; the subscription is active.
      //   'no_payment_required' → nothing was owed at checkout, which in
      //                           subscription mode is a trial (a
      //                           100%-off coupon looks the same and is
      //                           corrected within seconds by the
      //                           customer.subscription.created event, which
      //                           carries the authoritative status).
      // Anything else grants nothing here. Nothing is lost by waiting: we
      // stamp our metadata onto `subscription_data` too, so
      // customer.subscription.created/updated arrive with the householdId and
      // the real status, and record the ids then.
      const settledStatus =
        paymentStatus === 'paid'
          ? 'active'
          : paymentStatus === 'no_payment_required'
            ? 'trialing'
            : null;
      if (!settledStatus) {
        logger.warn(
          {
            stripeEventId: event.id,
            type: event.type,
            householdId,
            paymentStatus: paymentStatus ?? null,
          },
          'stripe_checkout_session_unsettled_no_grant'
        );
        return null;
      }

      // `status` is still not GUESSED. Where Stripe expanded the subscription
      // onto the Session it carries the authoritative status, and that always
      // wins over the value inferred from payment_status above; the inference
      // is only the fallback for the ordinary unexpanded event, and it infers
      // `trialing` rather than `active` for a trial, which is the thing the
      // old hardcoded 'active' got wrong.
      const expandedStatus =
        typeof session.subscription === 'object' && session.subscription
          ? (session.subscription as unknown as { status?: string }).status
          : undefined;
      return {
        householdId,
        fields: {
          planId,
          stripeCustomerId,
          stripeSubscriptionId:
            typeof session.subscription === 'string'
              ? session.subscription
              : session.subscription?.id,
          // Stripe's own expanded status when it gave us one, otherwise the
          // status the settled payment implies.
          status: expandedStatus ?? settledStatus,
        },
      };
    }
    case 'customer.subscription.updated':
    case 'customer.subscription.created': {
      const sub = event.data.object;
      const householdId = (sub.metadata?.householdId as string | undefined) ?? '';
      if (!householdId) return null;
      // Prefer the plan the subscription's LIVE price maps to over our
      // one-time-stamped metadata: a portal-initiated plan switch changes the
      // price but not the metadata, so trusting metadata would freeze the
      // household on the old tier's caps. Fall back to metadata when the price
      // isn't recognized (price envs unset, e.g. local/test).
      const item = sub.items?.data?.[0];
      const priceId = typeof item?.price === 'string' ? item.price : item?.price?.id;
      const planId = planIdFromPriceId(priceId) ?? planIdFromMetadata(event, sub.metadata);
      if (!planId) return null;
      // current_period_end moved off the top-level Subscription object in
      // newer Stripe API versions and now lives on the subscription item.
      const periodEnd =
        (sub as unknown as { current_period_end?: number }).current_period_end ??
        sub.items?.data?.[0]?.current_period_end;
      return {
        householdId,
        fields: {
          planId,
          stripeSubscriptionId: sub.id,
          status: sub.status,
          currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000).toISOString() : undefined,
          // Always written, never left undefined: re-subscribing after a
          // cancellation must clear the flag, and `undefined` would leave the
          // stale `true` in place and keep telling the household its plan is
          // ending when it no longer is.
          cancelAtPeriodEnd:
            (sub as unknown as { cancel_at_period_end?: boolean }).cancel_at_period_end === true,
        },
      };
    }
    case 'customer.subscription.deleted': {
      const sub = event.data.object;
      const householdId = (sub.metadata?.householdId as string | undefined) ?? '';
      if (!householdId) return null;
      return {
        householdId,
        fields: { planId: 'seedling', status: 'canceled' },
      };
    }
    default:
      return null;
  }
}

/**
 * The log message emitted when Stripe says money settled and this function
 * produced no grant of any kind.
 *
 * Exported as a named constant because it is half of a contract that spans
 * two languages: the `stripe_webhook_no_grant` metric filter in
 * `infrastructure/modules/monitoring/main.tf` matches this exact string, and
 * the alarm on that metric is the only thing that turns "a household paid and
 * received nothing" into a notification. `scripts/check-observability.mjs`
 * reads the literal out of this file and asserts Terraform still matches it,
 * so renaming it here without moving the filter fails the gate rather than
 * silently un-alarming the path.
 */
export const PAID_NO_GRANT_LOG_MESSAGE = 'stripe_event_paid_no_grant';

/**
 * Shout when a PAID checkout event reached the end of `applyStripeEvent`
 * without granting anything.
 *
 * The hole this closes: an identification top-up whose `credits` metadata is
 * missing or nonsensical makes `identifyTopUpGrantFromEvent` return null, and
 * `deltaForStripeEvent` returns null for every top-up session by design — so
 * the event fell out of a bare `return` with no log line at all. The customer
 * was charged $1.99, received no credits, and nothing anywhere recorded it:
 * Stripe's delivery log showed a 200 and the alarm had nothing to fire on.
 *
 * Deliberately keyed on `payment_status === 'paid'` for the two checkout
 * events and nothing else, so it cannot fire on the paths that are correctly
 * silent: an unpaid or deferred session (no money has moved yet), a trial
 * (`no_payment_required`), a subscription lifecycle event, or an
 * invoice/email-only event. Every occurrence means money was taken and
 * nothing was delivered.
 *
 * It logs and returns rather than throwing. Retrying cannot help — the broken
 * metadata is fixed on the Session, so every redelivery would fail the same
 * way until Stripe gave up — and refusing the webhook would only replace a
 * silent failure with a wall of 5xx. The grant has to be made by hand from
 * the session id this line carries.
 */
function warnPaidEventGrantedNothing(event: Stripe.Event): void {
  if (
    event.type !== 'checkout.session.completed' &&
    event.type !== 'checkout.session.async_payment_succeeded'
  ) {
    return;
  }
  const session = event.data.object as unknown as {
    id?: string;
    mode?: string;
    payment_status?: string;
    metadata?: Record<string, string> | null;
    client_reference_id?: string | null;
  };
  if (session.payment_status !== 'paid') return;
  logger.error(
    {
      stripeEventId: event.id,
      type: event.type,
      stripeSessionId: session.id ?? null,
      mode: session.mode ?? null,
      // Both identity routes, because which one is missing is the whole
      // diagnosis when the grant could not be attributed to a household.
      householdId: session.metadata?.householdId ?? null,
      clientReferenceId: session.client_reference_id ?? null,
      // The two metadata fields a grant is reconstructed from. Stamped by us
      // at checkout, so printing them says exactly which contract broke.
      purchase: session.metadata?.purchase ?? null,
      credits: session.metadata?.credits ?? null,
      planId: session.metadata?.planId ?? null,
    },
    PAID_NO_GRANT_LOG_MESSAGE
  );
}

/**
 * Record a Stripe event id in the dedupe ledger. Returns `true` the first
 * time an id is seen, `false` on a redelivery.
 *
 * NOTE on ordering: the ledger is written AFTER the subscription update is
 * applied (see applyStripeEvent). Recording first would mean a failed apply
 * is permanently skipped when Stripe retries — the retry would hit the
 * ledger, see "duplicate", and drop the event. Ordinary field-only events
 * can be re-applied safely (last-write-wins fields, guarded against
 * out-of-order delivery by `lastStripeEventCreated`). Lifetime grants first
 * consult this ledger because canceling a Stripe subscription is an external
 * side effect that a completed redelivery must not repeat.
 * The ledger row carries a 30-day TTL so the table sweeps it automatically.
 */
export async function recordStripeEventOnce(eventId: string): Promise<boolean> {
  const ttl = Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60;
  try {
    await dynamodb.send(
      new PutCommand({
        TableName: TABLE_NAME,
        Item: {
          PK: `STRIPE_EVENT#${eventId}`,
          SK: 'METADATA',
          entityType: 'StripeEvent',
          ttl,
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      })
    );
    return true;
  } catch (err) {
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
      return false;
    }
    throw err;
  }
}

const STRIPE_EVENT_CLAIM_LEASE_SECONDS = 5 * 60;

type StripeEventClaim =
  { state: 'claimed'; owner: string } | { state: 'processing' } | { state: 'completed' };

/**
 * Atomically claims a lifetime event before its external cancellation side
 * effect. A plain read-then-write dedupe check lets concurrent deliveries both
 * read "missing" and both call Stripe. The conditional put elects exactly one
 * worker; contenders distinguish an in-flight claim (retryable failure) from
 * a completed event (safe success). The short lease permits recovery if a
 * Lambda dies while holding the claim, while the Stripe cancellation request
 * also carries a stable event-scoped idempotency key below.
 */
async function claimLifetimeStripeEvent(eventId: string): Promise<StripeEventClaim> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const now = Math.floor(Date.now() / 1000);
    const owner = randomUUID();
    try {
      await dynamodb.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: {
            PK: `STRIPE_EVENT#${eventId}`,
            SK: 'METADATA',
            entityType: 'StripeEvent',
            status: 'processing',
            claimOwner: owner,
            leaseExpiresAt: now + STRIPE_EVENT_CLAIM_LEASE_SECONDS,
            ttl: now + 30 * 24 * 60 * 60,
          },
          ConditionExpression:
            'attribute_not_exists(PK) OR (#status = :processing AND #leaseExpiresAt < :now)',
          ExpressionAttributeNames: {
            '#status': 'status',
            '#leaseExpiresAt': 'leaseExpiresAt',
          },
          ExpressionAttributeValues: {
            ':processing': 'processing',
            ':now': now,
          },
        })
      );
      return { state: 'claimed', owner };
    } catch (err) {
      if (!(err instanceof Error) || err.name !== 'ConditionalCheckFailedException') throw err;
      const existing = await dynamodb.send(
        new GetCommand({
          TableName: TABLE_NAME,
          Key: { PK: `STRIPE_EVENT#${eventId}`, SK: 'METADATA' },
          ProjectionExpression: '#status',
          ExpressionAttributeNames: { '#status': 'status' },
          ConsistentRead: true,
        })
      );
      // The holder may have released a failed claim between our conditional
      // failure and this read. Retry the claim once instead of treating that
      // transient absence as a completed event.
      if (!existing.Item) continue;
      return existing.Item.status === 'processing'
        ? { state: 'processing' }
        : { state: 'completed' };
    }
  }
  throw new Error(`Unable to claim Stripe event ${eventId}`);
}

async function completeLifetimeStripeEvent(eventId: string, owner: string): Promise<void> {
  await dynamodb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK: `STRIPE_EVENT#${eventId}`, SK: 'METADATA' },
      UpdateExpression:
        'SET #status = :completed, #completedAt = :completedAt REMOVE #claimOwner, #leaseExpiresAt',
      ConditionExpression: '#status = :processing AND #claimOwner = :owner',
      ExpressionAttributeNames: {
        '#status': 'status',
        '#completedAt': 'completedAt',
        '#claimOwner': 'claimOwner',
        '#leaseExpiresAt': 'leaseExpiresAt',
      },
      ExpressionAttributeValues: {
        ':completed': 'completed',
        ':completedAt': new Date().toISOString(),
        ':processing': 'processing',
        ':owner': owner,
      },
    })
  );
}

async function releaseLifetimeStripeEvent(eventId: string, owner: string): Promise<void> {
  try {
    await dynamodb.send(
      new DeleteCommand({
        TableName: TABLE_NAME,
        Key: { PK: `STRIPE_EVENT#${eventId}`, SK: 'METADATA' },
        ConditionExpression: '#status = :processing AND #claimOwner = :owner',
        ExpressionAttributeNames: { '#status': 'status', '#claimOwner': 'claimOwner' },
        ExpressionAttributeValues: { ':processing': 'processing', ':owner': owner },
      })
    );
  } catch (err) {
    // A lease takeover/completion means this invocation no longer owns the
    // claim. Never delete the successor's state.
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') return;
    throw err;
  }
}

async function clearPendingStripeCancellation(
  householdId: string,
  subscriptionId: string
): Promise<void> {
  try {
    await dynamodb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { PK: `HOUSEHOLD#${householdId}`, SK: 'METADATA' },
        UpdateExpression: 'REMOVE #pendingStripeCancellationId',
        ConditionExpression: '#pendingStripeCancellationId = :subscriptionId',
        ExpressionAttributeNames: {
          '#pendingStripeCancellationId': 'pendingStripeCancellationId',
        },
        ExpressionAttributeValues: { ':subscriptionId': subscriptionId },
      })
    );
  } catch (err) {
    // Another transition replaced/cleared the marker; never remove its value.
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') return;
    throw err;
  }
}

/**
 * Grant the credit pack a PAID identification top-up checkout bought.
 *
 * Idempotent on the Stripe Checkout Session id, independently of the dedupe
 * ledger: the pack row's key IS the session id and it is created with a
 * conditional put, so a second delivery of the same event — or a retry
 * after a crash between the grant and the ledger write — creates nothing.
 * The ledger is then written AFTER the grant, in the same order as every
 * other event here (see `recordStripeEventOnce`), and the audit line is
 * gated on the grant actually having been created, which is the one signal
 * that is exactly-once by construction.
 *
 * Never touches the household METADATA row: a top-up is not entitlement.
 */
async function applyIdentifyTopUpGrant(
  event: Stripe.Event,
  grant: IdentifyTopUpGrant
): Promise<void> {
  const granted = await grantCreditPack({
    ...grant,
    validityDays: IDENTIFY_TOP_UP_PACK.validityDays,
  });
  const isNew = await recordStripeEventOnce(event.id);
  if (!isNew) {
    logger.info({ stripeEventId: event.id, type: event.type }, 'stripe_event_duplicate_reapplied');
  }
  if (!granted) {
    logger.info(
      {
        stripeEventId: event.id,
        householdId: grant.householdId,
        stripeSessionId: grant.stripeSessionId,
      },
      'identify_top_up_duplicate_grant_skipped'
    );
    return;
  }
  logger.info(
    {
      householdId: grant.householdId,
      stripeSessionId: grant.stripeSessionId,
      credits: grant.credits,
      purchasedAt: grant.purchasedAt,
    },
    'identify_top_up_granted'
  );
  audit('billing.identify_top_up_granted', {
    householdId: grant.householdId,
    metadata: {
      stripeEventType: event.type,
      stripeSessionId: grant.stripeSessionId,
      credits: grant.credits,
      purchasedAt: grant.purchasedAt,
    },
  });
}

/**
 * Apply a paid gift purchase (ADR 0028): create the gift and its code, once.
 * Same shape as `applyIdentifyTopUpGrant`: the grant is exactly-once by
 * construction (the Session id keys the gift row), the ledger is written
 * after it, and the audit line is gated on the gift actually having been
 * created. Never touches any household METADATA row — a purchase is not a
 * redemption, and the buyer's household is not the recipient.
 */
async function applyGiftPurchase(event: Stripe.Event, grant: GiftPurchaseGrant): Promise<void> {
  const granted = await grantGiftPurchase(grant);
  const isNew = await recordStripeEventOnce(event.id);
  if (!isNew) {
    logger.info({ stripeEventId: event.id, type: event.type }, 'stripe_event_duplicate_reapplied');
  }
  if (!granted) {
    logger.info(
      { stripeEventId: event.id, stripeSessionId: grant.stripeSessionId },
      'gift_subscription_duplicate_grant_skipped'
    );
    return;
  }
  logger.info(
    {
      stripeSessionId: grant.stripeSessionId,
      planId: grant.planId,
      months: grant.months,
      buyerUserId: grant.buyerUserId,
      purchasedAt: grant.purchasedAt,
    },
    'gift_subscription_granted'
  );
  audit('billing.gift_subscription_granted', {
    actorId: grant.buyerUserId,
    metadata: {
      stripeEventType: event.type,
      stripeSessionId: grant.stripeSessionId,
      planId: grant.planId,
      months: grant.months,
      purchasedAt: grant.purchasedAt,
    },
  });
}

export async function applyStripeEvent(event: Stripe.Event): Promise<void> {
  // Money-lifecycle emails, `charge` phase (ADR 0023): receipt, renewal
  // notice, payment failure, card expiring. Dispatched BEFORE any branch
  // here for two reasons. Their events — invoice.paid, invoice.upcoming,
  // invoice.payment_failed, customer.source.expiring — carry no subscription
  // delta, so the short-circuit below would drop them; and a one-time
  // purchase handled by an earlier `return` (a credit pack) still deserves
  // its receipt, because the charge is already final at Stripe whatever this
  // function then does with our row. Never throws.
  await dispatchBillingEmails(event, 'charge');

  // Record trial consumption FIRST and independently of the delta. It is a
  // write-once fact that must outlive cancellation, it is not subject to the
  // out-of-order guard (a late older event revealing a trial is still true),
  // and it must be recorded even for events that grant nothing — an
  // `incomplete` trial checkout still burned the trial. It also sits ahead of
  // the top-up return below so no early exit can ever skip it (a top-up is
  // mode:'payment', which eventConsumesTrial never counts, so this is
  // ordering hygiene rather than a live case).
  if (eventConsumesTrial(event)) {
    const trialHouseholdId = householdIdFromEvent(event);
    if (trialHouseholdId) await markTrialConsumed(trialHouseholdId);
  }

  // A plan Checkout Session nobody paid reached its `expires_at`. Nothing to
  // grant; the household's hold on further checkouts is released early —
  // otherwise it lifts on its own once the marker is older than
  // PENDING_CHECKOUT_WINDOW_MS. Only when the endpoint is subscribed to this
  // event (it is optional: docs/external-services-setup.md), and only for the
  // Session named, never for whatever happens to be pending now. A top-up
  // Session holds no marker; its id would not match, and it is skipped
  // outright so the log line below cannot misdescribe it.
  if (event.type === 'checkout.session.expired') {
    const session = event.data.object as unknown as { id?: string };
    const householdId = householdIdFromEvent(event);
    if (session.id && householdId && !isIdentifyTopUpSession(event.data.object)) {
      const released = await clearPendingCheckout(householdId, session.id);
      logger.info(
        { stripeEventId: event.id, householdId, stripeSessionId: session.id, released },
        released ? 'pending_checkout_released_on_expiry' : 'pending_checkout_expiry_not_pending'
      );
    }
    return;
  }

  // A paid identification top-up is its own apply path: credits, not
  // entitlement. Branch before the subscription delta so the subscription
  // machinery (ordering guard, lifetime claim, lifecycle analytics) never
  // sees it. It sits AFTER the email dispatch above precisely because that
  // comment names this `return` as the one a receipt must survive.
  const topUpGrant = identifyTopUpGrantFromEvent(event);
  if (topUpGrant) {
    await applyIdentifyTopUpGrant(event, topUpGrant);
    return;
  }

  // A paid gift purchase (ADR 0028) is likewise its own apply path: a gift
  // row and a code, never a household. A gift Session carries no householdId
  // and no client_reference_id, so an UNPAID one falls through the delta
  // below to a silent null, and a PAID one whose metadata is broken reaches
  // `warnPaidEventGrantedNothing` — the alarmed path — instead of a guess.
  const giftGrant = giftPurchaseFromEvent(event);
  if (giftGrant) {
    await applyGiftPurchase(event, giftGrant);
    return;
  }

  const delta = deltaForStripeEvent(event);
  if (!delta) {
    // The one exit from this function that a paid event can reach having
    // granted nothing at all. Everything below logs its own reason before
    // returning; this was a bare `return`, which is how a charged-and-not-
    // delivered top-up became invisible. See warnPaidEventGrantedNothing.
    warnPaidEventGrantedNothing(event);
    return;
  }

  /**
   * The paid tier the household held when a `customer.subscription.deleted`
   * arrived — captured before the delta overwrites `planId`.
   *
   * It cannot be read off `delta.fields.planId`: that is 'seedling' (the tier
   * they fall TO), or, for a household with a lifetime purchase underneath,
   * the tier they KEEP. Neither is the thing that churned. Left undefined for
   * every other event type and for a household that was already on seedling —
   * a subscription ending for a household with no paid tier is not churn.
   */
  let churnedFromPlan: PlanId | undefined;

  // Guard a lifetime household against a stale `subscription.deleted` wiping
  // its permanent grant. A lifetime purchase CLEARS the stored
  // stripeSubscriptionId (and cancels the old sub below); if a deletion then
  // arrives for a subscription this household no longer references — or for a
  // household with no subscription on file at all — it must NOT downgrade to
  // seedling. (created/updated are not guarded: they re-assert a subscription
  // id, so they only ever move the row toward a consistent subscribed state,
  // and the out-of-order `event.created` guard already protects them.)
  if (event.type === 'customer.subscription.deleted') {
    const deletedSubId = (event.data.object as unknown as { id?: string }).id;
    const current = await getHouseholdSubscription(delta.householdId);
    churnedFromPlan = current.planId;
    // A household that bought a tier outright keeps it forever. Cancelling a
    // subscription taken out ON TOP of a lifetime purchase must fall back to
    // what was paid for permanently, never to seedling — otherwise a
    // one-time purchase is silently destroyed by a later, unrelated
    // cancellation, with no refund path.
    if (current.lifetimePlanId) {
      logger.info(
        {
          stripeEventId: event.id,
          householdId: delta.householdId,
          lifetimePlanId: current.lifetimePlanId,
        },
        'stripe_event_cancellation_restored_lifetime_tier'
      );
      delta.fields.planId = current.lifetimePlanId;
    }
    if (!current.stripeSubscriptionId || current.stripeSubscriptionId !== deletedSubId) {
      logger.info(
        {
          stripeEventId: event.id,
          type: event.type,
          householdId: delta.householdId,
          deletedSubscriptionId: deletedSubId ?? null,
          householdSubscriptionId: current.stripeSubscriptionId ?? null,
        },
        'stripe_event_subscription_mismatch_skipped'
      );
      return;
    }
  }

  // A paid lifetime checkout clears the active subscription. Capture the exact
  // subscription recorded when Checkout began; legacy/in-flight sessions fall
  // back to an internal pending marker or the currently stored id.
  const isLifetimeGrant =
    (event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded') &&
    (event.data.object as unknown as { mode?: string }).mode === 'payment' &&
    delta.fields.stripeSubscriptionId === null;
  let lifetimeClaimOwner: string | undefined;
  let lifetimeClaimSettled = false;
  let priorSubscriptionId: string | undefined;
  if (isLifetimeGrant) {
    const claim = await claimLifetimeStripeEvent(event.id);
    if (claim.state === 'completed') {
      logger.info(
        { stripeEventId: event.id, type: event.type, householdId: delta.householdId },
        'stripe_event_duplicate_lifetime_skipped'
      );
      return;
    }
    if (claim.state === 'processing') {
      // Do not acknowledge a competing delivery while its owner may still
      // fail: a retryable error lets Stripe deliver again, whereas an early
      // 2xx could lose the cancellation permanently.
      throw new Error(`Stripe event ${event.id} is already being processed`);
    }
    lifetimeClaimOwner = claim.owner;
  }

  try {
    if (isLifetimeGrant) {
      const metadata = (
        event.data.object as unknown as { metadata?: Record<string, string> | null }
      ).metadata;
      const state = await getHouseholdBillingState(delta.householdId);
      priorSubscriptionId =
        metadata?.replacesSubscriptionId ??
        state.pendingStripeCancellationId ??
        state.stripeSubscriptionId;
    }

    // Apply FIRST, including an internal cancellation retry marker. The
    // event.created condition must succeed before any external cancellation:
    // otherwise a stale lifetime event could cancel a newer active subscription
    // and only then discover that its DDB update was out of order. If Stripe
    // cancellation fails after this write, the marker (and Checkout metadata)
    // preserve the exact target for redelivery even though the active id is now
    // cleared from the public subscription state.
    // A settled checkout also releases the household's hold on further
    // checkouts, in the SAME write that records what was bought: after it the
    // row carries a subscription id or a lifetime tier, and the permanent
    // guards take over from the marker. Unconditional on the Session id
    // because the guard allows one pending plan checkout at a time, so a
    // settled plan checkout for this household is the pending one. An
    // UNSETTLED completion (`payment_status` neither paid nor
    // no_payment_required) never reaches here — `deltaForStripeEvent` returned
    // null — and leaves the marker to lapse on its own.
    const settlesPendingCheckout =
      event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded';
    const fields = {
      ...delta.fields,
      ...(isLifetimeGrant ? { pendingStripeCancellationId: priorSubscriptionId ?? null } : {}),
      ...(settlesPendingCheckout
        ? { pendingCheckoutSessionId: null, pendingCheckoutAt: null }
        : {}),
    };
    const applied = await updateHouseholdSubscription(delta.householdId, fields, event.created);
    if (!applied) {
      if (lifetimeClaimOwner) {
        await completeLifetimeStripeEvent(event.id, lifetimeClaimOwner);
        lifetimeClaimSettled = true;
      }
      logger.info(
        { stripeEventId: event.id, type: event.type, householdId: delta.householdId },
        'stripe_event_out_of_order_skipped'
      );
      return;
    }

    if (priorSubscriptionId) {
      try {
        const stripe = await getStripe();
        await stripe.subscriptions.cancel(
          priorSubscriptionId,
          {},
          { idempotencyKey: `lifetime-cancel:${event.id}` }
        );
        await clearPendingStripeCancellation(delta.householdId, priorSubscriptionId);
        logger.info(
          { householdId: delta.householdId, subscriptionId: priorSubscriptionId },
          'lifetime_grant_canceled_prior_subscription'
        );
      } catch (err) {
        logger.error(
          { err, householdId: delta.householdId, subscriptionId: priorSubscriptionId },
          'lifetime_grant_cancel_prior_subscription_failed'
        );
        throw err;
      }
    }

    if (lifetimeClaimOwner) {
      await completeLifetimeStripeEvent(event.id, lifetimeClaimOwner);
      lifetimeClaimSettled = true;
    }

    const isNew = isLifetimeGrant ? true : await recordStripeEventOnce(event.id);
    if (!isNew) {
      logger.info(
        { stripeEventId: event.id, type: event.type },
        'stripe_event_duplicate_reapplied'
      );
    }

    logger.info(
      { householdId: delta.householdId, fields: delta.fields, msg: 'subscription_updated' },
      'subscription_updated'
    );
    audit('billing.subscription_changed', {
      householdId: delta.householdId,
      metadata: { stripeEventType: event.type, fields: delta.fields },
    });
    // The household's own audit log (#675): a plan change, a failed payment
    // or a recovered one, read from the status this webhook just recorded.
    // Gated on the dedupe ledger like the analytics below, so a redelivery
    // does not write the entry twice. Resolves in every case — it can never
    // turn an applied event into a retried one.
    if (isNew) {
      await recordBillingTransition(delta.householdId, event, delta.fields);
    }

    // ---------------------------------------------------------------------
    // Subscription lifecycle analytics. Three server events, one per real
    // transition, all gated on `isNew` (the dedupe ledger) so an at-least-once
    // Stripe redelivery can re-apply its idempotent fields without counting
    // revenue twice:
    //
    //   subscription_activated   — checkout finished. For every recurring plan
    //                              this is a TRIAL START, not revenue.
    //   subscription_paid        — Stripe moved the subscription to `active`,
    //                              which it only does once an invoice is paid.
    //                              This is the money-moved signal.
    //   subscription_deactivated — the subscription was deleted at Stripe.
    // ---------------------------------------------------------------------

    // CONFIRMED checkout signal. The client fires `subscription_upgraded` at
    // checkout START (intent); this is its server-confirmed counterpart, emitted
    // once a household actually completes checkout on a paid plan. The Stripe
    // webhook is the source of truth.
    //
    // NOT a revenue number for recurring plans. `createCheckoutSession` gives
    // a household's FIRST subscription a trial (`trial_period_days: 14`, or a
    // `trial_end` on the no-card trial's end date — see `checkoutTrialFor`),
    // so at the moment this fires that household has usually started a free
    // trial and no money has moved. A household with no trial left gets
    // neither, and its first invoice is charged at checkout — that
    // case reaches here only with `payment_status: 'paid'`, because an
    // unsettled session now grants nothing at all.
    // `interval: 'lifetime'` is the exception: a `mode: 'payment'` one-time
    // purchase has no trial, and the delta is only built once Stripe reports
    // `payment_status: 'paid'`, so those really are revenue here. Paid
    // conversion for the recurring plans is `subscription_paid` below.
    //
    // We restrict the emit to the CHECKOUT completion events, which are the
    // actual conversion moment and fire exactly once per purchase.
    //
    // `customer.subscription.updated` is excluded because it fires on every
    // renewal, plan change, and metadata edit, and would inflate the count.
    // `customer.subscription.created` is excluded because it accompanies the
    // checkout event for every subscription this app creates, so counting both
    // would double-count one conversion. A subscription created outside
    // checkout — by hand in the Stripe dashboard, say — therefore records no
    // conversion, which is correct: nobody converted.
    //
    // This used to de-duplicate on `status === 'active'` instead, which worked
    // only because checkout.session.completed stamped that status itself while
    // subscription.created carried the real `trialing`. That stamp was a guess
    // about state the event does not carry, and it made every trialing
    // household look active — so the de-duplication now keys on the event,
    // which is the thing that is actually one-per-purchase.
    //
    // Gated on `isNew`: an ordinary Stripe webhook REDELIVERY can re-apply its
    // idempotent fields, but the ledger prevents the conversion emit from being
    // counted twice. Completed lifetime redeliveries return earlier, before the
    // cancellation side effect or this analytics path.
    //
    // Best-effort + fire-and-forget: `capture` never throws and we `void` its
    // promise, so an analytics outage can NEVER 5xx the webhook (which would make
    // Stripe retry an already-applied delivery).
    const isActivationEvent =
      event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded';
    const activatedPlan = delta.fields.planId;
    if (isNew && isActivationEvent && activatedPlan && activatedPlan !== 'seedling') {
      void capture(delta.householdId, 'subscription_activated', {
        plan: activatedPlan,
        interval: intervalFromEvent(event),
      });
    }

    // PAID CONVERSION. The number the business actually wants: did a trial ever
    // turn into money?
    //
    // Signal: `customer.subscription.updated` where `previous_attributes.status`
    // shows the subscription was NOT `active` and now is. Chosen over the first
    // `invoice.payment_succeeded` for four reasons, argued in full in the PR:
    //
    //  1. It is already delivered. `customer.subscription.updated` is on the
    //     endpoint's event list (docs/external-services-setup.md);
    //     `invoice.payment_succeeded` is not, so an invoice-based handler would
    //     ship dark and produce nothing until someone edits the Stripe
    //     dashboard — the same "instrumented but silent" failure this change
    //     exists to remove.
    //  2. Stripe only moves a subscription to `active` after an invoice has
    //     been PAID. A trial whose first charge fails goes to `past_due` /
    //     `unpaid` / `incomplete`, never `active`. So the transition is
    //     money-gated without us inspecting an invoice at all. When that
    //     household later fixes its card, `past_due → active` fires this event
    //     with `from: 'past_due'` — real revenue, correctly distinguished from
    //     a new conversion.
    //  3. The subscription object carries our `householdId` metadata. An
    //     Invoice does not (we stamp sessions and subscriptions, not invoices),
    //     so an invoice handler would need an extra Stripe lookup to find the
    //     household — a network call inside the webhook, and a new failure mode.
    //  4. "First" paid invoice needs durable state to identify. Renewals also
    //     emit `invoice.payment_succeeded`, so counting only the first means
    //     storing a per-household marker. A status TRANSITION is self-describing
    //     and needs no extra state at all.
    //
    // Known limits, stated rather than hidden:
    //  - A first invoice discounted to $0 by a 100%-off coupon still moves the
    //    subscription to `active`, so it would count here as a paid conversion
    //    for zero cents. We issue no coupons today; if that changes, this is
    //    the line to revisit.
    //  - A subscription created ALREADY `active` (no trial: a household that
    //    already had a card trial, or whose no-card trial has ended or ends
    //    within two days — see `checkoutTrialFor`) never makes this transition
    //    and so records nothing here. Its checkout completion is recorded by
    //    `subscription_activated` above, with `payment_status: 'paid'`.
    //
    // Renewals, plan changes, metadata edits and `cancel_at_period_end` toggles
    // all arrive as `customer.subscription.updated` with `status` absent from
    // `previous_attributes` — the status did not change — so they are silent.
    const previousStatus =
      event.type === 'customer.subscription.updated' ? previousStatusFromEvent(event) : undefined;
    const paidPlan = delta.fields.planId;
    if (
      isNew &&
      previousStatus !== undefined &&
      previousStatus !== 'active' &&
      delta.fields.status === 'active' &&
      paidPlan &&
      paidPlan !== 'seedling'
    ) {
      void capture(delta.householdId, 'subscription_paid', {
        plan: paidPlan,
        interval: intervalFromEvent(event),
        from: bucketPreviousStatus(previousStatus),
      });

      // Ad-conversion report (docs/paid-acquisition-readiness.md). Same
      // guard as `capture` above — fires exactly once per household's first
      // paid transition, never on a webhook redelivery. Inert until a real
      // GOOGLE_ADS_*/META_CAPI_* credential is configured; see
      // adConversions.ts. No email hash is available at this seam (the
      // webhook carries a Stripe customer id, not the household admin's
      // email), so match quality here is lower than at signup until a
      // future pass reads it through — documented as a known gap, not
      // silently assumed away.
      void reportAdConversion('subscription_paid', {
        plan: paidPlan,
        valueUsd: getPlan(paidPlan).monthlyPrice,
      });
    }

    // CHURN. Mirrors `subscription_activated` at the other end of the
    // lifecycle. `customer.subscription.deleted` is the only honest churn
    // signal we have: the subscription is gone at Stripe.
    //
    // Deliberately NOT the frontend's `subscription_canceled`, whose documented
    // trigger is "user opened the billing portal" — a name that overstates what
    // it measures, since opening the portal is not cancelling. That event stays
    // unwired.
    //
    // `churnedFromPlan` is the tier the household actually lost, read before
    // the delta rewrote `planId` (see its declaration). A household already on
    // seedling emits nothing — a subscription ending for a household with no
    // paid tier is not churn. A lifetime household DOES emit: the recurring
    // subscription really ended, even though the permanent grant underneath it
    // survives and `delta.fields.planId` was restored to it.
    //
    // The mismatch and lifetime guards above `return` before this point, so a
    // deletion for a subscription this household no longer references is never
    // counted.
    if (
      isNew &&
      event.type === 'customer.subscription.deleted' &&
      churnedFromPlan &&
      churnedFromPlan !== 'seedling'
    ) {
      const churnProps: ServerEventProps = {
        plan: churnedFromPlan,
        interval: intervalFromEvent(event),
      };
      const churnReason = churnReasonFromEvent(event);
      if (churnReason) churnProps.churnReason = churnReason;
      void capture(delta.householdId, 'subscription_deactivated', churnProps);
    }

    // Money-lifecycle emails, `state_change` phase (ADR 0023): the two
    // cancellation confirmations. These describe OUR state changing, so they
    // wait until the delta has actually been applied — every guard above
    // `return`s before this point, so a delivery we declined to act on (out
    // of order, or for a subscription this household no longer references)
    // never tells a household its plan ended. Never throws: a 5xx from here
    // would make Stripe redeliver an apply, and a lifetime cancellation, that
    // already happened.
    await dispatchBillingEmails(event, 'state_change');
  } catch (err) {
    if (lifetimeClaimOwner && !lifetimeClaimSettled) {
      try {
        await releaseLifetimeStripeEvent(event.id, lifetimeClaimOwner);
      } catch (releaseErr) {
        logger.error(
          { err: releaseErr, stripeEventId: event.id },
          'stripe_event_lifetime_claim_release_failed'
        );
      }
    }
    throw err;
  }
}

// planSummary moved to models/plans.ts so pure consumers (the dev mock
// server) can import it without dragging in this module's DynamoDB client,
// which requires TABLE_NAME at load. Re-exported to keep callers unchanged.
export { planSummary } from '../models/plans.js';

export const ALL_PLANS = Object.values(PLANS);
