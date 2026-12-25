import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BillingSettings } from '@/features/settings/BillingSettings';
import {
  evaluatePlanLimits,
  readOutcome,
  resolveCurrentPlan,
  resolvePlanUsage,
  resolveTrialOffer,
  type IdentifyTopUpOffer,
  type Plan,
  type PlanCatalog,
  type PlanUsage,
  type PlanUsageDetail,
  type SubscriptionState,
} from '@/services/billingService';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from '@/i18n/format';
import en from '@/i18n/locales/en/translation.json';
import { trackGoogleConversion } from '@/services/googleAnalytics';
import { resetRememberedIntervalForTests } from '@/features/pricing/planPricing';

// The tapped cadence is module memory for the page load (ADR 0042, "Yearly
// first"); tests in this file share the module, so each starts forgetful.
beforeEach(() => resetRememberedIntervalForTests());

vi.mock('@/services/googleAnalytics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/googleAnalytics')>();
  return { ...actual, trackGoogleConversion: vi.fn() };
});

// What the build was told about website sales (commercial-status.json): open,
// until a test of the pause says otherwise. No repository hold in this file.
const build = vi.hoisted(() => ({ webSalesPaused: false }));
vi.mock('@/config/commercialStatus', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/commercialStatus')>()),
  get WEB_SALES_PAUSED() {
    return build.webSalesPaused;
  },
  get PAID_PLANS_PAUSED_ON_WEB() {
    return build.webSalesPaused;
  },
}));

vi.mock('@/services/billingService', async () => {
  const actual = await vi.importActual<typeof import('@/services/billingService')>(
    '@/services/billingService'
  );
  return {
    ...actual, // keep evaluatePlanLimits (the real limit calc) and types
    // Exactly the surface `billingService` exports today. `startCheckout` and
    // `openPortal` were removed with the purchase UI; mocking names the module
    // no longer has proved nothing and quietly implied a purchase path still
    // existed here.
    billingService: {
      listPlans: vi.fn(),
      getCurrentSubscription: vi.fn(),
      createCheckout: vi.fn(),
      createPortalSession: vi.fn(),
      createTopUpCheckout: vi.fn(),
    },
  };
});

vi.mock('@/hooks/useActiveHouseholdId', () => ({
  useActiveHouseholdId: () => 'hh-1',
}));

const isAdmin = vi.fn(() => true);
vi.mock('@/hooks/useActiveHouseholdRole', () => ({
  useIsHouseholdAdmin: () => isAdmin(),
  useActiveHouseholdRole: () => (isAdmin() ? 'admin' : 'member'),
}));

const PLANS: Plan[] = [
  {
    id: 'seedling',
    name: 'Seedling',
    description: 'Free',
    maxPlants: 10,
    maxMembers: 1,
  },
  {
    id: 'garden',
    name: 'Garden',
    description: 'Families',
    maxPlants: 500,
    maxMembers: 6,
  },
  {
    id: 'greenhouse',
    name: 'Greenhouse',
    description: 'Serious',
    maxPlants: 5000,
    maxMembers: 50,
  },
];

function usage(over: Partial<PlanUsageDetail> = {}): PlanUsageDetail {
  return { plantCount: 4, maxPlants: 10, memberCount: 1, maxMembers: 1, ...over };
}

function legacyUsage(over: Partial<PlanUsage> = {}): PlanUsage {
  return { plantCount: 4, maxPlants: 10, memberCount: 1, maxMembers: 1, ...over };
}

/** Catalog as the API projects it once both commercial gates are open: the
 *  same tiers, now carrying the price fields the server withholds while
 *  payment activity is disabled. */
const PRICED_PLANS: Plan[] = [
  { ...PLANS[0], monthlyPrice: 0, annualPrice: null, lifetimePrice: null },
  { ...PLANS[1], monthlyPrice: 4.99, annualPrice: 39.99, lifetimePrice: 149 },
  { ...PLANS[2], monthlyPrice: 9.99, annualPrice: 79.99, lifetimePrice: null },
];

async function renderBilling(
  sub: SubscriptionState,
  {
    paid = false,
    route = '/settings/billing',
    identifyTopUp,
    plans,
    catalog,
  }: {
    paid?: boolean;
    route?: string;
    identifyTopUp?: IdentifyTopUpOffer;
    plans?: Plan[];
    /** Anything else the catalog carries, as `billingService.listPlans` returns it. */
    catalog?: Partial<PlanCatalog>;
  } = {}
) {
  const { billingService } = await import('@/services/billingService');
  vi.mocked(billingService.listPlans).mockResolvedValue({
    paymentsAvailable: paid,
    commercialHold: { active: !paid, effectiveDate: '2026-07-14' },
    plans: plans ?? (paid ? PRICED_PLANS : PLANS),
    ...(identifyTopUp ? { identifyTopUp } : {}),
    ...catalog,
  });
  vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(sub);
  useAuthStore.setState({
    user: {
      id: 'u-1',
      email: 'a@b.com',
      name: 'A',
      householdId: 'hh-1',
      householdRole: 'admin',
    },
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <BillingSettings />
      </MemoryRouter>
    </QueryClientProvider>
  );
  // Wait for the queries to settle (the plan blurb gives way to content).
  // A no-card trial household also has the trial notice's "Your household is
  // trying Garden …" title above the plan line, hence findAll.
  await screen.findAllByText(/Your household is (on the|trying)/);
}

describe('evaluatePlanLimits (three states, never two)', () => {
  it('reports unknown — not "within" — when there is no usage data at all', () => {
    for (const value of [undefined, null] as const) {
      const limits = evaluatePlanLimits(value);
      expect(limits).toEqual({ plants: 'unknown', members: 'unknown', overall: 'unknown' });
      expect(limits.overall).not.toBe('within');
    }
  });

  it('is within at or under the caps (boundary: exactly at cap is NOT over)', () => {
    expect(evaluatePlanLimits(usage()).overall).toBe('within');
    expect(evaluatePlanLimits(usage({ plantCount: 10 })).overall).toBe('within');
    expect(evaluatePlanLimits(usage({ memberCount: 1 })).overall).toBe('within');
  });

  it('separates a genuine zero from an unknown count', () => {
    expect(evaluatePlanLimits(usage({ plantCount: 0 })).plants).toBe('within');
    expect(evaluatePlanLimits(usage({ plantCount: null })).plants).toBe('unknown');
  });

  it('is over when either plants or members exceed the cap', () => {
    expect(evaluatePlanLimits(usage({ plantCount: 11 })).overall).toBe('over');
    expect(evaluatePlanLimits(usage({ memberCount: 2 })).overall).toBe('over');
  });

  it('never lets an unknown count satisfy a limit', () => {
    // The defect this replaces: `isOverPlanLimit` answered `false` here, and
    // `false` was consumed as "this household is inside its plan".
    const cases: Array<Partial<PlanUsageDetail>> = [
      { plantCount: null, memberCount: null },
      { plantCount: null, memberCount: 1 },
      { plantCount: 4, memberCount: null },
      { plantCount: 0, memberCount: null },
    ];
    for (const override of cases) {
      const limits = evaluatePlanLimits(usage(override));
      expect(limits.overall).toBe('unknown');
      expect(limits.overall).not.toBe('within');
    }
  });

  it('lets a known overage outrank an unknown counter', () => {
    expect(evaluatePlanLimits(usage({ plantCount: 11, memberCount: null }))).toEqual({
      plants: 'over',
      members: 'unknown',
      overall: 'over',
    });
    expect(evaluatePlanLimits(usage({ plantCount: null, memberCount: 2 })).overall).toBe('over');
  });
});

describe('resolvePlanUsage (rolling-deploy compatibility)', () => {
  it('prefers nullable usageDetail over the legacy numeric shape', () => {
    const detail = usage({ plantCount: null, memberCount: 2 });
    expect(
      resolvePlanUsage({
        planId: 'seedling',
        usage: legacyUsage({ plantCount: 0, memberCount: 1 }),
        usageDetail: detail,
      })
    ).toBe(detail);
  });

  it('falls back to legacy usage and tolerates responses with neither shape', () => {
    const legacy = legacyUsage();
    expect(resolvePlanUsage({ planId: 'seedling', usage: legacy })).toBe(legacy);
    expect(resolvePlanUsage({ planId: 'seedling' })).toBeUndefined();
    expect(resolvePlanUsage(undefined)).toBeUndefined();
  });
});

describe('BillingSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows ambient usage meters whenever usage data is present', async () => {
    await renderBilling({ planId: 'seedling', usage: legacyUsage() });
    expect(screen.getByTestId('usage-meters')).toBeInTheDocument();
    expect(screen.getByText('4 of 10 plants')).toBeInTheDocument();
    expect(screen.getByText('1 of 1 members')).toBeInTheDocument();
    // Within limits → neither the over-limit banner nor the can't-check one.
    expect(screen.queryByText('Over your plan limit')).not.toBeInTheDocument();
    expect(screen.queryByText("We couldn't check your plan usage")).not.toBeInTheDocument();
    expect(screen.getByTestId('usage-meter-plants')).toHaveAttribute('data-state', 'within');
  });

  it('renders a genuine zero as zero rather than unavailable', async () => {
    await renderBilling({ planId: 'seedling', usage: legacyUsage({ plantCount: 0 }) });

    expect(screen.getByText('0 of 10 plants')).toBeInTheDocument();
    expect(screen.getByTestId('usage-meter-plants-bar')).toBeInTheDocument();
    expect(screen.queryByText(/plants.*usage unavailable/i)).not.toBeInTheDocument();
    // A genuine zero IS a satisfied limit — and says so, unlike unknown.
    expect(screen.getByTestId('usage-meter-plants')).toHaveAttribute('data-state', 'within');
    expect(screen.queryByText("We couldn't check your plan usage")).not.toBeInTheDocument();
  });

  it('says it could not check when the backend omits usage entirely', async () => {
    await renderBilling({ planId: 'seedling' });
    expect(screen.queryByTestId('usage-meters')).not.toBeInTheDocument();
    expect(screen.queryByText('Over your plan limit')).not.toBeInTheDocument();
    // Silence here reads as "you're fine"; the card must not imply that.
    expect(screen.getByText("We couldn't check your plan usage")).toBeInTheDocument();
  });

  it('renders explicit accessible unavailable states instead of zero-value meters', async () => {
    await renderBilling({
      planId: 'seedling',
      usageDetail: { plantCount: null, maxPlants: 10, memberCount: null, maxMembers: 1 },
    });

    expect(screen.getByRole('list', { name: 'Usage' })).toBeInTheDocument();
    expect(screen.getByText('— of 10 plants — usage unavailable')).toBeInTheDocument();
    expect(screen.getByText('— of 1 members — usage unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('usage-meter-plants-bar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('usage-meter-members-bar')).not.toBeInTheDocument();
    expect(screen.queryByText('0 of 10 plants')).not.toBeInTheDocument();
    expect(screen.queryByText('Over your plan limit')).not.toBeInTheDocument();
  });

  it('states that the limit could not be checked rather than staying silent', async () => {
    // The second-order half of #308: the meter already said "unavailable",
    // but the over-limit banner's absence still read as "you are under your
    // limit". Unknown now has its own message.
    await renderBilling({
      planId: 'seedling',
      usageDetail: { plantCount: null, maxPlants: 10, memberCount: 1, maxMembers: 1 },
    });

    expect(screen.getByText("We couldn't check your plan usage")).toBeInTheDocument();
    expect(
      screen.getByText(/we can't tell whether this household is within its plan limits/i)
    ).toBeInTheDocument();
    expect(screen.queryByText('Over your plan limit')).not.toBeInTheDocument();
    expect(screen.getByTestId('usage-meter-plants')).toHaveAttribute('data-state', 'unknown');
    expect(screen.getByTestId('usage-meter-members')).toHaveAttribute('data-state', 'within');
  });

  it('keeps the warning when one counter is unknown but the known counter is over its cap', async () => {
    await renderBilling({
      planId: 'seedling',
      // A stale/cached legacy value must not win over the detail supplied by
      // the current backend.
      usage: legacyUsage({ plantCount: 0, memberCount: 1 }),
      usageDetail: { plantCount: 25, maxPlants: 10, memberCount: null, maxMembers: 1 },
    });

    expect(screen.getByText('Over your plan limit')).toBeInTheDocument();
    expect(screen.getByText('25 of 10 plants')).toBeInTheDocument();
    expect(screen.getByText('— of 1 members — usage unavailable')).toBeInTheDocument();
    // A known overage is the actionable message; it outranks the unknown one
    // rather than showing both.
    expect(screen.queryByText("We couldn't check your plan usage")).not.toBeInTheDocument();
  });

  it('shows the over-limit banner after a downgrade leaves the household over its caps', async () => {
    await renderBilling({
      planId: 'seedling',
      stripeCustomerId: 'cus_1',
      usage: { plantCount: 25, maxPlants: 10, memberCount: 4, maxMembers: 1 },
    });
    expect(screen.getByText('Over your plan limit')).toBeInTheDocument();
    // Read/edit/delete keep working; adding is what's blocked.
    expect(screen.getByText(/view, edit, and remove/)).toBeInTheDocument();
    // Historical Stripe state does not reopen a billing-management surface.
    expect(screen.queryByRole('button', { name: 'Manage subscription' })).not.toBeInTheDocument();
    // Meters still render, flagged as over.
    expect(screen.getByText('25 of 10 plants')).toBeInTheDocument();
  });

  it('shows the banner without the manage link when there is no Stripe customer', async () => {
    await renderBilling({
      planId: 'seedling',
      usage: { plantCount: 25, maxPlants: 10, memberCount: 1, maxMembers: 1 },
    });
    expect(screen.getByText('Over your plan limit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage subscription' })).not.toBeInTheDocument();
  });

  it('shows only current plan status on the web, with no commercial controls or amounts', async () => {
    await renderBilling({ planId: 'seedling' });
    expect(screen.getByText('New paid plans are paused')).toBeInTheDocument();
    expect(screen.getByText(/current plan limits/i)).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Billing interval' })).not.toBeInTheDocument();
    expect(screen.queryByText('Greenhouse')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /upgrade|subscribe|manage/i })
    ).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$\s*\d/);
    expect(screen.queryByText("Plan changes aren't available in the app.")).not.toBeInTheDocument();
  });

  describe('inside the native (Capacitor) shells', () => {
    beforeEach(() => {
      // Simulate the global the Capacitor bridge injects (lib/platform.ts
      // reads it instead of importing @capacitor/core).
      (window as unknown as { Capacitor?: unknown }).Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
      };
    });

    afterEach(() => {
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    });

    it('hides ALL purchase UI (store payment rules) and shows the read-only notice', async () => {
      await renderBilling({
        planId: 'garden',
        stripeCustomerId: 'cus_1',
        usage: legacyUsage(),
      });
      // No checkout cards (Greenhouse is the non-current plan here), no
      // cadence toggle, no Stripe portal button.
      expect(screen.queryByText('Greenhouse')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Upgrade to/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Billing interval' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Manage subscription' })).not.toBeInTheDocument();
      // Read-only state: current plan + usage still visible, plus the notice.
      expect(screen.getByText("Plan changes aren't available in the app.")).toBeInTheDocument();
      expect(screen.getByTestId('usage-meters')).toBeInTheDocument();
    });

    it('hides the over-limit banner portal link on native too', async () => {
      await renderBilling({
        planId: 'seedling',
        stripeCustomerId: 'cus_1',
        usage: { plantCount: 25, maxPlants: 10, memberCount: 1, maxMembers: 1 },
      });
      expect(screen.getByText('Over your plan limit')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Manage subscription' })).not.toBeInTheDocument();
    });
  });

  it('does not expose retained monthly, annual, or lifetime pricing', async () => {
    await renderBilling({ planId: 'seedling' });
    expect(document.body.textContent).not.toMatch(/\$\s*\d/);
    expect(
      screen.queryByText(/monthly|annual|lifetime|billed yearly|pay once/i)
    ).not.toBeInTheDocument();
  });
});

describe('purchase controls once payment activity is available', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isAdmin.mockReturnValue(true);
  });

  it('follows the API, not the build-time flag, when deciding to show prices', async () => {
    // A frontend deployed ahead of its backend must not advertise amounts the
    // server is still refusing to honour.
    await renderBilling({ planId: 'seedling' }, { paid: false });
    expect(screen.getByText('New paid plans are paused')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$\s*\d/);

    cleanup();
    await renderBilling({ planId: 'seedling' }, { paid: true });
    expect(screen.queryByText('New paid plans are paused')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to Garden' })).toBeInTheDocument();
  });

  it('opens Plan status on Yearly, with the yearly amount and saving, and Monthly one tap away (ADR 0042, "Yearly first")', async () => {
    await renderBilling({ planId: 'seedling' }, { paid: true });

    const yearly = screen.getByRole('button', { name: /Yearly/ });
    expect(yearly).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Monthly/ })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.getByText('$39.99')).toBeInTheDocument();
    expect(screen.getAllByText('per year').length).toBeGreaterThan(0);
    expect(screen.queryByText('$4.99')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Monthly/ }));
    expect(screen.getByRole('button', { name: /Monthly/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('$4.99')).toBeInTheDocument();
  });

  it('starts checkout with a fresh idempotency key per click, at the yearly cadence by default', async () => {
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.createCheckout).mockResolvedValue({ url: 'https://pay.example/s1' });
    await renderBilling({ planId: 'seedling' }, { paid: true });

    await userEvent.click(screen.getByRole('button', { name: 'Switch to Garden' }));

    // `interval: 'year'` is what the server resolves to the yearly Stripe
    // price id (`priceEnvFor` in backend/src/models/plans.ts; pinned by
    // backend/tests/unit/services/billing.test.ts).
    expect(billingService.createCheckout).toHaveBeenCalledWith({
      planId: 'garden',
      interval: 'year',
      checkoutAttemptId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      ),
    });
  });

  it('buys Greenhouse monthly from the Yearly tab, the cadence its card shows (ADR 0042)', async () => {
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.createCheckout).mockResolvedValue({ url: 'https://pay.example/s1' });
    await renderBilling(
      { planId: 'seedling' },
      {
        paid: true,
        plans: [
          PRICED_PLANS[0],
          PRICED_PLANS[1],
          { ...PRICED_PLANS[2], annualPrice: null, lifetimePrice: null },
        ],
      }
    );

    expect(screen.getByRole('button', { name: /Yearly/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Billed monthly')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Switch to Greenhouse' }));

    expect(billingService.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ planId: 'greenhouse', interval: 'month' })
    );
  });

  it('carries the selected interval into checkout when Monthly is tapped', async () => {
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.createCheckout).mockResolvedValue({ url: 'https://pay.example/s1' });
    await renderBilling({ planId: 'seedling' }, { paid: true });

    await userEvent.click(screen.getByRole('button', { name: /Monthly/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Switch to Garden' }));

    expect(billingService.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ planId: 'garden', interval: 'month' })
    );
  });

  it('offers lifetime on Garden only, and never renders a paid tier as free', async () => {
    await renderBilling({ planId: 'seedling' }, { paid: true });
    await userEvent.click(screen.getByRole('button', { name: /Lifetime/ }));

    expect(screen.getByRole('button', { name: 'Buy Garden for life' })).toBeInTheDocument();
    // Greenhouse has no lifetime price: it must read as unavailable, never $0.
    expect(screen.queryByRole('button', { name: /Greenhouse/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Not available as a one-time purchase/)).toBeInTheDocument();
  });

  it('routes a household with a live subscription to the portal instead of a second purchase', async () => {
    // The API answers 409 here precisely to avoid billing twice; the UI should
    // not put the user in a position to earn that error.
    await renderBilling(
      {
        planId: 'garden',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'active',
      },
      { paid: true }
    );

    expect(screen.queryByRole('button', { name: 'Switch to Greenhouse' })).not.toBeInTheDocument();
    expect(screen.getByText(/Manage subscription.*to switch to Greenhouse/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Manage subscription' })).toBeInTheDocument();
  });

  it('still allows a lifetime purchase alongside a live subscription', async () => {
    // Exempt by design: the lifetime webhook cancels the prior subscription.
    await renderBilling(
      {
        planId: 'garden',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'active',
      },
      { paid: true }
    );
    await userEvent.click(screen.getByRole('button', { name: /Lifetime/ }));
    // Same tier, so this is a conversion rather than a new purchase.
    expect(screen.getByRole('button', { name: 'Switch Garden to lifetime' })).toBeInTheDocument();
  });

  it('withholds purchase and portal controls from a non-admin member', async () => {
    isAdmin.mockReturnValue(false);
    await renderBilling({ planId: 'seedling', stripeCustomerId: 'cus_1' }, { paid: true });

    expect(screen.queryByRole('button', { name: 'Switch to Garden' })).not.toBeInTheDocument();
    expect(screen.getAllByText(/Only a household admin can/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Manage subscription' })).toBeDisabled();
  });

  it('surfaces an actionable message instead of a raw failure', async () => {
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.createCheckout).mockRejectedValue({ response: { status: 503 } });
    await renderBilling({ planId: 'seedling' }, { paid: true });

    await userEvent.click(screen.getByRole('button', { name: 'Switch to Garden' }));

    expect(
      await screen.findByText(/Payments are currently paused\. No charge was made\./)
    ).toBeInTheDocument();
  });

  it('tells a household whose checkout Stripe has not reported on yet to wait — not that it is already subscribed', async () => {
    // The server refuses a second plan checkout while one it handed out is
    // unreported (409, `details.code: CHECKOUT_PENDING`). The row does not
    // yet say "subscribed", so the already-subscribed copy would contradict
    // the plan card beside it; and the portal cannot help — the fix is time.
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.createCheckout).mockRejectedValue({
      response: {
        status: 409,
        data: {
          message: 'A checkout for this household is already in progress.',
          details: { code: 'CHECKOUT_PENDING' },
        },
      },
    });
    await renderBilling({ planId: 'seedling' }, { paid: true });

    await userEvent.click(screen.getByRole('button', { name: 'Switch to Garden' }));

    expect(
      await screen.findByText(/A checkout for this household is already in progress/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/already has an active subscription/)).not.toBeInTheDocument();
  });

  it('re-reads entitlement after returning from checkout, since only the webhook knows', async () => {
    // The app-wide query defaults (5-minute staleTime, refetchOnWindowFocus
    // off) are right for data this client mutates. Entitlement is not: Stripe
    // tells the server via webhook and this client is never informed, so
    // without an override a household that just paid keeps seeing its old
    // plan — and reasonably tries paying again.
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.getCurrentSubscription)
      .mockResolvedValueOnce({ planId: 'seedling' })
      .mockResolvedValue({ planId: 'garden', stripeCustomerId: 'cus_1', status: 'active' });

    await renderBilling(
      { planId: 'seedling' },
      { paid: true, route: '/settings/billing?status=success' }
    );

    // The first read still shows the pre-purchase row; polling picks up the
    // webhook's write shortly after.
    await waitFor(() => expect(billingService.getCurrentSubscription).toHaveBeenCalledTimes(2), {
      timeout: 6000,
    });
  });

  it('tells a trialing household when its first charge lands', async () => {
    // A trial that does not say when it ends is a surprise charge with extra
    // steps: status stays trialing, nothing on the page changes, and the
    // household has no way to know it has not been billed yet or when it will
    // be.
    await renderBilling(
      {
        planId: 'garden',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'trialing',
        currentPeriodEnd: '2026-09-17T02:45:20.000Z',
      },
      { paid: true }
    );

    // The status marker on the plan line, and the date sentence below it.
    expect(screen.getByText(/plan \(free trial\)/)).toBeInTheDocument();
    expect(screen.getByText(/Your free trial ends on/)).toBeInTheDocument();
    expect(screen.getByText(/You will not be charged before then/)).toBeInTheDocument();
  });

  it('says the plan is kept while Stripe retries the first declined charge (#593)', async () => {
    // A card-based trial converts, Stripe cannot take the money, and the
    // subscription goes trialing -> past_due. The owner's decision on #593:
    // the household keeps its plan while Stripe's automatic retries run, and
    // the server entitles `past_due` to match. So the page names the failed
    // payment and asks for the card, but says nothing has been taken away.
    await renderBilling(
      {
        planId: 'garden',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'past_due',
        usageDetail: { plantCount: 12, maxPlants: 200, memberCount: 2, maxMembers: null },
      },
      { paid: true }
    );

    expect(screen.getByText('Your last payment didn’t go through')).toBeInTheDocument();
    expect(screen.getByTestId('payment-failed-body')).toHaveTextContent(
      /keeps the Garden plan and everything it includes — nothing has changed yet/
    );
    expect(screen.getByTestId('payment-failed-body')).toHaveTextContent(
      /If the last retry fails, your subscription is canceled and your household drops to the free Seedling plan’s limits/
    );
    expect(screen.getByTestId('payment-failed-body')).toHaveTextContent(
      /Update the card to keep Garden\./
    );
    expect(
      screen.getByText(/Update the card under “Manage subscription” below\./)
    ).toBeInTheDocument();
    // The plan line still says the payment has not gone through.
    expect(screen.getByText(/but its last payment has not gone through/)).toBeInTheDocument();
    // Nothing on the page may say the caps dropped while they have not. (The
    // retry notice names the free plan, but only as what the LAST failed retry
    // leads to. The lapsed notice is the one that says the caps have dropped.)
    expect(screen.queryByText(/We couldn’t take your last payment/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Until it is settled/)).not.toBeInTheDocument();
  });

  it('keeps a real over-limit warning during the retries, when the caps are still the plan’s', async () => {
    // While retrying, the caps are the paid plan's own, so an over-limit
    // warning is about the plan and is not a misattribution of the failure.
    await renderBilling(
      {
        planId: 'garden',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'past_due',
        usageDetail: { plantCount: 300, maxPlants: 200, memberCount: 2, maxMembers: null },
      },
      { paid: true }
    );

    expect(screen.getByText('Your last payment didn’t go through')).toBeInTheDocument();
    expect(screen.getByText('Over your plan limit')).toBeInTheDocument();
  });

  it('names the dropped caps once Stripe has given up on the payment (unpaid)', async () => {
    // Retries exhausted: Stripe marks the subscription unpaid and the server
    // drops the household to Seedling's caps. `planId` still says garden.
    await renderBilling(
      {
        planId: 'garden',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'unpaid',
        usage: { plantCount: 25, maxPlants: 10, memberCount: 4, maxMembers: 1 },
      },
      { paid: true }
    );

    expect(screen.getByText(/We couldn’t take your last payment/)).toBeInTheDocument();
    // The two facts a household needs and could not get anywhere in the app.
    expect(screen.getByText(/nothing is deleted/)).toBeInTheDocument();
    expect(
      screen.getByText(/Update the card under “Manage subscription” below\./)
    ).toBeInTheDocument();
    // The plan line no longer asserts the paid plan is in force.
    expect(screen.getByText(/but its last payment has not gone through/)).toBeInTheDocument();
    expect(screen.queryByText('Your household is on the Garden plan.')).not.toBeInTheDocument();
    // One cause, one warning: the generic over-limit banner would blame "your
    // current plan" for a cap that plan does not have.
    expect(screen.queryByText('Over your plan limit')).not.toBeInTheDocument();
  });

  it('points a non-admin at an admin rather than at a button they cannot press', async () => {
    isAdmin.mockReturnValue(false);
    await renderBilling(
      {
        planId: 'garden',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'unpaid',
      },
      { paid: true }
    );

    expect(screen.getByText(/We couldn’t take your last payment/)).toBeInTheDocument();
    expect(
      screen.queryByText(/Update the card under “Manage subscription” below\./)
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByText('Only a household admin can manage billing.').length
    ).toBeGreaterThan(0);
  });

  it('does not name the free plan when a tier bought outright is the floor', async () => {
    // getEntitledPlan keeps a lifetime tier under a lapsed subscription
    // (withLifetimeFloor), so this household keeps Garden's caps, not
    // Seedling's. "You now have the free Seedling plan's limits" would be false.
    await renderBilling(
      {
        planId: 'greenhouse',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'unpaid',
        lifetimePlanId: 'garden',
      },
      { paid: true }
    );

    expect(screen.getByText(/We couldn’t take your last payment/)).toBeInTheDocument();
    expect(screen.getByText(/the plan it already owns outright or was given/)).toBeInTheDocument();
    expect(screen.queryByText(/free Seedling plan’s limits/)).not.toBeInTheDocument();
  });

  it('does not call an unknown status a failed payment', async () => {
    // checkout.session.completed records the subscription id before any status
    // is known. "Your payment failed" there would be a worse claim than the
    // silence it replaces.
    await renderBilling(
      { planId: 'garden', stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' },
      { paid: true }
    );

    expect(screen.queryByText(/We couldn’t take your last payment/)).not.toBeInTheDocument();
    expect(screen.getByText('Your household is on the Garden plan.')).toBeInTheDocument();
  });

  it('does not promise a trial end date to a household that already cancelled', async () => {
    // Two dates would contradict each other; the cancellation notice is the
    // more useful message.
    await renderBilling(
      {
        planId: 'garden',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'trialing',
        cancelAtPeriodEnd: true,
        currentPeriodEnd: '2026-09-17T02:45:20.000Z',
      },
      { paid: true }
    );

    expect(screen.queryByText(/Your free trial ends on/)).not.toBeInTheDocument();
    expect(screen.getByText(/Canceled/)).toBeInTheDocument();
  });

  it('treats an unknown status on a live subscription as live, not as no subscription', async () => {
    // checkout.session.completed records the subscription id without a status,
    // so there is a window where the row cannot describe a subscription the
    // household really holds. Offering a purchase button there earns a 409 at
    // best and a second concurrent subscription at worst.
    await renderBilling(
      { planId: 'garden', stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' },
      { paid: true }
    );

    expect(screen.queryByRole('button', { name: 'Switch to Greenhouse' })).not.toBeInTheDocument();
    expect(screen.getByText(/Manage subscription.*to switch to Greenhouse/)).toBeInTheDocument();
  });

  it('tells a cancelled household when its plan actually ends', async () => {
    // Stripe keeps a cancelled subscription serving until the period ends, so
    // status stays trialing/active and nothing else on the page changes.
    // Without this notice the cancellation is completely invisible.
    await renderBilling(
      {
        planId: 'greenhouse',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'trialing',
        cancelAtPeriodEnd: true,
        currentPeriodEnd: '2026-09-16T05:19:51.000Z',
      },
      { paid: true }
    );

    expect(screen.getByText(/Canceled/)).toBeInTheDocument();
    expect(screen.getByText(/returns to Seedling/)).toBeInTheDocument();
  });

  it('shows no cancellation notice for a household that has not cancelled', async () => {
    await renderBilling(
      {
        planId: 'greenhouse',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'active',
      },
      { paid: true }
    );
    expect(screen.queryByText(/Canceled/)).not.toBeInTheDocument();
  });

  it('never offers a tier the household already owns outright', async () => {
    // A lifetime purchase has no stripeSubscriptionId, so hasLiveSubscription
    // is false and the double-billing guard cannot see it. Without an
    // explicit check the UI would invite the household to buy Garden again.
    await renderBilling(
      { planId: 'garden', stripeCustomerId: 'cus_1', lifetimePlanId: 'garden' },
      { paid: true }
    );

    expect(screen.queryByRole('button', { name: /Garden/ })).not.toBeInTheDocument();
    expect(screen.getByText('You own this plan permanently.')).toBeInTheDocument();
  });

  it('still offers a strictly higher tier to a lifetime owner', async () => {
    // Lifetime is a floor, not a ceiling — Greenhouse is genuinely more than
    // what they bought, and the marker survives the upgrade.
    await renderBilling(
      { planId: 'garden', stripeCustomerId: 'cus_1', lifetimePlanId: 'garden' },
      { paid: true }
    );
    expect(screen.getByRole('button', { name: 'Switch to Greenhouse' })).toBeInTheDocument();
  });

  it("does not offer a purchase path for the household's current plan", async () => {
    await renderBilling({ planId: 'garden' }, { paid: true });
    expect(screen.queryByRole('button', { name: 'Switch to Garden' })).not.toBeInTheDocument();
    expect(screen.getByText('This is your current plan.')).toBeInTheDocument();
  });
});

/**
 * The 14-day trial is once per HOUSEHOLD (`trialConsumedAt`, never cleared by
 * cancellation), but every trial sentence in the product was unconditional —
 * including this one, which sits directly above the purchase buttons (#602).
 *
 * A household that cancelled, or whose card failed until Stripe's dunning ran
 * out, is dropped to `seedling` with a dead status. `hasLiveSubscription` is
 * false, so this card renders the purchase grid again — and told them they had
 * 14 free days when the next click charges them at once.
 *
 * `trialAvailable` is the boolean that makes the sentence answerable. Three
 * states, and `unknown` is not folded into either: a missing field is an older
 * backend or a cached response, not evidence that the trial is gone.
 */
describe('BillingSettings — the free trial is once per household (#602)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isAdmin.mockReturnValue(true);
  });

  it('warns a returning household that its trial is spent and it will be charged', async () => {
    await renderBilling(
      { planId: 'seedling', stripeCustomerId: 'cus_1', status: 'canceled', trialAvailable: false },
      { paid: true }
    );

    // The purchase path really is open — this is the household that gets the
    // grid back, which is what made the old sentence dangerous rather than
    // merely imprecise.
    expect(screen.getByRole('button', { name: 'Switch to Garden' })).toBeInTheDocument();
    expect(screen.getByText(/already had its free trial/, { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText(/charged straight away/, { selector: 'p' })).toBeInTheDocument();
  });

  it('tells a household that still has its trial that a new subscription starts with it', async () => {
    await renderBilling({ planId: 'seedling', trialAvailable: true }, { paid: true });

    const description = screen.getByText(/has not used its 14-day free trial yet/, {
      selector: 'p',
    });
    expect(description).toBeInTheDocument();
    expect(description).toHaveTextContent(/nothing is charged until it ends/);
  });

  it('states the rule, true either way, when the backend did not send the field', async () => {
    // Rolling deploy or a cached PWA response. Reading the absence as "used"
    // would frighten a first-time buyer; reading it as "available" would
    // repeat the original lie. So it says what is always true instead.
    await renderBilling({ planId: 'seedling' }, { paid: true });

    const description = screen.getByText(/Free trials are once per household and do not stack/, {
      selector: 'p',
    });
    expect(description).toBeInTheDocument();
    expect(description).toHaveTextContent(/once per household/);
    // And it does not claim to know which case this household is in.
    expect(description).not.toHaveTextContent(/This household/);
  });
});

describe('BillingSettings — a household on the no-card Garden trial (ADR 0027)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isAdmin.mockReturnValue(true);
  });

  const endsAt = new Date(Date.now() + 11 * 24 * 60 * 60 * 1000).toISOString();
  const trialHousehold: SubscriptionState = {
    planId: 'seedling',
    trialAvailable: true,
    usageDetail: usage({ plantCount: 0, maxPlants: 500, maxMembers: 6 }),
    noCardTrial: { state: 'active', endsAt },
    gift: null,
  };

  it('marks Garden, not Seedling, as the plan in use, and offers to keep it', async () => {
    await renderBilling(trialHousehold, { paid: true });
    const date = formatDate(endsAt, { month: 'long' });

    expect(screen.getByTestId('current-plan')).toHaveTextContent(
      `Your household is trying Garden free until ${date}. After that it moves to the free Seedling plan unless an admin chooses a paid plan.`
    );
    // The marker sits on Garden's card, the tier the household is using.
    const gardenCard = screen.getByRole('heading', { name: 'Garden' }).closest('li')!;
    const seedlingCard = screen.getByRole('heading', { name: 'Seedling' }).closest('li')!;
    expect(within(gardenCard).getByText(`Trying free until ${date}`)).toBeInTheDocument();
    expect(within(seedlingCard).queryByText(/Trying free|Current plan/)).not.toBeInTheDocument();
    expect(screen.queryByText('Current plan')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep Garden' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Switch to Garden' })).not.toBeInTheDocument();
    // Greenhouse is still an upgrade from what the household is using.
    expect(screen.getByRole('button', { name: 'Switch to Greenhouse' })).toBeInTheDocument();
  });

  it('goes back to the plain labels once the trial has ended', async () => {
    await renderBilling(
      { ...trialHousehold, noCardTrial: { state: 'ended', endsAt: new Date(0).toISOString() } },
      { paid: true }
    );
    expect(screen.getByText('Current plan')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to Garden' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep Garden' })).not.toBeInTheDocument();
  });
});

describe('BillingSettings — every upgrade prompt lands on the plan choice', () => {
  const OFFER: IdentifyTopUpOffer = {
    available: true,
    credits: 20,
    validityDays: 365,
    priceUsd: 1.99,
  };
  const endsAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  const trialHousehold: SubscriptionState = {
    planId: 'seedling',
    trialAvailable: true,
    usageDetail: usage({ plantCount: 3, maxPlants: 200, maxMembers: 6 }),
    noCardTrial: { state: 'active', endsAt },
    gift: null,
  };
  const scrolled: Element[] = [];
  const original = Element.prototype.scrollIntoView;

  beforeEach(() => {
    vi.clearAllMocks();
    isAdmin.mockReturnValue(true);
    scrolled.length = 0;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
  });

  afterEach(() => {
    Element.prototype.scrollIntoView = original;
    cleanup();
  });

  it('renders Change plan right under Plan status, above the identification pack', async () => {
    await renderBilling(trialHousehold, { paid: true, identifyTopUp: OFFER });

    const changePlan = screen.getByRole('heading', { name: 'Change plan' }).closest('[id]')!;
    expect(changePlan).toHaveAttribute('id', 'change-plan');
    const topUp = screen.getByTestId('identify-top-up-card');
    // DOCUMENT_POSITION_FOLLOWING: the pack comes after the plan choice.
    expect(
      changePlan.compareDocumentPosition(topUp) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Plan status' })).toBeInTheDocument();
  });

  it('scrolls to the plan choice when opened from a prompt (#change-plan)', async () => {
    await renderBilling(trialHousehold, {
      paid: true,
      identifyTopUp: OFFER,
      route: '/settings/billing#change-plan',
    });

    await waitFor(() => expect(scrolled.map((el) => el.id)).toContain('change-plan'));
    expect(screen.getByRole('button', { name: 'Keep Garden' })).toBeInTheDocument();
  });

  it('stays at the top when opened without the fragment', async () => {
    await renderBilling(trialHousehold, { paid: true, identifyTopUp: OFFER });

    expect(scrolled.map((el) => el.id)).not.toContain('change-plan');
  });
});

describe('resolveTrialOffer (three states, never two)', () => {
  it('keeps an absent field apart from a real false', () => {
    expect(resolveTrialOffer({ planId: 'seedling', trialAvailable: true })).toBe('available');
    expect(resolveTrialOffer({ planId: 'seedling', trialAvailable: false })).toBe('used');
    for (const subscription of [undefined, null, { planId: 'seedling' as const }]) {
      expect(resolveTrialOffer(subscription)).toBe('unknown');
    }
  });
});

describe('BillingSettings — identification top-up pack (ADR 0019)', () => {
  const OFFER: IdentifyTopUpOffer = {
    available: true,
    credits: 20,
    validityDays: 365,
    priceUsd: 1.99,
  };

  beforeEach(() => {
    isAdmin.mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
  });

  it('renders the pack with the household balance when the catalog offers it', async () => {
    await renderBilling(
      {
        planId: 'garden',
        identifyCredits: { remaining: 12, expiresAt: '2027-09-03T12:00:00.000Z' },
      },
      { paid: true, identifyTopUp: OFFER }
    );
    expect(screen.getByTestId('identify-top-up-card')).toBeInTheDocument();
    expect(screen.getByText('20 identifications for $1.99')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Buy 20 for $1.99' })).toBeInTheDocument();
    expect(screen.getByTestId('identify-credit-balance')).toHaveTextContent(
      /12 identification credits left/
    );
  });

  it('tells a Garden household identification is not included, not that it needs more', async () => {
    await renderBilling(
      {
        planId: 'garden',
        identifyAllowance: { monthly: 0, planName: 'Garden' },
        identifyCredits: { remaining: 12, expiresAt: null },
      },
      { paid: true, identifyTopUp: OFFER }
    );
    const card = screen.getByTestId('identify-top-up-card');
    expect(card).toHaveTextContent(
      'Identification is sold as a 20-identification pack for $1.99; it is not included in Garden.'
    );
    expect(card).toHaveTextContent('12 identification credits left');
    expect(card).not.toHaveTextContent(/Need more|monthly allowance|resets|0 of 0/);
    expect(screen.getByRole('button', { name: 'Buy 20 for $1.99' })).toBeInTheDocument();
    // No identification meter, so nothing can read "0 of 0" or "0 left".
    expect(screen.queryByText(/\b0 of 0\b|\b0 left\b/)).not.toBeInTheDocument();
  });

  it('keeps the allowance wording for a plan that has an allowance', async () => {
    await renderBilling(
      {
        planId: 'seedling',
        identifyAllowance: { monthly: 1, planName: 'Seedling' },
        identifyCredits: { remaining: 0, expiresAt: null },
      },
      { paid: true, identifyTopUp: OFFER }
    );
    const card = screen.getByTestId('identify-top-up-card');
    expect(card).toHaveTextContent('Need more identifications?');
    expect(card).toHaveTextContent(/monthly allowance/);
    expect(card).not.toHaveTextContent(/not included/);
  });

  it('renders nothing for the pack when the catalog does not offer it and the household holds no credits', async () => {
    await renderBilling(
      { planId: 'garden', identifyCredits: { remaining: 0, expiresAt: null } },
      {
        paid: true,
        identifyTopUp: { available: false, credits: 20, validityDays: 365, priceUsd: 1.99 },
      }
    );
    expect(screen.queryByTestId('identify-top-up-card')).not.toBeInTheDocument();
  });

  it('renders nothing for the pack against an older backend that publishes no offer', async () => {
    await renderBilling({ planId: 'garden' }, { paid: true });
    expect(screen.queryByTestId('identify-top-up-card')).not.toBeInTheDocument();
  });

  it('keeps a held balance visible even when the pack is no longer for sale', async () => {
    await renderBilling(
      { planId: 'garden', identifyCredits: { remaining: 4, expiresAt: null } },
      {
        paid: true,
        identifyTopUp: { available: false, credits: 20, validityDays: 365, priceUsd: 1.99 },
      }
    );
    expect(screen.getByTestId('identify-top-up-card')).toBeInTheDocument();
    expect(screen.getByText('4 identification credits left')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Buy/ })).not.toBeInTheDocument();
  });

  it('reports an unreadable balance as unavailable, never as 0', async () => {
    await renderBilling(
      { planId: 'garden', identifyCredits: null },
      { paid: true, identifyTopUp: OFFER }
    );
    const balance = screen.getByTestId('identify-credit-balance');
    expect(balance).toHaveTextContent(/couldn't read your identification credit balance/i);
    expect(balance).not.toHaveTextContent(/No identification credits left/);
  });

  it('withholds the purchase while payments are paused even if a stale catalog says available', async () => {
    await renderBilling({ planId: 'garden' }, { paid: false, identifyTopUp: OFFER });
    expect(screen.queryByRole('button', { name: /Buy 20/ })).not.toBeInTheDocument();
  });

  it('shows members the admin-only reason instead of a button', async () => {
    isAdmin.mockReturnValue(false);
    await renderBilling({ planId: 'garden' }, { paid: true, identifyTopUp: OFFER });
    expect(screen.queryByRole('button', { name: /Buy 20/ })).not.toBeInTheDocument();
    expect(
      screen.getByText('Only a household admin can buy identification packs.')
    ).toBeInTheDocument();
  });

  it('acknowledges a return from a top-up checkout while the webhook catches up', async () => {
    await renderBilling(
      { planId: 'garden', identifyCredits: { remaining: 0, expiresAt: null } },
      {
        paid: true,
        identifyTopUp: OFFER,
        route: '/settings/billing?status=success&purchase=identify-top-up',
      }
    );
    expect(
      screen.getByText(/credits will show here as soon as the payment is confirmed/i)
    ).toBeInTheDocument();
  });
});

describe('usage meters against an unlimited cap (ADR 0014)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('states the count with no ceiling and draws no bar', async () => {
    await renderBilling({
      planId: 'garden',
      usageDetail: { plantCount: 12, maxPlants: 200, memberCount: 40, maxMembers: null },
    });

    expect(await screen.findByText('40 members · no limit')).toBeInTheDocument();
    expect(screen.getByText('12 of 200 plants')).toBeInTheDocument();
    // A bar needs a ceiling to fill; unlimited has none, so there is nothing
    // to draw — and 40/null must never render as a full or empty bar.
    expect(screen.queryByTestId('usage-meter-members-bar')).not.toBeInTheDocument();
    expect(screen.getByTestId('usage-meter-plants-bar')).toBeInTheDocument();
    expect(screen.getByTestId('usage-meter-members')).toHaveAttribute('data-state', 'within');
    expect(screen.queryByText('Over your plan limit')).not.toBeInTheDocument();
  });

  it('still says "usage unavailable" when the COUNT is unknown under an unlimited cap', async () => {
    await renderBilling({
      planId: 'garden',
      usageDetail: { plantCount: 4, maxPlants: 200, memberCount: null, maxMembers: null },
    });

    expect(await screen.findByText('Members — usage unavailable')).toBeInTheDocument();
    // The ROW says it could not read the count — never "0 members", the
    // repo's named defect. The BANNER does not appear, and that is not the
    // same failure: it asks "are you within your limits?", and against a cap
    // of null that is answerable without the counter. The plant count, which
    // does have a ceiling, was read fine.
    expect(screen.queryByText(/0 members/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('usage-meter-members-bar')).not.toBeInTheDocument();
    expect(screen.queryByText("We couldn't check your plan usage")).not.toBeInTheDocument();
  });

  it('does raise the can\u2019t-check banner when a CAPPED dimension is unreadable', async () => {
    await renderBilling({
      planId: 'garden',
      usageDetail: { plantCount: null, maxPlants: 200, memberCount: 5, maxMembers: null },
    });

    expect(await screen.findByText("We couldn't check your plan usage")).toBeInTheDocument();
    expect(screen.getByText('— of 200 plants — usage unavailable')).toBeInTheDocument();
    expect(screen.getByTestId('usage-meter-plants')).toHaveAttribute('data-state', 'unknown');
  });

  it('keeps the over-limit banner for a grandfathered household above a capped dimension', async () => {
    await renderBilling({
      planId: 'garden',
      usageDetail: { plantCount: 300, maxPlants: 200, memberCount: 5, maxMembers: null },
    });

    expect(await screen.findByText('Over your plan limit')).toBeInTheDocument();
    expect(screen.getByText('300 of 200 plants')).toBeInTheDocument();
    expect(screen.getByTestId('usage-meter-plants')).toHaveAttribute('data-state', 'over');
    expect(screen.getByTestId('usage-meter-members')).toHaveAttribute('data-state', 'within');
  });
});

describe('resolveCurrentPlan / readOutcome (never a plan we did not read)', () => {
  it('calls a disabled query settled-unavailable, not loading', () => {
    // `enabled: false` (no active household yet) leaves react-query pending
    // FOREVER with fetchStatus 'idle'. Nothing more is coming, so it has
    // settled without data. Reading that as "still loading" is how a
    // never-attempted read fell through to the free tier.
    expect(readOutcome({ status: 'pending', fetchStatus: 'idle' })).toBe('unavailable');
    expect(readOutcome({ status: 'pending', fetchStatus: 'fetching' })).toBe('loading');
    expect(readOutcome({ status: 'error', fetchStatus: 'idle' })).toBe('unavailable');
    expect(readOutcome({ status: 'success', fetchStatus: 'idle' })).toBe('ready');
  });

  it('never answers with a plan when the subscription read failed', () => {
    const read = resolveCurrentPlan({
      subscription: 'unavailable',
      subscriptionData: undefined,
      catalog: 'ready',
      plans: PLANS,
    });
    expect(read.status).toBe('unavailable');
    expect(read.unavailable).toBe(true);
    expect(read.planId).toBeNull();
    // The defect this replaces: `subQuery.data?.planId ?? 'seedling'`.
    expect(read.planId).not.toBe('seedling');
    expect(read.planName).toBeNull();
    expect(read.planName).not.toBe('Seedling');
  });

  it('never answers with a plan when the catalog read failed', () => {
    const read = resolveCurrentPlan({
      subscription: 'ready',
      subscriptionData: { planId: 'greenhouse' },
      catalog: 'unavailable',
      plans: undefined,
    });
    expect(read.status).toBe('unavailable');
    // The tier itself WAS read, so it is kept — but it is not enough on its
    // own to claim which plan the household is on.
    expect(read.planId).toBe('greenhouse');
    expect(read.planName).toBeNull();
  });

  it('does not fall back to the free tier when the catalog cannot name the tier', () => {
    // A catalog that settled fine but does not carry the household's tier —
    // a partial projection, or a tier newer than this client. The old code
    // answered `?.name ?? 'Seedling'` here.
    const read = resolveCurrentPlan({
      subscription: 'ready',
      subscriptionData: { planId: 'greenhouse' },
      catalog: 'ready',
      plans: PLANS.filter((p) => p.id !== 'greenhouse'),
    });
    expect(read.status).toBe('unavailable');
    expect(read.planName).not.toBe('Seedling');
    expect(read.planName).toBeNull();
  });

  it('is loading — not unavailable — while either read is still in flight', () => {
    for (const input of [
      { subscription: 'loading', catalog: 'ready' },
      { subscription: 'ready', catalog: 'loading' },
    ] as const) {
      const read = resolveCurrentPlan({
        ...input,
        subscriptionData: { planId: 'garden' },
        plans: PLANS,
      });
      expect(read.status).toBe('loading');
      // "We have not looked yet" and "we could not look" are different
      // answers, and only one of them is worth telling somebody about.
      expect(read.unavailable).toBe(false);
    }
  });

  it('answers with the real plan when both reads settled', () => {
    const read = resolveCurrentPlan({
      subscription: 'ready',
      subscriptionData: { planId: 'greenhouse' },
      catalog: 'ready',
      plans: PLANS,
    });
    expect(read).toEqual({
      status: 'ready',
      planId: 'greenhouse',
      planName: 'Greenhouse',
      unavailable: false,
    });
  });
});

/**
 * The highest-stakes instance of the repo's dominant defect class: a household
 * paying $9.99/mo, on the one screen it would open to check exactly that,
 * being told as a flat statement of fact that it is on the free plan.
 */
describe('BillingSettings — a failed read is never rendered as the free plan', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function renderWithReads({
    plans,
    subscription,
    paid = true,
  }: {
    plans: () => Promise<PlanCatalog>;
    subscription: () => Promise<SubscriptionState>;
    paid?: boolean;
  }) {
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.listPlans).mockImplementation(plans);
    vi.mocked(billingService.getCurrentSubscription).mockImplementation(subscription);
    useAuthStore.setState({
      user: {
        id: 'u-1',
        email: 'a@b.com',
        name: 'A',
        householdId: 'hh-1',
        householdRole: 'admin',
      },
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/settings/billing']}>
          <BillingSettings />
        </MemoryRouter>
      </QueryClientProvider>
    );
    // Present in every settled state, so waiting on it does not presuppose
    // which one we are asserting.
    await screen.findByText('Plan status');
    void paid;
  }

  const catalog = (over: Partial<PlanCatalog> = {}): PlanCatalog => ({
    paymentsAvailable: true,
    commercialHold: { active: false, effectiveDate: '2026-07-14' },
    plans: PRICED_PLANS,
    ...over,
  });

  it('says it could not check, instead of "Seedling", when the subscription read fails', async () => {
    await renderWithReads({
      plans: () => Promise.resolve(catalog()),
      subscription: () => Promise.reject(new Error('502 Bad Gateway')),
    });

    // The claim that must never be made from a failed read. Asserted against
    // full textContent on purpose: the old markup put the plan name in its own
    // <span>, so a node-local text matcher would sail straight past the very
    // sentence under test.
    expect(document.body.textContent).not.toMatch(/on the Seedling plan/i);
    expect(document.body.textContent).not.toMatch(/Seedling/);
    expect(screen.queryByTestId('current-plan')).not.toBeInTheDocument();
    expect(screen.getByText(/We couldn't check which plan you're on/)).toBeInTheDocument();
    expect(screen.getByTestId('plan-unavailable')).toBeInTheDocument();
  });

  it('does not offer a purchase while the household’s current plan is unknown', async () => {
    // Fail closed, exactly as the live-subscription guard does: we do not
    // know what this household already has, so every CTA would be a guess —
    // including inviting it to buy a plan it is already paying for.
    await renderWithReads({
      plans: () => Promise.resolve(catalog()),
      subscription: () => Promise.reject(new Error('502 Bad Gateway')),
    });

    expect(screen.queryByRole('button', { name: 'Switch to Garden' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Switch to Greenhouse' })).not.toBeInTheDocument();
    // And it says WHY, rather than leaving a blank card that reads as "no
    // plans are for sale".
    expect(screen.getByTestId('change-plan-unavailable')).toBeInTheDocument();
  });

  it('does not name the free tier when the catalog cannot name the household’s tier', async () => {
    await renderWithReads({
      plans: () =>
        Promise.resolve(catalog({ plans: PRICED_PLANS.filter((p) => p.id !== 'greenhouse') })),
      subscription: () =>
        Promise.resolve({
          planId: 'greenhouse',
          stripeCustomerId: 'cus_1',
          stripeSubscriptionId: 'sub_1',
          status: 'active',
        } as SubscriptionState),
    });

    expect(document.body.textContent).not.toMatch(/on the Seedling plan/i);
    expect(screen.getByTestId('plan-unavailable')).toBeInTheDocument();
  });

  it('still states the real plan for a household whose reads both settled', async () => {
    // The negative control on the fix itself: "we could not check" must not
    // become the new blanket answer.
    await renderWithReads({
      plans: () => Promise.resolve(catalog()),
      subscription: () =>
        Promise.resolve({
          planId: 'greenhouse',
          stripeCustomerId: 'cus_1',
          stripeSubscriptionId: 'sub_1',
          status: 'active',
        } as SubscriptionState),
    });

    expect(screen.getByTestId('current-plan')).toHaveTextContent(
      'Your household is on the Greenhouse plan.'
    );
    expect(screen.queryByTestId('plan-unavailable')).not.toBeInTheDocument();
    expect(screen.queryByTestId('change-plan-unavailable')).not.toBeInTheDocument();
  });

  it('names a cancelled household’s tier from what it read, never from a default', async () => {
    // The catalog settled without this tier, so there is no display name. The
    // notice still names the tier the SUBSCRIPTION returned — read, not
    // invented — rather than rendering an empty gap or "Seedling".
    await renderWithReads({
      plans: () =>
        Promise.resolve(catalog({ plans: PRICED_PLANS.filter((p) => p.id !== 'greenhouse') })),
      subscription: () =>
        Promise.resolve({
          planId: 'greenhouse',
          stripeCustomerId: 'cus_1',
          stripeSubscriptionId: 'sub_1',
          status: 'active',
          cancelAtPeriodEnd: true,
          currentPeriodEnd: '2026-09-16T05:19:51.000Z',
        } as SubscriptionState),
    });

    expect(screen.getByText(/your greenhouse plan ends on/i)).toBeInTheDocument();
    expect(screen.queryByText(/your Seedling plan ends/i)).not.toBeInTheDocument();
  });
});

describe('returning from a subscription checkout before the webhook lands', () => {
  const TOP_UP_OFFER: IdentifyTopUpOffer = {
    available: true,
    credits: 20,
    validityDays: 365,
    priceUsd: 1.99,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    isAdmin.mockReturnValue(true);
  });

  /**
   * The window this covers: `createCheckoutSession` writes NOTHING to the
   * household row, so between Stripe redirecting to `?status=success` and the
   * webhook landing, `GET /billing/me` still answers with the pre-purchase
   * tier. The page used to render that as a flat statement of fact with no
   * acknowledgement of the payment anywhere, above a live purchase button —
   * and the server guard that refuses a second concurrent subscription keys
   * off `stripeSubscriptionId`, the one field the webhook has not written, so
   * that second checkout is accepted and bills the household twice.
   */
  it('acknowledges the payment instead of restating the pre-purchase plan as fact', async () => {
    await renderBilling(
      { planId: 'seedling', trialAvailable: true },
      { paid: true, route: '/settings/billing?status=success' }
    );

    expect(screen.getByText('Payment received — finishing up')).toBeInTheDocument();
    expect(screen.getByTestId('checkout-pending-body').textContent).toMatch(
      /Your payment went through/
    );
  });

  it('withholds every purchase button while a paid checkout is unconfirmed', async () => {
    await renderBilling(
      { planId: 'seedling', trialAvailable: true },
      { paid: true, route: '/settings/billing?status=success' }
    );

    // Not "the tier they bought" — the page cannot know which tier that was,
    // and buying ANY of them here starts a second subscription.
    expect(screen.queryByRole('button', { name: 'Switch to Garden' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Switch to Greenhouse' })).not.toBeInTheDocument();
    expect(screen.getAllByText(/Buying again would charge you twice/).length).toBeGreaterThan(0);
  });

  it('says so plainly once the wait has lapsed, and names somewhere to write to', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await renderBilling(
        { planId: 'seedling', trialAvailable: true },
        { paid: true, route: '/settings/billing?status=success' }
      );
      expect(screen.getByText('Payment received — finishing up')).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(21_000);
      });

      expect(
        screen.getByText('Your payment went through, but your plan has not updated')
      ).toBeInTheDocument();
      expect(screen.getByTestId('checkout-pending-body').textContent).toMatch(
        /the payment is recorded with them/
      );
      expect(
        screen.getByRole('link', { name: 'support@familygreenhouse.net' })
      ).toBeInTheDocument();
      // Still no way to buy twice.
      expect(screen.queryByRole('button', { name: 'Switch to Garden' })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says nothing once the webhook has actually granted the plan', async () => {
    await renderBilling(
      {
        planId: 'garden',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'active',
      },
      { paid: true, route: '/settings/billing?status=success' }
    );

    expect(screen.queryByText('Payment received — finishing up')).not.toBeInTheDocument();
    expect(screen.getByTestId('current-plan').textContent).toMatch(/Garden/);
  });

  it('does not tell a lifetime owner their purchase is still pending', async () => {
    // A lifetime purchase CLEARS the subscription id by design, so the
    // live-subscription test can never settle it; `lifetimePlanId` is what
    // proves the money landed.
    await renderBilling(
      { planId: 'garden', stripeCustomerId: 'cus_1', lifetimePlanId: 'garden' },
      { paid: true, route: '/settings/billing?status=success' }
    );

    expect(screen.queryByText('Payment received — finishing up')).not.toBeInTheDocument();
    expect(screen.queryByText(/Buying again would charge you twice/)).not.toBeInTheDocument();
  });

  it('leaves a normal visit to the billing page alone', async () => {
    await renderBilling({ planId: 'seedling', trialAvailable: true }, { paid: true });

    expect(screen.queryByText('Payment received — finishing up')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to Garden' })).toBeInTheDocument();
  });

  it('leaves the top-up return to its own notice', async () => {
    // A top-up grants credits, not entitlement: the household's plan is not
    // supposed to change, so the plan-checkout notice must not claim it is.
    await renderBilling(
      { planId: 'seedling', identifyCredits: { remaining: 0, expiresAt: null } },
      {
        paid: true,
        identifyTopUp: TOP_UP_OFFER,
        route: '/settings/billing?status=success&purchase=identify-top-up',
      }
    );

    expect(screen.queryByText('Payment received — finishing up')).not.toBeInTheDocument();
    expect(
      screen.getByText(/credits will show here as soon as the payment is confirmed/i)
    ).toBeInTheDocument();
  });

  it('leaves the gift return to its own notice, not the plan-checkout one', async () => {
    // A gift checkout buys a code for someone ELSE's household. The purchaser's
    // own plan never changes, so `returnedFromPlanCheckout` — and the "Payment
    // received — finishing up" / "Buying again would charge you twice" copy
    // that goes with it — must not fire here just because `status=success` and
    // it is not a top-up.
    await renderBilling(
      { planId: 'seedling', trialAvailable: true },
      { paid: true, route: '/settings/billing?status=success&purchase=gift' }
    );

    expect(screen.queryByText('Payment received — finishing up')).not.toBeInTheDocument();
    expect(screen.queryByText(/Buying again would charge you twice/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to Garden' })).toBeInTheDocument();
  });
});

describe('an abandoned plan checkout (staleCheckout)', () => {
  // The survey this feature came out of: a household starts checkout,
  // abandons it (closed tab, silent card failure, whatever), and gets zero
  // acknowledgement on a LATER visit to this page — as opposed to
  // `awaitingEntitlement` above, which only ever fires on the redirect back
  // from Stripe. `staleCheckout` is what `GET /billing/me` reports once the
  // backend's PENDING_CHECKOUT_WINDOW_MS has actually elapsed.
  const STARTED_AT = '2026-09-01T12:00:00.000Z';

  beforeEach(() => {
    vi.clearAllMocks();
    isAdmin.mockReturnValue(true);
  });

  it('shows the notice on an ordinary visit — not just right after a Stripe redirect', async () => {
    await renderBilling(
      { planId: 'seedling', trialAvailable: true, staleCheckout: { startedAt: STARTED_AT } },
      { paid: true } // no ?status=success — this is a ROUTINE visit
    );

    expect(screen.getByText('Checkout left unfinished')).toBeInTheDocument();
    const body = screen.getByTestId('abandoned-checkout-body').textContent ?? '';
    expect(body).toMatch(/started checking out for a plan/i);
    // The one claim this feature must never overstate — and the one honest
    // caveat that keeps it from doing so (a payment method that settles
    // later can still turn into a real charge after this notice appears).
    expect(body).toMatch(/were not charged/i);
    expect(body).toMatch(/bank transfer/i);
    // The row never records which tier the abandoned checkout was for —
    // the copy must not invent one.
    expect(body).not.toMatch(/Garden plan|Greenhouse plan/i);
  });

  it('says nothing when there is no stale marker to report', async () => {
    await renderBilling({ planId: 'seedling', trialAvailable: true }, { paid: true });

    expect(screen.queryByText('Checkout left unfinished')).not.toBeInTheDocument();
  });

  it('says nothing for a member — only an admin could have started the checkout it describes', async () => {
    isAdmin.mockReturnValue(false);
    await renderBilling(
      { planId: 'seedling', trialAvailable: true, staleCheckout: { startedAt: STARTED_AT } },
      { paid: true }
    );

    expect(screen.queryByText('Checkout left unfinished')).not.toBeInTheDocument();
  });

  it('never shows beside "your payment went through" — the two notices describe opposite outcomes', async () => {
    // Constructed to make BOTH conditions structurally true at once
    // (returned from Stripe with status=success, unsettled entitlement, AND
    // a staleCheckout on the row) to prove the belt-and-braces guard in
    // BillingSettings actually suppresses the abandoned-checkout notice
    // rather than relying on the data never overlapping in practice.
    await renderBilling(
      { planId: 'seedling', trialAvailable: true, staleCheckout: { startedAt: STARTED_AT } },
      { paid: true, route: '/settings/billing?status=success' }
    );

    expect(screen.getByText('Payment received — finishing up')).toBeInTheDocument();
    expect(screen.queryByText('Checkout left unfinished')).not.toBeInTheDocument();
  });
});

/**
 * Website sales paused (`webSalesPaused` in commercial-status.json). The catalog
 * below is what `billingService.listPlans` hands the website then: nothing for
 * sale and no price, with the manage-or-cancel portal still open because the
 * API's own payments gate is on (billingService.test.ts covers that mapping).
 */
describe('BillingSettings while website sales are paused', () => {
  // From the catalog: reopening sales rewrites this one sentence.
  const PAUSE_MESSAGE = en.commercialHold.message;
  const PAUSED_CATALOG: Partial<PlanCatalog> = {
    webSalesPaused: true,
    portalAvailable: true,
    identifyTopUp: { available: false, credits: 20, validityDays: 365 },
  };
  const SUBSCRIBER: SubscriptionState = {
    planId: 'garden',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: 'sub_1',
    status: 'active',
    usage: legacyUsage(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    isAdmin.mockReturnValue(true);
    build.webSalesPaused = true;
  });
  afterEach(() => {
    build.webSalesPaused = false;
    cleanup();
  });

  it('says so in one notice, with no plan to choose, no price and no date', async () => {
    await renderBilling({ planId: 'seedling' }, { catalog: PAUSED_CATALOG });

    expect(screen.getByText('New paid plans are paused')).toBeInTheDocument();
    expect(screen.getByText(PAUSE_MESSAGE)).toBeInTheDocument();
    // The pause carries no date; only the repository hold cites one
    // ("Hold effective …").
    expect(screen.queryByText(/effective/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Greenhouse')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Yearly|Monthly|Lifetime/ })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /switch to|upgrade|subscribe|buy/i })
    ).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$\s*\d/);
    // The household's own plan and usage are still there to read.
    expect(screen.getByText(/current plan limits/i)).toBeInTheDocument();
    // It is not told that no upgrade is possible: a gift code can still be
    // redeemed on this page. The payments-off test below is the control.
    expect(
      screen.queryByText(
        'No purchase, upgrade, or billing-management action is currently available.'
      )
    ).not.toBeInTheDocument();
  });

  it('keeps Manage subscription working for a household already paying on the website', async () => {
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.createPortalSession).mockReturnValue(new Promise(() => {}));
    await renderBilling(SUBSCRIBER, { catalog: PAUSED_CATALOG });

    const manage = screen.getByRole('button', { name: 'Manage subscription' });
    expect(manage).toBeEnabled();
    await userEvent.click(manage);
    expect(billingService.createPortalSession).toHaveBeenCalledTimes(1);
    // The notice is still shown, and it is the one that says managing works.
    expect(screen.getByText(PAUSE_MESSAGE)).toBeInTheDocument();
    expect(
      screen.queryByText(
        'No purchase, upgrade, or billing-management action is currently available.'
      )
    ).not.toBeInTheDocument();
    // No second plan is on sale beside the one being paid for.
    expect(screen.queryByRole('button', { name: /switch to/i })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$\s*\d/);
  });

  it('negative control: with payments off at the API there is no portal to open', async () => {
    // The same household, with the API's own gate shut instead of the pause.
    await renderBilling(SUBSCRIBER, { catalog: { portalAvailable: false } });

    expect(screen.queryByRole('button', { name: 'Manage subscription' })).not.toBeInTheDocument();
    // So the notice may not say that a plan can still be managed here.
    expect(screen.queryByText(PAUSE_MESSAGE)).not.toBeInTheDocument();
    expect(
      screen.getByText(/^Paid plans cannot be purchased or changed right now\./)
    ).toBeInTheDocument();
    expect(
      screen.getByText('No purchase, upgrade, or billing-management action is currently available.')
    ).toBeInTheDocument();
  });

  it('a member sees the portal button disabled, as with sales open', async () => {
    isAdmin.mockReturnValue(false);
    await renderBilling(SUBSCRIBER, { catalog: PAUSED_CATALOG });

    expect(screen.getByRole('button', { name: 'Manage subscription' })).toBeDisabled();
  });

  it('sells no identification pack, and still shows the credits already bought', async () => {
    await renderBilling(
      { planId: 'garden', identifyCredits: { remaining: 12, expiresAt: null } },
      { catalog: PAUSED_CATALOG }
    );

    const card = screen.getByTestId('identify-top-up-card');
    expect(card).toHaveTextContent('12 identification credits left');
    expect(within(card).queryByRole('button', { name: /buy/i })).not.toBeInTheDocument();
    expect(card).not.toHaveTextContent(/\$\s*\d/);
  });

  it('acknowledges a pack paid for just before the pause, whose credits have not arrived', async () => {
    const justPaid: SubscriptionState = {
      planId: 'garden',
      identifyCredits: { remaining: 0, expiresAt: null },
    };
    await renderBilling(justPaid, {
      catalog: PAUSED_CATALOG,
      route: '/settings/billing?status=success&purchase=identify-top-up',
    });
    expect(
      screen.getByText(/credits will show here as soon as the payment is confirmed/i)
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /buy/i })).not.toBeInTheDocument();

    // Negative control: without the return from Stripe there is no pack to show.
    cleanup();
    await renderBilling(justPaid, { catalog: PAUSED_CATALOG });
    expect(screen.queryByTestId('identify-top-up-card')).not.toBeInTheDocument();
  });

  it('does not invite another try at a checkout that was left unfinished', async () => {
    const stale = {
      planId: 'seedling' as const,
      staleCheckout: { startedAt: '2026-12-20T12:00:00.000Z' },
    };
    await renderBilling(stale, { catalog: PAUSED_CATALOG });
    expect(screen.queryByText('Checkout left unfinished')).not.toBeInTheDocument();

    // Negative control: with sales open the same household is told about it.
    cleanup();
    build.webSalesPaused = false;
    await renderBilling(stale, { paid: true });
    expect(screen.getByText('Checkout left unfinished')).toBeInTheDocument();
  });

  it('says nothing about choosing a paid plan to a household on the free trial', async () => {
    const endsAt = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    const trial: SubscriptionState = {
      planId: 'seedling',
      noCardTrial: { state: 'active', endsAt },
    };
    await renderBilling(trial, { catalog: PAUSED_CATALOG });
    const notice = screen.getByTestId('no-card-trial-notice');
    expect(notice).not.toHaveTextContent(/checkout|needs a card/);
    expect(screen.getByTestId('current-plan').textContent).toBe(
      `Your household is trying Garden free until ${formatDate(endsAt, { month: 'long' })}`
    );

    // Negative control: with sales open the same notice says it.
    cleanup();
    build.webSalesPaused = false;
    await renderBilling(trial, { paid: true });
    expect(screen.getByTestId('no-card-trial-notice')).toHaveTextContent(
      'goes through checkout and needs a card'
    );
    expect(screen.getByTestId('current-plan')).toHaveTextContent(
      'unless an admin chooses a paid plan'
    );
  });

  describe('in the iPhone app', () => {
    beforeEach(() => {
      (window as unknown as { Capacitor?: unknown }).Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
      };
    });
    afterEach(() => {
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    });

    it('the website\u2019s pause is never cited: the catalog there still has payments on', async () => {
      // The apps keep the API's answer (payments on), whatever the build says.
      await renderBilling(
        { planId: 'seedling', usage: legacyUsage() },
        { paid: true, catalog: { webSalesPaused: true, portalAvailable: true } }
      );

      expect(screen.queryByText('New paid plans are paused')).not.toBeInTheDocument();
      expect(screen.queryByText(PAUSE_MESSAGE)).not.toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/website/i);
      expect(screen.getByTestId('usage-meters')).toBeInTheDocument();
    });
  });
});

/**
 * The GA4 `purchase` (reportPlanPurchase.ts): once, on the return from a plan
 * checkout, and only after the purchase has settled. Every negative case
 * renders the same page the positive one does, so an absence here is the
 * page choosing not to report, not the page failing to render.
 */
describe('BillingSettings — the GA4 purchase on the return from Stripe', () => {
  const SETTLED: SubscriptionState = {
    planId: 'garden',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: 'sub_1',
    status: 'trialing',
  };
  // SHA-256('sub_1'), first 32 hex characters, from Python's hashlib.
  const order = (source: string) => (source === 'sub_1' ? '13a076fce7d175418cc5f004c44c1061' : '');

  beforeEach(() => {
    vi.clearAllMocks();
    isAdmin.mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
  });

  it('reports the settled plan once, priced from the catalog, named by a hash', async () => {
    await renderBilling(SETTLED, {
      paid: true,
      route: '/settings/billing?status=success&plan=garden&interval=month',
    });

    await waitFor(() => expect(trackGoogleConversion).toHaveBeenCalledTimes(1));
    expect(trackGoogleConversion).toHaveBeenCalledWith({
      name: 'purchase',
      transactionId: order('sub_1'),
      plan: 'garden',
      interval: 'month',
      value: 4.99,
    });
    expect(JSON.stringify(vi.mocked(trackGoogleConversion).mock.calls)).not.toMatch(
      /sub_1|cus_1|hh-1|a@b\.com/
    );
  });

  it('prices nothing when the address names a plan the settled state does not show', async () => {
    await renderBilling(SETTLED, {
      paid: true,
      route: '/settings/billing?status=success&plan=greenhouse&interval=month',
    });

    await waitFor(() => expect(trackGoogleConversion).toHaveBeenCalledTimes(1));
    expect(trackGoogleConversion).toHaveBeenCalledWith({
      name: 'purchase',
      transactionId: order('sub_1'),
    });
  });

  it('waits while the webhook has not settled the purchase', async () => {
    await renderBilling(
      { planId: 'seedling', trialAvailable: true },
      { paid: true, route: '/settings/billing?status=success&plan=garden&interval=month' }
    );

    expect(screen.getByText('Payment received — finishing up')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(trackGoogleConversion).not.toHaveBeenCalled();
  });

  it.each([
    ['a routine visit', '/settings/billing'],
    ['a top-up return', '/settings/billing?status=success&purchase=identify-top-up'],
    ['a gift return', '/settings/billing?status=success&purchase=gift'],
    ['a cancelled checkout', '/settings/billing?status=cancel&plan=garden&interval=month'],
  ])('reports nothing on %s', async (_label, route) => {
    await renderBilling(SETTLED, { paid: true, route });

    expect(screen.getByTestId('current-plan').textContent).toMatch(/Garden/);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(trackGoogleConversion).not.toHaveBeenCalled();
  });
});
