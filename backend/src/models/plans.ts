/**
 * Source-of-truth subscription plan catalog.
 *
 * The line between tiers is drawn on HOMES and HANDS, not on collection size
 * (ADR 0014): Seedling is "a couple and their plants", Garden is "a household
 * that has to coordinate", Greenhouse is "many homes, many hands". Each tier
 * names its `limits` and its `features` so the handlers can enforce them
 * without hardcoding numbers, and lists the Stripe price ID it maps to (read
 * at runtime from env so staging/prod keys stay separate). Free tier has no
 * Stripe price.
 *
 * Every cap gate reads through `limitOf` and compares through `atCap`; every
 * feature gate reads through `hasFeature`. Nothing compares a raw number, so
 * "unlimited" has exactly one representation (`null`, below) and exactly one
 * place where it is interpreted.
 *
 * Caps limit NEW GROWTH ONLY. A household already above a cap — a free
 * household with four members from before the re-cut, a Garden household
 * with 300 plants, a user in five homes — keeps everything it has. `atCap`
 * answers "may one more be added?", and the only thing an over-cap household
 * cannot do is add. Nothing is reduced, deleted, or hidden (ADR 0014, and the
 * Terms' "nothing is deleted when a plan changes").
 */
import { appStoreState, type AppStoreSubscription } from './appStore.js';

export type PlanId = 'seedling' | 'garden' | 'greenhouse';

/**
 * Billing cadence. The same `planId` (and therefore the same caps and
 * entitlements) is sold at each cadence — only the Stripe price and the
 * headline number differ — so the whole webhook/entitlement path stays
 * cadence-agnostic and resolves access off `planId` alone.
 *
 * `lifetime` is a one-time payment (Stripe `mode:'payment'`) rather than a
 * recurring subscription: it grants the same `planId` permanently with no
 * subscription to renew or cancel.
 */
export type BillingInterval = 'month' | 'year' | 'lifetime';

/**
 * A price a tier WAS sold at and is not sold at any more, which households
 * that bought at it still renew on (ADR 0042).
 *
 * Stripe prices are immutable and a running subscription holds its own price
 * object, so repricing a tier means creating a NEW Stripe price and leaving
 * the old one live for the subscriptions already on it — the Terms promise
 * "the price it was started at". The old price id therefore has to keep
 * resolving to its tier in the webhook (`planIdFromPriceId`) and keep being
 * reconciled at its OWN amount (`stripePrices.expectedPrices`), while never
 * being offered: checkout reads `stripePriceEnv` / `annualStripePriceEnv`,
 * which name the current price, and nothing reads a legacy env to sell.
 *
 * Distinct from `withdrawnIntervals`: a withdrawn cadence is one the tier no
 * longer sells at all (its price is unchanged, just not for sale); a legacy
 * price is one the tier sells again, at a different amount.
 */
export interface LegacyPrice {
  /** Env var holding the old Stripe price id. Blank means no household in
   *  this environment can be on it. */
  env: string;
  /** What that price charges, in dollars; the reconciliation sweep checks it. */
  dollars: number;
  /** The cadence that price recurs at. Lifetime prices are never legacy —
   *  they are withdrawn instead, because nothing renews on them. */
  cadence: 'month' | 'year';
}

/**
 * A plan cap. A number is the ceiling; `null` is UNLIMITED — there is no
 * ceiling, so there is nothing to compare against.
 *
 * `null`, never `Infinity`: the catalog is published to the client as JSON,
 * and `JSON.stringify(Infinity)` is `null` anyway. Making that the typed,
 * documented representation means the server, the wire, and the client all
 * agree on one value instead of one of them getting it by accident.
 */
export type Limit = number | null;

/** The one spelling of "no ceiling". Compare with `isUnlimited`, not `===`. */
export const UNLIMITED: null = null;

/**
 * Per-tier caps. Other domains read these by NAME (the Away Kit, Plant Tags,
 * cross-home Today, the client's plan gating), so the keys are a contract:
 * add to them, never rename.
 */
export interface PlanLimits {
  /**
   * Households one USER may belong to. The only per-user cap in the catalog;
   * it is evaluated against the strongest plan the user would hold after the
   * action (`services/homesGate.ts`), so a Greenhouse household never turns
   * away a hand and a Greenhouse member may help at any number of homes.
   */
  homes: Limit;
  /** Members per household. */
  members: Limit;
  /** Active plants per household (archived / died / given away never count). */
  plants: Limit;
  /**
   * How many Plant Tags (ADR 0016) — printable QR labels — may be ACTIVE per
   * household. `0` means the feature is off for the tier; `null` (UNLIMITED)
   * means no ceiling. Read through `plantTagAllowance`, never compared
   * against directly.
   */
  tags: Limit;
  /**
   * Trailing window the analytics endpoints RENDER, in days. The data behind
   * it is never deleted or trimmed — only the window a request may ask for.
   */
  analyticsHistoryDays: Limit;
  /**
   * Longest sitter-link coverage window, in days (ADR 0015). Owned and
   * enforced by the Away Kit (`services/sitterPlanGate.ts`), which reads it
   * by name; `number`, not `Limit`, because every tier states a real ceiling.
   */
  sitterLinkMaxDays: number;
  /**
   * How many sitter links may be live (active or scheduled) at once (ADR
   * 0015). Owned and enforced by the Away Kit, same as the window above.
   */
  sitterLinksActive: number;
}

/**
 * Per-tier capability flags. Read by name from other domains exactly like
 * `PlanLimits`. A flag being `true` here says the TIER includes the feature;
 * whether the feature has shipped is the feature's own concern, so a public
 * surface must not advertise a flag it cannot point at working code for.
 */
export interface PlanFeatures {
  /** Sitter windows beyond 7 days, handoff brief, sitter photo-back, return recap. */
  awayKit: boolean;
  /**
   * Auto-handoff escalation, coverage view, double-care detection and
   * schedule-drift suggestions — signals only a shared household can
   * produce, served at $0 marginal cost. Care ROTATION is deliberately NOT
   * behind this flag (ADR 0018).
   */
  householdToolkit: boolean;
  /**
   * Plant Tags (ADR 0016): printable QR labels that let someone without an
   * account see a plant's last care and complete its due task. `limits.tags`
   * caps ACTIVE tags per household; this gates the surface. Read through
   * `plantTagAllowance`.
   */
  plantTags: boolean;
  /** One "what I owe today" list across every home, grouped by home. */
  crossHomeToday: boolean;
  /** Kiosk / wall-display link: a long-lived, read-mostly household token. */
  kiosk: boolean;
  /**
   * Caretaker seats: named, revocable, time-boxed, token-scoped identities a
   * household can hand to a paid helper, with proof-of-visit records. Token
   * scoped rather than Cognito users, so an active seat costs ~$0.001/month
   * (DynamoDB writes) rather than ~$0.06 (a Cognito MAU) — see
   * docs/adr/0020-token-scoped-caretaker-seats.md.
   */
  caretakerSeats: boolean;
  /** Seasonal Move Day (acts on summerSpaceId / winterSpaceId). */
  moveDay: boolean;
  /** The AI care assistant (services/chat). */
  chat: boolean;
  /**
   * Public API keys that can CHANGE the household: issuing or using a key
   * with a `write:*` scope (handlers/apiKeys, middleware/apiKey). Greenhouse.
   *
   * Until ADR 0052 this flag gated every key. It keeps its name because the
   * client reads it by name; what it means narrowed to the write half.
   */
  apiKeys: boolean;
  /**
   * Read-only API keys: issuing and using a key whose scopes are all
   * `read:*` (ADR 0052). Garden and up, so a household can point Home
   * Assistant or a dashboard at its own plants without the top tier. Every
   * tier with `apiKeys` must also have this: a write key reads too.
   */
  apiKeysRead: boolean;
}

export interface Plan {
  id: PlanId;
  name: string;
  /** One-line tagline. The client renders its own translation keyed by `id`
   *  and falls back to this. */
  description: string;
  monthlyPrice: number; // dollars
  limits: PlanLimits;
  features: PlanFeatures;
  /** Env var name where the Stripe MONTHLY price ID lives. Read at runtime so
   *  staging/prod keys stay separate. Free tier has none. */
  stripePriceEnv?: string;
  /** Annual price in dollars/year (a discount vs 12× monthly). Undefined on the
   *  free tier. Present on every paid tier because households already on an
   *  annual subscription keep renewing at it; whether a NEW one may be started
   *  is `withdrawnIntervals`, not this field. */
  annualPrice?: number;
  /** Env var name where the Stripe ANNUAL price ID lives. Paired with
   *  `annualPrice`; absent on the free tier. */
  annualStripePriceEnv?: string;
  /** Lifetime price in dollars for a one-time payment that grants this tier's
   *  entitlement permanently. Modeled as a one-time billing interval on the
   *  existing tier (NOT a new planId), so entitlement resolution and the
   *  3-plan catalog stay unchanged. Only the Garden tier has one. */
  lifetimePrice?: number;
  /** Env var name where the Stripe LIFETIME (one-time) price ID lives. Paired
   *  with `lifetimePrice`; absent on tiers without a lifetime option. */
  lifetimeStripePriceEnv?: string;
  /**
   * Cadences that EXIST on this tier but may no longer be STARTED.
   *
   * Withdrawal is an availability decision, not a deletion. The price and its
   * Stripe env stay on the plan so that (a) the webhook can still resolve a
   * renewing annual/lifetime price id back to its tier, (b) the billing
   * portal keeps managing the subscriptions already on it, and (c)
   * entitlement — which reads `planId` alone — is untouched. What changes is
   * the OFFER: `planSummary` publishes `null` for a withdrawn cadence, which
   * the client already renders as "not available", and checkout refuses it
   * (`isIntervalOffered`). Stripe prices are never archived for this; the
   * subscriptions on them must keep renewing.
   *
   * Withdrawn 2026-09-02 (ADR 0012): at the verified per-ID cost the AI-cost
   * ceiling per household ($3.48 Garden, $7.58 Greenhouse) exceeds what an
   * annual subscription earns per month ($3.33 / $6.67), and a $149 lifetime
   * purchase is fully consumed after roughly 41 months. Monthly remains.
   * ADR 0014 records why the re-cut is the precondition for putting annual
   * back on sale, and leaves that as an open owner decision.
   *
   * Garden annual came BACK on 2026-11-07 (ADR 0042), at $24.99 rather than
   * $39.99, once identification left the plan: the AI-cost ceiling that sank
   * the old annual was mostly identification credits, and without them the
   * tier's ceiling is leaf-health plus chat.
   */
  withdrawnIntervals?: readonly BillingInterval[];
  /**
   * Prices this tier used to be sold at (ADR 0042). See `LegacyPrice`. The
   * webhook maps them back to the tier; the reconciliation sweep checks them
   * at their own amount; checkout never sells them.
   */
  legacyPrices?: readonly LegacyPrice[];
}

/**
 * Monthly identification and leaf-health allowances are NOT here: they are
 * metered upstream-cost budgets owned by `services/identifyBudget.ts` and
 * `services/leafHealthBudget.ts` (per-environment, ADR 0012). The catalog
 * carries structural caps — things that cost nothing to serve.
 */
export const PLANS: Record<PlanId, Plan> = {
  seedling: {
    id: 'seedling',
    name: 'Seedling',
    description: 'One home, everyone in it, and their first plants',
    monthlyPrice: 0,
    // Complete, not crippled: every core care feature is here. The caps were
    // 20 plants and 3 members, set generously to buy member #2. The owner cut
    // them to 8 and 2 on 2026-10-23 (ADR 0040), after measuring real use: the
    // outside households held 5, 6 and 9 plants with one or two people, so 20
    // and 3 were limits nobody met.
    //
    // The member cap came off on 2026-12-11 (ADR 0050). By then the apps this
    // one is compared with shared a household at $0, so a charge at the third
    // hand priced the one thing the product exists to do. People are free at
    // every tier; Garden is bought for the toolkit, the Away Kit, Plant Tags
    // and the room for more than 8 plants. Households created before the
    // October cut still keep 20 plants (`GRANDFATHERED_SEEDLING_CAPS`, below).
    limits: {
      homes: 1,
      members: UNLIMITED,
      plants: 8,
      tags: 0,
      analyticsHistoryDays: 30,
      // One live sitter link, a week long: the task list for a weekend away.
      sitterLinkMaxDays: 7,
      sitterLinksActive: 1,
    },
    features: {
      awayKit: false,
      householdToolkit: false,
      plantTags: false,
      crossHomeToday: false,
      kiosk: false,
      caretakerSeats: false,
      moveDay: false,
      chat: false,
      apiKeys: false,
      apiKeysRead: false,
    },
  },
  garden: {
    id: 'garden',
    name: 'Garden',
    description: 'A household that has to coordinate',
    // $4.99 until 2026-11-07. Repriced to $2.99 a month / $24.99 a year when
    // plant identification left the plan (ADR 0042): identification was 30 ×
    // $0.0585 = $1.76 of the tier's $3.49 monthly AI-cost ceiling, and with it
    // sold only by the pack (ADR 0019) the ceiling is leaf-health plus chat.
    // Households that bought at $4.99 keep renewing at $4.99 on the old Stripe
    // price (`legacyPrices`, below); the Terms promise exactly that.
    monthlyPrice: 2.99,
    // ~30% off 12× monthly ($35.88) — "$2.08/mo billed yearly". The old
    // $39.99 annual was withdrawn on 2026-09-02 (ADR 0012) because the tier's
    // identification credits alone cost more than it earned per month.
    annualPrice: 24.99,
    // One-time payment that grants Garden permanently. Stored as planId='garden'
    // with no subscription — entitlement resolves off planId alone.
    lifetimePrice: 149,
    // One home, unlimited hands. 200 plants (down from 500 for NEW growth
    // only — a Garden household already above 200 keeps every plant and is
    // simply not offered a 201st). 4,300 unused slots were never the reason
    // to buy; the toolkit is.
    // The Away Kit: windows to 90 days, several sitters at once (ADR 0015).
    limits: {
      homes: 1,
      members: UNLIMITED,
      plants: 200,
      tags: 50,
      analyticsHistoryDays: UNLIMITED,
      sitterLinkMaxDays: 90,
      sitterLinksActive: 10,
    },
    features: {
      awayKit: true,
      householdToolkit: true,
      plantTags: true,
      crossHomeToday: false,
      kiosk: false,
      caretakerSeats: false,
      moveDay: true,
      chat: true,
      apiKeys: false,
      apiKeysRead: true,
    },
    // The CURRENT prices, created in Stripe on the owner's side for ADR 0042.
    // The amount is in the name because a Stripe price's amount can never
    // change, so the slot and the figure are bound for good; a third price
    // one day gets a third slot, and these two join `legacyPrices`.
    stripePriceEnv: 'STRIPE_PRICE_ID_GARDEN_299',
    annualStripePriceEnv: 'STRIPE_PRICE_ID_GARDEN_ANNUAL_2499',
    lifetimeStripePriceEnv: 'STRIPE_PRICE_ID_GARDEN_LIFETIME',
    // Lifetime ($149 once) is still withdrawn: it has no lever to re-price
    // against its own cost (ADR 0012). Annual is sold again (ADR 0042).
    withdrawnIntervals: ['lifetime'],
    // The $4.99 monthly and $39.99 annual prices Garden was sold at before
    // 2026-11-07. Their env vars keep the names they always had, so no tfvars
    // value has to move for a renewal to keep resolving to Garden.
    legacyPrices: [
      { env: 'STRIPE_PRICE_ID_GARDEN', dollars: 4.99, cadence: 'month' },
      { env: 'STRIPE_PRICE_ID_GARDEN_ANNUAL', dollars: 39.99, cadence: 'year' },
    ],
  },
  greenhouse: {
    id: 'greenhouse',
    name: 'Greenhouse',
    description: 'Many homes, many hands',
    monthlyPrice: 9.99,
    // ~33% off 12× monthly ($119.88) — "$6.67/mo billed yearly".
    annualPrice: 79.99,
    // Many homes, many hands: the multi-home line IS the Greenhouse story.
    limits: {
      homes: UNLIMITED,
      members: UNLIMITED,
      plants: 5000,
      tags: UNLIMITED,
      analyticsHistoryDays: UNLIMITED,
      sitterLinkMaxDays: 90,
      sitterLinksActive: 25,
    },
    features: {
      awayKit: true,
      householdToolkit: true,
      plantTags: true,
      crossHomeToday: true,
      kiosk: true,
      caretakerSeats: true,
      moveDay: true,
      chat: true,
      apiKeys: true,
      apiKeysRead: true,
    },
    stripePriceEnv: 'STRIPE_PRICE_ID_GREENHOUSE',
    annualStripePriceEnv: 'STRIPE_PRICE_ID_GREENHOUSE_ANNUAL',
    // Annual ($6.67/mo) earns less per month than the tier's $7.58 AI-cost
    // ceiling. Existing subscribers keep it.
    withdrawnIntervals: ['year'],
  },
};

// ---------------------------------------------------------------------------
// Seedling caps before the 2026-10-23 cut (ADR 0040)
// ---------------------------------------------------------------------------

/**
 * The moment the free caps changed from 20 plants / 3 members to 8 / 2.
 * (The member cap has since been removed for everyone, ADR 0050; the plant
 * half of this rule is what remains.)
 *
 * A household whose METADATA row was created before this instant keeps the
 * old caps for as long as it is on Seedling, whichever way it got there
 * (never paid, a no-card trial that ended, a cancelled subscription). It is
 * compared with the row's own `createdAt`, which `createHousehold` has always
 * written, so no production row has to be backfilled or migrated: the rule is
 * a read-time comparison, exactly like the no-card trial's end date.
 *
 * Set to midnight Pacific on the day after the owner's decision. It must be at
 * or before the deploy that ships it (a household created between this instant
 * and that deploy was shown "20 plants" at sign-up, keeps everything it adds,
 * but would be held to 8 for new growth). It must also stay in the PAST, which
 * a unit test enforces: a future cutoff would grandfather every household a
 * test creates today and turn the suite red on the day it passes.
 */
export const SEEDLING_LIMITS_CUT_AT = '2026-10-24T07:00:00.000Z';

/**
 * The Seedling cap a household created before `SEEDLING_LIMITS_CUT_AT` keeps.
 *
 * It used to carry `members: 3` as well. ADR 0050 took the member cap off
 * Seedling for every household, so there is no member figure left to restore:
 * a grandfathered household gets the catalog's unlimited members like anyone
 * else, and only the plant cap differs.
 */
export const GRANDFATHERED_SEEDLING_CAPS: Readonly<Pick<PlanLimits, 'plants'>> = {
  plants: 20,
};

/**
 * What `getHouseholdSubscription` reports as `householdCreatedAt` for a
 * household row that exists but carries no readable `createdAt`.
 *
 * Every row `createHousehold` writes has one, so this should never be seen.
 * If it is, the row was written by something older than this rule, and the
 * safe reading of "we cannot tell when this household was created" is "before
 * the cut": a wrong guess that way costs a dozen free plant rows, which cost
 * nothing to serve; a wrong guess the other way breaks a limit a real
 * household was promised.
 */
export const HOUSEHOLD_CREATED_AT_UNKNOWN = 'unknown';

/**
 * True when a household created at `householdCreatedAt` keeps the
 * pre-2026-10-23 Seedling caps.
 *
 *   - absent (`undefined`/`null`): no household row was read, so there is no
 *     household to grandfather — the current caps apply. Every cap gate reads
 *     its subscription through `getHouseholdSubscription`, which always sets
 *     the field for a row that exists.
 *   - a string that does not parse (including `HOUSEHOLD_CREATED_AT_UNKNOWN`):
 *     grandfathered, for the reason given on that constant.
 *   - otherwise: grandfathered iff strictly before `SEEDLING_LIMITS_CUT_AT`.
 */
export function seedlingCapsGrandfathered(householdCreatedAt: string | null | undefined): boolean {
  if (householdCreatedAt === undefined || householdCreatedAt === null) return false;
  const createdMs = Date.parse(householdCreatedAt);
  if (!Number.isFinite(createdMs)) return true;
  return createdMs < Date.parse(SEEDLING_LIMITS_CUT_AT);
}

/**
 * Seedling as a grandfathered household holds it: the same row, the same id,
 * features and allowances, with only the plant cap that was cut put back.
 * Built once so every grandfathered resolution returns the same object.
 */
const GRANDFATHERED_SEEDLING: Plan = Object.freeze({
  ...PLANS.seedling,
  limits: Object.freeze({ ...PLANS.seedling.limits, ...GRANDFATHERED_SEEDLING_CAPS }),
});

/**
 * `plan`, with the pre-cut Seedling caps restored when it is Seedling and the
 * household predates the cut. Every other tier passes through untouched, so a
 * grandfathered household that upgrades gets exactly the paid tier, and one
 * that falls back to Seedling later gets its old caps back.
 *
 * Applied LAST by both entitlement resolvers, after the lifetime floor, gift
 * and trial have had their say, so it only ever acts on the answer "this
 * household is on the free tier".
 */
export function withSeedlingGrandfather(
  plan: Plan,
  householdCreatedAt: string | null | undefined
): Plan {
  if (plan.id !== 'seedling') return plan;
  return seedlingCapsGrandfathered(householdCreatedAt) ? GRANDFATHERED_SEEDLING : plan;
}

/** True when the tier includes the household toolkit (double-care, drift). */
export function hasHouseholdToolkit(plan: Plan): boolean {
  return plan.features.householdToolkit;
}

/**
 * True when the tier includes the Away Kit — the handoff brief (ADR 0015),
 * the sitter photo-back, and the return recap. One boundary, not three: the
 * free tier keeps the plain task list, and everything the Away Kit adds on
 * top starts at Garden. This accessor stays the single place the line is
 * drawn — `sitterPlanGate`, `awayRecap` and `sitterPhotos` all read it rather
 * than restating it.
 *
 * WHAT it reads changed in #605. It used to be `planRank(plan.id) >=
 * planRank('garden')`, chosen so a future tier above Garden would inherit the
 * Away Kit automatically. But `features.awayKit` is authored per tier AND
 * published to every client by `planSummary`, and the frontend gates on it —
 * `AwayRecapPage` will not even issue the recap query when the flag is false
 * (#575). So the client was asking "does this tier INCLUDE the Away Kit?" of
 * the flag while the server answered "does this tier OUTRANK Garden?" of a
 * different value. The two agree for the three tiers that exist, and would
 * disagree silently the day a fourth is added: nothing logs it, because the
 * request the server would have refused is never sent.
 *
 * The flag is now the authority, so there is one value and one answer. The
 * trade is deliberate: a new tier no longer inherits the Away Kit from its
 * rank and must author `awayKit` in its `features` row — beside the other
 * eight flags it has to author anyway. Inheriting implicitly is what let the
 * two authorities drift apart in the first place.
 */
export function planIncludesAwayKit(plan: Plan): boolean {
  return plan.features.awayKit;
}

export function getPlan(id: string | undefined | null): Plan {
  // Object.hasOwn (not `in`): `in` also matches inherited prototype
  // properties, so e.g. getPlan('toString') would return undefined and crash
  // the caller instead of falling back to the free tier.
  if (id && Object.hasOwn(PLANS, id)) return PLANS[id as PlanId];
  return PLANS.seedling;
}

/** Numeric caps for a tier; unknown ids fall back to the free tier's. */
export function planLimits(id: string | undefined | null): PlanLimits {
  return getPlan(id).limits;
}

/**
 * Tiers in ascending entitlement order. Used to compare what a household
 * already owns against what it is trying to buy — a lifetime purchase is an
 * entitlement FLOOR, so a tier at or below it must never be sold again.
 */
export const PLAN_ORDER: readonly PlanId[] = ['seedling', 'garden', 'greenhouse'];

/** Rank of a tier in PLAN_ORDER; higher means strictly more entitlement. */
export function planRank(id: PlanId): number {
  return PLAN_ORDER.indexOf(id);
}

/**
 * Whether a resolved plan switches on one feature. The single accessor every
 * gate uses, so adding a tier can never silently miss a check.
 *
 * Takes a `Plan`, not a plan id, precisely so a gate has to say WHICH plan it
 * means — `getEntitledPlan(sub)` (may this household start something?) or
 * `getEntitledPlanForIssuedGrant(sub)` (does something already issued keep
 * working?). The id-taking form below reads the plan row and answers neither
 * question; see #476.
 */
export function featureOf(plan: Plan, feature: keyof PlanFeatures): boolean {
  return plan.features[feature];
}

/** Whether a tier switches on one feature, by plan id. */
export function planHasFeature(
  id: string | undefined | null,
  feature: keyof PlanFeatures
): boolean {
  return featureOf(getPlan(id), feature);
}

/**
 * True when membership in a household on this plan unlocks cross-home Today
 * (ADR 0017). The flag moved into `features` with the re-cut (ADR 0014); this
 * helper is the name the multi-home code reads it by, so its callers did not
 * have to move with it.
 */
export function planIncludesCrossHomeToday(plan: Plan): boolean {
  return plan.features.crossHomeToday;
}

/**
 * True when the tier includes Seasonal Move Day (brief §4.9). The flag moved
 * into `features` with the re-cut (ADR 0014), exactly like cross-home Today;
 * this helper is the name the climate code reads it by, so its callers did
 * not have to move with it.
 */
export function planHasMoveDay(plan: Plan): boolean {
  return plan.features.moveDay;
}

/**
 * Stripe subscription statuses under which a household is entitled to its paid
 * plan's caps.
 *
 * NOT the same set as `LIVE_SUBSCRIPTION_STATUSES` in services/billing.ts,
 * which answers a different question ("would a new checkout create a second,
 * concurrent subscription?"). The two now overlap on `past_due`, for different
 * reasons: checking out again would double-bill, and access is kept on purpose.
 *
 * `past_due` is the RETRY WINDOW, and it keeps the paid plan. That is the
 * owner's decision on #593 (2026-09-17): after a failed payment the household
 * keeps paid access while Stripe's automatic retries run, and drops to
 * Seedling's free caps only when Stripe gives up. How long the retries run is
 * Stripe's dunning schedule, a dashboard setting this repository does not
 * read, so no number of days is stated anywhere here — the window is exactly
 * as long as Stripe keeps the subscription `past_due`.
 *
 * What "gives up" looks like is decided by Stripe's "subscription status after
 * all retries fail" setting, and the owner's decision (2026-09-19) is CANCEL:
 * after the final failed retry Stripe cancels the subscription
 * (`customer.subscription.deleted`, status `canceled`, planId reset to
 * Seedling) and the household is on the free caps. `unpaid` (the "mark
 * unpaid" setting) ends entitlement here too, so a wrong choice between those
 * two still fails safe. The third option, leaving the subscription `past_due`,
 * would keep paid access indefinitely and is NOT safe — nothing in this
 * repository can see that setting, which is why docs/billing.md makes it a
 * checklist item for the owner before this rule ships.
 *
 * Everything else that is not `active`/`trialing`/`past_due` stays
 * non-entitled, unchanged: `unpaid`, `canceled`, `incomplete_expired` (Stripe
 * gave up), `incomplete` (a first payment that never succeeded — there was
 * never paid access to keep) and `paused`. Falling to Seedling is the
 * documented downgrade contract, not a punishment: docs/billing.md's "Plan caps
 * and downgrades" says existing data stays readable and editable and only NEW
 * creations pause. Lifetime and gift floors apply underneath either way.
 */
const ENTITLED_SUBSCRIPTION_STATUSES = new Set(['active', 'trialing', 'past_due']);

/**
 * Whether a recorded subscription status entitles the household to its plan.
 *
 * An ABSENT status is entitled on purpose. It means "no subscription state was
 * ever recorded", which covers the free tier (whose caps are Seedling's
 * anyway) and any grant that is not a subscription at all. Denying those would
 * revoke access from a household that paid — the same failure as granting
 * access to one that did not, pointed the other way.
 */
export function entitlementIsCurrent(status: string | null | undefined): boolean {
  if (status === null || status === undefined || status === '') return true;
  return ENTITLED_SUBSCRIPTION_STATUSES.has(status);
}

/**
 * A subscription as far as entitlement is concerned. Three fields, because
 * entitlement is three questions: which tier is on file, whether it is being
 * paid for, and what was bought outright and can never be taken back.
 */
export interface EntitlementSubscription {
  planId?: string | null;
  status?: string | null;
  lifetimePlanId?: string | null;
  /**
   * The Stripe subscription id on file. Read only to answer "does Stripe own
   * this household's entitlement?" (`hasStripeEntitlementState`):
   * `checkout.session.completed` records the id before any status arrives, so
   * reading status alone would leave a window in which a paying household
   * looked like one with no Stripe state at all.
   */
  stripeSubscriptionId?: string | null;
  /**
   * End of the household's no-card Garden trial (ADR 0027), ISO 8601. Absent
   * on every household that never had one. Read through `noCardTrialState`.
   */
  noCardTrialEndsAt?: string | null;
  /**
   * The tier a redeemed gift grants (ADR 0028) and when it ends, ISO 8601.
   * Written together by `giftCodes.redeemGiftCode`, never by any Stripe path,
   * and absent on every household that never redeemed one. Read only through
   * `giftState`.
   */
  giftPlanId?: string | null;
  giftEndsAt?: string | null;
  /**
   * When the household row was created, ISO 8601 (or
   * `HOUSEHOLD_CREATED_AT_UNKNOWN`). Read only by `withSeedlingGrandfather`:
   * a household created before `SEEDLING_LIMITS_CUT_AT` keeps the old free
   * caps. Absent means no household row was read.
   */
  householdCreatedAt?: string | null;
  /**
   * The household's App Store subscription (ADR 0041), as recorded from
   * Apple's signed transactions and notifications. Written only by
   * services/appStoreBilling.ts, never by a Stripe path, and absent on every
   * household that never bought in the iPhone app. Read only through
   * `appStoreState`.
   */
  appStore?: Partial<AppStoreSubscription> | null;
}

/**
 * A lifetime purchase is an entitlement FLOOR and no subscription status can
 * fall below it. This is not decoration: `customer.subscription.deleted`
 * writes `status: 'canceled'` and applyStripeEvent then restores `planId` to
 * the lifetime tier WITHOUT rewriting the status, so a household that had
 * bought a tier outright and later cancelled a subscription taken on top of
 * it would otherwise resolve to Seedling — silently destroying a one-time
 * purchase that has no refund path.
 *
 * Both entry points below go through here, so the floor holds whichever
 * question is being asked.
 */
function withLifetimeFloor(resolved: Plan, lifetimePlanId?: string | null): Plan {
  const owned = lifetimePlanId ? getPlan(lifetimePlanId) : PLANS.seedling;
  return planRank(resolved.id) >= planRank(owned.id) ? resolved : owned;
}

// ---------------------------------------------------------------------------
// The no-card Garden trial (ADR 0027)
// ---------------------------------------------------------------------------

/** How long a NEW household's no-card Garden trial lasts, in days. */
export const NO_CARD_TRIAL_DAYS = 14;

/**
 * The tier a running no-card trial grants.
 *
 * App-side entitlement only. No Stripe customer, subscription, price or
 * checkout session stands behind it, so nothing at Stripe can renew it, charge
 * for it, or end it. It is two attributes on the household row, written once
 * when the household is created (with one operator-run exception, ADR 0027's
 * 2026-11-19 amendment), and it ends because the clock passes one of them.
 */
export const NO_CARD_TRIAL_PLAN: Plan = PLANS.garden;

/**
 * The tier whose METERED allowances a household on a running no-card trial
 * spends against: plant identifications (a prepaid Plant.id credit each),
 * leaf-health checks and chat tokens (Bedrock).
 *
 * The trial grants Garden's structural caps and features, which cost nothing
 * to serve, and the care assistant, which does not. The upstream-cost budgets
 * stay at what $0 buys (ADR 0012), which is what production's Seedling chat
 * budget floor was configured for. `evals/UNIT-ECONOMICS.md` has the numbers.
 */
export const NO_CARD_TRIAL_METERING_PLAN_ID: PlanId = PLANS.seedling.id;

/**
 * Where a household stands on its no-card trial.
 *
 *   - `none`   no trial on the row, an unreadable end date, or Stripe state
 *              owns this household's entitlement (see below).
 *   - `active` now is before `noCardTrialEndsAt`.
 *   - `ended`  now is at or after it: the household is back on Seedling.
 */
export type NoCardTrialState = 'active' | 'ended' | 'none';

/**
 * True when Stripe owns this household's entitlement: a subscription status is
 * recorded, a subscription id is on file, a lifetime purchase exists, or a
 * paid plan is on file.
 *
 * The no-card trial and Stripe billing are mutually exclusive, and this is the
 * one place that says so. A household with any Stripe state resolves exactly
 * as it did before the trial existed, whatever trial attributes its row may
 * carry, so no trial logic can raise, lower or re-meter a household that is
 * paying, trialling on a card, in dunning, or cancelled.
 */
export function hasStripeEntitlementState(sub: EntitlementSubscription): boolean {
  return (
    Boolean(sub.status) ||
    Boolean(sub.stripeSubscriptionId) ||
    Boolean(sub.lifetimePlanId) ||
    (isPlanId(sub.planId) && planRank(sub.planId) > planRank(PLANS.seedling.id))
  );
}

/**
 * The household's no-card trial state at `now`.
 *
 * Derived on every read and never stored. The fallback at day 14 IS this
 * comparison: there is no scheduled job to miss, no write that can fail half
 * way, and no code at the boundary that could delete anything. Past the end
 * the household resolves to Seedling, and Seedling's caps limit new growth
 * only (`atCap`).
 *
 * An end date that does not parse grants nothing. This codebase writes it, so
 * an unreadable one is a defect, and that defect should cost a household on
 * Seedling, not an unmetered one.
 */
export function noCardTrialState(
  sub: EntitlementSubscription,
  now: Date = new Date()
): NoCardTrialState {
  if (!sub.noCardTrialEndsAt) return 'none';
  if (hasStripeEntitlementState(sub)) return 'none';
  // A running gift owns the household's entitlement the way Stripe state
  // does: it is paid for, it grants at least the trial's tier, and it is
  // metered at that tier. Reporting the trial as active beside it would let
  // `getMeteredPlanId` spend a paid gift month at the free tier's allowances
  // and the trial notice claim allowances the household does not have.
  if (giftState(sub, now) === 'active') return 'none';
  // An App Store subscription owns the household's entitlement the way
  // Stripe state does (ADR 0041), active or not: a household that bought in
  // the app and let it lapse is not handed the free trial back.
  if (appStoreState(sub, now) !== 'none') return 'none';
  const endsAt = Date.parse(sub.noCardTrialEndsAt);
  if (!Number.isFinite(endsAt)) return 'none';
  return now.getTime() < endsAt ? 'active' : 'ended';
}

/** Raise `resolved` to the trial tier while a no-card trial runs. Never lowers it. */
function withNoCardTrial(resolved: Plan, sub: EntitlementSubscription, now: Date): Plan {
  if (noCardTrialState(sub, now) !== 'active') return resolved;
  return planRank(resolved.id) >= planRank(NO_CARD_TRIAL_PLAN.id) ? resolved : NO_CARD_TRIAL_PLAN;
}

// ---------------------------------------------------------------------------
// Gift subscriptions (ADR 0028)
// ---------------------------------------------------------------------------

/**
 * Where a household stands on a redeemed gift.
 *
 *   - `none`   nothing redeemed, or the row's gift attributes do not name a
 *              real paid tier and a readable end date.
 *   - `active` now is before `giftEndsAt`.
 *   - `ended`  now is at or after it: the gift no longer raises anything.
 *
 * Derived on every read and never stored, for the same reasons as the trial:
 * there is no job to miss and no write at the boundary that could delete
 * anything. A gift that names an unknown tier or an unreadable date grants
 * nothing — this codebase writes both, so an unreadable one is a defect, and
 * that defect must cost a household a gift month, not hand it an unmetered
 * tier.
 */
export type GiftState = 'active' | 'ended' | 'none';

export function giftState(sub: EntitlementSubscription, now: Date = new Date()): GiftState {
  if (!sub.giftEndsAt || !isPlanId(sub.giftPlanId)) return 'none';
  if (planRank(sub.giftPlanId) <= planRank(PLANS.seedling.id)) return 'none';
  const endsAt = Date.parse(sub.giftEndsAt);
  if (!Number.isFinite(endsAt)) return 'none';
  return now.getTime() < endsAt ? 'active' : 'ended';
}

/**
 * Raise `resolved` to the gifted tier while a gift runs. Never lowers it: a
 * household on Greenhouse that redeems a Garden gift keeps Greenhouse (the
 * redemption path refuses that gift before it gets here, but the resolver
 * does not rely on that). Unlike the trial, a gift is NOT suppressed by
 * Stripe state — it was paid for, and a household whose subscription lapses
 * into dunning mid-gift keeps the months somebody bought it.
 */
function withGift(resolved: Plan, sub: EntitlementSubscription, now: Date): Plan {
  if (giftState(sub, now) !== 'active') return resolved;
  const gifted = getPlan(sub.giftPlanId);
  return planRank(resolved.id) >= planRank(gifted.id) ? resolved : gifted;
}

// ---------------------------------------------------------------------------
// App Store subscriptions (ADR 0041)
// ---------------------------------------------------------------------------

/**
 * Raise `resolved` to the App Store tier while Apple's subscription runs.
 * Never lowers it. Stripe and Apple are two ways to pay for the same
 * entitlement, and this resolver is the one place both are read: a household
 * paying through both (which the purchase guards refuse, but which a race or
 * a household joining another could still produce) gets the stronger tier,
 * never a sum and never the weaker one.
 *
 * Applied under the lifetime floor and the gift, like a Stripe subscription:
 * Apple's billing retry and grace period are already folded into
 * `expiresAt`, so there is no status to read here.
 */
function withAppStore(resolved: Plan, sub: EntitlementSubscription, now: Date): Plan {
  if (appStoreState(sub, now) !== 'active') return resolved;
  const bought = getPlan(sub.appStore?.planId);
  return planRank(resolved.id) >= planRank(bought.id) ? resolved : bought;
}

/**
 * The tier whose monthly allowances a household SPENDS against: identify
 * (`identifyBudget.allowanceForPlan`), leaf-health (`resolveMonthlyCap`) and
 * chat (`budgetConfigForPlan` / `resolveBudgetConfig`).
 *
 * For every household except one on a running no-card trial this is exactly
 * `getEntitledPlan(sub).id`. A trial household is metered at
 * `NO_CARD_TRIAL_METERING_PLAN_ID`: Garden's features, Seedling's upstream-cost
 * budgets. Every AI guard reads this rather than the entitled plan, or a trial
 * would silently buy a paid tier's AI spend.
 */
export function getMeteredPlanId(sub: EntitlementSubscription, now: Date = new Date()): PlanId {
  if (noCardTrialState(sub, now) === 'active') return NO_CARD_TRIAL_METERING_PLAN_ID;
  return getEntitledPlan(sub, now).id;
}

/**
 * The plan a household may START something new on.
 *
 * Call sites used to resolve caps with `getPlan(sub.planId)`, which reads the
 * plan a household is ON and ignores whether it is PAYING for it. An `unpaid`
 * / `incomplete` household kept full paid caps until
 * `customer.subscription.deleted` finally reset planId. (`past_due` is
 * different on purpose: it is the retry window, and it keeps the paid plan —
 * see `ENTITLED_SUBSCRIPTION_STATUSES`.)
 *
 * This is the DEFAULT question and the one nearly every gate is asking. Use
 * `getEntitledPlanForIssuedGrant` only where the pair of functions below says
 * to.
 */
export function getEntitledPlan(sub: EntitlementSubscription, now: Date = new Date()): Plan {
  const subscribed = withAppStore(
    entitlementIsCurrent(sub.status) ? getPlan(sub.planId) : PLANS.seedling,
    sub,
    now
  );
  return withSeedlingGrandfather(
    withNoCardTrial(
      withGift(withLifetimeFloor(subscribed, sub.lifetimePlanId), sub, now),
      sub,
      now
    ),
    sub.householdCreatedAt
  );
}

/**
 * The plan an ALREADY-ISSUED, still-unexpired grant keeps until it expires
 * (#476).
 *
 * The distinction this pair draws is *starting* something new versus
 * *continuing* something already handed out. `getEntitledPlan` above answers
 * the first: a lapsed household (past the retry window: unpaid, canceled)
 * may not mint a sitter link, print a plant tag, mount a kiosk, add a
 * caretaker seat, or fire a new Move Day. A `past_due` household is still in
 * the retry window and may (#593). This
 * one answers the second, and deliberately does NOT consult the subscription
 * status.
 *
 * Why the asymmetry is not a loophole:
 *
 *   - The person holding the grant is usually not the buyer and cannot fix
 *     the card. A sitter standing in a stranger's kitchen with a link that
 *     died overnight cannot enter a payment method; the plants are what pay
 *     for it. That is the whole argument, and it is why the two questions
 *     needed different names rather than a judgement repeated per site.
 *   - Every such grant is bounded. Sitter links carry an `expiresAt`; a Move
 *     Day card lasts MOVE_DAY_CARD_DAYS. Nothing here grants indefinitely.
 *   - It is bounded a second time by Stripe. When dunning finally gives up,
 *     `customer.subscription.deleted` rewrites `planId` to 'seedling', so
 *     this function falls to the free tier on its own — with the lifetime
 *     floor still underneath it.
 *
 * The two exceptions to "bounded" are the two surfaces that are physical
 * objects rather than trips — a printed plant tag in a pot, a kiosk screen on
 * a wall. Neither expires, and neither is entitlement-checked at scan/display
 * time AT ALL; see `services/plantTagService.ts` and `handlers/tasks/kiosk.ts`
 * for why that is deliberate rather than an omission. Issuing them is gated
 * by `getEntitledPlan`; revoking them is gated by nothing, which is the
 * control.
 */
export function getEntitledPlanForIssuedGrant(
  sub: EntitlementSubscription,
  now: Date = new Date()
): Plan {
  // The no-card trial is a floor here too, and only while it runs: a sitter
  // link minted on day 10 still shows its brief on day 12. There is no dunning
  // period to carry a grant through, because the trial has no card to fail, so
  // at day 14 an issued grant falls back exactly as it does when a cancelled
  // subscription reaches its period end and `planId` is reset to Seedling.
  const floored = withLifetimeFloor(
    withAppStore(getPlan(sub.planId), sub, now),
    sub.lifetimePlanId
  );
  return withSeedlingGrandfather(
    withNoCardTrial(withGift(floored, sub, now), sub, now),
    sub.householdCreatedAt
  );
}

/** True iff `id` names a real plan in the catalog. */
export function isPlanId(id: unknown): id is PlanId {
  return typeof id === 'string' && Object.hasOwn(PLANS, id);
}

/**
 * The highest-entitlement plan among several plan ids (unknown ids count as
 * the free tier, like `getPlan`). An empty list is the free tier. This is how
 * a per-USER cap is resolved for someone who belongs to several households
 * on different plans: the strongest one they hold applies.
 */
export function strongestPlan(ids: Iterable<string | null | undefined>): Plan {
  let best = PLANS.seedling;
  for (const id of ids) {
    const plan = getPlan(id);
    if (planRank(plan.id) > planRank(best.id)) best = plan;
  }
  return best;
}

// ---------------------------------------------------------------------------
// The accessors every gate goes through
// ---------------------------------------------------------------------------

/** The cap for one dimension of a plan. `null` is unlimited. */
export function limitOf(plan: Plan, key: keyof PlanLimits): Limit {
  return plan.limits[key];
}

/** True when a limit has no ceiling. */
export function isUnlimited(limit: Limit): limit is null {
  return limit === null;
}

/**
 * "May one more be added?" — answered as its negation. True when `current`
 * has already reached `limit`, so adding one would exceed it; an unlimited
 * cap is never reached.
 *
 * This is the ONLY comparison a cap gate makes, and it is deliberately
 * `>=`: a household already ABOVE the cap (grandfathered, or downgraded) is
 * at cap too, which blocks the next add and nothing else. Reads, edits, and
 * removals never consult this function.
 */
export function atCap(current: number, limit: Limit): boolean {
  return limit !== null && current >= limit;
}

/** Whether the tier includes a capability. */
export function hasFeature(plan: Plan, key: keyof PlanFeatures): boolean {
  return plan.features[key];
}

/** True when this cadence exists on the tier but has been withdrawn from sale. */
export function isIntervalWithdrawn(plan: Plan, interval: BillingInterval): boolean {
  return plan.withdrawnIntervals?.includes(interval) ?? false;
}

/** Amount for a tier at one cadence, or undefined when the tier has no such cadence. */
function priceAt(plan: Plan, interval: BillingInterval): number | undefined {
  if (interval === 'lifetime') return plan.lifetimePrice;
  if (interval === 'year') return plan.annualPrice;
  return plan.monthlyPrice;
}

/**
 * The env var naming the CURRENT Stripe price for a tier at one cadence, or
 * undefined when the tier has no such cadence. Checkout, the catalog
 * projection and the readiness check all read this, so a repriced slot
 * (ADR 0042) is renamed in exactly one place: the plan row.
 */
export function priceEnvFor(plan: Plan, interval: BillingInterval): string | undefined {
  if (interval === 'lifetime') return plan.lifetimeStripePriceEnv;
  if (interval === 'year') return plan.annualStripePriceEnv;
  return plan.stripePriceEnv;
}

/**
 * True when the current price for this cadence has a non-blank id in `env`.
 *
 * The readiness half of ADR 0042's repricing: a price nobody has pasted an id
 * for is not for sale, and must publish as "not available" rather than as an
 * amount checkout would then refuse with a 502. Whitespace is blank — a
 * tfvars value of " " is a mistake, not a price.
 */
export function priceConfigured(
  plan: Plan,
  interval: BillingInterval,
  env: NodeJS.ProcessEnv
): boolean {
  const name = priceEnvFor(plan, interval);
  if (!name) return false;
  const raw = env[name];
  return typeof raw === 'string' && raw.trim() !== '';
}

/**
 * Every env var that may hold one of this tier's Stripe price ids — the
 * current cadences and the legacy prices — so the webhook's reverse lookup
 * and the reconciliation sweep read one list rather than two.
 */
export function allPriceEnvs(plan: Plan): string[] {
  const envs = [plan.stripePriceEnv, plan.annualStripePriceEnv, plan.lifetimeStripePriceEnv];
  for (const legacy of plan.legacyPrices ?? []) envs.push(legacy.env);
  return envs.filter((e): e is string => typeof e === 'string' && e !== '');
}

/**
 * True when a household may START this cadence today: the tier has a price
 * at it AND that cadence has not been withdrawn. This is the single authority
 * checkout consults, and `planSummary` publishes the same answer as a null
 * price — so a current client never shows an option the API would refuse,
 * and a stale or crafted request is refused on the same rule.
 */
export function isIntervalOffered(plan: Plan, interval: BillingInterval): boolean {
  return priceAt(plan, interval) !== undefined && !isIntervalWithdrawn(plan, interval);
}

/**
 * Plant Tags allowance for a plan (ADR 0016): whether the surface is on and
 * how many ACTIVE tags the household may hold. `max: null` means unlimited —
 * published that way because `Infinity` does not survive JSON, and since the
 * re-cut (ADR 0014) that is also how the catalog itself spells unlimited, so
 * this is now a pass-through rather than a conversion.
 */
export function plantTagAllowance(plan: Plan): { enabled: boolean; max: Limit } {
  return {
    enabled: plan.features.plantTags,
    max: limitOf(plan, 'tags'),
  };
}

export interface PlanSummary {
  id: PlanId;
  name: string;
  description: string;
  /** Legacy cap fields, kept so clients that predate `limits` keep rendering.
   *  Same values as `limits.plants` / `limits.members`; `null` is unlimited. */
  maxPlants: Limit;
  maxMembers: Limit;
  /** The full cap map, so the client can gate without a second call. */
  limits: PlanLimits;
  /** The capability map, likewise. */
  features: PlanFeatures;
  /** Legacy flag, kept for the same reason as `maxPlants`: clients that
   *  predate `features` read the toolkit by this name (ADR 0018's
   *  auto-handoff card). Same value as `features.householdToolkit`. */
  householdToolkit: boolean;
  /** `null` (with `env` given) when the tier's monthly price id is blank in
   *  that environment: the tier is not for sale at that cadence there. */
  monthlyPrice?: number | null;
  annualPrice?: number | null;
  lifetimePrice?: number | null;
}

/**
 * Public, client-facing projection of a plan. Price fields are fail-closed:
 * callers must explicitly prove that payments are available before including
 * them. The API and local server pass their commercial-status decision here,
 * while internal tests can still exercise the retained historical billing
 * implementation without publishing amounts. Limits and features are not
 * prices and are always published.
 *
 * `env`, when given, is the second gate (ADR 0042): a cadence whose current
 * Stripe price id is blank in that environment publishes `null` — the same
 * "not sold at this cadence" signal a withdrawn cadence sends, which the
 * client already renders as "not available". Without it, a repriced tier
 * whose new ids had not been pasted yet would advertise an amount that
 * checkout then refuses (`Missing STRIPE_PRICE_ID_… for plan garden`). The
 * handler passes `process.env`; tests of the catalog itself pass nothing.
 */
export function planSummary(
  plan: Plan,
  includePrices = false,
  env?: NodeJS.ProcessEnv
): PlanSummary {
  const summary: PlanSummary = {
    id: plan.id,
    name: plan.name,
    description: plan.description,
    maxPlants: plan.limits.plants,
    maxMembers: plan.limits.members,
    limits: { ...plan.limits },
    features: { ...plan.features },
    householdToolkit: plan.features.householdToolkit,
  };

  if (includePrices) {
    // A cadence is published only when it is offered AND, if the caller gave
    // an environment to check against, its price id is configured there.
    // The free tier owns no price env, so with `env` its monthly price is
    // published from the catalog alone: $0 is a real amount, not a sale.
    const sellable = (interval: BillingInterval): boolean =>
      isIntervalOffered(plan, interval) &&
      (env === undefined || !priceEnvFor(plan, interval) || priceConfigured(plan, interval, env));
    summary.monthlyPrice = sellable('month') ? plan.monthlyPrice : null;
    // null (not undefined) survives JSON serialization as an explicit
    // "no annual option" signal when payment activity is enabled. A WITHDRAWN
    // cadence publishes as null too — the same "not sold at this cadence"
    // signal the client already renders as "not available" — so a tier keeps
    // its annual/lifetime price for the households already on it without the
    // page offering it to new ones.
    summary.annualPrice = sellable('year') ? (plan.annualPrice ?? null) : null;
    summary.lifetimePrice = sellable('lifetime') ? (plan.lifetimePrice ?? null) : null;
  }

  return summary;
}
