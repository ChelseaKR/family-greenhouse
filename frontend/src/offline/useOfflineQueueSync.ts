import { useCallback, useEffect, useState } from 'react';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/store/authStore';
import { taskService } from '@/services/taskService';
import { applyCompletedTask } from '@/features/tasks/taskMutations';
import { offlineQueue, type QueuedCompletion, type SyncReport } from './queue';

/** While anything is queued, try again this often (a server that was down). */
export const SYNC_RETRY_MS = 30_000;

export function sendQueuedCompletion(item: QueuedCompletion) {
  return taskService.completeTask(
    item.taskId,
    {
      expectedNextDue: item.expectedNextDue,
      ...(item.confirmDuplicate ? { confirmDuplicate: true } : {}),
      idempotencyKey: item.id,
    },
    item.householdId
  );
}

/**
 * Replays the signed-in member's queued completions (#666), in order:
 *
 *   - when the app starts or a member signs in,
 *   - when the device comes back online (TanStack's onlineManager, which
 *     follows the browser's and the iOS/Android WebView's online events),
 *   - when the app or tab comes back to the foreground (a phone app is
 *     resumed far more often than it is launched; in the Capacitor shells
 *     this is the WebView's visibilitychange on resume),
 *   - every SYNC_RETRY_MS while something is still waiting,
 *   - and on demand (`syncNow`, the list's "Sync now").
 *
 * There is no Background Sync registration: the service worker has no
 * session to send with, and the iOS WebView has no service worker. A
 * completion therefore syncs the next time the app is open and online.
 *
 * Each applied completion's task replaces the optimistic one on screen; an
 * item that was not applied re-reads the lists, so the screen stops showing
 * a completion the household never received.
 */
export function useOfflineQueueSync(): { report: SyncReport | null; syncNow: () => void } {
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const [report, setReport] = useState<SyncReport | null>(null);

  const run = useCallback(async () => {
    if (!userId || !onlineManager.isOnline()) return;
    const queue = offlineQueue();
    await queue.ready;
    if (!queue.items().some((item) => item.userId === userId && item.state === 'queued')) return;
    const result = await queue.sync(userId, sendQueuedCompletion);
    for (const { item, task } of result.applied) {
      applyCompletedTask(queryClient, item.householdId, task);
    }
    if (result.settled.length > 0) {
      for (const householdId of new Set(result.settled.map((item) => item.householdId))) {
        void queryClient.invalidateQueries({ queryKey: ['tasks', householdId] });
        void queryClient.invalidateQueries({ queryKey: ['plants', householdId] });
      }
    }
    if (result.applied.length + result.settled.length + result.needsConfirmation.length > 0) {
      setReport(result);
    }
  }, [queryClient, userId]);

  useEffect(() => {
    if (!userId) return;
    void run();
    const offOnline = onlineManager.subscribe((online) => {
      if (online) void run();
    });
    const onVisible = () => {
      if (document.visibilityState === 'visible') void run();
    };
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => void run(), SYNC_RETRY_MS);
    return () => {
      offOnline();
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [run, userId]);

  return { report, syncNow: () => void run() };
}
