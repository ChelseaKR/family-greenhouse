import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckIcon } from '@heroicons/react/24/outline';
import clsx from 'clsx';
import { formatCurrency } from '@/i18n/format';
import type { BillingInterval, Plan, PlanFeatures, PlanId } from '@/services/billingService';
import {
  annualSavingPercent,
  cadenceShown,
  capsLine,
  initialInterval,
  intervalIsOffered,
  rememberInterval,
} from './planPricing';

/** Cadences offered in the toggle, in display order. Labels are catalog keys;
 *  the component resolves them so the grid stays translatable. */
const INTERVALS: { id: BillingInterval; labelKey: string; hintKey?: string }[] = [
  { id: 'month', labelKey: 'pricing.intervalMonthly' },
  { id: 'year', labelKey: 'pricing.intervalYearly', hintKey: 'pricing.hintAnnualSaving' },
  { id: 'lifetime', labelKey: 'pricing.intervalLifetime', hintKey: 'pricing.hintOneTime' },
];

/** The tier's one-line story, translated; the API's `description` is the
 *  fallback for a locale without one. */
const TAGLINE_KEY: Record<PlanId, string> = {
  seedling: 'pricing.taglineSeedling',
  garden: 'pricing.taglineGarden',
  greenhouse: 'pricing.taglineGreenhouse',
};

/** Feature bullets per tier. Caps come from the API (the caps line); these
 *  are the qualitative differences that have no numeric field to read.
 *
 *  The lists are cumulative ("Everything in …"), so a bullet on a paid tier
 *  claims the tiers below lack it. Anything every tier can do belongs on
 *  Seedling: import (POST /plants/import), export (GET /me/export) and the
 *  .ics feed are open to every plan, and so is the care history — the free
 *  tier's 30-day window is an ANALYTICS window, not a history one.
 *
 *  Every bullet here is checkable against code today. A capability that has
 *  not shipped is not listed, whatever the catalog's `features` map says —
 *  see FEATURE_BULLETS.
 *
 *  Greenhouse carried "Priority support" until #607. There is no support
 *  tiering anywhere in the repo: features/legal/SupportPage.tsx hands the one
 *  SUPPORT_EMAIL to every plan, nothing reads a household's tier when a
 *  request arrives, and there is no queue, routing rule or response-time
 *  target to read. It was a service commitment sold at $9.99/mo with nothing
 *  behind it. It goes back when something implements it.
 *
 *  Identification is on NO tier's list since ADR 0042. Garden bundles none
 *  (IDENTIFY_ALLOWANCES in backend/src/services/identifyBudget.ts gives it
 *  0; identification is sold by the pack, ADR 0019), so a Seedling bullet
 *  would read, through "Everything in Seedling", as a Garden claim that is
 *  false. The free tier's one identification a month is a sample, not a
 *  selling point, and Greenhouse's 100 is stated on the help page with the
 *  other metered allowances rather than here. The grid's footer
 *  (`PricingGrid`) says plainly that identification is sold separately. */
const PLAN_FEATURES: Record<PlanId, string[]> = {
  seedling: [
    'pricing.featureSharedHousehold',
    'pricing.featureReminders',
    'pricing.featureSitterBasic',
    'pricing.featureAnalytics30',
    'pricing.featureImportExport',
  ],
  garden: [
    'pricing.featureEverythingSeedling',
    'pricing.featureUnlimitedMembers',
    'pricing.featureFullHistory',
  ],
  greenhouse: ['pricing.featureEverythingGarden', 'pricing.featureManyHomes'],
};

/** One bullet on a card: a catalog key, and the figures it names, if any. */
interface Bullet {
  key: string;
  params?: Record<string, number>;
}

interface FeatureBullet {
  flag: keyof PlanFeatures;
  key: string;
  /** The catalog figures the sentence names. Null when one did not arrive:
   *  the bullet is then left out rather than guessed (ADR 0010). */
  params?: (plan: Plan) => Record<string, number> | null;
  /** The base bullet it follows on the card; without one it goes last. */
  after?: string;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Bullets driven by the catalog's `features` map (backend/src/models/plans.ts).
 * One renders on a tier when that tier has the flag AND the tier below does
 * not — "new here", so the cumulative lists never repeat a bullet.
 *
 * An entry is added by the change that SHIPS the capability, never before:
 * the flag says the tier includes it, this list says it exists. The Away Kit
 * has its two lines (approved 2026-11-18): the sitter-link sentence the
 * Going-away offer already uses, with Garden's own figures from the catalog,
 * and the brief and photo-back in one line. They sit right after "Unlimited
 * household members", because the free card's "1 sitter link at a time, up
 * to 7 days" otherwise reads, through "Everything in Seedling", as Garden's
 * limit too. Plant Tags, the household toolkit, Move Day, kiosk and caretaker
 * seats each add their own line when one is approved (`plantTags`,
 * `householdToolkit`, `moveDay`, `kiosk`, `caretakerSeats`).
 */
const FEATURE_BULLETS: ReadonlyArray<FeatureBullet> = [
  {
    flag: 'awayKit',
    key: 'household.goingAway.lineLinks',
    params: (plan) => {
      const days = plan.limits?.sitterLinkMaxDays;
      const count = plan.limits?.sitterLinksActive;
      return isCount(days) && isCount(count) ? { days, count } : null;
    },
    after: 'pricing.featureUnlimitedMembers',
  },
  {
    flag: 'awayKit',
    key: 'pricing.featureSitterBriefPhotos',
    after: 'pricing.featureUnlimitedMembers',
  },
  { flag: 'chat', key: 'pricing.featureChat' },
  { flag: 'apiKeysRead', key: 'pricing.featureApiRead' },
  { flag: 'apiKeys', key: 'pricing.featureApiAccess' },
];

/** Ascending entitlement order, mirroring PLAN_ORDER in backend/src/models/plans.ts. */
const TIER_ORDER: readonly PlanId[] = ['seedling', 'garden', 'greenhouse'];

/**
 * Flag bullets that are NEW on `plan` — it has the capability and no tier
 * below it does. Resolved through TIER_ORDER rather than the array's own
 * order, because the cumulative "Everything in …" lists only read correctly
 * if "below" means a lower tier; a catalog that arrived in another order
 * would otherwise hang the assistant bullet on Greenhouse and leave Garden
 * claiming nothing.
 */
function newFeatureBullets(plan: Plan, catalog: Plan[]): FeatureBullet[] {
  if (!plan.features) return [];
  const rank = TIER_ORDER.indexOf(plan.id);
  const lower = catalog.filter((p) => TIER_ORDER.indexOf(p.id) < rank);
  return FEATURE_BULLETS.filter(
    ({ flag }) => plan.features?.[flag] === true && !lower.some((p) => p.features?.[flag] === true)
  );
}

/**
 * The card's bullets in order: the tier's own list, each followed by the
 * flag bullets placed after it, then the flag bullets with no place of their
 * own. A flag bullet whose figures did not arrive is left out.
 */
function cardBullets(plan: Plan, catalog: Plan[]): Bullet[] {
  const extra: Bullet[] = [];
  const placed = new Map<string, Bullet[]>();
  for (const bullet of newFeatureBullets(plan, catalog)) {
    const params = bullet.params ? bullet.params(plan) : undefined;
    if (params === null) continue;
    const entry: Bullet = params ? { key: bullet.key, params } : { key: bullet.key };
    if (bullet.after && PLAN_FEATURES[plan.id].includes(bullet.after)) {
      placed.set(bullet.after, [...(placed.get(bullet.after) ?? []), entry]);
    } else {
      extra.push(entry);
    }
  }
  return [
    ...PLAN_FEATURES[plan.id].flatMap((key) => [{ key }, ...(placed.get(key) ?? [])]),
    ...extra,
  ];
}

interface PaidPlanGridProps {
  plans: Plan[];
  /** Household's current tier, when known. Renders a "current plan" marker. */
  currentPlanId?: PlanId;
  /** Replaces the marker's "Current plan" text, for a tier the household is
   *  using without being on it (a running no-card trial, ADR 0027). */
  currentPlanBadge?: string;
  /**
   * Rendered as each tier's call to action. Public pricing passes a link to
   * registration; Settings passes a checkout button. Returning null hides the
   * CTA for that tier (free tier, current plan, non-admin viewer).
   */
  renderCta?: (plan: Plan, interval: BillingInterval, price: number | null) => React.ReactNode;
}

/**
 * Paid-plan catalog UI.
 *
 * Prices are NEVER hardcoded here. Every amount comes from GET /billing/plans,
 * whose projection (planSummary in backend/src/models/plans.ts) omits price
 * fields entirely unless the server has proven both commercial gates are open.
 * That keeps one authority for "are we selling, and at what price": a stale
 * client cannot invent an amount, and a price change is a backend deploy
 * rather than a frontend release.
 *
 * A tier that is missing the price for the selected cadence renders as
 * unavailable rather than free — a blank annual id is a valid partial launch
 * (see environments/*.tfvars), and "$0" would be a lie. The one exception is
 * `cadenceShown`: on the Yearly tab a tier sold only monthly shows its monthly
 * price, marked "billed monthly", and its call to action gets that cadence.
 */
export function PaidPlanGrid({
  plans,
  currentPlanId,
  currentPlanBadge,
  renderCta,
}: PaidPlanGridProps) {
  const { t } = useTranslation();
  const offered = useMemo(() => INTERVALS.filter((i) => intervalIsOffered(plans, i.id)), [plans]);
  const offeredIds = useMemo(() => offered.map((i) => i.id), [offered]);
  const savingPercent = useMemo(() => annualSavingPercent(plans), [plans]);
  // Opens on yearly when it is on sale (ADR 0042, "Yearly first"), on the
  // cadence tapped earlier this visit if there was one, and otherwise on the
  // first cadence actually on sale, so a monthly-only launch doesn't open on
  // an empty "Yearly" tab. The choice lives in component state plus module
  // memory for the page load; it is never written to storage.
  const [interval, setInterval] = useState<BillingInterval>(() => initialInterval(offeredIds));
  // Guard against the selected cadence disappearing when the catalog refetches.
  const active = offeredIds.includes(interval) ? interval : initialInterval(offeredIds);
  const choose = (next: BillingInterval) => {
    rememberInterval(next);
    setInterval(next);
  };

  if (plans.length === 0) return null;

  return (
    <div>
      {offered.length > 1 && (
        <div
          role="group"
          aria-label={t('pricing.intervalLabel')}
          className="mx-auto mt-8 flex w-fit rounded-xl border border-dew bg-paper/85 p-1"
        >
          {offered.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => choose(option.id)}
              aria-pressed={active === option.id}
              className={clsx(
                'rounded-lg px-4 py-2 text-sm font-medium transition-colors min-h-touch',
                active === option.id ? 'bg-primary-700 text-white' : 'text-ink hover:bg-glass/55'
              )}
            >
              {t(option.labelKey)}
              {option.hintKey && (option.id !== 'year' || savingPercent !== null) && (
                <span
                  className={clsx(
                    'ml-2 text-xs',
                    active === option.id ? 'text-white/80' : 'text-gray-500'
                  )}
                >
                  {t(option.hintKey, { percent: savingPercent ?? undefined })}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      <ul className="mt-10 grid gap-6 md:grid-cols-3" role="list">
        {plans.map((plan) => {
          // The cadence this card actually sells, which is not always the tab.
          const { interval: cardInterval, price } = cadenceShown(plan, active);
          const isFree = plan.id === 'seedling';
          // Free tier is always purchasable-by-default; a paid tier with no
          // price at this cadence simply isn't sold right now.
          const unavailable = !isFree && price === null;
          const isCurrent = currentPlanId === plan.id;
          const bullets = cardBullets(plan, plans);

          return (
            <li
              key={plan.id}
              className={clsx(
                'flex flex-col rounded-2xl border bg-white p-6',
                isCurrent ? 'border-primary-500 ring-1 ring-primary-500' : 'border-primary-100'
              )}
            >
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-serif text-2xl tracking-tight text-ink">{plan.name}</h3>
                {isCurrent && (
                  <span className="rounded-full bg-primary-50 px-2 py-0.5 text-xs font-medium text-primary-800">
                    {currentPlanBadge ?? t('pricing.currentPlanBadge')}
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-gray-600">
                {t(TAGLINE_KEY[plan.id], { defaultValue: plan.description })}
              </p>

              <p className="mt-4">
                {unavailable ? (
                  <span className="text-sm text-gray-500">
                    {cardInterval === 'lifetime'
                      ? t('pricing.notAvailableOneTime')
                      : t('pricing.notAvailableInterval')}
                  </span>
                ) : (
                  <>
                    <span className="font-serif text-3xl tracking-tight text-ink">
                      {formatCurrency(price ?? 0)}
                    </span>
                    <span className="ml-1 text-sm text-gray-600">
                      {cardInterval === 'lifetime'
                        ? t('pricing.onceOff')
                        : cardInterval === 'year'
                          ? t('pricing.perYear')
                          : t('pricing.perMonth')}
                    </span>
                    {cardInterval !== active && (
                      <span className="mt-1 block text-xs text-gray-600">
                        {t('pricing.billedMonthlyNote')}
                      </span>
                    )}
                  </>
                )}
              </p>

              {/* Homes, hands and plants are what separate the tiers (ADR
                  0014), so they are set apart from the tagline rather than
                  sharing its styling. Values stay API-sourced. */}
              <p className="mt-4 rounded-lg bg-primary-50 px-3 py-2 text-sm font-medium text-primary-900">
                {capsLine(plan, t)}
              </p>

              <ul className="mt-4 space-y-2" role="list">
                {bullets.map((bullet) => (
                  <li key={bullet.key} className="flex items-start gap-2 text-sm text-gray-700">
                    <CheckIcon
                      className="mt-0.5 h-4 w-4 shrink-0 text-primary-700"
                      aria-hidden="true"
                    />
                    {bullet.params ? t(bullet.key, bullet.params) : t(bullet.key)}
                  </li>
                ))}
              </ul>

              {renderCta && <div className="mt-6 pt-2">{renderCta(plan, cardInterval, price)}</div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
