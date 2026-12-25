import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';

vi.mock('../../../src/services/plantIdentification.js');
vi.mock('../../../src/services/identifyBudget.js');
vi.mock('../../../src/services/billing.js', () => ({
  getHouseholdSubscription: vi.fn(),
}));

import * as identifyBudget from '../../../src/services/identifyBudget.js';
import * as billing from '../../../src/services/billing.js';

// Identify doesn't require a household, so claims omit custom:household_id —
// that also keeps authMiddleware from hitting the membership table.
function buildEvent(overrides: Partial<APIGatewayProxyEvent> = {}): APIGatewayProxyEvent {
  return {
    body: JSON.stringify({ image: 'A'.repeat(100) }),
    headers: { 'content-type': 'application/json' },
    httpMethod: 'POST',
    isBase64Encoded: false,
    multiValueHeaders: {},
    multiValueQueryStringParameters: null,
    path: '/plants/identify',
    pathParameters: null,
    queryStringParameters: null,
    requestContext: {
      authorizer: {
        claims: { sub: 'user-1', email: 'a@b.com' },
      },
      identity: { sourceIp: '127.0.0.1' },
    } as APIGatewayProxyEvent['requestContext'],
    resource: '/',
    stageVariables: null,
    ...overrides,
  };
}

const ctx = {} as Context;

describe('plants identify handler', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    const { __resetRateLimitForTests } = await import('../../../src/middleware/rateLimit.js');
    __resetRateLimitForTests();
    // Metering defaults: enforcement OFF (the beta posture), nothing used,
    // real per-plan allowances.
    vi.mocked(identifyBudget.meteringEnabled).mockReturnValue(false);
    vi.mocked(identifyBudget.getUsage).mockResolvedValue(0);
    vi.mocked(identifyBudget.incrementUsage).mockResolvedValue(1);
    vi.mocked(identifyBudget.reserveUsage).mockResolvedValue(1);
    vi.mocked(identifyBudget.reserveIdentification).mockResolvedValue({
      used: 1,
      source: 'allowance',
    });
    delete process.env.PAYMENTS_ENABLED;
    delete process.env.WEB_SALES_PAUSED;
    delete process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP;
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    vi.mocked(plantIdentification.isPlantIdentificationConfigured).mockReturnValue(true);
    vi.mocked(identifyBudget.allowanceForPlan).mockImplementation(
      (planId) => ({ seedling: 1, garden: 0, greenhouse: 100 })[planId]
    );
  });

  it('returns suggestions on success', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({
      configured: true,
      suggestions: [
        { scientificName: 'Monstera deliciosa', commonName: 'Monstera', probability: 0.95 },
      ],
    });
    const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).suggestions).toHaveLength(1);
  });

  it('passes the confidence floor and the low-confidence verdict through to the client (#344)', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({
      configured: true,
      suggestions: [
        {
          scientificName: 'Peperomia obtusifolia',
          commonName: 'Baby rubber plant',
          probability: 0.18,
        },
      ],
      confidenceFloor: 0.3,
      lowConfidence: true,
    });
    const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.lowConfidence).toBe(true);
    expect(body.confidenceFloor).toBe(0.3);
    // Demoted, never filtered: the weak candidate still reaches the client, so
    // an empty list keeps meaning only "nothing came back".
    expect(body.suggestions).toHaveLength(1);
  });

  it('accepts a schema-in-spec image close to the 350,000-char cap (regression: bodySizeGuard used to reject these with a 413 before the schema ever ran)', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({
      configured: true,
      suggestions: [],
    });
    const res = (await identify(
      buildEvent({ body: JSON.stringify({ image: 'A'.repeat(340_000) }) }),
      ctx,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
  });

  it('always returns usage info ({used, allowance, meteringEnabled}) and meters successful calls', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({
      configured: true,
      suggestions: [],
    });
    const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).usage).toEqual({ used: 1, allowance: 1, meteringEnabled: false });
    // No household claim → personal bucket on the free-tier allowance, and no
    // subscription lookup at all.
    expect(identifyBudget.incrementUsage).toHaveBeenCalledWith('user:user-1');
    expect(billing.getHouseholdSubscription).not.toHaveBeenCalled();
  });

  it('logs the accounted cost of a configured identification (cost accounting, never gating) and nothing for the free fallback', async () => {
    const { logger } = await import('../../../src/utils/logger.js');
    const { PLANT_ID_USD_PER_CREDIT } = await import('../../../src/config/upstreamCosts.js');
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    const info = vi.spyOn(logger, 'info');
    const costLogs = () =>
      (info.mock.calls as unknown[][]).filter((call) => call[1] === 'plant_id_identify');

    vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({
      configured: true,
      suggestions: [],
    });
    const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(costLogs()).toHaveLength(1);
    // One credit at the recorded Tier A price (€0.05 × 1.17 USD/EUR). The
    // response itself carries no cost field — this is telemetry only.
    expect(costLogs()[0][0]).toMatchObject({
      bucketId: 'user:user-1',
      planId: 'seedling',
      credits: 1,
      costUsd: PLANT_ID_USD_PER_CREDIT,
    });
    expect(PLANT_ID_USD_PER_CREDIT).toBe(0.0585);
    expect(JSON.parse(res.body)).not.toHaveProperty('costUsd');

    info.mockClear();
    vi.mocked(plantIdentification.isPlantIdentificationConfigured).mockReturnValue(false);
    vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({ configured: false });
    await identify(buildEvent(), ctx, () => {});
    expect(costLogs()).toHaveLength(0);
    info.mockRestore();
  });

  it('does NOT meter a not-configured fallback (no Plant.id credit was spent)', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({ configured: false });
    vi.mocked(plantIdentification.isPlantIdentificationConfigured).mockReturnValueOnce(false);
    const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(identifyBudget.incrementUsage).not.toHaveBeenCalled();
    expect(JSON.parse(res.body).usage).toEqual({ used: 0, allowance: 1, meteringEnabled: false });
  });

  it('a failed budget READ is published as unknown, not as "0 used this month"', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    // getUsage now answers `null` when DynamoDB would not tell it anything.
    vi.mocked(identifyBudget.getUsage).mockResolvedValue(null);
    vi.mocked(identifyBudget.incrementUsage).mockResolvedValue(null);
    vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({ configured: false });
    vi.mocked(plantIdentification.isPlantIdentificationConfigured).mockReturnValueOnce(false);

    const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(200);
    // Still fails open — the identification itself succeeded. But the caller
    // is told the total is unknown rather than being handed a confident zero.
    expect(JSON.parse(res.body).usage).toEqual({
      used: null,
      allowance: 1,
      meteringEnabled: false,
    });
  });

  it('a failed budget INCREMENT is unknown, not an unverified used+1 estimate', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    vi.mocked(identifyBudget.getUsage).mockResolvedValue(4);
    // The ADD never landed, so the stored total is still 4 — publishing 5
    // reported a number that is wrong in exactly the case that produced it.
    vi.mocked(identifyBudget.incrementUsage).mockResolvedValue(null);
    vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({
      configured: true,
      suggestions: [],
    });

    const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).usage.used).toBeNull();
  });

  it('enforces the allowance with a 402 (plan name + upgrade pointer) ONLY when metering is enabled', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    vi.mocked(identifyBudget.meteringEnabled).mockReturnValue(true);
    const exceeded = new identifyBudget.IdentifyBudgetExceededError();
    // Householdless caller: credits were not consulted (null), not zero.
    Object.assign(exceeded, { credits: null });
    vi.mocked(identifyBudget.reserveIdentification).mockRejectedValueOnce(exceeded);

    const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(402);
    const body = JSON.parse(res.body);
    expect(body.message).toMatch(/Seedling plan is limited to 1 plant identification per month/);
    expect(body.message).toMatch(/Upgrade to Greenhouse/);
    // A householdless caller has nowhere to hold a pack, so none is offered.
    expect(body.details).toEqual({
      code: 'IDENTIFY_BUDGET_EXHAUSTED',
      allowance: 1,
      planName: 'Seedling',
      topUpAvailable: false,
      credits: null,
      topUp: null,
    });
    // The paid upstream must never be hit for a blocked call.
    expect(plantIdentification.identifyPlant).not.toHaveBeenCalled();
  });

  function householdEvent() {
    return buildEvent({
      requestContext: {
        authorizer: {
          claims: { sub: 'user-1', email: 'a@b.com', 'custom:household_id': 'hh-1' },
        },
        identity: { sourceIp: '127.0.0.1' },
      } as APIGatewayProxyEvent['requestContext'],
    });
  }

  async function warmHousehold() {
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    const { __resetMembershipCacheForTests } = await import('../../../src/middleware/auth.js');
    __resetMembershipCacheForTests();
    setCachedMembership('user-1', 'hh-1', 'member');
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({ planId: 'garden' });
    vi.mocked(identifyBudget.meteringEnabled).mockReturnValue(true);
  }

  describe('the no-card Garden trial (ADR 0027)', () => {
    async function exhaustedFor(sub: Awaited<ReturnType<typeof billing.getHouseholdSubscription>>) {
      await warmHousehold();
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValue(sub);
      const { identify } = await import('../../../src/handlers/plants/identify.js');
      const exceeded = new identifyBudget.IdentifyBudgetExceededError();
      Object.assign(exceeded, { credits: { remaining: 0, expiresAt: null } });
      vi.mocked(identifyBudget.reserveIdentification).mockRejectedValueOnce(exceeded);
      const res = (await identify(householdEvent(), ctx, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(402);
      return JSON.parse(res.body) as { message: string };
    }

    it("meters a household on the no-card trial at Seedling's one identification a month, not Garden's", async () => {
      const body = await exhaustedFor({
        planId: 'seedling',
        noCardTrialEndsAt: '2999-01-01T00:00:00.000Z',
      });
      expect(identifyBudget.reserveIdentification).toHaveBeenCalledWith('hh-1', 1, 'hh-1');
      expect(body.message).toMatch(
        /During the no-card Garden trial, identifications use the free plan's allowance of 1 a month/
      );
      expect(body.message).not.toMatch(/Garden plan/);
    });

    it('meters a card-based Stripe Garden trial as Garden, whatever its row carries', async () => {
      const body = await exhaustedFor({
        planId: 'garden',
        status: 'trialing',
        stripeSubscriptionId: 'sub_synthetic_card_trial',
        noCardTrialEndsAt: '2999-01-01T00:00:00.000Z',
      });
      expect(identifyBudget.reserveIdentification).toHaveBeenCalledWith('hh-1', 0, 'hh-1');
      expect(body.message).toMatch(/^Identification is not included in Garden\./);
    });
  });

  it('offers the top-up pack in the 402 when the household can actually buy one (ADR 0019)', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    await warmHousehold();
    process.env.PAYMENTS_ENABLED = '1';
    process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    const exceeded = new identifyBudget.IdentifyBudgetExceededError();
    Object.assign(exceeded, { credits: { remaining: 0, expiresAt: null } });
    vi.mocked(identifyBudget.reserveIdentification).mockRejectedValueOnce(exceeded);

    const res = (await identify(householdEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(402);
    const body = JSON.parse(res.body);
    expect(body.message).toBe(
      'Identification is not included in Garden. Buy the 20-identification pack for $1.99, or upgrade to Greenhouse for a monthly allowance.'
    );
    expect(body.details).toEqual({
      code: 'IDENTIFY_BUDGET_EXHAUSTED',
      allowance: 0,
      planName: 'Garden',
      topUpAvailable: true,
      credits: { remaining: 0, expiresAt: null },
      topUp: { credits: 20, priceUsd: 1.99 },
    });
    expect(identifyBudget.reserveIdentification).toHaveBeenCalledWith('hh-1', 0, 'hh-1');
    expect(plantIdentification.identifyPlant).not.toHaveBeenCalled();
  });

  it('does NOT offer the pack when no top-up price is configured — the old message, no offer', async () => {
    await warmHousehold();
    process.env.PAYMENTS_ENABLED = '1';
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    const exceeded = new identifyBudget.IdentifyBudgetExceededError();
    Object.assign(exceeded, { credits: { remaining: 0, expiresAt: null } });
    vi.mocked(identifyBudget.reserveIdentification).mockRejectedValueOnce(exceeded);

    const res = (await identify(householdEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(402);
    const body = JSON.parse(res.body);
    expect(body.message).toBe(
      'Identification is not included in Garden. Upgrade to Greenhouse for a monthly allowance.'
    );
    expect(body.details).toEqual({
      code: 'IDENTIFY_BUDGET_EXHAUSTED',
      allowance: 0,
      planName: 'Garden',
      topUpAvailable: false,
      credits: { remaining: 0, expiresAt: null },
      topUp: null,
    });
  });

  it('does NOT offer the pack while payments are paused, even with a price configured', async () => {
    await warmHousehold();
    process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    const exceeded = new identifyBudget.IdentifyBudgetExceededError();
    Object.assign(exceeded, { credits: { remaining: 0, expiresAt: null } });
    vi.mocked(identifyBudget.reserveIdentification).mockRejectedValueOnce(exceeded);

    const res = (await identify(householdEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(402);
    expect(JSON.parse(res.body).details).toMatchObject({ topUpAvailable: false, topUp: null });
  });

  it('does NOT offer the pack while website sales are paused, with payments on and a price configured', async () => {
    await warmHousehold();
    process.env.PAYMENTS_ENABLED = '1';
    process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    const refuse = async () => {
      const exceeded = new identifyBudget.IdentifyBudgetExceededError();
      Object.assign(exceeded, { credits: { remaining: 0, expiresAt: null } });
      vi.mocked(identifyBudget.reserveIdentification).mockRejectedValueOnce(exceeded);
      const res = (await identify(householdEvent(), ctx, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(402);
      return JSON.parse(res.body) as { message: string; details: Record<string, unknown> };
    };

    process.env.WEB_SALES_PAUSED = '1';
    const paused = await refuse();
    expect(paused.details).toMatchObject({ topUpAvailable: false, topUp: null });
    // No pack and no price in the sentence either: the checkout would refuse.
    expect(paused.message).toBe(
      'Identification is not included in Garden. Upgrade to Greenhouse for a monthly allowance.'
    );
    expect(paused.message).not.toMatch(/\$|pack/);

    // Negative control: nothing else changes, and the pack is offered again.
    process.env.WEB_SALES_PAUSED = '0';
    const open = await refuse();
    expect(open.details).toMatchObject({
      topUpAvailable: true,
      topUp: { credits: 20, priceUsd: 1.99 },
    });
    expect(open.message).toMatch(/Buy the 20-identification pack for \$1\.99/);
  });

  it('publishes which pool paid and the balance left after a credit spend', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    await warmHousehold();
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    vi.mocked(identifyBudget.reserveIdentification).mockResolvedValueOnce({
      used: 0,
      source: 'credit',
      credits: { remaining: 19, expiresAt: '2027-09-03T12:00:00.000Z' },
    });
    vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({
      configured: true,
      suggestions: [],
    });

    const res = (await identify(householdEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).usage).toEqual({
      used: 0,
      allowance: 0,
      meteringEnabled: true,
      source: 'credit',
      credits: { remaining: 19, expiresAt: '2027-09-03T12:00:00.000Z' },
    });
  });

  describe('the iPhone app never spends a top-up credit (ADR 0044)', () => {
    function iphoneHouseholdEvent(useTopUpCredits: unknown) {
      const event = householdEvent();
      event.body = JSON.stringify({ image: 'A'.repeat(100), useTopUpCredits });
      return event;
    }

    it('reserves against the plan allowance only: no household is handed over to hold credits', async () => {
      const plantIdentification = await import('../../../src/services/plantIdentification.js');
      await warmHousehold();
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({ planId: 'greenhouse' });
      const { identify } = await import('../../../src/handlers/plants/identify.js');
      vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({
        configured: true,
        suggestions: [],
      });

      const res = (await identify(
        iphoneHouseholdEvent(false),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(200);
      // Same bucket and allowance as the website; only the credit holder is gone.
      expect(identifyBudget.reserveIdentification).toHaveBeenCalledWith('hh-1', 100, null);
    });

    it('refuses without consulting or offering a pack, even where the website would offer one', async () => {
      const plantIdentification = await import('../../../src/services/plantIdentification.js');
      await warmHousehold();
      process.env.PAYMENTS_ENABLED = '1';
      process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      const { identify } = await import('../../../src/handlers/plants/identify.js');
      // With no household to draw on, reserveIdentification refuses with
      // credits null: not consulted, not zero.
      const exceeded = new identifyBudget.IdentifyBudgetExceededError();
      Object.assign(exceeded, { credits: null });
      vi.mocked(identifyBudget.reserveIdentification).mockRejectedValueOnce(exceeded);

      const res = (await identify(
        iphoneHouseholdEvent(false),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(402);
      const body = JSON.parse(res.body);
      expect(identifyBudget.reserveIdentification).toHaveBeenCalledWith('hh-1', 0, null);
      expect(body.message).toBe(
        'Identification is not included in Garden. Upgrade to Greenhouse for a monthly allowance.'
      );
      expect(body.details).toEqual({
        code: 'IDENTIFY_BUDGET_EXHAUSTED',
        allowance: 0,
        planName: 'Garden',
        topUpAvailable: false,
        credits: null,
        topUp: null,
      });
      expect(plantIdentification.identifyPlant).not.toHaveBeenCalled();
    });

    it('keeps spending credits when the field is absent or true (the website and older builds)', async () => {
      await warmHousehold();
      const { identify } = await import('../../../src/handlers/plants/identify.js');
      const plantIdentification = await import('../../../src/services/plantIdentification.js');
      vi.mocked(plantIdentification.identifyPlant).mockResolvedValue({
        configured: true,
        suggestions: [],
      });

      await identify(householdEvent(), ctx, () => {});
      await identify(iphoneHouseholdEvent(true), ctx, () => {});
      expect(vi.mocked(identifyBudget.reserveIdentification).mock.calls).toEqual([
        ['hh-1', 0, 'hh-1'],
        ['hh-1', 0, 'hh-1'],
      ]);
    });

    it('rejects a field that is not a boolean, rather than guessing', async () => {
      await warmHousehold();
      const { identify } = await import('../../../src/handlers/plants/identify.js');
      const res = (await identify(
        iphoneHouseholdEvent('false'),
        ctx,
        () => {}
      )) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(400);
      expect(identifyBudget.reserveIdentification).not.toHaveBeenCalled();
    });
  });

  describe('the refusal says what is true of the plan (ADR 0042)', () => {
    it('sends an upgrade ask for identifications to Greenhouse, never to Garden', async () => {
      const { resolveTargetPlan } = await import('../../../src/models/upgradeFeatures.js');
      expect(resolveTargetPlan('identifications', 'seedling')).toBe('greenhouse');
      expect(resolveTargetPlan('identifications', 'garden')).toBe('greenhouse');
      expect(resolveTargetPlan('identifications', 'greenhouse')).toBeNull();
    });

    async function refusedOn(
      subscription: Record<string, unknown>,
      { pack }: { pack: boolean }
    ): Promise<{ message: string; details: Record<string, unknown> }> {
      await warmHousehold();
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValue(subscription as never);
      if (pack) {
        process.env.PAYMENTS_ENABLED = '1';
        process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
      }
      const { identify } = await import('../../../src/handlers/plants/identify.js');
      const exceeded = new identifyBudget.IdentifyBudgetExceededError();
      Object.assign(exceeded, { credits: { remaining: 0, expiresAt: null } });
      vi.mocked(identifyBudget.reserveIdentification).mockRejectedValueOnce(exceeded);
      const res = (await identify(householdEvent(), ctx, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(402);
      return JSON.parse(res.body);
    }

    it.each([{ pack: true }, { pack: false }])(
      'never tells Garden it has 0 to use up or that an allowance resets (%o)',
      async ({ pack }) => {
        const { message, details } = await refusedOn({ planId: 'garden' }, { pack });
        expect(message).toMatch(/^Identification is not included in Garden\./);
        expect(message).not.toMatch(/used up|limited to|resets|\b0\b|upgrade to garden/i);
        expect(details).toMatchObject({ allowance: 0, planName: 'Garden' });
      }
    );

    it('tells a Seedling household its allowance resets, and points upgrades at Greenhouse', async () => {
      const { message, details } = await refusedOn({ planId: 'seedling' }, { pack: true });
      expect(message).toBe(
        "Your Seedling plan's 1 plant identification for this month is used up. Your allowance resets at the start of next month. Buy a top-up pack of 20 identifications, or upgrade to Greenhouse for a higher monthly allowance."
      );
      expect(message).not.toMatch(/Garden/);
      expect(details).toMatchObject({ allowance: 1, planName: 'Seedling' });
    });

    it('tells a Seedling household with no pack on sale the same reset, and Greenhouse', async () => {
      const { message } = await refusedOn({ planId: 'seedling' }, { pack: false });
      expect(message).toBe(
        'Your Seedling plan is limited to 1 plant identification per month. Your allowance resets at the start of next month. Upgrade to Greenhouse for a higher monthly allowance.'
      );
    });

    it('does not tell a no-card trial that a paid plan means more, since Garden has none', async () => {
      const { message, details } = await refusedOn(
        { planId: 'seedling', noCardTrialEndsAt: '2999-01-01T00:00:00.000Z' },
        { pack: false }
      );
      expect(message).toMatch(/resets at the start of next month/);
      expect(message).toMatch(/Upgrade to Greenhouse for a higher monthly allowance\.$/);
      expect(message).not.toMatch(/choose a paid plan/i);
      expect(details).toMatchObject({ allowance: 1 });
    });

    it('offers Greenhouse no upgrade, because no plan is above it', async () => {
      const { message } = await refusedOn({ planId: 'greenhouse' }, { pack: true });
      expect(message).toBe(
        "Your Greenhouse plan's 100 plant identifications for this month are used up. Your allowance resets at the start of next month. Buy a top-up pack of 20 identifications."
      );
    });

    it('lets a Garden household with pack credits left identify, with no refusal', async () => {
      const plantIdentification = await import('../../../src/services/plantIdentification.js');
      await warmHousehold();
      const { identify } = await import('../../../src/handlers/plants/identify.js');
      vi.mocked(identifyBudget.reserveIdentification).mockResolvedValueOnce({
        used: 0,
        source: 'credit',
        credits: { remaining: 12, expiresAt: '2027-09-03T12:00:00.000Z' },
      });
      vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({
        configured: true,
        suggestions: [],
      });
      const res = (await identify(householdEvent(), ctx, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(200);
      expect(identifyBudget.reserveIdentification).toHaveBeenCalledWith('hh-1', 0, 'hh-1');
      expect(JSON.parse(res.body).usage).toMatchObject({
        allowance: 0,
        source: 'credit',
        credits: { remaining: 12 },
      });
    });
  });

  it('with metering DISABLED (the beta default) an over-allowance household still identifies', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    vi.mocked(identifyBudget.meteringEnabled).mockReturnValue(false);
    vi.mocked(identifyBudget.getUsage).mockResolvedValue(50); // way past every allowance
    vi.mocked(identifyBudget.incrementUsage).mockResolvedValue(51);
    vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({
      configured: true,
      suggestions: [],
    });
    const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).usage).toEqual({
      used: 51,
      allowance: 1,
      meteringEnabled: false,
    });
  });

  it('fails closed before the paid upstream when the enforced reservation cannot be recorded', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    vi.mocked(identifyBudget.meteringEnabled).mockReturnValue(true);
    vi.mocked(identifyBudget.reserveIdentification).mockRejectedValueOnce(
      new Error('DynamoDB unavailable')
    );

    const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(503);
    expect(res.body).toMatch(/temporarily unavailable/i);
    expect(plantIdentification.identifyPlant).not.toHaveBeenCalled();
  });

  it('applies the per-plan allowance from the household subscription (greenhouse → 100)', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    const { __resetMembershipCacheForTests } = await import('../../../src/middleware/auth.js');
    __resetMembershipCacheForTests();
    setCachedMembership('user-1', 'hh-1', 'member');
    const { identify } = await import('../../../src/handlers/plants/identify.js');

    vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({ planId: 'greenhouse' });
    vi.mocked(identifyBudget.meteringEnabled).mockReturnValue(true);
    vi.mocked(identifyBudget.reserveIdentification).mockResolvedValue({
      used: 6,
      source: 'allowance',
    });
    vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({
      configured: true,
      suggestions: [],
    });

    const event = buildEvent({
      requestContext: {
        authorizer: {
          claims: { sub: 'user-1', email: 'a@b.com', 'custom:household_id': 'hh-1' },
        },
        identity: { sourceIp: '127.0.0.1' },
      } as APIGatewayProxyEvent['requestContext'],
    });
    const res = (await identify(event, ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    // On the allowance path nothing is claimed about credits: no `credits`
    // key at all, rather than a 0 that was never read.
    expect(JSON.parse(res.body).usage).toEqual({
      used: 6,
      allowance: 100,
      meteringEnabled: true,
      source: 'allowance',
    });
    // Household callers meter on the household bucket, not the user, and
    // the household id is what lets a top-up credit be found.
    expect(identifyBudget.reserveIdentification).toHaveBeenCalledWith('hh-1', 100, 'hh-1');
    expect(identifyBudget.getUsage).not.toHaveBeenCalled();
    expect(identifyBudget.incrementUsage).not.toHaveBeenCalled();
  });

  it.each(['unpaid', 'incomplete'])(
    'meters an %s Garden household on the SEEDLING allowance — Plant.id calls cost money',
    async (status) => {
      const plantIdentification = await import('../../../src/services/plantIdentification.js');
      const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
      const { __resetMembershipCacheForTests } = await import('../../../src/middleware/auth.js');
      __resetMembershipCacheForTests();
      setCachedMembership('user-1', 'hh-1', 'member');
      const { identify } = await import('../../../src/handlers/plants/identify.js');

      vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({
        planId: 'garden',
        status,
      });
      vi.mocked(identifyBudget.meteringEnabled).mockReturnValue(true);
      vi.mocked(identifyBudget.reserveIdentification).mockResolvedValue({
        used: 1,
        source: 'allowance',
      });
      vi.mocked(plantIdentification.identifyPlant).mockResolvedValueOnce({
        configured: true,
        suggestions: [],
      });

      const event = buildEvent({
        requestContext: {
          authorizer: {
            claims: { sub: 'user-1', email: 'a@b.com', 'custom:household_id': 'hh-1' },
          },
          identity: { sourceIp: '127.0.0.1' },
        } as APIGatewayProxyEvent['requestContext'],
      });
      await identify(event, ctx, () => {});
      // Seedling's allowance is 1 (ADR 0012 decision 2), not Garden's:
      // the reservation the paid call is made against is the one entitlement
      // resolves to.
      expect(identifyBudget.reserveIdentification).toHaveBeenCalledWith('hh-1', 1, 'hh-1');
    }
  );

  it('surfaces an upstream failure as an exposed 502 that does not quote the thrown error', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    // A thrown message with the shape of internal detail: a host, a port, and
    // a deployment-specific string. Whatever the upstream client or the SDK
    // puts in here is written for an operator, not for a plant-care user.
    vi.mocked(plantIdentification.identifyPlant).mockRejectedValueOnce(
      new Error('connect ECONNREFUSED 10.0.3.17:443 (fg-prod-identify-egress)')
    );
    const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(502);
    // Exposed, so the frontend can say the identification failed...
    expect(res.body).toMatch(/Plant identification is temporarily unavailable/);
    // ...but the thrown string itself never reaches the client.
    expect(res.body).not.toMatch(/ECONNREFUSED|10\.0\.3\.17|fg-prod-identify-egress/);
    // A failed call consumed nothing and must not be metered.
    expect(identifyBudget.incrementUsage).not.toHaveBeenCalled();
  });

  it('rate limits the metered endpoint at 10/min per user', async () => {
    const plantIdentification = await import('../../../src/services/plantIdentification.js');
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    vi.mocked(plantIdentification.identifyPlant).mockResolvedValue({
      configured: true,
      suggestions: [],
    });
    for (let i = 0; i < 10; i++) {
      const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(200);
    }
    const res = (await identify(buildEvent(), ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(429);
    // The 11th call must never reach the paid upstream.
    expect(plantIdentification.identifyPlant).toHaveBeenCalledTimes(10);
  });

  it('still requires authentication', async () => {
    const { identify } = await import('../../../src/handlers/plants/identify.js');
    const event = buildEvent();
    delete (event.requestContext as { authorizer?: unknown }).authorizer;
    const res = (await identify(event, ctx, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(401);
  });
});
