import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n, { ensureLanguageCatalog } from '@/i18n';
import en from '@/i18n/locales/en/translation.json';
import { PricingGrid } from '@/features/pricing/PricingGrid';
import { PricingPage } from '@/features/pricing/PricingPage';
import { PLAN_PRICES } from '@/features/pricing/planPrices';
import type { PlanCatalog } from '@/services/billingService';

/**
 * The dollar price is in the text a crawler (and the first paint) reads, not
 * only in the structured data and the post-fetch grid. Measured on the live
 * /pricing page on 2026-10-23: no `$` anywhere in the body text, while the
 * JSON-LD carried 4.99. The line comes from PLAN_PRICES (held equal to
 * backend/src/models/plans.ts by planPrices.test.ts) and must never outlive an
 * answer from the API that says payments are unavailable.
 */
const flags = vi.hoisted(() => ({ hold: false, paused: false }));
vi.mock('@/config/commercialStatus', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/commercialStatus')>()),
  get COMMERCIAL_HOLD_ACTIVE() {
    return flags.hold;
  },
  get WEB_SALES_PAUSED() {
    return flags.paused;
  },
  get PAID_PLANS_PAUSED_ON_WEB() {
    return flags.hold || flags.paused;
  },
}));
vi.mock('@/services/billingService', async () => {
  const actual = await vi.importActual<typeof import('@/services/billingService')>(
    '@/services/billingService'
  );
  return { ...actual, billingService: { listPlans: vi.fn(), getCurrentSubscription: vi.fn() } };
});

const garden = PLAN_PRICES.find((plan) => plan.id === 'garden')!;
const greenhouse = PLAN_PRICES.find((plan) => plan.id === 'greenhouse')!;
const GARDEN_LINE = `$${garden.monthly.toFixed(2)} a month`;

const catalog = (overrides: Partial<PlanCatalog> = {}): PlanCatalog => ({
  paymentsAvailable: true,
  commercialHold: { active: false, effectiveDate: '2026-09-01' },
  plans: [
    {
      id: 'seedling',
      name: 'Seedling',
      description: 'Free',
      maxPlants: 20,
      maxMembers: 3,
      monthlyPrice: 0,
      annualPrice: null,
      lifetimePrice: null,
    },
    {
      id: 'garden',
      name: 'Garden',
      description: 'A household that has to coordinate',
      maxPlants: 200,
      maxMembers: null,
      monthlyPrice: 5.49,
      annualPrice: null,
      lifetimePrice: null,
    },
  ],
  ...overrides,
});

function tree(client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PricingGrid />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe('the /pricing price is in the static text', () => {
  beforeAll(async () => {
    await ensureLanguageCatalog('en');
    await i18n.changeLanguage('en');
  });
  beforeEach(async () => {
    flags.hold = false;
    flags.paused = false;
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.listPlans).mockReset();
  });
  afterEach(cleanup);

  it('the server-rendered markup (what the prerender writes) states both monthly prices', () => {
    const html = renderToString(tree(newClient()));
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain(GARDEN_LINE);
    expect(text).toContain(`$${greenhouse.monthly.toFixed(2)} a month`);
    expect(garden.monthly).toBe(2.99); // ADR 0042
  });

  it("names Garden's yearly price, and no price for a withdrawn cadence", () => {
    const html = renderToString(tree(newClient()));
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(garden.withdrawn).toEqual(['lifetime']);
    expect(greenhouse.withdrawn).toEqual(['year']);
    // Garden sells yearly again (ADR 0042), so a no-JavaScript reader is told.
    expect(text).toContain(
      `Garden is $${garden.monthly.toFixed(2)} a month or $${garden.annual!.toFixed(2)} a year`
    );
    // Garden lifetime and Greenhouse yearly are withdrawn, so never named.
    expect(html).not.toContain(String(garden.lifetime));
    expect(html).not.toContain(String(greenhouse.annual));
    expect(html).not.toMatch(/lifetime/i);
  });

  it('negative control: with Garden yearly withdrawn the line falls back to monthly prices only', () => {
    const withdrawn = garden.withdrawn;
    (garden as { withdrawn: readonly string[] }).withdrawn = ['lifetime', 'year'];
    try {
      const html = renderToString(tree(newClient()));
      const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      expect(text).toContain(GARDEN_LINE);
      expect(html).not.toContain(String(garden.annual));
      expect(html).not.toMatch(/a year/i);
    } finally {
      (garden as { withdrawn: readonly string[] }).withdrawn = withdrawn;
    }
  });

  it('states the yearly price in the Spanish catalog too', async () => {
    await ensureLanguageCatalog('es');
    await i18n.changeLanguage('es');
    try {
      const text = renderToString(tree(newClient()))
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ');
      expect(text).toContain(`o $${garden.annual!.toFixed(2)} al año`);
    } finally {
      await i18n.changeLanguage('en');
    }
  });

  it('states no price under the commercial hold (the static build is held the same way)', () => {
    flags.hold = true;
    const html = renderToString(tree(newClient()));
    expect(html).not.toMatch(/\$\s*\d/);
    expect(html).toMatch(/payments are temporarily unavailable|paused|hold/i);
  });

  it('negative control: with the hold off the same render does contain a price', () => {
    flags.hold = false;
    expect(renderToString(tree(newClient()))).toMatch(/\$\s*\d/);
  });

  it('states no price while website sales are paused, and says so without a date', () => {
    flags.paused = true;
    const html = renderToString(tree(newClient()));
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(html).not.toMatch(/\$\s*\d/);
    expect(text).toContain('New paid plans are paused');
    // From the catalog: reopening sales rewrites this one sentence.
    expect(text).toContain(en.commercialHold.message);
    // The pause has no date: only the repository hold cites one.
    expect(text).not.toMatch(/Effective/i);
    expect(html).not.toContain('<time');
  });

  it('the paused page asks the API nothing: the notice is static', async () => {
    flags.paused = true;
    const { billingService } = await import('@/services/billingService');
    render(tree(newClient()));
    expect(screen.getByRole('heading', { name: 'New paid plans are paused' })).toBeInTheDocument();
    expect(screen.queryByTestId('plan-price-line')).not.toBeInTheDocument();
    expect(billingService.listPlans).not.toHaveBeenCalled();
  });

  it('the whole /pricing page while website sales are paused: free sign-up and the notice, no buying copy', async () => {
    flags.paused = true;
    const { billingService } = await import('@/services/billingService');
    // An API that has not heard of the pause: the page must not sell from it.
    vi.mocked(billingService.listPlans).mockResolvedValue(catalog());
    render(
      <QueryClientProvider client={newClient()}>
        <MemoryRouter>
          <PricingPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'Start with a free account' })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Free accounts include one home, everyone in it and up to 8 plants. New paid plans are not sold on the website right now.'
      )
    ).toBeInTheDocument();
    // Free accounts are still offered.
    expect(screen.getAllByRole('link', { name: 'Sign up free' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'New paid plans are paused' })).toBeInTheDocument();
    // Nothing that explains or leads to a purchase.
    expect(screen.queryByText('Why a paid plan')).not.toBeInTheDocument();
    expect(screen.queryByText('Where do I buy?')).not.toBeInTheDocument();
    expect(screen.queryByText('How does the trial work?')).not.toBeInTheDocument();
    expect(screen.getByText('Is this a paid offer?')).toBeInTheDocument();
    // That question is about lifting the repository hold, which is not on.
    expect(screen.queryByText('Can billing be reactivated automatically?')).not.toBeInTheDocument();
    // The footer's catalog read settles; it must not bring a gift link or a price.
    await waitFor(() => expect(billingService.listPlans).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('link', { name: 'Gift a subscription' })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$\s*\d/);
    await waitFor(() =>
      expect(document.title).toBe('Free accounts and plan status — Family Greenhouse')
    );
  });

  it('negative control: with sales open the same page explains paid plans and how to buy', async () => {
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.listPlans).mockResolvedValue(catalog());
    render(
      <QueryClientProvider client={newClient()}>
        <MemoryRouter>
          <PricingPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'Priced per household, not per person' })
    ).toBeInTheDocument();
    expect(screen.getByText('Why a paid plan')).toBeInTheDocument();
    expect(screen.getByText('Where do I buy?')).toBeInTheDocument();
    expect(await screen.findByText('$5.49')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'New paid plans are paused' })
    ).not.toBeInTheDocument();
  });

  it('shows the line while the catalog is in flight and removes it when the API says unavailable', async () => {
    const { billingService } = await import('@/services/billingService');
    let settle!: (value: PlanCatalog) => void;
    vi.mocked(billingService.listPlans).mockReturnValue(
      new Promise<PlanCatalog>((resolve) => {
        settle = resolve;
      })
    );
    render(tree(newClient()));
    expect(screen.getByTestId('plan-price-line')).toHaveTextContent(GARDEN_LINE);
    settle(catalog({ paymentsAvailable: false }));
    await waitFor(() => expect(screen.queryByTestId('plan-price-line')).not.toBeInTheDocument());
    // Fail closed: the notice, and no amount anywhere, even though the response carried prices.
    expect(
      screen.getByRole('heading', { name: /payments are temporarily unavailable/i })
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$\s*\d/);
  });

  it('negative control: before the API answers the line is present, so the removal above is real', async () => {
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.listPlans).mockReturnValue(new Promise<PlanCatalog>(() => {}));
    render(tree(newClient()));
    expect(screen.getByTestId('plan-price-line')).toBeInTheDocument();
    expect(document.body.textContent).toMatch(/\$\s*\d/);
  });

  it('removes the line and shows the notice when the catalog request fails', async () => {
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.listPlans).mockRejectedValue(new Error('network'));
    render(tree(newClient()));
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: /payments are temporarily unavailable/i })
      ).toBeInTheDocument()
    );
    expect(screen.queryByTestId('plan-price-line')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$\s*\d/);
  });

  it('when the API answers with prices, the grid shows the API amount, not the mirror', async () => {
    const { billingService } = await import('@/services/billingService');
    vi.mocked(billingService.listPlans).mockResolvedValue(catalog());
    render(tree(newClient()));
    expect(await screen.findByText('$5.49')).toBeInTheDocument(); // the response's price
    expect(screen.queryByTestId('plan-price-line')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(GARDEN_LINE);
  });
});
