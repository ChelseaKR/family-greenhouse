import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';

// The household audit log (#675) is covered by its own suites; mocked here so
// these tests never reach a real DynamoDB client.
vi.mock('../../../src/services/householdAudit.js');
vi.mock('../../../src/services/householdService.js');
// A parent's withdrawn app consent (services/appConsent.ts) refuses create and
// join; off unless a test turns it on.
vi.mock('../../../src/services/appConsent.js', () => ({
  isAppConsentRevoked: vi.fn(async () => false),
}));
vi.mock('../../../src/services/welcomeEmail.js');
vi.mock('../../../src/services/inviteEmail.js', () => ({
  sendInviteEmail: vi.fn(async () => 'accepted'),
  DAILY_INVITE_EMAIL_CAP: 10,
}));
vi.mock('../../../src/services/householdEmails.js', () => ({
  notifyMemberJoined: vi.fn(async () => 1),
  notifyMemberLeft: vi.fn(async () => 1),
  discardQueuedForHousehold: vi.fn(async () => 0),
  sendLeaveConfirmation: vi.fn(async () => 'sent'),
}));
// The departure sequence (services/householdDeparture.ts) deletes the departed
// member's calendar-feed token for the household they left.
vi.mock('../../../src/services/calendarTokens.js', () => ({
  revokeCalendarToken: vi.fn(async () => false),
}));
// ...and the native push devices registered under that household.
vi.mock('../../../src/services/deviceTokens.js', () => ({
  deleteDeviceTokensForHousehold: vi.fn(async () => 0),
}));
vi.mock('../../../src/services/taskService.js');
vi.mock('../../../src/services/activity.js');
vi.mock('../../../src/services/accountCleanup.js');
vi.mock('../../../src/services/cognitoUsers.js');
vi.mock('../../../src/services/sitterService.js');
vi.mock('../../../src/services/billing.js', () => ({
  getHouseholdSubscription: vi.fn(async () => ({ planId: 'garden' })),
}));
vi.mock('../../../src/services/escalation.js');
// Refer-a-friend (ADR 0029). Auto-mocked like the other services here — the
// tests below assert the WIRING (when it is/isn't consulted, and what it is
// handed), not the eligibility policy itself, which
// tests/unit/services/referrals.test.ts already covers directly.
vi.mock('../../../src/services/referrals.js');

function buildEvent(
  claims: Record<string, unknown> | null,
  overrides: Partial<APIGatewayProxyEvent> = {}
): APIGatewayProxyEvent {
  return {
    body: null,
    headers: {},
    httpMethod: 'GET',
    isBase64Encoded: false,
    multiValueHeaders: {},
    multiValueQueryStringParameters: null,
    path: '/',
    pathParameters: null,
    queryStringParameters: null,
    requestContext: {
      authorizer: claims ? { claims } : undefined,
    } as APIGatewayProxyEvent['requestContext'],
    resource: '/',
    stageVariables: null,
    ...overrides,
  };
}

const fakeContext = {} as Context;

const adminClaims = {
  sub: 'user-1',
  email: 'a@b.com',
  'custom:household_id': 'hh-1',
  'custom:household_role': 'admin',
};
const memberClaims = { ...adminClaims, 'custom:household_role': 'member' };

describe('households handler', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    // The createInvite handler refuses to start without a base URL it can
    // hang invite codes off (FRONTEND_URL or ALLOWED_ORIGIN). In real envs
    // Terraform sets both; in tests pin a sentinel so url-shape assertions
    // are stable.
    process.env.FRONTEND_URL = 'https://test.familygreenhouse.net';
    process.env.ALLOWED_ORIGIN = 'https://test.familygreenhouse.net';
    // Activity recording is fire-and-forget (`.catch(...)`); the auto-mock
    // returns undefined, which would crash the chain. Make it return a
    // resolved promise so callers can keep chaining.
    const activity = await import('../../../src/services/activity.js');
    vi.mocked(activity.recordActivity).mockResolvedValue(undefined);
    const accountCleanup = await import('../../../src/services/accountCleanup.js');
    vi.mocked(accountCleanup.anonymizeUserInHousehold).mockResolvedValue({
      releasedTasks: 0,
      rotationsUpdated: 0,
      helpAsksAnonymized: 0,
    });
    const householdService = await import('../../../src/services/householdService.js');
    vi.mocked(householdService.getMembershipsByUser).mockResolvedValue([]);
    // authMiddleware now validates the claim household against the
    // membership table. Pre-warm the cache for the default admin caller so
    // per-test `getMemberByUserId` Once-mocks stay reserved for the
    // handlers' own target-member lookups. Tests that need a non-admin
    // caller re-warm with role 'member'.
    const { __resetMembershipCacheForTests } = await import('../../../src/middleware/auth.js');
    __resetMembershipCacheForTests();
    const { __resetRateLimitForTests } = await import('../../../src/middleware/rateLimit.js');
    __resetRateLimitForTests();
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', 'admin');
  });

  it('createHousehold allows a user with an existing household to create another when a plan they hold includes more homes', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const billing = await import('../../../src/services/billing.js');
    const { createHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Alice');
    // One existing home, on Greenhouse → unlimited homes (ADR 0014).
    vi.mocked(householdService.getMembershipsByUser).mockResolvedValueOnce([
      { householdId: 'hh-1', role: 'admin', name: 'Home', joinedAt: '2026-01-01T00:00:00.000Z' },
    ]);
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({ planId: 'greenhouse' });
    vi.mocked(householdService.createHousehold).mockResolvedValueOnce({
      id: 'hh-second',
      name: 'Vacation',
      createdAt: '',
      createdBy: 'user-1',
    });
    const event = buildEvent(adminClaims, {
      httpMethod: 'POST',
      body: JSON.stringify({ name: 'Vacation' }),
      headers: { 'content-type': 'application/json' },
    });
    const res = (await createHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(201);
    // First-household-wins for the JWT default: a user who already has a
    // household keeps their original Cognito claim untouched.
    expect(cognitoUsers.setHouseholdClaims).not.toHaveBeenCalled();
  });

  describe('homes gate (ADR 0014: the one per-user cap)', () => {
    const membership = (householdId: string) => ({
      householdId,
      role: 'member' as const,
      name: 'Home',
      joinedAt: '2026-01-01T00:00:00.000Z',
    });

    it('createHousehold refuses a second home with 402 when the strongest plan held is Garden', async () => {
      const householdService = await import('../../../src/services/householdService.js');
      const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
      const { createHousehold } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Alice');
      // Default billing mock = garden → 1 home.
      vi.mocked(householdService.getMembershipsByUser).mockResolvedValueOnce([membership('hh-1')]);
      const event = buildEvent(adminClaims, {
        httpMethod: 'POST',
        body: JSON.stringify({ name: 'Vacation' }),
        headers: { 'content-type': 'application/json' },
      });
      const res = (await createHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(402);
      expect(JSON.parse(res.body).message).toBe(
        'Your Garden plan includes 1 home and you already belong to 1 household. Upgrade to Greenhouse for unlimited homes.'
      );
      expect(householdService.createHousehold).not.toHaveBeenCalled();
    });

    it('grandfathers a user already in three homes: every home still reads, only the fourth is refused', async () => {
      const householdService = await import('../../../src/services/householdService.js');
      const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
      const billing = await import('../../../src/services/billing.js');
      const { createHousehold, getHousehold } =
        await import('../../../src/handlers/households/handler.js');
      const three = [membership('hh-1'), membership('hh-2'), membership('hh-3')];
      vi.mocked(householdService.getMembershipsByUser).mockResolvedValue(three);
      // All three on the free tier: over the cap of 1 from before the re-cut.
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({ planId: 'seedling' });

      // Reading an existing home is untouched by the gate.
      vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
        id: 'hh-1',
        name: 'Home',
        createdAt: '',
        createdBy: 'user-1',
      });
      vi.mocked(householdService.getHouseholdMembersPublic).mockResolvedValueOnce([]);
      const read = (await getHousehold(
        buildEvent(adminClaims, { httpMethod: 'GET', pathParameters: { id: 'hh-1' } }),
        fakeContext,
        () => {}
      )) as APIGatewayProxyResult;
      expect(read.statusCode).toBe(200);

      // The fourth is refused; nothing is removed to make room.
      vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Alice');
      const res = (await createHousehold(
        buildEvent(adminClaims, {
          httpMethod: 'POST',
          body: JSON.stringify({ name: 'Fourth' }),
          headers: { 'content-type': 'application/json' },
        }),
        fakeContext,
        () => {}
      )) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(402);
      expect(JSON.parse(res.body).message).toMatch(/already belong to 3 households/);
      expect(householdService.createHousehold).not.toHaveBeenCalled();
      expect(householdService.removeMember).not.toHaveBeenCalled();

      vi.mocked(householdService.getMembershipsByUser).mockResolvedValue([]);
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({ planId: 'garden' });
    });

    it('joinHousehold refuses a joiner who already has a home when the target is on Garden', async () => {
      const householdService = await import('../../../src/services/householdService.js');
      const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
      const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(householdService.getInvite).mockResolvedValueOnce({
        code: 'CODE',
        householdId: 'hh-target',
        createdBy: 'user-9',
        createdAt: '',
        expiresAt: '2099-01-01T00:00:00.000Z',
        maxUses: 5,
        uses: 0,
      });
      vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
        id: 'hh-target',
        name: 'Target',
        createdAt: '',
        createdBy: 'user-9',
      });
      vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Bob');
      vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(null);
      vi.mocked(householdService.getMembershipsByUser).mockResolvedValueOnce([
        membership('hh-mine'),
      ]);
      const event = buildEvent(
        { sub: 'user-2', email: 'b@b.com' },
        { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
      );
      const res = (await joinHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(402);
      expect(JSON.parse(res.body).message).toMatch(/includes 1 home/);
      expect(householdService.addMember).not.toHaveBeenCalled();
    });

    it('joinHousehold always admits a hand into a Greenhouse household, whatever the joiner already holds', async () => {
      const householdService = await import('../../../src/services/householdService.js');
      const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
      const billing = await import('../../../src/services/billing.js');
      const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(householdService.getInvite).mockResolvedValueOnce({
        code: 'CODE',
        householdId: 'hh-gh',
        createdBy: 'user-9',
        createdAt: '',
        expiresAt: '2099-01-01T00:00:00.000Z',
        maxUses: 5,
        uses: 0,
      });
      vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
        id: 'hh-gh',
        name: 'Clients',
        createdAt: '',
        createdBy: 'user-9',
      });
      vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Bob');
      vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(null);
      vi.mocked(householdService.getMembershipsByUser).mockResolvedValueOnce([
        membership('hh-a'),
        membership('hh-b'),
      ]);
      // The joined household is Greenhouse; the joiner's own two are free.
      vi.mocked(billing.getHouseholdSubscription).mockImplementation(async (id: string) => ({
        planId: id === 'hh-gh' ? 'greenhouse' : 'seedling',
      }));
      vi.mocked(householdService.addMember).mockResolvedValueOnce({
        householdId: 'hh-gh',
        userId: 'user-2',
        name: 'Bob',
        email: 'b@b.com',
        role: 'member',
        joinedAt: '',
      });
      vi.mocked(cognitoUsers.setHouseholdClaims).mockResolvedValueOnce(undefined);
      const event = buildEvent(
        { sub: 'user-2', email: 'b@b.com' },
        { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
      );
      const res = (await joinHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(200);
      // Unlimited members on Greenhouse: the cap handed to the service is null.
      expect(householdService.addMember).toHaveBeenCalledWith(
        'hh-gh',
        'user-2',
        'Bob',
        'b@b.com',
        null,
        'member',
        // The join takes one of this invite's uses in the same transaction.
        expect.objectContaining({ code: 'CODE', maxUses: 5 })
      );
      vi.mocked(billing.getHouseholdSubscription).mockImplementation(async () => ({
        planId: 'garden',
      }));
    });
  });

  describe('analytics window (ADR 0014: free renders the trailing 30 days, nothing is deleted)', () => {
    it('clamps the daily series to 30 days on Seedling and says which window applied', async () => {
      const billing = await import('../../../src/services/billing.js');
      const taskService = await import('../../../src/services/taskService.js');
      const { getDailyAnalytics } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({ planId: 'seedling' });
      vi.mocked(taskService.getDailyCompletionCounts).mockResolvedValueOnce([]);
      const res = (await getDailyAnalytics(
        buildEvent(adminClaims, {
          httpMethod: 'GET',
          pathParameters: { id: 'hh-1' },
          queryStringParameters: { days: '180' },
        }),
        fakeContext,
        () => {}
      )) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(200);
      // `doubleCare` is the neighbouring feature's field on this same
      // response: not_in_plan on Seedling, which has no household toolkit.
      expect(JSON.parse(res.body)).toEqual({
        days: 30,
        series: [],
        historyLimitDays: 30,
        doubleCare: { status: 'not_in_plan' },
      });
      expect(taskService.getDailyCompletionCounts).toHaveBeenCalledWith('hh-1', 30);
    });

    it('serves the full requested range on Garden with historyLimitDays null (no limit, not unknown)', async () => {
      const taskService = await import('../../../src/services/taskService.js');
      const { getDailyAnalytics } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(taskService.getDailyCompletionCounts).mockResolvedValueOnce([]);
      const res = (await getDailyAnalytics(
        buildEvent(adminClaims, {
          httpMethod: 'GET',
          pathParameters: { id: 'hh-1' },
          queryStringParameters: { days: '180' },
        }),
        fakeContext,
        () => {}
      )) as APIGatewayProxyResult;
      // Garden HAS the toolkit, so the roll-up is attempted; the service is
      // unmocked here and reports its own explicit absence rather than a 0.
      expect(JSON.parse(res.body)).toEqual({
        days: 180,
        series: [],
        historyLimitDays: null,
        doubleCare: { status: 'unavailable' },
      });
      expect(taskService.getDailyCompletionCounts).toHaveBeenCalledWith('hh-1', 180);
    });

    it('clamps the daily series to the FREE window while the card has failed (#476)', async () => {
      // A plan LIMIT, and a downgrade already narrows it (ADR 0014). The
      // completion rows are never trimmed — only the window this request may
      // ask for — so nothing is lost when the card is fixed.
      const billing = await import('../../../src/services/billing.js');
      const taskService = await import('../../../src/services/taskService.js');
      const { getDailyAnalytics } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'garden',
        status: 'unpaid',
      } as never);
      vi.mocked(taskService.getDailyCompletionCounts).mockResolvedValueOnce([]);
      const res = (await getDailyAnalytics(
        buildEvent(adminClaims, {
          httpMethod: 'GET',
          pathParameters: { id: 'hh-1' },
          queryStringParameters: { days: '180' },
        }),
        fakeContext,
        () => {}
      )) as APIGatewayProxyResult;
      expect(JSON.parse(res.body)).toEqual({
        days: 30,
        series: [],
        historyLimitDays: 30,
        doubleCare: { status: 'not_in_plan' },
      });
      expect(taskService.getDailyCompletionCounts).toHaveBeenCalledWith('hh-1', 30);
    });

    it('keeps the unlimited window for a lifetime Garden owner after a cancellation (#476)', async () => {
      // The paired positive control AND the lifetime floor: reading the plan
      // row here resolved an outright owner to Seedling and silently cut
      // their history to 30 days.
      const billing = await import('../../../src/services/billing.js');
      const taskService = await import('../../../src/services/taskService.js');
      const { getDailyAnalytics } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'seedling',
        status: 'canceled',
        lifetimePlanId: 'garden',
      } as never);
      vi.mocked(taskService.getDailyCompletionCounts).mockResolvedValueOnce([]);
      const res = (await getDailyAnalytics(
        buildEvent(adminClaims, {
          httpMethod: 'GET',
          pathParameters: { id: 'hh-1' },
          queryStringParameters: { days: '180' },
        }),
        fakeContext,
        () => {}
      )) as APIGatewayProxyResult;
      expect(JSON.parse(res.body)).toMatchObject({ days: 180, historyLimitDays: null });
    });

    it('windows the year-in-review to the FREE window while the card has failed (#476)', async () => {
      const billing = await import('../../../src/services/billing.js');
      const taskService = await import('../../../src/services/taskService.js');
      const { getYearInReview } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'greenhouse',
        status: 'unpaid',
      } as never);
      vi.mocked(taskService.getCompletionReview).mockResolvedValueOnce({
        totalCompletions: 2,
        byMember: [],
        byTaskType: [],
        topPlants: [],
      });
      const res = (await getYearInReview(
        buildEvent(adminClaims, {
          httpMethod: 'GET',
          pathParameters: { id: 'hh-1' },
          queryStringParameters: { year: String(new Date().getUTCFullYear()) },
        }),
        fakeContext,
        () => {}
      )) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).historyLimitDays).toBe(30);
      // The windowed path was taken: getYearInReview (the unwindowed read)
      // was never called.
      expect(taskService.getYearInReview).not.toHaveBeenCalled();
    });

    it('windows the year-in-review on Seedling to the trailing 30 days of that year, never trimming rows', async () => {
      const billing = await import('../../../src/services/billing.js');
      const taskService = await import('../../../src/services/taskService.js');
      const { getYearInReview } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({ planId: 'seedling' });
      vi.mocked(taskService.getCompletionReview).mockResolvedValueOnce({
        totalCompletions: 2,
        byMember: [],
        byTaskType: [],
        topPlants: [],
      });
      const year = new Date().getUTCFullYear();
      const res = (await getYearInReview(
        buildEvent(adminClaims, {
          httpMethod: 'GET',
          pathParameters: { id: 'hh-1' },
          queryStringParameters: { year: String(year) },
        }),
        fakeContext,
        () => {}
      )) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body).toMatchObject({ year, totalCompletions: 2, historyLimitDays: 30 });
      expect(typeof body.windowStart).toBe('string');
      expect(typeof body.windowEnd).toBe('string');
      // The window is a read range, not a mutation: the year-shaped query is
      // simply not used, and nothing else is called.
      const [, start, end] = vi.mocked(taskService.getCompletionReview).mock.calls[0];
      expect(new Date(end).getTime() - new Date(start).getTime()).toBeLessThanOrEqual(
        30 * 24 * 60 * 60 * 1000
      );
      expect(taskService.getYearInReview).not.toHaveBeenCalled();
    });

    it('serves the whole year on Garden', async () => {
      const taskService = await import('../../../src/services/taskService.js');
      const { getYearInReview } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(taskService.getYearInReview).mockResolvedValueOnce({
        year: 2026,
        totalCompletions: 9,
        byMember: [],
        byTaskType: [],
        topPlants: [],
      });
      const res = (await getYearInReview(
        buildEvent(adminClaims, {
          httpMethod: 'GET',
          pathParameters: { id: 'hh-1' },
          queryStringParameters: { year: '2026' },
        }),
        fakeContext,
        () => {}
      )) as APIGatewayProxyResult;
      expect(JSON.parse(res.body)).toEqual({
        year: 2026,
        totalCompletions: 9,
        byMember: [],
        byTaskType: [],
        topPlants: [],
        historyLimitDays: null,
      });
      expect(taskService.getCompletionReview).not.toHaveBeenCalled();
    });
  });

  describe('a parent withdrew app consent (services/appConsent.ts)', () => {
    it('refuses to create a household, with APP_CONSENT_REVOKED, and creates nothing', async () => {
      const householdService = await import('../../../src/services/householdService.js');
      const appConsent = await import('../../../src/services/appConsent.js');
      const { createHousehold } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(appConsent.isAppConsentRevoked).mockResolvedValueOnce(true);
      const event = buildEvent(
        { sub: 'user-1', email: 'a@b.com' },
        {
          httpMethod: 'POST',
          body: JSON.stringify({ name: 'Home' }),
          headers: { 'content-type': 'application/json' },
        }
      );
      const res = (await createHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(403);
      expect(JSON.parse(res.body).details?.code).toBe('APP_CONSENT_REVOKED');
      expect(householdService.createHousehold).not.toHaveBeenCalled();
    });

    it('refuses to join a household, and adds no member', async () => {
      const householdService = await import('../../../src/services/householdService.js');
      const appConsent = await import('../../../src/services/appConsent.js');
      const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(appConsent.isAppConsentRevoked).mockResolvedValueOnce(true);
      const event = buildEvent(
        { sub: 'user-2', email: 'b@b.com' },
        { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
      );
      const res = (await joinHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(403);
      expect(JSON.parse(res.body).details?.code).toBe('APP_CONSENT_REVOKED');
      expect(householdService.getInvite).not.toHaveBeenCalled();
      expect(householdService.addMember).not.toHaveBeenCalled();
    });
  });

  it('createHousehold creates one and promotes user to admin via Cognito', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const { createHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Alice');
    vi.mocked(householdService.createHousehold).mockResolvedValueOnce({
      id: 'hh-new',
      name: 'Home',
      createdAt: '',
      createdBy: 'user-1',
    });
    vi.mocked(cognitoUsers.setHouseholdClaims).mockResolvedValueOnce(undefined);
    const event = buildEvent(
      { sub: 'user-1', email: 'a@b.com' },
      {
        httpMethod: 'POST',
        body: JSON.stringify({ name: 'Home' }),
        headers: { 'content-type': 'application/json' },
      }
    );
    const res = (await createHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(201);
    expect(householdService.createHousehold).toHaveBeenCalledWith(
      { name: 'Home' },
      'user-1',
      'Alice',
      'a@b.com',
      expect.any(Date),
      // No referralCode in the request body: refer-a-friend (ADR 0029) never
      // resolves a grant, so this stays null rather than undefined.
      null
    );
    expect(cognitoUsers.setHouseholdClaims).toHaveBeenCalledWith('user-1', 'hh-new', 'admin');
  });

  describe('refer-a-friend (ADR 0029)', () => {
    it('resolves a referral grant on a FIRST household and credits the referrer after creating it', async () => {
      const householdService = await import('../../../src/services/householdService.js');
      const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
      const referrals = await import('../../../src/services/referrals.js');
      const { createHousehold } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('New Person');
      const grant = {
        planId: 'garden' as const,
        endsAt: '2026-10-16T12:00:00.000Z',
        referrerUserId: 'user-referrer',
        referrerHouseholdId: 'hh-referrer',
        referralCode: 'RF0000000001',
      };
      vi.mocked(referrals.resolveReferralGrant).mockResolvedValueOnce({ ok: true, grant });
      vi.mocked(householdService.createHousehold).mockResolvedValueOnce({
        id: 'hh-new',
        name: 'New Home',
        createdAt: '',
        createdBy: 'user-new',
      });
      vi.mocked(referrals.creditReferralAfterSignup).mockResolvedValueOnce(undefined);

      const event = buildEvent(
        { sub: 'user-new', email: 'new@example.test' },
        {
          httpMethod: 'POST',
          body: JSON.stringify({ name: 'New Home', referralCode: 'RF-00000-00001' }),
          headers: { 'content-type': 'application/json' },
        }
      );
      const res = (await createHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(201);

      expect(referrals.resolveReferralGrant).toHaveBeenCalledWith({
        code: 'RF-00000-00001',
        newUserId: 'user-new',
        newUserEmail: 'new@example.test',
      });
      // The resolved grant is handed straight to createHousehold — it rides
      // the SAME transaction as the household (see householdService.ts).
      expect(householdService.createHousehold).toHaveBeenCalledWith(
        { name: 'New Home', referralCode: 'RF-00000-00001' },
        'user-new',
        'New Person',
        'new@example.test',
        expect.any(Date),
        grant
      );
      expect(referrals.creditReferralAfterSignup).toHaveBeenCalledWith({
        grant,
        newHouseholdId: 'hh-new',
      });
    });

    it('still creates the household when the referral code is refused (self-referral, or unknown) — no bonus, no error', async () => {
      const householdService = await import('../../../src/services/householdService.js');
      const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
      const referrals = await import('../../../src/services/referrals.js');
      const { createHousehold } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('New Person');
      vi.mocked(referrals.resolveReferralGrant).mockResolvedValueOnce({
        ok: false,
        reason: 'self_referral',
      });
      vi.mocked(householdService.createHousehold).mockResolvedValueOnce({
        id: 'hh-new',
        name: 'New Home',
        createdAt: '',
        createdBy: 'user-new',
      });

      const event = buildEvent(
        { sub: 'user-new', email: 'new@example.test' },
        {
          httpMethod: 'POST',
          body: JSON.stringify({ name: 'New Home', referralCode: 'RF-00000-00001' }),
          headers: { 'content-type': 'application/json' },
        }
      );
      const res = (await createHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(201);
      expect(householdService.createHousehold).toHaveBeenCalledWith(
        { name: 'New Home', referralCode: 'RF-00000-00001' },
        'user-new',
        'New Person',
        'new@example.test',
        expect.any(Date),
        null
      );
      // Nothing to credit — the grant was refused before the household ever existed.
      expect(referrals.creditReferralAfterSignup).not.toHaveBeenCalled();
    });

    it('never resolves a referral grant when adding a SECOND household to an existing account', async () => {
      const householdService = await import('../../../src/services/householdService.js');
      const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
      const referrals = await import('../../../src/services/referrals.js');
      const billing = await import('../../../src/services/billing.js');
      const { createHousehold } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Existing User');
      vi.mocked(householdService.getMembershipsByUser).mockResolvedValueOnce([
        { householdId: 'hh-1', role: 'admin', joinedAt: '2026-01-01T00:00:00.000Z' },
      ]);
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({ planId: 'greenhouse' });
      vi.mocked(householdService.createHousehold).mockResolvedValueOnce({
        id: 'hh-second',
        name: 'Second Home',
        createdAt: '',
        createdBy: 'user-1',
      });

      const event = buildEvent(adminClaims, {
        httpMethod: 'POST',
        body: JSON.stringify({ name: 'Second Home', referralCode: 'RF-00000-00001' }),
        headers: { 'content-type': 'application/json' },
      });
      const res = (await createHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(201);
      // A referral code on a SECOND household is not even looked up — this
      // account is not new to the app, whatever the code says.
      expect(referrals.resolveReferralGrant).not.toHaveBeenCalled();
      expect(householdService.createHousehold).toHaveBeenCalledWith(
        { name: 'Second Home', referralCode: 'RF-00000-00001' },
        'user-1',
        'Existing User',
        'a@b.com',
        expect.any(Date),
        null
      );
    });
  });

  it('createHousehold sends exactly one welcome email on the genuine first household', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const welcomeEmail = await import('../../../src/services/welcomeEmail.js');
    const { createHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Alice');
    vi.mocked(householdService.createHousehold).mockResolvedValueOnce({
      id: 'hh-new',
      name: 'Home',
      createdAt: '',
      createdBy: 'user-1',
    });
    vi.mocked(cognitoUsers.setHouseholdClaims).mockResolvedValueOnce(undefined);
    vi.mocked(welcomeEmail.sendWelcomeEmail).mockResolvedValueOnce(true);
    // No `custom:household_id` claim ⇒ this is the user's first household.
    const event = buildEvent(
      { sub: 'user-1', email: 'a@b.com' },
      {
        httpMethod: 'POST',
        body: JSON.stringify({ name: 'Home' }),
        headers: { 'content-type': 'application/json' },
      }
    );
    const res = (await createHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(201);
    expect(welcomeEmail.sendWelcomeEmail).toHaveBeenCalledTimes(1);
    expect(welcomeEmail.sendWelcomeEmail).toHaveBeenCalledWith(
      'user-1',
      'a@b.com',
      'Alice',
      'https://test.familygreenhouse.net'
    );
  });

  it('createHousehold does NOT welcome again when the user already has a household', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const welcomeEmail = await import('../../../src/services/welcomeEmail.js');
    const { createHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Alice');
    vi.mocked(householdService.createHousehold).mockResolvedValueOnce({
      id: 'hh-second',
      name: 'Vacation',
      createdAt: '',
      createdBy: 'user-1',
    });
    // adminClaims carries an existing household_id ⇒ "add another household".
    const event = buildEvent(adminClaims, {
      httpMethod: 'POST',
      body: JSON.stringify({ name: 'Vacation' }),
      headers: { 'content-type': 'application/json' },
    });
    const res = (await createHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(201);
    expect(welcomeEmail.sendWelcomeEmail).not.toHaveBeenCalled();
  });

  it('repairs a missing default claim from membership state without creating a duplicate', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const welcomeEmail = await import('../../../src/services/welcomeEmail.js');
    const { createHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Alice');
    vi.mocked(householdService.getMembershipsByUser).mockResolvedValueOnce([
      { householdId: 'hh-first', role: 'admin', name: 'Alice', joinedAt: '' },
    ]);
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
      id: 'hh-first',
      name: 'Home',
      createdAt: '',
      createdBy: 'user-1',
    });
    vi.mocked(cognitoUsers.setHouseholdClaims).mockResolvedValueOnce(undefined);
    vi.mocked(welcomeEmail.sendWelcomeEmail).mockResolvedValueOnce(false);

    const res = (await createHousehold(
      buildEvent(
        { sub: 'user-1', email: 'a@b.com' },
        {
          httpMethod: 'POST',
          body: JSON.stringify({ name: 'Vacation' }),
          headers: { 'content-type': 'application/json' },
        }
      ),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(201);
    expect(JSON.parse(res.body)).toMatchObject({ id: 'hh-first', name: 'Home' });
    expect(householdService.createHousehold).not.toHaveBeenCalled();
    expect(cognitoUsers.setHouseholdClaims).toHaveBeenCalledWith('user-1', 'hh-first', 'admin');
    expect(welcomeEmail.sendWelcomeEmail).toHaveBeenCalledOnce();
  });

  it('retries claim repair after a partial first-household write without creating twice', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const welcomeEmail = await import('../../../src/services/welcomeEmail.js');
    const { createHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(cognitoUsers.getUserName).mockResolvedValue('Alice');
    vi.mocked(householdService.getMembershipsByUser)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          householdId: 'hh-first',
          role: 'admin',
          name: 'Alice',
          joinedAt: '2026-07-25T12:00:00Z',
        },
      ]);
    vi.mocked(householdService.createHousehold).mockResolvedValueOnce({
      id: 'hh-first',
      name: 'Home',
      createdAt: '2026-07-25T12:00:00Z',
      createdBy: 'user-1',
    });
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
      id: 'hh-first',
      name: 'Home',
      createdAt: '2026-07-25T12:00:00Z',
      createdBy: 'user-1',
    });
    vi.mocked(cognitoUsers.setHouseholdClaims)
      .mockRejectedValueOnce(new Error('Cognito timeout after DynamoDB commit'))
      .mockResolvedValueOnce(undefined);
    vi.mocked(welcomeEmail.sendWelcomeEmail).mockResolvedValueOnce(true);
    const event = () =>
      buildEvent(
        { sub: 'user-1', email: 'a@b.com' },
        {
          httpMethod: 'POST',
          body: JSON.stringify({ name: 'Home' }),
          headers: { 'content-type': 'application/json' },
        }
      );

    const first = (await createHousehold(event(), fakeContext, () => {})) as APIGatewayProxyResult;
    const retry = (await createHousehold(event(), fakeContext, () => {})) as APIGatewayProxyResult;

    expect(first.statusCode).toBe(500);
    expect(retry.statusCode).toBe(201);
    expect(JSON.parse(retry.body).id).toBe('hh-first');
    expect(householdService.createHousehold).toHaveBeenCalledOnce();
    expect(cognitoUsers.setHouseholdClaims).toHaveBeenCalledTimes(2);
    expect(welcomeEmail.sendWelcomeEmail).toHaveBeenCalledOnce();
  });

  it('createHousehold still succeeds (non-blocking) when the welcome email fails', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const welcomeEmail = await import('../../../src/services/welcomeEmail.js');
    const { createHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Alice');
    vi.mocked(householdService.createHousehold).mockResolvedValueOnce({
      id: 'hh-new',
      name: 'Home',
      createdAt: '',
      createdBy: 'user-1',
    });
    vi.mocked(cognitoUsers.setHouseholdClaims).mockResolvedValueOnce(undefined);
    // Simulate the worst case: the welcome send rejects despite the service's
    // best-effort contract. The handler awaits it for Lambda reliability but
    // still isolates the failure, so the 201 comes back.
    vi.mocked(welcomeEmail.sendWelcomeEmail).mockRejectedValueOnce(new Error('SES down'));
    const event = buildEvent(
      { sub: 'user-1', email: 'a@b.com' },
      {
        httpMethod: 'POST',
        body: JSON.stringify({ name: 'Home' }),
        headers: { 'content-type': 'application/json' },
      }
    );
    const res = (await createHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(201);
    expect(welcomeEmail.sendWelcomeEmail).toHaveBeenCalledTimes(1);
  });

  it('getHousehold rejects cross-household access', async () => {
    const { getHousehold } = await import('../../../src/handlers/households/handler.js');
    const event = buildEvent(adminClaims, { pathParameters: { id: 'hh-other' } });
    const res = (await getHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(403);
  });

  it('getHousehold returns 404 when missing', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const { getHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce(null);
    vi.mocked(householdService.getHouseholdMembersPublic).mockResolvedValueOnce([]);
    const event = buildEvent(adminClaims, { pathParameters: { id: 'hh-1' } });
    const res = (await getHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(404);
  });

  it('getHousehold never includes member email, even for a non-admin caller', async () => {
    // The bug: requireHousehold() has no admin check on this route, so a
    // plain member reaches the handler — and the roster used to come back
    // with everyone's email regardless of role.
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', 'member');
    const householdService = await import('../../../src/services/householdService.js');
    const { getHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
      id: 'hh-1',
      name: 'Home',
      createdAt: '',
      createdBy: 'user-1',
    });
    vi.mocked(householdService.getHouseholdMembersPublic).mockResolvedValueOnce([
      { householdId: 'hh-1', userId: 'user-1', name: 'Alice', role: 'member', joinedAt: '' },
      { householdId: 'hh-1', userId: 'user-2', name: 'Bob', role: 'admin', joinedAt: '' },
    ]);
    const event = buildEvent(memberClaims, { pathParameters: { id: 'hh-1' } });
    const res = (await getHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    // The safe, email-stripping function is what the handler must call —
    // never the shared getHouseholdMembers (which keeps email for the
    // legitimate internal callers, e.g. reminders/digest outbound mail).
    expect(householdService.getHouseholdMembersPublic).toHaveBeenCalledWith('hh-1');
    expect(householdService.getHouseholdMembers).not.toHaveBeenCalled();
    const body = JSON.parse(res.body);
    for (const member of body.members) {
      expect(member).not.toHaveProperty('email');
    }
    expect(JSON.stringify(body)).not.toMatch(/email/i);
  });

  it('createInvite requires admin role', async () => {
    // The membership row (here: the warmed cache) is authoritative for the
    // caller's role — re-warm as a plain member.
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', 'member');
    const { createInvite } = await import('../../../src/handlers/households/handler.js');
    const event = buildEvent(memberClaims, {
      httpMethod: 'POST',
      pathParameters: { id: 'hh-1' },
    });
    const res = (await createInvite(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(403);
  });

  it('createInvite returns invite payload with URL', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const { createInvite } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.createInvite).mockResolvedValueOnce({
      code: 'ABC',
      householdId: 'hh-1',
      createdBy: 'user-1',
      createdAt: '',
      expiresAt: '2099-01-01',
      maxUses: 5,
      uses: 0,
    });
    const event = buildEvent(adminClaims, {
      httpMethod: 'POST',
      pathParameters: { id: 'hh-1' },
    });
    const res = (await createInvite(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.code).toBe('ABC');
    expect(body.url).toContain('ABC');
  });

  // --- POST /households/:id/invites/email ---------------------------------

  /** The two identity reads the email path refuses to send without. */
  async function mockInviteIdentity(
    overrides: { inviterName?: string | null; householdName?: string | null } = {}
  ) {
    const householdService = await import('../../../src/services/householdService.js');
    const { inviterName = 'Sam', householdName = 'The Kim House' } = overrides;
    vi.mocked(householdService.getMemberByUserId).mockResolvedValue(
      inviterName === null
        ? null
        : {
            householdId: 'hh-1',
            userId: 'user-1',
            name: inviterName,
            email: 'a@b.com',
            role: 'admin',
            joinedAt: '',
          }
    );
    vi.mocked(householdService.getHousehold).mockResolvedValue(
      householdName === null
        ? null
        : { id: 'hh-1', name: householdName, createdAt: '', createdBy: 'user-1' }
    );
    vi.mocked(householdService.createInvite).mockResolvedValue({
      code: 'ABC',
      householdId: 'hh-1',
      createdBy: 'user-1',
      createdAt: '',
      expiresAt: '2099-01-01T00:00:00.000Z',
      maxUses: 5,
      uses: 0,
    });
  }

  function emailInviteEvent(body: unknown, claims = adminClaims) {
    return buildEvent(claims, {
      httpMethod: 'POST',
      pathParameters: { id: 'hh-1' },
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  it('emailInvite sends the invitation and returns the link alongside the status', async () => {
    await mockInviteIdentity();
    const inviteEmail = await import('../../../src/services/inviteEmail.js');
    const { emailInvite } = await import('../../../src/handlers/households/handler.js');

    const res = (await emailInvite(
      emailInviteEvent({ email: 'friend@example.com', locale: 'es' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.status).toBe('accepted');
    // The link always comes back so the UI can fall back to copy-and-paste.
    expect(body.url).toContain('ABC');
    expect(inviteEmail.sendInviteEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'friend@example.com',
        inviterName: 'Sam',
        householdName: 'The Kim House',
        locale: 'es',
      })
    );
    // An emailed invite is addressed to one person and admits one (ADR 0047).
    const householdService = await import('../../../src/services/householdService.js');
    expect(householdService.createInvite).toHaveBeenCalledWith('hh-1', 'user-1', 'email');
  });

  it('emailInvite requires admin role', async () => {
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', 'member');
    await mockInviteIdentity();
    const { emailInvite } = await import('../../../src/handlers/households/handler.js');
    const res = (await emailInvite(
      emailInviteEvent({ email: 'friend@example.com' }, memberClaims),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(403);
  });

  it('emailInvite rejects a body that is not an email address', async () => {
    await mockInviteIdentity();
    const { emailInvite } = await import('../../../src/handlers/households/handler.js');
    const res = (await emailInvite(
      emailInviteEvent({ email: 'not-an-address' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(400);
  });

  it('emailInvite mints no invite code when it cannot name the sender', async () => {
    // An invite that cannot say who it is from is the shape we refuse, and a
    // refused invite must not leave a live code behind.
    await mockInviteIdentity({ inviterName: null });
    const householdService = await import('../../../src/services/householdService.js');
    const inviteEmail = await import('../../../src/services/inviteEmail.js');
    const { emailInvite } = await import('../../../src/handlers/households/handler.js');

    const res = (await emailInvite(
      emailInviteEvent({ email: 'friend@example.com' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(503);
    expect(householdService.createInvite).not.toHaveBeenCalled();
    expect(inviteEmail.sendInviteEmail).not.toHaveBeenCalled();
  });

  it('emailInvite answers 429 when the household has spent its daily allowance', async () => {
    await mockInviteIdentity();
    const inviteEmail = await import('../../../src/services/inviteEmail.js');
    vi.mocked(inviteEmail.sendInviteEmail).mockResolvedValueOnce('rate_limited');
    const { emailInvite } = await import('../../../src/handlers/households/handler.js');

    const res = (await emailInvite(
      emailInviteEvent({ email: 'friend@example.com' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(429);
  });

  it('emailInvite never claims a send that did not happen', async () => {
    await mockInviteIdentity();
    const inviteEmail = await import('../../../src/services/inviteEmail.js');
    vi.mocked(inviteEmail.sendInviteEmail).mockResolvedValueOnce('unavailable');
    const { emailInvite } = await import('../../../src/handlers/households/handler.js');

    const res = (await emailInvite(
      emailInviteEvent({ email: 'friend@example.com' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;

    const body = JSON.parse(res.body);
    expect(body.status).toBe('unavailable');
    expect(body.url).toContain('ABC');
  });

  it('joinHousehold tells the household, naming whoever minted the invite', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const householdEmails = await import('../../../src/services/householdEmails.js');
    const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getInvite).mockResolvedValueOnce({
      code: 'CODE',
      householdId: 'hh-9',
      createdBy: 'inviter-1',
      createdAt: '',
      expiresAt: '2099-01-01',
      maxUses: 5,
      uses: 0,
    });
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
      id: 'hh-9',
      name: 'Home',
      createdAt: '',
      createdBy: 'admin',
    });
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Bob');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(null);
    vi.mocked(householdService.addMember).mockResolvedValueOnce({
      householdId: 'hh-9',
      userId: 'user-2',
      name: 'Bob',
      email: 'b@b.com',
      role: 'member',
      joinedAt: '',
    });
    const event = buildEvent(
      { sub: 'user-2', email: 'b@b.com' },
      { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
    );

    const res = (await joinHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(200);
    expect(householdEmails.notifyMemberJoined).toHaveBeenCalledWith({
      householdId: 'hh-9',
      joinedUserId: 'user-2',
      invitedBy: 'inviter-1',
    });
  });

  it('joinHousehold still succeeds when the join email cannot be queued', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const householdEmails = await import('../../../src/services/householdEmails.js');
    vi.mocked(householdEmails.notifyMemberJoined).mockRejectedValueOnce(new Error('ddb down'));
    const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getInvite).mockResolvedValueOnce({
      code: 'CODE',
      householdId: 'hh-9',
      createdBy: 'inviter-1',
      createdAt: '',
      expiresAt: '2099-01-01',
      maxUses: 5,
      uses: 0,
    });
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
      id: 'hh-9',
      name: 'Home',
      createdAt: '',
      createdBy: 'admin',
    });
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Bob');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(null);
    vi.mocked(householdService.addMember).mockResolvedValueOnce({
      householdId: 'hh-9',
      userId: 'user-2',
      name: 'Bob',
      email: 'b@b.com',
      role: 'member',
      joinedAt: '',
    });
    const event = buildEvent(
      { sub: 'user-2', email: 'b@b.com' },
      { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
    );

    const res = (await joinHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(200);
  });

  it('validateInvite returns valid:false for unknown code', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const { validateInvite } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getInvite).mockResolvedValueOnce(null);
    const res = (await validateInvite(
      buildEvent(null, { pathParameters: { inviteCode: 'NOPE' } }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).valid).toBe(false);
  });

  it('joinHousehold rejects already-in-household users', async () => {
    const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
    const event = buildEvent(adminClaims, {
      httpMethod: 'POST',
      pathParameters: { inviteCode: 'CODE' },
    });
    const res = (await joinHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(400);
  });

  it('joinHousehold rejects invalid invite', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getInvite).mockResolvedValueOnce(null);
    const event = buildEvent(
      { sub: 'user-2', email: 'b@b.com' },
      { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
    );
    const res = (await joinHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(400);
  });

  // --- Invites are counted and can be turned off (ADR 0047) ----------------

  const openInvite = {
    code: 'CODE',
    householdId: 'hh-9',
    createdBy: 'admin',
    createdAt: '2026-11-01T00:00:00.000Z',
    expiresAt: '2099-01-01T00:00:00.000Z',
    maxUses: 5,
    uses: 0,
  };
  const homeNine = { id: 'hh-9', name: 'Home', createdAt: '', createdBy: 'admin' };

  it('validateInvite answers valid:false for an invite the household turned off', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const { validateInvite } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getInvite).mockResolvedValueOnce(openInvite);
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
      ...homeNine,
      invitesRevokedAt: '2026-11-02T00:00:00.000Z',
    });
    vi.mocked(householdService.inviteRevokedByHousehold).mockReturnValueOnce(true);
    const res = (await validateInvite(
      buildEvent(null, { pathParameters: { inviteCode: 'CODE' } }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    // The same answer as an unknown code: no household name is given away.
    expect(JSON.parse(res.body)).toEqual({ valid: false });
  });

  it('joinHousehold refuses an invite the household turned off, and adds nobody', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getInvite).mockResolvedValueOnce(openInvite);
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce(homeNine);
    vi.mocked(householdService.inviteRevokedByHousehold).mockReturnValueOnce(true);
    const res = (await joinHousehold(
      buildEvent(
        { sub: 'user-2', email: 'b@b.com' },
        { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
      ),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).message).toBe('Invalid or expired invite');
    expect(householdService.addMember).not.toHaveBeenCalled();
  });

  it('joinHousehold answers 400 when the invite ran out between the lookup and the write', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getInvite).mockResolvedValueOnce(openInvite);
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce(homeNine);
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Bob');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(null);
    vi.mocked(householdService.addMember).mockRejectedValueOnce(
      Object.assign(new Error('Invite is no longer valid'), { name: 'InviteUnavailableError' })
    );
    const res = (await joinHousehold(
      buildEvent(
        { sub: 'user-2', email: 'b@b.com' },
        { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
      ),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).message).toBe('Invalid or expired invite');
    expect(cognitoUsers.setHouseholdClaims).not.toHaveBeenCalled();
  });

  it("revokeInvites turns off the household's invites and says when", async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const { revokeInvites } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.revokeHouseholdInvites).mockResolvedValueOnce(
      '2026-11-17T12:00:00.000Z'
    );
    const res = (await revokeInvites(
      buildEvent(adminClaims, { httpMethod: 'DELETE', pathParameters: { id: 'hh-1' } }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ revokedAt: '2026-11-17T12:00:00.000Z' });
    expect(householdService.revokeHouseholdInvites).toHaveBeenCalledWith('hh-1');
  });

  it("revokeInvites is admin-only, and only for the caller's own household", async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const { revokeInvites } = await import('../../../src/handlers/households/handler.js');
    const other = (await revokeInvites(
      buildEvent(adminClaims, { httpMethod: 'DELETE', pathParameters: { id: 'hh-other' } }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(other.statusCode).toBe(403);

    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', 'member');
    const member = (await revokeInvites(
      buildEvent(memberClaims, { httpMethod: 'DELETE', pathParameters: { id: 'hh-1' } }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(member.statusCode).toBe(403);
    expect(householdService.revokeHouseholdInvites).not.toHaveBeenCalled();
  });

  it('removeMember refuses self-removal', async () => {
    const { removeMember } = await import('../../../src/handlers/households/handler.js');
    const event = buildEvent(adminClaims, {
      httpMethod: 'DELETE',
      pathParameters: { householdId: 'hh-1', userId: 'user-1' },
    });
    const res = (await removeMember(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(400);
  });

  it('removeMember 404s when member not found', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const { removeMember } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(null);
    const event = buildEvent(adminClaims, {
      httpMethod: 'DELETE',
      pathParameters: { householdId: 'hh-1', userId: 'user-2' },
    });
    const res = (await removeMember(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(404);
  });

  it('removeMember clears claims when removed from the claim household with no other memberships', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const accountCleanup = await import('../../../src/services/accountCleanup.js');
    const { removeMember } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce({
      householdId: 'hh-1',
      userId: 'user-2',
      name: 'Bob',
      email: 'b@b.com',
      role: 'member',
      joinedAt: '',
    });
    vi.mocked(householdService.removeMember).mockResolvedValueOnce(undefined);
    // hh-1 IS user-2's claim household, and they have no other memberships.
    vi.mocked(cognitoUsers.getHouseholdClaims).mockResolvedValueOnce({
      householdId: 'hh-1',
      role: 'member',
    });
    vi.mocked(householdService.getMembershipsByUser).mockResolvedValueOnce([]);
    vi.mocked(cognitoUsers.clearHouseholdClaims).mockResolvedValueOnce(undefined);
    const event = buildEvent(adminClaims, {
      httpMethod: 'DELETE',
      pathParameters: { householdId: 'hh-1', userId: 'user-2' },
    });
    const res = (await removeMember(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(204);
    expect(accountCleanup.anonymizeUserInHousehold).toHaveBeenCalledWith('hh-1', 'user-2');
    // #449: the credentials they minted are revoked, and STRICTLY BEFORE the
    // anonymisation sweep — that sweep rewrites `createdBy` to the deleted-user
    // id on the very rows revocation has to identify, so the reverse order
    // would leave them live and unattributable forever.
    expect(accountCleanup.revokeCredentialsCreatedBy).toHaveBeenCalledWith('hh-1', 'user-2');
    expect(
      vi.mocked(accountCleanup.revokeCredentialsCreatedBy).mock.invocationCallOrder[0]
    ).toBeLessThan(vi.mocked(accountCleanup.anonymizeUserInHousehold).mock.invocationCallOrder[0]);
    expect(cognitoUsers.clearHouseholdClaims).toHaveBeenCalledWith('user-2');
    expect(cognitoUsers.setHouseholdClaims).not.toHaveBeenCalled();
  });

  it('removeMember on a SECONDARY household preserves the claim household untouched', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const { removeMember } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce({
      householdId: 'hh-1',
      userId: 'user-2',
      name: 'Bob',
      email: 'b@b.com',
      role: 'member',
      joinedAt: '',
    });
    vi.mocked(householdService.removeMember).mockResolvedValueOnce(undefined);
    // user-2's claim household is hh-OTHER; being removed from hh-1 must not
    // log them out of hh-OTHER (the pre-fix bug: unconditional clear).
    vi.mocked(cognitoUsers.getHouseholdClaims).mockResolvedValueOnce({
      householdId: 'hh-other',
      role: 'admin',
    });
    const event = buildEvent(adminClaims, {
      httpMethod: 'DELETE',
      pathParameters: { householdId: 'hh-1', userId: 'user-2' },
    });
    const res = (await removeMember(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(204);
    expect(cognitoUsers.clearHouseholdClaims).not.toHaveBeenCalled();
    expect(cognitoUsers.setHouseholdClaims).not.toHaveBeenCalled();
    expect(householdService.getMembershipsByUser).not.toHaveBeenCalled();
  });

  it('removeMember from the claim household re-points claims at a remaining membership', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const { removeMember } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce({
      householdId: 'hh-1',
      userId: 'user-2',
      name: 'Bob',
      email: 'b@b.com',
      role: 'member',
      joinedAt: '',
    });
    vi.mocked(householdService.removeMember).mockResolvedValueOnce(undefined);
    vi.mocked(cognitoUsers.getHouseholdClaims).mockResolvedValueOnce({
      householdId: 'hh-1',
      role: 'member',
    });
    vi.mocked(householdService.getMembershipsByUser).mockResolvedValueOnce([
      { householdId: 'hh-2', role: 'admin', name: 'Cabin', joinedAt: '' },
    ]);
    vi.mocked(cognitoUsers.setHouseholdClaims).mockResolvedValueOnce(undefined);
    const event = buildEvent(adminClaims, {
      httpMethod: 'DELETE',
      pathParameters: { householdId: 'hh-1', userId: 'user-2' },
    });
    const res = (await removeMember(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(204);
    expect(cognitoUsers.setHouseholdClaims).toHaveBeenCalledWith('user-2', 'hh-2', 'admin');
    expect(cognitoUsers.clearHouseholdClaims).not.toHaveBeenCalled();
  });

  it('updateMemberRole refuses self-demotion', async () => {
    const { updateMemberRole } = await import('../../../src/handlers/households/handler.js');
    const event = buildEvent(adminClaims, {
      httpMethod: 'PUT',
      pathParameters: { householdId: 'hh-1', userId: 'user-1' },
      body: JSON.stringify({ role: 'member' }),
      headers: { 'content-type': 'application/json' },
    });
    const res = (await updateMemberRole(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(400);
  });

  it('updateMemberRole writes role + Cognito claim when this is the claim household', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const { updateMemberRole } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce({
      householdId: 'hh-1',
      userId: 'user-2',
      name: 'B',
      email: 'b@b.com',
      role: 'member',
      joinedAt: '',
    });
    vi.mocked(householdService.setMemberRole).mockResolvedValueOnce({
      householdId: 'hh-1',
      userId: 'user-2',
      name: 'B',
      email: 'b@b.com',
      role: 'admin',
      joinedAt: '',
    });
    vi.mocked(cognitoUsers.getHouseholdClaims).mockResolvedValueOnce({
      householdId: 'hh-1',
      role: 'member',
    });
    vi.mocked(cognitoUsers.setHouseholdClaims).mockResolvedValueOnce(undefined);
    const event = buildEvent(adminClaims, {
      httpMethod: 'PUT',
      pathParameters: { householdId: 'hh-1', userId: 'user-2' },
      body: JSON.stringify({ role: 'admin' }),
      headers: { 'content-type': 'application/json' },
    });
    const res = (await updateMemberRole(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(cognitoUsers.setHouseholdClaims).toHaveBeenCalledWith('user-2', 'hh-1', 'admin');
  });

  it('updateMemberRole does NOT rewrite claims when the target claims a different household', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const { updateMemberRole } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce({
      householdId: 'hh-1',
      userId: 'user-2',
      name: 'B',
      email: 'b@b.com',
      role: 'member',
      joinedAt: '',
    });
    vi.mocked(householdService.setMemberRole).mockResolvedValueOnce({
      householdId: 'hh-1',
      userId: 'user-2',
      name: 'B',
      email: 'b@b.com',
      role: 'admin',
      joinedAt: '',
    });
    // user-2's default household is hh-other: a role change in hh-1 must not
    // hijack their default household (the pre-fix bug: unconditional set).
    vi.mocked(cognitoUsers.getHouseholdClaims).mockResolvedValueOnce({
      householdId: 'hh-other',
      role: 'member',
    });
    const event = buildEvent(adminClaims, {
      httpMethod: 'PUT',
      pathParameters: { householdId: 'hh-1', userId: 'user-2' },
      body: JSON.stringify({ role: 'admin' }),
      headers: { 'content-type': 'application/json' },
    });
    const res = (await updateMemberRole(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(cognitoUsers.setHouseholdClaims).not.toHaveBeenCalled();
  });

  it('joinHousehold maps the addMember conditional-write race to "already a member"', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getInvite).mockResolvedValueOnce({
      code: 'CODE',
      householdId: 'hh-9',
      createdBy: 'admin',
      createdAt: '',
      expiresAt: '2099-01-01',
      maxUses: 5,
      uses: 0,
    });
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
      id: 'hh-9',
      name: 'Home',
      createdAt: '',
      createdBy: 'admin',
    });
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Bob');
    // Pre-check sees no member row…
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(null);
    // …but a concurrent join wins the transacted conditional Put (the
    // service surfaces the member-row CancellationReason under the
    // long-established ConditionalCheckFailedException name).
    vi.mocked(householdService.addMember).mockRejectedValueOnce(
      Object.assign(new Error('exists'), { name: 'ConditionalCheckFailedException' })
    );
    const event = buildEvent(
      { sub: 'user-2', email: 'b@b.com' },
      { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
    );
    const res = (await joinHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatch(/already a member/i);
    expect(cognitoUsers.setHouseholdClaims).not.toHaveBeenCalled();
  });

  it('joinHousehold returns 402 (not 400) when the transacted member cap loses', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getInvite).mockResolvedValueOnce({
      code: 'CODE',
      householdId: 'hh-9',
      createdBy: 'admin',
      createdAt: '',
      expiresAt: '2099-01-01',
      maxUses: 5,
      uses: 0,
    });
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
      id: 'hh-9',
      name: 'Home',
      createdAt: '',
      createdBy: 'admin',
    });
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Bob');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(null);
    // The memberCount increment lost against the plan cap inside the
    // service's TransactWriteCommand (e.g. a concurrent join took the last
    // Garden slot) — distinguishable from duplicate-join by error name.
    // Seedling: Garden and Greenhouse have no member cap to lose (ADR 0014).
    const billing = await import('../../../src/services/billing.js');
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({ planId: 'seedling' });
    vi.mocked(householdService.addMember).mockRejectedValueOnce(
      Object.assign(new Error('Member limit of 3 reached'), { name: 'PlanLimitError' })
    );
    const event = buildEvent(
      { sub: 'user-2', email: 'b@b.com' },
      { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
    );
    const res = (await joinHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({ planId: 'garden' });
    expect(res.statusCode).toBe(402);
    // Seedling has no member cap since ADR 0050, so there is no number to
    // name; the refusal must still be a 402 and must never print "null".
    expect(res.body).toMatch(/cannot take another member right now/);
    expect(res.body).not.toMatch(/null/);
    expect(cognitoUsers.setHouseholdClaims).not.toHaveBeenCalled();
  });

  it('getActivity blocks cross-household callers', async () => {
    const { getActivity } = await import('../../../src/handlers/households/handler.js');
    const event = buildEvent(adminClaims, { pathParameters: { id: 'hh-other' } });
    const res = (await getActivity(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(403);
  });

  it('getActivity returns recent activity envelopes', async () => {
    const activity = await import('../../../src/services/activity.js');
    const { getActivity } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(activity.listActivity).mockResolvedValueOnce([
      {
        id: 'c1',
        type: 'task.completed',
        householdId: 'hh-1',
        actorId: 'u',
        actorName: 'A',
        occurredAt: '',
        payload: { plantId: 'p1', taskId: 't1', taskType: 'water', notes: null },
      },
    ]);
    const event = buildEvent(adminClaims, { pathParameters: { id: 'hh-1' } });
    const res = (await getActivity(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toHaveLength(1);
  });

  it('joinHousehold sets member claims after adding to household', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(householdService.getInvite).mockResolvedValueOnce({
      code: 'CODE',
      householdId: 'hh-9',
      createdBy: 'admin',
      createdAt: '',
      expiresAt: '2099-01-01',
      maxUses: 5,
      uses: 0,
    });
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
      id: 'hh-9',
      name: 'Home',
      createdAt: '',
      createdBy: 'admin',
    });
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Bob');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(null);
    vi.mocked(householdService.addMember).mockResolvedValueOnce({
      householdId: 'hh-9',
      userId: 'user-2',
      name: 'Bob',
      email: 'b@b.com',
      role: 'member',
      joinedAt: '',
    });
    vi.mocked(cognitoUsers.setHouseholdClaims).mockResolvedValueOnce(undefined);
    const event = buildEvent(
      { sub: 'user-2', email: 'b@b.com' },
      { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
    );
    const res = (await joinHousehold(event, fakeContext, () => {})) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    // Cap enforcement moved into the service transaction — the handler hands
    // the plan's member limit down (default billing mock = garden, whose
    // member cap is `null`/unlimited per ADR 0014) and no longer pre-counts
    // member rows.
    expect(householdService.addMember).toHaveBeenCalledWith(
      'hh-9',
      'user-2',
      'Bob',
      'b@b.com',
      null,
      'member',
      // The join takes one of this invite's uses in the same transaction.
      expect.objectContaining({ code: 'CODE', maxUses: 5 })
    );
    // The roster IS read after the join now, to address the "someone joined
    // your household" email (#431). What must not come back is the pre-count
    // the cap used to depend on, so this asserts ordering rather than
    // absence: any roster read happens strictly after addMember.
    const addMemberOrder = vi.mocked(householdService.addMember).mock.invocationCallOrder[0];
    for (const order of vi.mocked(householdService.getHouseholdMembers).mock.invocationCallOrder) {
      expect(order).toBeGreaterThan(addMemberOrder);
    }
    expect(cognitoUsers.setHouseholdClaims).toHaveBeenCalledWith('user-2', 'hh-9', 'member');
  });

  it.each(['unpaid', 'incomplete'])(
    'joinHousehold hands down the SEEDLING member cap when the Greenhouse subscription is %s',
    async (status) => {
      // Greenhouse members is UNLIMITED (`null`), Seedling's is 3 (ADR
      // 0014). Before the fix the cap followed planId alone, so an unpaid
      // Greenhouse household kept an uncapped roster for the whole of
      // Stripe's dunning cycle.
      const householdService = await import('../../../src/services/householdService.js');
      const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
      const billing = await import('../../../src/services/billing.js');
      const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'greenhouse',
        status,
      });
      vi.mocked(householdService.getInvite).mockResolvedValueOnce({
        code: 'CODE',
        householdId: 'hh-9',
        createdBy: 'admin',
        createdAt: '',
        expiresAt: '2099-01-01',
        maxUses: 5,
        uses: 0,
      });
      vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
        id: 'hh-9',
        name: 'Home',
        createdAt: '',
        createdBy: 'admin',
      });
      vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Bob');
      vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(null);
      vi.mocked(householdService.addMember).mockResolvedValueOnce({
        householdId: 'hh-9',
        userId: 'user-2',
        name: 'Bob',
        email: 'b@b.com',
        role: 'member',
        joinedAt: '',
      });
      vi.mocked(cognitoUsers.setHouseholdClaims).mockResolvedValueOnce(undefined);
      const event = buildEvent(
        { sub: 'user-2', email: 'b@b.com' },
        { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
      );
      await joinHousehold(event, fakeContext, () => {});
      expect(householdService.addMember).toHaveBeenCalledWith(
        'hh-9',
        'user-2',
        'Bob',
        'b@b.com',
        // Seedling's member cap: none (ADR 0050). What matters is that it
        // is the ENTITLED plan's value that is handed down.
        null,
        'member',
        // The join takes one of this invite's uses in the same transaction.
        expect.objectContaining({ code: 'CODE', maxUses: 5 })
      );
    }
  );

  it('joinHousehold keeps the full Greenhouse member cap while the subscription is active', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const billing = await import('../../../src/services/billing.js');
    const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
      planId: 'greenhouse',
      status: 'active',
    });
    vi.mocked(householdService.getInvite).mockResolvedValueOnce({
      code: 'CODE',
      householdId: 'hh-9',
      createdBy: 'admin',
      createdAt: '',
      expiresAt: '2099-01-01',
      maxUses: 5,
      uses: 0,
    });
    vi.mocked(householdService.getHousehold).mockResolvedValueOnce({
      id: 'hh-9',
      name: 'Home',
      createdAt: '',
      createdBy: 'admin',
    });
    vi.mocked(cognitoUsers.getUserName).mockResolvedValueOnce('Bob');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(null);
    vi.mocked(householdService.addMember).mockResolvedValueOnce({
      householdId: 'hh-9',
      userId: 'user-2',
      name: 'Bob',
      email: 'b@b.com',
      role: 'member',
      joinedAt: '',
    });
    vi.mocked(cognitoUsers.setHouseholdClaims).mockResolvedValueOnce(undefined);
    const event = buildEvent(
      { sub: 'user-2', email: 'b@b.com' },
      { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
    );
    await joinHousehold(event, fakeContext, () => {});
    expect(householdService.addMember).toHaveBeenCalledWith(
      'hh-9',
      'user-2',
      'Bob',
      'b@b.com',
      null,
      'member',
      // The join takes one of this invite's uses in the same transaction.
      expect.objectContaining({ code: 'CODE', maxUses: 5 })
    );
  });

  it('joinHousehold repairs Cognito claims on retry after the member write committed', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const { joinHousehold } = await import('../../../src/handlers/households/handler.js');
    const invite = {
      code: 'CODE',
      householdId: 'hh-9',
      createdBy: 'admin',
      createdAt: '',
      expiresAt: '2099-01-01',
      maxUses: 5,
      uses: 0,
    };
    const household = {
      id: 'hh-9',
      name: 'Home',
      createdAt: '',
      createdBy: 'admin',
    };
    const member = {
      householdId: 'hh-9',
      userId: 'user-2',
      name: 'Bob',
      email: 'b@b.com',
      role: 'member' as const,
      joinedAt: '',
    };
    vi.mocked(householdService.getInvite).mockResolvedValue(invite);
    vi.mocked(householdService.getHousehold).mockResolvedValue(household);
    vi.mocked(cognitoUsers.getUserName).mockResolvedValue('Bob');
    vi.mocked(householdService.getMemberByUserId)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(member);
    vi.mocked(householdService.addMember).mockResolvedValueOnce(member);
    vi.mocked(cognitoUsers.setHouseholdClaims)
      .mockRejectedValueOnce(new Error('Cognito timeout after DynamoDB commit'))
      .mockResolvedValueOnce(undefined);
    const event = () =>
      buildEvent(
        { sub: 'user-2', email: 'b@b.com' },
        { httpMethod: 'POST', pathParameters: { inviteCode: 'CODE' } }
      );

    const first = (await joinHousehold(event(), fakeContext, () => {})) as APIGatewayProxyResult;
    const retry = (await joinHousehold(event(), fakeContext, () => {})) as APIGatewayProxyResult;

    expect(first.statusCode).toBe(500);
    expect(retry.statusCode).toBe(200);
    expect(JSON.parse(retry.body)).toMatchObject({ id: 'hh-9', name: 'Home' });
    expect(householdService.addMember).toHaveBeenCalledOnce();
    expect(cognitoUsers.setHouseholdClaims).toHaveBeenCalledTimes(2);
  });
});

describe('households handler — PUT /households/{id}/escalation (ADR 0018)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    // Same membership/rate-limit reset as the main block: this describe is a
    // sibling, so it must warm the admin caller itself.
    const { __resetMembershipCacheForTests } = await import('../../../src/middleware/auth.js');
    __resetMembershipCacheForTests();
    const { __resetRateLimitForTests } = await import('../../../src/middleware/rateLimit.js');
    __resetRateLimitForTests();
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', 'admin');
  });

  function escalationEvent(claims: Record<string, unknown>, body: unknown, id = 'hh-1') {
    return buildEvent(claims, {
      httpMethod: 'PUT',
      pathParameters: { id },
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });
  }

  it('stores a valid rule for an admin on a toolkit plan', async () => {
    const escalation = await import('../../../src/services/escalation.js');
    vi.mocked(escalation.setEscalationRule).mockResolvedValueOnce(7);
    const { setEscalationRule } = await import('../../../src/handlers/households/handler.js');
    const res = (await setEscalationRule(
      escalationEvent(adminClaims, { escalateAfterDays: 7 }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ escalateAfterDays: 7 });
    expect(escalation.setEscalationRule).toHaveBeenCalledWith('hh-1', 7);
  });

  it('clears the rule with null', async () => {
    const escalation = await import('../../../src/services/escalation.js');
    vi.mocked(escalation.setEscalationRule).mockResolvedValueOnce(null);
    const { setEscalationRule } = await import('../../../src/handlers/households/handler.js');
    const res = (await setEscalationRule(
      escalationEvent(adminClaims, { escalateAfterDays: null }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(escalation.setEscalationRule).toHaveBeenCalledWith('hh-1', null);
  });

  it('enforces the 5-day floor at the edge (400) before touching the service', async () => {
    const escalation = await import('../../../src/services/escalation.js');
    const { setEscalationRule } = await import('../../../src/handlers/households/handler.js');
    const res = (await setEscalationRule(
      escalationEvent(adminClaims, { escalateAfterDays: 4 }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(400);
    expect(escalation.setEscalationRule).not.toHaveBeenCalled();
  });

  it('is admin-only (403 for a member)', async () => {
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', 'member');
    const escalation = await import('../../../src/services/escalation.js');
    const { setEscalationRule } = await import('../../../src/handlers/households/handler.js');
    const res = (await setEscalationRule(
      escalationEvent(memberClaims, { escalateAfterDays: 7 }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(403);
    expect(escalation.setEscalationRule).not.toHaveBeenCalled();
  });

  it('is plan-gated: 402 without the household toolkit, and nothing is stored', async () => {
    const billing = await import('../../../src/services/billing.js');
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
      planId: 'seedling',
    } as never);
    const escalation = await import('../../../src/services/escalation.js');
    const { setEscalationRule } = await import('../../../src/handlers/households/handler.js');
    const res = (await setEscalationRule(
      escalationEvent(adminClaims, { escalateAfterDays: 7 }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(402);
    expect(JSON.parse(res.body).message).toMatch(/household toolkit/);
    expect(escalation.setEscalationRule).not.toHaveBeenCalled();
  });

  it.each(['unpaid', 'paused'])(
    'is entitlement-gated: 402 while the card has failed (%s), and nothing is stored (#476)',
    async (status) => {
      // Turning auto-handoff ON starts a new class of email for the whole
      // household — a new grant. The stored rule of a household that was
      // already on is left alone and separately gated at scan time in
      // services/escalation.ts, so nothing needs cleaning up.
      const billing = await import('../../../src/services/billing.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'garden',
        status,
      } as never);
      const escalation = await import('../../../src/services/escalation.js');
      const { setEscalationRule } = await import('../../../src/handlers/households/handler.js');
      const res = (await setEscalationRule(
        escalationEvent(adminClaims, { escalateAfterDays: 7 }),
        fakeContext,
        () => {}
      )) as APIGatewayProxyResult;
      expect(res.statusCode).toBe(402);
      expect(escalation.setEscalationRule).not.toHaveBeenCalled();
    }
  );

  it('still stores the rule for a lifetime Garden owner after a later cancellation (#476)', async () => {
    const billing = await import('../../../src/services/billing.js');
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
      planId: 'seedling',
      status: 'canceled',
      lifetimePlanId: 'garden',
    } as never);
    const escalation = await import('../../../src/services/escalation.js');
    vi.mocked(escalation.setEscalationRule).mockResolvedValueOnce(7);
    const { setEscalationRule } = await import('../../../src/handlers/households/handler.js');
    const res = (await setEscalationRule(
      escalationEvent(adminClaims, { escalateAfterDays: 7 }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(escalation.setEscalationRule).toHaveBeenCalledWith('hh-1', 7);
  });

  it('refuses another household’s id (403)', async () => {
    const { setEscalationRule } = await import('../../../src/handlers/households/handler.js');
    const res = (await setEscalationRule(
      escalationEvent(adminClaims, { escalateAfterDays: 7 }, 'hh-other'),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(403);
  });

  it('maps the service range error to 400 (defence in depth)', async () => {
    const escalation = await import('../../../src/services/escalation.js');
    vi.mocked(escalation.setEscalationRule).mockRejectedValueOnce(
      Object.assign(new Error('too low'), { name: 'EscalationRuleRangeError' })
    );
    const { setEscalationRule } = await import('../../../src/handlers/households/handler.js');
    const res = (await setEscalationRule(
      escalationEvent(adminClaims, { escalateAfterDays: 7 }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(400);
  });
});

/**
 * Sitter links are open to every household member (ADR 0015), not only
 * admins. The revocation model keeps that safe: an admin may revoke any of
 * the household's links, a member only the ones they created, and every
 * create/revoke is an activity event that names the actor.
 */
describe('sitter links — member access and revocation model', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const link = (overrides: Record<string, unknown> = {}) => ({
    id: 'link-1',
    token: 'a'.repeat(64),
    householdId: 'hh-1',
    createdBy: 'user-1',
    createdAt: '2026-09-01T00:00:00.000Z',
    startsAt: '2026-09-01T00:00:00.000Z',
    expiresAt: new Date(Date.now() + 5 * DAY_MS).toISOString(),
    status: 'active',
    label: 'Holiday plants',
    ...overrides,
  });

  async function warm(role: 'admin' | 'member') {
    const { __resetMembershipCacheForTests } = await import('../../../src/middleware/auth.js');
    __resetMembershipCacheForTests();
    const { __resetRateLimitForTests } = await import('../../../src/middleware/rateLimit.js');
    __resetRateLimitForTests();
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', role);
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    process.env.FRONTEND_URL = 'https://test.familygreenhouse.net';
    const activity = await import('../../../src/services/activity.js');
    vi.mocked(activity.recordActivity).mockResolvedValue(undefined);
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    vi.mocked(cognitoUsers.getUserName).mockResolvedValue('Chelsea');
    const sitterService = await import('../../../src/services/sitterService.js');
    vi.mocked(sitterService.toSummary).mockImplementation((l) => {
      const { token: _token, ...rest } = l as never as Record<string, unknown>;
      void _token;
      return rest as never;
    });
    vi.mocked(sitterService.listSitterLinks).mockResolvedValue([]);
    vi.mocked(sitterService.createSitterLink).mockResolvedValue(link() as never);
    vi.mocked(sitterService.revokeSitterLink).mockResolvedValue(true);
  });

  it('lets a plain member create a link and names them in the activity feed', async () => {
    await warm('member');
    const { createSitterLink } = await import('../../../src/handlers/households/handler.js');
    const activity = await import('../../../src/services/activity.js');
    const res = (await createSitterLink(
      buildEvent(memberClaims, {
        httpMethod: 'POST',
        pathParameters: { id: 'hh-1' },
        body: JSON.stringify({
          expiresAt: new Date(Date.now() + 5 * DAY_MS).toISOString(),
          label: 'Holiday plants',
        }),
      }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(201);
    expect(JSON.parse(res.body).url).toContain('/sit/');
    expect(activity.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'sitter_link.created',
        householdId: 'hh-1',
        actorId: 'user-1',
        actorName: 'Chelsea',
        payload: expect.objectContaining({ linkId: 'link-1', label: 'Holiday plants' }),
      })
    );
    // The token never rides along in the activity payload.
    const call = vi.mocked(activity.recordActivity).mock.calls[0][0];
    expect(JSON.stringify(call)).not.toContain('a'.repeat(64));
  });

  it('refuses (402) an over-cap window on Seedling and names what Garden lifts it to', async () => {
    await warm('member');
    const billing = await import('../../../src/services/billing.js');
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
      planId: 'seedling',
    } as never);
    const sitterService = await import('../../../src/services/sitterService.js');
    const { createSitterLink } = await import('../../../src/handlers/households/handler.js');
    const res = (await createSitterLink(
      buildEvent(memberClaims, {
        httpMethod: 'POST',
        pathParameters: { id: 'hh-1' },
        body: JSON.stringify({ expiresAt: new Date(Date.now() + 8 * DAY_MS).toISOString() }),
      }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(402);
    expect(JSON.parse(res.body).message).toMatch(/up to 7 days.*Garden allows up to 90 days/);
    expect(sitterService.createSitterLink).not.toHaveBeenCalled();
  });

  it.each(['unpaid', 'incomplete', 'paused', 'canceled'])(
    'refuses (402) a Garden-length window while the card has failed (%s) — issuing is a NEW grant (#476)',
    async (status) => {
      // The half of the sitter-link decision that follows the card. A
      // household mid-dunning may not mint a new link or a longer window;
      // the link it already handed out keeps working to its expiry (see
      // tests/unit/handlers/sitter.test.ts).
      await warm('member');
      const billing = await import('../../../src/services/billing.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'garden',
        status,
      } as never);
      const sitterService = await import('../../../src/services/sitterService.js');
      const { createSitterLink } = await import('../../../src/handlers/households/handler.js');
      const res = (await createSitterLink(
        buildEvent(memberClaims, {
          httpMethod: 'POST',
          pathParameters: { id: 'hh-1' },
          body: JSON.stringify({ expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString() }),
        }),
        fakeContext,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(402);
      // Falls back to Seedling's cap, which is the documented downgrade
      // behaviour — not a lockout. A 7-day link is still available.
      expect(JSON.parse(res.body).message).toMatch(/up to 7 days/);
      expect(sitterService.createSitterLink).not.toHaveBeenCalled();
    }
  );

  it.each(['active', 'trialing', undefined])(
    'still issues a 30-day link while the subscription is in good standing (%s) (#476)',
    async (status) => {
      // The paired positive control: the conversion cannot pass by denying
      // everyone. `active`, `trialing` and no recorded status all still get
      // the Garden window.
      await warm('member');
      const billing = await import('../../../src/services/billing.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'garden',
        ...(status ? { status } : {}),
      } as never);
      const { createSitterLink } = await import('../../../src/handlers/households/handler.js');
      const res = (await createSitterLink(
        buildEvent(memberClaims, {
          httpMethod: 'POST',
          pathParameters: { id: 'hh-1' },
          body: JSON.stringify({ expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString() }),
        }),
        fakeContext,
        () => {}
      )) as APIGatewayProxyResult;

      expect(res.statusCode).toBe(201);
    }
  );

  it('still issues a 30-day link for a lifetime Garden owner after a later cancellation (#476)', async () => {
    // The entitlement FLOOR at an issuing gate: `getPlan(sub.planId)` alone
    // resolved this household to Seedling and would have capped it at 7 days
    // — destroying part of a one-time purchase with no refund path.
    await warm('member');
    const billing = await import('../../../src/services/billing.js');
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
      planId: 'seedling',
      status: 'canceled',
      lifetimePlanId: 'garden',
    } as never);
    const { createSitterLink } = await import('../../../src/handlers/households/handler.js');
    const res = (await createSitterLink(
      buildEvent(memberClaims, {
        httpMethod: 'POST',
        pathParameters: { id: 'hh-1' },
        body: JSON.stringify({ expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString() }),
      }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(201);
  });

  it('refuses (402) a second live link on Seedling; ended and revoked rows do not count', async () => {
    await warm('admin');
    const billing = await import('../../../src/services/billing.js');
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({ planId: 'seedling' } as never);
    const sitterService = await import('../../../src/services/sitterService.js');
    const { createSitterLink } = await import('../../../src/handlers/households/handler.js');
    const attempt = () =>
      createSitterLink(
        buildEvent(adminClaims, {
          httpMethod: 'POST',
          pathParameters: { id: 'hh-1' },
          body: JSON.stringify({ expiresAt: new Date(Date.now() + 3 * DAY_MS).toISOString() }),
        }),
        fakeContext,
        () => {}
      ) as Promise<APIGatewayProxyResult>;

    vi.mocked(sitterService.listSitterLinks).mockResolvedValueOnce([link() as never]);
    const blocked = await attempt();
    expect(blocked.statusCode).toBe(402);
    expect(JSON.parse(blocked.body).message).toMatch(/1 live sitter link at a time/);

    vi.mocked(sitterService.listSitterLinks).mockResolvedValueOnce([
      link({ id: 'old', expiresAt: new Date(Date.now() - DAY_MS).toISOString() }) as never,
      link({ id: 'off', status: 'revoked' }) as never,
    ]);
    const allowed = await attempt();
    expect(allowed.statusCode).toBe(201);
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({ planId: 'garden' } as never);
  });

  it('allows a 30-day window with several live links on Garden', async () => {
    await warm('member');
    const sitterService = await import('../../../src/services/sitterService.js');
    vi.mocked(sitterService.listSitterLinks).mockResolvedValueOnce([
      link({ id: 'l1' }) as never,
      link({ id: 'l2' }) as never,
    ]);
    const { createSitterLink } = await import('../../../src/handlers/households/handler.js');
    const res = (await createSitterLink(
      buildEvent(memberClaims, {
        httpMethod: 'POST',
        pathParameters: { id: 'hh-1' },
        body: JSON.stringify({ expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString() }),
      }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(201);
  });

  it('rejects (400) a window past the 90-day ceiling before the plan is even consulted', async () => {
    await warm('member');
    const billing = await import('../../../src/services/billing.js');
    const { createSitterLink } = await import('../../../src/handlers/households/handler.js');
    const res = (await createSitterLink(
      buildEvent(memberClaims, {
        httpMethod: 'POST',
        pathParameters: { id: 'hh-1' },
        body: JSON.stringify({ expiresAt: new Date(Date.now() + 120 * DAY_MS).toISOString() }),
      }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(400);
    expect(billing.getHouseholdSubscription).not.toHaveBeenCalled();
  });

  it('lets a plain member list the household links', async () => {
    await warm('member');
    const sitterService = await import('../../../src/services/sitterService.js');
    vi.mocked(sitterService.listSitterLinks).mockResolvedValueOnce([link() as never]);
    const { listSitterLinks } = await import('../../../src/handlers/households/handler.js');
    const res = (await listSitterLinks(
      buildEvent(memberClaims, { pathParameters: { id: 'hh-1' } }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toHaveLength(1);
    expect(res.body).not.toContain('a'.repeat(64));
  });

  it('lets a member revoke a link they created, and records it', async () => {
    await warm('member');
    const sitterService = await import('../../../src/services/sitterService.js');
    vi.mocked(sitterService.findSitterLink).mockResolvedValueOnce(link() as never);
    const { revokeSitterLink } = await import('../../../src/handlers/households/handler.js');
    const activity = await import('../../../src/services/activity.js');
    const res = (await revokeSitterLink(
      buildEvent(memberClaims, {
        httpMethod: 'DELETE',
        pathParameters: { id: 'hh-1', linkId: 'link-1' },
      }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(204);
    expect(sitterService.revokeSitterLink).toHaveBeenCalledWith('hh-1', 'link-1');
    expect(activity.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sitter_link.revoked', actorName: 'Chelsea' })
    );
  });

  it("refuses (403) a member revoking another member's link, without touching it", async () => {
    await warm('member');
    const sitterService = await import('../../../src/services/sitterService.js');
    vi.mocked(sitterService.findSitterLink).mockResolvedValueOnce(
      link({ createdBy: 'user-2' }) as never
    );
    const { revokeSitterLink } = await import('../../../src/handlers/households/handler.js');
    const res = (await revokeSitterLink(
      buildEvent(memberClaims, {
        httpMethod: 'DELETE',
        pathParameters: { id: 'hh-1', linkId: 'link-1' },
      }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(403);
    expect(sitterService.revokeSitterLink).not.toHaveBeenCalled();
  });

  it("lets an admin revoke any member's link", async () => {
    await warm('admin');
    const sitterService = await import('../../../src/services/sitterService.js');
    vi.mocked(sitterService.findSitterLink).mockResolvedValueOnce(
      link({ createdBy: 'user-2' }) as never
    );
    const { revokeSitterLink } = await import('../../../src/handlers/households/handler.js');
    const res = (await revokeSitterLink(
      buildEvent(adminClaims, {
        httpMethod: 'DELETE',
        pathParameters: { id: 'hh-1', linkId: 'link-1' },
      }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(204);
    expect(sitterService.revokeSitterLink).toHaveBeenCalledWith('hh-1', 'link-1');
  });

  it('404s revoking a link the household does not have', async () => {
    await warm('admin');
    const sitterService = await import('../../../src/services/sitterService.js');
    vi.mocked(sitterService.findSitterLink).mockResolvedValueOnce(null);
    const { revokeSitterLink } = await import('../../../src/handlers/households/handler.js');
    const res = (await revokeSitterLink(
      buildEvent(adminClaims, {
        httpMethod: 'DELETE',
        pathParameters: { id: 'hh-1', linkId: 'nope' },
      }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(404);
  });
});

describe('households handler — PUT /households/{id}/timezone (#342, ADR 0025)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    const { __resetMembershipCacheForTests } = await import('../../../src/middleware/auth.js');
    __resetMembershipCacheForTests();
    const { __resetRateLimitForTests } = await import('../../../src/middleware/rateLimit.js');
    __resetRateLimitForTests();
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', 'admin');
  });

  function tzEvent(claims: Record<string, unknown>, body: unknown, id = 'hh-1') {
    return buildEvent(claims, {
      httpMethod: 'PUT',
      pathParameters: { id },
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });
  }

  const storedHousehold = (timezone: string) =>
    ({
      id: 'hh-1',
      name: 'Home',
      location: null,
      escalateAfterDays: null,
      timezone,
      createdAt: '2026',
      createdBy: 'user-1',
    }) as never;

  it('stores a valid zone for an admin', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    vi.mocked(householdService.setHouseholdTimeZone).mockResolvedValueOnce(
      storedHousehold('America/New_York')
    );
    const { setHouseholdTimeZone } = await import('../../../src/handlers/households/handler.js');
    const res = (await setHouseholdTimeZone(
      tzEvent(adminClaims, { timezone: 'America/New_York' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ timezone: 'America/New_York' });
    expect(householdService.setHouseholdTimeZone).toHaveBeenCalledWith('hh-1', 'America/New_York');
  });

  it('clears the zone with an empty string', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    vi.mocked(householdService.setHouseholdTimeZone).mockResolvedValueOnce(storedHousehold(''));
    const { setHouseholdTimeZone } = await import('../../../src/handlers/households/handler.js');
    const res = (await setHouseholdTimeZone(
      tzEvent(adminClaims, { timezone: '' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ timezone: '' });
    expect(householdService.setHouseholdTimeZone).toHaveBeenCalledWith('hh-1', '');
  });

  it('rejects an unresolvable zone at the edge (400) before touching the service', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const { setHouseholdTimeZone } = await import('../../../src/handlers/households/handler.js');
    const res = (await setHouseholdTimeZone(
      tzEvent(adminClaims, { timezone: 'America/Nowhere' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(400);
    expect(householdService.setHouseholdTimeZone).not.toHaveBeenCalled();
  });

  it('is admin-only (403 for a member), and stores nothing', async () => {
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', 'member');
    const householdService = await import('../../../src/services/householdService.js');
    const { setHouseholdTimeZone } = await import('../../../src/handlers/households/handler.js');
    const res = (await setHouseholdTimeZone(
      tzEvent(memberClaims, { timezone: 'America/New_York' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(403);
    expect(householdService.setHouseholdTimeZone).not.toHaveBeenCalled();
  });

  it('404s when the household row is gone', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    vi.mocked(householdService.setHouseholdTimeZone).mockResolvedValueOnce(null);
    const { setHouseholdTimeZone } = await import('../../../src/handlers/households/handler.js');
    const res = (await setHouseholdTimeZone(
      tzEvent(adminClaims, { timezone: 'UTC' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(404);
  });

  it("an admin cannot set ANOTHER household's zone (403), and nothing is stored", async () => {
    // `requireAdmin()` only proves the caller administers their OWN household.
    // Without the path/claim equality check in the handler, an admin of hh-1
    // could rewrite hh-2's zone — which, once ADR 0025's migration lands,
    // would silently reclassify a stranger's whole task list.
    const householdService = await import('../../../src/services/householdService.js');
    const { setHouseholdTimeZone } = await import('../../../src/handlers/households/handler.js');
    const res = (await setHouseholdTimeZone(
      tzEvent(adminClaims, { timezone: 'America/New_York' }, 'hh-2'),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(403);
    expect(householdService.setHouseholdTimeZone).not.toHaveBeenCalled();
  });

  it('is NOT plan-gated — a zone is correctness, not a paid feature', async () => {
    const billing = await import('../../../src/services/billing.js');
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
      planId: 'seedling',
    } as never);
    const householdService = await import('../../../src/services/householdService.js');
    vi.mocked(householdService.setHouseholdTimeZone).mockResolvedValueOnce(
      storedHousehold('America/New_York')
    );
    const { setHouseholdTimeZone } = await import('../../../src/handlers/households/handler.js');
    const res = (await setHouseholdTimeZone(
      tzEvent(adminClaims, { timezone: 'America/New_York' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(res.statusCode).toBe(200);
  });
});

describe('households handler — POST /households/{id}/leave (#686)', () => {
  const member = (userId: string, role: 'admin' | 'member', name = userId) => ({
    householdId: 'hh-1',
    userId,
    name,
    email: `${userId}@example.com`,
    role,
    joinedAt: '2026-01-01T00:00:00.000Z',
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    const { __resetMembershipCacheForTests } = await import('../../../src/middleware/auth.js');
    __resetMembershipCacheForTests();
    const { __resetRateLimitForTests } = await import('../../../src/middleware/rateLimit.js');
    __resetRateLimitForTests();
    const activity = await import('../../../src/services/activity.js');
    vi.mocked(activity.recordActivity).mockResolvedValue(undefined);
    const accountCleanup = await import('../../../src/services/accountCleanup.js');
    vi.mocked(accountCleanup.revokeCredentialsCreatedBy).mockResolvedValue({
      plantTags: 1,
      sitterLinks: 0,
      kioskLinks: 0,
      cuttingShares: 0,
    });
    vi.mocked(accountCleanup.anonymizeUserInHousehold).mockResolvedValue({
      releasedTasks: 2,
      rotationsUpdated: 1,
      helpAsksAnonymized: 0,
    });
    const householdService = await import('../../../src/services/householdService.js');
    vi.mocked(householdService.getMembershipsByUser).mockResolvedValue([]);
    vi.mocked(householdService.removeMember).mockResolvedValue(undefined);
    vi.mocked(householdService.getHousehold).mockResolvedValue({
      id: 'hh-1',
      name: 'Maple Street',
      createdAt: '',
      createdBy: 'user-9',
    });
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    // Default: the left household is NOT the leaver's claim household.
    vi.mocked(cognitoUsers.getHouseholdClaims).mockResolvedValue({
      householdId: 'hh-home',
      role: 'admin',
    });
    const billing = await import('../../../src/services/billing.js');
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({ planId: 'garden' });
  });

  async function asCaller(role: 'admin' | 'member') {
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', role);
    return role === 'admin' ? adminClaims : memberClaims;
  }

  function leaveEvent(claims: Record<string, unknown>, body?: unknown, id = 'hh-1') {
    return buildEvent(claims, {
      httpMethod: 'POST',
      pathParameters: { id },
      body: body === undefined ? null : JSON.stringify(body),
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
    });
  }

  async function leave(claims: Record<string, unknown>, body?: unknown, id = 'hh-1') {
    const { leaveHousehold } = await import('../../../src/handlers/households/handler.js');
    return (await leaveHousehold(
      leaveEvent(claims, body, id),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
  }

  it('lets a member of a three-person household leave: the shared departure sequence runs, their account and default household are untouched', async () => {
    const claims = await asCaller('member');
    const householdService = await import('../../../src/services/householdService.js');
    const accountCleanup = await import('../../../src/services/accountCleanup.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    const calendarTokens = await import('../../../src/services/calendarTokens.js');
    const deviceTokens = await import('../../../src/services/deviceTokens.js');
    const householdEmails = await import('../../../src/services/householdEmails.js');
    const billing = await import('../../../src/services/billing.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(
      member('user-1', 'member', 'Sam')
    );
    vi.mocked(householdService.getHouseholdMembers).mockResolvedValueOnce([
      member('user-9', 'admin'),
      member('user-1', 'member', 'Sam'),
      member('user-3', 'member'),
    ]);
    vi.mocked(householdService.getMembershipsByUser).mockResolvedValueOnce([
      { householdId: 'hh-home', role: 'admin', name: 'Home', joinedAt: '' },
    ]);

    const res = await leave(claims);

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      householdId: 'hh-1',
      releasedTasks: 2,
      revokedCredentials: { plantTags: 1, sitterLinks: 0, kioskLinks: 0, cuttingShares: 0 },
      defaultHouseholdId: 'hh-home',
      defaultHouseholdRole: 'admin',
      remainingHouseholds: 1,
    });
    // Identity from the JWT: the caller, and only the caller, departs.
    expect(householdService.removeMember).toHaveBeenCalledWith('hh-1', 'user-1');
    // Revocation strictly before anonymisation (#449), both after the member row.
    const order = (fn: unknown) => vi.mocked(fn as never as () => void).mock.invocationCallOrder[0];
    expect(order(householdService.removeMember)).toBeLessThan(
      order(accountCleanup.revokeCredentialsCreatedBy)
    );
    expect(order(accountCleanup.revokeCredentialsCreatedBy)).toBeLessThan(
      order(accountCleanup.anonymizeUserInHousehold)
    );
    expect(calendarTokens.revokeCalendarToken).toHaveBeenCalledWith('user-1', 'hh-1');
    expect(householdEmails.discardQueuedForHousehold).toHaveBeenCalledWith('user-1', 'hh-1');
    // A phone registered while they were in this household stops receiving its reminders.
    expect(deviceTokens.deleteDeviceTokensForHousehold).toHaveBeenCalledWith('user-1', 'hh-1');
    // A secondary household: the default claim is never touched.
    expect(cognitoUsers.setHouseholdClaims).not.toHaveBeenCalled();
    expect(cognitoUsers.clearHouseholdClaims).not.toHaveBeenCalled();
    // A plain member is never asked about billing, and billing is never read.
    expect(billing.getHouseholdSubscription).not.toHaveBeenCalled();
    // The account itself is not part of a leave.
    expect(cognitoUsers.deleteUser).not.toHaveBeenCalled();
    expect(accountCleanup.deleteUserScopedData).not.toHaveBeenCalled();
  });

  it('records the departure in the household feed already anonymised, with the released-task count', async () => {
    const claims = await asCaller('member');
    const householdService = await import('../../../src/services/householdService.js');
    const activity = await import('../../../src/services/activity.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(
      member('user-1', 'member', 'Sam')
    );
    vi.mocked(householdService.getHouseholdMembers).mockResolvedValueOnce([
      member('user-9', 'admin'),
      member('user-1', 'member', 'Sam'),
    ]);
    const res = await leave(claims);
    expect(res.statusCode).toBe(200);
    expect(activity.recordActivity).toHaveBeenCalledWith({
      type: 'member.left',
      householdId: 'hh-1',
      actorId: 'deleted-user',
      actorName: 'Former member',
      payload: { role: 'member', releasedTasks: 2 },
    });
  });

  it("tells the household's admins by name and sends the leaver a confirmation", async () => {
    const claims = await asCaller('member');
    const householdService = await import('../../../src/services/householdService.js');
    const householdEmails = await import('../../../src/services/householdEmails.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(
      member('user-1', 'member', '  Sam  ')
    );
    vi.mocked(householdService.getHouseholdMembers).mockResolvedValueOnce([
      member('user-9', 'admin'),
      member('user-1', 'member', 'Sam'),
    ]);
    vi.mocked(householdService.getMembershipsByUser).mockResolvedValueOnce([]);
    await leave(claims);
    expect(householdEmails.notifyMemberLeft).toHaveBeenCalledWith({
      householdId: 'hh-1',
      leftUserId: 'user-1',
      memberName: 'Sam',
      releasedTasks: 2,
    });
    expect(householdEmails.sendLeaveConfirmation).toHaveBeenCalledWith({
      userId: 'user-1',
      email: 'a@b.com',
      householdName: 'Maple Street',
      releasedTasks: 2,
      remainingHouseholds: 0,
    });
  });

  it('never fails a departure that already happened because an email could not be queued', async () => {
    const claims = await asCaller('member');
    const householdService = await import('../../../src/services/householdService.js');
    const householdEmails = await import('../../../src/services/householdEmails.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(member('user-1', 'member'));
    vi.mocked(householdService.getHouseholdMembers).mockResolvedValueOnce([
      member('user-9', 'admin'),
      member('user-1', 'member'),
    ]);
    vi.mocked(householdEmails.notifyMemberLeft).mockRejectedValueOnce(new Error('ddb down'));
    const res = await leave(claims);
    expect(res.statusCode).toBe(200);
  });

  it('does not send a confirmation that would have to guess how many households remain', async () => {
    const claims = await asCaller('member');
    const householdService = await import('../../../src/services/householdService.js');
    const householdEmails = await import('../../../src/services/householdEmails.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(member('user-1', 'member'));
    vi.mocked(householdService.getHouseholdMembers).mockResolvedValueOnce([
      member('user-9', 'admin'),
      member('user-1', 'member'),
    ]);
    vi.mocked(householdService.getMembershipsByUser).mockRejectedValueOnce(new Error('gsi down'));
    const res = await leave(claims);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).remainingHouseholds).toBeNull();
    expect(householdEmails.sendLeaveConfirmation).not.toHaveBeenCalled();
  });

  it('re-points the default claim when the leaver leaves their default household', async () => {
    const claims = await asCaller('member');
    const householdService = await import('../../../src/services/householdService.js');
    const cognitoUsers = await import('../../../src/services/cognitoUsers.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(member('user-1', 'member'));
    vi.mocked(householdService.getHouseholdMembers).mockResolvedValueOnce([
      member('user-9', 'admin'),
      member('user-1', 'member'),
    ]);
    vi.mocked(cognitoUsers.getHouseholdClaims).mockResolvedValueOnce({
      householdId: 'hh-1',
      role: 'member',
    });
    vi.mocked(householdService.getMembershipsByUser).mockResolvedValue([
      { householdId: 'hh-cabin', role: 'admin', name: 'Cabin', joinedAt: '' },
    ]);
    const res = await leave(claims);
    expect(res.statusCode).toBe(200);
    expect(cognitoUsers.setHouseholdClaims).toHaveBeenCalledWith('user-1', 'hh-cabin', 'admin');
    expect(JSON.parse(res.body)).toMatchObject({
      defaultHouseholdId: 'hh-cabin',
      defaultHouseholdRole: 'admin',
    });
  });

  it('refuses the only member with LAST_MEMBER and changes nothing', async () => {
    const claims = await asCaller('admin');
    const householdService = await import('../../../src/services/householdService.js');
    const accountCleanup = await import('../../../src/services/accountCleanup.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(member('user-1', 'admin'));
    vi.mocked(householdService.getHouseholdMembers).mockResolvedValueOnce([
      member('user-1', 'admin'),
    ]);
    const res = await leave(claims);
    expect(res.statusCode).toBe(409);
    const body = JSON.parse(res.body);
    expect(body.details).toEqual({ code: 'LAST_MEMBER' });
    expect(body.message).toMatch(/only member/);
    expect(householdService.removeMember).not.toHaveBeenCalled();
    expect(accountCleanup.revokeCredentialsCreatedBy).not.toHaveBeenCalled();
    expect(accountCleanup.anonymizeUserInHousehold).not.toHaveBeenCalled();
  });

  it('refuses the sole admin of a household with other members, and the household keeps its admin', async () => {
    const claims = await asCaller('admin');
    const householdService = await import('../../../src/services/householdService.js');
    const accountCleanup = await import('../../../src/services/accountCleanup.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(member('user-1', 'admin'));
    const roster = [member('user-1', 'admin'), member('user-2', 'member')];
    vi.mocked(householdService.getHouseholdMembers).mockResolvedValueOnce(roster);
    const res = await leave(claims);
    expect(res.statusCode).toBe(409);
    const body = JSON.parse(res.body);
    expect(body.details).toEqual({ code: 'LAST_ADMIN' });
    expect(body.message).toMatch(/Make another member an admin/);
    // Nothing that could remove the admin ran, so the household still has one.
    expect(householdService.removeMember).not.toHaveBeenCalled();
    expect(accountCleanup.anonymizeUserInHousehold).not.toHaveBeenCalled();
    expect(roster.filter((m) => m.role === 'admin').map((m) => m.userId)).toEqual(['user-1']);
  });

  it('maps a lost last-admin race (the service guard refusing inside the transaction) to LAST_ADMIN before any cleanup', async () => {
    const claims = await asCaller('admin');
    const householdService = await import('../../../src/services/householdService.js');
    const accountCleanup = await import('../../../src/services/accountCleanup.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(member('user-1', 'admin'));
    vi.mocked(householdService.getHouseholdMembers).mockResolvedValueOnce([
      member('user-1', 'admin'),
      member('user-2', 'admin'),
    ]);
    const lastAdmin = new Error('Cannot remove the last admin');
    lastAdmin.name = 'LastAdminError';
    vi.mocked(householdService.removeMember).mockRejectedValueOnce(lastAdmin);
    const res = await leave(claims);
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).details).toEqual({ code: 'LAST_ADMIN' });
    expect(accountCleanup.revokeCredentialsCreatedBy).not.toHaveBeenCalled();
    expect(accountCleanup.anonymizeUserInHousehold).not.toHaveBeenCalled();
  });

  describe('an admin leaving a paid household', () => {
    async function adminOfTwoAdminHousehold() {
      const claims = await asCaller('admin');
      const householdService = await import('../../../src/services/householdService.js');
      vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(
        member('user-1', 'admin')
      );
      vi.mocked(householdService.getHouseholdMembers).mockResolvedValueOnce([
        member('user-1', 'admin'),
        member('user-2', 'admin'),
      ]);
      return claims;
    }

    it('is refused with BILLING_ACK_REQUIRED while the subscription will renew, and nothing changes', async () => {
      const claims = await adminOfTwoAdminHousehold();
      const billing = await import('../../../src/services/billing.js');
      const householdService = await import('../../../src/services/householdService.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'garden',
        stripeSubscriptionId: 'sub_1',
        status: 'active',
        currentPeriodEnd: '2026-10-01T00:00:00.000Z',
      });
      const res = await leave(claims);
      expect(res.statusCode).toBe(409);
      const body = JSON.parse(res.body);
      expect(body.details).toEqual({
        code: 'BILLING_ACK_REQUIRED',
        planId: 'garden',
        currentPeriodEnd: '2026-10-01T00:00:00.000Z',
      });
      expect(body.message).toMatch(/keeps renewing/);
      expect(householdService.removeMember).not.toHaveBeenCalled();
    });

    it('leaves once acknowledged — and billing is never written', async () => {
      const claims = await adminOfTwoAdminHousehold();
      const billing = await import('../../../src/services/billing.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({
        planId: 'garden',
        stripeSubscriptionId: 'sub_1',
        status: 'active',
      });
      const res = await leave(claims, { acknowledgeBilling: true });
      expect(res.statusCode).toBe(200);
      // The billing module mock exposes only the read; any write the leave
      // path attempted would have thrown "not a function" and failed the test.
      expect(Object.keys(billing)).toEqual(['getHouseholdSubscription']);
    });

    it.each([
      ['set to cancel at period end', { cancelAtPeriodEnd: true, status: 'active' }],
      ['already canceled', { status: 'canceled' }],
      ['past due (still retrying the card) — refused', { status: 'past_due' }],
    ])('subscription %s', async (label, fields) => {
      const claims = await adminOfTwoAdminHousehold();
      const billing = await import('../../../src/services/billing.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'garden',
        stripeSubscriptionId: 'sub_1',
        ...fields,
      });
      const res = await leave(claims);
      expect(res.statusCode).toBe(label.endsWith('refused') ? 409 : 200);
    });

    it('is not asked when the household has no subscription on file (free, lifetime, gift or no-card trial)', async () => {
      const claims = await adminOfTwoAdminHousehold();
      const billing = await import('../../../src/services/billing.js');
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'greenhouse',
        lifetimePlanId: 'greenhouse',
      });
      const res = await leave(claims);
      expect(res.statusCode).toBe(200);
    });

    it('fails closed when the subscription read does not settle: 500, nothing changed', async () => {
      const claims = await adminOfTwoAdminHousehold();
      const billing = await import('../../../src/services/billing.js');
      const householdService = await import('../../../src/services/householdService.js');
      vi.mocked(billing.getHouseholdSubscription).mockRejectedValueOnce(new Error('throttled'));
      const res = await leave(claims);
      expect(res.statusCode).toBe(500);
      expect(householdService.removeMember).not.toHaveBeenCalled();
    });
  });

  it('refuses a path household the request did not resolve to (self only, one household at a time)', async () => {
    const claims = await asCaller('member');
    const householdService = await import('../../../src/services/householdService.js');
    const res = await leave(claims, undefined, 'hh-other');
    expect(res.statusCode).toBe(403);
    expect(householdService.removeMember).not.toHaveBeenCalled();
  });

  it('gives a leaver whose stale default claim names the household a coherent 403 — not a 500 — on a household route', async () => {
    // No cached membership and no X-Household-Id: the claim still says hh-1,
    // but the membership row is gone.
    const { __resetMembershipCacheForTests } = await import('../../../src/middleware/auth.js');
    __resetMembershipCacheForTests();
    const householdService = await import('../../../src/services/householdService.js');
    vi.mocked(householdService.getMemberByUserId).mockResolvedValueOnce(null);
    const res = await leave(memberClaims);
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).message).toBe('User must belong to a household');
    expect(householdService.removeMember).not.toHaveBeenCalled();
  });

  it('rejects an attempt to name someone else in the body', async () => {
    const claims = await asCaller('member');
    const householdService = await import('../../../src/services/householdService.js');
    const res = await leave(claims, { userId: 'user-9' });
    expect(res.statusCode).toBe(400);
    expect(householdService.removeMember).not.toHaveBeenCalled();
  });
});

describe('households handler — GET /households/{id}/audit (#675)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    const { __resetMembershipCacheForTests } = await import('../../../src/middleware/auth.js');
    __resetMembershipCacheForTests();
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', 'admin');
  });

  const auditEvent = (query: Record<string, string> | null = null, claims = adminClaims) =>
    buildEvent(claims, {
      pathParameters: { id: 'hh-1' },
      queryStringParameters: query,
    });

  it('serves a page resolved against the current roster, passing limit and cursor through', async () => {
    const householdAudit = await import('../../../src/services/householdAudit.js');
    const householdService = await import('../../../src/services/householdService.js');
    const { auditMemberRef } = await import('../../../src/models/householdAudit.js');
    vi.mocked(householdAudit.listHouseholdAudit).mockResolvedValueOnce({
      items: [
        {
          id: 'e2',
          kind: 'member.removed',
          occurredAt: '2026-09-18T12:00:00.000Z',
          actorType: 'member',
          actorRef: auditMemberRef('hh-1', 'user-1'),
          targetRef: auditMemberRef('hh-1', 'user-gone'),
          details: { role: 'member', sitterLinks: 2 },
        },
      ],
      nextCursor: 'next-page',
    });
    vi.mocked(householdService.getHouseholdMembers).mockResolvedValueOnce([
      { userId: 'user-1', name: 'Ada', email: 'ada@example.invalid', role: 'admin' },
    ] as never);
    const { getHouseholdAuditLog } = await import('../../../src/handlers/households/handler.js');

    const res = (await getHouseholdAuditLog(
      auditEvent({ limit: '10', cursor: 'this-page' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(200);
    expect(householdAudit.listHouseholdAudit).toHaveBeenCalledWith('hh-1', {
      limit: 10,
      cursor: 'this-page',
    });
    const body = JSON.parse(res.body);
    expect(body).toEqual({
      retentionDays: 30,
      nextCursor: 'next-page',
      items: [
        {
          id: 'e2',
          kind: 'member.removed',
          occurredAt: '2026-09-18T12:00:00.000Z',
          actor: { type: 'member', name: 'Ada' },
          target: { type: 'former_member' },
          details: { role: 'member', sitterLinks: 2 },
          gapBefore: false,
        },
      ],
    });
    // The roster read carries emails; none of them leaves the handler.
    expect(res.body).not.toContain('ada@example.invalid');
  });

  it('fails when the roster cannot be read, rather than showing every actor as a former member', async () => {
    const householdAudit = await import('../../../src/services/householdAudit.js');
    const householdService = await import('../../../src/services/householdService.js');
    vi.mocked(householdAudit.listHouseholdAudit).mockResolvedValueOnce({
      items: [{ id: 'e1', kind: 'member.joined', actorType: 'member', actorRef: 'x' }],
      nextCursor: null,
    });
    vi.mocked(householdService.getHouseholdMembers).mockRejectedValueOnce(new Error('throttled'));
    const { getHouseholdAuditLog } = await import('../../../src/handlers/households/handler.js');

    const res = (await getHouseholdAuditLog(
      auditEvent(),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('former_member');
  });

  it('maps an unreadable cursor to 400 and refuses a non-positive limit before reading', async () => {
    const householdAudit = await import('../../../src/services/householdAudit.js');
    const err = Object.assign(new Error('Invalid audit cursor'), { name: 'AuditCursorError' });
    vi.mocked(householdAudit.listHouseholdAudit).mockRejectedValueOnce(err);
    const { getHouseholdAuditLog } = await import('../../../src/handlers/households/handler.js');

    const bad = (await getHouseholdAuditLog(
      auditEvent({ cursor: 'garbage' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(bad.statusCode).toBe(400);

    const zero = (await getHouseholdAuditLog(
      auditEvent({ limit: '0' }),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;
    expect(zero.statusCode).toBe(400);
    expect(householdAudit.listHouseholdAudit).toHaveBeenCalledTimes(1);
  });

  it('is admin-only', async () => {
    const { setCachedMembership } = await import('../../../src/utils/membershipCache.js');
    setCachedMembership('user-1', 'hh-1', 'member');
    const householdAudit = await import('../../../src/services/householdAudit.js');
    const { getHouseholdAuditLog } = await import('../../../src/handlers/households/handler.js');

    const res = (await getHouseholdAuditLog(
      auditEvent(null, memberClaims),
      fakeContext,
      () => {}
    )) as APIGatewayProxyResult;

    expect(res.statusCode).toBe(403);
    expect(householdAudit.listHouseholdAudit).not.toHaveBeenCalled();
  });
});
