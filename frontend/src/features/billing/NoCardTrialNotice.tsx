import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Alert } from '@/components/Alert';
import { buttonStyles } from '@/components/buttonStyles';
import { useActiveHouseholdId } from '@/hooks/useActiveHouseholdId';
import { useIsHouseholdAdmin } from '@/hooks/useActiveHouseholdRole';
import { formatCurrency, formatDate } from '@/i18n/format';
import { isNativeApp } from '@/lib/platform';
import { appStorePurchasesAvailable } from '@/services/appStoreAvailability';
import {
  billingService,
  resolvePlanUsage,
  type Plan,
  type PlanLimits,
  type SubscriptionState,
} from '@/services/billingService';
import { noCardTrialNoticeKind, type NoCardTrialPlacement } from './noCardTrialNoticeKind';
import { CHANGE_PLAN_ROUTE } from './changePlanLink';

/**
 * The in-app notices for the no-card Garden trial (ADR 0027).
 *
 * Three moments, and nothing is sent anywhere else — no email, no push:
 *
 *   - `started`    while the trial runs: what it includes, that no card is
 *                  needed, and the date it ends.
 *   - `endingSoon` in its last NO_CARD_TRIAL_ENDING_SOON_DAYS: the date, and
 *                  exactly what changes when it ends.
 *   - `ended`      after it: what changed. The dashboard stops repeating it
 *                  after NO_CARD_TRIAL_ENDED_DASHBOARD_DAYS; Settings → Billing
 *                  keeps saying it.
 *
 * Whether the trial is running is the SERVER's answer (`noCardTrial.state`).
 * The client clock only chooses between the two sentences for a running trial,
 * so a wrong clock can shift the warning by a day, never claim a trial that has
 * ended is still on.
 *
 * Every figure comes from the published plan catalog, never from this file, so
 * the copy cannot drift from the caps the API enforces. A line that needs a
 * figure the catalog has not delivered is left out rather than guessed.
 */

function limitsOf(plans: Plan[] | undefined, id: Plan['id']): PlanLimits | undefined {
  return plans?.find((plan) => plan.id === id)?.limits;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * The dashboard's notice: reads the subscription and the catalog itself, on the
 * same query keys every other plan-aware card uses.
 */
export function NoCardTrialNotice({ placement }: { placement: NoCardTrialPlacement }) {
  const householdId = useActiveHouseholdId();
  const subscriptionQuery = useQuery({
    queryKey: ['subscription', householdId],
    queryFn: billingService.getCurrentSubscription,
    enabled: Boolean(householdId),
    staleTime: 60_000,
  });
  const plansQuery = useQuery({ queryKey: ['plans'], queryFn: billingService.listPlans });
  // Only an admin can buy a plan (POST /billing/checkout is admin-only), and
  // only while the API says payments are on. A member keeps the plain link.
  const isAdmin = useIsHouseholdAdmin();
  return (
    <NoCardTrialNoticeView
      placement={placement}
      subscription={subscriptionQuery.data}
      plans={plansQuery.data?.plans}
      canBuy={isAdmin && plansQuery.data?.paymentsAvailable === true}
    />
  );
}

/**
 * The notice itself, holding no query of its own. Settings → Billing renders
 * this with the reads it already has instead of mounting a second observer on
 * them: the page's failed-read tests showed a second observer there re-fetching
 * a failed subscription read on every mount and the page never settling.
 */
export function NoCardTrialNoticeView({
  placement,
  subscription,
  plans,
  canBuy = false,
}: {
  placement: NoCardTrialPlacement;
  subscription: SubscriptionState | null | undefined;
  plans: Plan[] | undefined;
  /** The viewer may start a plan checkout: an admin, with payments on. In
   *  Settings it is only whether plans are sold here, which decides the line
   *  about checkout. */
  canBuy?: boolean;
}) {
  const { t } = useTranslation();
  // Inside the apps the notice says what the trial is and what changes when it
  // ends, but not how to buy a plan (Guideline 3.1.1): no "choosing a paid
  // plan goes through checkout" line, and the dashboard link is named for the
  // read-only Plan status it opens there.
  const native = isNativeApp();
  const kind = noCardTrialNoticeKind(subscription, placement);
  const trial = subscription?.noCardTrial;
  if (!kind || !trial) return null;

  const date = formatDate(trial.endsAt, { month: 'long' });
  const seedling = limitsOf(plans, 'seedling');
  const garden = limitsOf(plans, 'garden');
  const key = (name: string) => `settings.billing.noCardTrial.${name}`;

  // The one place a trial household is shown what keeping Garden costs, on
  // the screen it sees most. Before this the dashboard notice only said
  // "Plans and billing", so the price stayed two screens away at the moment
  // the household was deciding. Web and admin only: the apps show no price
  // (Guideline 3.1.1) and a member cannot check out. The amount is the
  // catalog's, never a constant, and with no published price there is no
  // button rather than a guessed one.
  const gardenMonthly = plans?.find((plan) => plan.id === 'garden')?.monthlyPrice;
  // The iPhone app with Apple In-App Purchase on (ADR 0041) does sell plans,
  // in Settings → Plan status, so an admin there gets a "See plans" button,
  // never a price (the App Store's price is shown on that screen, from
  // StoreKit). Only once the trial is ending or has ended: Apple charges when
  // the person confirms and the free days stop counting at once, so a button
  // in the first days would cost a household free days the web never takes.
  const appStorePlansButton =
    placement === 'dashboard' &&
    native &&
    canBuy &&
    kind !== 'started' &&
    appStorePurchasesAvailable();
  const keepGardenLabel =
    placement === 'dashboard' && !native && canBuy && isCount(gardenMonthly) && gardenMonthly > 0
      ? t(key(kind === 'ended' ? 'getGardenBack' : 'keepGarden'), {
          price: formatCurrency(gardenMonthly),
        })
      : null;

  const includes =
    seedling &&
    garden &&
    isCount(seedling.members) &&
    isCount(garden.plants) &&
    isCount(garden.sitterLinkMaxDays)
      ? t(key('includes'), {
          members: seedling.members,
          plants: garden.plants,
          sitterDays: garden.sitterLinkMaxDays,
        })
      : null;

  const changes = seedling
    ? [
        // The server's after-trial cap when it sent one: a grandfathered
        // household keeps more than the catalog's figure (ADR 0040).
        isCount(trial.afterMaxPlants)
          ? t(key('changePlants'), { plants: trial.afterMaxPlants })
          : isCount(seedling.plants)
            ? t(key('changePlants'), { plants: seedling.plants })
            : null,
        isCount(seedling.members) ? t(key('changeMembers'), { members: seedling.members }) : null,
        t(key('changeTags')),
        isCount(seedling.sitterLinkMaxDays)
          ? t(key('changeSitter'), { sitterDays: seedling.sitterLinkMaxDays })
          : null,
        t(key('changeToolkit')),
        isCount(seedling.analyticsHistoryDays)
          ? t(key('changeAnalytics'), { days: seedling.analyticsHistoryDays })
          : null,
      ].filter((line): line is string => line !== null)
    : [];

  // The household's own count, at the moment it decides whether to keep
  // Garden: "you have 11 active plants, more than Seedling's 8" instead of
  // only the general rule below. The cap is the one the server says the
  // household is held to after the trial (`afterMaxPlants`, grandfathered caps
  // included), never the catalog's, and an unread count or an older backend
  // shows no line rather than a guessed one. Only a household strictly over
  // the cap is told it is over; the sentence is the trial emails' own.
  const plantsNow = resolvePlanUsage(subscription)?.plantCount;
  const afterMaxPlants = trial.afterMaxPlants;
  const overPlants =
    kind !== 'started' &&
    isCount(plantsNow) &&
    isCount(afterMaxPlants) &&
    plantsNow > afterMaxPlants
      ? t(key('overPlants'), { n: plantsNow, limit: afterMaxPlants })
      : null;

  return (
    <Alert
      variant={kind === 'endingSoon' ? 'warning' : 'info'}
      title={t(key(`${kind}Title`), { date })}
    >
      <div className="space-y-2 text-sm" data-testid="no-card-trial-notice" data-kind={kind}>
        {kind === 'ended' ? (
          <p>{t(key('endedNow'))}</p>
        ) : (
          <>
            <p>{t(key('noCard'))}</p>
            {kind === 'started' && includes && <p>{includes}</p>}
            {kind === 'started' && <p>{t(key('metered'))}</p>}
            <p>{t(key('after'), { date })}</p>
          </>
        )}
        {overPlants && (
          <p className="font-medium" data-testid="no-card-trial-over-plants">
            {overPlants}
          </p>
        )}
        {kind !== 'started' && changes.length > 0 && (
          <>
            <p className="font-medium">
              {t(key(kind === 'ended' ? 'changedHeading' : 'changesHeading'))}
            </p>
            <ul className="list-disc space-y-1 pl-5">
              {changes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </>
        )}
        {placement === 'billing' && kind !== 'ended' && !native && canBuy && (
          <p>{t(key('subscribeReplaces'))}</p>
        )}
        {keepGardenLabel && (
          <p>
            <Link to={CHANGE_PLAN_ROUTE} className={buttonStyles({ size: 'sm' })}>
              {keepGardenLabel}
            </Link>
          </p>
        )}
        {appStorePlansButton && (
          <p>
            <Link to="/settings/billing" className={buttonStyles({ size: 'sm' })}>
              {t('appStore.lockedSeePlans')}
            </Link>
          </p>
        )}
        {placement === 'dashboard' && !appStorePlansButton && (
          <p>
            <Link to="/settings/billing" className="font-medium underline">
              {native ? t('today.viewPlanStatus') : t(key('billingLink'))}
            </Link>
          </p>
        )}
      </div>
    </Alert>
  );
}
