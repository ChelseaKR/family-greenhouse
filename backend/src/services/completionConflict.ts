/**
 * What to answer when a keyed completion (one sent with an idempotency key,
 * i.e. from the app's offline queue, #666) names an occurrence that is no
 * longer current.
 *
 * Unkeyed callers keep the historical answer: 200 with the task as it stands,
 * so an integration that resends after a timeout is not told off. A keyed
 * caller is told the truth instead, because the queue has to show the member
 * which of three things happened:
 *
 *   - its own earlier attempt was applied (the newest completion of the task
 *     carries the same key): a replay, answered 200;
 *   - somebody else completed it meanwhile: 409 with who and when;
 *   - the task was snoozed or rescheduled: 409 with the new due date and no
 *     completion to name.
 *
 * Pure, so the deployed handler and the local mock server share it.
 */
import type { Task, TaskCompletion } from '../models/types.js';

export const TASK_CONFLICT_CODE = 'TASK_CONFLICT';

export interface CompletionConflictDetails {
  code: typeof TASK_CONFLICT_CODE;
  taskId: string;
  /** The occurrence that is current now. */
  currentNextDue: string;
  lastCompleted: string | null;
  /** The task's newest completion, or null when it has none on record. */
  lastCompletion: {
    completedBy: string;
    completedByName: string;
    completedAt: string;
  } | null;
}

export type StaleCompletionAnswer =
  { kind: 'own' } | { kind: 'conflict'; details: CompletionConflictDetails };

/** The newest completion of `taskId` in a plant's completion list. */
export function latestCompletionOfTask(
  completions: readonly TaskCompletion[],
  taskId: string
): TaskCompletion | null {
  let latest: TaskCompletion | null = null;
  for (const completion of completions) {
    if (completion.taskId !== taskId) continue;
    if (!latest || completion.completedAt > latest.completedAt) latest = completion;
  }
  return latest;
}

export function answerStaleCompletion(input: {
  task: Pick<Task, 'id' | 'nextDue' | 'lastCompleted'>;
  completions: readonly TaskCompletion[];
  idempotencyKey: string;
}): StaleCompletionAnswer {
  const latest = latestCompletionOfTask(input.completions, input.task.id);
  if (latest?.clientRequestId && latest.clientRequestId === input.idempotencyKey) {
    return { kind: 'own' };
  }
  return {
    kind: 'conflict',
    details: {
      code: TASK_CONFLICT_CODE,
      taskId: input.task.id,
      currentNextDue: input.task.nextDue,
      lastCompleted: input.task.lastCompleted ?? null,
      lastCompletion: latest
        ? {
            completedBy: latest.completedBy,
            completedByName: latest.completedByName,
            completedAt: latest.completedAt,
          }
        : null,
    },
  };
}

/** The 409 message for a conflict, in plain words for API callers. */
export function conflictMessage(details: CompletionConflictDetails): string {
  return details.lastCompletion
    ? `${details.lastCompletion.completedByName} already completed this task at ${details.lastCompletion.completedAt}. This completion was not applied.`
    : `This task changed (it is now due ${details.currentNextDue}). This completion was not applied.`;
}
