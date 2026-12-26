import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@aws-sdk/lib-dynamodb', () => ({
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
vi.mock('../../../src/services/householdService.js', () => ({
  getHouseholdMembers: vi.fn(),
  getMemberByUserId: vi.fn(),
  getHousehold: vi.fn(),
  listAllHouseholdIds: vi.fn(),
}));
vi.mock('../../../src/services/taskService.js', () => ({
  getTasksDueBy: vi.fn(),
  getTasks: vi.fn(),
}));
vi.mock('../../../src/services/plantService.js', () => ({
  getPlants: vi.fn(),
}));
vi.mock('../../../src/services/notificationPrefs.js', () => ({
  getPreferences: vi.fn(),
  isInDndWindow: vi.fn(() => false),
}));
vi.mock('../../../src/services/emailNotifier.js', () => ({
  sendEmail: vi.fn().mockResolvedValue(true),
}));

vi.mock('../../../src/services/notifier.js', () => ({
  sendToUser: vi.fn(),
}));

const NOW = new Date('2026-09-03T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const overdueBy = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const dueIn = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString();

const ALL_PREFS = {
  email: true,
  memberJoined: true,
  taskUpForGrabs: true,
  coverageUpdates: true,
  careCredit: true,
  timezone: 'UTC',
};

const memberA = {
  householdId: 'hh',
  userId: 'u1',
  name: 'Sam',
  email: 'sam@x.com',
  role: 'admin' as const,
  joinedAt: '',
};
const memberB = {
  householdId: 'hh',
  userId: 'u2',
  name: 'Alex',
  email: 'alex@x.com',
  role: 'member' as const,
  joinedAt: '',
};
const memberC = {
  householdId: 'hh',
  userId: 'u3',
  name: 'Priya',
  email: 'priya@x.com',
  role: 'member' as const,
  joinedAt: '',
};

function conditionalFailure(): Error {
  const err = new Error('conditional');
  err.name = 'ConditionalCheckFailedException';
  return err;
}

async function mockPrefs(byUser: Record<string, Record<string, unknown>> = {}) {
  const prefs = await import('../../../src/services/notificationPrefs.js');
  vi.mocked(prefs.getPreferences).mockImplementation(
    async (userId: string) => ({ userId, ...ALL_PREFS, ...byUser[userId] }) as never
  );
}

async function mockRoster(members = [memberA, memberB]) {
  const householdService = await import('../../../src/services/householdService.js');
  vi.mocked(householdService.getHouseholdMembers).mockResolvedValue(members as never);
  vi.mocked(householdService.getMemberByUserId).mockImplementation(
    async (_hh: string, userId: string) =>
      (members.find((m) => m.userId === userId) ?? null) as never
  );
  vi.mocked(householdService.getHousehold).mockResolvedValue({
    id: 'hh',
    name: 'The Kim House',
    createdAt: '',
    createdBy: 'u1',
  } as never);
}

async function mockPush(browser: 'delivered' | 'failed') {
  const notifier = await import('../../../src/services/notifier.js');
  vi.mocked(notifier.sendToUser).mockResolvedValue({
    delivered: browser === 'delivered',
    dndSuppressedOnly: false,
    channels: { browser, email: 'skipped', sms: 'skipped' },
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  process.env.FRONTEND_URL = 'https://app.example.net';
  const { dynamodb } = await import('../../../src/utils/dynamodb.js');
  vi.mocked(dynamodb.send).mockResolvedValue({} as never);
  const emailNotifier = await import('../../../src/services/emailNotifier.js');
  vi.mocked(emailNotifier.sendEmail).mockResolvedValue(true);
  await mockPush('delivered');
  const prefsModule = await import('../../../src/services/notificationPrefs.js');
  vi.mocked(prefsModule.isInDndWindow).mockReturnValue(false);
  await mockPrefs();
  await mockRoster();
});

// ---------------------------------------------------------------------------
// 2. Someone joined
// ---------------------------------------------------------------------------

describe('notifyMemberJoined', () => {
  it('queues one email for every existing member and none for the joiner', async () => {
    await mockRoster([memberA, memberB, memberC]);
    const { notifyMemberJoined } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    const queued = await notifyMemberJoined(
      { householdId: 'hh', joinedUserId: 'u3', invitedBy: 'u1' },
      NOW
    );

    expect(queued).toBe(2);
    const keys = vi
      .mocked(dynamodb.send)
      .mock.calls.map((call) => (call[0] as { input: { Key?: { PK: string } } }).input.Key?.PK)
      .filter(Boolean);
    expect(keys).toContain('USER#u1');
    expect(keys).toContain('USER#u2');
    expect(keys).not.toContain('USER#u3');
  });

  it('marks the invite sender so only they are thanked for inviting', async () => {
    await mockRoster([memberA, memberB]);
    const { notifyMemberJoined } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    await notifyMemberJoined({ householdId: 'hh', joinedUserId: 'u3', invitedBy: 'u1' }, NOW);

    const payloads = vi.mocked(dynamodb.send).mock.calls.map((call) => {
      const input = (call[0] as { input: Record<string, never> }).input as unknown as {
        Key?: { PK: string };
        ExpressionAttributeValues?: { ':one'?: string[] };
      };
      return {
        pk: input.Key?.PK,
        item: JSON.parse(input.ExpressionAttributeValues?.[':one']?.[0] ?? '{}'),
      };
    });
    expect(payloads.find((p) => p.pk === 'USER#u1')?.item.invitedByRecipient).toBe(true);
    expect(payloads.find((p) => p.pk === 'USER#u2')?.item.invitedByRecipient).toBe(false);
  });

  it('records a null name rather than a stand-in when the member row cannot be read', async () => {
    await mockRoster([memberA]);
    const householdService = await import('../../../src/services/householdService.js');
    vi.mocked(householdService.getMemberByUserId).mockRejectedValue(new Error('ddb down'));
    const { notifyMemberJoined } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    await notifyMemberJoined({ householdId: 'hh', joinedUserId: 'u3', invitedBy: 'u1' }, NOW);

    const call = vi.mocked(dynamodb.send).mock.calls[0][0] as unknown as {
      input: { ExpressionAttributeValues: { ':one': string[] } };
    };
    const item = JSON.parse(call.input.ExpressionAttributeValues[':one'][0]);
    expect(item.memberName).toBeNull();
  });

  it('skips a member who turned this email off', async () => {
    await mockRoster([memberA, memberB]);
    await mockPrefs({ u2: { memberJoined: false } });
    const { notifyMemberJoined } = await import('../../../src/services/householdEmails.js');
    expect(
      await notifyMemberJoined({ householdId: 'hh', joinedUserId: 'u3', invitedBy: 'u1' }, NOW)
    ).toBe(1);
  });

  it('skips a member who turned email off entirely', async () => {
    await mockRoster([memberA, memberB]);
    await mockPrefs({ u1: { email: false }, u2: { email: false } });
    const { notifyMemberJoined } = await import('../../../src/services/householdEmails.js');
    expect(
      await notifyMemberJoined({ householdId: 'hh', joinedUserId: 'u3', invitedBy: 'u1' }, NOW)
    ).toBe(0);
  });

  it('does not queue a second copy for the same join', async () => {
    await mockRoster([memberA]);
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');
    vi.mocked(dynamodb.send).mockRejectedValue(conditionalFailure());
    const { notifyMemberJoined } = await import('../../../src/services/householdEmails.js');
    expect(
      await notifyMemberJoined({ householdId: 'hh', joinedUserId: 'u3', invitedBy: 'u1' }, NOW)
    ).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 2b. Someone left (#686)
// ---------------------------------------------------------------------------

function queuedPayloads(calls: unknown[][]) {
  return calls
    .map((call) => {
      const input = (call[0] as { input: Record<string, never> }).input as unknown as {
        Key?: { PK: string; SK: string };
        ExpressionAttributeValues?: { ':one'?: string[]; ':kind'?: string };
      };
      return {
        pk: input.Key?.PK,
        sk: input.Key?.SK,
        kind: input.ExpressionAttributeValues?.[':kind'],
        item: JSON.parse(input.ExpressionAttributeValues?.[':one']?.[0] ?? 'null'),
      };
    })
    .filter((p) => p.kind === 'member_left');
}

describe('notifyMemberLeft', () => {
  const adminB = { ...memberB, role: 'admin' as const };

  it("queues the household's remaining ADMINS only, with the leaver's name and released-task count", async () => {
    // u3 (Priya) left; the roster read after departure still lists u1 (admin),
    // u2 (admin) and u4 (plain member). Only the admins are told.
    const memberD = { ...memberC, userId: 'u4', email: 'd@x.com' };
    await mockRoster([memberA, adminB, memberD]);
    const { notifyMemberLeft } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    const queued = await notifyMemberLeft(
      {
        householdId: 'hh',
        leftUserId: 'u3',
        memberName: 'Priya',
        releasedTasks: 3,
        caretakerSeats: 2,
      },
      NOW
    );

    expect(queued).toBe(2);
    const payloads = queuedPayloads(vi.mocked(dynamodb.send).mock.calls);
    expect(payloads.map((p) => p.pk).sort()).toEqual(['USER#u1', 'USER#u2']);
    expect(payloads[0].item).toEqual({
      memberName: 'Priya',
      householdName: 'The Kim House',
      releasedTasks: 3,
      caretakerSeats: 2,
      householdUrl: 'https://app.example.net/household',
    });
    // Keyed on the departure instant, so a later leave after a re-invite is
    // a second departure rather than a duplicate.
    expect(payloads[0].sk).toBe(`HHEMAIL#member_left#hh#u3#${NOW.toISOString()}`);
  });

  it('respects the membership-change switch and the email master switch', async () => {
    await mockRoster([memberA, adminB]);
    await mockPrefs({ u1: { memberJoined: false }, u2: { email: false } });
    const { notifyMemberLeft } = await import('../../../src/services/householdEmails.js');
    expect(
      await notifyMemberLeft(
        {
          householdId: 'hh',
          leftUserId: 'u3',
          memberName: 'Priya',
          releasedTasks: 0,
          caretakerSeats: 0,
        },
        NOW
      )
    ).toBe(0);
  });

  it('renders in each language, and says nothing about tasks when none were released', async () => {
    const { renderQueued } = await import('../../../src/services/householdEmails.js');
    const row = (releasedTasks: number) =>
      ({
        kind: 'member_left',
        items: [
          JSON.stringify({
            memberName: 'Priya',
            householdName: 'The Kim House',
            releasedTasks,
            householdUrl: 'https://app.example.net/household',
          }),
        ],
      }) as never;
    const en = renderQueued(row(2), 'en', NOW);
    expect(en?.subject).toBe('Priya left The Kim House');
    expect(en?.text).toContain('They had 2 tasks with their name on them');
    expect(en?.text).toContain('https://app.example.net/tasks');
    const es = renderQueued(row(1), 'es', NOW);
    expect(es?.subject).toBe('Priya ha salido de The Kim House');
    expect(es?.text).toContain('Tenía una tarea a su nombre');
    const none = renderQueued(row(0), 'en', NOW);
    expect(none?.text).not.toMatch(/up for grabs/);
  });
});

describe('the caretaker seats a member-left email reports', () => {
  const row = (caretakerSeats?: number) =>
    ({
      kind: 'member_left',
      items: [
        JSON.stringify({
          memberName: 'Priya',
          householdName: 'The Kim House',
          releasedTasks: 0,
          ...(caretakerSeats === undefined ? {} : { caretakerSeats }),
          householdUrl: 'https://app.example.net/household',
        }),
      ],
    }) as never;

  it('names the count and what to do, and does not promise the caretaker was told', async () => {
    const { renderQueued } = await import('../../../src/services/householdEmails.js');
    const one = renderQueued(row(1), 'en', NOW)?.text;
    expect(one).toContain('One caretaker seat they created was turned off');
    expect(one).toContain('We can’t tell the caretaker');
    expect(one).toContain('https://app.example.net/household');
    expect(renderQueued(row(3), 'en', NOW)?.text).toContain(
      '3 caretaker seats they created were turned off'
    );
    const oneEs = renderQueued(row(1), 'es', NOW)?.text;
    expect(oneEs).toContain('Se desactivó una plaza de cuidador que creó');
    expect(oneEs).toContain('No podemos avisar al cuidador');
    expect(renderQueued(row(3), 'es', NOW)?.text).toContain(
      'Se desactivaron 3 plazas de cuidador que creó'
    );
  });

  it('says nothing about seats when none ended, or when an older queued row has no count', async () => {
    const { renderQueued } = await import('../../../src/services/householdEmails.js');
    for (const value of [0, undefined]) {
      expect(renderQueued(row(value), 'en', NOW)?.text).not.toMatch(/caretaker/i);
      expect(renderQueued(row(value), 'es', NOW)?.text).not.toMatch(/plaza/i);
    }
  });
});

describe('discardQueuedForHousehold', () => {
  it("drops only the departed household's PENDING rows from the leaver's own queue", async () => {
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');
    vi.mocked(dynamodb.send).mockImplementation(async (raw) => {
      const command = raw as unknown as { kind: string };
      if (command.kind !== 'Query') return {} as never;
      return {
        Items: [
          { PK: 'USER#u3', SK: 'HHEMAIL#a', householdId: 'hh', status: 'pending' },
          { PK: 'USER#u3', SK: 'HHEMAIL#b', householdId: 'hh', status: 'sent' },
          { PK: 'USER#u3', SK: 'HHEMAIL#c', householdId: 'hh-other', status: 'pending' },
        ],
      } as never;
    });
    const { discardQueuedForHousehold } = await import('../../../src/services/householdEmails.js');

    expect(await discardQueuedForHousehold('u3', 'hh')).toBe(1);
    const deletes = vi
      .mocked(dynamodb.send)
      .mock.calls.map((call) => call[0] as unknown as { kind: string; input: { Key: unknown } })
      .filter((c) => c.kind === 'Delete');
    expect(deletes.map((d) => d.input.Key)).toEqual([{ PK: 'USER#u3', SK: 'HHEMAIL#a' }]);
  });
});

describe('sendLeaveConfirmation', () => {
  const params = {
    userId: 'u3',
    email: 'priya@x.com',
    householdName: 'The Kim House',
    releasedTasks: 2,
    remainingHouseholds: 0,
  };

  it('sends straight away — a leaver of their only household is flushed by no household pass', async () => {
    const { sendLeaveConfirmation } = await import('../../../src/services/householdEmails.js');
    const emailNotifier = await import('../../../src/services/emailNotifier.js');
    expect(await sendLeaveConfirmation(params)).toBe('sent');
    const msg = vi.mocked(emailNotifier.sendEmail).mock.calls[0][0];
    expect(msg.to).toBe('priya@x.com');
    expect(msg.subject).toBe('You left The Kim House');
    expect(msg.text).toContain('Your account is still active');
    expect(msg.text).toContain('You no longer belong to any household');
  });

  it("writes in the leaver's chosen language", async () => {
    await mockPrefs({ u3: { emailLocale: 'es' } });
    const { sendLeaveConfirmation } = await import('../../../src/services/householdEmails.js');
    const emailNotifier = await import('../../../src/services/emailNotifier.js');
    await sendLeaveConfirmation({ ...params, remainingHouseholds: 2 });
    const msg = vi.mocked(emailNotifier.sendEmail).mock.calls[0][0];
    expect(msg.subject).toBe('Has salido de The Kim House');
    expect(msg.text).toContain('Sigues perteneciendo a otros 2 hogares');
  });

  it('respects the email master switch', async () => {
    await mockPrefs({ u3: { email: false } });
    const { sendLeaveConfirmation } = await import('../../../src/services/householdEmails.js');
    const emailNotifier = await import('../../../src/services/emailNotifier.js');
    expect(await sendLeaveConfirmation(params)).toBe('suppressed');
    expect(emailNotifier.sendEmail).not.toHaveBeenCalled();
  });

  it('reports a dry run as not sent, and swallows a send failure', async () => {
    const { sendLeaveConfirmation } = await import('../../../src/services/householdEmails.js');
    const emailNotifier = await import('../../../src/services/emailNotifier.js');
    vi.mocked(emailNotifier.sendEmail).mockResolvedValueOnce(false);
    expect(await sendLeaveConfirmation(params)).toBe('not_sent');
    vi.mocked(emailNotifier.sendEmail).mockRejectedValueOnce(new Error('ses down'));
    expect(await sendLeaveConfirmation(params)).toBe('failed');
  });
});

// ---------------------------------------------------------------------------
// 3. Up for grabs
// ---------------------------------------------------------------------------

const unassignedTask = {
  id: 't1',
  householdId: 'hh',
  plantId: 'p1',
  plantName: 'Monstera',
  type: 'water' as const,
  customType: null,
  frequency: 7,
  lastCompleted: null,
  // Outside the daily reminder's 24h window on purpose — that is the whole
  // point of the split with #427.
  nextDue: dueIn(3),
  assignedTo: null,
  assignedToName: null,
  assignmentSource: null,
  notes: null,
  createdBy: 'u1',
  createdAt: '',
};

describe('upForGrabsHousehold', () => {
  it('offers an upcoming unclaimed task to the whole household', async () => {
    const taskService = await import('../../../src/services/taskService.js');
    const plantService = await import('../../../src/services/plantService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([unassignedTask] as never);
    vi.mocked(plantService.getPlants).mockResolvedValue([{ id: 'p1', name: 'Monstera' }] as never);
    const { upForGrabsHousehold } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    expect(await upForGrabsHousehold('hh', NOW)).toBe('queued');
    const pks = vi
      .mocked(dynamodb.send)
      .mock.calls.map((c) => (c[0] as { input: { Key?: { PK: string } } }).input.Key?.PK);
    expect(pks).toEqual(['USER#u1', 'USER#u2']);
  });

  it('never lets a plant\u2019s private notes, care rule, placement or a task note reach the email', async () => {
    const { leakedSentinels } = await import('../../support/emailHtmlChecks.js');
    const SENTINELS = [
      'PRIVATE-PLANT-NOTE-7f3a',
      'PRIVATE-CARE-RULE-9c1d',
      'PRIVATE-PLACEMENT-2b8e',
      'PRIVATE-TASK-NOTE-4d2f',
    ];
    const taskService = await import('../../../src/services/taskService.js');
    const plantService = await import('../../../src/services/plantService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([
      { ...unassignedTask, notes: 'PRIVATE-TASK-NOTE-4d2f' },
    ] as never);
    vi.mocked(plantService.getPlants).mockResolvedValue([
      {
        id: 'p1',
        name: 'Monstera',
        notes: 'PRIVATE-PLANT-NOTE-7f3a',
        careRule: 'PRIVATE-CARE-RULE-9c1d',
        placementNote: 'PRIVATE-PLACEMENT-2b8e',
      },
    ] as never);
    const { upForGrabsHousehold, renderQueued } =
      await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    expect(await upForGrabsHousehold('hh', NOW)).toBe('queued');
    // The queue write is an UpdateCommand carrying the item as `:one`.
    const values = vi
      .mocked(dynamodb.send)
      .mock.calls.map(
        (c) =>
          (c[0] as { input: { ExpressionAttributeValues?: Record<string, unknown> } }).input
            .ExpressionAttributeValues
      )
      .find((v) => v?.[':entityType'] === 'HouseholdEmailQueueItem');
    expect(values).toBeDefined();
    // The queued row is what gets rendered later: nothing private may be stored on it.
    expect(JSON.stringify(values)).not.toMatch(/PRIVATE-/);
    const queued = {
      kind: values?.[':kind'] as 'up_for_grabs',
      items: values?.[':one'] as string[],
      overflow: 0,
    };

    for (const locale of ['en', 'es'] as const) {
      const message = renderQueued(queued, locale, NOW);
      expect(message).not.toBeNull();
      // Control: the plant itself did reach the email.
      expect(message?.text).toContain('Monstera');
      expect(leakedSentinels(message ?? {}, SENTINELS), locale).toEqual([]);
    }
  });

  it('queries a week ahead, not the reminder window', async () => {
    const taskService = await import('../../../src/services/taskService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([] as never);
    const { upForGrabsHousehold } = await import('../../../src/services/householdEmails.js');

    await upForGrabsHousehold('hh', NOW);

    const cutoff = vi.mocked(taskService.getTasksDueBy).mock.calls[0][1];
    expect(Date.parse(cutoff)).toBe(NOW.getTime() + 7 * DAY);
  });

  it('leaves everything inside the daily reminder window to the reminder', async () => {
    // PR #427 gives the daily reminder its own "Up for grabs" section for
    // unclaimed rows due within 24h, overdue included. Naming those here too
    // would mail the same task twice on the same morning.
    const taskService = await import('../../../src/services/taskService.js');
    const plantService = await import('../../../src/services/plantService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([
      { ...unassignedTask, id: 'overdue', nextDue: overdueBy(4) },
      { ...unassignedTask, id: 'today', nextDue: dueIn(0) },
      { ...unassignedTask, id: 'edge', nextDue: new Date(NOW.getTime() + DAY).toISOString() },
    ] as never);
    vi.mocked(plantService.getPlants).mockResolvedValue([{ id: 'p1', name: 'Monstera' }] as never);
    const { upForGrabsHousehold } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    expect(await upForGrabsHousehold('hh', NOW)).toBe('none');
    expect(dynamodb.send).not.toHaveBeenCalled();
  });

  it('takes a task one second past the reminder edge', async () => {
    // The boundary is exclusive on the reminder's side, so nothing can fall
    // between the two emails.
    const taskService = await import('../../../src/services/taskService.js');
    const plantService = await import('../../../src/services/plantService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([
      { ...unassignedTask, nextDue: new Date(NOW.getTime() + DAY + 1000).toISOString() },
    ] as never);
    vi.mocked(plantService.getPlants).mockResolvedValue([{ id: 'p1', name: 'Monstera' }] as never);
    const { upForGrabsHousehold } = await import('../../../src/services/householdEmails.js');

    expect(await upForGrabsHousehold('hh', NOW)).toBe('queued');
  });

  it('ignores tasks that already have an assignee', async () => {
    const taskService = await import('../../../src/services/taskService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([
      { ...unassignedTask, assignedTo: 'u2', assignedToName: 'Alex' },
    ] as never);
    const { upForGrabsHousehold } = await import('../../../src/services/householdEmails.js');
    expect(await upForGrabsHousehold('hh', NOW)).toBe('none');
  });

  it('reports "unknown" — not "none" — when the active-plant read comes back empty', async () => {
    // The digest's computePlantsAtRisk treats this as a healthy household and
    // sends nothing, which the product's help copy teaches users to read as
    // good news. This keeps the two apart.
    const taskService = await import('../../../src/services/taskService.js');
    const plantService = await import('../../../src/services/plantService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([unassignedTask] as never);
    vi.mocked(plantService.getPlants).mockResolvedValue([] as never);
    const { upForGrabsHousehold } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    expect(await upForGrabsHousehold('hh', NOW)).toBe('unknown');
    expect(dynamodb.send).not.toHaveBeenCalled();
  });

  it('reports "none" when every overdue task belongs to a plant that is gone', async () => {
    const taskService = await import('../../../src/services/taskService.js');
    const plantService = await import('../../../src/services/plantService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([unassignedTask] as never);
    vi.mocked(plantService.getPlants).mockResolvedValue([{ id: 'other', name: 'Pothos' }] as never);
    const { upForGrabsHousehold } = await import('../../../src/services/householdEmails.js');
    expect(await upForGrabsHousehold('hh', NOW)).toBe('none');
  });

  it('states the real total while listing at most five', async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      ...unassignedTask,
      id: `t${i}`,
      plantId: `p${i}`,
      // All inside (24h, 7d]; deliberately out of order.
      nextDue: dueIn(6 - i * 0.5),
    }));
    const taskService = await import('../../../src/services/taskService.js');
    const plantService = await import('../../../src/services/plantService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue(many as never);
    vi.mocked(plantService.getPlants).mockResolvedValue(
      many.map((t) => ({ id: t.plantId, name: t.plantName })) as never
    );
    await mockRoster([memberA]);
    const { upForGrabsHousehold } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    await upForGrabsHousehold('hh', NOW);

    const call = vi.mocked(dynamodb.send).mock.calls[0][0] as unknown as {
      input: { ExpressionAttributeValues: { ':one': string[] } };
    };
    const item = JSON.parse(call.input.ExpressionAttributeValues[':one'][0]);
    expect(item.totalCount).toBe(9);
    expect(item.tasks).toHaveLength(5);
    // Soonest-due first — the ones a claim helps most.
    expect(item.tasks[0].nextDue).toBe(dueIn(2));
  });

  it('sends at most one a week, not one a day', async () => {
    // The only kind whose trigger is a standing state rather than an event, so
    // the only one that could repeat itself into noise.
    const taskService = await import('../../../src/services/taskService.js');
    const plantService = await import('../../../src/services/plantService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([unassignedTask] as never);
    vi.mocked(plantService.getPlants).mockResolvedValue([{ id: 'p1', name: 'Monstera' }] as never);
    await mockRoster([memberA]);
    const { upForGrabsHousehold } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    await upForGrabsHousehold('hh', NOW);

    const sk = (vi.mocked(dynamodb.send).mock.calls[0][0] as { input: { Key: { SK: string } } })
      .input.Key.SK;
    // 2026-09-03 is a Thursday in ISO week 36.
    expect(sk).toBe('HHEMAIL#up_for_grabs#hh#2026-W36');
  });

  it('uses the same week key for every member, so one household gets one round', async () => {
    const taskService = await import('../../../src/services/taskService.js');
    const plantService = await import('../../../src/services/plantService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([unassignedTask] as never);
    vi.mocked(plantService.getPlants).mockResolvedValue([{ id: 'p1', name: 'Monstera' }] as never);
    // A household split across time zones must not straddle two week keys.
    await mockPrefs({ u1: { timezone: 'Pacific/Kiritimati' }, u2: { timezone: 'Pacific/Midway' } });
    const { upForGrabsHousehold } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    await upForGrabsHousehold('hh', NOW);

    const sks = vi
      .mocked(dynamodb.send)
      .mock.calls.map((c) => (c[0] as { input: { Key: { SK: string } } }).input.Key.SK);
    expect(new Set(sks)).toEqual(new Set(['HHEMAIL#up_for_grabs#hh#2026-W36']));
  });

  it('skips members who turned the up-for-grabs email off', async () => {
    const taskService = await import('../../../src/services/taskService.js');
    const plantService = await import('../../../src/services/plantService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([unassignedTask] as never);
    vi.mocked(plantService.getPlants).mockResolvedValue([{ id: 'p1', name: 'Monstera' }] as never);
    await mockPrefs({ u1: { taskUpForGrabs: false }, u2: { taskUpForGrabs: false } });
    const { upForGrabsHousehold } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    expect(await upForGrabsHousehold('hh', NOW)).toBe('none');
    expect(dynamodb.send).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 4. Coverage
// ---------------------------------------------------------------------------

describe('notifyCoverageAssigned', () => {
  const window = {
    householdId: 'hh',
    awayUserId: 'u1',
    coveredBy: 'u2',
    startDate: '2026-09-05T00:00:00.000Z',
    endDate: '2026-09-12T00:00:00.000Z',
  };

  it('queues the cover a heads-up with the away member and the task list', async () => {
    const taskService = await import('../../../src/services/taskService.js');
    vi.mocked(taskService.getTasks).mockResolvedValue([
      { ...unassignedTask, assignedTo: 'u1', nextDue: '2026-09-07T00:00:00.000Z' },
    ] as never);
    const { notifyCoverageAssigned } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    expect(await notifyCoverageAssigned(window, NOW)).toBe('queued');

    const call = vi.mocked(dynamodb.send).mock.calls[0][0] as unknown as {
      input: { Key: { PK: string; SK: string }; ExpressionAttributeValues: { ':one': string[] } };
    };
    expect(call.input.Key.PK).toBe('USER#u2');
    expect(call.input.Key.SK).toBe(
      'HHEMAIL#coverage#hh#u1#2026-09-05T00:00:00.000Z#2026-09-12T00:00:00.000Z'
    );
    const item = JSON.parse(call.input.ExpressionAttributeValues[':one'][0]);
    expect(item.awayName).toBe('Sam');
    expect(item.tasks).toHaveLength(1);
  });

  it('records null tasks — not an empty list — when the task read fails', async () => {
    const taskService = await import('../../../src/services/taskService.js');
    vi.mocked(taskService.getTasks).mockRejectedValue(new Error('ddb down'));
    const { notifyCoverageAssigned } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    expect(await notifyCoverageAssigned(window, NOW)).toBe('queued');

    const call = vi.mocked(dynamodb.send).mock.calls[0][0] as unknown as {
      input: { ExpressionAttributeValues: { ':one': string[] } };
    };
    expect(JSON.parse(call.input.ExpressionAttributeValues[':one'][0]).tasks).toBeNull();
  });

  it('records an empty list when the read settled and there is genuinely nothing', async () => {
    const taskService = await import('../../../src/services/taskService.js');
    vi.mocked(taskService.getTasks).mockResolvedValue([] as never);
    const { notifyCoverageAssigned } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    await notifyCoverageAssigned(window, NOW);

    const call = vi.mocked(dynamodb.send).mock.calls[0][0] as unknown as {
      input: { ExpressionAttributeValues: { ':one': string[] } };
    };
    expect(JSON.parse(call.input.ExpressionAttributeValues[':one'][0]).tasks).toEqual([]);
  });

  it('drops tasks that fall after the window closes', async () => {
    const taskService = await import('../../../src/services/taskService.js');
    vi.mocked(taskService.getTasks).mockResolvedValue([
      { ...unassignedTask, assignedTo: 'u1', nextDue: '2026-09-07T00:00:00.000Z' },
      { ...unassignedTask, id: 't2', assignedTo: 'u1', nextDue: '2026-10-01T00:00:00.000Z' },
    ] as never);
    const { notifyCoverageAssigned } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    await notifyCoverageAssigned(window, NOW);

    const call = vi.mocked(dynamodb.send).mock.calls[0][0] as unknown as {
      input: { ExpressionAttributeValues: { ':one': string[] } };
    };
    expect(JSON.parse(call.input.ExpressionAttributeValues[':one'][0]).tasks).toHaveLength(1);
  });

  it('sends nothing when the cover turned coverage emails off', async () => {
    await mockPrefs({ u2: { coverageUpdates: false } });
    const { notifyCoverageAssigned } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');
    expect(await notifyCoverageAssigned(window, NOW)).toBe('ineligible');
    expect(dynamodb.send).not.toHaveBeenCalled();
  });

  it('sends nothing when the cover is not a resolvable member', async () => {
    await mockRoster([memberA]);
    const { notifyCoverageAssigned } = await import('../../../src/services/householdEmails.js');
    expect(await notifyCoverageAssigned(window, NOW)).toBe('ineligible');
  });

  it('does not re-send when the same window is saved twice', async () => {
    const taskService = await import('../../../src/services/taskService.js');
    vi.mocked(taskService.getTasks).mockResolvedValue([] as never);
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');
    vi.mocked(dynamodb.send).mockRejectedValue(conditionalFailure());
    const { notifyCoverageAssigned } = await import('../../../src/services/householdEmails.js');
    expect(await notifyCoverageAssigned(window, NOW)).toBe('duplicate');
  });
});

// ---------------------------------------------------------------------------
// 5. Care credit
// ---------------------------------------------------------------------------

describe('notifyCoveredCompletion', () => {
  const assignedTask = {
    plantId: 'p1',
    plantName: 'Monstera',
    type: 'water' as const,
    customType: null,
    assignedTo: 'u1',
  };

  it('credits the helper to the person whose task it was', async () => {
    const { notifyCoveredCompletion } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    expect(
      await notifyCoveredCompletion(
        { householdId: 'hh', task: assignedTask, completedBy: 'u2', notes: 'soil was dry' },
        NOW
      )
    ).toBe('queued');

    const call = vi.mocked(dynamodb.send).mock.calls[0][0] as unknown as {
      input: { Key: { PK: string; SK: string }; ExpressionAttributeValues: { ':one': string[] } };
    };
    expect(call.input.Key.PK).toBe('USER#u1');
    expect(call.input.Key.SK).toBe('HHEMAIL#care_credit#hh#2026-09-03');
    const item = JSON.parse(call.input.ExpressionAttributeValues[':one'][0]);
    expect(item.actorName).toBe('Alex');
    expect(item.note).toBe('soil was dry');
  });

  it('does nothing when you complete your own task', async () => {
    const { notifyCoveredCompletion } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');
    expect(
      await notifyCoveredCompletion(
        { householdId: 'hh', task: assignedTask, completedBy: 'u1' },
        NOW
      )
    ).toBe('ineligible');
    expect(dynamodb.send).not.toHaveBeenCalled();
  });

  it('does nothing for an unassigned task — there is nobody to thank on behalf of', async () => {
    const { notifyCoveredCompletion } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');
    expect(
      await notifyCoveredCompletion(
        { householdId: 'hh', task: { ...assignedTask, assignedTo: null }, completedBy: 'u2' },
        NOW
      )
    ).toBe('ineligible');
    expect(dynamodb.send).not.toHaveBeenCalled();
  });

  it('respects the careCredit toggle', async () => {
    await mockPrefs({ u1: { careCredit: false } });
    const { notifyCoveredCompletion } = await import('../../../src/services/householdEmails.js');
    expect(
      await notifyCoveredCompletion(
        { householdId: 'hh', task: assignedTask, completedBy: 'u2' },
        NOW
      )
    ).toBe('ineligible');
  });

  it('records a null actor rather than inventing one when the member read fails', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    vi.mocked(householdService.getMemberByUserId).mockImplementation(
      async (_hh: string, userId: string) => {
        if (userId === 'u2') throw new Error('ddb down');
        return memberA as never;
      }
    );
    const { notifyCoveredCompletion } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    await notifyCoveredCompletion(
      { householdId: 'hh', task: assignedTask, completedBy: 'u2' },
      NOW
    );

    const call = vi.mocked(dynamodb.send).mock.calls[0][0] as unknown as {
      input: { ExpressionAttributeValues: { ':one': string[] } };
    };
    expect(JSON.parse(call.input.ExpressionAttributeValues[':one'][0]).actorName).toBeNull();
  });

  it('rolls a second covered task into the same day, and counts the rest as overflow', async () => {
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');
    // First write is the roll-up append (rejected: row is full), second is the
    // overflow counter.
    vi.mocked(dynamodb.send)
      .mockRejectedValueOnce(conditionalFailure())
      .mockResolvedValueOnce({} as never);
    const { notifyCoveredCompletion } = await import('../../../src/services/householdEmails.js');

    expect(
      await notifyCoveredCompletion(
        { householdId: 'hh', task: assignedTask, completedBy: 'u2' },
        NOW
      )
    ).toBe('counted');

    const overflowCall = vi.mocked(dynamodb.send).mock.calls[1][0] as unknown as {
      input: { UpdateExpression: string };
    };
    expect(overflowCall.input.UpdateExpression).toContain('ADD #overflow');
  });

  it('does not reopen a row that was already delivered today', async () => {
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');
    vi.mocked(dynamodb.send).mockRejectedValue(conditionalFailure());
    const { notifyCoveredCompletion } = await import('../../../src/services/householdEmails.js');
    expect(
      await notifyCoveredCompletion(
        { householdId: 'hh', task: assignedTask, completedBy: 'u2' },
        NOW
      )
    ).toBe('duplicate');
  });
});

// ---------------------------------------------------------------------------
// Rendering + flush
// ---------------------------------------------------------------------------

function pendingRow(overrides: Record<string, unknown> = {}) {
  return {
    PK: 'USER#u1',
    SK: 'HHEMAIL#member_joined#hh#u3',
    kind: 'member_joined',
    householdId: 'hh',
    email: 'sam@x.com',
    status: 'pending',
    createdAt: NOW.toISOString(),
    expiresAt: new Date(NOW.getTime() + DAY).toISOString(),
    items: [
      JSON.stringify({
        memberName: 'Priya',
        householdName: 'The Kim House',
        invitedByRecipient: true,
        householdUrl: 'https://app.example.net/household',
      }),
    ],
    ...overrides,
  };
}

async function mockQueue(rows: Array<Record<string, unknown>>) {
  const { dynamodb } = await import('../../../src/utils/dynamodb.js');
  vi.mocked(dynamodb.send).mockImplementation(async (command: unknown) => {
    if ((command as { kind?: string }).kind === 'Query') return { Items: rows } as never;
    return {} as never;
  });
}

describe('renderQueued', () => {
  it('renders each kind in the recipient language', async () => {
    const { renderQueued } = await import('../../../src/services/householdEmails.js');
    const en = renderQueued(pendingRow() as never, 'en', NOW);
    expect(en?.subject).toBe('Priya joined The Kim House');
    const es = renderQueued(pendingRow() as never, 'es', NOW);
    expect(es?.subject).toBe('Priya se ha unido a The Kim House');
  });

  it('returns null rather than an empty email when nothing parses', async () => {
    const { renderQueued } = await import('../../../src/services/householdEmails.js');
    expect(renderQueued(pendingRow({ items: ['{oops'] }) as never, 'en', NOW)).toBeNull();
  });

  it('links up-for-grabs lines to the exact plant', async () => {
    const { renderQueued } = await import('../../../src/services/householdEmails.js');
    const composed = renderQueued(
      pendingRow({
        kind: 'up_for_grabs',
        items: [
          JSON.stringify({
            householdName: 'The Kim House',
            totalCount: 1,
            tasks: [
              {
                plantId: 'p1',
                plantName: 'Monstera',
                type: 'water',
                customType: null,
                nextDue: dueIn(3),
              },
            ],
          }),
        ],
      }) as never,
      'en',
      NOW
    );
    expect(composed?.text).toContain('https://app.example.net/plants/p1');
    expect(composed?.text).toContain('in 3 days');
    // Nothing here is late — that is the reminder's half of the split. (The
    // claim link is /tasks?filter=overdue, so match the prose, not the URL.)
    expect(composed?.text).not.toMatch(/days overdue|is overdue|has been overdue/i);
  });
});

describe('flushUser', () => {
  it('sends a pending row and marks it sent', async () => {
    await mockQueue([pendingRow()]);
    const { flushUser } = await import('../../../src/services/householdEmails.js');
    const emailNotifier = await import('../../../src/services/emailNotifier.js');

    const summary = await flushUser('u1', NOW);

    expect(summary.sent).toBe(1);
    expect(emailNotifier.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'sam@x.com', subject: 'Priya joined The Kim House' })
    );
  });

  // #465. `preferredEmailLocale` probed the preferences record for a field
  // named `locale`; the field is `emailLocale`, so the probe was never true
  // and every household email went out in English — to users who had
  // explicitly chosen Spanish in Settings, for copy that is fully translated.
  // The unit test that was supposed to cover it asserted against a literal no
  // caller constructs, so it passed throughout. This drives the real
  // preferences record through a real send.
  it('writes to a Spanish-preferring recipient in Spanish', async () => {
    await mockQueue([pendingRow()]);
    await mockPrefs({ u1: { emailLocale: 'es' } });
    const { flushUser } = await import('../../../src/services/householdEmails.js');
    const emailNotifier = await import('../../../src/services/emailNotifier.js');

    const summary = await flushUser('u1', NOW);

    expect(summary.sent).toBe(1);
    expect(emailNotifier.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'sam@x.com',
        subject: 'Priya se ha unido a The Kim House',
      })
    );
    const { text } = vi.mocked(emailNotifier.sendEmail).mock.calls[0][0];
    expect(text).toContain('ha aceptado la invitación');
  });

  it('still writes English to a recipient who has never chosen a language', async () => {
    await mockQueue([pendingRow()]);
    await mockPrefs({ u1: { emailLocale: '' } });
    const { flushUser } = await import('../../../src/services/householdEmails.js');
    const emailNotifier = await import('../../../src/services/emailNotifier.js');

    await flushUser('u1', NOW);

    expect(emailNotifier.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'Priya joined The Kim House' })
    );
  });

  it('holds a row during the recipient quiet hours instead of dropping it', async () => {
    await mockQueue([pendingRow()]);
    const prefs = await import('../../../src/services/notificationPrefs.js');
    vi.mocked(prefs.isInDndWindow).mockReturnValue(true);
    const { flushUser } = await import('../../../src/services/householdEmails.js');
    const emailNotifier = await import('../../../src/services/emailNotifier.js');

    const summary = await flushUser('u1', NOW);

    expect(summary).toMatchObject({ sent: 0, deferred: 1, expired: 0, failed: 0 });
    expect(emailNotifier.sendEmail).not.toHaveBeenCalled();
  });

  it('re-reads preferences at send time so a late opt-out still wins', async () => {
    await mockQueue([pendingRow()]);
    await mockPrefs({ u1: { memberJoined: false } });
    const { flushUser } = await import('../../../src/services/householdEmails.js');
    const emailNotifier = await import('../../../src/services/emailNotifier.js');

    const summary = await flushUser('u1', NOW);

    expect(summary.suppressed).toBe(1);
    expect(emailNotifier.sendEmail).not.toHaveBeenCalled();
  });

  it('drops a stale row rather than sending yesterday news, and says so', async () => {
    await mockQueue([pendingRow({ expiresAt: new Date(NOW.getTime() - DAY).toISOString() })]);
    const { flushUser } = await import('../../../src/services/householdEmails.js');
    const emailNotifier = await import('../../../src/services/emailNotifier.js');

    const summary = await flushUser('u1', NOW);

    expect(summary).toMatchObject({ expired: 1, sent: 0 });
    expect(emailNotifier.sendEmail).not.toHaveBeenCalled();
  });

  it('treats a dry run as a failure, not a delivery, and leaves the row pending', async () => {
    await mockQueue([pendingRow()]);
    const emailNotifier = await import('../../../src/services/emailNotifier.js');
    vi.mocked(emailNotifier.sendEmail).mockResolvedValue(false);
    const { flushUser } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    const summary = await flushUser('u1', NOW);

    expect(summary).toMatchObject({ sent: 0, failed: 1 });
    const wrote = vi
      .mocked(dynamodb.send)
      .mock.calls.some((c) => (c[0] as { kind?: string }).kind !== 'Query');
    expect(wrote).toBe(false);
  });

  it('keeps a provider exception from taking out the rest of the queue', async () => {
    await mockQueue([
      pendingRow(),
      pendingRow({ SK: 'HHEMAIL#member_joined#hh#u4', kind: 'member_joined' }),
    ]);
    const emailNotifier = await import('../../../src/services/emailNotifier.js');
    vi.mocked(emailNotifier.sendEmail)
      .mockRejectedValueOnce(new Error('ses down'))
      .mockResolvedValueOnce(true);
    const { flushUser } = await import('../../../src/services/householdEmails.js');

    const summary = await flushUser('u1', NOW);

    expect(summary).toMatchObject({ sent: 1, failed: 1 });
  });

  it('ignores rows already delivered', async () => {
    await mockQueue([pendingRow({ status: 'sent' })]);
    const { flushUser } = await import('../../../src/services/householdEmails.js');
    const emailNotifier = await import('../../../src/services/emailNotifier.js');

    expect(await flushUser('u1', NOW)).toMatchObject({ sent: 0 });
    expect(emailNotifier.sendEmail).not.toHaveBeenCalled();
  });
});

describe('flushUser by email, push or both', () => {
  const load = async () => ({
    ...(await import('../../../src/services/householdEmails.js')),
    sendEmail: vi.mocked((await import('../../../src/services/emailNotifier.js')).sendEmail),
    sendToUser: vi.mocked((await import('../../../src/services/notifier.js')).sendToUser),
  });

  it('queues for a member who chose push instead of email', async () => {
    await mockRoster([memberA, memberB]);
    await mockPrefs({ u1: { email: false, browser: true }, u2: { email: false } });
    const { notifyMemberJoined } = await load();
    expect(await notifyMemberJoined({ householdId: 'hh', joinedUserId: 'u3' }, NOW)).toBe(1);
  });

  it('sends no push to a member who only has email on', async () => {
    await mockQueue([pendingRow()]);
    const { flushUser, sendToUser, sendEmail } = await load();
    expect((await flushUser('u1', NOW)).sent).toBe(1);
    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendToUser).not.toHaveBeenCalled();
  });

  it('sends only the push, and finishes the row, with email off', async () => {
    await mockQueue([pendingRow()]);
    await mockPrefs({ u1: { email: false, browser: true } });
    const { flushUser, sendToUser, sendEmail } = await load();

    expect(await flushUser('u1', NOW)).toMatchObject({ sent: 1, failed: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendToUser).toHaveBeenCalledWith(
      { userId: 'u1', email: 'sam@x.com' },
      {
        title: 'Priya joined The Kim House',
        body: 'They can now see the household plants and mark tasks done.',
        url: 'https://app.example.net/household',
        tag: 'member_joined#hh#u3',
      },
      expect.objectContaining({ channels: ['browser'], now: NOW })
    );
    const [update] = await updateInputs();
    expect(update.UpdateExpression).toContain('#sentAt');
  });

  it('sends both when both are on', async () => {
    await mockQueue([pendingRow()]);
    await mockPrefs({ u1: { browser: true } });
    const { flushUser, sendToUser, sendEmail } = await load();
    expect((await flushUser('u1', NOW)).sent).toBe(1);
    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendToUser).toHaveBeenCalledOnce();
  });

  it('leaves the row pending when push is the only channel and no device was reached', async () => {
    await mockQueue([pendingRow()]);
    await mockPrefs({ u1: { email: false, browser: true } });
    await mockPush('failed');
    const { flushUser } = await load();
    expect(await flushUser('u1', NOW)).toMatchObject({ sent: 0, failed: 1 });
    expect(await updateInputs()).toEqual([]);
  });

  it('does not hold the row for a failed push once the email is accepted', async () => {
    await mockQueue([pendingRow()]);
    await mockPrefs({ u1: { browser: true } });
    await mockPush('failed');
    const { flushUser } = await load();
    expect(await flushUser('u1', NOW)).toMatchObject({ sent: 1, failed: 0 });
  });

  it('records a push that arrived when the email failed, so the retry is email only', async () => {
    await mockQueue([pendingRow()]);
    await mockPrefs({ u1: { browser: true } });
    const { flushUser, sendToUser, sendEmail } = await load();
    sendEmail.mockRejectedValueOnce(new Error('ses down'));

    expect(await flushUser('u1', NOW)).toMatchObject({ sent: 0, failed: 1 });
    const updates = await updateInputs();
    expect(updates).toHaveLength(1);
    expect(updates[0].UpdateExpression).toBe('SET #pushSentAt = :pushSentAt');
    expect(expressionProblems(updates[0])).toEqual([]);

    await mockQueue([pendingRow({ pushSentAt: NOW.toISOString() })]);
    expect((await flushUser('u1', NOW)).sent).toBe(1);
    expect(sendToUser).toHaveBeenCalledOnce();
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it('holds the push during quiet hours too', async () => {
    await mockQueue([pendingRow()]);
    await mockPrefs({ u1: { email: false, browser: true } });
    const prefs = await import('../../../src/services/notificationPrefs.js');
    vi.mocked(prefs.isInDndWindow).mockReturnValue(true);
    const { flushUser, sendToUser } = await load();
    expect((await flushUser('u1', NOW)).deferred).toBe(1);
    expect(sendToUser).not.toHaveBeenCalled();
  });

  it('never puts a completion note in the push', async () => {
    const { renderQueued } = await load();
    const rendered = renderQueued(
      pendingRow({
        kind: 'care_credit',
        items: [
          JSON.stringify({
            plantId: 'p1',
            plantName: 'Monstera',
            type: 'water',
            customType: null,
            actorName: 'Alex',
            note: 'key is under the mat',
          }),
        ],
      }) as never,
      'en',
      NOW
    );
    expect(rendered?.text).toContain('key is under the mat');
    expect(JSON.stringify([rendered?.subject, rendered?.push])).not.toContain('under the mat');
  });
});

// ---------------------------------------------------------------------------
// The hourly pass
// ---------------------------------------------------------------------------

describe('runHouseholdEmails', () => {
  it('counts an unsettled household apart from a quiet one', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const taskService = await import('../../../src/services/taskService.js');
    const plantService = await import('../../../src/services/plantService.js');
    vi.mocked(householdService.listAllHouseholdIds).mockResolvedValue(['hh', 'hh2'] as never);
    vi.mocked(taskService.getTasksDueBy).mockImplementation(
      async (householdId: string) => (householdId === 'hh' ? [unassignedTask] : []) as never
    );
    vi.mocked(plantService.getPlants).mockResolvedValue([] as never);
    await mockQueue([]);
    const { runHouseholdEmails } = await import('../../../src/services/householdEmails.js');

    const summary = await runHouseholdEmails(NOW);

    expect(summary).toMatchObject({ households: 2, offered: 0, unknown: 1, failed: 0 });
  });

  it('keeps one broken household from aborting the pass', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const taskService = await import('../../../src/services/taskService.js');
    vi.mocked(householdService.listAllHouseholdIds).mockResolvedValue(['bad', 'hh'] as never);
    vi.mocked(taskService.getTasksDueBy).mockImplementation(async (householdId: string) => {
      if (householdId === 'bad') throw new Error('ddb down');
      return [] as never;
    });
    await mockQueue([]);
    const { runHouseholdEmails } = await import('../../../src/services/householdEmails.js');

    const summary = await runHouseholdEmails(NOW);

    expect(summary.households).toBe(2);
    expect(summary.failed).toBe(1);
  });

  it('flushes a multi-household member exactly once per pass', async () => {
    const householdService = await import('../../../src/services/householdService.js');
    const taskService = await import('../../../src/services/taskService.js');
    vi.mocked(householdService.listAllHouseholdIds).mockResolvedValue(['hh', 'hh2'] as never);
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([] as never);
    await mockQueue([]);
    const { runHouseholdEmails } = await import('../../../src/services/householdEmails.js');
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');

    await runHouseholdEmails(NOW);

    const queries = vi
      .mocked(dynamodb.send)
      .mock.calls.filter((c) => (c[0] as { kind?: string }).kind === 'Query');
    expect(queries).toHaveLength(2); // u1 and u2, once each across both households
  });
});

// ---------------------------------------------------------------------------
// DynamoDB expression validity
// ---------------------------------------------------------------------------

/**
 * The checks DynamoDB itself runs on an UpdateCommand before it touches a row:
 * no attribute named bare in an expression (a reserved word such as `items`
 * fails with "Attribute name is a reserved keyword"), every `#name` and
 * `:value` defined, and nothing defined that no expression uses.
 *
 * Production, v0.24.0 to v0.53.0: the queue write spelled `items` bare, so
 * every household email failed here and none was ever queued. The mocked
 * client above accepts any input, which is how it went unnoticed.
 */
function expressionProblems(input: {
  UpdateExpression?: string;
  ConditionExpression?: string;
  ExpressionAttributeNames?: Record<string, string>;
  ExpressionAttributeValues?: Record<string, unknown>;
}): string[] {
  const FUNCTIONS = new Set([
    'if_not_exists',
    'list_append',
    'attribute_exists',
    'attribute_not_exists',
    'attribute_type',
    'begins_with',
    'contains',
    'size',
  ]);
  const KEYWORDS = new Set(['SET', 'ADD', 'REMOVE', 'DELETE', 'AND', 'OR', 'NOT', 'BETWEEN', 'IN']);
  const expressions = [input.UpdateExpression ?? '', input.ConditionExpression ?? ''].join(' ');
  const problems: string[] = [];
  for (const match of expressions.matchAll(/([#:]?)([A-Za-z_][A-Za-z0-9_]*)/g)) {
    const [token, sigil, word] = match;
    if (sigil === '#') {
      if (!input.ExpressionAttributeNames?.[token]) problems.push(`undefined name ${token}`);
    } else if (sigil === ':') {
      if (!(token in (input.ExpressionAttributeValues ?? {}))) {
        problems.push(`undefined value ${token}`);
      }
    } else if (!FUNCTIONS.has(word) && !KEYWORDS.has(word)) {
      problems.push(`bare attribute name ${word}`);
    }
  }
  for (const name of Object.keys(input.ExpressionAttributeNames ?? {})) {
    if (!new RegExp(`${name}\\b`).test(expressions)) problems.push(`unused name ${name}`);
  }
  for (const value of Object.keys(input.ExpressionAttributeValues ?? {})) {
    if (!new RegExp(`${value}\\b`).test(expressions)) problems.push(`unused value ${value}`);
  }
  return problems;
}

async function updateInputs() {
  const { dynamodb } = await import('../../../src/utils/dynamodb.js');
  return vi
    .mocked(dynamodb.send)
    .mock.calls.map((call) => call[0] as unknown as { kind: string; input: never })
    .filter((command) => command.kind === 'Update')
    .map((command) => command.input as Parameters<typeof expressionProblems>[0]);
}

describe('household email DynamoDB writes', () => {
  it('queues an up-for-grabs email with an expression DynamoDB accepts', async () => {
    const taskService = await import('../../../src/services/taskService.js');
    const plantService = await import('../../../src/services/plantService.js');
    vi.mocked(taskService.getTasksDueBy).mockResolvedValue([unassignedTask] as never);
    vi.mocked(plantService.getPlants).mockResolvedValue([{ id: 'p1', name: 'Monstera' }] as never);
    const { upForGrabsHousehold } = await import('../../../src/services/householdEmails.js');

    expect(await upForGrabsHousehold('hh', NOW)).toBe('queued');
    const updates = await updateInputs();
    expect(updates.length).toBeGreaterThan(0);
    for (const input of updates) {
      expect(expressionProblems(input)).toEqual([]);
      // The reserved word that broke production, named so the intent survives
      // a rewrite of the general check above.
      expect(input.ExpressionAttributeNames).toMatchObject({ '#items': 'items' });
      expect(input.ConditionExpression).toContain('size(#items)');
    }
  });

  it('counts overflow on a full roll-up with an expression DynamoDB accepts', async () => {
    const { dynamodb } = await import('../../../src/utils/dynamodb.js');
    vi.mocked(dynamodb.send)
      .mockRejectedValueOnce(conditionalFailure())
      .mockResolvedValueOnce({} as never);
    const { notifyCoveredCompletion } = await import('../../../src/services/householdEmails.js');
    const task = {
      plantId: 'p1',
      plantName: 'Monstera',
      type: 'water' as const,
      customType: null,
      assignedTo: 'u1',
    };

    expect(await notifyCoveredCompletion({ householdId: 'hh', task, completedBy: 'u2' }, NOW)).toBe(
      'counted'
    );
    const updates = await updateInputs();
    expect(updates).toHaveLength(2);
    for (const input of updates) expect(expressionProblems(input)).toEqual([]);
  });

  it('marks a delivered row sent with an expression DynamoDB accepts', async () => {
    await mockQueue([pendingRow()]);
    const { flushUser } = await import('../../../src/services/householdEmails.js');

    expect((await flushUser('u1', NOW)).sent).toBe(1);
    const updates = await updateInputs();
    expect(updates).toHaveLength(1);
    expect(expressionProblems(updates[0])).toEqual([]);
  });

  it('catches a bare reserved word, so the check above cannot pass vacuously', () => {
    expect(
      expressionProblems({
        UpdateExpression: 'SET items = :one',
        ConditionExpression: 'size(items) < :max',
        ExpressionAttributeValues: { ':one': [], ':max': 1 },
      })
    ).toEqual(['bare attribute name items', 'bare attribute name items']);
  });
});
