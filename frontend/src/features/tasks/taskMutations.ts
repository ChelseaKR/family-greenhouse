/**
 * Claim / unclaim / skip-cycle mutations shared by TasksPage and the
 * dashboard's upcoming-tasks card. (Hooks live here, presentational pieces
 * in taskRowExtras.tsx, so react-refresh stays happy.)
 *
 * Claim/unclaim optimistically patch every `['tasks', hh, …]` query (the
 * list and the dashboard's 'upcoming' variant share the prefix) and
 * invalidate the same prefix on settle, per the household-scoped query-key
 * convention.
 */
import {
  onlineManager,
  useMutation,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  taskService,
  type AskFamilyResult,
  type SnoozeReason,
  type TaskWithCoverage,
} from '@/services/taskService';
import { plantService, PlantWithTasks, Task, TaskCompletion } from '@/services/plantService';
import { useAuthStore } from '@/store/authStore';
import { getErrorMessage } from '@/services/api';
import { toast } from '@/store/toastStore';
import { useDoubleCareStore } from '@/store/doubleCareStore';
import { readDuplicateCare } from './doubleCare';
import { playHaptic } from '@/services/nativeHaptics';
import { noteCareDoneInBackground } from '@/services/nativeReview';
import { failFastSave, saveErrorMessage } from '@/services/failFastSave';
import { isNoAnswer } from '@/services/connectionStatus';
import { newIdempotencyKey, offlineQueue, readCompletionConflict } from '@/offline/queue';
import { describeWhen } from '@/offline/describe';
import { OFFLINE_NS } from '@/offline/i18n';

export interface CompleteTaskVariables {
  taskId: string;
  expectedNextDue: string;
  /** Double-care: the member saw the notice and chose to log it anyway. */
  confirmDuplicate?: boolean;
}

type TasksPatch = (tasks: TaskWithCoverage[]) => TaskWithCoverage[];

type CachedQuerySnapshot = Array<[readonly unknown[], unknown]>;

function replaceTask(tasks: TaskWithCoverage[], updatedTask: Task): TaskWithCoverage[] {
  return tasks.map((task) => (task.id === updatedTask.id ? { ...task, ...updatedTask } : task));
}

/**
 * Patch either task-list data or a plant-detail response with the authoritative
 * task returned by POST /tasks/:id/complete. Keeping this pure makes the
 * eventual-consistency regression independently testable.
 */
export function replaceCompletedTaskInCache(value: unknown, updatedTask: Task): unknown {
  if (Array.isArray(value)) {
    return replaceTask(value as TaskWithCoverage[], updatedTask);
  }
  if (value && typeof value === 'object') {
    const plant = value as PlantWithTasks;
    if (Array.isArray(plant.upcomingTasks)) {
      return { ...plant, upcomingTasks: replaceTask(plant.upcomingTasks, updatedTask) };
    }
  }
  return value;
}

/**
 * A completed row does NOT leave the dashboard's upcoming list — it moves to
 * its next due date, exactly as every other task list shows it.
 *
 * This used to filter the row out, on the reasoning that the upcoming list is
 * "the current care queue". The server disagrees: `getUpcomingTasks` returns
 * everything due within SEVEN DAYS (`services/taskService.ts`), and completing
 * a task advances `nextDue` by its frequency. So any task recurring every
 * seven days or fewer — which is most watering — lands straight back inside
 * the window and the refetch returns it.
 *
 * The row therefore vanished on tap and reappeared a moment later, which reads
 * as "it didn't save". Observed in production: a household tapped done seven
 * times in fifty seconds against a 3-day and a 7-day watering task. Every tap
 * had persisted — there were seven completion rows to prove it.
 *
 * Removing a row the server is about to send back is the optimistic-update
 * equivalent of rendering a guess as the answer. Showing the new due date is
 * both true and self-explanatory: the task moves rather than flickering.
 */
export function replaceCompletedTaskInTaskQuery(
  _queryKey: readonly unknown[],
  value: unknown,
  updatedTask: Task
): unknown {
  return replaceCompletedTaskInCache(value, updatedTask);
}

/**
 * Reproduce the server's next-due arithmetic EXACTLY.
 *
 * `backend/src/services/taskService.ts` (`completeTask`) computes
 * `nextDue.setDate(nextDue.getDate() + frequency)` in the process zone, and
 * the deployed Lambdas run in UTC (`infrastructure/modules/api/main.tf` sets
 * `TZ = "UTC"` on the Lambda environment — #590; `backend/vitest.config.ts`
 * pins the same zone for the suite). `setDate` /
 * `getDate` here run in the BROWSER's zone, so across a DST transition the
 * two disagree by an hour — enough to move the rendered calendar date a
 * whole day. The optimistic row then showed one date and visibly jumped to
 * another when `onSuccess` swapped in the authoritative value: a guess
 * rendered as the schedule.
 *
 * `setUTCDate` is identical to what the server computes under TZ=UTC, for
 * every browser zone. It does not fix the underlying "a due date is an
 * instant, not a calendar date in the household's zone" design problem
 * (#342) — it only stops the client from publishing a different answer than
 * the one the server is about to write.
 */
function optimisticCompletion(task: Task): Task {
  const completedAt = new Date();
  const nextDue = new Date(completedAt);
  nextDue.setUTCDate(nextDue.getUTCDate() + task.frequency);
  return {
    ...task,
    lastCompleted: completedAt.toISOString(),
    nextDue: nextDue.toISOString(),
  };
}

function findTaskInSnapshots(snapshots: CachedQuerySnapshot, taskId: string): Task | undefined {
  for (const [, value] of snapshots) {
    if (Array.isArray(value)) {
      const task = (value as Task[]).find((candidate) => candidate.id === taskId);
      if (task) return task;
    }
    if (value && typeof value === 'object') {
      const task = (value as Partial<PlantWithTasks>).upcomingTasks?.find(
        (candidate) => candidate.id === taskId
      );
      if (task) return task;
    }
  }
  return undefined;
}

/**
 * How long to wait before each read of the history after a completion: at
 * once, then twice more if the read has not caught up. The completion is
 * written before the server answers, so the first read almost always has it;
 * the later ones cover a read that briefly lags the write.
 */
export const CARE_HISTORY_WAITS_MS: readonly number[] = [0, 1_000, 3_000];

const wait = (ms: number) =>
  ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

const instant = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NaN);

/** The newest completion instant in a list, or -Infinity for an empty one. */
function newestCompletion(completions: TaskCompletion[] | undefined): number {
  return Math.max(
    Number.NEGATIVE_INFINITY,
    ...(completions ?? []).map((row) => instant(row.completedAt)).filter(Number.isFinite)
  );
}

/** Does this history hold the completion the task's `lastCompleted` names? */
function historyHasCompletion(completions: TaskCompletion[] | undefined, completed: Task) {
  const at = instant(completed.lastCompleted);
  return (completions ?? []).some(
    (row) => row.taskId === completed.id && instant(row.completedAt) >= at
  );
}

/** The same question of an activity feed. Anything that is not a feed passes. */
function feedHasCompletion(feed: unknown, completed: Task): boolean {
  if (!Array.isArray(feed)) return true;
  const at = instant(completed.lastCompleted);
  return feed.some((event: unknown) => {
    const row = event as { type?: unknown; occurredAt?: string; payload?: { taskId?: unknown } };
    return (
      row?.type === 'task.completed' &&
      row.payload?.taskId === completed.id &&
      instant(row.occurredAt) >= at
    );
  });
}

async function refreshPlantHistory(
  queryClient: QueryClient,
  householdId: string | null,
  completed: Task,
  waitsMs: readonly number[]
): Promise<void> {
  const queryKey = ['plants', householdId, completed.plantId];
  for (const ms of waitsMs) {
    await wait(ms);
    // Only a plant page that is open. One that is not is already marked
    // stale and reads fresh when it is next opened.
    if (!queryClient.getQueryCache().find({ queryKey, exact: true })?.isActive()) return;
    let fresh: PlantWithTasks;
    try {
      fresh = await plantService.getPlant(completed.plantId);
    } catch {
      continue;
    }
    if (!historyHasCompletion(fresh.recentCompletions, completed)) continue;
    queryClient.setQueryData<PlantWithTasks>(queryKey, (current) =>
      // Never backwards: a slower, older read must not replace a newer list.
      current &&
      Array.isArray(current.recentCompletions) &&
      newestCompletion(fresh.recentCompletions) >= newestCompletion(current.recentCompletions)
        ? { ...current, recentCompletions: fresh.recentCompletions }
        : current
    );
    // Writing to the cache clears the "stale for the next mount" mark that
    // `onSettled` set. Put it back, so the next mount still reads the plant.
    queryClient.invalidateQueries({ queryKey, exact: true, refetchType: 'none' });
    return;
  }
}

async function refreshActivityFeeds(
  queryClient: QueryClient,
  householdId: string | null,
  completed: Task,
  waitsMs: readonly number[]
): Promise<void> {
  const open = { queryKey: ['household', householdId, 'activity'], type: 'active' as const };
  for (const ms of waitsMs) {
    await wait(ms);
    if (queryClient.getQueryCache().findAll(open).length === 0) return;
    await queryClient.refetchQueries(open);
    // As above: a read clears the stale mark, and the next mount keeps its
    // fresh read.
    queryClient.invalidateQueries({ ...open, refetchType: 'none' });
    const caughtUp = queryClient
      .getQueryCache()
      .findAll(open)
      .every((query) => feedHasCompletion(query.state.data, completed));
    if (caughtUp) return;
  }
}

/**
 * After a completion, bring the care history that is ON SCREEN up to date:
 * the open plant page's `recentCompletions` (its "Last watered" line, Care
 * History and streaks) and any open activity feed (the dashboard's).
 *
 * The task itself is patched from the completion response, which is the
 * authority on the task. It is not the authority on the history: it does not
 * say who the completion was attributed to, and when someone else completed
 * the same occurrence first it is not this member's completion at all (the
 * server answers 200 with the task as it stands). A row built on the client
 * from that response would be a guess shown as a record. So the history is
 * read from the server again, and used only once it holds the completion the
 * response names.
 *
 * Only the history is taken from that read. The rest of the plant payload is
 * left alone, because the same read can still carry the task's OLD due date
 * for a moment (the reason `onSettled` marks these queries stale instead of
 * refetching them). Never rejects: a failed read leaves the screen as it was,
 * and the stale mark still brings the truth on the next mount.
 */
export async function refreshCareHistory(
  queryClient: QueryClient,
  householdId: string | null,
  completed: Task,
  waitsMs: readonly number[] = CARE_HISTORY_WAITS_MS
): Promise<void> {
  // No completion instant to look for (not a real completion response).
  if (!completed?.id || !Number.isFinite(instant(completed.lastCompleted))) return;
  await Promise.allSettled([
    refreshPlantHistory(queryClient, householdId, completed, waitsMs),
    refreshActivityFeeds(queryClient, householdId, completed, waitsMs),
  ]);
}

/**
 * Put the server's copy of a completed task into every cached list and plant
 * page, and bring the history on screen up to date. Used for an ordinary
 * completion and for one replayed from the offline queue.
 */
export function applyCompletedTask(
  queryClient: QueryClient,
  householdId: string | null,
  updatedTask: Task
): void {
  // The mutation response is strongly authoritative. Do not immediately
  // replace it with an eventually consistent list/GSI read, which can
  // briefly return the old nextDue and make the completion look inert.
  queryClient
    .getQueriesData({ queryKey: ['tasks', householdId] })
    .forEach(([key, value]) =>
      queryClient.setQueryData(key, replaceCompletedTaskInTaskQuery(key, value, updatedTask))
    );
  queryClient.setQueriesData({ queryKey: ['plants', householdId] }, (value: unknown) =>
    replaceCompletedTaskInCache(value, updatedTask)
  );
  // The history on screen ("Last watered", Care History, the activity
  // feed) comes from the server too, a moment later.
  void refreshCareHistory(queryClient, householdId, updatedTask);
}

/** What a completion came to: applied now, or saved on this device (#666). */
export type CompleteTaskResult =
  { kind: 'applied'; task: Task } | { kind: 'queued'; created: boolean };

/**
 * The task as it was BEFORE the optimistic patch, per mutation. `onMutate`
 * runs first and patches the caches, so `mutationFn` reads it from here: the
 * queue records its `lastCompleted`, which is how a later conflict tells
 * "someone else did it" from "it was rescheduled".
 */
const taskBeforeOptimism = new WeakMap<CompleteTaskVariables, Task | undefined>();

export function useCompleteTaskMutation(householdId: string | null) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  /** Save the completion on this device, keyed so its replay applies once. */
  const queue = async (
    variables: CompleteTaskVariables,
    key: string
  ): Promise<CompleteTaskResult | null> => {
    const userId = useAuthStore.getState().user?.id;
    if (!userId || !householdId) return null;
    const seen = taskBeforeOptimism.get(variables);
    const { created } = await offlineQueue().enqueue({
      id: key,
      userId,
      householdId,
      taskId: variables.taskId,
      plantId: seen?.plantId ?? null,
      expectedNextDue: variables.expectedNextDue,
      confirmDuplicate: variables.confirmDuplicate,
      taskType: seen?.type ?? null,
      customType: seen?.customType ?? null,
      plantName: seen?.plantName ?? null,
      observedLastCompleted: seen?.lastCompleted ?? null,
    });
    return { kind: 'queued', created };
  };

  return useMutation({
    // Offline, a completion is saved on this device instead of waiting
    // paused in memory (where closing the app lost it), so this mutation
    // never pauses.
    networkMode: 'always',
    mutationFn: async (variables: CompleteTaskVariables): Promise<CompleteTaskResult> => {
      const key = newIdempotencyKey();
      if (!onlineManager.isOnline()) {
        const queued = await queue(variables, key);
        if (queued) return queued;
      }
      try {
        const task = await taskService.completeTask(variables.taskId, {
          expectedNextDue: variables.expectedNextDue,
          ...(variables.confirmDuplicate ? { confirmDuplicate: true } : {}),
          idempotencyKey: key,
        });
        return { kind: 'applied', task };
      } catch (error) {
        // No answer: it may or may not have landed. Queue it under the SAME
        // key, so a replay of one that did land is answered, not repeated.
        if (isNoAnswer(error)) {
          const queued = await queue(variables, key);
          if (queued) return queued;
        }
        throw error;
      }
    },
    onMutate: async (variables: CompleteTaskVariables) => {
      const { taskId } = variables;
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ['tasks', householdId] }),
        queryClient.cancelQueries({ queryKey: ['plants', householdId] }),
      ]);

      const previousTasks = queryClient.getQueriesData({
        queryKey: ['tasks', householdId],
      }) as CachedQuerySnapshot;
      const previousPlants = queryClient.getQueriesData({
        queryKey: ['plants', householdId],
      }) as CachedQuerySnapshot;
      const cachedTask = findTaskInSnapshots([...previousTasks, ...previousPlants], taskId);
      taskBeforeOptimism.set(variables, cachedTask);

      if (cachedTask) {
        const optimisticTask = optimisticCompletion(cachedTask);
        previousTasks.forEach(([key, value]) =>
          queryClient.setQueryData(key, replaceCompletedTaskInTaskQuery(key, value, optimisticTask))
        );
        queryClient.setQueriesData({ queryKey: ['plants', householdId] }, (value: unknown) =>
          replaceCompletedTaskInCache(value, optimisticTask)
        );
      }

      return { previousTasks, previousPlants };
    },
    onSuccess: (result, variables) => {
      if (result.kind === 'queued') {
        // The optimistic row stays (the task moves to its next date, as it
        // will once synced); the toast and the "Saved on this device" list
        // say it has not reached the household yet.
        toast.info(
          result.created
            ? t('offlineQueue.savedToast', { ns: OFFLINE_NS })
            : t('offlineQueue.alreadySavedToast', { ns: OFFLINE_NS })
        );
        return;
      }
      applyCompletedTask(queryClient, householdId, result.task);
      playHaptic('completed');
      noteCareDoneInBackground();
      toast.success(
        variables.confirmDuplicate ? t('doubleCare.loggedAnyway') : t('tasks.completedToast')
      );
    },
    onError: (err, variables, context) => {
      context?.previousTasks.forEach(([key, value]) => queryClient.setQueryData(key, value));
      context?.previousPlants.forEach(([key, value]) => queryClient.setQueryData(key, value));
      // Double-care: the server held the completion back (nothing was logged)
      // and said who did it first. The rollback above already undid the
      // optimistic advance; hand the decision to the prompt instead of an
      // error toast. Confirming re-submits with `confirmDuplicate: true`.
      const duplicate = readDuplicateCare(err);
      if (duplicate && !variables.confirmDuplicate) {
        useDoubleCareStore.getState().prompt({
          taskId: variables.taskId,
          expectedNextDue: variables.expectedNextDue,
          details: duplicate,
        });
        return;
      }
      // The occurrence moved before this completion arrived (#666): say who
      // did it, rather than thanking the member for a completion not logged.
      const conflict = readCompletionConflict(err);
      if (conflict && !conflict.duplicateCare) {
        queryClient.invalidateQueries({ queryKey: ['tasks', householdId] });
        toast.info(
          conflict.completedByName
            ? t('offlineQueue.conflictToastBy', {
                ns: OFFLINE_NS,
                name: conflict.completedByName,
                when: describeWhen(conflict.completedAt, t),
              }).replace(/\s+([.,])/g, '$1')
            : t('offlineQueue.conflictToastChanged', { ns: OFFLINE_NS })
        );
        return;
      }
      toast.error(getErrorMessage(err));
    },
    onSettled: () => {
      // Mark related views stale for the next mount/focus without triggering
      // the immediate eventually-consistent refetch that caused this bug.
      queryClient.invalidateQueries({
        queryKey: ['tasks', householdId],
        refetchType: 'none',
      });
      queryClient.invalidateQueries({
        queryKey: ['plants', householdId],
        refetchType: 'none',
      });
      queryClient.invalidateQueries({
        queryKey: ['household', householdId, 'activity'],
        refetchType: 'none',
      });
    },
  });
}

/**
 * After a claim, release, ask or skip: refetch the task lists, and mark the
 * plant pages and the activity feed stale so the next one opened reads fresh.
 * A plant page kept its cached task for up to five minutes, and still offered
 * a claim the member had already made, which the server then refused.
 */
function refreshAfterTaskChange(queryClient: QueryClient, householdId: string | null): void {
  void queryClient.invalidateQueries({ queryKey: ['tasks', householdId] });
  void queryClient.invalidateQueries({ queryKey: ['plants', householdId], refetchType: 'none' });
  void queryClient.invalidateQueries({
    queryKey: ['household', householdId, 'activity'],
    refetchType: 'none',
  });
}

function useOptimisticTasksMutation(
  householdId: string | null,
  mutationFn: (taskId: string) => Promise<Task>,
  patchFor: (taskId: string) => TasksPatch,
  successMessage: string
) {
  const queryClient = useQueryClient();
  return useMutation({
    // Offline this waited in memory with the row already changed and nothing
    // said. Now it refuses at once and the row goes back.
    ...failFastSave(mutationFn),
    onMutate: async (taskId: string) => {
      await queryClient.cancelQueries({ queryKey: ['tasks', householdId] });
      const previous = queryClient.getQueriesData<TaskWithCoverage[]>({
        queryKey: ['tasks', householdId],
      });
      const patch = patchFor(taskId);
      queryClient.setQueriesData<TaskWithCoverage[]>({ queryKey: ['tasks', householdId] }, (old) =>
        old ? patch(old) : old
      );
      return { previous };
    },
    onError: (err, _taskId, context) => {
      // Roll the optimistic patch back before surfacing the error (e.g. the
      // 409 "Already claimed" race loss).
      context?.previous.forEach(([key, data]) => queryClient.setQueryData(key, data));
      toast.error(saveErrorMessage(err));
    },
    onSuccess: () => toast.success(successMessage),
    onSettled: () => refreshAfterTaskChange(queryClient, householdId),
  });
}

export function useClaimTaskMutation(householdId: string | null) {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  return useOptimisticTasksMutation(
    householdId,
    (taskId) => taskService.claimTask(taskId),
    (taskId) => (tasks) =>
      tasks.map((task) =>
        task.id === taskId
          ? {
              ...task,
              assignedTo: user?.id ?? null,
              assignedToName: user?.name ?? null,
              assignmentSource: null,
            }
          : task
      ),
    t('tasks.claimedToast')
  );
}

export function useUnclaimTaskMutation(householdId: string | null) {
  const { t } = useTranslation();
  return useOptimisticTasksMutation(
    householdId,
    (taskId) => taskService.unclaimTask(taskId),
    (taskId) => (tasks) =>
      tasks.map((task) =>
        task.id === taskId
          ? { ...task, assignedTo: null, assignedToName: null, assignmentSource: null }
          : task
      ),
    t('tasks.unclaimedToast')
  );
}

export interface AskFamilyVariables {
  task: Task;
  /** The asker's optional short note; blank is sent as no note at all. */
  note?: string;
}

/**
 * "Ask family to do it" (ADR 0024).
 *
 * Deliberately NOT optimistic: the point of the feature is who got told, and
 * that answer only exists once the server has run the away/Do-Not-Disturb
 * guardrails. The toast reports it honestly — reaching nobody (a one-person
 * household, or everyone away or asleep) is a real outcome and says so
 * instead of showing a success the household never received.
 */
export function useAskFamilyMutation(householdId: string | null) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    ...failFastSave(({ task, note }: AskFamilyVariables) =>
      taskService.askFamily(task.id, note?.trim() || undefined, task.nextDue)
    ),
    onSuccess: (result: AskFamilyResult) => {
      if (result.recipients.length === 0) {
        toast.info(t('tasks.askNobodyReachable'));
      } else if (result.delivered === 0) {
        toast.info(t('tasks.askNotDelivered', { count: result.recipients.length }));
      } else {
        toast.success(t('tasks.askedToast', { count: result.delivered }));
      }
    },
    onError: (err) => toast.error(saveErrorMessage(err)),
    onSettled: () => refreshAfterTaskChange(queryClient, householdId),
  });
}

/** Skip-cycle snooze (one full frequency) tagged with a climate reason. */
export function useSkipCycleMutation(householdId: string | null) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    ...failFastSave(({ task, reason }: { task: Task; reason: SnoozeReason }) =>
      taskService.snoozeTask(task.id, task.frequency, {
        reason,
        expectedNextDue: task.nextDue,
      })
    ),
    onSuccess: () => {
      refreshAfterTaskChange(queryClient, householdId);
      playHaptic('snoozed');
      toast.success(t('tasks.skippedToast'));
    },
    onError: (err) => toast.error(saveErrorMessage(err)),
  });
}
