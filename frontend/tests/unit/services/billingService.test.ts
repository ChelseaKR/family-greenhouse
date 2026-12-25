import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/api', () => ({
  api: { get: vi.fn(), post: vi.fn() },
}));

vi.mock('@/services/analytics', () => ({ track: vi.fn(), setTelemetryAuthToken: vi.fn() }));

// Which client is asking, and what the build was told about website sales.
// Both default to the website with sales open; a test flips them.
const client = vi.hoisted(() => ({ native: false, buildSaysPaused: false }));
vi.mock('@/lib/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform')>()),
  isNativeApp: () => client.native,
}));
vi.mock('@/config/commercialStatus', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/commercialStatus')>()),
  get WEB_SALES_PAUSED() {
    return client.buildSaysPaused;
  },
}));

import { api } from '@/services/api';
import { track } from '@/services/analytics';
import { billingService, evaluatePlanLimits } from '@/services/billingService';

describe('billingService.listPlans', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('preserves the status-bearing, price-free API contract', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      data: {
        paymentsAvailable: false,
        commercialHold: { active: false, effectiveDate: '2026-09-01' },
        plans: [
          {
            id: 'garden',
            name: 'Garden',
            description: 'For growing families',
            maxPlants: 500,
            maxMembers: 6,
          },
        ],
      },
    });

    await expect(billingService.listPlans()).resolves.toMatchObject({
      paymentsAvailable: false,
      plans: [{ id: 'garden' }],
    });
  });

  it('fails closed and strips prices from the legacy array during a rolling deploy', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      data: [
        {
          id: 'garden',
          name: 'Garden',
          description: 'For growing families',
          monthlyPrice: 4.99,
          annualPrice: 39.99,
          lifetimePrice: 149,
          maxPlants: 500,
          maxMembers: 6,
        },
      ],
    });

    const catalog = await billingService.listPlans();
    expect(catalog).toMatchObject({
      paymentsAvailable: false,
      commercialHold: { active: false, effectiveDate: '2026-09-01' },
    });
    expect(catalog.plans).toEqual([
      {
        id: 'garden',
        name: 'Garden',
        description: 'For growing families',
        maxPlants: 500,
        maxMembers: 6,
      },
    ]);
    expect(catalog.plans[0]).not.toHaveProperty('monthlyPrice');
    expect(catalog.plans[0]).not.toHaveProperty('annualPrice');
    expect(catalog.plans[0]).not.toHaveProperty('lifetimePrice');
  });

  it('with sales open, passes the catalog through and opens the portal on the same answer', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: SELLING });

    const catalog = await billingService.listPlans();

    expect(catalog.paymentsAvailable).toBe(true);
    expect(catalog.portalAvailable).toBe(true);
    expect(catalog.plans[0]).toMatchObject({ monthlyPrice: 2.99, annualPrice: 24.99 });
    expect(catalog.giftSubscriptions).toEqual(SELLING.giftSubscriptions);
  });

  it('reports no portal when the API itself has payments off', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      data: { ...SELLING, paymentsAvailable: false, webSalesPaused: true },
    });

    const catalog = await billingService.listPlans();

    expect(catalog.paymentsAvailable).toBe(false);
    expect(catalog.portalAvailable).toBe(false);
  });
});

/** What the API publishes while it is selling: payments on, prices present. */
const SELLING = {
  paymentsAvailable: true,
  commercialHold: { active: false, effectiveDate: '2026-09-01' },
  plans: [
    {
      id: 'garden' as const,
      name: 'Garden',
      description: 'A household that has to coordinate',
      maxPlants: 200,
      maxMembers: null,
      limits: { members: null },
      features: { chat: true },
      monthlyPrice: 2.99,
      annualPrice: 24.99,
      lifetimePrice: null,
    },
  ],
  giftSubscriptions: {
    minMonths: 1,
    maxMonths: 12,
    redeemWindowDays: 365,
    plans: [{ planId: 'garden' as const, available: true }],
  },
};

/**
 * Website sales paused. The API keeps `paymentsAvailable: true`, because the
 * iPhone app sells through Apple and the billing portal stays open, and adds
 * `webSalesPaused: true`. The website turns that into "nothing to buy here":
 * every surface that reads `paymentsAvailable` then hides its prices and
 * buttons without knowing about the pause.
 */
describe('billingService.listPlans while website sales are paused', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client.native = false;
    client.buildSaysPaused = false;
  });

  const paused = { ...SELLING, webSalesPaused: true };

  it('on the website: nothing for sale, no price, and the portal still open', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: paused });

    const catalog = await billingService.listPlans();

    expect(catalog.paymentsAvailable).toBe(false);
    // Manage or cancel follows the API's own payments answer, not the pause.
    expect(catalog.portalAvailable).toBe(true);
    for (const price of ['monthlyPrice', 'annualPrice', 'lifetimePrice'] as const) {
      expect(catalog.plans[0][price], price).toBeUndefined();
    }
    // Limits and features are not prices: they still describe the plan.
    expect(catalog.plans[0]).toMatchObject({
      id: 'garden',
      name: 'Garden',
      limits: { members: null },
      features: { chat: true },
    });
  });

  it('in the apps: the API\u2019s answer stands, so Apple In-App Purchase keeps its plans', async () => {
    client.native = true;
    vi.mocked(api.get).mockResolvedValueOnce({ data: paused });

    const catalog = await billingService.listPlans();

    expect(catalog.paymentsAvailable).toBe(true);
    expect(catalog.portalAvailable).toBe(true);
    expect(catalog.plans[0]).toMatchObject({ monthlyPrice: 2.99, annualPrice: 24.99 });
  });

  it('trusts the build too: a paused website offers nothing even if the API has not said so', async () => {
    client.buildSaysPaused = true;
    // An API deployed before the pause, or a catalog cached from before it.
    vi.mocked(api.get).mockResolvedValueOnce({ data: SELLING });

    const catalog = await billingService.listPlans();

    expect(catalog.paymentsAvailable).toBe(false);
    expect(catalog.portalAvailable).toBe(true);
    expect(catalog.plans[0].monthlyPrice).toBeUndefined();
  });

  it('a paused build changes nothing in the apps', async () => {
    client.buildSaysPaused = true;
    client.native = true;
    vi.mocked(api.get).mockResolvedValueOnce({ data: SELLING });

    const catalog = await billingService.listPlans();

    expect(catalog.paymentsAvailable).toBe(true);
    expect(catalog.plans[0].monthlyPrice).toBe(2.99);
  });

  it('negative control: with the pause off the same catalog sells', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: { ...SELLING, webSalesPaused: false } });

    const catalog = await billingService.listPlans();

    expect(catalog.paymentsAvailable).toBe(true);
    expect(catalog.plans[0].monthlyPrice).toBe(2.99);
  });
});

describe('billingService.createCheckout upgrade-intent event', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('records upgrade intent with closed-enum properties once the session exists', async () => {
    vi.mocked(api.post).mockResolvedValueOnce({ data: { url: 'https://checkout.stripe.test/s' } });

    await billingService.createCheckout({
      planId: 'greenhouse',
      interval: 'year',
      checkoutAttemptId: 'attempt-1',
    });

    expect(track).toHaveBeenCalledWith('subscription_upgraded', {
      upgradeTo: 'greenhouse',
      interval: 'year',
    });
  });

  it('does not record intent when checkout never opened', async () => {
    // The server re-checks the commercial gate and answers 503 when payment
    // activity is off. A blocked attempt is not a checkout the user reached,
    // so counting it would inflate the intent step of the funnel.
    vi.mocked(api.post).mockRejectedValueOnce(new Error('Request failed with status code 503'));

    await expect(
      billingService.createCheckout({
        planId: 'garden',
        interval: 'month',
        checkoutAttemptId: 'attempt-2',
      })
    ).rejects.toThrow();

    expect(track).not.toHaveBeenCalled();
  });
});

describe('evaluatePlanLimits with an unlimited cap (ADR 0014)', () => {
  it('never reports "over" against a cap of null, however large the count', () => {
    // `null` is unlimited on the wire. A numeric comparison against it
    // coerces to 0 and would report every Garden household with a single
    // member as over its limit.
    expect(
      evaluatePlanLimits({
        plantCount: 12,
        maxPlants: 200,
        memberCount: 40,
        maxMembers: null,
      })
    ).toEqual({ plants: 'within', members: 'within', overall: 'within' });
  });

  it('keeps an unknown COUNTER unknown while an unlimited CAP stays within', () => {
    // Two different nulls: a null count is "we could not read it", a null cap
    // is "there is no ceiling". Conflating them would either invent a limit
    // breach or claim a reading we do not have.
    expect(
      evaluatePlanLimits({
        plantCount: null,
        maxPlants: 200,
        memberCount: 9,
        maxMembers: null,
      })
    ).toEqual({ plants: 'unknown', members: 'within', overall: 'unknown' });
  });

  it('still reports a genuine overage on a capped dimension (grandfathered household)', () => {
    // A household carried over the new plant cap keeps every plant; the UI
    // says so, and the server blocks only the next add.
    expect(
      evaluatePlanLimits({
        plantCount: 300,
        maxPlants: 200,
        memberCount: 4,
        maxMembers: null,
      })
    ).toEqual({ plants: 'over', members: 'within', overall: 'over' });
  });
});

describe('billingService.listPlans legacy-array fallback', () => {
  it('carries limits and features through when the old array shape still has them', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: [
        {
          id: 'garden',
          name: 'Garden',
          description: 'A household that has to coordinate',
          maxPlants: 200,
          maxMembers: null,
          limits: { members: null },
          features: { chat: true },
          monthlyPrice: 4.99,
        },
      ],
    });
    const catalog = await billingService.listPlans();
    expect(catalog.paymentsAvailable).toBe(false);
    expect(catalog.plans[0]).toMatchObject({
      maxMembers: null,
      limits: { members: null },
      features: { chat: true },
    });
    // The fallback still refuses to publish an amount.
    expect(catalog.plans[0]).not.toHaveProperty('monthlyPrice');
  });
});
