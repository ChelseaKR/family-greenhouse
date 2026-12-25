import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { sessionsCreate, pricesRetrieve } = vi.hoisted(() => ({
  sessionsCreate: vi.fn(),
  pricesRetrieve: vi.fn(),
}));
vi.mock('stripe', () => ({
  default: vi.fn(function () {
    return {
      checkout: { sessions: { create: sessionsCreate } },
      prices: { retrieve: pricesRetrieve },
    };
  }),
}));

/**
 * What Stripe reports for a correctly configured top-up price: $1.99, USD,
 * one-time. `createIdentifyTopUpCheckoutSession` reconciles the price it is
 * about to charge before minting a Session, so every test that reaches Stripe
 * needs the catalog to agree — which is the point. A test that stops agreeing
 * is a test that just caught a mispriced pack.
 */
const CATALOG_TOP_UP_PRICE = {
  id: 'price_topup',
  unit_amount: 199,
  currency: 'usd',
  active: true,
  recurring: null,
};

vi.mock('@aws-sdk/lib-dynamodb', () => ({
  PutCommand: vi.fn(function (input) {
    return { input, kind: 'Put' };
  }),
  GetCommand: vi.fn(function (input) {
    return { input, kind: 'Get' };
  }),
  QueryCommand: vi.fn(function (input) {
    return { input, kind: 'Query' };
  }),
  DeleteCommand: vi.fn(function (input) {
    return { input, kind: 'Delete' };
  }),
  UpdateCommand: vi.fn(function (input) {
    return { input, kind: 'Update' };
  }),
}));
vi.mock('../../../src/utils/dynamodb.js', () => ({
  dynamodb: { send: vi.fn() },
  TABLE_NAME: 'test-table',
}));

// Same runtime-gate stand-in the billing service tests use.
vi.mock('../../../src/config/commercialStatus.js', () => {
  const gate = () => {
    if (process.env.PAYMENTS_ENABLED !== '1') {
      const error = new Error('Payment activity is disabled') as Error & { code?: string };
      error.code = 'PAYMENTS_DISABLED';
      throw error;
    }
  };
  // The pause on website sales has its own suite, against the real switch:
  // webSalesPause.test.ts.
  return { assertPaymentActivityAllowed: gate, assertWebSalesAllowed: gate };
});

import { dynamodb } from '../../../src/utils/dynamodb.js';

const ARGS = {
  householdId: 'hh-1',
  customerEmail: 'a@b.test',
  successUrl: 's',
  cancelUrl: 'c',
};

describe('createIdentifyTopUpCheckoutSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PAYMENTS_ENABLED = '1';
    process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
    process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_topup';
    // The pack buys identifications; the process selling it must hold the
    // vendor key those identifications are made with.
    process.env.PLANT_ID_API_KEY = 'plant-key';
    pricesRetrieve.mockResolvedValue(CATALOG_TOP_UP_PRICE);
    sessionsCreate.mockResolvedValue({ url: 'https://checkout.stripe.test/topup' });
  });
  afterEach(() => {
    delete process.env.PAYMENTS_ENABLED;
    delete process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP;
    delete process.env.STRIPE_AUTOMATIC_TAX_ENABLED;
    delete process.env.PLANT_ID_API_KEY;
  });

  it('refuses with IDENTIFICATION_NOT_CONFIGURED when the vendor key is absent — priced and payable is not sellable', async () => {
    // A pack sold here would be a real $1.99 charge for twenty
    // identifications POST /plants/identify would never make: it answers
    // "not configured" and consumes nothing. Refused before the household
    // read, the price reconciliation, and Stripe.
    delete process.env.PLANT_ID_API_KEY;
    const { createIdentifyTopUpCheckoutSession, IDENTIFICATION_NOT_CONFIGURED } =
      await import('../../../src/services/identifyTopUp.js');
    await expect(createIdentifyTopUpCheckoutSession(ARGS)).rejects.toThrow(
      new RegExp(`^${IDENTIFICATION_NOT_CONFIGURED}`)
    );
    expect(dynamodb.send).not.toHaveBeenCalled();
    expect(pricesRetrieve).not.toHaveBeenCalled();
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('fails closed on the payments gate before configuration, DynamoDB, or Stripe', async () => {
    delete process.env.PAYMENTS_ENABLED;
    const { createIdentifyTopUpCheckoutSession } =
      await import('../../../src/services/identifyTopUp.js');
    await expect(createIdentifyTopUpCheckoutSession(ARGS)).rejects.toMatchObject({
      code: 'PAYMENTS_DISABLED',
    });
    expect(dynamodb.send).not.toHaveBeenCalled();
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it.each([undefined, '', '  '])(
    'refuses with TOP_UP_NOT_CONFIGURED when the price env is %j — no fallback price, no Stripe call',
    async (value) => {
      if (value === undefined) delete process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP;
      else process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = value;
      const { createIdentifyTopUpCheckoutSession, TOP_UP_NOT_CONFIGURED } =
        await import('../../../src/services/identifyTopUp.js');
      await expect(createIdentifyTopUpCheckoutSession(ARGS)).rejects.toThrow(
        new RegExp(`^${TOP_UP_NOT_CONFIGURED}`)
      );
      expect(dynamodb.send).not.toHaveBeenCalled();
      expect(pricesRetrieve).not.toHaveBeenCalled();
      expect(sessionsCreate).not.toHaveBeenCalled();
    }
  );

  it('opens a one-time (mode=payment) session for the configured price with the top-up marker stamped', async () => {
    // getHouseholdSubscription → no existing customer.
    vi.mocked(dynamodb.send).mockResolvedValueOnce({ Item: undefined } as never);
    const { createIdentifyTopUpCheckoutSession } =
      await import('../../../src/services/identifyTopUp.js');
    const result = await createIdentifyTopUpCheckoutSession(ARGS);
    expect(result).toEqual({ url: 'https://checkout.stripe.test/topup' });
    expect(sessionsCreate).toHaveBeenCalledTimes(1);
    const params = sessionsCreate.mock.calls[0][0];
    expect(params).toMatchObject({
      mode: 'payment',
      customer_email: 'a@b.test',
      line_items: [{ price: 'price_topup', quantity: 1 }],
      success_url: 's',
      cancel_url: 'c',
      client_reference_id: 'hh-1',
      metadata: {
        householdId: 'hh-1',
        purchase: 'identify_top_up',
        packId: 'identify-20',
        credits: '20',
      },
      automatic_tax: { enabled: false },
    });
    // Not a plan, not a cadence, not a subscription.
    expect(params.metadata).not.toHaveProperty('planId');
    expect(params.metadata).not.toHaveProperty('interval');
    expect(params).not.toHaveProperty('subscription_data');
    expect(params.customer).toBeUndefined();
    // No limit of its own, so Stripe's 24-hour default applies: a page opened
    // just before website sales pause can still be paid the next day.
    // docs/COMMERCIAL-STATUS.md gives the owner that number.
    expect(params).not.toHaveProperty('expires_at');
  });

  it('reuses the household Stripe customer when one exists', async () => {
    vi.mocked(dynamodb.send).mockResolvedValueOnce({
      Item: { planId: 'garden', stripeCustomerId: 'cus_1' },
    } as never);
    const { createIdentifyTopUpCheckoutSession } =
      await import('../../../src/services/identifyTopUp.js');
    await createIdentifyTopUpCheckoutSession(ARGS);
    expect(sessionsCreate.mock.calls[0][0]).toMatchObject({
      customer: 'cus_1',
      customer_update: { address: 'auto', name: 'auto' },
    });
    expect(sessionsCreate.mock.calls[0][0].customer_email).toBeUndefined();
  });

  it('forwards the per-click idempotency key to Stripe', async () => {
    vi.mocked(dynamodb.send).mockResolvedValueOnce({ Item: undefined } as never);
    const { createIdentifyTopUpCheckoutSession } =
      await import('../../../src/services/identifyTopUp.js');
    await createIdentifyTopUpCheckoutSession({ ...ARGS, idempotencyKey: 'top-up:hh-1:attempt-1' });
    expect(sessionsCreate).toHaveBeenCalledWith(expect.any(Object), {
      idempotencyKey: 'top-up:hh-1:attempt-1',
    });
  });

  it('enables automatic tax only when configured, on a product carrying the SaaS tax code', async () => {
    process.env.STRIPE_AUTOMATIC_TAX_ENABLED = '1';
    pricesRetrieve.mockResolvedValueOnce({
      ...CATALOG_TOP_UP_PRICE,
      product: { id: 'prod_pack', tax_code: 'txcd_10103000' },
    });
    vi.mocked(dynamodb.send).mockResolvedValueOnce({ Item: undefined } as never);
    const { createIdentifyTopUpCheckoutSession } =
      await import('../../../src/services/identifyTopUp.js');
    await createIdentifyTopUpCheckoutSession(ARGS);
    expect(sessionsCreate.mock.calls[0][0].automatic_tax).toEqual({ enabled: true });
  });

  it('with automatic tax on, refuses a pack whose product has no tax code', async () => {
    // The live "Identification pack" product carries none today; Stripe
    // would tax it under the account preset. That is a refusal once tax is on.
    process.env.STRIPE_AUTOMATIC_TAX_ENABLED = '1';
    pricesRetrieve.mockResolvedValueOnce({
      ...CATALOG_TOP_UP_PRICE,
      product: { id: 'prod_pack', tax_code: null },
    });
    vi.mocked(dynamodb.send).mockResolvedValueOnce({ Item: undefined } as never);
    const { createIdentifyTopUpCheckoutSession } =
      await import('../../../src/services/identifyTopUp.js');
    await expect(createIdentifyTopUpCheckoutSession(ARGS)).rejects.toThrow(/carries no tax code/);
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('throws when Stripe returns no URL', async () => {
    vi.mocked(dynamodb.send).mockResolvedValueOnce({ Item: undefined } as never);
    sessionsCreate.mockResolvedValueOnce({ url: null });
    const { createIdentifyTopUpCheckoutSession } =
      await import('../../../src/services/identifyTopUp.js');
    await expect(createIdentifyTopUpCheckoutSession(ARGS)).rejects.toThrow(/checkout URL/);
  });

  /**
   * The pack is sold at $1.99 and grants twenty identifications, but the
   * webhook reads the credit count from the METADATA stamped below, never
   * from what Stripe charged. So a wrong or transposed `price_…` in tfvars
   * bills whatever that price bills and STILL hands over twenty
   * identifications: the amount charged and the value delivered never meet.
   * `stripe_price_ids_are_live` cannot see it either — a price id encodes
   * neither the amount nor whether it recurs.
   */
  describe('reconciles the price against the catalog before charging', () => {
    it('retrieves the configured price BEFORE the Session is created', async () => {
      vi.mocked(dynamodb.send).mockResolvedValueOnce({ Item: undefined } as never);
      const { createIdentifyTopUpCheckoutSession } =
        await import('../../../src/services/identifyTopUp.js');
      await createIdentifyTopUpCheckoutSession(ARGS);
      expect(pricesRetrieve).toHaveBeenCalledWith('price_topup', { expand: ['product'] });
      expect(pricesRetrieve.mock.invocationCallOrder[0]).toBeLessThan(
        sessionsCreate.mock.invocationCallOrder[0]
      );
    });

    it('refuses when Stripe would charge an amount the pack never published', async () => {
      // A transposed id: the UI says $1.99 once, Stripe says $79.99 a year.
      pricesRetrieve.mockResolvedValueOnce({
        id: 'price_topup',
        unit_amount: 7999,
        currency: 'usd',
        active: true,
        recurring: { interval: 'year', interval_count: 1 },
      });
      vi.mocked(dynamodb.send).mockResolvedValueOnce({ Item: undefined } as never);
      const { createIdentifyTopUpCheckoutSession } =
        await import('../../../src/services/identifyTopUp.js');
      await expect(createIdentifyTopUpCheckoutSession(ARGS)).rejects.toMatchObject({
        code: 'PRICE_RECONCILIATION_FAILED',
      });
      expect(sessionsCreate).not.toHaveBeenCalled();
    });

    it('refuses a RECURRING price standing in for the one-time pack', async () => {
      pricesRetrieve.mockResolvedValueOnce({
        ...CATALOG_TOP_UP_PRICE,
        recurring: { interval: 'month', interval_count: 1 },
      });
      vi.mocked(dynamodb.send).mockResolvedValueOnce({ Item: undefined } as never);
      const { createIdentifyTopUpCheckoutSession } =
        await import('../../../src/services/identifyTopUp.js');
      await expect(createIdentifyTopUpCheckoutSession(ARGS)).rejects.toMatchObject({
        code: 'PRICE_RECONCILIATION_FAILED',
      });
      expect(sessionsCreate).not.toHaveBeenCalled();
    });

    it('fails CLOSED when the price cannot be retrieved at all', async () => {
      pricesRetrieve.mockRejectedValueOnce(new Error('Stripe unreachable'));
      vi.mocked(dynamodb.send).mockResolvedValueOnce({ Item: undefined } as never);
      const { createIdentifyTopUpCheckoutSession } =
        await import('../../../src/services/identifyTopUp.js');
      await expect(createIdentifyTopUpCheckoutSession(ARGS)).rejects.toMatchObject({
        code: 'PRICE_RECONCILIATION_FAILED',
      });
      expect(sessionsCreate).not.toHaveBeenCalled();
    });

    it('refuses a foreign-currency price even when the digits match', async () => {
      pricesRetrieve.mockResolvedValueOnce({ ...CATALOG_TOP_UP_PRICE, currency: 'gbp' });
      vi.mocked(dynamodb.send).mockResolvedValueOnce({ Item: undefined } as never);
      const { createIdentifyTopUpCheckoutSession } =
        await import('../../../src/services/identifyTopUp.js');
      await expect(createIdentifyTopUpCheckoutSession(ARGS)).rejects.toMatchObject({
        code: 'PRICE_RECONCILIATION_FAILED',
      });
      expect(sessionsCreate).not.toHaveBeenCalled();
    });

    it('refuses an ARCHIVED price, which Stripe would reject at Session creation anyway', async () => {
      pricesRetrieve.mockResolvedValueOnce({ ...CATALOG_TOP_UP_PRICE, active: false });
      vi.mocked(dynamodb.send).mockResolvedValueOnce({ Item: undefined } as never);
      const { createIdentifyTopUpCheckoutSession } =
        await import('../../../src/services/identifyTopUp.js');
      await expect(createIdentifyTopUpCheckoutSession(ARGS)).rejects.toMatchObject({
        code: 'PRICE_RECONCILIATION_FAILED',
      });
      expect(sessionsCreate).not.toHaveBeenCalled();
    });
  });
});
