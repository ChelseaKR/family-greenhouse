import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';

// The billing handler is a thin wrapper over services/billing.ts; mock the
// whole module so we can stub the Stripe side-effects without setting up a
// real Stripe client. Note we keep the real `ALL_PLANS`/`planSummary` exports
// from a partial import — listPlans iterates over them. Mocking everything to
// `vi.fn()` would leave ALL_PLANS undefined and crash that handler.
// The household audit log (#675) is covered by its own suites; mocked here so
// these tests never reach a real DynamoDB client.
vi.mock('../../../src/services/householdAudit.js');
vi.mock('../../../src/services/billing.js', async () => {
  const actual = await vi.importActual<typeof import('../../../src/services/billing.js')>(
    '../../../src/services/billing.js'
  );
  return {
    ...actual,
    getHouseholdSubscription: vi.fn(),
    createCheckoutSession: vi.fn(),
    createPortalSession: vi.fn(),
    applyStripeEvent: vi.fn(),
    getStripe: vi.fn(),
  };
});

// The METADATA counter read behind GET /billing/me's usage block — mocked so
// tests never touch DynamoDB. Defaults are re-seeded in beforeEach (the
// global resetAllMocks wipes implementations).
vi.mock('../../../src/services/householdUsage.js', () => ({
  getHouseholdCounters: vi.fn(),
}));
import { getHouseholdCounters } from '../../../src/services/householdUsage.js';

// The identification top-up pack (ADR 0019): its credit balance read and its
// checkout are separate services, mocked the same way as the counters.
vi.mock('../../../src/services/identifyCredits.js', () => ({
  getCreditBalance: vi.fn(),
}));
import { getCreditBalance } from '../../../src/services/identifyCredits.js';
vi.mock('../../../src/services/identifyTopUp.js', () => ({
  createIdentifyTopUpCheckoutSession: vi.fn(),
  TOP_UP_NOT_CONFIGURED: 'TOP_UP_NOT_CONFIGURED',
  IDENTIFICATION_NOT_CONFIGURED: 'IDENTIFICATION_NOT_CONFIGURED',
}));
import { createIdentifyTopUpCheckoutSession } from '../../../src/services/identifyTopUp.js';

// Gift subscriptions (ADR 0028): the two service functions the routes call
// are mocked; the error class and its guard stay real so the status mapping
// is exercised against the real type.
vi.mock('../../../src/services/giftSubscriptions.js', async () => {
  const actual = await vi.importActual<typeof import('../../../src/services/giftSubscriptions.js')>(
    '../../../src/services/giftSubscriptions.js'
  );
  return { ...actual, createGiftCheckoutSession: vi.fn(), redeemGiftCode: vi.fn() };
});
import {
  GiftRedeemError,
  createGiftCheckoutSession,
  redeemGiftCode,
} from '../../../src/services/giftSubscriptions.js';
vi.mock('../../../src/services/giftCodes.js', () => ({
  listGiftPurchases: vi.fn(),
  findGiftByCode: vi.fn(),
  redeemGift: vi.fn(),
}));
import { listGiftPurchases } from '../../../src/services/giftCodes.js';

function buildEvent(overrides: Partial<APIGatewayProxyEvent> = {}): APIGatewayProxyEvent {
  return {
    body: null,
    headers: {},
    httpMethod: 'POST',
    isBase64Encoded: false,
    multiValueHeaders: {},
    multiValueQueryStringParameters: null,
    path: '/',
    pathParameters: null,
    queryStringParameters: null,
    requestContext: {
      authorizer: {
        claims: {
          sub: 'user-1',
          email: 'test@example.com',
          'custom:household_id': 'hh-1',
          'custom:household_role': 'admin',
        },
      },
      identity: { sourceIp: '127.0.0.1' },
    } as APIGatewayProxyEvent['requestContext'],
    resource: '/',
    stageVariables: null,
    ...overrides,
  };
}

const ctx = {} as Context;

describe('billing handler', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    process.env.PAYMENTS_ENABLED = '1';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    process.env.FRONTEND_URL = 'https://test.familygreenhouse.net';
    // authMiddleware validates the claim household against the membership
    // table; pre-warm the cache so the un-mocked householdService is never
    // consulted. Tests for non-admin callers re-warm with role 'member'.
    const { __resetMembershipCacheForTests } = await import('../../../src/middleware/auth.js');
    __resetMembershipCacheForTests();
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', 'admin');
    // Counters default to "nothing recorded" — individual tests override.
    vi.mocked(getHouseholdCounters).mockResolvedValue({ plantCount: 0, memberCount: 0 });
    // No packs bought is a real zero; individual tests override.
    vi.mocked(getCreditBalance).mockResolvedValue({ remaining: 0, expiresAt: null });
    delete process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP;
    // The identification vendor key: the top-up pack is for sale only where
    // the identifications it buys can be made. Individual tests remove it.
    process.env.PLANT_ID_API_KEY = 'plant-key';
    // The current Stripe price ids (ADR 0042): a cadence with a blank id is
    // published as unavailable, so the priced-catalog tests need them set.
    process.env.STRIPE_PRICE_ID_GARDEN_299 = 'price_g_m';
    process.env.STRIPE_PRICE_ID_GARDEN_ANNUAL_2499 = 'price_g_y';
    process.env.STRIPE_PRICE_ID_GREENHOUSE = 'price_gh_m';
  });

  afterEach(() => {
    delete process.env.STRIPE_PRICE_ID_GARDEN_299;
    delete process.env.STRIPE_PRICE_ID_GARDEN_ANNUAL_2499;
    delete process.env.STRIPE_PRICE_ID_GREENHOUSE;
    delete process.env.PAYMENTS_ENABLED;
    delete process.env.WEB_SALES_PAUSED;
    delete process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP;
    delete process.env.STRIPE_PRICE_ID_GIFT_GARDEN_MONTH;
    delete process.env.STRIPE_PRICE_ID_GIFT_GREENHOUSE_MONTH;
    delete process.env.PLANT_ID_API_KEY;
  });

  describe('listPlans', () => {
    it('publishes a cacheable priced catalog once both commercial gates are open', async () => {
      // This suite sets PAYMENTS_ENABLED=1 and the repository hold is lifted,
      // so both gates are open and the catalog may carry amounts.
      const { listPlans } = await import('../../../src/handlers/billing/handler.js');
      const res = (await listPlans(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(200);
      expect(res.headers?.['Cache-Control']).toMatch(/public.*max-age=300/);
      const body = JSON.parse(res.body);
      expect(body).toMatchObject({
        paymentsAvailable: true,
        commercialHold: { active: false, effectiveDate: '2026-09-01' },
      });
      expect(body.plans).toHaveLength(3);
      expect(body.plans.map((p: { id: string }) => p.id).sort()).toEqual([
        'garden',
        'greenhouse',
        'seedling',
      ]);

      const byId = Object.fromEntries(body.plans.map((p: { id: string }) => [p.id, p])) as Record<
        string,
        Record<string, unknown>
      >;
      // `null` (not absent) is the explicit "not sold at this cadence" signal
      // the client relies on to render "not available" rather than $0. Since
      // 2026-09-02 that is also how a WITHDRAWN cadence publishes: annual on
      // both paid tiers and Garden lifetime stay on the catalog for existing
      // subscribers but are no longer offered, so only monthly carries an
      // amount here.
      expect(byId.seedling).toMatchObject({
        monthlyPrice: 0,
        annualPrice: null,
        lifetimePrice: null,
      });
      expect(byId.garden).toMatchObject({
        monthlyPrice: 2.99,
        annualPrice: 24.99,
        lifetimePrice: null,
      });
      expect(byId.greenhouse).toMatchObject({
        monthlyPrice: 9.99,
        annualPrice: null,
        lifetimePrice: null,
      });
      // The top-up offer rides on the same gates: payments are on so the
      // amount is published, but with no Stripe price configured it is NOT
      // available — the client offers nothing the API would refuse.
      expect(body.identifyTopUp).toEqual({
        available: false,
        credits: 20,
        validityDays: 365,
        priceUsd: 1.99,
      });
    });

    it('publishes the top-up pack as available once a Stripe price is configured', async () => {
      process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      const { listPlans } = await import('../../../src/handlers/billing/handler.js');
      const res = (await listPlans(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;
      expect(JSON.parse(res.body).identifyTopUp).toEqual({
        available: true,
        credits: 20,
        validityDays: 365,
        priceUsd: 1.99,
      });
    });

    it('publishes the top-up pack as NOT available when this process holds no identification key — priced, payable, unsellable', async () => {
      // Measured 2026-09-13: PLANT_ID_API_KEY had length 0 in production and
      // the pack was still offered. The card reads `available`, so this is
      // the field that decides whether a buyer is shown a purchase for
      // credits no identification would ever draw on.
      process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      delete process.env.PLANT_ID_API_KEY;
      const { listPlans } = await import('../../../src/handlers/billing/handler.js');
      const res = (await listPlans(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;
      expect(JSON.parse(res.body).identifyTopUp).toEqual({
        available: false,
        credits: 20,
        validityDays: 365,
        priceUsd: 1.99,
      });
    });

    describe('while website sales are paused', () => {
      const readCatalog = async () => {
        const { listPlans } = await import('../../../src/handlers/billing/handler.js');
        const res = (await listPlans(
          buildEvent({ httpMethod: 'GET' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(200);
        return JSON.parse(res.body) as {
          paymentsAvailable: boolean;
          webSalesPaused: boolean;
          commercialHold: unknown;
          plans: Array<Record<string, unknown> & { id: string }>;
          identifyTopUp: Record<string, unknown>;
          giftSubscriptions: { plans: Array<{ planId: string; available: boolean }> };
        };
      };

      beforeEach(() => {
        // Everything a pack or a gift needs to be for sale, so the pause is
        // the only reason either can read as unavailable.
        process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
        process.env.STRIPE_PRICE_ID_GIFT_GARDEN_MONTH = 'price_gift_garden';
        process.env.STRIPE_PRICE_ID_GIFT_GREENHOUSE_MONTH = 'price_gift_greenhouse';
      });

      it('tells the website to sell nothing, and withdraws gifts and the identification pack', async () => {
        process.env.WEB_SALES_PAUSED = '1';
        const body = await readCatalog();

        expect(body.webSalesPaused).toBe(true);
        // No amount for the pack, the same shape as with payments off.
        expect(body.identifyTopUp).toEqual({ available: false, credits: 20, validityDays: 365 });
        expect(body.giftSubscriptions.plans).toEqual([
          { planId: 'garden', available: false },
          { planId: 'greenhouse', available: false },
        ]);
      });

      it('leaves what the iPhone app reads exactly as it was: payments available, plans priced', async () => {
        const fieldsTheAppReads = (body: Awaited<ReturnType<typeof readCatalog>>) => ({
          paymentsAvailable: body.paymentsAvailable,
          commercialHold: body.commercialHold,
          plans: body.plans,
        });
        process.env.WEB_SALES_PAUSED = '0';
        const open = fieldsTheAppReads(await readCatalog());
        process.env.WEB_SALES_PAUSED = '1';
        const paused = fieldsTheAppReads(await readCatalog());

        expect(paused).toEqual(open);
        expect(paused.paymentsAvailable).toBe(true);
        expect(paused.plans.find((plan) => plan.id === 'garden')).toMatchObject({
          monthlyPrice: 2.99,
          annualPrice: 24.99,
        });
      });

      it('negative control: with the pause off, the same environment sells both', async () => {
        process.env.WEB_SALES_PAUSED = '0';
        const body = await readCatalog();

        expect(body.webSalesPaused).toBe(false);
        expect(body.identifyTopUp).toEqual({
          available: true,
          credits: 20,
          validityDays: 365,
          priceUsd: 1.99,
        });
        expect(body.giftSubscriptions.plans).toEqual([
          { planId: 'garden', available: true },
          { planId: 'greenhouse', available: true },
        ]);
      });

      it('reports the pause even when payments are off, so the website never reads it as lifted', async () => {
        process.env.WEB_SALES_PAUSED = '1';
        delete process.env.PAYMENTS_ENABLED;
        const body = await readCatalog();
        expect(body.paymentsAvailable).toBe(false);
        expect(body.webSalesPaused).toBe(true);
      });
    });

    it('withholds every price when the runtime gate alone is shut', async () => {
      // Lifting the repository hold is necessary but not sufficient. With no
      // PAYMENTS_ENABLED the catalog must publish no amounts at all — the
      // state production stays in until its own gate is opened.
      delete process.env.PAYMENTS_ENABLED;
      const { listPlans } = await import('../../../src/handlers/billing/handler.js');
      const res = (await listPlans(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      const body = JSON.parse(res.body);
      expect(body).toMatchObject({
        paymentsAvailable: false,
        commercialHold: { active: false, effectiveDate: '2026-09-01' },
      });
      expect(body.plans).toHaveLength(3);
      for (const plan of body.plans) {
        expect(plan).not.toHaveProperty('monthlyPrice');
        expect(plan).not.toHaveProperty('annualPrice');
        expect(plan).not.toHaveProperty('lifetimePrice');
      }
    });
  });

  describe('getCurrentSubscription', () => {
    // Latency (issue #730): the three reads behind GET /billing/me are
    // independent, so they go out together and the route waits for one
    // round trip, not three. Each read is held open until all three have
    // started; a handler that awaited them one by one would never start the
    // second and this test would time out.
    it('starts its three reads together and makes each exactly once', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');

      let started = 0;
      let releaseAll: () => void = () => {};
      const allStarted = new Promise<void>((resolve) => {
        releaseAll = resolve;
      });
      const held = <T>(value: T) => {
        started += 1;
        if (started === 3) releaseAll();
        return allStarted.then(() => value);
      };
      vi.mocked(billing.getHouseholdSubscription).mockImplementationOnce(() =>
        held({ planId: 'garden', status: 'active' } as never)
      );
      vi.mocked(getHouseholdCounters).mockImplementationOnce(() =>
        held({ plantCount: 1, memberCount: 1 })
      );
      vi.mocked(getCreditBalance).mockImplementationOnce(() =>
        held({ remaining: 0, expiresAt: null })
      );

      const res = (await getCurrentSubscription(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(200);
      expect(billing.getHouseholdSubscription).toHaveBeenCalledTimes(1);
      expect(getHouseholdCounters).toHaveBeenCalledTimes(1);
      expect(getCreditBalance).toHaveBeenCalledTimes(1);
    }, 2_000);

    it('returns the household subscription from billing service', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');

      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'garden',
        stripeCustomerId: 'cus_1',
        status: 'active',
      });

      const res = (await getCurrentSubscription(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toMatchObject({
        planId: 'garden',
        stripeCustomerId: 'cus_1',
        identifyCredits: { remaining: 0, expiresAt: null },
      });
      expect(billing.getHouseholdSubscription).toHaveBeenCalledWith('hh-1');
      expect(getCreditBalance).toHaveBeenCalledWith('hh-1');
    });

    it.each([
      [
        { planId: 'garden', status: 'active' },
        { monthly: 0, planName: 'Garden' },
      ],
      [{ planId: 'seedling' }, { monthly: 1, planName: 'Seedling' }],
      [
        { planId: 'greenhouse', status: 'active' },
        { monthly: 100, planName: 'Greenhouse' },
      ],
      // The no-card trial has Garden's features and Seedling's allowance.
      [
        { planId: 'seedling', noCardTrialEndsAt: '2999-01-01T00:00:00.000Z' },
        { monthly: 1, planName: 'Garden' },
      ],
    ])(
      'publishes the identification allowance the household spends against: %o',
      async (sub, want) => {
        const billing = await import('../../../src/services/billing.js');
        const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
        vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce(sub as never);
        const res = (await getCurrentSubscription(
          buildEvent({ httpMethod: 'GET' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(JSON.parse(res.body).identifyAllowance).toEqual(want);
      }
    );

    it.each([
      // A new household falls back to the catalog's Seedling cap.
      [{ householdCreatedAt: '2026-12-01T00:00:00.000Z' }, 8],
      // One created before the 2026-10-23 cut keeps 20 (ADR 0040).
      [{ householdCreatedAt: '2026-09-01T00:00:00.000Z' }, 20],
    ])(
      'publishes the plant cap the household is held to after its no-card trial: %o',
      async (extra, want) => {
        const billing = await import('../../../src/services/billing.js');
        const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
        vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
          planId: 'seedling',
          noCardTrialEndsAt: '2999-01-01T00:00:00.000Z',
          ...extra,
        } as never);
        const res = (await getCurrentSubscription(
          buildEvent({ httpMethod: 'GET' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        const body = JSON.parse(res.body);
        expect(body.noCardTrial).toEqual({
          state: 'active',
          endsAt: '2999-01-01T00:00:00.000Z',
          afterMaxPlants: want,
        });
        // While the trial runs the enforced cap is still Garden's.
        expect(body.usageDetail.maxPlants).not.toBe(want);
      }
    );

    it('publishes trialAvailable on the wire, so the UI can qualify its trial copy (#602)', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');

      // A returning household: cancelled, trial already spent. Before #602 the
      // wire carried nothing about this, so Settings → Billing promised it 14
      // free days immediately above a button that charges at once.
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'seedling',
        stripeCustomerId: 'cus_1',
        status: 'canceled',
        trialAvailable: false,
      });

      const res = (await getCurrentSubscription(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      const body = JSON.parse(res.body);
      expect(body).toHaveProperty('trialAvailable');
      expect(body.trialAvailable).toBe(false);
      // The date behind the boolean stays internal.
      expect(body).not.toHaveProperty('trialConsumedAt');
    });

    it('publishes staleCheckout on the wire exactly as the service derived it — the abandoned-checkout notice', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');

      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'seedling',
        staleCheckout: { startedAt: '2026-09-13T12:00:00.000Z' },
      });

      const res = (await getCurrentSubscription(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      const body = JSON.parse(res.body);
      expect(body.staleCheckout).toEqual({ startedAt: '2026-09-13T12:00:00.000Z' });
    });

    it('carries no staleCheckout key when the service did not derive one — a fresh or absent marker', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');

      // The service never sends `staleCheckout: undefined` explicitly — it is
      // simply absent from the object, the same as every other unset optional
      // field on HouseholdSubscription.
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({ planId: 'seedling' });

      const res = (await getCurrentSubscription(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      const body = JSON.parse(res.body);
      expect(body).not.toHaveProperty('staleCheckout');
    });

    it('publishes the top-up credit balance, and an UNREADABLE balance as null rather than 0', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({ planId: 'garden' });

      vi.mocked(getCreditBalance).mockResolvedValueOnce({
        remaining: 17,
        expiresAt: '2027-09-03T12:00:00.000Z',
      });
      let res = (await getCurrentSubscription(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;
      expect(JSON.parse(res.body).identifyCredits).toEqual({
        remaining: 17,
        expiresAt: '2027-09-03T12:00:00.000Z',
      });

      vi.mocked(getCreditBalance).mockResolvedValueOnce(null);
      res = (await getCurrentSubscription(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;
      const body = JSON.parse(res.body);
      expect(body).toHaveProperty('identifyCredits');
      expect(body.identifyCredits).toBeNull();
    });

    it('includes matching legacy usage and nullable-capable detail when both counters are known', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({ planId: 'garden' });
      vi.mocked(getHouseholdCounters).mockResolvedValueOnce({ plantCount: 42, memberCount: 3 });

      const res = (await getCurrentSubscription(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      // Garden: 200 plants, unlimited members (`null`, ADR 0014).
      const expectedUsage = {
        plantCount: 42,
        maxPlants: 200,
        memberCount: 3,
        maxMembers: null,
      };
      expect(body.usage).toEqual(expectedUsage);
      expect(body.usageDetail).toEqual(expectedUsage);
      expect(getHouseholdCounters).toHaveBeenCalledWith('hh-1');
    });

    it('reports over-limit usage verbatim after a downgrade (caps come from the NEW plan)', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
      // Household downgraded to seedling while holding 25 plants / 8 members.
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({ planId: 'seedling' });
      vi.mocked(getHouseholdCounters).mockResolvedValueOnce({ plantCount: 25, memberCount: 8 });

      const res = (await getCurrentSubscription(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      const body = JSON.parse(res.body);
      const usage = body.usage;
      // Seedling caps plants at 8 and does not cap members (ADR 0050).
      expect(usage).toEqual({ plantCount: 25, maxPlants: 8, memberCount: 8, maxMembers: null });
      expect(body.usageDetail).toEqual(usage);
      expect(usage.plantCount).toBeGreaterThan(usage.maxPlants);
    });

    it('omits legacy usage and preserves partial knowledge in usageDetail', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({ planId: 'seedling' });
      vi.mocked(getHouseholdCounters).mockResolvedValueOnce({
        plantCount: 25,
        memberCount: null,
      });

      const res = (await getCurrentSubscription(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body).not.toHaveProperty('usage');
      expect(body.usageDetail).toEqual({
        plantCount: 25,
        maxPlants: 8,
        memberCount: null,
        maxMembers: null,
      });
    });

    it('returns 403 when the caller has no household claim', async () => {
      const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
      const res = (await getCurrentSubscription(
        buildEvent({
          httpMethod: 'GET',
          requestContext: {
            authorizer: { claims: { sub: 'user-1', email: 'test@example.com' } },
          } as APIGatewayProxyEvent['requestContext'],
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(403);
      expect(res.body).toMatch(/household/i);
    });
  });

  describe('checkout', () => {
    it('returns 503 when payment collection has not been explicitly enabled', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { checkout } = await import('../../../src/handlers/billing/handler.js');
      process.env.PAYMENTS_ENABLED = '0';
      const error = new Error('Payment activity is disabled') as Error & { code?: string };
      error.code = 'PAYMENTS_DISABLED';
      vi.mocked(billing.createCheckoutSession).mockRejectedValueOnce(error);

      const res = (await checkout(
        buildEvent({
          body: JSON.stringify({ planId: 'garden' }),
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(503);
      expect(JSON.parse(res.body).message).toMatch(/payments are currently paused/i);
    });

    it('creates a Stripe checkout session and returns the URL', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { checkout } = await import('../../../src/handlers/billing/handler.js');

      vi.mocked(billing.createCheckoutSession).mockResolvedValueOnce({
        url: 'https://checkout.stripe.test/session_xyz',
      });

      const res = (await checkout(
        buildEvent({
          body: JSON.stringify({ planId: 'garden' }),
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ url: 'https://checkout.stripe.test/session_xyz' });
      expect(billing.createCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({
          householdId: 'hh-1',
          customerEmail: 'test@example.com',
          planId: 'garden',
          // Omitting `interval` defaults to a monthly subscription.
          interval: 'month',
          successUrl: expect.stringContaining('/settings/billing?status=success'),
          cancelUrl: expect.stringContaining('/settings/billing?status=cancel'),
        })
      );
    });

    it('names the plan and cadence bought in the return address, and nothing else', async () => {
      // The return page reports a GA4 `purchase` with the plan's price; it can
      // only price what the address names. Only the two validated enums ride
      // along: no household, no email, no Stripe id.
      const billing = await import('../../../src/services/billing.js');
      const { checkout } = await import('../../../src/handlers/billing/handler.js');
      vi.mocked(billing.createCheckoutSession).mockResolvedValueOnce({
        url: 'https://checkout.stripe.test/session_monthly',
      });

      await checkout(
        buildEvent({
          body: JSON.stringify({ planId: 'greenhouse', interval: 'month' }),
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      );

      const [[args]] = vi.mocked(billing.createCheckoutSession).mock.calls.slice(-1);
      const successUrl = new URL(args.successUrl);
      expect(successUrl.pathname).toBe('/settings/billing');
      expect(Object.fromEntries(successUrl.searchParams)).toEqual({
        status: 'success',
        plan: 'greenhouse',
        interval: 'month',
      });
      expect(args.successUrl).not.toMatch(/hh-1|test@example\.com|cs_|sub_|cus_/);
    });

    it('still sells the monthly cadence on both paid tiers', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { checkout } = await import('../../../src/handlers/billing/handler.js');

      for (const planId of ['garden', 'greenhouse'] as const) {
        vi.mocked(billing.createCheckoutSession).mockResolvedValueOnce({
          url: `https://checkout.stripe.test/${planId}-monthly`,
        });
        const res = (await checkout(
          buildEvent({
            body: JSON.stringify({ planId, interval: 'month' }),
            headers: { 'content-type': 'application/json' },
          }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;

        expect(res.statusCode, planId).toBe(200);
        expect(billing.createCheckoutSession).toHaveBeenCalledWith(
          expect.objectContaining({ planId, interval: 'month' })
        );
      }
    });

    // Withdrawn from sale 2026-09-02: Garden annual, Greenhouse annual, and
    // Garden lifetime (`withdrawnIntervals` in models/plans.ts). A body that a
    // live button once sent — or that anyone can craft — must be refused
    // before the service is even called. The message has to be clear about
    // what happened, and clear that existing subscribers are not affected.
    it.each([
      ['garden', 'lifetime'],
      ['greenhouse', 'year'],
    ] as const)(
      'refuses the withdrawn %s/%s cadence with a 400 before touching the service',
      async (planId, interval) => {
        const billing = await import('../../../src/services/billing.js');
        const { checkout } = await import('../../../src/handlers/billing/handler.js');

        const res = (await checkout(
          buildEvent({
            body: JSON.stringify({ planId, interval }),
            headers: { 'content-type': 'application/json' },
          }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;

        expect(res.statusCode).toBe(400);
        expect(res.body).toMatch(/no longer offered/i);
        expect(res.body).toMatch(/existing subscriptions are unaffected/i);
        expect(billing.createCheckoutSession).not.toHaveBeenCalled();
      }
    );

    it('publishes Garden as unavailable, never at an old or invented price, while the new price ids are blank (ADR 0042)', async () => {
      delete process.env.STRIPE_PRICE_ID_GARDEN_299;
      delete process.env.STRIPE_PRICE_ID_GARDEN_ANNUAL_2499;
      process.env.STRIPE_PRICE_ID_GARDEN = 'price_legacy_499';
      const { listPlans } = await import('../../../src/handlers/billing/handler.js');
      const res = (await listPlans(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;
      const garden = JSON.parse(res.body).plans.find((p: { id: string }) => p.id === 'garden');
      delete process.env.STRIPE_PRICE_ID_GARDEN;
      expect(garden).toMatchObject({ monthlyPrice: null, annualPrice: null });
    });

    it('maps the service-level INTERVAL_WITHDRAWN guard to the same 400, for any path around the schema', async () => {
      // Defence in depth: if a caller ever reaches createCheckoutSession with
      // a withdrawn cadence (a future route, a schema regression), the
      // service refuses too, and that refusal must not surface as the
      // generic "Stripe checkout failed" 502.
      const billing = await import('../../../src/services/billing.js');
      const { checkout } = await import('../../../src/handlers/billing/handler.js');
      vi.mocked(billing.createCheckoutSession).mockRejectedValueOnce(
        new Error("INTERVAL_WITHDRAWN: Garden is no longer sold at the 'year' cadence.")
      );

      const res = (await checkout(
        buildEvent({
          body: JSON.stringify({ planId: 'garden', interval: 'month' }),
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body).message).toMatch(/no longer offered/i);
      expect(JSON.parse(res.body).message).not.toMatch(/stripe checkout failed/i);
    });

    it('scopes the client checkout attempt id to the household', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { checkout } = await import('../../../src/handlers/billing/handler.js');
      const checkoutAttemptId = '123e4567-e89b-42d3-a456-426614174000';
      vi.mocked(billing.createCheckoutSession).mockResolvedValueOnce({
        url: 'https://checkout.stripe.test/idempotent',
      });

      const res = (await checkout(
        buildEvent({
          body: JSON.stringify({ planId: 'garden', checkoutAttemptId }),
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(200);
      expect(billing.createCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: `checkout:hh-1:${checkoutAttemptId}` })
      );
    });

    it('refuses a stale client that still sends the Garden lifetime body, even with a valid attempt id', async () => {
      // The exact request the "Buy Garden for life" button sent before the
      // withdrawal. A cached bundle can still send it; it must not buy.
      const billing = await import('../../../src/services/billing.js');
      const { checkout } = await import('../../../src/handlers/billing/handler.js');

      const res = (await checkout(
        buildEvent({
          body: JSON.stringify({
            planId: 'garden',
            interval: 'lifetime',
            checkoutAttemptId: '123e4567-e89b-42d3-a456-426614174000',
          }),
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(400);
      expect(billing.createCheckoutSession).not.toHaveBeenCalled();
    });

    it('rejects interval=lifetime for a non-Garden tier (Greenhouse) with a 400', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { checkout } = await import('../../../src/handlers/billing/handler.js');

      const res = (await checkout(
        buildEvent({
          body: JSON.stringify({ planId: 'greenhouse', interval: 'lifetime' }),
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(400);
      // The lifetime refine must reject before any Stripe call is attempted.
      expect(billing.createCheckoutSession).not.toHaveBeenCalled();
    });

    it('rejects an unknown billing interval at the validation layer', async () => {
      const { checkout } = await import('../../../src/handlers/billing/handler.js');
      const res = (await checkout(
        buildEvent({
          body: JSON.stringify({ planId: 'garden', interval: 'weekly' }),
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(400);
    });

    it('returns 403 when the caller is a non-admin household member', async () => {
      const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
      setCachedMembership('user-1', 'hh-1', 'member');
      const { checkout } = await import('../../../src/handlers/billing/handler.js');
      const res = (await checkout(
        buildEvent({
          body: JSON.stringify({ planId: 'garden' }),
          headers: { 'content-type': 'application/json' },
          requestContext: {
            authorizer: {
              claims: {
                sub: 'user-1',
                email: 'test@example.com',
                'custom:household_id': 'hh-1',
                'custom:household_role': 'member',
              },
            },
          } as APIGatewayProxyEvent['requestContext'],
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(403);
      expect(res.body).toMatch(/admin/i);
    });

    it('rejects invalid plan ids at the validation layer', async () => {
      const { checkout } = await import('../../../src/handlers/billing/handler.js');
      const res = (await checkout(
        buildEvent({
          body: JSON.stringify({ planId: 'enterprise' }),
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(400);
    });

    it('translates upstream Stripe errors to an intentional 502 with a safe JSON body', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { checkout } = await import('../../../src/handlers/billing/handler.js');

      vi.mocked(billing.createCheckoutSession).mockRejectedValueOnce(
        new Error('upstream down: sk_live_secret hint')
      );

      const res = (await checkout(
        buildEvent({
          body: JSON.stringify({ planId: 'greenhouse' }),
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      // New error contract: intentional 502s (expose: true) keep their safe
      // message as JSON {message}; the raw SDK error never reaches clients.
      expect(res.statusCode).toBe(502);
      expect(res.headers?.['Content-Type']).toBe('application/json');
      const body = JSON.parse(res.body);
      expect(body.message).toMatch(/stripe checkout failed/i);
      expect(res.body).not.toContain('sk_live_secret');
    });

    it('maps the already-subscribed guard to a clear 409 pointing at the portal, not the generic 502', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { checkout } = await import('../../../src/handlers/billing/handler.js');

      vi.mocked(billing.createCheckoutSession).mockRejectedValueOnce(
        new Error('ALREADY_SUBSCRIBED: This household already has an active subscription.')
      );

      const res = (await checkout(
        buildEvent({
          body: JSON.stringify({ planId: 'greenhouse' }),
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(409);
      const body = JSON.parse(res.body);
      expect(body.message).toMatch(/manage subscription/i);
    });

    it('maps a checkout Stripe has not reported on yet to a 409 with a code the client can branch on', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { checkout } = await import('../../../src/handlers/billing/handler.js');

      vi.mocked(billing.createCheckoutSession).mockRejectedValueOnce(
        new Error('CHECKOUT_PENDING: A checkout for this household is already in progress.')
      );

      const res = (await checkout(
        buildEvent({
          body: JSON.stringify({ planId: 'garden' }),
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(409);
      const body = JSON.parse(res.body);
      // The code, not the prose, is the contract: a buyer who just paid must
      // hear "in progress", never "already subscribed" (the row does not say
      // so yet) and never "provider failed" (nothing failed).
      expect(body.details).toEqual({ code: 'CHECKOUT_PENDING' });
      expect(body.message).toMatch(/already in progress/i);
      expect(body.message).toMatch(/do not check out again/i);
      expect(body.message).not.toMatch(/manage subscription/i);
      // The minutes quoted are the service's window, not a second copy of it.
      expect(body.message).toContain(
        `within ${Math.ceil(billing.PENDING_CHECKOUT_WINDOW_MS / 60_000)} minutes`
      );
    });
  });

  describe('topUpCheckout (ADR 0019)', () => {
    const post = (body: unknown = {}) =>
      buildEvent({
        body: body === null ? null : JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      });

    it('fails CLOSED with a 400 TOP_UP_NOT_CONFIGURED when no price is configured — nothing reaches Stripe', async () => {
      const { topUpCheckout } = await import('../../../src/handlers/billing/handler.js');
      const res = (await topUpCheckout(post(), ctx, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.message).toMatch(/not available in this environment/i);
      expect(body.details).toEqual({ code: 'TOP_UP_NOT_CONFIGURED' });
      expect(createIdentifyTopUpCheckoutSession).not.toHaveBeenCalled();
    });

    it('fails CLOSED with a 400 IDENTIFICATION_NOT_CONFIGURED when the identification key is absent — a priced pack nobody could spend is not sold', async () => {
      process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      delete process.env.PLANT_ID_API_KEY;
      const { topUpCheckout } = await import('../../../src/handlers/billing/handler.js');
      const res = (await topUpCheckout(post(), ctx, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.message).toMatch(/identification is not set up/i);
      expect(body.message).toMatch(/not for sale/i);
      expect(body.details).toEqual({ code: 'IDENTIFICATION_NOT_CONFIGURED' });
      expect(createIdentifyTopUpCheckoutSession).not.toHaveBeenCalled();
    });

    it('maps the service-level IDENTIFICATION_NOT_CONFIGURED guard to the same 400, for any path around the handler check', async () => {
      process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      const { topUpCheckout } = await import('../../../src/handlers/billing/handler.js');
      vi.mocked(createIdentifyTopUpCheckoutSession).mockRejectedValueOnce(
        new Error('IDENTIFICATION_NOT_CONFIGURED: PLANT_ID_API_KEY is not set in this process')
      );
      const res = (await topUpCheckout(post(), ctx, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body).details).toEqual({ code: 'IDENTIFICATION_NOT_CONFIGURED' });
    });

    it('opens the one-time checkout and returns the URL, scoping the attempt id to the household', async () => {
      process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      const { topUpCheckout } = await import('../../../src/handlers/billing/handler.js');
      vi.mocked(createIdentifyTopUpCheckoutSession).mockResolvedValueOnce({
        url: 'https://checkout.stripe.test/topup',
      });
      const res = (await topUpCheckout(
        post({ checkoutAttemptId: '0f6ba7f4-2bc7-4d0e-9c3a-3f9a4e1b8c11' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ url: 'https://checkout.stripe.test/topup' });
      expect(createIdentifyTopUpCheckoutSession).toHaveBeenCalledWith({
        householdId: 'hh-1',
        customerEmail: 'test@example.com',
        successUrl: expect.stringContaining(
          '/settings/billing?status=success&purchase=identify-top-up'
        ),
        cancelUrl: expect.stringContaining('/settings/billing?status=cancel'),
        idempotencyKey: 'top-up:hh-1:0f6ba7f4-2bc7-4d0e-9c3a-3f9a4e1b8c11',
      });
    });

    it('accepts an empty or missing body (there is one pack; nothing to choose)', async () => {
      process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      const { topUpCheckout } = await import('../../../src/handlers/billing/handler.js');
      vi.mocked(createIdentifyTopUpCheckoutSession).mockResolvedValue({ url: 'https://s' });
      for (const body of [{}, null]) {
        const res = (await topUpCheckout(post(body), ctx, () => {})) as APIGatewayProxyResult;
        expect(res.statusCode, JSON.stringify(body)).toBe(200);
      }
      expect(createIdentifyTopUpCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: undefined })
      );
    });

    it('rejects a malformed attempt id at the validation layer', async () => {
      process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      const { topUpCheckout } = await import('../../../src/handlers/billing/handler.js');
      const res = (await topUpCheckout(
        post({ checkoutAttemptId: 'not-a-uuid' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(400);
      expect(createIdentifyTopUpCheckoutSession).not.toHaveBeenCalled();
    });

    it('returns 403 for a non-admin member — buying is admin-only like every purchase', async () => {
      process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
      setCachedMembership('user-1', 'hh-1', 'member');
      const { topUpCheckout } = await import('../../../src/handlers/billing/handler.js');
      const res = (await topUpCheckout(
        buildEvent({
          body: JSON.stringify({}),
          headers: { 'content-type': 'application/json' },
          requestContext: {
            authorizer: {
              claims: {
                sub: 'user-1',
                email: 'test@example.com',
                'custom:household_id': 'hh-1',
                'custom:household_role': 'member',
              },
            },
            identity: { sourceIp: '127.0.0.1' },
          } as APIGatewayProxyEvent['requestContext'],
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(403);
      expect(createIdentifyTopUpCheckoutSession).not.toHaveBeenCalled();
    });

    it('returns 503 while payment activity is paused', async () => {
      process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      const { topUpCheckout } = await import('../../../src/handlers/billing/handler.js');
      const error = new Error('Payment activity is disabled') as Error & { code?: string };
      error.code = 'PAYMENTS_DISABLED';
      vi.mocked(createIdentifyTopUpCheckoutSession).mockRejectedValueOnce(error);
      const res = (await topUpCheckout(post(), ctx, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(503);
      expect(JSON.parse(res.body).message).toMatch(/payments are currently paused/i);
    });

    it('maps the service-level TOP_UP_NOT_CONFIGURED guard to the same 400, for any path around the handler check', async () => {
      process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      const { topUpCheckout } = await import('../../../src/handlers/billing/handler.js');
      vi.mocked(createIdentifyTopUpCheckoutSession).mockRejectedValueOnce(
        new Error('TOP_UP_NOT_CONFIGURED: STRIPE_PRICE_ID_IDENTIFY_TOP_UP is not set')
      );
      const res = (await topUpCheckout(post(), ctx, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body).details).toEqual({ code: 'TOP_UP_NOT_CONFIGURED' });
    });

    it('translates an upstream Stripe failure to an intentional, safe 502', async () => {
      process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      const { topUpCheckout } = await import('../../../src/handlers/billing/handler.js');
      vi.mocked(createIdentifyTopUpCheckoutSession).mockRejectedValueOnce(
        new Error('StripeConnectionError: secret internals')
      );
      const res = (await topUpCheckout(post(), ctx, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(502);
      expect(JSON.parse(res.body).message).toMatch(/Stripe checkout failed/);
      expect(res.body).not.toMatch(/secret internals/);
    });
  });

  describe('gift subscriptions (ADR 0028)', () => {
    const asMember = (body: unknown) =>
      buildEvent({
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
        requestContext: {
          authorizer: {
            claims: {
              sub: 'user-1',
              email: 'test@example.com',
              'custom:household_id': 'hh-1',
              'custom:household_role': 'member',
            },
          },
          identity: { sourceIp: '127.0.0.1' },
        } as APIGatewayProxyEvent['requestContext'],
      });
    const post = (body: unknown) =>
      buildEvent({
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      });

    beforeEach(async () => {
      const { __resetRateLimitForTests } = await import('../../../src/middleware/rateLimit.js');
      __resetRateLimitForTests();
      delete process.env.STRIPE_PRICE_ID_GIFT_GARDEN_MONTH;
      delete process.env.STRIPE_PRICE_ID_GIFT_GREENHOUSE_MONTH;
    });

    afterEach(() => {
      delete process.env.STRIPE_PRICE_ID_GIFT_GARDEN_MONTH;
      delete process.env.STRIPE_PRICE_ID_GIFT_GREENHOUSE_MONTH;
    });

    describe('listPlans / getCurrentSubscription', () => {
      it('publishes the gift offer per tier, fail-closed on configuration', async () => {
        process.env.STRIPE_PRICE_ID_GIFT_GREENHOUSE_MONTH = 'price_gift_gh';
        const { listPlans } = await import('../../../src/handlers/billing/handler.js');
        const res = (await listPlans(
          buildEvent({ httpMethod: 'GET' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(JSON.parse(res.body).giftSubscriptions).toEqual({
          minMonths: 1,
          maxMonths: 12,
          redeemWindowDays: 365,
          plans: [
            { planId: 'garden', available: false },
            { planId: 'greenhouse', available: true },
          ],
        });
      });

      it('publishes a running gift as the server sees it, and never the raw row attributes', async () => {
        const billing = await import('../../../src/services/billing.js');
        const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
        const endsAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
        vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
          planId: 'seedling',
          giftPlanId: 'greenhouse',
          giftEndsAt: endsAt,
        });
        const res = (await getCurrentSubscription(
          buildEvent({ httpMethod: 'GET' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        const body = JSON.parse(res.body);
        // No `giftSource` on the row (every gift redeemed before ADR 0029)
        // publishes as 'purchase' — the only source that could have produced
        // one before referrals existed. Never 'unknown'.
        expect(body.gift).toEqual({
          planId: 'greenhouse',
          endsAt,
          state: 'active',
          source: 'purchase',
        });
        expect(body).not.toHaveProperty('giftPlanId');
        expect(body).not.toHaveProperty('giftEndsAt');
        // The caps published are the gifted tier's — what is actually enforced.
        expect(body.usageDetail.maxPlants).toBe(5000);
      });

      it('publishes gift.source: "referral" for a refer-a-friend bonus (ADR 0029), not "purchase"', async () => {
        const billing = await import('../../../src/services/billing.js');
        const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
        const endsAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
        vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
          planId: 'seedling',
          giftPlanId: 'garden',
          giftEndsAt: endsAt,
          giftSource: 'referral',
        });
        const res = (await getCurrentSubscription(
          buildEvent({ httpMethod: 'GET' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        const body = JSON.parse(res.body);
        expect(body.gift).toEqual({
          planId: 'garden',
          endsAt,
          state: 'active',
          source: 'referral',
        });
      });

      it('publishes gift: null when there is none to describe', async () => {
        const billing = await import('../../../src/services/billing.js');
        const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
        vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({ planId: 'garden' });
        const res = (await getCurrentSubscription(
          buildEvent({ httpMethod: 'GET' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(JSON.parse(res.body).gift).toBeNull();
      });
    });

    describe('POST /billing/gift/checkout', () => {
      it('fails CLOSED with 400 GIFT_NOT_CONFIGURED for a tier with no price — nothing reaches Stripe', async () => {
        const { giftCheckout } = await import('../../../src/handlers/billing/handler.js');
        const res = (await giftCheckout(
          post({ planId: 'garden', months: 3 }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(400);
        expect(JSON.parse(res.body).details).toEqual({ code: 'GIFT_NOT_CONFIGURED' });
        expect(createGiftCheckoutSession).not.toHaveBeenCalled();
      });

      it('opens the checkout for the BUYER — any member — scoping the attempt id to the user, not the household', async () => {
        process.env.STRIPE_PRICE_ID_GIFT_GARDEN_MONTH = 'price_gift_garden';
        const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
        setCachedMembership('user-1', 'hh-1', 'member');
        const { giftCheckout } = await import('../../../src/handlers/billing/handler.js');
        vi.mocked(createGiftCheckoutSession).mockResolvedValueOnce({
          url: 'https://checkout.stripe.test/gift',
        });
        const res = (await giftCheckout(
          asMember({
            planId: 'garden',
            months: 3,
            checkoutAttemptId: '0f6ba7f4-2bc7-4d0e-9c3a-3f9a4e1b8c11',
          }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body)).toEqual({ url: 'https://checkout.stripe.test/gift' });
        expect(createGiftCheckoutSession).toHaveBeenCalledWith({
          buyerUserId: 'user-1',
          buyerEmail: 'test@example.com',
          planId: 'garden',
          months: 3,
          successUrl: expect.stringContaining('/settings/billing?status=success&purchase=gift'),
          cancelUrl: expect.stringContaining('/settings/billing?status=cancel'),
          idempotencyKey: 'gift:user-1:0f6ba7f4-2bc7-4d0e-9c3a-3f9a4e1b8c11',
        });
      });

      it('does not require a household — a gift-only buyer returns to /gift, not /settings/billing', async () => {
        process.env.STRIPE_PRICE_ID_GIFT_GARDEN_MONTH = 'price_gift_garden';
        const { giftCheckout } = await import('../../../src/handlers/billing/handler.js');
        vi.mocked(createGiftCheckoutSession).mockResolvedValueOnce({
          url: 'https://checkout.stripe.test/gift-no-household',
        });
        const noHousehold = buildEvent({
          body: JSON.stringify({
            planId: 'garden',
            months: 3,
            checkoutAttemptId: '0f6ba7f4-2bc7-4d0e-9c3a-3f9a4e1b8c11',
          }),
          headers: { 'content-type': 'application/json' },
          requestContext: {
            authorizer: { claims: { sub: 'user-2', email: 'giver@example.com' } },
            identity: { sourceIp: '127.0.0.1' },
          } as APIGatewayProxyEvent['requestContext'],
        });
        const res = (await giftCheckout(noHousehold, ctx, () => {})) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(200);
        expect(createGiftCheckoutSession).toHaveBeenCalledWith({
          buyerUserId: 'user-2',
          buyerEmail: 'giver@example.com',
          planId: 'garden',
          months: 3,
          successUrl: expect.stringContaining('/gift?status=success&purchase=gift'),
          cancelUrl: expect.stringContaining('/gift?status=cancel'),
          idempotencyKey: 'gift:user-2:0f6ba7f4-2bc7-4d0e-9c3a-3f9a4e1b8c11',
        });
      });

      it('rejects months outside 1..12, a free tier, and a malformed attempt id at the validation layer', async () => {
        process.env.STRIPE_PRICE_ID_GIFT_GARDEN_MONTH = 'price_gift_garden';
        const { giftCheckout } = await import('../../../src/handlers/billing/handler.js');
        for (const body of [
          { planId: 'garden', months: 0 },
          { planId: 'garden', months: 13 },
          { planId: 'garden', months: 1.5 },
          { planId: 'garden', months: '3' },
          { planId: 'seedling', months: 3 },
          { planId: 'garden', months: 3, checkoutAttemptId: 'nope' },
          { planId: 'garden' },
        ]) {
          const res = (await giftCheckout(post(body), ctx, () => {})) as APIGatewayProxyResult;
          expect(res.statusCode, JSON.stringify(body)).toBe(400);
        }
        expect(createGiftCheckoutSession).not.toHaveBeenCalled();
      });

      it('maps the gates and upstream failures like every other purchase route', async () => {
        process.env.STRIPE_PRICE_ID_GIFT_GARDEN_MONTH = 'price_gift_garden';
        const { giftCheckout } = await import('../../../src/handlers/billing/handler.js');
        const paused = new Error('Payment activity is disabled') as Error & { code?: string };
        paused.code = 'PAYMENTS_DISABLED';
        vi.mocked(createGiftCheckoutSession).mockRejectedValueOnce(paused);
        let res = (await giftCheckout(
          post({ planId: 'garden', months: 3 }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(503);

        vi.mocked(createGiftCheckoutSession).mockRejectedValueOnce(
          new Error('GIFT_NOT_CONFIGURED: STRIPE_PRICE_ID_GIFT_GARDEN_MONTH is not set')
        );
        res = (await giftCheckout(
          post({ planId: 'garden', months: 3 }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(400);
        expect(JSON.parse(res.body).details).toEqual({ code: 'GIFT_NOT_CONFIGURED' });

        vi.mocked(createGiftCheckoutSession).mockRejectedValueOnce(
          new Error('StripeConnectionError: secret internals')
        );
        res = (await giftCheckout(
          post({ planId: 'garden', months: 3 }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(502);
        expect(res.body).not.toMatch(/secret internals/);
      });
    });

    describe('POST /billing/gift/redeem', () => {
      it('redeems onto the caller’s household and returns what now runs', async () => {
        const { giftRedeem } = await import('../../../src/handlers/billing/handler.js');
        vi.mocked(redeemGiftCode).mockResolvedValueOnce({
          planId: 'garden',
          endsAt: '2027-01-01T00:00:00.000Z',
        });
        const res = (await giftRedeem(
          post({ code: 'FG-0123-4567-89AB-CDEF' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body)).toEqual({
          planId: 'garden',
          endsAt: '2027-01-01T00:00:00.000Z',
        });
        expect(redeemGiftCode).toHaveBeenCalledWith({
          code: 'FG-0123-4567-89AB-CDEF',
          householdId: 'hh-1',
        });
      });

      it('records the plan change in the household audit log — and never the gift code (#675)', async () => {
        const { giftRedeem } = await import('../../../src/handlers/billing/handler.js');
        const householdAudit = await import('../../../src/services/householdAudit.js');
        const code = 'FG-0123-4567-89AB-CDEF';
        vi.mocked(redeemGiftCode).mockResolvedValueOnce({
          planId: 'greenhouse',
          endsAt: '2027-03-01T00:00:00.000Z',
        });
        const res = (await giftRedeem(post({ code }), ctx, () => {})) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(200);
        // The code was in the request the handler saw...
        expect(vi.mocked(redeemGiftCode).mock.calls[0][0]).toMatchObject({ code });
        // ...and the audit entry carries the plan, not the code.
        expect(householdAudit.recordHouseholdAudit).toHaveBeenCalledTimes(1);
        expect(householdAudit.recordHouseholdAudit).toHaveBeenCalledWith({
          householdId: 'hh-1',
          kind: 'billing.plan_changed',
          actor: { type: 'member', userId: 'user-1' },
          details: { plan: 'greenhouse', via: 'gift', endsAt: '2027-03-01T00:00:00.000Z' },
        });
        expect(
          JSON.stringify(vi.mocked(householdAudit.recordHouseholdAudit).mock.calls)
        ).not.toMatch(/0123|4567|89AB|CDEF/);
      });

      it('records nothing when a redemption is refused', async () => {
        const { giftRedeem } = await import('../../../src/handlers/billing/handler.js');
        const householdAudit = await import('../../../src/services/householdAudit.js');
        vi.mocked(redeemGiftCode).mockRejectedValueOnce(new GiftRedeemError('GIFT_CODE_INVALID'));
        const res = (await giftRedeem(
          post({ code: 'FG-0123-4567-89AB-CDEF' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(400);
        expect(householdAudit.recordHouseholdAudit).not.toHaveBeenCalled();
      });

      it('maps each refusal to its status with the code in details, and echoes no code', async () => {
        const { giftRedeem } = await import('../../../src/handlers/billing/handler.js');
        const cases: Array<[string, number, Record<string, string>]> = [
          ['GIFT_CODE_INVALID', 400, {}],
          ['GIFT_CODE_EXPIRED', 400, { redeemBy: '2027-09-13T12:00:00.000Z' }],
          ['GIFT_CODE_REDEEMED', 409, {}],
          ['GIFT_HOUSEHOLD_SUBSCRIBED', 409, {}],
          ['GIFT_ALREADY_ACTIVE', 409, { endsAt: '2026-12-01T00:00:00.000Z' }],
          ['GIFT_ADDS_NOTHING', 409, {}],
          ['GIFT_REDEEM_CONFLICT', 409, {}],
        ];
        const { __resetRateLimitForTests } = await import('../../../src/middleware/rateLimit.js');
        for (const [code, status, details] of cases) {
          // Seven refusals in one test would trip the 5/min limiter this route
          // carries; that limit has its own test below.
          __resetRateLimitForTests();
          vi.mocked(redeemGiftCode).mockRejectedValueOnce(
            new GiftRedeemError(code as never, details)
          );
          const res = (await giftRedeem(
            post({ code: 'FG-0123-4567-89AB-CDEF' }),
            ctx,
            () => {}
          )) as APIGatewayProxyResult;
          expect(res.statusCode, code).toBe(status);
          expect(JSON.parse(res.body).details, code).toEqual({ code, ...details });
          expect(res.body).not.toContain('0123-4567');
        }
      });

      it('is admin-only: a member gets 403 and the service is never called', async () => {
        const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
        setCachedMembership('user-1', 'hh-1', 'member');
        const { giftRedeem } = await import('../../../src/handlers/billing/handler.js');
        const res = (await giftRedeem(
          asMember({ code: 'FG-0123-4567-89AB-CDEF' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(403);
        expect(redeemGiftCode).not.toHaveBeenCalled();
      });

      it('rate-limits redemption attempts per IP: the sixth in a minute is refused before the service', async () => {
        const { giftRedeem } = await import('../../../src/handlers/billing/handler.js');
        vi.mocked(redeemGiftCode).mockRejectedValue(new GiftRedeemError('GIFT_CODE_INVALID'));
        const statuses: number[] = [];
        for (let i = 0; i < 6; i += 1) {
          const res = (await giftRedeem(
            post({ code: `FG-0000-0000-0000-000${i}` }),
            ctx,
            () => {}
          )) as APIGatewayProxyResult;
          statuses.push(res.statusCode);
        }
        expect(statuses).toEqual([400, 400, 400, 400, 400, 429]);
        expect(redeemGiftCode).toHaveBeenCalledTimes(5);
      });

      it('rejects an empty or missing code at the validation layer, and hides an infrastructure failure behind a 502', async () => {
        const { giftRedeem } = await import('../../../src/handlers/billing/handler.js');
        let res = (await giftRedeem(post({ code: '' }), ctx, () => {})) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(400);
        res = (await giftRedeem(post({}), ctx, () => {})) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(400);
        expect(redeemGiftCode).not.toHaveBeenCalled();
        vi.mocked(redeemGiftCode).mockRejectedValueOnce(new Error('DDB internals'));
        res = (await giftRedeem(
          post({ code: 'FG-0123-4567-89AB-CDEF' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(502);
        expect(res.body).not.toMatch(/DDB internals/);
      });
    });

    describe('GET /billing/gift/purchases', () => {
      it('lists the caller’s own gifts', async () => {
        const { giftPurchases } = await import('../../../src/handlers/billing/handler.js');
        vi.mocked(listGiftPurchases).mockResolvedValueOnce([
          {
            stripeSessionId: 'cs_1',
            code: 'FG-0123-4567-89AB-CDEF',
            planId: 'garden',
            months: 3,
            purchasedAt: '2026-09-13T12:00:00.000Z',
            redeemBy: '2027-09-13T12:00:00.000Z',
            status: 'unredeemed',
            redeemedAt: null,
            giftEndsAt: null,
          },
        ]);
        const res = (await giftPurchases(
          buildEvent({ httpMethod: 'GET' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body).purchases).toHaveLength(1);
        expect(listGiftPurchases).toHaveBeenCalledWith('user-1');
      });

      it('answers a failed read with a 502, never an empty list', async () => {
        const { giftPurchases } = await import('../../../src/handlers/billing/handler.js');
        vi.mocked(listGiftPurchases).mockRejectedValueOnce(new Error('throttled'));
        const res = (await giftPurchases(
          buildEvent({ httpMethod: 'GET' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(502);
        expect(res.body).not.toContain('"purchases"');
      });

      it('does not require a household — a gift-only buyer can still read the codes they paid for', async () => {
        const { giftPurchases } = await import('../../../src/handlers/billing/handler.js');
        vi.mocked(listGiftPurchases).mockResolvedValueOnce([]);
        const res = (await giftPurchases(
          buildEvent({
            httpMethod: 'GET',
            requestContext: {
              authorizer: { claims: { sub: 'user-2', email: 'giver@example.com' } },
            } as APIGatewayProxyEvent['requestContext'],
          }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;
        expect(res.statusCode).toBe(200);
        expect(listGiftPurchases).toHaveBeenCalledWith('user-2');
      });
    });
  });

  describe('portal', () => {
    it('returns 503 when billing-portal access is paused', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { portal } = await import('../../../src/handlers/billing/handler.js');
      const error = new Error('Payment activity is disabled') as Error & { code?: string };
      error.code = 'PAYMENTS_DISABLED';
      vi.mocked(billing.createPortalSession).mockRejectedValueOnce(error);

      const res = (await portal(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(503);
      expect(JSON.parse(res.body).message).toMatch(/billing access is currently paused/i);
    });

    it('returns the Stripe portal URL', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { portal } = await import('../../../src/handlers/billing/handler.js');

      vi.mocked(billing.createPortalSession).mockResolvedValueOnce({
        url: 'https://billing.stripe.test/portal_abc',
      });

      const res = (await portal(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ url: 'https://billing.stripe.test/portal_abc' });
      expect(billing.createPortalSession).toHaveBeenCalledWith(
        'hh-1',
        expect.stringContaining('/settings/billing')
      );
    });

    it('translates service errors (no customer on file) to 400', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { portal } = await import('../../../src/handlers/billing/handler.js');

      vi.mocked(billing.createPortalSession).mockRejectedValueOnce(
        new Error('No Stripe customer on file for this household')
      );

      const res = (await portal(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(400);
      expect(res.body).toMatch(/no stripe customer/i);
    });
  });

  describe('webhook', () => {
    it('returns 400 when the Stripe-Signature header is missing', async () => {
      const { webhook } = await import('../../../src/handlers/billing/handler.js');

      const res = (await webhook(
        buildEvent({
          body: '{"id":"evt_1"}',
          headers: { 'content-type': 'application/json' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(400);
      expect(res.body).toMatch(/missing stripe signature/i);
    });

    it('returns 500 when STRIPE_WEBHOOK_SECRET is not configured', async () => {
      delete process.env.STRIPE_WEBHOOK_SECRET;
      const { webhook } = await import('../../../src/handlers/billing/handler.js');

      const res = (await webhook(
        buildEvent({
          body: '{"id":"evt_1"}',
          headers: { 'stripe-signature': 't=1,v1=sig' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      // 5xx responses go through middy's httpErrorHandler with `expose: false`,
      // so the message is intentionally suppressed (no internal leak). Only
      // assert the status code — body is undefined.
      expect(res.statusCode).toBe(500);
    });

    it('returns 400 when Stripe signature verification fails', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { webhook } = await import('../../../src/handlers/billing/handler.js');

      // getStripe() is mocked; emulate its webhooks.constructEvent surface
      // throwing the canonical SignatureVerificationError shape.
      vi.mocked(billing.getStripe).mockReturnValueOnce({
        webhooks: {
          constructEvent: vi.fn(() => {
            throw new Error('No signatures found matching the expected signature');
          }),
        },
      } as unknown as ReturnType<typeof billing.getStripe>);

      const res = (await webhook(
        buildEvent({
          body: '{"id":"evt_1"}',
          headers: { 'stripe-signature': 't=1,v1=badsig' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(400);
      expect(res.body).toMatch(/webhook signature failed/i);
    });

    it('verifies + applies the Stripe event on success', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { webhook } = await import('../../../src/handlers/billing/handler.js');

      const fakeEvent = { id: 'evt_1', type: 'checkout.session.completed' };
      const constructEvent = vi.fn(() => fakeEvent);
      vi.mocked(billing.getStripe).mockReturnValueOnce({
        webhooks: { constructEvent },
      } as unknown as ReturnType<typeof billing.getStripe>);
      vi.mocked(billing.applyStripeEvent).mockResolvedValueOnce(undefined);

      const res = (await webhook(
        buildEvent({
          body: '{"id":"evt_1","type":"checkout.session.completed"}',
          headers: { 'stripe-signature': 't=1,v1=goodsig' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ received: true });
      expect(constructEvent).toHaveBeenCalledWith(
        '{"id":"evt_1","type":"checkout.session.completed"}',
        't=1,v1=goodsig',
        'whsec_test'
      );
      expect(billing.applyStripeEvent).toHaveBeenCalledWith(fakeEvent);
    });

    /**
     * THE FAILURE CONTRACT.
     *
     * When the entitlement write fails, the webhook must answer 5xx. A 200
     * tells Stripe the event was handled: it stops retrying and deletes it
     * from the delivery queue. The customer's card has already been charged.
     * Nothing else in the system re-derives entitlement from Stripe, so that
     * household is a paying customer with a free-tier row, permanently, and
     * the only trace is a log line.
     *
     * The handler already behaves correctly — it simply lets the error
     * propagate. Nothing pinned that, so any future `try { … } catch { return
     * 200 }` "fix for noisy webhook errors" would look like an improvement and
     * silently destroy the retry guarantee. That is what these tests exist to
     * stop.
     */
    it('returns 500 (never 200) when applying the entitlement write fails', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { webhook } = await import('../../../src/handlers/billing/handler.js');

      const fakeEvent = { id: 'evt_fail', type: 'checkout.session.completed' };
      vi.mocked(billing.getStripe).mockReturnValueOnce({
        webhooks: { constructEvent: vi.fn(() => fakeEvent) },
      } as unknown as ReturnType<typeof billing.getStripe>);
      vi.mocked(billing.applyStripeEvent).mockRejectedValueOnce(
        new Error('DynamoDB ProvisionedThroughputExceededException')
      );

      const res = (await webhook(
        buildEvent({
          body: '{"id":"evt_fail","type":"checkout.session.completed"}',
          headers: { 'stripe-signature': 't=1,v1=goodsig' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(500);
      expect(res.statusCode).toBeGreaterThanOrEqual(500);
      // A 200 here would end Stripe's retries. Assert the acknowledgement
      // body is absent too, so a handler that returns 200 with a different
      // shape cannot slip through the status assertion alone.
      expect(res.body).not.toContain('received');
      expect(billing.applyStripeEvent).toHaveBeenCalledWith(fakeEvent);
    });

    it.each([
      ['a DynamoDB conditional failure', 'ConditionalCheckFailedException'],
      ['a plain runtime error', 'Cannot read properties of undefined'],
      ['a Stripe SDK error', 'StripeConnectionError: connection aborted'],
    ])('returns 5xx, not 200, for %s from applyStripeEvent', async (_label, message) => {
      const billing = await import('../../../src/services/billing.js');
      const { webhook } = await import('../../../src/handlers/billing/handler.js');

      vi.mocked(billing.getStripe).mockReturnValueOnce({
        webhooks: { constructEvent: vi.fn(() => ({ id: 'evt_x', type: 'x' })) },
      } as unknown as ReturnType<typeof billing.getStripe>);
      vi.mocked(billing.applyStripeEvent).mockRejectedValueOnce(new Error(message));

      const res = (await webhook(
        buildEvent({
          body: '{"id":"evt_x"}',
          headers: { 'stripe-signature': 't=1,v1=goodsig' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBeGreaterThanOrEqual(500);
      expect(res.body).not.toContain('received');
    });

    it('does not leak the internal failure message to the Stripe response body', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { webhook } = await import('../../../src/handlers/billing/handler.js');

      vi.mocked(billing.getStripe).mockReturnValueOnce({
        webhooks: { constructEvent: vi.fn(() => ({ id: 'evt_leak', type: 'x' })) },
      } as unknown as ReturnType<typeof billing.getStripe>);
      vi.mocked(billing.applyStripeEvent).mockRejectedValueOnce(
        new Error('table family-greenhouse-production-main is throttled')
      );

      const res = (await webhook(
        buildEvent({
          body: '{"id":"evt_leak"}',
          headers: { 'stripe-signature': 't=1,v1=goodsig' },
        }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(500);
      expect(res.body ?? '').not.toContain('family-greenhouse-production-main');
    });
  });

  describe('GET /billing/me — meters show the caps that are actually enforced', () => {
    it.each(['unpaid', 'incomplete', 'incomplete_expired'])(
      'reports Seedling caps for a %s household still sitting on a paid planId',
      async (status) => {
        const billing = await import('../../../src/services/billing.js');
        const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
        vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
          planId: 'greenhouse',
          status,
        });
        vi.mocked(getHouseholdCounters).mockResolvedValueOnce({ plantCount: 42, memberCount: 3 });

        const res = (await getCurrentSubscription(
          buildEvent({ httpMethod: 'GET' }),
          ctx,
          () => {}
        )) as APIGatewayProxyResult;

        const body = JSON.parse(res.body);
        // planId stays truthful — it is the plan they are ON. The caps are
        // what they may currently USE, and those must match POST /plants.
        expect(body.planId).toBe('greenhouse');
        expect(body.usageDetail.maxPlants).toBe(8);
        expect(body.usageDetail.maxMembers).toBeNull(); // no member cap on Seedling (ADR 0050)
      }
    );

    it('keeps full paid caps while Stripe retries a failed payment (past_due, #593)', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'greenhouse',
        status: 'past_due',
      });
      vi.mocked(getHouseholdCounters).mockResolvedValueOnce({ plantCount: 42, memberCount: 3 });

      const res = (await getCurrentSubscription(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      const body = JSON.parse(res.body);
      // The status is still reported, so the app can say the payment failed,
      // but the caps are the plan's — nothing is taken until Stripe gives up.
      expect(body.status).toBe('past_due');
      expect(body.usageDetail.maxPlants).toBe(5000);
    });

    it('keeps full paid caps while the subscription is active or trialing', async () => {
      const billing = await import('../../../src/services/billing.js');
      const { getCurrentSubscription } = await import('../../../src/handlers/billing/handler.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'greenhouse',
        status: 'trialing',
      });
      vi.mocked(getHouseholdCounters).mockResolvedValueOnce({ plantCount: 42, memberCount: 3 });

      const res = (await getCurrentSubscription(
        buildEvent({ httpMethod: 'GET' }),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;

      expect(JSON.parse(res.body).usageDetail.maxPlants).toBe(5000);
    });
  });
});
