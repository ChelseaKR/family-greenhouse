import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { Footer } from '@/components/Footer';
import { LandingPage } from '@/features/landing/LandingPage';
import { PricingPage } from '@/features/pricing/PricingPage';
import type { Plan, PlanCatalog } from '@/services/billingService';

vi.mock('@/services/billingService', async () => {
  const actual = await vi.importActual<typeof import('@/services/billingService')>(
    '@/services/billingService'
  );
  return {
    ...actual,
    billingService: { ...actual.billingService, listPlans: vi.fn() },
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
  { id: 'seedling', name: 'Seedling', description: '', maxPlants: 20, maxMembers: 3 },
  { id: 'garden', name: 'Garden', description: '', maxPlants: 200, maxMembers: null },
];

/** The catalog the API publishes when `STRIPE_PRICE_ID_GIFT_*` are set (or not). */
function catalog(giftAvailable: boolean): PlanCatalog {
  return {
    paymentsAvailable: true,
    commercialHold: { active: false, effectiveDate: '2026-09-01' },
    plans: PLANS,
    giftSubscriptions: {
      minMonths: 1,
      maxMonths: 12,
      redeemWindowDays: 365,
      plans: [
        { planId: 'garden', available: giftAvailable },
        { planId: 'greenhouse', available: giftAvailable },
      ],
    },
  };
}

function renderIn(node: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>
  );
}

/** The links that offer to sell a gift. */
const giftLinks = () => screen.queryAllByRole('link', { name: 'Gift a subscription' });

const SURFACES: Array<[string, () => React.ReactNode]> = [
  ['the footer', () => <Footer />],
  ['the landing page header and footer', () => <LandingPage />],
  ['the pricing page note', () => <PricingPage />],
];

describe.each(SURFACES)('the Gift link on %s', (_name, surface) => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    build.webSalesPaused = false;
  });

  it('is shown while the API says a gift can be bought', async () => {
    vi.mocked(billingService.listPlans).mockResolvedValue(catalog(true));
    renderIn(surface());
    await waitFor(() => expect(giftLinks().length).toBeGreaterThan(0));
    for (const link of giftLinks()) expect(link).toHaveAttribute('href', '/gift');
  });

  it('is hidden when no gift price id is configured (negative control: same page, link present when configured)', async () => {
    const configured = catalog(true);
    const unset = catalog(false);
    // The sabotage must have changed what the page is given.
    expect(unset.giftSubscriptions?.plans.some((p) => p.available)).toBe(false);
    expect(configured.giftSubscriptions?.plans.some((p) => p.available)).toBe(true);

    vi.mocked(billingService.listPlans).mockResolvedValue(unset);
    renderIn(surface());
    await waitFor(() => expect(billingService.listPlans).toHaveBeenCalled());
    // Give the query time to settle, then assert absence.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(giftLinks()).toHaveLength(0);
  });

  it('is hidden while website sales are paused, whatever the catalog says', async () => {
    // A paused build reading a catalog from before the pause (an API not yet
    // deployed, or a cached answer) still has no gift to sell.
    build.webSalesPaused = true;
    vi.mocked(billingService.listPlans).mockResolvedValue(catalog(true));
    renderIn(surface());
    await waitFor(() => expect(billingService.listPlans).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(giftLinks()).toHaveLength(0);
  });

  it('is hidden when the API says website sales are paused (the catalog then has payments off)', async () => {
    // What `billingService.listPlans` returns on the website during a pause.
    vi.mocked(billingService.listPlans).mockResolvedValue({
      ...catalog(false),
      paymentsAvailable: false,
      webSalesPaused: true,
      portalAvailable: true,
    });
    renderIn(surface());
    await waitFor(() => expect(billingService.listPlans).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(giftLinks()).toHaveLength(0);
  });

  it('is hidden when the catalog cannot be read', async () => {
    vi.mocked(billingService.listPlans).mockRejectedValue(new Error('network'));
    renderIn(surface());
    await waitFor(() => expect(billingService.listPlans).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(giftLinks()).toHaveLength(0);
  });

  it('is hidden when the API predates gifts and publishes no offer', async () => {
    const { giftSubscriptions: _gone, ...noOffer } = catalog(true);
    vi.mocked(billingService.listPlans).mockResolvedValue(noOffer);
    renderIn(surface());
    await waitFor(() => expect(billingService.listPlans).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(giftLinks()).toHaveLength(0);
  });
});

// A gift code already paid for stays readable on /gift, and for a buyer with no
// household it is readable nowhere else. So while sales are off the footer
// keeps one way there, named for the page rather than for the sale.
describe('the footer link to codes already bought', () => {
  const codesLinks = () => screen.queryAllByRole('link', { name: 'Gifts' });
  const settle = async () => {
    await waitFor(() => expect(billingService.listPlans).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    build.webSalesPaused = false;
  });

  it('is there from the first render of a paused build, before any catalog answers', () => {
    build.webSalesPaused = true;
    vi.mocked(billingService.listPlans).mockReturnValue(new Promise(() => {}));
    renderIn(<Footer />);
    expect(codesLinks()).toHaveLength(1);
    expect(codesLinks()[0]).toHaveAttribute('href', '/gift');
    // It says where the codes are; it does not offer to sell one.
    expect(giftLinks()).toHaveLength(0);
  });

  it('is there when it is the API that says nothing is for sale', async () => {
    vi.mocked(billingService.listPlans).mockResolvedValue({
      ...catalog(false),
      paymentsAvailable: false,
      webSalesPaused: true,
      portalAvailable: true,
    });
    renderIn(<Footer />);
    await waitFor(() => expect(codesLinks()).toHaveLength(1));
    expect(codesLinks()[0]).toHaveAttribute('href', '/gift');
    expect(giftLinks()).toHaveLength(0);
  });

  it('negative control: with gifts on sale the one link is the offer', async () => {
    vi.mocked(billingService.listPlans).mockResolvedValue(catalog(true));
    renderIn(<Footer />);
    await waitFor(() => expect(giftLinks()).toHaveLength(1));
    expect(codesLinks()).toHaveLength(0);
  });

  it('is absent where /gift has nothing to show: no gift price set, or no catalog', async () => {
    vi.mocked(billingService.listPlans).mockResolvedValue(catalog(false));
    const { unmount } = renderIn(<Footer />);
    await settle();
    expect(codesLinks()).toHaveLength(0);
    unmount();

    vi.mocked(billingService.listPlans).mockRejectedValue(new Error('network'));
    renderIn(<Footer />);
    await settle();
    expect(codesLinks()).toHaveLength(0);
  });

  it('is absent in the apps, paused or not', () => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
    };
    build.webSalesPaused = true;
    renderIn(<Footer />);
    // The footer did render; only the gift link is missing from it.
    expect(screen.getByRole('link', { name: 'Privacy' })).toBeInTheDocument();
    expect(document.querySelector('a[href="/gift"]')).toBeNull();
  });
});

// The same switch decides what the landing page says above its plan grid.
describe('the landing page plans band', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    build.webSalesPaused = false;
    vi.mocked(billingService.listPlans).mockResolvedValue(catalog(true));
  });

  it('while website sales are paused: start free, the notice, and no price', async () => {
    build.webSalesPaused = true;
    renderIn(<LandingPage />);

    expect(
      screen.getByRole('heading', { name: 'Start free; new paid plans are paused' })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Free accounts include one home, everyone in it and up to 8 plants, with no credit card. New paid plans are not sold on the website right now.'
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'New paid plans are paused' })).toBeInTheDocument();
    expect(screen.queryByTestId('plan-price-line')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'One plan covers the whole household' })
    ).not.toBeInTheDocument();
  });

  it('with sales open: the plans, and no pause notice', async () => {
    renderIn(<LandingPage />);

    expect(
      screen.getByRole('heading', { name: 'One plan covers the whole household' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Start free; new paid plans are paused' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'New paid plans are paused' })
    ).not.toBeInTheDocument();
    await waitFor(() => expect(billingService.listPlans).toHaveBeenCalled());
  });
});
