import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Link } from 'react-router';
import { Card, CardHeader } from '@/components/Card';
import { Alert } from '@/components/Alert';
import { Button } from '@/components/Button';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { formatDate } from '@/i18n/format';
import type { Plan, PlanId, SubscriptionState } from '@/services/billingService';
import {
  buyPlan,
  loadStoreProducts,
  openManageSubscriptions,
  restorePurchases,
  type AppStoreCadence,
  type BuyOutcome,
  type PaidPlanId,
  type PurchaseRefusalCode,
  type RestoreOutcome,
  type StoreProductsByCadence,
} from '@/services/appStorePurchases';

/**
 * Settings → Plan inside the iPhone app when App Store purchases are on
 * (ADR 0041): the paid tiers at the App Store's own prices — Garden monthly
 * and yearly (ADR 0042), Greenhouse monthly — Apple's purchase sheet,
 * Restore purchases, and Apple's Manage Subscriptions sheet.
 *
 * Guideline 3.1.2(c): each row also says what the tier includes, from the
 * App Store's own subscription description and the plan catalog's caps.
 *
 * Guideline 3.1.1 and 3.1.2: the prices shown are StoreKit's `displayPrice`
 * and nothing else (never the catalog's, never the website's); nothing here
 * names or links to another way to pay; the auto-renewal terms and the links
 * to the Terms of Use and Privacy Policy sit next to the buttons.
 *
 * A household that already pays through another route sees that it has a
 * paid plan and no purchase buttons, because the server would refuse a
 * second way of paying for the same home anyway (purchase intent, 409).
 */

const LIVE_STRIPE_STATUSES = new Set(['active', 'trialing', 'past_due', 'unpaid', 'paused']);
const RANK: Record<PlanId, number> = { seedling: 0, garden: 1, greenhouse: 2 };
const PAID: PaidPlanId[] = ['garden', 'greenhouse'];
/** Display order within a tier: the yearly product first, then the monthly
 *  (ADR 0042, "Yearly first"). The App Store list has no toggle, so leading
 *  with the yearly row is its equivalent of the website's default. */
const CADENCES: AppStoreCadence[] = ['year', 'month'];

/** Every product this app sells came back. The App Store can answer with only
 *  some of them, or none, and that answer must not be kept as if complete. */
function isComplete(products: StoreProductsByCadence | undefined): boolean {
  return !!products?.month.garden && !!products.month.greenhouse && !!products.year.garden;
}

interface Purchase {
  plan: PaidPlanId;
  interval: AppStoreCadence;
}

/** The tier this household already has from something other than Apple, if any. */
function paidOutsideAppStore(sub: SubscriptionState | undefined): {
  stripeLive: boolean;
  includedUpTo: PlanId;
} {
  const stripeLive =
    !!sub?.stripeSubscriptionId && (!sub.status || LIVE_STRIPE_STATUSES.has(sub.status));
  let includedUpTo: PlanId = 'seedling';
  const raise = (p: PlanId | undefined) => {
    if (p && RANK[p] > RANK[includedUpTo]) includedUpTo = p;
  };
  raise(sub?.lifetimePlanId);
  if (sub?.gift?.state === 'active') raise(sub.gift.planId);
  return { stripeLive, includedUpTo };
}

function refusalKey(code: PurchaseRefusalCode): string {
  switch (code) {
    case 'ADULT_REQUIRED':
      return 'appStore.adultRequired';
    case 'APP_STORE_LINKED_ELSEWHERE':
      return 'appStore.linkedElsewhere';
    case 'APP_STORE_OTHER_SUBSCRIPTION':
      return 'appStore.otherSubscription';
    case 'APP_STORE_SUBSCRIPTION_ACTIVE':
      return 'appStore.refusedActive';
    default:
      return 'appStore.alreadyPaid';
  }
}

interface Message {
  variant: 'success' | 'error' | 'info';
  text: string;
  /** Only true until the plan is on, so it goes away once it is. */
  untilActive?: boolean;
}

interface AppStorePlansProps {
  subscription: SubscriptionState | undefined;
  isAdmin: boolean;
  planNames: Partial<Record<PlanId, string>>;
  /** The plan catalog, for what each tier includes. Absent, or a tier
   *  without its caps (an older backend), and no includes line is shown. */
  plans?: Plan[];
}

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * What a paid tier gives for its price (Guideline 3.1.2(c)), with the numbers
 * read from the catalog the server publishes, never typed into the copy. A
 * line is shown only when every fact it states was read: a cap that is
 * missing, or not the shape the sentence claims ("any number of people" needs
 * an unlimited member cap), drops the line rather than printing a guess.
 */
function includesLine(
  plan: PaidPlanId,
  catalog: Plan[] | undefined,
  t: TFunction,
  locale: string | undefined
): string | null {
  const limits = catalog?.find((p) => p.id === plan)?.limits;
  if (!limits || !isCount(limits.plants)) return null;
  const plants = limits.plants.toLocaleString(locale);
  if (plan === 'garden') {
    if (limits.members !== null || !isCount(limits.sitterLinkMaxDays)) return null;
    return t('appStore.includesGarden', { plants, sitterDays: limits.sitterLinkMaxDays });
  }
  if (limits.homes !== null) return null;
  return t('appStore.includesGreenhouse', { plants });
}

export function AppStorePlans({ subscription, isAdmin, planNames, plans }: AppStorePlansProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<Message | null>(null);
  const name = (plan: PlanId) => planNames[plan] ?? plan;

  const products = useQuery({
    queryKey: ['app-store-products'],
    queryFn: loadStoreProducts,
    staleTime: (query) => (isComplete(query.state.data) ? 10 * 60_000 : 0),
    retry: 1,
    // StoreKit answers for itself. The default would hold the query and the
    // two mutations below, spinning, until the device is back online.
    networkMode: 'always',
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['subscription'] });

  const buy = useMutation({
    networkMode: 'always',
    mutationFn: ({ plan, interval }: Purchase) => buyPlan(plan, interval),
    onMutate: () => setMessage(null),
    onSuccess: (outcome: BuyOutcome, { plan }) => {
      switch (outcome.kind) {
        case 'purchased':
          setMessage({ variant: 'success', text: t('appStore.purchased', { plan: name(plan) }) });
          void refresh();
          return;
        case 'pending':
          setMessage({ variant: 'info', text: t('appStore.pending'), untilActive: true });
          return;
        case 'unconfirmed':
          setMessage({ variant: 'info', text: t('appStore.unconfirmed'), untilActive: true });
          return;
        case 'cancelled':
          return;
        case 'refused':
          setMessage({ variant: 'info', text: t(refusalKey(outcome.code)) });
          void refresh();
          return;
        case 'unavailable':
          setMessage({ variant: 'info', text: t('appStore.unavailable') });
          return;
        default:
          setMessage({ variant: 'error', text: t('appStore.failed') });
      }
    },
  });

  const restore = useMutation({
    networkMode: 'always',
    mutationFn: restorePurchases,
    onMutate: () => setMessage(null),
    onSuccess: (outcome: RestoreOutcome) => {
      switch (outcome.kind) {
        case 'restored':
          setMessage({
            variant: 'success',
            text: t('appStore.restored', {
              plan: outcome.appStore ? name(outcome.appStore.planId) : '',
            }),
          });
          void refresh();
          return;
        case 'nothing':
          setMessage({ variant: 'info', text: t('appStore.nothingToRestore') });
          return;
        case 'cancelled':
          return;
        case 'refused':
          setMessage({ variant: 'info', text: t(refusalKey(outcome.code)) });
          return;
        default:
          setMessage({ variant: 'error', text: t('appStore.restoreFailed') });
      }
    },
  });

  const manage = async () => {
    setMessage(null);
    if (!(await openManageSubscriptions())) {
      setMessage({ variant: 'error', text: t('appStore.restoreFailed') });
    }
  };

  const appStore = subscription?.appStore;
  const appStoreActive = appStore?.state === 'active';
  const { stripeLive, includedUpTo } = paidOutsideAppStore(subscription);
  const busy = buy.isPending || restore.isPending;

  let body: ReactNode;
  if (appStoreActive && appStore) {
    body = (
      <div className="mt-4 space-y-3">
        <p className="text-sm text-ink" data-testid="app-store-active">
          {t(appStore.willRenew === false ? 'appStore.activeEnds' : 'appStore.activeRenews', {
            plan: name(appStore.planId),
            date: formatDate(appStore.expiresAt),
          })}
        </p>
        <Button variant="secondary" onClick={() => void manage()}>
          {t('appStore.manage')}
        </Button>
      </div>
    );
  } else if (stripeLive || includedUpTo === 'greenhouse') {
    body = (
      <p className="mt-4 text-sm text-gray-600" data-testid="app-store-paid-elsewhere">
        {stripeLive
          ? t('appStore.alreadyPaid')
          : t('appStore.alreadyIncluded', { plan: name(includedUpTo) })}
      </p>
    );
  } else if (products.isPending) {
    body = (
      <div className="mt-4 flex items-center gap-2 text-sm text-gray-600">
        <LoadingSpinner size="sm" />
        <span>{t('appStore.loading')}</span>
      </div>
    );
  } else if (
    !products.data ||
    PAID.filter((p) => RANK[p] > RANK[includedUpTo]).every((p) =>
      CADENCES.every((cadence) => !products.data[cadence][p])
    )
  ) {
    body = (
      <div className="mt-4 space-y-3">
        <p className="text-sm text-gray-600" data-testid="app-store-products-unavailable">
          {t('appStore.productsUnavailable')}
        </p>
        <Button
          variant="secondary"
          onClick={() => void products.refetch()}
          isLoading={products.isFetching}
          disabled={products.isFetching}
        >
          {t('common.retry')}
        </Button>
      </div>
    );
  } else {
    // One row per product the App Store returned, tier by tier and the
    // yearly before the monthly, for the tiers above what the household
    // already has. A yearly row only exists where StoreKit returned the
    // yearly product (ADR 0042), so a store that has not been given one
    // simply shows the monthly.
    const loaded = products.data;
    const includes: Record<PaidPlanId, string | null> = {
      garden: includesLine('garden', plans, t, i18n.resolvedLanguage),
      greenhouse: includesLine('greenhouse', plans, t, i18n.resolvedLanguage),
    };
    const offered = PAID.filter((p) => RANK[p] > RANK[includedUpTo]).flatMap((plan) =>
      CADENCES.flatMap((interval) => {
        const product = loaded[interval][plan];
        return product ? [{ plan, interval, product }] : [];
      })
    );
    body = (
      <ul className="mt-4 space-y-3">
        {offered.map(({ plan, interval, product }) => (
          <li
            key={`${plan}-${interval}`}
            className="flex flex-col gap-2 rounded-lg border border-primary-100 p-4 sm:flex-row sm:items-center sm:justify-between"
            data-testid={
              interval === 'year' ? `app-store-plan-${plan}-yearly` : `app-store-plan-${plan}`
            }
            data-product-id={product.id}
          >
            <div>
              <p className="font-serif text-lg text-ink">{product.displayName || name(plan)}</p>
              <p className="text-sm text-gray-700">
                {t(interval === 'year' ? 'appStore.perYear' : 'appStore.perMonth', {
                  price: product.displayPrice,
                })}
              </p>
              {product.description && (
                <p className="mt-1 text-sm text-gray-700">{product.description}</p>
              )}
              {includes[plan] && (
                <p
                  className="mt-1 text-sm text-gray-600"
                  data-testid={`app-store-includes-${plan}`}
                >
                  {includes[plan]}
                </p>
              )}
            </div>
            <Button
              onClick={() => buy.mutate({ plan, interval })}
              isLoading={
                buy.isPending &&
                buy.variables?.plan === plan &&
                buy.variables?.interval === interval
              }
              disabled={!isAdmin || busy}
            >
              {t('appStore.subscribe', { plan: product.displayName || name(plan) })}
            </Button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Card>
      <CardHeader title={t('appStore.title')} description={t('appStore.description')} />
      {message && !(message.untilActive && appStoreActive) && (
        <Alert variant={message.variant} className="mt-4">
          <p>{message.text}</p>
        </Alert>
      )}
      {body}
      {!isAdmin && !appStoreActive && (
        <p className="mt-3 text-sm text-gray-600">{t('appStore.adminOnly')}</p>
      )}
      <div className="mt-4">
        <Button
          variant="secondary"
          onClick={() => restore.mutate()}
          isLoading={restore.isPending}
          disabled={busy}
        >
          {t('appStore.restore')}
        </Button>
      </div>
      <p className="mt-4 text-xs text-gray-600">{t('appStore.disclosure')}</p>
      <p className="mt-2 flex gap-4 text-xs">
        <Link to="/legal/terms" className="underline">
          {t('appStore.terms')}
        </Link>
        <Link to="/legal/privacy" className="underline">
          {t('appStore.privacy')}
        </Link>
      </p>
    </Card>
  );
}
