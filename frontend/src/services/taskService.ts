import { api } from './api';
import { Task } from './plantService';
import type { SeasonalCadence } from '@/features/tasks/seasonalCadence';
import { track } from './analytics';
import { firstDueIso } from '@/utils/date';

export interface CreateTaskData {
  plantId: string;
  type: 'water' | 'fertilize' | 'prune' | 'repot' | 'custom';
  customType?: string;
  frequency: number;
  seasonalCadences?: SeasonalCadence[];
  assignedTo?: string;
  notes?: string;
  nextDue?: string;
}

export interface UpdateTaskData {
  type?: 'water' | 'fertilize' | 'prune' | 'repot' | 'custom';
  /** `null` clears it; omitted leaves it as it is. */
  customType?: string | null;
  frequency?: number;
  /** `null` clears the seasonal profile; omitted leaves it as it is. */
  seasonalCadences?: SeasonalCadence[] | null;
  assignedTo?: string | null;
  /** `null` clears them; omitted leaves them as they are. */
  notes?: string | null;
  nextDue?: string;
}

export interface CompleteTaskData {
  notes?: string;
  /** Echo the occurrence's nextDue to make transport retries idempotent. */
  expectedNextDue?: string;
  /** Double-care: log even though another member completed it inside the window. */
  confirmDuplicate?: boolean;
  /**
   * One key per completion, resent on every attempt (#666): the server applies
   * it at most once, and answers a moved occurrence with 409 TASK_CONFLICT
   * instead of a silent no-op. Requires `expectedNextDue`.
   */
  idempotencyKey?: string;
}

/** Mirrored from backend `doubleCareRules.ScheduleDrift`. */
export interface ScheduleDriftReading {
  medianIntervalDays: number;
  /** Signed fraction: +0.57 = done 57% less often than scheduled. */
  driftPct: number;
  suggestedFrequency: number;
  exceedsThreshold: boolean;
}

export interface ScheduleDrift {
  taskId: string;
  scheduledIntervalDays: number;
  completionsConsidered: number;
  requiredCompletions: number;
  /** null below `requiredCompletions` or when the history read failed — see `reason`. */
  drift: ScheduleDriftReading | null;
  /** `schedule_unavailable`: the history read, but the interval to measure it
   *  against did not (a seasonally-scheduled task whose household row could not
   *  be read). Mirrors backend `doubleCareRules.ScheduleDriftReason`. */
  reason: 'insufficient_completions' | 'history_unavailable' | 'schedule_unavailable' | null;
}

export interface ScheduleDriftResponse {
  available: boolean;
  reason: 'not_in_plan' | 'plan_unavailable' | null;
  tasks: ScheduleDrift[];
}

export interface TaskFilters {
  plantId?: string;
  assignedTo?: string;
  dueWithin?: number; // days
  overdue?: boolean;
}

/**
 * Pick the most specific curated task bundle for a species name. Unknown
 * species deliberately return undefined so the UI never invents a schedule.
 */
export function suggestTaskTemplate(
  templates: TaskTemplate[],
  species: string | null | undefined
): TaskTemplate | undefined {
  const normalized = species?.trim().toLowerCase();
  if (!normalized) return undefined;

  let bestMatch: { template: TaskTemplate; score: number } | undefined;
  for (const template of templates) {
    const score = template.suitsKeywords.reduce(
      (total, keyword) => total + (normalized.includes(keyword.toLowerCase()) ? 1 : 0),
      0
    );
    if (score > 0 && (!bestMatch || score > bestMatch.score)) {
      bestMatch = { template, score };
    }
  }
  return bestMatch?.template;
}

/** Why a snooze happened — mirrored from backend snoozeReasonEnum. */
export type SnoozeReason = 'rain' | 'frost' | 'heat' | 'other';

/**
 * Task plus the read-time vacation annotation the backend adds when the
 * assignee has an active vacation window. `assignedTo` is never rewritten;
 * these fields simply disappear when the window expires.
 */
export interface TaskWithCoverage extends Task {
  effectiveAssignee?: string;
  effectiveAssigneeName?: string | null;
  /** Name of the away assignee — drives the "Covering for X" badge. */
  coveringFor?: string | null;
}

/** Vacation window (care handoff), one per member. */
export interface VacationWindow {
  householdId: string;
  userId: string;
  coveredBy: string;
  coveredByName: string | null;
  startDate: string;
  endDate: string;
  createdBy: string;
  createdAt: string;
}

/**
 * What `POST /tasks/{id}/ask` answers with. `recipients` is who the ask
 * actually went out to and `skipped` says who was left out and why, so an
 * empty list can be rendered as "nobody could be reached right now" instead
 * of being mistaken for success. `delivered` counts the recipients for whom
 * at least one channel really sent — 0 against a non-empty `recipients` means
 * we tried and nothing left the building.
 */
export interface AskFamilyMember {
  userId: string;
  name: string;
}

export interface AskFamilyResult {
  task: TaskWithCoverage;
  note: string | null;
  askedAt: string;
  nextAllowedAt: string;
  recipients: AskFamilyMember[];
  skipped: Array<AskFamilyMember & { reason: 'away' | 'dnd' }>;
  delivered: number;
}

export interface SetVacationData {
  /** Defaults to the caller; setting for someone else requires admin. */
  userId?: string;
  coveredBy: string;
  startDate: string;
  endDate: string;
}

export const taskService = {
  async getTasks(filters?: TaskFilters): Promise<TaskWithCoverage[]> {
    // axios serializes `params` (skipping undefined), so we don't hand-build
    // the query string.
    const params: Record<string, string | number | boolean> = {};
    if (filters?.plantId) params.plantId = filters.plantId;
    if (filters?.assignedTo) params.assignedTo = filters.assignedTo;
    if (filters?.dueWithin) params.dueWithin = filters.dueWithin;
    if (filters?.overdue !== undefined) params.overdue = filters.overdue;

    const response = await api.get<TaskWithCoverage[]>('/tasks', { params });
    return response.data;
  },

  async getUpcomingTasks(): Promise<TaskWithCoverage[]> {
    const response = await api.get<TaskWithCoverage[]>('/tasks/upcoming');
    return response.data;
  },

  async getTask(id: string): Promise<Task> {
    const response = await api.get<Task>(`/tasks/${id}`);
    return response.data;
  },

  /**
   * Create a task. When the caller names no due date — which is every creation
   * surface in the app; none of them offers a date field — the first
   * occurrence is due at the END of the creator's local day, not at the
   * creation instant.
   *
   * The default belongs here rather than at the four call sites (AddTaskModal,
   * AddPlantPage, FirstPlantStep, ProposalCard) because it must not be
   * possible to add a fifth and miss it, and because the server cannot supply
   * it: its own fallback is `now`, which is what made every new task overdue a
   * second after it was created (#346). See `firstDueIso`.
   */
  async createTask(data: CreateTaskData): Promise<Task> {
    const body: CreateTaskData = { ...data, nextDue: data.nextDue ?? firstDueIso() };
    const response = await api.post<Task>('/tasks', body);
    track('task_created', { taskType: data.type });
    return response.data;
  },

  async updateTask(id: string, data: UpdateTaskData): Promise<Task> {
    const response = await api.put<Task>(`/tasks/${id}`, data);
    return response.data;
  },

  async deleteTask(id: string): Promise<void> {
    await api.delete(`/tasks/${id}`);
  },

  async completeTask(
    id: string,
    data?: CompleteTaskData,
    /** Pin the request to this household (a completion queued in another home). */
    householdId?: string
  ): Promise<Task> {
    const response = await api.post<Task>(
      `/tasks/${id}/complete`,
      data || {},
      householdId ? { headers: { 'X-Household-Id': householdId } } : undefined
    );
    track('task_completed', {
      taskType: response.data.type as 'water' | 'fertilize' | 'prune' | 'repot' | 'custom',
    });
    return response.data;
  },

  async snoozeTask(
    id: string,
    days: number,
    opts?: { reason?: SnoozeReason; note?: string; expectedNextDue?: string }
  ): Promise<Task> {
    const body: Record<string, unknown> = { days };
    if (opts?.reason) body.reason = opts.reason;
    if (opts?.note) body.note = opts.note;
    if (opts?.expectedNextDue) body.expectedNextDue = opts.expectedNextDue;
    const response = await api.post<Task>(`/tasks/${id}/snooze`, body);
    track('task_snoozed');
    return response.data;
  },

  /** Schedule drift for every task of a plant (household toolkit). */
  async getScheduleDrift(plantId: string): Promise<ScheduleDriftResponse> {
    const response = await api.get<ScheduleDriftResponse>(`/plants/${plantId}/schedule-drift`);
    return response.data;
  },

  /** One tap: set the task's frequency to how often it actually gets done. */
  async matchSchedule(taskId: string): Promise<Task> {
    const response = await api.post<Task>(`/tasks/${taskId}/match-schedule`, {});
    return response.data;
  },

  /** Take an unassigned ("up for grabs") task. 409 = someone beat you to it. */
  async claimTask(id: string): Promise<Task> {
    const response = await api.post<Task>(`/tasks/${id}/claim`, {});
    return response.data;
  },

  /** Release a task you're assigned to. */
  async unclaimTask(id: string): Promise<Task> {
    const response = await api.post<Task>(`/tasks/${id}/unclaim`, {});
    return response.data;
  },

  /**
   * Ask the household to pick up this occurrence (ADR 0024). `expectedNextDue`
   * pins the occurrence so a retry after a lost response cannot ask about the
   * next one. 403 = somebody else holds it, 409 = already asked or the row
   * moved, 429 = already asked today (`details.nextAllowedAt`).
   */
  async askFamily(id: string, note?: string, expectedNextDue?: string): Promise<AskFamilyResult> {
    const response = await api.post<AskFamilyResult>(`/tasks/${id}/ask`, {
      ...(note ? { note } : {}),
      ...(expectedNextDue ? { expectedNextDue } : {}),
    });
    return response.data;
  },

  // --- Vacation windows (care handoff) ---

  async getVacationWindows(): Promise<VacationWindow[]> {
    const response = await api.get<VacationWindow[]>('/tasks/vacation');
    return response.data;
  },

  async setVacation(data: SetVacationData): Promise<VacationWindow> {
    const response = await api.put<VacationWindow>('/tasks/vacation', data);
    return response.data;
  },

  async cancelVacation(userId: string): Promise<void> {
    await api.delete(`/tasks/vacation/${userId}`);
  },

  async listTemplates(): Promise<TaskTemplate[]> {
    const response = await api.get<TaskTemplate[]>('/tasks/templates');
    return response.data;
  },

  async applyTemplate(plantId: string, templateId: string): Promise<{ created: Task[] }> {
    const response = await api.post<{ created: Task[] }>(`/plants/${plantId}/apply-template`, {
      templateId,
    });
    return response.data;
  },

  async applyTemplateBulk(
    plantIds: string[],
    templateId: string
  ): Promise<{
    applied: Array<{ plantId: string; taskIds: string[] }>;
    skipped: Array<{ plantId: string; reason: string }>;
  }> {
    const response = await api.post('/plants/apply-template-bulk', {
      plantIds,
      templateId,
    });
    return response.data;
  },
};

export interface TaskTemplate {
  id: string;
  name: string;
  description: string;
  suitsKeywords: string[];
  tasks: Array<{
    type: 'water' | 'fertilize' | 'prune' | 'repot' | 'custom';
    customType?: string;
    frequencyDays: number;
    notes?: string;
  }>;
}
