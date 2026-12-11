/**
 * Words for the offline queue's states (#666). Pure, so every state's copy is
 * unit-tested without rendering. The member reads what happened, never a
 * queued completion worded as an applied one (ADR 0010).
 */
import { describeElapsed } from '@/features/tasks/doubleCare';
import { formatDate } from '@/i18n/format';
import type { QueuedCompletion, QueuedOutcome, SyncReport } from './queue';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** "2 hours ago", from the double-care notice's wording; '' when unknown. */
export function describeWhen(iso: string | null, t: Translate, now: Date = new Date()): string {
  const elapsed = iso ? describeElapsed(iso, now) : null;
  if (!elapsed) return '';
  return elapsed.unit === 'now'
    ? t('doubleCare.justNow', { ns: 'translation' })
    : t(`doubleCare.${elapsed.unit}Ago`, { ns: 'translation', count: elapsed.count });
}

/** Drop the gap a missing `{{when}}` leaves before punctuation. */
const tidy = (text: string) => text.replace(/\s+([.,])/g, '$1').replace(/\s{2,}/g, ' ');

/** "Water, Pothos". */
export function describeItem(item: QueuedCompletion, t: Translate): string {
  const task =
    item.customType ||
    (item.taskType
      ? t(`tasks.types.${item.taskType}`, { ns: 'translation', defaultValue: item.taskType })
      : t('offlineQueue.aTask'));
  return t('offlineQueue.itemLabel', {
    task,
    plant: item.plantName || t('offlineQueue.aPlant'),
  });
}

/**
 * The conflict, in words. "Someone else did it" only when the server named a
 * completion newer than the one the member saw when they tapped Done;
 * otherwise the task changed some other way (a snooze, a new schedule).
 */
export function describeConflict(
  outcome: Extract<QueuedOutcome, { kind: 'conflict' }>,
  observedLastCompleted: string | null,
  currentUserId: string | null,
  t: Translate,
  now: Date = new Date()
): string {
  const when = describeWhen(outcome.completedAt, t, now);
  if (outcome.duplicateCare && outcome.completedByName) {
    return tidy(t('offlineQueue.state.conflictDuplicate', { name: outcome.completedByName, when }));
  }
  const newer =
    outcome.completedAt !== null &&
    (observedLastCompleted === null || outcome.completedAt > observedLastCompleted);
  if (newer && outcome.completedBy && outcome.completedBy === currentUserId) {
    return tidy(t('offlineQueue.state.conflictSelf', { when }));
  }
  if (newer && outcome.completedByName) {
    return tidy(t('offlineQueue.state.conflictBy', { name: outcome.completedByName, when }));
  }
  const date = formatDate(outcome.currentNextDue);
  return date
    ? t('offlineQueue.state.conflictChanged', { date })
    : t('offlineQueue.state.conflictChangedNoDate');
}

/** What the list says under an item. */
export function describeState(
  item: QueuedCompletion,
  currentUserId: string | null,
  t: Translate,
  now: Date = new Date()
): string {
  switch (item.state) {
    case 'queued':
      return t('offlineQueue.state.queued');
    case 'syncing':
      return t('offlineQueue.state.syncing');
    case 'needs-confirmation':
      return t('offlineQueue.state.needsConfirmation', { date: formatDate(item.queuedAt) });
    case 'gone':
      return t('offlineQueue.state.gone');
    case 'failed':
      return t('offlineQueue.state.failed', {
        message: item.outcome?.kind === 'failed' ? item.outcome.message : '',
      });
    case 'conflict':
      return item.outcome?.kind === 'conflict'
        ? describeConflict(item.outcome, item.observedLastCompleted, currentUserId, t, now)
        : t('offlineQueue.state.conflictChangedNoDate');
  }
}

/** One sentence for the screen reader about what a sync run did. */
export function describeReport(report: SyncReport, t: Translate): string {
  const parts: string[] = [];
  if (report.applied.length > 0) {
    parts.push(t('offlineQueue.syncedAnnouncement', { count: report.applied.length }));
  }
  if (report.settled.length > 0) {
    parts.push(t('offlineQueue.notAppliedAnnouncement', { count: report.settled.length }));
  }
  if (report.needsConfirmation.length > 0) {
    parts.push(t('offlineQueue.confirmAnnouncement', { count: report.needsConfirmation.length }));
  }
  return parts.join(' ');
}
