#!/usr/bin/env -S npx tsx
/**
 * Operator CLI for the one-time note to the creators of a few past households
 * (`services/pastHouseholdNote.ts` carries the contract and the approved
 * text). Run by hand, once, in early January, after a release. Like
 * `sendEmailOutageNotice.ts`, it lives under `src/` so `tsc` and `eslint`
 * cover it, and it is never bundled into a Lambda.
 *
 * Dry run by default: reads only (DynamoDB Scan/Query/GetItem), writes
 * nothing, sends nothing, and prints counts and hashed household ids only,
 * never an address, a name or a raw id. `--confirm` sends: it writes one
 * marker per recipient and hands each email to SES.
 *
 * Usage (`npm run notify:past-household-note --workspace backend --`):
 *
 *   tsx src/scripts/sendPastHouseholdNote.ts --household A --household B             # dry run
 *   tsx src/scripts/sendPastHouseholdNote.ts --household A --household B --active B  # B gets version 2
 *   tsx src/scripts/sendPastHouseholdNote.ts --household A --household B --confirm   # send
 *
 * At least one `--household` is required; nothing is read without one. Every
 * `--active` id must also be passed as `--household`. Environment: see
 * docs/runbooks.md § _Send the past-household note_.
 */
import { parseArgs } from 'node:util';
import {
  NOTICE_ID,
  planPastHouseholdNote,
  previewSuppression,
  sendPastHouseholdNote,
} from '../services/pastHouseholdNote.js';

export interface CliArgs {
  confirm: boolean;
  households: Set<string>;
  active: Set<string>;
}

function ids(values: unknown): Set<string> {
  const list = Array.isArray(values) ? values : [];
  return new Set(list.map((v) => String(v).trim()).filter(Boolean));
}

export function parseCliArgs(argv: readonly string[]): CliArgs {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      confirm: { type: 'boolean', default: false },
      household: { type: 'string', multiple: true },
      active: { type: 'string', multiple: true },
    },
  });
  return {
    confirm: values.confirm === true,
    households: ids(values.household),
    active: ids(values.active),
  };
}

/** Null when the arguments name a usable set of households. */
export function argsProblem(args: CliArgs): string | null {
  if (args.households.size === 0) {
    return 'Pass at least one --household <id>. This note goes only to households named here.';
  }
  for (const id of args.active) {
    if (!args.households.has(id)) {
      return 'Every --active id must also be passed as --household.';
    }
  }
  return null;
}

/** Null when the environment can send real mail with replies going to support. */
export function sendEnvironmentProblem(env: NodeJS.ProcessEnv): string | null {
  if (!env.SES_FROM_EMAIL?.trim()) return 'SES_FROM_EMAIL is not set, so nothing would be sent.';
  if (!env.SES_REPLY_TO?.trim()) {
    return 'SES_REPLY_TO is not set, so replies would not reach the support mailbox.';
  }
  return null;
}

export interface RunDeps {
  now: Date;
  env: NodeJS.ProcessEnv;
  print: (line: string) => void;
}

/** The whole run, minus process wiring. Returns the exit code. */
export async function run(argv: readonly string[], deps: RunDeps): Promise<number> {
  const { now, env, print } = deps;
  let args: CliArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    print((err as Error).message);
    return 1;
  }

  const problem = argsProblem(args);
  if (problem) {
    print(problem);
    return 1;
  }

  const envProblem = sendEnvironmentProblem(env);
  if (args.confirm && envProblem) {
    print(`Not sending: ${envProblem}`);
    return 1;
  }

  const plan = await planPastHouseholdNote({ allowlist: args.households, active: args.active });

  print(`Past-household note (${NOTICE_ID}): ${args.confirm ? 'SENDING' : 'dry run'}`);
  print(
    `Households: ${plan.householdsScanned} scanned, ` +
      `${plan.householdsNotAllowlisted} not named, ${args.households.size} named.`
  );
  for (const entry of plan.named) {
    print(`  household ${entry.hashedId}: version ${entry.version}, ${entry.outcome}`);
  }

  if (!args.confirm) {
    const preview = await previewSuppression(plan.recipients);
    const v2 = preview.sendable.filter((r) => r.version === 2).length;
    print(
      `Recipients: ${preview.sendable.length} would be emailed, ` + `${v2} of them with version 2.`
    );
    print(
      `Skipped: ${plan.skipped.nonCreator} not the creator, ` +
        `${plan.skipped.emailOff} email turned off, ` +
        `${plan.skipped.alreadySent} already sent, ` +
        `${plan.skipped.noAddress} no address, ` +
        `${preview.suppressed} suppressed, ` +
        `${preview.suppressionUnknown} suppression status unknown.`
    );
    if (envProblem) print(`Note: --confirm would refuse to run here: ${envProblem}`);
    print('Dry run only: nothing was emailed and nothing was written. Pass --confirm to send.');
    return 0;
  }

  const summary = await sendPastHouseholdNote(plan.recipients, { now });
  print(`Sent: ${summary.sent}, ${summary.sentVersion2} of them with version 2.`);
  print(
    `Skipped: ${plan.skipped.nonCreator} not the creator, ` +
      `${plan.skipped.emailOff} email turned off, ` +
      `${plan.skipped.alreadySent + summary.alreadySent} already sent, ` +
      `${plan.skipped.noAddress} no address, ` +
      `${summary.suppressed} suppressed, ` +
      `${summary.suppressionUnknown} suppression status unknown.`
  );
  const unsent = summary.notConfigured + summary.failed;
  if (unsent > 0) {
    print(
      `Not sent: ${summary.failed} failed, ${summary.notConfigured} not configured. ` +
        'Their markers were released; re-running sends only to them.'
    );
    return 1;
  }
  return 0;
}

// Only run when executed directly, never on import, so the tests can import
// the functions above without touching AWS.
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  run(process.argv.slice(2), {
    now: new Date(),
    env: process.env,
    print: (line) => console.info(line),
  })
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error((err as Error).message);
      process.exitCode = 1;
    });
}
