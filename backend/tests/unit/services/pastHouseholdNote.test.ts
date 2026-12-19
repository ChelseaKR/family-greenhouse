import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@aws-sdk/lib-dynamodb', () => ({
  GetCommand: vi.fn(function (input) {
    return { input, kind: 'Get' };
  }),
  PutCommand: vi.fn(function (input) {
    return { input, kind: 'Put' };
  }),
  DeleteCommand: vi.fn(function (input) {
    return { input, kind: 'Delete' };
  }),
}));
vi.mock('../../../src/utils/dynamodb.js', () => ({
  dynamodb: { send: vi.fn() },
  TABLE_NAME: 'test-table',
}));
vi.mock('../../../src/utils/cognito.js', () => ({
  cognito: { send: vi.fn() },
  USER_POOL_ID: 'test-pool',
}));
vi.mock('../../../src/services/emailNotifier.js', () => ({ sendEmailAccepted: vi.fn() }));
vi.mock('../../../src/services/emailSuppression.js', () => ({ checkAddress: vi.fn() }));
vi.mock('../../../src/services/notificationPrefs.js', () => ({ getPreferences: vi.fn() }));
vi.mock('../../../src/services/householdService.js', () => ({
  listAllHouseholdIds: vi.fn(),
  getHousehold: vi.fn(),
  getHouseholdMembers: vi.fn(),
}));
vi.mock('../../../src/services/billing.js', () => ({ getHouseholdSubscription: vi.fn() }));

import { dynamodb } from '../../../src/utils/dynamodb.js';
import * as emailNotifier from '../../../src/services/emailNotifier.js';
import * as emailSuppression from '../../../src/services/emailSuppression.js';
import * as notificationPrefs from '../../../src/services/notificationPrefs.js';
import * as householdService from '../../../src/services/householdService.js';
import {
  OPENING,
  SUBJECT,
  composePastHouseholdNote,
  hashId,
  noteBodyText,
  planPastHouseholdNote,
  previewSuppression,
  sendPastHouseholdNote,
  type NoteVersion,
} from '../../../src/services/pastHouseholdNote.js';
import type { HouseholdMember, Household } from '../../../src/models/types.js';
import type { NotificationPreferences } from '../../../src/services/notificationPrefs.js';

const NOW = new Date('2027-01-06T17:00:00.000Z');

// ---------------------------------------------------------------------------
// The approved text, typed out from the 2026-12-19 decision, NOT built from
// the module's constants: this is the check that the module says exactly what
// was approved.
// ---------------------------------------------------------------------------

const APPROVED_SUBJECT = 'A quick question about Family Greenhouse';

const APPROVED_V1_OPENING =
  "I'm Chelsea, and I make Family Greenhouse. You set up a household and tried it, and I'd like to know how it went. What got in the way, or what was missing? One line is plenty.";
const APPROVED_V2_OPENING =
  "I'm Chelsea, and I make Family Greenhouse. You set up a household this fall, and I'd like to know how it is going. What gets in the way, or what is missing? One line is plenty.";

function approvedBody(greeting: string, opening: string): string {
  return (
    `${greeting}\n\n` +
    `${opening}\n\n` +
    "Some of our emails, including reminders, were not going out for part of this fall. That was my mistake, and it's fixed.\n\n" +
    'Chelsea\n\n' +
    "This is the only note I'll send about this."
  );
}

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

interface FakeCommand {
  kind: 'Get' | 'Put' | 'Delete';
  input: { Key?: { PK?: string; SK?: string }; Item?: Record<string, unknown> };
}

let markers: Set<string>;
let commands: FakeCommand[];

function keyOf(cmd: FakeCommand): string {
  const key = cmd.input.Key ?? {
    PK: cmd.input.Item?.PK as string,
    SK: cmd.input.Item?.SK as string,
  };
  return `${key.PK}|${key.SK}`;
}

function installFakeTable(): void {
  markers = new Set();
  commands = [];
  vi.mocked(dynamodb.send).mockImplementation(async (command: unknown) => {
    const cmd = command as FakeCommand;
    commands.push(cmd);
    const key = keyOf(cmd);
    if (cmd.kind === 'Get') return { Item: markers.has(key) ? { PK: 'x' } : undefined };
    if (cmd.kind === 'Put') {
      if (markers.has(key)) {
        const err = new Error('The conditional request failed');
        err.name = 'ConditionalCheckFailedException';
        throw err;
      }
      markers.add(key);
      return {};
    }
    markers.delete(key);
    return {};
  });
}

function person(userId: string, overrides: Partial<HouseholdMember> = {}): HouseholdMember {
  return {
    householdId: 'unused',
    userId,
    name: `Name ${userId}`,
    email: `${userId}@example.com`,
    role: 'admin',
    joinedAt: '2026-09-10T00:00:00.000Z',
    ...overrides,
  } as HouseholdMember;
}

interface World {
  households: Record<string, { creator: string | null; members: HouseholdMember[] }>;
  emailOff?: string[];
}

function install(world: World): void {
  vi.mocked(householdService.listAllHouseholdIds).mockResolvedValue(Object.keys(world.households));
  vi.mocked(householdService.getHousehold).mockImplementation(async (id: string) => {
    const h = world.households[id];
    return h ? ({ id, createdBy: h.creator ?? undefined } as unknown as Household) : null;
  });
  vi.mocked(householdService.getHouseholdMembers).mockImplementation(
    async (id: string) => world.households[id]?.members ?? []
  );
  vi.mocked(notificationPrefs.getPreferences).mockImplementation(
    async (userId: string) =>
      ({ email: !(world.emailOff ?? []).includes(userId) }) as NotificationPreferences
  );
}

const WORLD: World = {
  households: {
    h1: { creator: 'c1', members: [person('c1'), person('m1', { role: 'member' } as never)] },
    h2: { creator: 'c2', members: [person('c2'), person('m2'), person('m3')] },
    h3: { creator: 'c3', members: [person('c3')] },
    other: { creator: 'c9', members: [person('c9'), person('m9')] },
  },
};

const set = (...ids: string[]) => new Set(ids);

beforeEach(() => {
  vi.clearAllMocks();
  installFakeTable();
  install(WORLD);
  vi.mocked(emailSuppression.checkAddress).mockResolvedValue({ status: 'ok' } as never);
  vi.mocked(emailNotifier.sendEmailAccepted).mockResolvedValue({
    accepted: true,
    reason: 'sent',
  } as never);
});

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

describe('the approved copy', () => {
  it('pins the subject and both openings word for word', () => {
    expect(SUBJECT).toBe(APPROVED_SUBJECT);
    expect(OPENING[1]).toBe(APPROVED_V1_OPENING);
    expect(OPENING[2]).toBe(APPROVED_V2_OPENING);
  });

  it('version 1 (default) body is exactly the approved text', () => {
    expect(noteBodyText({ name: 'Sam Rivera', email: 'sam@example.com', version: 1 })).toBe(
      approvedBody('Hi Sam,', APPROVED_V1_OPENING)
    );
  });

  it('version 2 replaces only the first paragraph', () => {
    const v1 = noteBodyText({ name: 'Sam', email: 'sam@example.com', version: 1 });
    const v2 = noteBodyText({ name: 'Sam', email: 'sam@example.com', version: 2 });
    expect(v2).toBe(approvedBody('Hi Sam,', APPROVED_V2_OPENING));
    expect(v2.replace(APPROVED_V2_OPENING, APPROVED_V1_OPENING)).toBe(v1);
  });

  it('falls back to "Hi," when there is no usable first name', () => {
    for (const name of ['', '   ', null, undefined, 'jane.doe', 'x@example.com']) {
      expect(noteBodyText({ name, email: 'jane.doe@example.com', version: 1 })).toBe(
        approvedBody('Hi,', APPROVED_V1_OPENING)
      );
    }
  });

  it('the sent email is the approved body as plain text, nothing added', () => {
    const email = composePastHouseholdNote({ name: 'Sam', email: 's@example.com', version: 2 });
    expect(email).toEqual({
      subject: APPROVED_SUBJECT,
      text: `${approvedBody('Hi Sam,', APPROVED_V2_OPENING)}\n`,
    });
  });

  // Negative control: these must FAIL if the dropped plant-sitter paragraph,
  // any link, a price or an offer comes back. The sabotage check below proves
  // the matchers actually bite.
  const forbidden: [string, RegExp][] = [
    ['plant-sitter paragraph', /sitter|holiday|away|travel/i],
    ['URL', /https?:\/\/|www\.|\.(com|net|app)\b/i],
    ['price', /\$|\bprice\b|\/mo\b|\bfree\b/i],
    ['iPhone or app store', /iphone|app store/i],
    ['offer', /\btrial\b|\bdiscount\b|\boffer\b|\bcoupon\b/i],
  ];

  it.each([1, 2] as NoteVersion[])(
    'version %s has no sitter paragraph, URL, price or offer',
    (v) => {
      const { subject, text } = composePastHouseholdNote({
        name: 'Sam',
        email: 's@x.io',
        version: v,
      });
      for (const [what, re] of forbidden) {
        expect(re.test(`${subject}\n${text}`), what).toBe(false);
      }
    }
  );

  it('the negative-control matchers catch a sitter paragraph or a URL (sabotage check)', () => {
    const body = noteBodyText({ name: 'Sam', email: 's@x.io', version: 1 });
    const withSitter = body.replace(
      'Chelsea\n\n',
      'If you are away over the holidays, a plant sitter can cover your tasks.\n\nChelsea\n\n'
    );
    const withUrl = `${body}\n\nhttps://familygreenhouse.net`;
    expect(withSitter).not.toBe(body);
    expect(withUrl).not.toBe(body);
    expect(forbidden[0]![1].test(withSitter)).toBe(true);
    expect(forbidden[1]![1].test(withUrl)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

describe('planPastHouseholdNote', () => {
  it('mails only the creator of each named household', async () => {
    const plan = await planPastHouseholdNote({ allowlist: set('h1', 'h2'), active: set() });
    expect(plan.recipients.map((r) => r.userId).sort()).toEqual(['c1', 'c2']);
    expect(plan.skipped.nonCreator).toBe(3); // m1, m2, m3
  });

  it('skips every household outside the allow-list', async () => {
    const plan = await planPastHouseholdNote({ allowlist: set('h3'), active: set() });
    expect(plan.householdsScanned).toBe(4);
    expect(plan.householdsNotAllowlisted).toBe(3);
    expect(plan.recipients.map((r) => r.userId)).toEqual(['c3']);
    expect(householdService.getHouseholdMembers).toHaveBeenCalledTimes(1);
  });

  it('skips a creator with email turned off', async () => {
    install({ ...WORLD, emailOff: ['c2'] });
    const plan = await planPastHouseholdNote({ allowlist: set('h1', 'h2'), active: set() });
    expect(plan.recipients.map((r) => r.userId)).toEqual(['c1']);
    expect(plan.skipped.emailOff).toBe(1);
  });

  it('gives version 2 only to households passed as active', async () => {
    const plan = await planPastHouseholdNote({ allowlist: set('h1', 'h2'), active: set('h2') });
    const versions = Object.fromEntries(plan.recipients.map((r) => [r.userId, r.version]));
    expect(versions).toEqual({ c1: 1, c2: 2 });
  });

  it('reports named ids only by hash, and flags ids that match nothing', async () => {
    const plan = await planPastHouseholdNote({ allowlist: set('h1', 'nope'), active: set() });
    expect(plan.named).toEqual(
      expect.arrayContaining([
        { hashedId: hashId('h1'), version: 1, outcome: 'creator' },
        { hashedId: hashId('nope'), version: 1, outcome: 'not_found' },
      ])
    );
    expect(JSON.stringify(plan.named)).not.toMatch(/"h1"|nope/);
  });

  it('skips a household whose creator is no longer a member', async () => {
    install({ households: { h1: { creator: 'gone', members: [person('m1')] } } });
    const plan = await planPastHouseholdNote({ allowlist: set('h1'), active: set() });
    expect(plan.recipients).toEqual([]);
    expect(plan.named[0]?.outcome).toBe('creator_not_member');
    expect(plan.skipped.nonCreator).toBe(1);
  });

  it('refuses an empty allow-list or an --active id outside it', async () => {
    await expect(planPastHouseholdNote({ allowlist: set(), active: set() })).rejects.toThrow();
    await expect(
      planPastHouseholdNote({ allowlist: set('h1'), active: set('h2') })
    ).rejects.toThrow();
    expect(householdService.listAllHouseholdIds).not.toHaveBeenCalled();
  });

  it('only reads: no Put or Delete while planning and previewing', async () => {
    const plan = await planPastHouseholdNote({ allowlist: set('h1', 'h2', 'h3'), active: set() });
    await previewSuppression(plan.recipients);
    expect(commands.every((c) => c.kind === 'Get')).toBe(true);
    expect(emailNotifier.sendEmailAccepted).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

describe('sendPastHouseholdNote', () => {
  it('sends the plain-text note with no per-message reply-to, once per person', async () => {
    const plan = await planPastHouseholdNote({ allowlist: set('h1', 'h2'), active: set('h2') });
    const summary = await sendPastHouseholdNote(plan.recipients, { now: NOW });
    expect(summary).toMatchObject({ sent: 2, sentVersion2: 1, failed: 0 });
    for (const [msg] of vi.mocked(emailNotifier.sendEmailAccepted).mock.calls) {
      expect(msg.subject).toBe(APPROVED_SUBJECT);
      expect(msg.html).toBeUndefined();
      expect(msg.replyTo).toBeUndefined();
    }

    const again = await planPastHouseholdNote({ allowlist: set('h1', 'h2'), active: set() });
    expect(again.recipients).toEqual([]);
    expect(again.skipped.alreadySent).toBe(2);
  });

  it('releases the marker when a send fails, so a re-run retries', async () => {
    vi.mocked(emailNotifier.sendEmailAccepted).mockRejectedValueOnce(new Error('SES down'));
    const plan = await planPastHouseholdNote({ allowlist: set('h1'), active: set() });
    const summary = await sendPastHouseholdNote(plan.recipients, { now: NOW });
    expect(summary.failed).toBe(1);
    expect(markers.size).toBe(0);
  });
});
