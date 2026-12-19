import { useEffect, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CloudArrowUpIcon } from '@heroicons/react/24/outline';
import { Button } from '@/components/Button';
import { useAuthStore } from '@/store/authStore';
import { OFFLINE_NS } from './i18n';
import { describeItem, describeReport, describeState } from './describe';
import { offlineQueue, type QueuedCompletion } from './queue';
import { useOfflineQueueSync } from './useOfflineQueueSync';

/**
 * "Saved on this device": every completion made offline that has not reached
 * the household yet, or that came back not applied (#666). Mounted once in
 * the Layout, under the connection notice, so it is on every screen and a
 * queued completion is never presented as applied (ADR 0010).
 *
 * The list itself is not a live region (it holds buttons, and re-reading it
 * on every state change would be noise). A separate, always-mounted status
 * line announces what each sync run did: how many were synced, how many were
 * not applied, how many need an OK. It is mounted before anything is queued,
 * because a live region that appears together with its text is not read.
 *
 * `showList={false}` (the full-height chat screen) keeps the syncing and the
 * announcements running without drawing the list.
 */
export function OfflineQueuePanel({ showList = true }: { showList?: boolean }) {
  const { t } = useTranslation(OFFLINE_NS);
  const queryClient = useQueryClient();
  const queue = offlineQueue();
  const allItems = useSyncExternalStore(queue.subscribe, queue.items, queue.items);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const { report, syncNow } = useOfflineQueueSync();
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    if (report) setAnnouncement(describeReport(report, t));
  }, [report, t]);

  const items = userId ? allItems.filter((item) => item.userId === userId) : [];

  const refreshScreen = (item: QueuedCompletion) => {
    void queryClient.invalidateQueries({ queryKey: ['tasks', item.householdId] });
    void queryClient.invalidateQueries({ queryKey: ['plants', item.householdId] });
  };

  const discard = (item: QueuedCompletion) => {
    void queue.remove(item.id).then(() => {
      // A discarded completion was shown optimistically; read the truth back.
      if (item.state === 'queued' || item.state === 'needs-confirmation') refreshScreen(item);
    });
  };

  const actionLabel = (action: string, item: QueuedCompletion) =>
    t('offlineQueue.itemActions', { action, item: describeItem(item, t) });

  return (
    <>
      <p role="status" className="sr-only" data-testid="offline-queue-announcement">
        {announcement}
      </p>
      {showList && items.length > 0 && (
        <section
          aria-labelledby="offline-queue-title"
          className="mb-6 rounded-md border border-amber-200 bg-amber-50 p-4 text-amber-900"
          data-testid="offline-queue"
        >
          <div className="flex items-start gap-3">
            <CloudArrowUpIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <h2 id="offline-queue-title" className="text-sm font-medium">
                {t('offlineQueue.title')}
              </h2>
              <p className="mt-1 text-sm">{t('offlineQueue.intro')}</p>
              <ul className="mt-3 space-y-3">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="text-sm"
                    data-testid="offline-queue-item"
                    data-state={item.state}
                  >
                    <p className="font-medium">{describeItem(item, t)}</p>
                    <p>{describeState(item, userId, t)}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {item.state === 'needs-confirmation' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={actionLabel(t('offlineQueue.apply'), item)}
                          onClick={() => void queue.confirm(item.id).then(syncNow)}
                        >
                          {t('offlineQueue.apply')}
                        </Button>
                      )}
                      {item.state === 'conflict' &&
                        item.outcome?.kind === 'conflict' &&
                        item.outcome.duplicateCare && (
                          <Button
                            size="sm"
                            variant="secondary"
                            aria-label={actionLabel(t('offlineQueue.logAnyway'), item)}
                            onClick={() => void queue.overrideDuplicate(item.id).then(syncNow)}
                          >
                            {t('offlineQueue.logAnyway')}
                          </Button>
                        )}
                      {item.state !== 'syncing' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={actionLabel(
                            item.state === 'queued' || item.state === 'needs-confirmation'
                              ? t('offlineQueue.discard')
                              : t('offlineQueue.dismiss'),
                            item
                          )}
                          onClick={() => discard(item)}
                        >
                          {item.state === 'queued' || item.state === 'needs-confirmation'
                            ? t('offlineQueue.discard')
                            : t('offlineQueue.dismiss')}
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {items.some((item) => item.state === 'queued') && (
                <Button size="sm" className="mt-3" onClick={syncNow}>
                  {t('offlineQueue.syncNow')}
                </Button>
              )}
            </div>
          </div>
        </section>
      )}
    </>
  );
}
