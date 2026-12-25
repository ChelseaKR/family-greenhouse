/**
 * The website-sales pause, against the REAL switch.
 *
 * `WEB_SALES_PAUSED=1` must stop every new Stripe Checkout the website can
 * start (a plan, a gift, an identification pack) and nothing else: the billing
 * portal keeps opening, because a subscriber has to be able to manage or
 * cancel. `PAYMENTS_ENABLED=0` could not do that, since it also closes the
 * portal and Apple In-App Purchase.
 *
 * `config/commercialStatus.js` is deliberately NOT mocked here. The other
 * service suites mock it to reach the Stripe mechanics; this one is the proof
 * that the three services call the web-sales guard and the portal does not.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { sessionsCreate, portalSessionsCreate, pricesRetrieve } = vi.hoisted(() => ({
  sessionsCreate: vi.fn(),
  portalSessionsCreate: vi.fn(),
  pricesRetrieve: vi.fn(),
}));
vi.mock('stripe', () => ({
  default: vi.fn(function () {
    return {
      checkout: { sessions: { create: sessionsCreate } },
      billingPortal: { sessions: { create: portalSessionsCreate } },
      prices: { retrieve: pricesRetrieve },
    };
  }),
}));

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
  TransactWriteCommand: vi.fn(function (input) {
    return { input, kind: 'TransactWrite' };
  }),
  BatchWriteCommand: vi.fn(function (input) {
    return { input, kind: 'BatchWrite' };
  }),
}));
vi.mock('../../../src/utils/dynamodb.js', () => ({
  dynamodb: { send: vi.fn() },
  TABLE_NAME: 'test-table',
}));
vi.mock('../../../src/services/householdAudit.js', () => ({
  recordBillingTransition: vi.fn(async () => undefined),
}));
vi.mock('../../../src/utils/serverAnalytics.js', () => ({ capture: vi.fn() }));
vi.mock('../../../src/services/billingEmails.js', () => ({ dispatchBillingEmails: vi.fn() }));

import { dynamodb } from '../../../src/utils/dynamodb.js';
import {
  COMMERCIAL_HOLD_ACTIVE,
  isPaymentActivityDisabledError,
  paymentsAreAvailable,
  webSalesAreAvailable,
} from '../../../src/config/commercialStatus.js';
import { createCheckoutSession, createPortalSession } from '../../../src/services/billing.js';
import { createGiftCheckoutSession } from '../../../src/services/giftSubscriptions.js';
import { createIdentifyTopUpCheckoutSession } from '../../../src/services/identifyTopUp.js';

const ENV_KEYS = [
  'PAYMENTS_ENABLED',
  'WEB_SALES_PAUSED',
  'STRIPE_SECRET_KEY',
  'STRIPE_PRICE_ID_GARDEN_299',
  'STRIPE_PRICE_ID_GIFT_GARDEN_MONTH',
  'STRIPE_PRICE_ID_IDENTIFY_TOP_UP',
  'PLANT_ID_API_KEY',
] as const;

/** The three ways the website can start a Stripe Checkout. */
const CHECKOUTS = [
  {
    name: 'a plan (createCheckoutSession)',
    run: () =>
      createCheckoutSession({
        householdId: 'hh-1',
        customerEmail: 'a@b.test',
        planId: 'garden',
        interval: 'month',
        successUrl: 'https://app.test/s',
        cancelUrl: 'https://app.test/c',
      }),
  },
  {
    name: 'a gift (createGiftCheckoutSession)',
    run: () =>
      createGiftCheckoutSession({
        buyerUserId: 'user-1',
        buyerEmail: 'a@b.test',
        planId: 'garden',
        months: 3,
        successUrl: 'https://app.test/s',
        cancelUrl: 'https://app.test/c',
      }),
  },
  {
    name: 'an identification pack (createIdentifyTopUpCheckoutSession)',
    run: () =>
      createIdentifyTopUpCheckoutSession({
        householdId: 'hh-1',
        customerEmail: 'a@b.test',
        successUrl: 'https://app.test/s',
        cancelUrl: 'https://app.test/c',
      }),
  },
];

/** Every call that would mean the request got past the guard. */
const callsPastTheGuard = () =>
  vi.mocked(dynamodb.send).mock.calls.length +
  pricesRetrieve.mock.calls.length +
  sessionsCreate.mock.calls.length +
  portalSessionsCreate.mock.calls.length;

/** Settle a promise to its error (or null), so one helper serves both arms. */
const outcomeOf = (run: () => Promise<unknown>): Promise<unknown> =>
  run().then(
    () => null,
    (error: unknown) => error
  );

describe('website sales paused: WEB_SALES_PAUSED=1 with payments otherwise on', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Everything a sale needs is configured, so the only thing that can stop
    // one in this suite is the switch under test.
    process.env.PAYMENTS_ENABLED = '1';
    process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
    process.env.STRIPE_PRICE_ID_GARDEN_299 = 'price_garden_monthly';
    process.env.STRIPE_PRICE_ID_GIFT_GARDEN_MONTH = 'price_gift_garden';
    process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_top_up';
    process.env.PLANT_ID_API_KEY = 'plant-key';
    vi.mocked(dynamodb.send).mockResolvedValue({ Item: undefined });
    pricesRetrieve.mockRejectedValue(new Error('price lookup is not what this suite tests'));
  });

  afterEach(() => {
    for (const key of ENV_KEYS) delete process.env[key];
  });

  it('runs with the repository hold lifted, so the pause is the only refusal in play', () => {
    expect(COMMERCIAL_HOLD_ACTIVE).toBe(false);
    expect(paymentsAreAvailable()).toBe(true);
  });

  it.each(CHECKOUTS)('refuses $name before any DynamoDB or Stripe call', async ({ run }) => {
    process.env.WEB_SALES_PAUSED = '1';
    expect(webSalesAreAvailable()).toBe(false);

    const error = await outcomeOf(run);

    // The same error the handlers already map to 503 "Payments are currently paused."
    expect(isPaymentActivityDisabledError(error)).toBe(true);
    expect(error).toMatchObject({ code: 'PAYMENTS_DISABLED' });
    expect(dynamodb.send).not.toHaveBeenCalled();
    expect(pricesRetrieve).not.toHaveBeenCalled();
    expect(sessionsCreate).not.toHaveBeenCalled();
    expect(callsPastTheGuard()).toBe(0);
  });

  // Negative control. The assertions above pass trivially if these calls never
  // reach DynamoDB or Stripe for some other reason (a missing price id, a bad
  // argument). With the pause off and nothing else changed, each one does.
  it.each(CHECKOUTS)(
    'negative control: with the pause off, $name gets past the guard',
    async ({ run }) => {
      process.env.WEB_SALES_PAUSED = '0';
      expect(webSalesAreAvailable()).toBe(true);

      const error = await outcomeOf(run);

      expect(isPaymentActivityDisabledError(error)).toBe(false);
      expect(callsPastTheGuard()).toBeGreaterThan(0);
    }
  );

  it.each([undefined, '', '0', 'true', 'TRUE', 'yes', '01', ' 1', '1 '])(
    'only the exact string 1 pauses: WEB_SALES_PAUSED=%s still sells',
    async (value) => {
      if (value === undefined) delete process.env.WEB_SALES_PAUSED;
      else process.env.WEB_SALES_PAUSED = value;

      const error = await outcomeOf(CHECKOUTS[0].run);

      expect(isPaymentActivityDisabledError(error)).toBe(false);
      expect(callsPastTheGuard()).toBeGreaterThan(0);
    }
  );

  it('still opens the billing portal, so a subscriber can manage or cancel', async () => {
    process.env.WEB_SALES_PAUSED = '1';
    vi.mocked(dynamodb.send).mockResolvedValueOnce({
      Item: { planId: 'garden', stripeCustomerId: 'cus_1' },
    });
    portalSessionsCreate.mockResolvedValue({ url: 'https://billing.stripe.test/portal' });

    await expect(createPortalSession('hh-1', 'https://app.test/settings/billing')).resolves.toEqual(
      { url: 'https://billing.stripe.test/portal' }
    );
    expect(portalSessionsCreate).toHaveBeenCalledWith({
      customer: 'cus_1',
      return_url: 'https://app.test/settings/billing',
    });
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('negative control: the portal does close when payments themselves are off', async () => {
    // Proves the portal test above can fail: the portal is guarded, by the
    // broader switch, and that switch was open there.
    process.env.WEB_SALES_PAUSED = '1';
    process.env.PAYMENTS_ENABLED = '0';
    expect(paymentsAreAvailable()).toBe(false);

    const error = await outcomeOf(() => createPortalSession('hh-1', 'https://app.test/settings'));

    expect(isPaymentActivityDisabledError(error)).toBe(true);
    expect(portalSessionsCreate).not.toHaveBeenCalled();
    expect(dynamodb.send).not.toHaveBeenCalled();
  });

  it('refuses new sales when payments are off too, whatever the pause says', async () => {
    process.env.PAYMENTS_ENABLED = '0';
    process.env.WEB_SALES_PAUSED = '0';
    for (const { run } of CHECKOUTS) {
      expect(isPaymentActivityDisabledError(await outcomeOf(run))).toBe(true);
    }
    expect(callsPastTheGuard()).toBe(0);
  });
});
