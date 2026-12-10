/**
 * Task completions saved on this device while offline, and sent later (#666).
 *
 * Before this, a completion made offline was a TanStack mutation paused in
 * memory: closing the app lost it, and nothing on screen said it had not
 * reached the household. Now it is written to IndexedDB with a
 * client-generated idempotency key and the occurrence it completes
 * (`expectedNextDue`), and replayed in order once the device is back online.
 *
 * The server makes the replay safe (backend/src/services/idempotency.ts): the
 * same key is applied at most once, so a completion whose first attempt
 * landed but lost its answer can be sent again without counting twice. When
 * the occurrence moved meanwhile the server says why, and the item keeps that
 * answer for the member to read instead of disappearing:
 *
 *   - applied      the item is removed and the task on screen is replaced
 *                  with the server's copy;
 *   - conflict     somebody else completed it (who and when), or it was
 *                  snoozed or rescheduled — nothing was applied;
 *   - gone         the task was deleted — nothing was applied;
 *   - failed       refused for another reason, with the server's message.
 *
 * ADR 0010's rule, applied to writes: a queued completion is never shown as
 * applied. Its state is one of the above, in words, until the member
 * dismisses it.
 *
 * An item older than STALE_AFTER_MS is not sent on its own: a week-old
 * "watered" is more likely wrong than right, so the member confirms it first.
 *
 * Only task completions are queued. Photos, billing, membership and every
 * other write still refuse offline (services/failFastSave.ts).
 */
import axios from 'axios';
import type { Task } from '@/services/plantService';
import { isNoAnswer } from '@/services/connectionStatus';

/** A queued completion older than this waits for the member to confirm it. */
export const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export type QueuedState =
  'queued' | 'syncing' | 'needs-confirmation' | 'conflict' | 'gone' | 'failed';

export type QueuedOutcome =
  | {
      kind: 'conflict';
      /** Who completed it first, when the server could name a completion. */
      completedBy: string | null;
      completedByName: string | null;
      completedAt: string | null;
      /** The occurrence that is current now. */
      currentNextDue: string | null;
      /** Double-care: another task of the same care was logged; may be overridden. */
      duplicateCare: boolean;
    }
  | { kind: 'gone' }
  | { kind: 'failed'; message: string };

export interface QueuedCompletion {
  /** The idempotency key, sent on every attempt. */
  id: string;
  /** The member who made it: another member signing in on this device never sends it. */
  userId: string;
  householdId: string;
  taskId: string;
  plantId: string | null;
  /** The occurrence this completes, as the member saw it. */
  expectedNextDue: string;
  confirmDuplicate?: boolean;
  /** For the list: which care, on which plant. */
  taskType: string | null;
  customType: string | null;
  plantName: string | null;
  /** The task's `lastCompleted` when queued. A newer completion is someone else's. */
  observedLastCompleted: string | null;
  queuedAt: string;
  /** Replay order. */
  seq: number;
  state: QueuedState;
  attempts: number;
  /** The member confirmed an item older than STALE_AFTER_MS. */
  confirmedStale?: boolean;
  outcome?: QueuedOutcome;
}

/** Where the queue is kept. IndexedDB in the app; memory in tests. */
export interface QueueStorage {
  getAll(): Promise<QueuedCompletion[]>;
  put(item: QueuedCompletion): Promise<void>;
  delete(id: string): Promise<void>;
}

export function createMemoryStorage(initial: QueuedCompletion[] = []): QueueStorage {
  const items = new Map(initial.map((item) => [item.id, { ...item }]));
  return {
    getAll: async () => [...items.values()].map((item) => ({ ...item })),
    put: async (item) => {
      items.set(item.id, { ...item });
    },
    delete: async (id) => {
      items.delete(id);
    },
  };
}

const DB_NAME = 'family-greenhouse-offline';
const STORE = 'task-completions';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * IndexedDB storage, available in browsers and in the iOS/Android WebViews
 * (where it persists with the app's data). Null where IndexedDB is missing
 * or refuses to open; the caller falls back to memory, which still survives
 * a dropped connection, just not a closed app.
 */
export async function openIndexedDbStorage(): Promise<QueueStorage | null> {
  if (typeof indexedDB === 'undefined') return null;
  let db: IDBDatabase;
  try {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(STORE)) {
        open.result.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    db = await request(open);
  } catch {
    return null;
  }
  const store = (mode: IDBTransactionMode) => db.transaction(STORE, mode).objectStore(STORE);
  return {
    getAll: () => request(store('readonly').getAll() as IDBRequest<QueuedCompletion[]>),
    put: async (item) => {
      await request(store('readwrite').put(item));
    },
    delete: async (id) => {
      await request(store('readwrite').delete(id));
    },
  };
}

/** A new idempotency key. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** What one attempt to send an item came to. */
export type SendResult =
  | { kind: 'applied'; task: Task }
  | { kind: 'settled'; state: 'conflict' | 'gone' | 'failed'; outcome: QueuedOutcome }
  /** Try again later: no answer, a server error, a rate limit, a sign-in to refresh. */
  | { kind: 'retry' };

function serverMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const message = (error.response?.data as { message?: unknown } | undefined)?.message;
    if (typeof message === 'string' && message) return message;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * The structured conflict in a 409 from POST /tasks/:id/complete, or null
 * for any other error. Covers TASK_CONFLICT (the occurrence moved) and
 * DUPLICATE_CARE (another member logged the same care first).
 */
export function readCompletionConflict(
  error: unknown
): Extract<QueuedOutcome, { kind: 'conflict' }> | null {
  if (!axios.isAxiosError(error) || error.response?.status !== 409) return null;
  const details = (error.response.data as { details?: Record<string, unknown> } | undefined)
    ?.details;
  if (!details || typeof details !== 'object') return null;
  const str = (value: unknown) => (typeof value === 'string' ? value : null);
  if (details.code === 'TASK_CONFLICT') {
    const last = (details.lastCompletion ?? null) as Record<string, unknown> | null;
    return {
      kind: 'conflict',
      completedBy: str(last?.completedBy),
      completedByName: str(last?.completedByName),
      completedAt: str(last?.completedAt),
      currentNextDue: str(details.currentNextDue),
      duplicateCare: false,
    };
  }
  if (details.code === 'DUPLICATE_CARE') {
    const dup = (details.duplicate ?? null) as Record<string, unknown> | null;
    return {
      kind: 'conflict',
      completedBy: str(dup?.completedBy),
      completedByName: str(dup?.completedByName),
      completedAt: str(dup?.completedAt),
      currentNextDue: null,
      duplicateCare: true,
    };
  }
  return null;
}

/** Sort one send's error into what the queue does next. */
export function classifySendError(error: unknown): SendResult {
  if (isNoAnswer(error) || !axios.isAxiosError(error)) return { kind: 'retry' };
  const status = error.response?.status ?? 0;
  const conflict = readCompletionConflict(error);
  if (conflict) return { kind: 'settled', state: 'conflict', outcome: conflict };
  if (status === 404) return { kind: 'settled', state: 'gone', outcome: { kind: 'gone' } };
  // Still running elsewhere (another tab), throttled, signed out, or the
  // server failed: nothing was decided, so the item stays queued.
  if (status === 409 || status === 408 || status === 429 || status === 401 || status >= 500) {
    return { kind: 'retry' };
  }
  return {
    kind: 'settled',
    state: 'failed',
    outcome: { kind: 'failed', message: serverMessage(error) },
  };
}

/** Announced after a sync run, for the live region. */
export interface SyncReport {
  /** Each applied item with the server's copy of its task. */
  applied: Array<{ item: QueuedCompletion; task: Task }>;
  settled: QueuedCompletion[];
  needsConfirmation: QueuedCompletion[];
}

export interface EnqueueInput {
  id?: string;
  userId: string;
  householdId: string;
  taskId: string;
  plantId?: string | null;
  expectedNextDue: string;
  confirmDuplicate?: boolean;
  taskType?: string | null;
  customType?: string | null;
  plantName?: string | null;
  observedLastCompleted?: string | null;
}

export interface OfflineQueue {
  /** Loaded from storage. Resolves once; every other call awaits it. */
  ready: Promise<void>;
  items: () => readonly QueuedCompletion[];
  subscribe: (listener: () => void) => () => void;
  /**
   * Save a completion. Returns the item, and whether it is new: a task that
   * already has a queued completion is not queued twice.
   */
  enqueue: (input: EnqueueInput) => Promise<{ item: QueuedCompletion; created: boolean }>;
  /** Forget an item (Discard / Dismiss). */
  remove: (id: string) => Promise<void>;
  /** The member confirmed an item older than STALE_AFTER_MS: send it. */
  confirm: (id: string) => Promise<void>;
  /** Double-care conflict: log it anyway, as a new request with a new key. */
  overrideDuplicate: (id: string) => Promise<void>;
  /**
   * Send every queued item for `userId`, in order. Stops at the first
   * "try later" (the rest would meet the same network). One run at a time.
   */
  sync: (
    userId: string,
    send: (item: QueuedCompletion) => Promise<Task>,
    now?: Date
  ) => Promise<SyncReport>;
}

export function createOfflineQueue(storagePromise: Promise<QueueStorage>): OfflineQueue {
  let storage: QueueStorage | null = null;
  let snapshot: readonly QueuedCompletion[] = [];
  let running: Promise<SyncReport> | null = null;
  const listeners = new Set<() => void>();

  const publish = (items: QueuedCompletion[]) => {
    snapshot = [...items].sort((a, b) => a.seq - b.seq);
    listeners.forEach((listener) => listener());
  };

  const ready = storagePromise
    .then(async (s) => {
      storage = s;
      const items = await s.getAll();
      // An app closed mid-send left items marked syncing; they were not
      // decided, so they are queued again.
      publish(
        items.map((item) => (item.state === 'syncing' ? { ...item, state: 'queued' } : item))
      );
    })
    .catch(() => {
      storage = createMemoryStorage();
      publish([]);
    });

  const save = async (item: QueuedCompletion) => {
    await ready;
    await storage!.put(item);
    publish([...snapshot.filter((other) => other.id !== item.id), item]);
  };

  const drop = async (id: string) => {
    await ready;
    await storage!.delete(id);
    publish(snapshot.filter((item) => item.id !== id));
  };

  const find = (id: string) => snapshot.find((item) => item.id === id);

  const nextSeq = () => snapshot.reduce((max, item) => Math.max(max, item.seq), 0) + 1;

  return {
    ready,
    items: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async enqueue(input) {
      await ready;
      const existing = snapshot.find(
        (item) =>
          item.taskId === input.taskId &&
          item.userId === input.userId &&
          (item.state === 'queued' ||
            item.state === 'syncing' ||
            item.state === 'needs-confirmation')
      );
      if (existing) return { item: existing, created: false };
      const item: QueuedCompletion = {
        id: input.id ?? newIdempotencyKey(),
        userId: input.userId,
        householdId: input.householdId,
        taskId: input.taskId,
        plantId: input.plantId ?? null,
        expectedNextDue: input.expectedNextDue,
        ...(input.confirmDuplicate ? { confirmDuplicate: true } : {}),
        taskType: input.taskType ?? null,
        customType: input.customType ?? null,
        plantName: input.plantName ?? null,
        observedLastCompleted: input.observedLastCompleted ?? null,
        queuedAt: new Date().toISOString(),
        seq: nextSeq(),
        state: 'queued',
        attempts: 0,
      };
      await save(item);
      return { item, created: true };
    },

    remove: drop,

    async confirm(id) {
      await ready;
      const item = find(id);
      if (!item) return;
      await save({ ...item, state: 'queued', confirmedStale: true, outcome: undefined });
    },

    async overrideDuplicate(id) {
      await ready;
      const item = find(id);
      if (!item) return;
      // A different request, so a different key: the first one's answer
      // (the conflict) must not be replayed for it.
      await storage!.delete(id);
      await save({
        ...item,
        id: newIdempotencyKey(),
        confirmDuplicate: true,
        state: 'queued',
        confirmedStale: true,
        outcome: undefined,
        attempts: 0,
      });
      publish(snapshot.filter((other) => other.id !== id));
    },

    sync(userId, send, now = new Date()) {
      if (running) return running;
      running = (async () => {
        await ready;
        const report: SyncReport = { applied: [], settled: [], needsConfirmation: [] };
        const due = snapshot.filter((item) => item.userId === userId && item.state === 'queued');
        for (const item of due) {
          if (!item.confirmedStale && now.getTime() - Date.parse(item.queuedAt) > STALE_AFTER_MS) {
            const held = { ...item, state: 'needs-confirmation' as const };
            await save(held);
            report.needsConfirmation.push(held);
            continue;
          }
          await save({ ...item, state: 'syncing', attempts: item.attempts + 1 });
          let result: SendResult;
          try {
            result = { kind: 'applied', task: await send(item) };
          } catch (error) {
            result = classifySendError(error);
          }
          if (result.kind === 'applied') {
            await drop(item.id);
            report.applied.push({ item, task: result.task });
            continue;
          }
          if (result.kind === 'retry') {
            await save({ ...item, state: 'queued', attempts: item.attempts + 1 });
            break;
          }
          const settled = {
            ...item,
            state: result.state,
            outcome: result.outcome,
            attempts: item.attempts + 1,
          };
          await save(settled);
          report.settled.push(settled);
        }
        return report;
      })().finally(() => {
        running = null;
      });
      return running;
    },
  };
}

let shared: OfflineQueue | null = null;

/** The app's one queue, opened on first use. */
export function offlineQueue(): OfflineQueue {
  if (!shared) {
    shared = createOfflineQueue(
      openIndexedDbStorage().then((storage) => storage ?? createMemoryStorage())
    );
  }
  return shared;
}

/** Tests only: forget the shared queue. */
export function resetOfflineQueueForTests(queue: OfflineQueue | null = null): void {
  shared = queue;
}
