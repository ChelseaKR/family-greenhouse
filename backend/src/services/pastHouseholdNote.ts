/**
 * The one-time note to the creators of a few past households, asking how
 * Family Greenhouse went for them (approved 2026-12-19, to go out in early
 * January after a release).
 *
 * Operator-run only, through `scripts/sendPastHouseholdNote.ts`. Nothing calls
 * it from a schedule, a webhook or a request handler. It is modelled on the
 * email-outage notice (`services/emailOutageNotice.ts`): dry run by default,
 * one conditional marker per recipient so a re-run never mails anyone twice,
 * and the send goes through `emailNotifier.sendEmailAccepted`, which refuses a
 * suppressed or unknown-status address.
 *
 * ## Who gets it
 *
 * Only the creator (`createdBy`) of a household the operator names on the
 * command line. No household id lives in the repository. Other members of
 * those households are never mailed, nor is anyone whose `prefs.email` is
 * off. A person who created two named households gets one email.
 *
 * ## The words
 *
 * The subject and both versions of the body are the text Chelsea approved on
 * 2026-12-19, verbatim. Version 2 (`--active`) replaces only the first
 * paragraph. Do not edit them here without a new approval: the tests pin them
 * character for character. There is deliberately no link, no price and no
 * offer, so the email goes out as plain text only: an HTML twin would add a
 * title, a footer and a logo that were not part of the approved copy. Replies
 * go to the configured `SES_REPLY_TO` (the forwarded support mailbox), as
 * every operator notice's do.
 *
 * ## Read-only until --confirm
 *
 * `planPastHouseholdNote` and `previewSuppression` only read (Scan, Query,
 * GetItem). Only `sendPastHouseholdNote` writes: the marker, and the send.
 */
import { createHash } from 'node:crypto';
import { DeleteCommand, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { dynamodb, TABLE_NAME } from '../utils/dynamodb.js';
import { logger } from '../utils/logger.js';
import type { HouseholdMember } from '../models/types.js';
import * as householdService from './householdService.js';
import * as notificationPrefs from './notificationPrefs.js';
import * as emailNotifier from './emailNotifier.js';
import * as emailSuppression from './emailSuppression.js';
import { greetingName } from './emailOutageNotice.js';

// ---------------------------------------------------------------------------
// Fixed facts about this note
// ---------------------------------------------------------------------------

/** Marker partition id. One note, sent once. */
export const NOTICE_ID = 'past-household-note-2026-12';

// ---------------------------------------------------------------------------
// The approved text (2026-12-19). Verbatim; see the module header.
// ---------------------------------------------------------------------------

export const SUBJECT = 'A quick question about Family Greenhouse';

export type NoteVersion = 1 | 2;

/** The first paragraph, per version. Everything else is shared. */
export const OPENING: Readonly<Record<NoteVersion, string>> = {
  1: "I'm Chelsea, and I make Family Greenhouse. You set up a household and tried it, and I'd like to know how it went. What got in the way, or what was missing? One line is plenty.",
  2: "I'm Chelsea, and I make Family Greenhouse. You set up a household this fall, and I'd like to know how it is going. What gets in the way, or what is missing? One line is plenty.",
};

const P_EMAILS =
  "Some of our emails, including reminders, were not going out for part of this fall. That was my mistake, and it's fixed.";
const SIGNOFF = 'Chelsea';
const P_ONLY_NOTE = "This is the only note I'll send about this.";

// ---------------------------------------------------------------------------
// Composing (pure)
// ---------------------------------------------------------------------------

export interface NoteRecipientCopy {
  name: string | null | undefined;
  email: string;
  version: NoteVersion;
}

/** The body exactly as approved, with the greeting filled. "Hi," when there is
 *  no usable first name (see `greetingName`). */
export function noteBodyText(copy: NoteRecipientCopy): string {
  const first = greetingName(copy.name, copy.email);
  return [
    first ? `Hi ${first},` : 'Hi,',
    OPENING[copy.version],
    P_EMAILS,
    SIGNOFF,
    P_ONLY_NOTE,
  ].join('\n\n');
}

export function composePastHouseholdNote(copy: NoteRecipientCopy): {
  subject: string;
  text: string;
} {
  return { subject: SUBJECT, text: `${noteBodyText(copy)}\n` };
}

/** A short one-way tag for a household id, so the operator can tell which of
 *  the ids they passed matched without the id itself reaching a log. */
export function hashId(id: string): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 12);
}

// ---------------------------------------------------------------------------
// The marker
// ---------------------------------------------------------------------------

const MARKER_PK = `SERVICE_NOTICE#${NOTICE_ID}`;
const markerSk = (userId: string) => `EMAIL#${userId}`;

async function markerExists(userId: string): Promise<boolean> {
  const result = await dynamodb.send(
    new GetCommand({ TableName: TABLE_NAME, Key: { PK: MARKER_PK, SK: markerSk(userId) } })
  );
  return Boolean(result.Item);
}

async function claim(userId: string, now: Date): Promise<boolean> {
  try {
    await dynamodb.send(
      new PutCommand({
        TableName: TABLE_NAME,
        Item: {
          PK: MARKER_PK,
          SK: markerSk(userId),
          entityType: 'ServiceNoticeMarker',
          sentAt: now.toISOString(),
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      })
    );
    return true;
  } catch (err) {
    if ((err as { name?: string }).name === 'ConditionalCheckFailedException') return false;
    throw err;
  }
}

/** Undo a claim when nothing left, so a re-run retries this person. */
async function release(userId: string): Promise<void> {
  await dynamodb
    .send(
      new DeleteCommand({ TableName: TABLE_NAME, Key: { PK: MARKER_PK, SK: markerSk(userId) } })
    )
    .catch((err) => {
      logger.warn({ err: (err as Error).message }, 'past_household_note_release_failed');
    });
}

// ---------------------------------------------------------------------------
// Planning (read-only)
// ---------------------------------------------------------------------------

export interface PlannedRecipient {
  userId: string;
  email: string;
  name: string;
  version: NoteVersion;
}

export type HouseholdOutcome = 'creator' | 'not_found' | 'creator_not_member';

export interface NotePlan {
  householdsScanned: number;
  /** Left out because the operator did not name them. */
  householdsNotAllowlisted: number;
  /** Per named household, by hashed id: what the plan found. */
  named: { hashedId: string; version: NoteVersion; outcome: HouseholdOutcome }[];
  recipients: PlannedRecipient[];
  skipped: { nonCreator: number; emailOff: number; noAddress: number; alreadySent: number };
}

export interface PlanOptions {
  /** The household ids to consider. Required and non-empty. */
  allowlist: ReadonlySet<string>;
  /** The subset of `allowlist` that gets version 2. */
  active: ReadonlySet<string>;
}

function hasAddress(member: HouseholdMember): boolean {
  return typeof member.email === 'string' && member.email.includes('@');
}

export async function planPastHouseholdNote(options: PlanOptions): Promise<NotePlan> {
  const { allowlist, active } = options;
  if (allowlist.size === 0) throw new Error('No household ids given; refusing to plan.');
  for (const id of active) {
    if (!allowlist.has(id)) throw new Error('An --active id is not among the --household ids.');
  }

  const plan: NotePlan = {
    householdsScanned: 0,
    householdsNotAllowlisted: 0,
    named: [],
    recipients: [],
    skipped: { nonCreator: 0, emailOff: 0, noAddress: 0, alreadySent: 0 },
  };

  // userId -> creator row and version. One email per person; version 2 wins
  // when any of their named households is still active.
  const byUser = new Map<string, { member: HouseholdMember; version: NoteVersion }>();
  const seenNamed = new Set<string>();

  const householdIds = await householdService.listAllHouseholdIds();
  for (const householdId of householdIds) {
    plan.householdsScanned += 1;
    if (!allowlist.has(householdId)) {
      plan.householdsNotAllowlisted += 1;
      continue;
    }
    seenNamed.add(householdId);
    const version: NoteVersion = active.has(householdId) ? 2 : 1;
    const household = await householdService.getHousehold(householdId);
    const creatorId = household?.createdBy;
    const members = await householdService.getHouseholdMembers(householdId);
    const creator = creatorId ? members.find((m) => m.userId === creatorId) : undefined;
    plan.skipped.nonCreator += members.filter((m) => m !== creator).length;
    if (!creator) {
      plan.named.push({ hashedId: hashId(householdId), version, outcome: 'creator_not_member' });
      continue;
    }
    plan.named.push({ hashedId: hashId(householdId), version, outcome: 'creator' });
    const seen = byUser.get(creator.userId);
    if (seen) {
      if (version === 2) seen.version = 2;
      continue;
    }
    byUser.set(creator.userId, { member: creator, version });
  }

  for (const id of allowlist) {
    if (!seenNamed.has(id)) {
      plan.named.push({
        hashedId: hashId(id),
        version: active.has(id) ? 2 : 1,
        outcome: 'not_found',
      });
    }
  }

  for (const { member, version } of byUser.values()) {
    if (!hasAddress(member)) {
      plan.skipped.noAddress += 1;
      continue;
    }
    const prefs = await notificationPrefs.getPreferences(member.userId);
    if (!prefs.email) {
      plan.skipped.emailOff += 1;
      continue;
    }
    if (await markerExists(member.userId)) {
      plan.skipped.alreadySent += 1;
      continue;
    }
    plan.recipients.push({
      userId: member.userId,
      email: member.email,
      name: member.name,
      version,
    });
  }
  return plan;
}

/** Dry-run view of what the suppression check will refuse. Read-only. */
export async function previewSuppression(
  recipients: readonly PlannedRecipient[]
): Promise<{ sendable: PlannedRecipient[]; suppressed: number; suppressionUnknown: number }> {
  const sendable: PlannedRecipient[] = [];
  let suppressed = 0;
  let suppressionUnknown = 0;
  for (const recipient of recipients) {
    const status = await emailSuppression.checkAddress(recipient.email);
    if (status.status === 'suppressed') suppressed += 1;
    else if (status.status === 'unknown') suppressionUnknown += 1;
    else sendable.push(recipient);
  }
  return { sendable, suppressed, suppressionUnknown };
}

// ---------------------------------------------------------------------------
// Sending (writes)
// ---------------------------------------------------------------------------

export interface SendSummary {
  sent: number;
  sentVersion2: number;
  /** A marker appeared between planning and sending (another run). */
  alreadySent: number;
  suppressed: number;
  suppressionUnknown: number;
  /** SES_FROM_EMAIL unset: the notifier only logged. Marker released. */
  notConfigured: number;
  /** SES threw or composing failed. Marker released, so a re-run retries. */
  failed: number;
}

export async function sendPastHouseholdNote(
  recipients: readonly PlannedRecipient[],
  options: { now: Date }
): Promise<SendSummary> {
  const summary: SendSummary = {
    sent: 0,
    sentVersion2: 0,
    alreadySent: 0,
    suppressed: 0,
    suppressionUnknown: 0,
    notConfigured: 0,
    failed: 0,
  };
  for (const recipient of recipients) {
    if (!(await claim(recipient.userId, options.now))) {
      summary.alreadySent += 1;
      continue;
    }
    let reason: emailNotifier.EmailAcceptanceReason | 'error' = 'error';
    try {
      const { subject, text } = composePastHouseholdNote(recipient);
      // No `replyTo`: replies go to the configured SES_REPLY_TO (support@).
      const result = await emailNotifier.sendEmailAccepted({ to: recipient.email, subject, text });
      reason = result.accepted ? 'sent' : result.reason;
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'past_household_note_send_failed');
    }

    if (reason === 'sent') {
      summary.sent += 1;
      if (recipient.version === 2) summary.sentVersion2 += 1;
      continue;
    }
    await release(recipient.userId);
    if (reason === 'suppressed') summary.suppressed += 1;
    else if (reason === 'suppression_unknown') summary.suppressionUnknown += 1;
    else if (reason === 'dry_run') summary.notConfigured += 1;
    else summary.failed += 1;
  }
  return summary;
}
