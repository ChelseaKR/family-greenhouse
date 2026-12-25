import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/services/pastHouseholdNote.js', () => ({
  NOTICE_ID: 'past-household-note-2026-12',
  planPastHouseholdNote: vi.fn(),
  previewSuppression: vi.fn(),
  sendPastHouseholdNote: vi.fn(),
}));

import * as note from '../../../src/services/pastHouseholdNote.js';
import {
  argsProblem,
  parseCliArgs,
  run,
  sendEnvironmentProblem,
  type RunDeps,
} from '../../../src/scripts/sendPastHouseholdNote.js';

const NOW = new Date('2027-01-06T17:00:00.000Z');
const SEND_ENV = {
  SES_FROM_EMAIL: 'Family Greenhouse <hello@familygreenhouse.net>',
  SES_REPLY_TO: 'support@familygreenhouse.net',
};
const HH = ['--household', 'hh-alpha', '--household', 'hh-beta'];

const recipient = (userId: string, version: 1 | 2) => ({
  userId,
  email: `${userId}@example.com`,
  name: 'Sam',
  version,
});

let lines: string[];
function deps(overrides: Partial<RunDeps> = {}): RunDeps {
  return { now: NOW, env: SEND_ENV, print: (line) => lines.push(line), ...overrides };
}

beforeEach(() => {
  vi.clearAllMocks();
  lines = [];
  vi.mocked(note.planPastHouseholdNote).mockResolvedValue({
    householdsScanned: 40,
    householdsNotAllowlisted: 38,
    named: [
      { hashedId: 'aaaaaaaaaaaa', version: 1, outcome: 'creator' },
      { hashedId: 'bbbbbbbbbbbb', version: 2, outcome: 'creator' },
    ],
    recipients: [recipient('u1', 1), recipient('u2', 2)],
    skipped: { nonCreator: 3, emailOff: 0, noAddress: 0, alreadySent: 0 },
  });
  vi.mocked(note.previewSuppression).mockImplementation(async (recipients) => ({
    sendable: [...recipients],
    suppressed: 0,
    suppressionUnknown: 0,
  }));
  vi.mocked(note.sendPastHouseholdNote).mockResolvedValue({
    sent: 2,
    sentVersion2: 1,
    alreadySent: 0,
    suppressed: 0,
    suppressionUnknown: 0,
    notConfigured: 0,
    failed: 0,
  });
});

describe('parseCliArgs and argsProblem', () => {
  it('collects repeated --household and --active ids; --confirm defaults off', () => {
    const args = parseCliArgs([...HH, '--active', 'hh-beta']);
    expect(args).toEqual({
      confirm: false,
      households: new Set(['hh-alpha', 'hh-beta']),
      active: new Set(['hh-beta']),
    });
    expect(argsProblem(args)).toBeNull();
  });

  it('requires at least one --household', () => {
    expect(argsProblem(parseCliArgs([]))).toMatch(/--household/);
  });

  it('requires every --active id to be a --household id', () => {
    expect(argsProblem(parseCliArgs([...HH, '--active', 'hh-gamma']))).toMatch(/--active/);
  });

  it('rejects unknown flags', () => {
    expect(() => parseCliArgs(['--allowlist', 'x'])).toThrow();
  });
});

describe('sendEnvironmentProblem', () => {
  it('needs SES_FROM_EMAIL and SES_REPLY_TO (replies go to support)', () => {
    expect(sendEnvironmentProblem(SEND_ENV)).toBeNull();
    expect(sendEnvironmentProblem({ SES_REPLY_TO: 'x' })).toMatch(/SES_FROM_EMAIL/);
    expect(sendEnvironmentProblem({ SES_FROM_EMAIL: 'x' })).toMatch(/SES_REPLY_TO/);
  });
});

describe('run', () => {
  it('a dry run sends nothing and prints counts and hashed ids only', async () => {
    const code = await run([...HH, '--active', 'hh-beta'], deps());
    expect(code).toBe(0);
    expect(note.sendPastHouseholdNote).not.toHaveBeenCalled();
    const out = lines.join('\n');
    expect(out).toContain('2 would be emailed, 1 of them with version 2');
    expect(out).toContain('3 not the creator');
    expect(out).toContain('household aaaaaaaaaaaa: version 1, creator');
    expect(out).toContain('nothing was emailed and nothing was written');
    expect(out).not.toMatch(/@|u1|u2|Sam|hh-alpha|hh-beta/);
  });

  it('passes the named and active ids to the plan', async () => {
    await run([...HH, '--active', 'hh-beta'], deps());
    expect(vi.mocked(note.planPastHouseholdNote).mock.calls[0]?.[0]).toEqual({
      allowlist: new Set(['hh-alpha', 'hh-beta']),
      active: new Set(['hh-beta']),
    });
  });

  it('a dry run works without send settings, and says --confirm would refuse', async () => {
    expect(await run(HH, deps({ env: {} }))).toBe(0);
    expect(lines.join('\n')).toMatch(/--confirm would refuse.*SES_FROM_EMAIL/);
  });

  it('sending needs --confirm', async () => {
    await run(HH, deps());
    expect(note.sendPastHouseholdNote).not.toHaveBeenCalled();

    expect(await run([...HH, '--confirm'], deps())).toBe(0);
    expect(note.sendPastHouseholdNote).toHaveBeenCalledTimes(1);
    const out = lines.join('\n');
    expect(out).toContain('Sent: 2, 1 of them with version 2.');
    expect(out).not.toMatch(/@|u1|u2|Sam|hh-alpha|hh-beta/);
  });

  it('refuses before reading anything with no --household or a stray --active', async () => {
    expect(await run(['--confirm'], deps())).toBe(1);
    expect(await run([...HH, '--active', 'hh-gamma', '--confirm'], deps())).toBe(1);
    expect(note.planPastHouseholdNote).not.toHaveBeenCalled();
  });

  it('--confirm refuses without send settings, before reading anything', async () => {
    expect(await run([...HH, '--confirm'], deps({ env: { SES_FROM_EMAIL: 'x' } }))).toBe(1);
    expect(note.planPastHouseholdNote).not.toHaveBeenCalled();
    expect(note.sendPastHouseholdNote).not.toHaveBeenCalled();
  });

  it('exits non-zero when some sends failed', async () => {
    vi.mocked(note.sendPastHouseholdNote).mockResolvedValueOnce({
      sent: 1,
      sentVersion2: 0,
      alreadySent: 0,
      suppressed: 0,
      suppressionUnknown: 0,
      notConfigured: 0,
      failed: 1,
    });
    expect(await run([...HH, '--confirm'], deps())).toBe(1);
    expect(lines.join('\n')).toMatch(/re-running sends only to them/);
  });
});
