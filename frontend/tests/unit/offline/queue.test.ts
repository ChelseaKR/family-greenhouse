/**
 * The offline completion queue (#666): what is saved, in what order it is
 * sent, and what each answer from the server leaves behind.
 */
import { describe, expect, it, vi } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import {
  STALE_AFTER_MS,
  classifySendError,
  createMemoryStorage,
  createOfflineQueue,
  readCompletionConflict,
  type EnqueueInput,
  type QueuedCompletion,
} from '@/offline/queue';
import type { Task } from '@/services/plantService';

function httpError(status: number, data: unknown = {}): AxiosError {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError('failed', 'ERR_BAD_RESPONSE', config, null, {
    status,
    statusText: '',
    headers: {},
    config,
    data,
  });
}

const noAnswer = () =>
  new AxiosError('Network Error', 'ERR_NETWORK', { headers: new AxiosHeaders() });

const input = (taskId: string, extra: Partial<EnqueueInput> = {}): EnqueueInput => ({
  userId: 'u1',
  householdId: 'hh-1',
  taskId,
  plantId: 'p1',
  expectedNextDue: '2026-12-09T08:00:00.000Z',
  taskType: 'water',
  plantName: 'Fern',
  observedLastCompleted: '2026-12-02T08:00:00.000Z',
  ...extra,
});

const taskFor = (item: QueuedCompletion) => ({ id: item.taskId }) as Task;

function freshQueue(initial: QueuedCompletion[] = []) {
  const storage = createMemoryStorage(initial);
  return { storage, queue: createOfflineQueue(Promise.resolve(storage)) };
}

describe('enqueue', () => {
  it('saves to storage with the given key, and does not queue the same task twice', async () => {
    const { storage, queue } = freshQueue();
    const first = await queue.enqueue(input('t1', { id: 'key-0000000000000001' }));
    const again = await queue.enqueue(input('t1'));

    expect(first.created).toBe(true);
    expect(again).toEqual({ item: first.item, created: false });
    expect(await storage.getAll()).toEqual([
      expect.objectContaining({ id: 'key-0000000000000001', taskId: 't1', state: 'queued' }),
    ]);
  });

  it('loads what an earlier session saved, and re-queues an item that was mid-send', async () => {
    const { queue } = freshQueue([
      {
        ...(await (async () => {
          const q = freshQueue().queue;
          return (await q.enqueue(input('t1'))).item;
        })()),
        state: 'syncing',
      },
    ]);
    await queue.ready;
    expect(queue.items().map((item) => item.state)).toEqual(['queued']);
  });
});

describe('sync', () => {
  it('sends in the order they were saved, removes what was applied, and reports it', async () => {
    const { storage, queue } = freshQueue();
    await queue.enqueue(input('t1'));
    await queue.enqueue(input('t2'));
    const sent: string[] = [];

    const report = await queue.sync('u1', async (item) => {
      sent.push(item.taskId);
      return taskFor(item);
    });

    expect(sent).toEqual(['t1', 't2']);
    expect(report.applied.map(({ task }) => task.id)).toEqual(['t1', 't2']);
    expect(queue.items()).toEqual([]);
    expect(await storage.getAll()).toEqual([]);
  });

  it('a second sync sends nothing new (the replay is idempotent on this side too)', async () => {
    const { queue } = freshQueue();
    await queue.enqueue(input('t1'));
    const send = vi.fn(async (item: QueuedCompletion) => taskFor(item));
    await queue.sync('u1', send);
    await queue.sync('u1', send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends the same key on every attempt', async () => {
    const { queue } = freshQueue();
    const { item } = await queue.enqueue(input('t1'));
    const keys: string[] = [];
    const send = vi.fn(async (sent: QueuedCompletion) => {
      keys.push(sent.id);
      if (keys.length === 1) throw noAnswer();
      return taskFor(sent);
    });
    await queue.sync('u1', send);
    await queue.sync('u1', send);
    expect(keys).toEqual([item.id, item.id]);
  });

  it('stops at the first "try later" and keeps it and everything after it queued', async () => {
    const { queue } = freshQueue();
    await queue.enqueue(input('t1'));
    await queue.enqueue(input('t2'));
    const send = vi.fn(async () => {
      throw httpError(503);
    });

    const report = await queue.sync('u1', send);

    expect(send).toHaveBeenCalledTimes(1);
    expect(report.applied).toEqual([]);
    expect(queue.items().map((item) => [item.taskId, item.state, item.attempts])).toEqual([
      ['t1', 'queued', 1],
      ['t2', 'queued', 0],
    ]);
  });

  it('keeps a conflict with who and when, and goes on to the next item', async () => {
    const { queue } = freshQueue();
    await queue.enqueue(input('t1'));
    await queue.enqueue(input('t2'));
    const send = vi.fn(async (item: QueuedCompletion) => {
      if (item.taskId === 't1') {
        throw httpError(409, {
          message: 'Sam already completed this task',
          details: {
            code: 'TASK_CONFLICT',
            currentNextDue: '2026-12-16T08:10:00.000Z',
            lastCompletion: {
              completedBy: 'u2',
              completedByName: 'Sam',
              completedAt: '2026-12-09T08:10:00.000Z',
            },
          },
        });
      }
      return taskFor(item);
    });

    const report = await queue.sync('u1', send);

    expect(report.applied.map(({ item }) => item.taskId)).toEqual(['t2']);
    expect(report.settled).toHaveLength(1);
    expect(queue.items()).toEqual([
      expect.objectContaining({
        taskId: 't1',
        state: 'conflict',
        outcome: {
          kind: 'conflict',
          completedBy: 'u2',
          completedByName: 'Sam',
          completedAt: '2026-12-09T08:10:00.000Z',
          currentNextDue: '2026-12-16T08:10:00.000Z',
          duplicateCare: false,
        },
      }),
    ]);
  });

  it('marks a deleted task gone, and keeps it until dismissed', async () => {
    const { queue } = freshQueue();
    const { item } = await queue.enqueue(input('t1'));
    await queue.sync('u1', async () => {
      throw httpError(404, { message: 'Task not found' });
    });
    expect(queue.items()).toEqual([
      expect.objectContaining({ state: 'gone', outcome: { kind: 'gone' } }),
    ]);
    await queue.remove(item.id);
    expect(queue.items()).toEqual([]);
  });

  it('holds an item older than a week for confirmation instead of sending it', async () => {
    const { queue } = freshQueue();
    const { item } = await queue.enqueue(input('t1'));
    const send = vi.fn(async (sent: QueuedCompletion) => taskFor(sent));
    const later = new Date(Date.parse(item.queuedAt) + STALE_AFTER_MS + 60_000);

    const report = await queue.sync('u1', send, later);

    expect(send).not.toHaveBeenCalled();
    expect(report.needsConfirmation.map((held) => held.id)).toEqual([item.id]);
    expect(queue.items()[0].state).toBe('needs-confirmation');

    // Once confirmed it is sent, even though it is still old.
    await queue.confirm(item.id);
    await queue.sync('u1', send, later);
    expect(send).toHaveBeenCalledTimes(1);
    expect(queue.items()).toEqual([]);
  });

  it('negative control: an item just under a week old is sent without asking', async () => {
    const { queue } = freshQueue();
    const { item } = await queue.enqueue(input('t1'));
    const send = vi.fn(async (sent: QueuedCompletion) => taskFor(sent));
    await queue.sync('u1', send, new Date(Date.parse(item.queuedAt) + STALE_AFTER_MS - 60_000));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("never sends another member's items", async () => {
    const { queue } = freshQueue();
    await queue.enqueue(input('t1', { userId: 'someone-else' }));
    const send = vi.fn(async (item: QueuedCompletion) => taskFor(item));
    await queue.sync('u1', send);
    expect(send).not.toHaveBeenCalled();
    expect(queue.items()).toHaveLength(1);
  });

  it('a double-care conflict can be logged anyway, as a new request with a new key', async () => {
    const { queue } = freshQueue();
    const { item } = await queue.enqueue(input('t1'));
    await queue.sync('u1', async () => {
      throw httpError(409, {
        details: {
          code: 'DUPLICATE_CARE',
          plantName: 'Fern',
          duplicate: {
            completionId: 'c1',
            completedBy: 'u2',
            completedByName: 'Sam',
            completedAt: '2026-12-09T08:10:00.000Z',
            taskType: 'water',
          },
        },
      });
    });
    expect(queue.items()[0].outcome).toMatchObject({ kind: 'conflict', duplicateCare: true });

    await queue.overrideDuplicate(item.id);
    const [again] = queue.items();
    expect(queue.items()).toHaveLength(1);
    expect(again.id).not.toBe(item.id);
    expect(again).toMatchObject({ state: 'queued', confirmDuplicate: true });
  });

  it('runs one sync at a time', async () => {
    const { queue } = freshQueue();
    await queue.enqueue(input('t1'));
    let release!: () => void;
    const send = vi.fn(
      (item: QueuedCompletion) =>
        new Promise<Task>((resolve) => {
          release = () => resolve(taskFor(item));
        })
    );
    const first = queue.sync('u1', send);
    const second = queue.sync('u1', send);
    expect(second).toBe(first);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    release();
    await first;
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('classifySendError', () => {
  it.each([
    ['no answer', noAnswer(), 'retry'],
    ['server error', httpError(500), 'retry'],
    ['throttled', httpError(429), 'retry'],
    ['signed out', httpError(401), 'retry'],
    [
      'still running elsewhere',
      httpError(409, { details: { code: 'IDEMPOTENCY_IN_PROGRESS' } }),
      'retry',
    ],
    ['deleted', httpError(404), 'settled'],
    ['refused', httpError(422, { message: 'nope' }), 'settled'],
  ])('%s → %s', (_name, error, kind) => {
    expect(classifySendError(error).kind).toBe(kind);
  });

  it('carries the server message on a refusal', () => {
    expect(classifySendError(httpError(402, { message: 'Plan lapsed' }))).toEqual({
      kind: 'settled',
      state: 'failed',
      outcome: { kind: 'failed', message: 'Plan lapsed' },
    });
  });
});

describe('readCompletionConflict', () => {
  it('reads nothing from a 409 that is not a completion conflict', () => {
    expect(readCompletionConflict(httpError(409, { message: 'Already claimed' }))).toBeNull();
    expect(
      readCompletionConflict(httpError(400, { details: { code: 'TASK_CONFLICT' } }))
    ).toBeNull();
    expect(readCompletionConflict(new Error('x'))).toBeNull();
  });

  it('reads a conflict with no completion to name (a snooze)', () => {
    expect(
      readCompletionConflict(
        httpError(409, {
          details: {
            code: 'TASK_CONFLICT',
            currentNextDue: '2026-12-20T00:00:00.000Z',
            lastCompletion: null,
          },
        })
      )
    ).toEqual({
      kind: 'conflict',
      completedBy: null,
      completedByName: null,
      completedAt: null,
      currentNextDue: '2026-12-20T00:00:00.000Z',
      duplicateCare: false,
    });
  });
});
