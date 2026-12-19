/**
 * DynamoDB-backed operations for households, members, and invites.
 *
 * Household creation is wrapped in a TransactWrite so the household row + the
 * admin-member row land atomically — without that, a partial failure would
 * leave a household with no admin and lock everyone out.
 *
 * Invites carry a `ttl` attribute so DynamoDB TTL eventually sweeps expired
 * rows; the read path also filters expired rows defensively.
 */
import {
  PutCommand,
  GetCommand,
  QueryCommand,
  ScanCommand,
  DeleteCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { v4 as uuid } from 'uuid';
import { dynamodb, TABLE_NAME } from '../utils/dynamodb.js';
import { atCap, NO_CARD_TRIAL_DAYS, type Limit } from '../models/plans.js';
import type { GiftablePlanId } from '../models/giftSubscriptions.js';
import { invalidateMembership } from '../utils/membershipCache.js';
import { HOUSEHOLD_TIMEZONE_UNSET, normalizeHouseholdTimeZone } from './householdTimeZone.js';
import {
  Household,
  HouseholdMember,
  PublicHouseholdMember,
  HouseholdInvite,
  DynamoDBItem,
} from '../models/types.js';
import { CreateHouseholdInput } from '../models/schemas.js';
import * as emailSuppression from './emailSuppression.js';
import { normalizeEscalateAfterDays } from './escalationRule.js';

/** Sort key of the per-account no-card trial claim row (ADR 0027). */
export const NO_CARD_TRIAL_CLAIM_SK = 'NO_CARD_TRIAL';

/** Sort key of the per-account refer-a-friend redemption claim row (ADR
 *  0029) — at most one referral bonus per account, ever, mirroring
 *  `NO_CARD_TRIAL_CLAIM_SK`. */
export const REFERRAL_REDEEMED_CLAIM_SK = 'REFERRAL_REDEEMED';

/** A referral bonus already resolved by `services/referrals.ts`, ready to
 *  apply to the new household's METADATA row. See `createHousehold`. */
export interface HouseholdReferralGrant {
  planId: GiftablePlanId;
  /** ISO 8601. */
  endsAt: string;
  referrerUserId: string;
  referralCode: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Raised when a write would exceed the household's plan cap. Handlers map
 * this to the existing 402 upgrade response. Call sites check `err.name ===
 * 'PlanLimitError'` (not instanceof) so test automocks of this module stay
 * compatible.
 */
export class PlanLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanLimitError';
  }
}

/**
 * Raised when a role change or removal would leave a multi-member household
 * with no admin (the lone admin demoting/removing themselves). The handlers
 * already enforce this on the self-demotion / account-deletion paths, but
 * keeping the invariant in the service layer too means a future handler that
 * forgets the check can't lock a household out of admin. Call sites check
 * `err.name === 'LastAdminError'` (not instanceof) — same convention as
 * PlanLimitError.
 */
export class LastAdminError extends Error {
  constructor(message = 'Cannot remove the last admin of a household with other members') {
    super(message);
    this.name = 'LastAdminError';
  }
}

/**
 * Resolve the last-admin guard for demoting/removing `userId`.
 *
 * Throws LastAdminError if `userId` is the sole admin of a multi-member
 * household (a single-member household is exempt — that's the account-deletion
 * / leave path). Otherwise returns the userId of ANOTHER admin to PIN via a
 * transaction ConditionCheck (`guardAdminId`), or null when no guard is needed
 * (solo household, or the target isn't an admin so the operation can't reduce
 * the admin count).
 *
 * The read-only check alone is a TOCTOU: two admins demoting/removing each
 * other concurrently both pass the read, then both writes land and the
 * household drops to zero admins. Pinning a surviving admin's role='admin'
 * inside the write transaction closes that — the second to commit is cancelled
 * (→ LastAdminError) instead of leaving the household admin-less. For 3+ admins
 * a concurrent multi-demote can spuriously fail the pin; that is the safe
 * direction (a retry re-reads and picks another surviving admin).
 */
async function resolveLastAdminGuard(
  householdId: string,
  userId: string
): Promise<{ members: HouseholdMember[]; guardAdminId: string | null }> {
  const members = await getHouseholdMembers(householdId);
  if (members.length <= 1) return { members, guardAdminId: null };
  const admins = members.filter((m) => m.role === 'admin');
  if (!admins.some((m) => m.userId === userId)) return { members, guardAdminId: null };
  const otherAdmins = admins.filter((m) => m.userId !== userId);
  if (otherAdmins.length === 0) throw new LastAdminError();
  return { members, guardAdminId: otherAdmins[0].userId };
}

/** Transaction item that asserts `guardAdminId` is still an admin at commit. */
function survivingAdminConditionCheck(householdId: string, guardAdminId: string) {
  return {
    ConditionCheck: {
      TableName: TABLE_NAME,
      Key: { PK: `HOUSEHOLD#${householdId}`, SK: `MEMBER#${guardAdminId}` },
      ConditionExpression: '#role = :admin',
      ExpressionAttributeNames: { '#role': 'role' },
      ExpressionAttributeValues: { ':admin': 'admin' },
    },
  };
}

/**
 * Pull the per-item CancellationReasons off a TransactWriteCommand failure.
 * Returns [] for anything that isn't a TransactionCanceledException, so
 * callers can index into it safely.
 */
function transactCancellationReasons(err: unknown): Array<{ Code?: string }> {
  if (err instanceof Error && err.name === 'TransactionCanceledException') {
    return (err as { CancellationReasons?: Array<{ Code?: string }> }).CancellationReasons ?? [];
  }
  return [];
}

export async function createHousehold(
  input: CreateHouseholdInput,
  userId: string,
  userName: string,
  userEmail: string,
  at: Date = new Date(),
  // Refer-a-friend (ADR 0029), resolved by `services/referrals.ts` BEFORE
  // this call — this function only applies a decision already made, exactly
  // as it applies the no-card trial. `undefined`/`null` (every existing
  // caller) is byte-identical to the pre-referral behavior below: the extra
  // transact item is appended, never inserted, so the no-card-trial claim
  // stays item [2] and its own conflict handling is untouched.
  referralGrant?: HouseholdReferralGrant | null
): Promise<Household> {
  const id = uuid();
  const now = at.toISOString();

  const household: Household = {
    id,
    name: input.name,
    createdAt: now,
    createdBy: userId,
  };

  const householdItem: DynamoDBItem = {
    PK: `HOUSEHOLD#${id}`,
    SK: 'METADATA',
    entityType: 'Household',
    ...household,
    // Atomic plan-cap counters (see addMember / plantService.createPlant).
    // The creator is the first member; no plants yet. Legacy rows created
    // before these existed are backfilled lazily via if_not_exists().
    memberCount: 1,
    plantCount: 0,
  };

  const memberItem: DynamoDBItem = {
    PK: `HOUSEHOLD#${id}`,
    SK: `MEMBER#${userId}`,
    GSI1PK: `USER#${userId}`,
    GSI1SK: `HOUSEHOLD#${id}`,
    entityType: 'HouseholdMember',
    householdId: id,
    userId,
    name: userName,
    email: userEmail,
    role: 'admin',
    joinedAt: now,
  };

  // The no-card Garden trial (ADR 0027). A NEW household starts one, and an
  // account gets at most one: the claim row below is conditional on not
  // existing and rides the same transaction as the household, so two
  // concurrent creates cannot both win it, and a household can never carry a
  // trial whose claim did not commit. An account that already claimed one
  // (it left a household and made another, or it is opening a second home)
  // gets its household with no trial at all.
  //
  // The claim lives in the account's own `USER#` partition, so deleting the
  // account's data (`accountCleanup.deleteUserScopedData`) removes it with the
  // rest. That is the bound this rule accepts: a new account is a new claim,
  // and a new account needs a new confirmed email address.
  //
  // Nothing here reaches Stripe, and no Stripe path reads or writes these
  // attributes.
  const noCardTrialEndsAt = new Date(at.getTime() + NO_CARD_TRIAL_DAYS * DAY_MS).toISOString();
  // The referral bonus (ADR 0029) rides the household's own Put, exactly
  // like the trial fields above: `giftPlanId`/`giftEndsAt` are read by
  // `giftState` in models/plans.ts with no other code path involved, so a
  // household with a referral grant is, from entitlement's point of view,
  // simply a household with a gift already on it the instant it exists.
  const referralItem = referralGrant
    ? {
        giftPlanId: referralGrant.planId,
        giftEndsAt: referralGrant.endsAt,
        giftSource: 'referral' as const,
      }
    : {};
  try {
    await dynamodb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: TABLE_NAME,
              Item: {
                ...householdItem,
                noCardTrialStartedAt: now,
                noCardTrialEndsAt,
                ...referralItem,
              },
            },
          },
          { Put: { TableName: TABLE_NAME, Item: memberItem } },
          {
            Put: {
              TableName: TABLE_NAME,
              Item: {
                PK: `USER#${userId}`,
                SK: NO_CARD_TRIAL_CLAIM_SK,
                entityType: 'NoCardTrialClaim',
                householdId: id,
                claimedAt: now,
              },
              ConditionExpression: 'attribute_not_exists(PK)',
            },
          },
          // Item [3], present ONLY when a referral grant was resolved. At
          // most one of these per account, ever — the same one-claim-per-
          // account guard the trial uses, riding the SAME transaction so a
          // household can never exist with a referral bonus applied but no
          // claim committed (or vice versa).
          ...(referralGrant
            ? [
                {
                  Put: {
                    TableName: TABLE_NAME,
                    Item: {
                      PK: `USER#${userId}`,
                      SK: REFERRAL_REDEEMED_CLAIM_SK,
                      entityType: 'ReferralRedeemedClaim',
                      referralCode: referralGrant.referralCode,
                      referrerUserId: referralGrant.referrerUserId,
                      householdId: id,
                      redeemedAt: now,
                    },
                    ConditionExpression: 'attribute_not_exists(PK)',
                  },
                },
              ]
            : []),
        ],
      })
    );
    // The trial committed with the household, so say so: the client counts a
    // trial start from this field and nothing else (ADR 0027).
    return { ...household, noCardTrialEndsAt };
  } catch (err) {
    // Item [2] is the trial claim; item [3] (if present) is the referral
    // claim. Either conflicting routes to the plain write below, which
    // drops BOTH the trial and the referral bonus — the same simplification
    // the trial alone already made: an account that has been through this
    // path before (left a household and made another, or is on a retried
    // request that already won one of these claims) gets its household with
    // neither. Any OTHER failure is a failed household creation and
    // propagates unchanged.
    const reasons = transactCancellationReasons(err);
    const trialConflict = reasons[2]?.Code === 'ConditionalCheckFailed';
    const referralConflict = referralGrant ? reasons[3]?.Code === 'ConditionalCheckFailed' : false;
    if (!trialConflict && !referralConflict) throw err;
  }

  await dynamodb.send(
    new TransactWriteCommand({
      TransactItems: [
        { Put: { TableName: TABLE_NAME, Item: householdItem } },
        { Put: { TableName: TABLE_NAME, Item: memberItem } },
      ],
    })
  );

  return household;
}

export async function setMemberRole(
  householdId: string,
  userId: string,
  role: 'admin' | 'member'
): Promise<HouseholdMember | null> {
  // Service-layer last-admin guard (L1): demoting the lone admin of a
  // multi-member household would lock it out of admin entirely. Only a
  // demotion can reduce the admin count.
  const guard = role === 'member' ? await resolveLastAdminGuard(householdId, userId) : null;

  const updateTarget = {
    TableName: TABLE_NAME,
    Key: { PK: `HOUSEHOLD#${householdId}`, SK: `MEMBER#${userId}` },
    UpdateExpression: 'SET #role = :role',
    ExpressionAttributeNames: { '#role': 'role' },
    ExpressionAttributeValues: { ':role': role },
    ConditionExpression: 'attribute_exists(PK)',
  };

  if (guard?.guardAdminId) {
    // Atomic demote: pin a surviving admin so a concurrent demote of THAT
    // admin can't slip the household to zero admins (TransactWrite has no
    // ReturnValues, so the updated member is rebuilt from the pre-read).
    try {
      await dynamodb.send(
        new TransactWriteCommand({
          TransactItems: [
            { Update: updateTarget },
            survivingAdminConditionCheck(householdId, guard.guardAdminId),
          ],
        })
      );
    } catch (err) {
      if (transactCancellationReasons(err).some((r) => r?.Code === 'ConditionalCheckFailed')) {
        throw new LastAdminError();
      }
      throw err;
    }
    invalidateMembership(userId, householdId);
    const target = guard.members.find((m) => m.userId === userId);
    return target ? { ...target, role } : null;
  }

  const result = await dynamodb.send(
    new UpdateCommand({ ...updateTarget, ReturnValues: 'ALL_NEW' })
  );

  if (!result.Attributes) return null;
  // Drop the cached membership so authMiddleware re-reads the new role on
  // the next request from this user instead of waiting out the TTL.
  invalidateMembership(userId, householdId);
  return {
    householdId: result.Attributes.householdId as string,
    userId: result.Attributes.userId as string,
    name: result.Attributes.name as string,
    email: result.Attributes.email as string,
    role: result.Attributes.role as 'admin' | 'member',
    joinedAt: result.Attributes.joinedAt as string,
  };
}

/**
 * One household row -> one `Household`, so every write path hands back the
 * same shape the read path does.
 *
 * It used to be two hand-written literals. `setHouseholdLocation`'s copy was
 * already missing `escalateAfterDays`, so `PUT /households/{id}/location`
 * answered with a household whose auto-handoff rule looked absent — the
 * "absence rendered as a value" shape this repo keeps unwinding, and exactly
 * the trap a second household-level setting would fall into next.
 */
function toHousehold(item: Record<string, unknown>): Household {
  return {
    id: item.id as string,
    name: item.name as string,
    location: (item.location as Household['location']) ?? null,
    // Read-side normalisation lives in escalation.ts so a legacy/corrupt
    // value can never surface as an enabled rule.
    escalateAfterDays: normalizeEscalateAfterDays(item.escalateAfterDays),
    // Same posture, different reason: an unrecognised zone reads as unset
    // rather than as UTC, so "we were never told" stays distinguishable from
    // "they chose UTC" (services/householdTimeZone.ts, ADR 0010, ADR 0025).
    timezone: normalizeHouseholdTimeZone(item.timezone),
    ...(typeof item.invitesRevokedAt === 'string'
      ? { invitesRevokedAt: item.invitesRevokedAt }
      : {}),
    createdAt: item.createdAt as string,
    createdBy: item.createdBy as string,
  };
}

export async function getHousehold(householdId: string): Promise<Household | null> {
  const result = await dynamodb.send(
    new GetCommand({
      TableName: TABLE_NAME,
      Key: {
        PK: `HOUSEHOLD#${householdId}`,
        SK: 'METADATA',
      },
    })
  );

  if (!result.Item) {
    return null;
  }

  return toHousehold(result.Item);
}

export async function setHouseholdLocation(
  householdId: string,
  location: NonNullable<Household['location']> | null
): Promise<Household | null> {
  const result = await dynamodb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK: `HOUSEHOLD#${householdId}`, SK: 'METADATA' },
      UpdateExpression: 'SET #location = :location',
      ExpressionAttributeNames: { '#location': 'location' },
      ExpressionAttributeValues: { ':location': location },
      ReturnValues: 'ALL_NEW',
      ConditionExpression: 'attribute_exists(PK)',
    })
  );
  if (!result.Attributes) return null;
  return toHousehold(result.Attributes);
}

/**
 * Store (or clear) the household's IANA timezone.
 *
 * Write-side validation is the caller's job — the handler runs the same
 * `isValidTimeZone` the notification prefs do — but `toHousehold` normalises
 * again on the way out, so a row written before this existed, or by a future
 * runtime whose tz database has retired the name, still reads as unset rather
 * than as a zone the due-date math could act on.
 *
 * Clearing REMOVEs the attribute rather than writing `''`. DynamoDB can then
 * tell "never set" from "set to something" at the storage layer, which is the
 * signal ADR 0025's cutover needs and the one thing a defaulted column cannot
 * give back once it is gone.
 *
 * NOTHING reads this value for due-date, reminder, ICS or digest math. See
 * ADR 0025 for why that is a separate, owner-approved step.
 */
export async function setHouseholdTimeZone(
  householdId: string,
  timezone: string
): Promise<Household | null> {
  const clearing = normalizeHouseholdTimeZone(timezone) === HOUSEHOLD_TIMEZONE_UNSET;
  const result = await dynamodb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK: `HOUSEHOLD#${householdId}`, SK: 'METADATA' },
      UpdateExpression: clearing ? 'REMOVE #timezone' : 'SET #timezone = :timezone',
      ExpressionAttributeNames: { '#timezone': 'timezone' },
      ...(clearing ? {} : { ExpressionAttributeValues: { ':timezone': timezone } }),
      ReturnValues: 'ALL_NEW',
      ConditionExpression: 'attribute_exists(PK)',
    })
  );
  if (!result.Attributes) return null;
  return toHousehold(result.Attributes);
}

/**
 * Enumerate every household id. Used by the hourly reminder scan
 * (`services/reminders.ts`), which has no single household to scope to.
 *
 * Implemented as a paginated full-table scan filtered to household-metadata
 * rows. That's fine at beta scale; the documented "what does this cost at
 * 1,000 households?" answer is "one scan/hour" — cheap. If household counts
 * grow into the tens of thousands, the scale fix is a sparse-GSI directory:
 * write a constant GSI partition key (e.g. GSI1PK = 'HOUSEHOLD_DIRECTORY')
 * onto Household metadata rows only, so this becomes one bounded Query
 * instead of a full-table Scan. Deliberately not done in this pass — it's a
 * schema change requiring a backfill.
 */
export async function listAllHouseholdIds(): Promise<string[]> {
  const ids: string[] = [];
  let exclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const result = await dynamodb.send(
      new ScanCommand({
        TableName: TABLE_NAME,
        FilterExpression: 'entityType = :t',
        ExpressionAttributeValues: { ':t': 'Household' },
        ProjectionExpression: 'id',
        ExclusiveStartKey: exclusiveStartKey,
      })
    );
    for (const item of result.Items ?? []) {
      if (typeof item.id === 'string') ids.push(item.id);
    }
    exclusiveStartKey = result.LastEvaluatedKey;
  } while (exclusiveStartKey);
  return ids;
}

/**
 * Page size for the member query. NOT a cap on the roster: the query below
 * follows `LastEvaluatedKey` to exhaustion.
 *
 * This used to be a single un-paginated page, safe only because of a constant
 * in another file — the largest plan's member cap was 50 (`models/plans.ts`),
 * under the 100 here. That coupling was the hazard the old docstring named:
 * raise the cap past the `Limit` and callers stop getting an error, they
 * get a silently short roster. Reminder fan-out (`services/reminders.ts`)
 * iterates exactly this list, so a truncated one was a member who is simply
 * never reminded, with nothing anywhere saying so. The re-cut (ADR 0014)
 * makes Garden and Greenhouse membership unlimited, which would have made
 * that hazard live rather than theoretical.
 *
 * Paging removes the failure mode instead of documenting it — the same shape
 * `plantService.queryAllPages` and `taskService.queryAllPages` already use, so
 * the member cap and this number are no longer coupled at all.
 */
export const MEMBER_QUERY_LIMIT = 100;

export async function getHouseholdMembers(householdId: string): Promise<HouseholdMember[]> {
  const items: Record<string, unknown>[] = [];
  let exclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const page = await dynamodb.send(
      new QueryCommand({
        TableName: TABLE_NAME,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
        ExpressionAttributeValues: {
          ':pk': `HOUSEHOLD#${householdId}`,
          ':sk': 'MEMBER#',
        },
        Limit: MEMBER_QUERY_LIMIT,
        ExclusiveStartKey: exclusiveStartKey,
      })
    );
    items.push(...((page.Items ?? []) as Record<string, unknown>[]));
    exclusiveStartKey = page.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (exclusiveStartKey);

  return items.map((item) => ({
    householdId: item.householdId as string,
    userId: item.userId as string,
    name: item.name as string,
    email: item.email as string,
    role: item.role as 'admin' | 'member',
    joinedAt: item.joinedAt as string,
  }));
}

/**
 * Household-roster view for GET /households/:id. Strips email from every
 * member row — the Privacy Policy promises other members "cannot see your
 * email," and that holds for admins too, so this is the ONLY function the
 * handler should call for the member-list response. Internal callers that
 * legitimately need email (reminders.ts, digest.ts — outbound mail) must
 * keep using getHouseholdMembers directly.
 *
 * Each row carries `emailStatus`, which is the address's deliverability
 * without the address itself. A member whose email hard-bounced silently
 * stops receiving every reminder and digest; before this field there was
 * nowhere in the product that fact was visible to anyone.
 */
export async function getHouseholdMembersPublic(
  householdId: string
): Promise<PublicHouseholdMember[]> {
  const members = await getHouseholdMembers(householdId);
  const suppression = await emailSuppression.getDeliveryStates(members.map((m) => m.email));
  return members.map((m) => ({
    householdId: m.householdId,
    userId: m.userId,
    name: m.name,
    role: m.role,
    joinedAt: m.joinedAt,
    // One failed batch read makes the whole roster `unknown`, never `ok`:
    // a suppression lookup we could not perform is not evidence of health.
    emailStatus:
      suppression.status === 'unknown'
        ? ('unknown' as const)
        : suppression.states.get(emailSuppression.normalizeAddress(m.email))?.state === 'suppressed'
          ? ('undeliverable' as const)
          : ('ok' as const),
  }));
}

/**
 * How many people one invite admits (ADR 0047).
 *
 * A link is made to be passed around a household, so it admits a few people
 * and then stops. An emailed invite was addressed to one person, so it admits
 * one. Either stops working when it is used up, when it expires, when an
 * admin turns the household's invite links off, and when anyone leaves or is
 * removed from the household.
 */
export const INVITE_LINK_MAX_USES = 5;
export const INVITE_EMAIL_MAX_USES = 1;

export type InviteChannel = 'link' | 'email';

/** An invite that exists but can no longer be used to join. */
export class InviteUnavailableError extends Error {
  constructor() {
    super('Invite is no longer valid');
    this.name = 'InviteUnavailableError';
  }
}

export async function createInvite(
  householdId: string,
  userId: string,
  channel: InviteChannel = 'link'
): Promise<HouseholdInvite> {
  // 32 hex chars (128 bits). Pre-2026-05-31 this was 12 chars (~48 bits),
  // brute-forceable from a leaked DDB dump or log line. UUIDv4 collisions
  // at this length are cosmologically unlikely; the partition key collision
  // probability stays well below DDB's birthday-paradox threshold.
  const code = uuid().replace(/-/g, '');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000); // 7 days

  const invite: HouseholdInvite = {
    code,
    householdId,
    createdBy: userId,
    createdAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    maxUses: channel === 'email' ? INVITE_EMAIL_MAX_USES : INVITE_LINK_MAX_USES,
    uses: 0,
  };

  const item: DynamoDBItem = {
    PK: `INVITE#${code}`,
    SK: 'METADATA',
    entityType: 'HouseholdInvite',
    ...invite,
    ttl: Math.floor(expiresAt.getTime() / 1000),
  };

  await dynamodb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));

  return invite;
}

/**
 * An invite that has not expired and has a use left, or null.
 *
 * A row written before invites were counted carries no `maxUses` or `uses`;
 * it reads as a link with every use left, so a pending invite keeps working.
 * This does not look at the household: a caller that has the household row
 * also asks `inviteRevokedByHousehold`.
 */
export async function getInvite(code: string): Promise<HouseholdInvite | null> {
  const result = await dynamodb.send(
    new GetCommand({
      TableName: TABLE_NAME,
      Key: {
        PK: `INVITE#${code}`,
        SK: 'METADATA',
      },
    })
  );

  if (!result.Item) {
    return null;
  }

  const invite: HouseholdInvite = {
    code: result.Item.code as string,
    householdId: result.Item.householdId as string,
    createdBy: result.Item.createdBy as string,
    createdAt: result.Item.createdAt as string,
    expiresAt: result.Item.expiresAt as string,
    maxUses: typeof result.Item.maxUses === 'number' ? result.Item.maxUses : INVITE_LINK_MAX_USES,
    uses: typeof result.Item.uses === 'number' ? result.Item.uses : 0,
  };

  // Check if expired
  if (new Date(invite.expiresAt) < new Date()) {
    return null;
  }
  if (invite.uses >= invite.maxUses) {
    return null;
  }

  return invite;
}

/**
 * True when the household turned this invite off: it was created at or before
 * the household's `invitesRevokedAt`.
 */
export function inviteRevokedByHousehold(
  invite: Pick<HouseholdInvite, 'createdAt'>,
  household: Pick<Household, 'invitesRevokedAt'>
): boolean {
  return !!household.invitesRevokedAt && invite.createdAt <= household.invitesRevokedAt;
}

/**
 * Turn off every invite the household has made so far. One write, on the
 * household row: an invite is compared against it when it is looked up and
 * again, atomically, when it is used. Invites made after this work as usual.
 * Returns the instant, or null when the household no longer exists.
 */
export async function revokeHouseholdInvites(
  householdId: string,
  now: Date = new Date()
): Promise<string | null> {
  const revokedAt = now.toISOString();
  try {
    await dynamodb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { PK: `HOUSEHOLD#${householdId}`, SK: 'METADATA' },
        UpdateExpression: 'SET invitesRevokedAt = :now',
        ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeValues: { ':now': revokedAt },
      })
    );
  } catch (err) {
    if ((err as Error).name === 'ConditionalCheckFailedException') return null;
    throw err;
  }
  return revokedAt;
}

/**
 * Insert a member row, atomically enforcing the plan's member cap.
 *
 * The member Put stays conditioned on the row not existing (an unconditional
 * Put let a racing double-join silently overwrite an existing row, e.g.
 * resetting an admin back to 'member' and clobbering joinedAt). It now rides
 * in a TransactWriteCommand with a conditional increment of `memberCount` on
 * the household METADATA row, so two concurrent joins can never both slip
 * under `maxMembers` (the old check-then-write race).
 *
 * Backfill: legacy METADATA rows predate the counter. We read METADATA once;
 * when `memberCount` is absent we count the member rows and seed the counter
 * via `if_not_exists(memberCount, :base)` inside the same transaction (same
 * design as plantService.createPlant — see the comment there).
 *
 * Joining by invite (ADR 0047): when `invite` is given, the same transaction
 * takes one of its uses and requires that the household has not turned it
 * off. So an invite can never admit more people than it allows, and a join
 * can never slip in beside the write that turned the invite off.
 *
 * Failure mapping (via per-item CancellationReasons):
 *   - item 0 (member Put) failed   → rethrown with name
 *     'ConditionalCheckFailedException' so existing callers keep mapping it
 *     to the friendly "already a member" 400.
 *   - item 2 (invite use) failed, or item 1 failed because the household
 *     turned the invite off     → InviteUnavailableError (callers map to 400).
 *   - item 1 (counter) failed      → PlanLimitError (callers map to 402).
 */
export async function addMember(
  householdId: string,
  userId: string,
  userName: string,
  userEmail: string,
  maxMembers: Limit,
  role: 'admin' | 'member' = 'member',
  invite?: Pick<HouseholdInvite, 'code' | 'createdAt' | 'maxUses'>
): Promise<HouseholdMember> {
  const now = new Date().toISOString();

  const member: HouseholdMember = {
    householdId,
    userId,
    name: userName,
    email: userEmail,
    role,
    joinedAt: now,
  };

  const item: DynamoDBItem = {
    PK: `HOUSEHOLD#${householdId}`,
    SK: `MEMBER#${userId}`,
    GSI1PK: `USER#${userId}`,
    GSI1SK: `HOUSEHOLD#${householdId}`,
    entityType: 'HouseholdMember',
    ...member,
  };

  const meta = await dynamodb.send(
    new GetCommand({
      TableName: TABLE_NAME,
      Key: { PK: `HOUSEHOLD#${householdId}`, SK: 'METADATA' },
    })
  );
  if (!meta.Item) {
    throw new Error(`Household ${householdId} not found`);
  }
  let base = 0;
  if (typeof meta.Item.memberCount !== 'number') {
    const members = await getHouseholdMembers(householdId);
    base = members.length;
    if (atCap(base, maxMembers)) {
      throw new PlanLimitError(`Member limit of ${maxMembers} reached`);
    }
  }
  // An unlimited plan (`null`, models/plans.ts) carries no cap condition and
  // no `:max` value — DynamoDB rejects an ExpressionAttributeValue that the
  // expression never references.
  const capped = maxMembers !== null;
  const counterConditions = ['attribute_exists(PK)'];
  const counterValues: Record<string, unknown> = { ':base': base, ':one': 1 };
  if (capped) {
    counterConditions.push('(attribute_not_exists(memberCount) OR memberCount < :max)');
    counterValues[':max'] = maxMembers;
  }
  if (invite) {
    // The household has not turned this invite off since it was made.
    counterConditions.push(
      '(attribute_not_exists(invitesRevokedAt) OR invitesRevokedAt < :inviteCreatedAt)'
    );
    counterValues[':inviteCreatedAt'] = invite.createdAt;
  }

  const transactItems: object[] = [
    {
      Put: {
        TableName: TABLE_NAME,
        Item: item,
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    },
    {
      Update: {
        TableName: TABLE_NAME,
        Key: { PK: `HOUSEHOLD#${householdId}`, SK: 'METADATA' },
        UpdateExpression: 'SET memberCount = if_not_exists(memberCount, :base) + :one',
        ConditionExpression: counterConditions.join(' AND '),
        ExpressionAttributeValues: counterValues,
      },
    },
  ];
  if (invite) {
    transactItems.push({
      Update: {
        TableName: TABLE_NAME,
        Key: { PK: `INVITE#${invite.code}`, SK: 'METADATA' },
        // Takes one use. `uses` is absent on a row written before invites
        // were counted, which reads as none taken.
        UpdateExpression: 'SET #uses = if_not_exists(#uses, :zero) + :one',
        ConditionExpression:
          'attribute_exists(PK) AND (attribute_not_exists(#uses) OR #uses < :maxUses) AND expiresAt > :now',
        ExpressionAttributeNames: { '#uses': 'uses' },
        ExpressionAttributeValues: {
          ':zero': 0,
          ':one': 1,
          ':maxUses': invite.maxUses,
          ':now': now,
        },
      },
    });
  }

  try {
    await dynamodb.send(new TransactWriteCommand({ TransactItems: transactItems }));
  } catch (err) {
    const reasons = transactCancellationReasons(err);
    if (reasons[0]?.Code === 'ConditionalCheckFailed') {
      // Duplicate join lost the race on the member row. Checked BEFORE the
      // cap reason so "already a member" (400) wins over the cap 402 when
      // both conditions fail.
      throw Object.assign(new Error('Member already exists'), {
        name: 'ConditionalCheckFailedException',
      });
    }
    if (invite && reasons[2]?.Code === 'ConditionalCheckFailed') {
      // Used up, expired, or gone between the lookup and this write.
      throw new InviteUnavailableError();
    }
    if (reasons[1]?.Code === 'ConditionalCheckFailed') {
      // The household row refused. With an invite that is the member cap or
      // the invite having been turned off; read the row to say which.
      if (invite) {
        const household = await getHousehold(householdId);
        if (!household || inviteRevokedByHousehold(invite, household)) {
          throw new InviteUnavailableError();
        }
      }
      throw new PlanLimitError(`Member limit of ${maxMembers} reached`);
    }
    throw err;
  }

  return member;
}

/**
 * Delete a member row and decrement `memberCount` (floored at 0) in one
 * transaction. The same write turns off every invite the household has made
 * so far (ADR 0047), for every way a member goes: removed by an admin,
 * leaving, or deleting their account. Someone who is out cannot come back
 * with a link they still hold. Failure handling preserves the old idempotent
 * semantics:
 *   - member row already gone → resolve without touching the counter.
 *   - counter already at 0 / METADATA row missing → fall back to a plain
 *     unconditional delete (the member must still be removed; the counter
 *     is already at its floor).
 */
export async function removeMember(householdId: string, userId: string): Promise<void> {
  // Service-layer last-admin guard (L1): removing the lone admin of a
  // multi-member household would lock it out of admin entirely. Solo-member
  // households are exempt (the leave / account-deletion path).
  const guard = await resolveLastAdminGuard(householdId, userId);

  const memberKey = {
    PK: `HOUSEHOLD#${householdId}`,
    SK: `MEMBER#${userId}`,
  };
  const transactItems: object[] = [
    {
      Delete: {
        TableName: TABLE_NAME,
        Key: memberKey,
        ConditionExpression: 'attribute_exists(PK)',
      },
    },
    {
      Update: {
        TableName: TABLE_NAME,
        Key: { PK: `HOUSEHOLD#${householdId}`, SK: 'METADATA' },
        UpdateExpression:
          'SET memberCount = if_not_exists(memberCount, :one) - :one, invitesRevokedAt = :now',
        ConditionExpression:
          'attribute_exists(PK) AND (attribute_not_exists(memberCount) OR memberCount > :zero)',
        ExpressionAttributeValues: { ':one': 1, ':zero': 0, ':now': new Date().toISOString() },
      },
    },
  ];
  // Removing an admin: pin a surviving admin (last item) so a concurrent
  // demote of THAT admin can't drop the household to zero admins.
  const guardIndex = guard.guardAdminId ? transactItems.length : -1;
  if (guard.guardAdminId) {
    transactItems.push(survivingAdminConditionCheck(householdId, guard.guardAdminId));
  }
  try {
    await dynamodb.send(new TransactWriteCommand({ TransactItems: transactItems }));
  } catch (err) {
    const reasons = transactCancellationReasons(err);
    if (reasons.length === 0) {
      throw err; // not a cancellation — propagate
    }
    // The surviving-admin pin failed → removing this admin would leave zero.
    if (guardIndex >= 0 && reasons[guardIndex]?.Code === 'ConditionalCheckFailed') {
      throw new LastAdminError();
    }
    if (reasons[0]?.Code !== 'ConditionalCheckFailed') {
      // Only the counter floor blocked the transaction; the member row still
      // exists and must go. The invites are turned off on their own write.
      await dynamodb.send(new DeleteCommand({ TableName: TABLE_NAME, Key: memberKey }));
      await revokeHouseholdInvites(householdId);
    }
    // else: member row already gone — idempotent no-op, counter untouched.
  }
  // Drop the cached membership so the removed user loses access on their
  // very next request instead of at the 60s TTL.
  invalidateMembership(userId, householdId);
}

/**
 * All households the user is a member of. Queries GSI1 with PK = USER#{id};
 * each membership row has GSI1SK = HOUSEHOLD#{householdId}, so the result is
 * a list of (householdId, role) pairs from the user's perspective.
 *
 * This enables multi-household per user: today every user has at most one
 * household via Cognito custom attributes, but the schema has always
 * supported many. The migration story (drop the custom attribute, query
 * here at request time) is documented in architecture.md.
 */
export async function getMembershipsByUser(
  userId: string
): Promise<
  Array<{ householdId: string; role: 'admin' | 'member'; name: string; joinedAt: string }>
> {
  const items: Record<string, unknown>[] = [];
  let exclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const result = await dynamodb.send(
      new QueryCommand({
        TableName: TABLE_NAME,
        IndexName: 'GSI1',
        KeyConditionExpression: 'GSI1PK = :pk AND begins_with(GSI1SK, :sk)',
        ExpressionAttributeValues: {
          ':pk': `USER#${userId}`,
          ':sk': 'HOUSEHOLD#',
        },
        Limit: 100,
        ExclusiveStartKey: exclusiveStartKey,
      })
    );
    items.push(...((result.Items ?? []) as Record<string, unknown>[]));
    exclusiveStartKey = result.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (exclusiveStartKey);

  return items.map((item) => ({
    householdId: item.householdId as string,
    role: item.role as 'admin' | 'member',
    name: (item.name as string) ?? '',
    joinedAt: (item.joinedAt as string) ?? '',
  }));
}

/**
 * Propagates a name change across every household the user is a member of.
 * Cognito holds the canonical user identity, but each HouseholdMember row
 * stores a denormalized copy so member listings don't need a fan-out read.
 * On rename, those copies have to follow.
 *
 * Activity events and historical task completions intentionally are NOT
 * rewritten — they're snapshots of who-did-what and should reflect the
 * name as it stood at the time.
 */
export async function updateMemberNameAcrossHouseholds(
  userId: string,
  newName: string
): Promise<void> {
  const memberships = await getMembershipsByUser(userId);
  await Promise.all(
    memberships.map((m) =>
      dynamodb.send(
        new UpdateCommand({
          TableName: TABLE_NAME,
          Key: {
            PK: `HOUSEHOLD#${m.householdId}`,
            SK: `MEMBER#${userId}`,
          },
          UpdateExpression: 'SET #name = :name',
          ExpressionAttributeNames: { '#name': 'name' },
          ExpressionAttributeValues: { ':name': newName },
          ConditionExpression: 'attribute_exists(PK)',
        })
      )
    )
  );
}

export async function getMemberByUserId(
  householdId: string,
  userId: string
): Promise<HouseholdMember | null> {
  const result = await dynamodb.send(
    new GetCommand({
      TableName: TABLE_NAME,
      Key: {
        PK: `HOUSEHOLD#${householdId}`,
        SK: `MEMBER#${userId}`,
      },
    })
  );

  if (!result.Item) {
    return null;
  }

  return {
    householdId: result.Item.householdId as string,
    userId: result.Item.userId as string,
    name: result.Item.name as string,
    email: result.Item.email as string,
    role: result.Item.role as 'admin' | 'member',
    joinedAt: result.Item.joinedAt as string,
    ...(typeof result.Item.appConsentRevokedAt === 'string'
      ? { appConsentRevokedAt: result.Item.appConsentRevokedAt }
      : {}),
  };
}
