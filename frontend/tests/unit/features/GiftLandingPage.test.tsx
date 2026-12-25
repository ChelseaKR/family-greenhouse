import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { GiftLandingPage } from '@/features/gift/GiftLandingPage';
import en from '@/i18n/locales/en/translation.json';
import { useAuthStore } from '@/store/authStore';
import type { GiftPurchase, Plan, PlanCatalog } from '@/services/billingService';

vi.mock('@/services/billingService', async () => {
  const actual = await vi.importActual<typeof import('@/services/billingService')>(
    '@/services/billingService'
  );
  return {
    ...actual,
    billingService: {
      ...actual.billingService,
      listPlans: vi.fn(),
      createGiftCheckout: vi.fn(),
      listGiftPurchases: vi.fn(),
    },
  };
});

import { billingService } from '@/services/billingService';

// What the build was told about website sales (commercial-status.json): open,
// until a test of the pause says otherwise.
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

const PLANS: Plan[] = [
  {
    id: 'seedling',
    name: 'Seedling',
    description: '',
    maxPlants: 20,
    maxMembers: 3,
    monthlyPrice: 0,
  },
  {
    id: 'garden',
    name: 'Garden',
    description: '',
    maxPlants: 200,
    maxMembers: null,
    monthlyPrice: 4.99,
  },
  {
    id: 'greenhouse',
    name: 'Greenhouse',
    description: '',
    maxPlants: 5000,
    maxMembers: null,
    monthlyPrice: 9.99,
  },
];

const CATALOG: PlanCatalog = {
  paymentsAvailable: true,
  commercialHold: { active: false, effectiveDate: '2026-09-01' },
  plans: PLANS,
  giftSubscriptions: {
    minMonths: 1,
    maxMonths: 12,
    redeemWindowDays: 365,
    plans: [
      { planId: 'garden', available: true },
      { planId: 'greenhouse', available: true },
    ],
  },
};

const PURCHASE: GiftPurchase = {
  stripeSessionId: 'cs_1',
  code: 'FG-0123-4567-89AB-CDEF',
  planId: 'garden',
  months: 3,
  purchasedAt: '2026-09-13T12:00:00.000Z',
  redeemBy: '2027-09-13T12:00:00.000Z',
  status: 'unredeemed',
  redeemedAt: null,
  giftEndsAt: null,
};

function signIn(householdId: string | null = null) {
  useAuthStore.setState({
    user: {
      id: 'user-2',
      email: 'giver@example.com',
      name: 'Giver',
      householdId,
      householdRole: householdId ? 'admin' : null,
    },
    isAuthenticated: true,
  });
}

function renderPage(initialEntries: string[] = ['/gift']) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <GiftLandingPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('GiftLandingPage', () => {
  const originalLocation = window.location;
  const assign = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(billingService.listPlans).mockResolvedValue(CATALOG);
    vi.mocked(billingService.listGiftPurchases).mockResolvedValue([]);
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, assign },
    });
    assign.mockClear();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    build.webSalesPaused = false;
  });

  it('is browsable with no account: a logged-out visitor gets a sign-in prompt, not a form that would only 401', async () => {
    renderPage();

    expect(await screen.findByText('Give a Family Greenhouse gift')).toBeInTheDocument();
    // The sign-in prompt waits for the plan catalog (it says whether gifts are for sale).
    const signIn = await screen.findByRole('link', { name: 'Sign in' });
    const register = screen.getByRole('link', { name: 'Create a free account' });
    expect(signIn).toHaveAttribute('href', '/login?redirect=%2Fgift');
    expect(register).toHaveAttribute('href', '/register?redirect=%2Fgift');
    // No purchase form, and no request for the auth-only purchase list.
    expect(screen.queryByTestId('gift-landing-purchase-form')).not.toBeInTheDocument();
    expect(billingService.listGiftPurchases).not.toHaveBeenCalled();
  });

  it('does not require a household: a signed-in buyer with none still gets the full buy form', async () => {
    signIn(null);
    renderPage();

    expect(await screen.findByTestId('gift-landing-purchase-form')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Buy gift/ })).toBeInTheDocument();
  });

  it('starts checkout for the signed-in buyer and hands off to the returned Stripe URL', async () => {
    signIn(null);
    vi.mocked(billingService.createGiftCheckout).mockResolvedValue({
      url: 'https://checkout.stripe.test/gift',
    });
    renderPage();

    const buyButton = await screen.findByRole('button', { name: /Buy gift for/ });
    await userEvent.click(buyButton);

    await waitFor(() => expect(billingService.createGiftCheckout).toHaveBeenCalled());
    const call = vi.mocked(billingService.createGiftCheckout).mock.calls[0][0];
    expect(call.planId).toBe('garden');
    expect(call.months).toBe(3);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.test/gift'));
  });

  it('shows the returned-from-purchase notice and the buyer’s own gift codes', async () => {
    signIn(null);
    vi.mocked(billingService.listGiftPurchases).mockResolvedValue([PURCHASE]);
    renderPage(['/gift?status=success&purchase=gift']);

    expect(
      await screen.findByText(
        'Thanks — your gift code will appear here as soon as the payment is confirmed. This can take a moment.'
      )
    ).toBeInTheDocument();
    expect(await screen.findByText('FG-0123-4567-89AB-CDEF')).toBeInTheDocument();
  });

  describe('while no gift price id is configured', () => {
    const unset: PlanCatalog = {
      ...CATALOG,
      giftSubscriptions: {
        ...CATALOG.giftSubscriptions!,
        plans: CATALOG.giftSubscriptions!.plans.map((p) => ({ ...p, available: false })),
      },
    };

    it('says gifts are not available yet and offers no sign-in or buy path', async () => {
      // The sabotage applied: the catalog differs from the configured one.
      expect(unset.giftSubscriptions!.plans.every((p) => !p.available)).toBe(true);
      expect(CATALOG.giftSubscriptions!.plans.every((p) => p.available)).toBe(true);
      vi.mocked(billingService.listPlans).mockResolvedValue(unset);
      renderPage();

      expect(await screen.findByText('Gifts are not available yet')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Create a free account' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Buy gift/ })).not.toBeInTheDocument();
      expect(screen.queryByText('How it works')).not.toBeInTheDocument();
    });

    it('also hides the buy form from a signed-in buyer', async () => {
      signIn(null);
      vi.mocked(billingService.listPlans).mockResolvedValue(unset);
      renderPage();

      expect(await screen.findByText('Gifts are not available yet')).toBeInTheDocument();
      expect(screen.queryByTestId('gift-landing-purchase-form')).not.toBeInTheDocument();
      expect(billingService.listGiftPurchases).not.toHaveBeenCalled();
    });

    it('does not say so when the gifts are configured (the control for the two above)', async () => {
      renderPage();
      expect(await screen.findByRole('link', { name: 'Sign in' })).toBeInTheDocument();
      expect(screen.queryByText('Gifts are not available yet')).not.toBeInTheDocument();
    });

    it('fails closed when the catalog cannot be read', async () => {
      vi.mocked(billingService.listPlans).mockRejectedValue(new Error('network'));
      renderPage();
      expect(await screen.findByText('Gifts are not available yet')).toBeInTheDocument();
    });
  });

  /**
   * Nothing can be bought here: website sales are paused in this build
   * (`webSalesPaused`), or the API has payments off. The page stops selling and
   * stops asking for sign-ups, says why, and keeps a buyer's codes readable.
   */
  describe('while website sales are paused', () => {
    // From the catalog: reopening sales rewrites this one sentence.
    const NOTICE = en.commercialHold.message;
    const CODES =
      'Gift codes that were already bought still work. A household admin enters the code in Settings → Plan status.';
    /** The catalog as the website reads it then: nothing for sale, no price. */
    const paused: PlanCatalog = {
      ...CATALOG,
      paymentsAvailable: false,
      webSalesPaused: true,
      portalAvailable: true,
      plans: PLANS.map(({ monthlyPrice: _withheld, ...plan }) => plan),
      giftSubscriptions: {
        ...CATALOG.giftSubscriptions!,
        plans: CATALOG.giftSubscriptions!.plans.map((p) => ({ ...p, available: false })),
      },
    };

    /** Everything on the page that would sell a gift or ask for an account to buy one. */
    function expectNothingSold() {
      expect(screen.queryByText('Give a Family Greenhouse gift')).not.toBeInTheDocument();
      expect(screen.queryByText('How it works')).not.toBeInTheDocument();
      expect(screen.queryByText('Sign in to send a gift')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Create a free account' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('gift-landing-purchase-form')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Buy gift/ })).not.toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/\$\s*\d/);
    }

    beforeEach(() => {
      build.webSalesPaused = true;
      vi.mocked(billingService.listPlans).mockResolvedValue(paused);
    });

    it('says so to a visitor without waiting for the catalog, and offers only a sign-in', async () => {
      // Never answers: the notice must not depend on the API.
      vi.mocked(billingService.listPlans).mockReturnValue(new Promise(() => {}));
      renderPage();

      expect(screen.getByRole('heading', { level: 1, name: 'Gifts' })).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'New paid plans are paused' })
      ).toBeInTheDocument();
      expect(screen.getByText(NOTICE)).toBeInTheDocument();
      expect(screen.getByText(CODES)).toBeInTheDocument();
      expectNothingSold();
      // A buyer's codes are one sign-in away, and the sign-in comes back here.
      expect(screen.getByRole('heading', { name: "Gifts you've bought" })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
        'href',
        '/login?redirect=%2Fgift'
      );
      expect(billingService.listGiftPurchases).not.toHaveBeenCalled();
      // What a search result or a shared link says about the page.
      await waitFor(() => expect(document.title).toBe('Gifts — Family Greenhouse'));
      expect(document.querySelector('meta[name="description"]')).toHaveAttribute(
        'content',
        "Gifts aren't available right now."
      );
    });

    it('keeps a signed-in buyer\u2019s codes readable, with nothing to buy beside them', async () => {
      signIn(null);
      vi.mocked(billingService.listGiftPurchases).mockResolvedValue([PURCHASE]);
      renderPage();

      expect(await screen.findByText('FG-0123-4567-89AB-CDEF')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument();
      expect(screen.getByTestId('gift-landing-purchases')).toHaveTextContent(
        /3 months of Garden, bought/
      );
      expect(screen.getByText(NOTICE)).toBeInTheDocument();
      expect(screen.getByText(CODES)).toBeInTheDocument();
      expectNothingSold();
      // Signed in already, so there is no sign-in to offer.
      expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
    });

    it('still shows the codes when the catalog cannot be read, and asks for it once', async () => {
      signIn(null);
      vi.mocked(billingService.listPlans).mockRejectedValue(new Error('network'));
      vi.mocked(billingService.listGiftPurchases).mockResolvedValue([PURCHASE]);
      renderPage();

      expect(await screen.findByText('FG-0123-4567-89AB-CDEF')).toBeInTheDocument();
      // The plan's name is the catalog's; without one the tier id is what was read.
      expect(screen.getByTestId('gift-landing-purchases')).toHaveTextContent(
        /3 months of garden, bought/
      );
      expect(screen.getByText(NOTICE)).toBeInTheDocument();
      expect(screen.queryByText('Gifts are not available yet')).not.toBeInTheDocument();
      // A failed read must not be retried by the page remounting its form.
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(vi.mocked(billingService.listPlans).mock.calls.length).toBeLessThanOrEqual(2);
    });

    it('tells a buyer sent back from Stripe that the code is on its way', async () => {
      signIn(null);
      renderPage(['/gift?status=success&purchase=gift']);

      expect(
        await screen.findByText(
          'Thanks — your gift code will appear here as soon as the payment is confirmed. This can take a moment.'
        )
      ).toBeInTheDocument();
      expectNothingSold();
    });

    it('says the buyer has no gifts rather than showing an empty list', async () => {
      signIn(null);
      renderPage();

      expect(await screen.findByText("You haven't bought any gifts yet.")).toBeInTheDocument();
      expectNothingSold();
    });

    it('negative control: the same visit with sales open sells the gift', async () => {
      build.webSalesPaused = false;
      vi.mocked(billingService.listPlans).mockResolvedValue(CATALOG);
      signIn(null);
      renderPage();

      expect(await screen.findByRole('button', { name: /Buy gift for/ })).toBeInTheDocument();
      expect(screen.getByText('Give a Family Greenhouse gift')).toBeInTheDocument();
      expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
      expect(screen.queryByText(CODES)).not.toBeInTheDocument();
      await waitFor(() =>
        expect(document.title).toBe('Send a Family Greenhouse gift subscription')
      );
    });
  });

  it('with payments off at the API (sales not paused in the build): the fallback notice, and the codes', async () => {
    signIn(null);
    vi.mocked(billingService.listPlans).mockResolvedValue({ ...CATALOG, paymentsAvailable: false });
    vi.mocked(billingService.listGiftPurchases).mockResolvedValue([PURCHASE]);
    renderPage();

    expect(
      await screen.findByRole('heading', { name: 'Payments are temporarily unavailable' })
    ).toBeInTheDocument();
    expect(await screen.findByText('FG-0123-4567-89AB-CDEF')).toBeInTheDocument();
    expect(screen.queryByText('How it works')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Buy gift/ })).not.toBeInTheDocument();
    // This notice is not about the website's pause, so it does not cite it.
    expect(document.body.textContent).not.toMatch(/not sold on the website/);
  });

  it('is not offered in the native app', async () => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
    };
    // Owner decision 2026-10-02: no gift page and no "on the web" pointer in
    // the apps; /gift opens Settings → Plan status.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/gift']}>
          <Routes>
            <Route path="/gift" element={<GiftLandingPage />} />
            <Route path="/settings/billing" element={<p>Plan status</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Plan status')).toBeInTheDocument();
    expect(screen.queryByText(/on the web|familygreenhouse\.net/)).not.toBeInTheDocument();
    expect(billingService.listPlans).not.toHaveBeenCalled();
  });
});
