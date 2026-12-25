/**
 * The website-sales pause at the route: what a browser is actually answered.
 *
 * Nothing between the route and Stripe is mocked here. The handlers, the three
 * checkout services and `config/commercialStatus.js` are all real, so a 503 in
 * this file is the pause refusing the request, not a stub saying it would.
 * Only the two network edges are faked: the Stripe SDK and the DynamoDB client.
 *
 * services/webSalesPause.test.ts proves the services refuse before DynamoDB or
 * Stripe. The plan route makes one read first, on purpose: a household paying
 * Apple is told so (409) rather than "paused" (see `appStoreBlocksWebCheckout`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';

const { sessionsCreate, portalSessionsCreate, pricesRetrieve, constructEvent } = vi.hoisted(() => ({
  sessionsCreate: vi.fn(),
  portalSessionsCreate: vi.fn(),
  pricesRetrieve: vi.fn(),
  constructEvent: vi.fn(),
}));
vi.mock('stripe', () => ({
  default: vi.fn(function () {
    return {
      checkout: { sessions: { create: sessionsCreate } },
      billingPortal: { sessions: { create: portalSessionsCreate } },
      prices: { retrieve: pricesRetrieve },
      webhooks: { constructEvent },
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
vi.mock('../../../src/services/householdAudit.js');
vi.mock('../../../src/utils/serverAnalytics.js', () => ({ capture: vi.fn() }));
vi.mock('../../../src/services/billingEmails.js', () => ({ dispatchBillingEmails: vi.fn() }));

import { dynamodb } from '../../../src/utils/dynamodb.js';
import { hashGiftCode, normalizeGiftCode } from '../../../src/models/giftSubscriptions.js';

const ctx = {} as Context;

function event(body: unknown): APIGatewayProxyEvent {
  return {
    body: body === null ? null : JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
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
  };
}

type Route = (e: APIGatewayProxyEvent, c: Context, cb: () => void) => unknown;
const call = async (route: Route, body: unknown) =>
  (await route(event(body), ctx, () => {})) as APIGatewayProxyResult;

const routes = () => import('../../../src/handlers/billing/handler.js');

/** The three purchases the website can start, with a body each route accepts. */
const PURCHASES = [
  { name: 'POST /billing/checkout (a plan)', pick: 'checkout', body: { planId: 'garden' } },
  {
    name: 'POST /billing/top-up/checkout (an identification pack)',
    pick: 'topUpCheckout',
    body: {},
  },
  {
    name: 'POST /billing/gift/checkout (a gift)',
    pick: 'giftCheckout',
    body: { planId: 'garden', months: 3 },
  },
] as const;

const ENV_KEYS = [
  'PAYMENTS_ENABLED',
  'WEB_SALES_PAUSED',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_PRICE_ID_GARDEN_299',
  'STRIPE_PRICE_ID_GIFT_GARDEN_MONTH',
  'STRIPE_PRICE_ID_IDENTIFY_TOP_UP',
  'PLANT_ID_API_KEY',
  'FRONTEND_URL',
] as const;

beforeEach(async () => {
  vi.clearAllMocks();
  // Everything a sale needs is in place, so the pause is the only thing that
  // can refuse one.
  process.env.PAYMENTS_ENABLED = '1';
  process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
  process.env.STRIPE_PRICE_ID_GARDEN_299 = 'price_garden_monthly';
  process.env.STRIPE_PRICE_ID_GIFT_GARDEN_MONTH = 'price_gift_garden';
  process.env.STRIPE_PRICE_ID_IDENTIFY_TOP_UP = 'price_top_up';
  process.env.PLANT_ID_API_KEY = 'plant-key';
  process.env.FRONTEND_URL = 'https://test.familygreenhouse.net';
  const { __resetMembershipCacheForTests } = await import('../../../src/middleware/auth.js');
  __resetMembershipCacheForTests();
  const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
  setCachedMembership('user-1', 'hh-1', 'admin');
  const { __resetRateLimitForTests } = await import('../../../src/middleware/rateLimit.js');
  __resetRateLimitForTests();
  vi.mocked(dynamodb.send).mockResolvedValue({ Item: undefined } as never);
  pricesRetrieve.mockRejectedValue(new Error('price lookup is not what this suite tests'));
});

afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

describe('website sales paused: what the three purchase routes answer', () => {
  it.each(PURCHASES)('$name answers 503 and never reaches Stripe', async ({ pick, body }) => {
    process.env.WEB_SALES_PAUSED = '1';
    const handlers = await routes();

    const res = await call(handlers[pick] as Route, body);

    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body).message).toBe('Payments are currently paused.');
    expect(pricesRetrieve).not.toHaveBeenCalled();
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  // Negative control. A 503 above would also appear if these requests were
  // malformed or the environment could not sell. With the pause off and nothing
  // else changed, each one gets as far as Stripe's price lookup.
  it.each(PURCHASES)(
    'negative control: with the pause off, $name is not refused as paused',
    async ({ pick, body }) => {
      process.env.WEB_SALES_PAUSED = '0';
      const handlers = await routes();

      const res = await call(handlers[pick] as Route, body);

      expect(res.statusCode).not.toBe(503);
      expect(JSON.parse(res.body).message).not.toBe('Payments are currently paused.');
      expect(pricesRetrieve).toHaveBeenCalled();
    }
  );

  it('POST /billing/portal still opens, so a subscriber can manage or cancel', async () => {
    process.env.WEB_SALES_PAUSED = '1';
    vi.mocked(dynamodb.send).mockResolvedValue({
      Item: { planId: 'garden', stripeCustomerId: 'cus_1' },
    } as never);
    portalSessionsCreate.mockResolvedValue({ url: 'https://billing.stripe.test/portal' });
    const { portal } = await routes();

    const res = await call(portal as Route, null);

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ url: 'https://billing.stripe.test/portal' });
    expect(portalSessionsCreate).toHaveBeenCalledWith({
      customer: 'cus_1',
      return_url: 'https://test.familygreenhouse.net/settings/billing',
    });
  });

  it('negative control: the portal is refused when payments themselves are off', async () => {
    process.env.WEB_SALES_PAUSED = '1';
    process.env.PAYMENTS_ENABLED = '0';
    const { portal } = await routes();

    const res = await call(portal as Route, null);

    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body).message).toBe('Billing access is currently paused.');
    expect(portalSessionsCreate).not.toHaveBeenCalled();
  });
});

describe('website sales paused: what people already bought still works', () => {
  interface Command {
    kind: string;
    input: {
      Key?: { PK: string; SK: string };
      Item?: Record<string, unknown>;
      ExpressionAttributeValues?: Record<string, unknown>;
      TransactItems?: Array<{
        Put?: { Item: Record<string, unknown> };
        Update?: { Key: { PK: string }; ExpressionAttributeValues: Record<string, unknown> };
      }>;
    };
  }
  const CODE = 'FG-0123-4567-89AB-CDEF';
  const codeHash = hashGiftCode(normalizeGiftCode(CODE)!);
  const GIFT = {
    stripeSessionId: 'cs_gift',
    planId: 'garden',
    months: 3,
    purchasedAt: '2026-12-20T00:00:00.000Z',
    redeemBy: '2099-12-20T00:00:00.000Z',
  };

  /** Reads are answered from these rows; writes are recorded and change nothing. */
  let rows: Array<Record<string, unknown> & { PK: string; SK: string }>;
  const household = (fields: Record<string, unknown>) => ({
    PK: 'HOUSEHOLD#hh-1',
    SK: 'METADATA',
    ...fields,
  });
  const sent = (kind: string) =>
    vi
      .mocked(dynamodb.send)
      .mock.calls.map(([command]) => command as unknown as Command)
      .filter((command) => command.kind === kind)
      .map((command) => command.input);

  beforeEach(() => {
    process.env.WEB_SALES_PAUSED = '1';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    rows = [household({ planId: 'seedling' })];
    vi.mocked(dynamodb.send).mockImplementation(((command: Command) => {
      const { Key, ExpressionAttributeValues: values } = command.input;
      if (command.kind === 'Get') {
        return Promise.resolve({
          Item: rows.find((row) => row.PK === Key?.PK && row.SK === Key.SK),
        });
      }
      if (command.kind === 'Query') {
        return Promise.resolve({
          Items: rows.filter(
            (row) => row.PK === values?.[':pk'] && row.SK.startsWith(String(values[':sk']))
          ),
        });
      }
      return Promise.resolve({});
    }) as never);
  });

  /** A signed Stripe delivery, dated after the pause began. */
  const deliver = async (type: string, object: Record<string, unknown>) => {
    constructEvent.mockReturnValue({ id: 'evt_1', type, created: 1_798_800_000, data: { object } });
    const { webhook } = await routes();
    const delivery = { ...event(null), body: '{}', headers: { 'stripe-signature': 't=1,v1=s' } };
    return (await webhook(delivery, ctx, () => {})) as APIGatewayProxyResult;
  };

  it('POST /billing/webhook applies a renewal and a cancellation', async () => {
    rows = [household({ planId: 'garden', stripeSubscriptionId: 'sub_1' })];
    const subscription = { id: 'sub_1', customer: 'cus_1', metadata: { householdId: 'hh-1' } };

    const renewed = await deliver('customer.subscription.updated', {
      ...subscription,
      status: 'active',
      current_period_end: 1_801_500_000,
      items: { data: [{ price: 'price_garden_monthly' }] },
    });
    const canceled = await deliver('customer.subscription.deleted', subscription);

    expect([renewed.statusCode, canceled.statusCode]).toEqual([200, 200]);
    const writes = sent('Update').map((input) => input.ExpressionAttributeValues);
    expect(writes[0]).toMatchObject({
      ':planId': 'garden',
      ':subscriptionStatus': 'active',
      ':subscriptionCurrentPeriodEnd': new Date(1_801_500_000_000).toISOString(),
    });
    expect(writes[1]).toMatchObject({ ':planId': 'seedling', ':subscriptionStatus': 'canceled' });
  });

  it('POST /billing/webhook grants what was paid for on a checkout opened before the pause', async () => {
    const paid = { payment_status: 'paid', customer: 'cus_1' };

    const plan = await deliver('checkout.session.completed', {
      ...paid,
      id: 'cs_plan',
      mode: 'subscription',
      subscription: 'sub_new',
      metadata: { householdId: 'hh-1', planId: 'garden' },
    });
    const pack = await deliver('checkout.session.completed', {
      ...paid,
      id: 'cs_pack',
      mode: 'payment',
      metadata: { householdId: 'hh-1', purchase: 'identify_top_up', credits: '20' },
    });
    const gift = await deliver('checkout.session.completed', {
      ...paid,
      id: 'cs_gift',
      mode: 'payment',
      metadata: {
        purchase: 'gift_subscription',
        giftPlanId: 'garden',
        months: '3',
        buyerUserId: 'user-1',
      },
    });

    expect([plan.statusCode, pack.statusCode, gift.statusCode]).toEqual([200, 200, 200]);
    expect(sent('Update')[0].ExpressionAttributeValues).toMatchObject({
      ':planId': 'garden',
      ':stripeSubscriptionId': 'sub_new',
      ':subscriptionStatus': 'active',
    });
    expect(sent('Put').map((input) => input.Item)).toContainEqual(
      expect.objectContaining({ stripeSessionId: 'cs_pack', granted: 20, remaining: 20 })
    );
    expect(sent('TransactWrite')[0].TransactItems?.[0].Put?.Item).toMatchObject({
      PK: 'GIFT#cs_gift',
      planId: 'garden',
      months: 3,
    });
  });

  it('POST /billing/gift/redeem places a gift that was already bought on the household', async () => {
    rows.push(
      { PK: `GIFTCODE#${codeHash}`, SK: 'METADATA', stripeSessionId: 'cs_gift' },
      {
        ...GIFT,
        PK: 'GIFT#cs_gift',
        SK: 'METADATA',
        buyerUserId: 'user-2',
        codeHash,
        redeemByEpoch: Date.parse(GIFT.redeemBy) / 1000,
      }
    );
    const { giftRedeem } = await routes();

    const res = await call(giftRedeem as Route, { code: CODE });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { planId: string; endsAt: string };
    expect(body.planId).toBe('garden');
    const placed = sent('TransactWrite')[0].TransactItems?.[1].Update;
    expect(placed?.Key.PK).toBe('HOUSEHOLD#hh-1');
    expect(placed?.ExpressionAttributeValues).toMatchObject({
      ':plan': 'garden',
      ':endsAt': body.endsAt,
    });
  });

  it('GET /billing/gift/purchases still shows the buyer their codes', async () => {
    rows.push({ ...GIFT, PK: 'USER#user-1', SK: 'GIFT#cs_gift', code: normalizeGiftCode(CODE) });
    const { giftPurchases } = await routes();

    const res = await call(giftPurchases as Route, null);

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ purchases: [{ code: CODE, planId: 'garden' }] });
  });

  it('GET /billing/me answers a paying household exactly as it does with the pause off', async () => {
    rows = [
      household({
        planId: 'garden',
        subscriptionStatus: 'active',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        plantCount: 40,
        memberCount: 3,
      }),
    ];
    const { getCurrentSubscription } = await routes();

    const paused = await call(getCurrentSubscription as Route, null);
    process.env.WEB_SALES_PAUSED = '0';
    const open = await call(getCurrentSubscription as Route, null);

    expect(paused.statusCode).toBe(200);
    expect(JSON.parse(paused.body)).toMatchObject({
      planId: 'garden',
      usageDetail: { plantCount: 40, maxPlants: 200 },
    });
    expect(paused.body).toBe(open.body);
  });
});
