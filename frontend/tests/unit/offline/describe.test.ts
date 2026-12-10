/**
 * The offline queue's words (#666): a queued completion is never worded as
 * applied, and a conflict names who did it only when that is what happened.
 */
import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { OFFLINE_NS } from '@/offline/i18n';
import { describeConflict, describeItem, describeReport, describeState } from '@/offline/describe';
import type { QueuedCompletion } from '@/offline/queue';

const t = i18n.getFixedT('en', OFFLINE_NS) as unknown as (
  key: string,
  options?: Record<string, unknown>
) => string;
const NOW = new Date('2026-12-09T10:10:00.000Z');

const item: QueuedCompletion = {
  id: 'key-0000000000000001',
  userId: 'u1',
  householdId: 'hh-1',
  taskId: 't1',
  plantId: 'p1',
  expectedNextDue: '2026-12-09T08:00:00.000Z',
  taskType: 'water',
  customType: null,
  plantName: 'Fern',
  observedLastCompleted: '2026-12-02T08:00:00.000Z',
  queuedAt: '2026-12-09T09:00:00.000Z',
  seq: 1,
  state: 'queued',
  attempts: 0,
};

const conflict = {
  kind: 'conflict' as const,
  completedBy: 'u2',
  completedByName: 'Sam',
  completedAt: '2026-12-09T08:10:00.000Z',
  currentNextDue: '2026-12-16T08:10:00.000Z',
  duplicateCare: false,
};

describe('describeItem / describeState', () => {
  it('names the care and the plant', () => {
    expect(describeItem(item, t)).toBe('Water, Fern');
    expect(describeItem({ ...item, customType: 'Mist', plantName: null }, t)).toBe('Mist, a plant');
  });

  it('says a queued completion is waiting, not done', () => {
    expect(describeState(item, 'u1', t, NOW)).toBe('Waiting to sync');
  });

  it('says a deleted task was not applied', () => {
    expect(describeState({ ...item, state: 'gone', outcome: { kind: 'gone' } }, 'u1', t, NOW)).toBe(
      'Not applied: this task was deleted.'
    );
  });

  it('asks before applying a week-old completion', () => {
    expect(describeState({ ...item, state: 'needs-confirmation' }, 'u1', t, NOW)).toMatch(
      /^Saved Dec 9, 2026, more than a week ago\. Apply it now\?$/
    );
  });
});

describe('describeConflict', () => {
  it('names who completed it first and how long ago', () => {
    expect(describeConflict(conflict, item.observedLastCompleted, 'u1', t, NOW)).toBe(
      'Not applied: Sam already did it 2 hours ago.'
    );
  });

  it('says "you" when the newer completion is the same member on another device', () => {
    expect(
      describeConflict({ ...conflict, completedBy: 'u1' }, item.observedLastCompleted, 'u1', t, NOW)
    ).toBe('Not applied: you already logged it 2 hours ago.');
  });

  it('does not blame the last person to water it when the task was rescheduled instead', () => {
    // Negative control: Sam's completion is the one the member already saw,
    // so it is not news; the occurrence moved some other way.
    expect(describeConflict(conflict, conflict.completedAt, 'u1', t, NOW)).toBe(
      'Not applied: this task changed while you were offline. It is now due Dec 16, 2026.'
    );
  });

  it('words a double-care conflict as the same care logged', () => {
    expect(describeConflict({ ...conflict, duplicateCare: true }, null, 'u1', t, NOW)).toBe(
      'Not applied: Sam logged the same care 2 hours ago.'
    );
  });
});

describe('describeReport', () => {
  it('counts what synced, what was not applied, and what needs an OK', () => {
    expect(
      describeReport(
        {
          applied: [
            { item, task: {} as never },
            { item, task: {} as never },
          ],
          settled: [item],
          needsConfirmation: [],
        },
        t
      )
    ).toBe(
      '2 saved completions synced. 1 saved completion was not applied. See Saved on this device.'
    );
  });
});
