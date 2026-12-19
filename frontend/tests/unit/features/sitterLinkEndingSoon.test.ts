import { describe, expect, it } from 'vitest';
import {
  SITTER_LINK_ENDING_SOON_MS,
  endingSoonNextStep,
  formatSitterLinkEnd,
  isSitterLinkEndingSoon,
} from '@/features/household/sitterLinkState';

/**
 * A free seven-day link that runs out while the family is still away leaves
 * the plants uncovered, and nothing said so until the sitter's link stopped
 * opening. These pin the 48-hour warning: when it starts, which links can
 * never carry it, and what the household is told to do on each plan.
 */
const NOW = Date.parse('2026-12-20T18:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const grant = (
  over: Partial<{ status: 'active' | 'revoked'; startsAt: string; expiresAt: string }> = {}
) => ({
  status: 'active' as const,
  startsAt: new Date(NOW - 5 * DAY).toISOString(),
  expiresAt: new Date(NOW + DAY).toISOString(),
  ...over,
});

describe('isSitterLinkEndingSoon', () => {
  it('flags a live link that ends tomorrow, and not one with a week left', () => {
    expect(isSitterLinkEndingSoon(grant(), NOW)).toBe(true);
    expect(
      isSitterLinkEndingSoon(grant({ expiresAt: new Date(NOW + 7 * DAY).toISOString() }), NOW)
    ).toBe(false);
  });

  it('starts exactly at 48 hours out, inclusive', () => {
    expect(SITTER_LINK_ENDING_SOON_MS).toBe(48 * HOUR);
    const at = grant({ expiresAt: new Date(NOW + 48 * HOUR).toISOString() });
    const justOver = grant({ expiresAt: new Date(NOW + 48 * HOUR + 1).toISOString() });
    expect(isSitterLinkEndingSoon(at, NOW)).toBe(true);
    expect(isSitterLinkEndingSoon(justOver, NOW)).toBe(false);
    // One millisecond before the end it still works, so it is still ending soon.
    expect(isSitterLinkEndingSoon(grant({ expiresAt: new Date(NOW + 1).toISOString() }), NOW)).toBe(
      true
    );
  });

  it('never flags a revoked link, even one inside the window', () => {
    expect(isSitterLinkEndingSoon(grant({ status: 'revoked' }), NOW)).toBe(false);
  });

  it('never flags an expired link, including one ending this exact millisecond', () => {
    expect(
      isSitterLinkEndingSoon(grant({ expiresAt: new Date(NOW - HOUR).toISOString() }), NOW)
    ).toBe(false);
    expect(isSitterLinkEndingSoon(grant({ expiresAt: new Date(NOW).toISOString() }), NOW)).toBe(
      false
    );
  });

  it('never flags a scheduled link that has not opened yet', () => {
    const scheduled = grant({
      startsAt: new Date(NOW + HOUR).toISOString(),
      expiresAt: new Date(NOW + 10 * HOUR).toISOString(),
    });
    expect(isSitterLinkEndingSoon(scheduled, NOW)).toBe(false);
  });

  it('does not warn about a link whose end cannot be read', () => {
    expect(isSitterLinkEndingSoon(grant({ expiresAt: 'not-a-date' }), NOW)).toBe(false);
  });
});

describe('endingSoonNextStep', () => {
  it('Seedling with its one live link in use: upgrade, because a second link cannot queue', () => {
    expect(endingSoonNextStep({ planId: 'seedling', maxActive: 1 }, 1)).toBe('upgrade');
  });

  it('Garden and Greenhouse under their cap: start a new link', () => {
    expect(endingSoonNextStep({ planId: 'garden', maxActive: 10 }, 1)).toBe('newLink');
    expect(endingSoonNextStep({ planId: 'greenhouse', maxActive: 25 }, 3)).toBe('newLink');
  });

  it('a paid plan at its own cap is never offered an upgrade', () => {
    expect(endingSoonNextStep({ planId: 'garden', maxActive: 10 }, 10)).toBe('none');
  });

  it('an unknown plan gets no step rather than a guessed one', () => {
    expect(endingSoonNextStep(null, 1)).toBe('none');
  });
});

describe('formatSitterLinkEnd', () => {
  const end = '2026-12-21T02:30:00.000Z';

  it('prints the end in the household zone, with the zone named', () => {
    // 02:30 UTC on the 21st is 6:30 PM on the 20th in Los Angeles.
    const la = formatSitterLinkEnd(end, 'America/Los_Angeles', 'en-US');
    expect(la).toMatch(/Sun, Dec 20/);
    expect(la).toMatch(/6:30\s?PM/);
    expect(la).toMatch(/PST/);

    const ny = formatSitterLinkEnd(end, 'America/New_York', 'en-US');
    expect(ny).toMatch(/9:30\s?PM/);
    expect(ny).toMatch(/EST/);
  });

  it('a different zone can move the end to another day', () => {
    expect(formatSitterLinkEnd(end, 'Europe/Madrid', 'en-US')).toMatch(/Mon, Dec 21.*3:30\s?AM/);
  });

  it('falls back to the device zone for an unset or unknown zone instead of throwing', () => {
    const device = formatSitterLinkEnd(end, null, 'en-US');
    expect(device).not.toBe('');
    expect(formatSitterLinkEnd(end, 'Not/AZone', 'en-US')).toBe(device);
  });

  it('returns nothing for an unreadable end', () => {
    expect(formatSitterLinkEnd('nope', 'America/Los_Angeles', 'en-US')).toBe('');
  });
});
