import { describe, expect, it } from 'vitest';
import {
  answerStaleCompletion,
  conflictMessage,
  latestCompletionOfTask,
} from '../../../src/services/completionConflict.js';
import type { TaskCompletion } from '../../../src/models/types.js';

function completion(overrides: Partial<TaskCompletion>): TaskCompletion {
  return {
    id: 'c1',
    householdId: 'hh-1',
    plantId: 'p1',
    taskId: 't1',
    taskType: 'water',
    completedBy: 'user-2',
    completedByName: 'Sam',
    completedAt: '2026-12-09T08:10:00.000Z',
    notes: null,
    ...overrides,
  };
}

const task = {
  id: 't1',
  nextDue: '2026-12-16T08:10:00.000Z',
  lastCompleted: '2026-12-09T08:10:00.000Z',
};
const KEY = 'queued-completion-0001';

describe('latestCompletionOfTask', () => {
  it('picks the newest completion of the task and ignores other tasks', () => {
    const rows = [
      completion({ id: 'old', completedAt: '2026-12-01T00:00:00.000Z' }),
      completion({ id: 'other-task', taskId: 't2', completedAt: '2026-12-10T00:00:00.000Z' }),
      completion({ id: 'new', completedAt: '2026-12-09T08:10:00.000Z' }),
    ];
    expect(latestCompletionOfTask(rows, 't1')?.id).toBe('new');
    expect(latestCompletionOfTask(rows, 'missing')).toBeNull();
  });
});

describe('answerStaleCompletion', () => {
  it("names who completed it and when when somebody else's completion is newest", () => {
    const answer = answerStaleCompletion({
      task,
      completions: [completion({})],
      idempotencyKey: KEY,
    });
    expect(answer).toEqual({
      kind: 'conflict',
      details: {
        code: 'TASK_CONFLICT',
        taskId: 't1',
        currentNextDue: task.nextDue,
        lastCompleted: task.lastCompleted,
        lastCompletion: {
          completedBy: 'user-2',
          completedByName: 'Sam',
          completedAt: '2026-12-09T08:10:00.000Z',
        },
      },
    });
    if (answer.kind === 'conflict') {
      expect(conflictMessage(answer.details)).toMatch(/^Sam already completed this task/);
    }
  });

  it('recognizes its own earlier attempt by the key on the newest completion', () => {
    expect(
      answerStaleCompletion({
        task,
        completions: [completion({ completedBy: 'user-1', clientRequestId: KEY })],
        idempotencyKey: KEY,
      })
    ).toEqual({ kind: 'own' });
  });

  it('does not take an OLDER completion with the same key as its own', () => {
    // Negative control for the case above: the key matches, but somebody
    // else completed the task after it, so this is a conflict.
    const answer = answerStaleCompletion({
      task,
      completions: [
        completion({ id: 'mine', completedAt: '2026-12-02T00:00:00.000Z', clientRequestId: KEY }),
        completion({ id: 'theirs' }),
      ],
      idempotencyKey: KEY,
    });
    expect(answer.kind).toBe('conflict');
  });

  it('reports a snoozed or rescheduled task with no completion to name', () => {
    const answer = answerStaleCompletion({
      task: { ...task, lastCompleted: null },
      completions: [],
      idempotencyKey: KEY,
    });
    expect(answer).toMatchObject({ kind: 'conflict', details: { lastCompletion: null } });
    if (answer.kind === 'conflict') {
      expect(conflictMessage(answer.details)).toMatch(/changed \(it is now due/);
    }
  });
});
