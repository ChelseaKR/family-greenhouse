import { z } from 'zod';
import { isValidTimeZone } from '../utils/timeZone.js';
import { MAX_SEASONAL_CADENCES, SEASONS, duplicateSeasons } from '../services/seasonalCadence.js';

// Auth schemas
export const cognitoPasswordSchema = z
  .string()
  .min(12)
  .regex(/[a-z]/)
  .regex(/[A-Z]/)
  .regex(/[0-9]/);

export const signupSchema = z.object({
  email: z.string().email(),
  password: cognitoPasswordSchema,
  name: z.string().trim().min(2).max(100),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const confirmEmailSchema = z.object({
  email: z.string().email(),
  code: z.string().regex(/^\d{6}$/),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export const resendCodeSchema = z.object({
  email: z.string().email(),
});

export const resetPasswordSchema = z.object({
  email: z.string().email(),
  code: z.string().regex(/^\d{6}$/),
  newPassword: cognitoPasswordSchema,
});

export const refreshTokenSchema = z.object({
  // Cognito refresh tokens are ~1–2 KB; 4096 caps abuse payloads without
  // ever rejecting a legitimate token.
  refreshToken: z.string().min(1).max(4096),
});

// Household schemas
export const createHouseholdSchema = z.object({
  name: z.string().min(1).max(100),
  // Refer-a-friend (ADR 0029). Optional, and only ever consulted for a
  // user's FIRST household (households/handler.ts's `isFirstHousehold`) — an
  // existing user adding a second home is not a referral. A bad, expired, or
  // self-referred code is never an error here: `services/referrals.ts`
  // resolves it to "no bonus" rather than refusing the household.
  referralCode: z.string().trim().min(1).max(32).optional(),
});

export const joinHouseholdSchema = z.object({
  // Invite codes are 32 hex chars today (see householdService.createInvite);
  // 64 leaves headroom while bounding hostile input.
  inviteCode: z.string().min(1).max(64),
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(['admin', 'member']),
});

/**
 * POST /households/{id}/leave (#686). The leaver's identity comes from the
 * JWT, never the body. The only field is the explicit acknowledgement an ADMIN
 * of a household with a renewing paid plan must give (see the handler); the
 * body may be absent altogether for everyone else.
 */
export const leaveHouseholdSchema = z
  .object({
    acknowledgeBilling: z.boolean().optional(),
  })
  .strict()
  .nullish();

// Household plant-space schemas
export const spaceEnvironmentEnum = z.enum(['inside', 'outside']);
export const rainExposureEnum = z.enum(['exposed', 'sheltered']);
export const lightLevelEnum = z.enum(['low', 'medium', 'bright']);

// Care rotation (ADR 0018). At least two members: a rotation of one is just
// `defaultCaregiverId` with extra steps, and allowing it would make "whose
// turn" a fixed answer the UI would still label a rotation.
export const spaceRotationSchema = z
  .object({
    memberIds: z.array(z.string().uuid()).min(2).max(20),
    cadence: z.enum(['weekly', 'monthly']),
    anchor: z.string().datetime().optional(),
  })
  .refine((input) => new Set(input.memberIds).size === input.memberIds.length, {
    message: 'Rotation members must be unique',
    path: ['memberIds'],
  });

export const createSpaceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  environment: spaceEnvironmentEnum,
  rainExposure: rainExposureEnum.optional(),
  lightLevel: lightLevelEnum.optional(),
  petAccess: z.boolean().optional(),
  defaultCaregiverId: z.string().uuid().optional(),
  rotation: spaceRotationSchema.optional(),
});

export const updateSpaceSchema = createSpaceSchema
  .partial()
  .extend({
    lightLevel: lightLevelEnum.nullable().optional(),
    petAccess: z.boolean().nullable().optional(),
    defaultCaregiverId: z.string().uuid().nullable().optional(),
    rotation: spaceRotationSchema.nullable().optional(),
  })
  .refine(
    (input) =>
      input.name !== undefined ||
      input.environment !== undefined ||
      input.rainExposure !== undefined ||
      input.lightLevel !== undefined ||
      input.petAccess !== undefined ||
      input.defaultCaregiverId !== undefined ||
      input.rotation !== undefined,
    {
      message: 'At least one space field is required',
    }
  );

// Plant schemas
/** House rule length cap — one line, not a paragraph (see Plant.careRule). */
export const CARE_RULE_MAX_LENGTH = 140;

const tagsSchema = z.array(z.string().min(1).max(40)).max(10).optional();

export const createPlantSchema = z.object({
  name: z.string().min(1).max(100),
  species: z.string().max(100).optional(),
  tags: tagsSchema,
  location: z.string().max(100).optional(),
  spaceId: z.string().uuid().optional(),
  placementNote: z.string().max(120).optional(),
  summerSpaceId: z.string().uuid().optional(),
  winterSpaceId: z.string().uuid().optional(),
  notes: z.string().max(1000).optional(),
  // House rule: trimmed here so the cap measures the real text; a
  // whitespace-only value becomes "no rule" (null) in the service.
  careRule: z.string().trim().max(CARE_RULE_MAX_LENGTH).optional(),
  perenualSpeciesId: z.number().int().positive().optional(),
  /**
   * Provenance CLAIM for `species`: the scientific name this write says came
   * from a photo identification the user accepted. It is not the stored
   * provenance — `speciesSource` is absent from this schema on purpose, so a
   * client can never write that enum directly (same rule as
   * `canonicalSpecies`). The server accepts the claim only when it names the
   * very species being written, and derives the enum itself.
   *
   * Limit of the guarantee, stated plainly: a client could send this for a
   * name it typed. That is a self-report about the sender's own plant with
   * nothing to gain from lying, and the field that leaves the app —
   * `canonicalSpecies` — stays server-resolved either way. Making it
   * unforgeable would need a signed identification receipt, which needs a
   * signing secret this service does not have yet (issue #344).
   */
  identifiedSpecies: z.string().max(100).optional(),
  // Propagation: the same-household plant this cutting was taken from.
  // Existence (same household, not self) is validated in the handler.
  parentPlantId: z.string().uuid().optional(),
});

export const plantStatusEnum = z.enum(['active', 'died', 'gave_away', 'archived']);

export const updatePlantSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  species: z.string().max(100).optional().nullable(),
  location: z.string().max(100).optional().nullable(),
  spaceId: z.string().uuid().optional().nullable(),
  placementNote: z.string().max(120).optional().nullable(),
  summerSpaceId: z.string().uuid().optional().nullable(),
  winterSpaceId: z.string().uuid().optional().nullable(),
  notes: z.string().max(1000).optional().nullable(),
  careRule: z.string().trim().max(CARE_RULE_MAX_LENGTH).optional().nullable(),
  tags: tagsSchema,
  perenualSpeciesId: z.number().int().positive().nullable().optional(),
  /** Same provenance claim as on create; see createPlantSchema. */
  identifiedSpecies: z.string().max(100).optional(),
  // Lifecycle transition. Setting 'died'/'gave_away' records an outcome;
  // 'archived' neutrally removes a plant from active care without data loss
  // (drops the plant out of active views/cap/reminders, keeps history);
  // 'active' restores it.
  status: plantStatusEnum.optional(),
  // Propagation lineage: set/replace the parent link, or null to detach.
  // Same handler validation as create (same household, not self).
  parentPlantId: z.string().uuid().nullable().optional(),
});

export const movePlantsSchema = z
  .object({
    plantIds: z.array(z.string().uuid()).min(1).max(50),
    spaceId: z.string().uuid().nullable(),
    placementNote: z.string().trim().max(120).nullable().optional(),
  })
  .refine((input) => new Set(input.plantIds).size === input.plantIds.length, {
    message: 'Plant IDs must be unique',
    path: ['plantIds'],
  });

// Task schemas
export const taskTypeEnum = z.enum(['water', 'fertilize', 'prune', 'repot', 'custom']);

export const seasonEnum = z.enum(SEASONS);

/**
 * A seasonal profile: at most one cadence per season, each a whole number of
 * days in the same 1–365 range as the task's base `frequency` — a seasonal
 * interval is the same kind of thing as the base one, so it gets the same
 * bounds rather than a second, quietly different set.
 *
 * Uniqueness is enforced here rather than left to the resolver: `resolveCadence`
 * takes the FIRST entry for a season, so two winter entries would silently make
 * one of them dead, and the household would see a number it did not set.
 */
export const seasonalCadenceSchema = z.object({
  season: seasonEnum,
  frequency: z.number().int().min(1).max(365),
});

export const seasonalCadencesSchema = z
  .array(seasonalCadenceSchema)
  .max(MAX_SEASONAL_CADENCES)
  .refine((cadences) => duplicateSeasons(cadences).length === 0, {
    message: 'Each season may appear at most once',
  });

export const createTaskSchema = z.object({
  plantId: z.string().uuid(),
  type: taskTypeEnum,
  customType: z.string().max(50).optional(),
  frequency: z.number().int().min(1).max(365),
  seasonalCadences: seasonalCadencesSchema.optional(),
  assignedTo: z.string().uuid().optional(),
  notes: z.string().max(500).optional(),
  nextDue: z.string().datetime().optional(),
});

export const updateTaskSchema = z.object({
  type: taskTypeEnum.optional(),
  customType: z.string().max(50).optional().nullable(),
  frequency: z.number().int().min(1).max(365).optional(),
  /** `null` clears the profile; omitted leaves it as it is. */
  seasonalCadences: seasonalCadencesSchema.optional().nullable(),
  assignedTo: z.string().uuid().optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
  nextDue: z.string().datetime().optional(),
});

// Bulk import (POST /plants/import). Composed from the single-create shapes
// so the import contract can never drift from createPlant/createTask.
// `plantId` is omitted from the task shape — the server assigns it after the
// plant row is created. `acquiredAt` is accepted for round-trip compatibility
// with exports (CSV `createdAt` column / JSON export) but is not persisted —
// createdAt is always the import time.
export const importTaskSchema = createTaskSchema.omit({ plantId: true });

export const importPlantSchema = createPlantSchema.extend({
  acquiredAt: z.string().max(40).optional(),
  tasks: z.array(importTaskSchema).max(10).optional(),
});

export const importPlantsSchema = z.object({
  plants: z.array(importPlantSchema).min(1).max(100),
});

export const completeTaskSchema = z
  .object({
    notes: z.string().max(500).optional(),
    // Occurrence token used by the app and integrations to make a retry after
    // a lost response a no-op instead of completing the next recurrence too.
    expectedNextDue: z.string().datetime().optional(),
    // Double-care: when another member completed the same care inside the
    // detection window the endpoint answers 409 DUPLICATE_CARE and logs
    // nothing; the client re-submits with this flag to log it anyway.
    confirmDuplicate: z.boolean().optional(),
    // Offline queue (#666): one key per completion, resent on every attempt.
    // A repeat with the same key and request returns the first answer and
    // writes nothing; a stale occurrence is answered 409 TASK_CONFLICT rather
    // than the unkeyed 200 no-op. Carried in the body, not a header, so the
    // browser needs no new CORS preflight allowance.
    idempotencyKey: z
      .string()
      .regex(/^[A-Za-z0-9_-]{16,64}$/)
      .optional(),
  })
  // Conflict detection needs the occurrence the client saw.
  .refine((body) => body.idempotencyKey === undefined || body.expectedNextDue !== undefined, {
    message: 'expectedNextDue is required with idempotencyKey',
    path: ['expectedNextDue'],
  });

// Why the task was snoozed — feeds the activity feed ("snoozed (rain
// expected)") and lets climate-aware skip suggestions tag their snoozes.
export const snoozeReasonEnum = z.enum(['rain', 'frost', 'heat', 'other']);

export const snoozeTaskSchema = z.object({
  days: z.number().int().min(1).max(365),
  reason: snoozeReasonEnum.optional(),
  note: z.string().max(200).optional(),
  // Echo the occurrence's due date so a retry after a lost response cannot
  // snooze the newly scheduled occurrence a second time.
  expectedNextDue: z.string().datetime().optional(),
});

// "Ask family to do it" (ADR 0024). A member asks the household to pick up
// this occurrence, optionally with a short note. The note is the only field:
// who is asking comes from the token, and which occurrence comes from the
// row (echoed back via expectedNextDue, exactly as snoozeTaskSchema does, so
// a retry after a lost response cannot ask about the next occurrence).
export const ASK_HELP_NOTE_MAX_LENGTH = 200;
export const askForHelpSchema = z.object({
  note: z.string().trim().max(ASK_HELP_NOTE_MAX_LENGTH).optional(),
  expectedNextDue: z.string().datetime().optional(),
});

// Vacation window (care handoff). userId defaults to the caller; setting it
// for someone else requires the admin role (enforced in the handler, which
// knows the caller). coveredBy membership + coveredBy !== userId are also
// handler checks because userId may be defaulted. Date sanity lives here.
const MAX_VACATION_DAYS = 90;
export const setVacationSchema = z
  .object({
    userId: z.string().uuid().optional(),
    coveredBy: z.string().uuid(),
    startDate: z.string().datetime(),
    endDate: z.string().datetime(),
  })
  .superRefine((val, ctx) => {
    const start = Date.parse(val.startDate);
    const end = Date.parse(val.endDate);
    if (end <= start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: 'endDate must be after startDate',
      });
    } else if (end - start > MAX_VACATION_DAYS * 24 * 60 * 60 * 1000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: `Vacation window cannot exceed ${MAX_VACATION_DAYS} days`,
      });
    }
  });

// Sitter link (no-account, time-boxed plant-sitting access). The creator sets
// an explicit [startsAt, expiresAt] coverage window; the link is rejected
// outside it on every public call. The window is capped here at the ABSOLUTE
// ceiling (the longest any plan allows — see models/plans.ts `limits`) so a
// stray click can't mint a year-long public link; the per-plan cap is
// enforced in the handler, where the household's plan is known. `label` is an
// optional, non-PII friendly name shown to the sitter (e.g. "The Smiths'
// plants") — never a member name/email.
const MAX_SITTER_DAYS = 90;
export const createSitterLinkSchema = z
  .object({
    startsAt: z.string().datetime().optional(),
    expiresAt: z.string().datetime(),
    label: z.string().trim().max(60).optional(),
  })
  .superRefine((val, ctx) => {
    const start = val.startsAt ? Date.parse(val.startsAt) : Date.now();
    const end = Date.parse(val.expiresAt);
    if (end <= start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expiresAt'],
        message: 'expiresAt must be in the future (after startsAt)',
      });
    } else if (end - start > MAX_SITTER_DAYS * 24 * 60 * 60 * 1000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expiresAt'],
        message: `Sitter link cannot last longer than ${MAX_SITTER_DAYS} days`,
      });
    }
  });

// Auto-handoff rule (ADR 0018). The 5-day floor is the brief's own guardrail
// against notification volume; it is enforced HERE (server-side) and again in
// escalation.setEscalationRule so no client path can lower it. null = off.
export const MIN_ESCALATE_AFTER_DAYS = 5;
export const MAX_ESCALATE_AFTER_DAYS = 60;
export const setEscalationRuleSchema = z.object({
  escalateAfterDays: z
    .number()
    .int()
    .min(MIN_ESCALATE_AFTER_DAYS)
    .max(MAX_ESCALATE_AFTER_DAYS)
    .nullable(),
});

/**
 * Household IANA timezone (#342, ADR 0025). `''` clears it back to "never
 * set", which is a distinct state from choosing `'UTC'`.
 *
 * The name is checked against the runtime's tz database rather than a regex:
 * `Area/Location` matches plenty of strings Intl will not resolve, and a
 * stored name Intl rejects is what made a bad prefs row abort a whole
 * household's reminder run before `notificationPrefs.setPreferences` started
 * validating. The length cap is a bound on the input, not the rule —
 * `isValidTimeZone` is.
 */
export const setHouseholdTimeZoneSchema = z.object({
  timezone: z
    .string()
    .max(100)
    .refine((tz) => tz === '' || isValidTimeZone(tz), 'Unknown timezone'),
});

export const applyTemplateSchema = z.object({
  templateId: z.string().min(1).max(80),
});

export const applyTemplateBulkSchema = z.object({
  plantIds: z.array(z.string().uuid()).min(1).max(50),
  templateId: z.string().min(1).max(80),
});

export const confirmImageUploadSchema = z.object({
  imageUrl: z.string().url().max(2000),
});

// Path parameter schemas
export const idParamSchema = z.object({
  id: z.string().uuid(),
});

export const plantIdParamSchema = z.object({
  plantId: z.string().uuid(),
});

export const householdIdParamSchema = z.object({
  householdId: z.string().uuid(),
});

export const userIdParamSchema = z.object({
  userId: z.string().uuid(),
});

export const inviteCodeParamSchema = z.object({
  inviteCode: z.string(),
});

// Query parameter schemas
export const taskFiltersSchema = z.object({
  plantId: z.string().uuid().optional(),
  assignedTo: z.string().uuid().optional(),
  dueWithin: z.coerce.number().int().min(1).optional(),
  // NOT z.coerce.boolean(): that coerces any non-empty string ("false",
  // "0", "no") to true. Query params arrive as strings, so accept only the
  // two literal spellings and map them explicitly.
  overdue: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

// Type exports
export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ConfirmEmailInput = z.infer<typeof confirmEmailSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResendCodeInput = z.infer<typeof resendCodeSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;

export type CreateHouseholdInput = z.infer<typeof createHouseholdSchema>;
export type JoinHouseholdInput = z.infer<typeof joinHouseholdSchema>;
export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleSchema>;
export type LeaveHouseholdInput = z.infer<typeof leaveHouseholdSchema>;

export type CreatePlantInput = z.infer<typeof createPlantSchema>;
export type UpdatePlantInput = z.infer<typeof updatePlantSchema>;
export type MovePlantsInput = z.infer<typeof movePlantsSchema>;
export type SpaceRotationInput = z.infer<typeof spaceRotationSchema>;
export type CreateSpaceInput = z.infer<typeof createSpaceSchema>;
export type UpdateSpaceInput = z.infer<typeof updateSpaceSchema>;

export type TaskType = z.infer<typeof taskTypeEnum>;
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type ImportTaskInput = z.infer<typeof importTaskSchema>;
export type ImportPlantItem = z.infer<typeof importPlantSchema>;
export type ImportPlantsInput = z.infer<typeof importPlantsSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type ApplyTemplateInput = z.infer<typeof applyTemplateSchema>;
export type ApplyTemplateBulkInput = z.infer<typeof applyTemplateBulkSchema>;
export type ConfirmImageUploadInput = z.infer<typeof confirmImageUploadSchema>;
export type CompleteTaskInput = z.infer<typeof completeTaskSchema>;
export type SnoozeTaskInput = z.infer<typeof snoozeTaskSchema>;
export type AskForHelpInput = z.infer<typeof askForHelpSchema>;
export type SnoozeReason = z.infer<typeof snoozeReasonEnum>;
export type SetVacationInput = z.infer<typeof setVacationSchema>;
export type SetEscalationRuleInput = z.infer<typeof setEscalationRuleSchema>;
export type SetHouseholdTimeZoneInput = z.infer<typeof setHouseholdTimeZoneSchema>;
export type CreateSitterLinkInput = z.infer<typeof createSitterLinkSchema>;
export type TaskFilters = z.infer<typeof taskFiltersSchema>;
