# Runbooks

Step-by-step responses to specific production failures. Each entry: **symptom → diagnosis → fix**. When you resolve a new class of incident, add an entry here. See [`incidents.md`](incidents.md) for the overall severity/comms process.

Assumed context: single region **us-east-1**, serverless stack (API Gateway HTTP API → Lambda per handler group → DynamoDB single table), CloudWatch dashboard `family-greenhouse-production`, alerts fan out to the `family-greenhouse-alerts-production` SNS topic (email).

---

## Roll back a bad deploy

**Symptom:** errors/latency spiked right after a deploy or `v*` tag.

**Auto path:** a failed backend/frontend deploy or post-deploy smoke test triggers
the `rollback` job in `cd-production.yml`. It restores the exact pre-deploy
Cognito self-signup policy with a targeted Terraform apply, restores the
pre-deploy frontend snapshot and
invalidates CloudFront, then restores each Lambda's previous published version
from `s3://<artifact-bucket>/lambda-versions/`. Confirm the whole job completed;
a red rollback job means production may be only partially restored.

**Manual path:** if you need to roll back without a smoke failure:

```bash
# List recent versions for a function
aws lambda list-versions-by-function --function-name family-greenhouse-<group>-production \
  --query 'Versions[-3:].[Version,LastModified]' --output table
# Restore a known-good version's code (zips are archived per published version)
aws lambda update-function-code --function-name family-greenhouse-<group>-production \
  --s3-bucket <artifact-bucket> --s3-key lambda-versions/<group>-v<N>.zip --publish
```

Then re-run `GET /health` and the smoke check. If the release changed public
registration, restore the known pre-deploy value with Terraform's
`public_registration_enabled=<true|false>` override; do not issue a partial
`update-user-pool` command because omitted Cognito settings can reset to service
defaults. **Frontend** rollback = re-sync the previous `dist/` to the S3 bucket
and wait for CloudFront invalidation before restoring the previous Lambda code.

**While website sales are paused,** check `GET /billing/plans` after any rollback,
automatic or manual. If it has no `webSalesPaused` field, the website is selling
again: 0.55.2 and earlier don't know the switch. See "Pausing and reopening
website sales" in [COMMERCIAL-STATUS.md](COMMERCIAL-STATUS.md).

---

## DynamoDB throttling

**Symptom:** `DDB throttle` panel non-zero on the dashboard; 5xx or slow writes; `ProvisionedThroughputExceeded`/`ThrottlingException` in logs.

**Diagnosis:** the table is on-demand (PAY_PER_REQUEST), so sustained throttling means either a hot partition or a runaway caller. Check: which access pattern? A single household hammering one PK (`HOUSEHOLD#<id>`)? A loop in a handler?

**Fix:**

1. Identify the hot key from logs (every request logs `householdId`).
2. If it's a runaway client, rate-limiting already exists per-IP and per-user (`middleware/rateLimit.ts`) — confirm it's engaged for that route.
3. On-demand scales automatically but has a ramp; for a sudden 10x, request a service quota bump or pre-warm. Persistent hot partitions are a data-model issue — file a follow-up, don't hot-patch the schema during the incident.

---

## Stripe webhooks not applying

**Symptom:** a user paid but their plan didn't change; or subscription state looks stale.

**Diagnosis:**

1. Stripe Dashboard → Developers → Webhooks → check delivery attempts + response codes to `POST /billing/webhook`.
2. **403/400 with signature error** → `STRIPE_WEBHOOK_SECRET` mismatch between Stripe and the Lambda env. The handler uses the **raw** body for signature verification (`createRawBodyHandler`); if someone reintroduced a JSON body parser on that route, every signature fails — check `handlers/billing/handler.ts`.
3. **200 but no change** → the event may have been deduped. Webhook processing is idempotent: each `event.id` is recorded once (`STRIPE_EVENT#<id>`), and a redelivery logs `stripe_event_duplicate_skipped` and skips. That's correct behavior, not a bug — verify the _first_ delivery actually applied.

**Fix:** correct the webhook secret and **resend** the event from the Stripe Dashboard (idempotency makes resends safe). For a one-off correction, the household's `planId`/subscription fields can be patched directly on its `HOUSEHOLD#<id>` / `METADATA` item.

---

## Issue a refund

**Symptom:** a customer's charge needs to be refunded — a duplicate, a
mistaken renewal, a case decided by hand from the support mailbox. See
`docs/billing.md` § Refunds for the full policy (#426): there is no self-serve
path and no stated refund window; every refund is a case-by-case decision the
operator makes.

**Fix**, from the repo root, with `STRIPE_SECRET_KEY` in the environment:

```bash
# dry run first — always safe, issues nothing
node scripts/issue-refund.mjs \
  --payment-intent pi_... --reason "customer says renewed after cancelling" \
  --issued-by "Chelsea"

# then, once you're satisfied, add --apply
node scripts/issue-refund.mjs \
  --payment-intent pi_... --reason "customer says renewed after cancelling" \
  --issued-by "Chelsea" --apply
```

Use `--charge ch_...` instead of `--payment-intent` if that's what you have,
and add `--amount 4.99` for a partial refund (omit it for the full amount). A
successful `--apply` appends to `docs/refund-log.json` — commit that file so
the refund has a durable record. If a pack of identification credits was
attached to the refunded charge, nothing un-grants them automatically; check
`docs/billing.md` § Refunds → Reconciling.

---

## Send a price-change notice

**Symptom:** a plan's price is about to change and existing subscribers need
the 14 days' notice `legal.terms.priceChanges.body` promises (#710). See
`docs/billing.md` § _Price changes_ for the full contract.

**Fix**, from `backend/`, with AWS credentials for the target environment
(`TABLE_NAME` + `SES_FROM_EMAIL`):

```bash
# dry run first — prints how many households would be notified, sends nothing
npm run notify:price-change --workspace backend -- \
  --id garden-monthly-2026-11-01 --plan garden --interval month \
  --old 4.99 --new 5.99 --effective 2026-11-01 \
  --summary "Garden monthly is moving from $4.99 to $5.99; see ADR NNNN."

# then, once you're satisfied, add --confirm
npm run notify:price-change --workspace backend -- \
  --id garden-monthly-2026-11-01 --plan garden --interval month \
  --old 4.99 --new 5.99 --effective 2026-11-01 \
  --summary "Garden monthly is moving from $4.99 to $5.99; see ADR NNNN." \
  --confirm
```

`--effective` must be at least 14 days out or the script refuses to send. A
successful `--confirm` run also appends to `docs/price-change-notices.json` —
commit that alongside the run. Re-running the same `--id` is safe: recipients
already mailed are skipped, not mailed twice.

---

## Send the email-outage notice (one time, before 2026-11-23 00:00 UTC)

**What:** the service note approved on 2026-11-19 about the 2026-09-04 to
2026-11-19 email outage, to every member of an active household with email
on. Admins of a household whose no-card trial ended in that window, and which
is not on a paid plan, also get the "reply for another 14 days" paragraph.
Code and approved text: `backend/src/services/emailOutageNotice.ts`.

**Run**, from the repository root, with production credentials. The settings
are read from the production digests Lambda, so nothing is typed by hand:

```bash
export AWS_PROFILE=family-greenhouse AWS_REGION=us-east-1 AWS_XRAY_CONTEXT_MISSING=IGNORE_ERROR
FN=family-greenhouse-digests-production
for k in TABLE_NAME COGNITO_USER_POOL_ID COGNITO_CLIENT_ID FRONTEND_URL \
         SES_FROM_EMAIL SES_CONFIGURATION_SET SES_REPLY_TO; do
  export "$k=$(aws lambda get-function-configuration --function-name "$FN" \
    --query "Environment.Variables.$k" --output text)"
done

# 1. dry run: reads only, sends nothing, writes nothing, prints counts only
npm run notify:email-outage --workspace backend --silent

# 2. send
npm run notify:email-outage --workspace backend --silent -- --confirm
```

**What to expect.** The dry run prints five lines, counts only (never an
address, a name or an id):

```text
Email outage notice (email-outage-2026-11): dry run
Households: H scanned, X left out as test households (creator not in Cognito), E with a trial that ended during the outage.
Recipients: R would be emailed, T of them with the trial paragraph.
Skipped: a email turned off, b already sent, c no address, d suppressed, e suppression status unknown.
Dry run only: nothing was emailed and nothing was written. Pass --confirm to send.
```

`--confirm` prints `Sent: N, T of them with the trial paragraph.` and the
same skip line, and exits 0. If any send failed it says how many and exits 1;
their markers were released, so running `--confirm` again mails only them.
A second `--confirm` after a clean run sends nothing and counts everyone as
`already sent`.

- **Test households** are those whose creator no longer exists in Cognito. To
  name households yourself instead, pass `--allowlist ids.txt` (one household
  id per line); the Cognito check is then skipped.
- **Cutoff:** at or after 2026-11-23 00:00 UTC the script refuses to run,
  dry run included. Pass `--late` to run anyway.
- `--confirm` refuses to start without `SES_FROM_EMAIL` or with a non-https
  `FRONTEND_URL`, so a half-configured shell cannot burn markers on dry sends.
- Replies go to the support inbox (`SES_REPLY_TO`). A reply asking for the
  extra 14 days is handled by hand; this script starts no trial. See the next
  section.

---

## Send the past-household note (one time, early January 2027)

**What:** the note approved on 2026-12-19 asking the creators of a few past
households how Family Greenhouse went. It goes only to each named
household's creator, never to other members, and never to anyone with email
turned off. Version 1 is the default; `--active <id>` gives that household
version 2 (only the first paragraph differs). Plain text, no link. Code and
approved text: `backend/src/services/pastHouseholdNote.ts`. No household id
is kept in the repository: pass them on the command line.

**Run**, from the repository root, with production credentials, using the
same environment block as the email-outage notice above (`SES_FROM_EMAIL`
and `SES_REPLY_TO` are required for `--confirm`; replies go to support):

```bash
# 1. dry run: reads only, sends nothing, writes nothing
npm run notify:past-household-note --workspace backend --silent -- \
  --household <id1> --household <id2> --household <id3> [--active <idN>]

# 2. send: the same arguments plus --confirm
npm run notify:past-household-note --workspace backend --silent -- \
  --household <id1> --household <id2> --household <id3> [--active <idN>] --confirm
```

The output has counts and a 12-character hash per named household (never an
address, a name or a raw id), with `creator`, `not_found` or
`creator_not_member` for each. Check every named household reads `creator`
before sending. A second `--confirm` sends nothing and counts everyone as
`already sent`.

---

## Restart an outage household's trial (one time, on a reply)

**What:** an admin replied to the email-outage note asking for "another 14
days of Garden". This restarts that household's no-card trial for 14 days from
now: it writes `noCardTrialStartedAt` = now and `noCardTrialEndsAt` = now + 14
days on the household METADATA row, plus a once-only marker
(`SERVICE_NOTICE#trial-restart-2026-11 / HOUSEHOLD#{id}`). It is the one
exception to "the trial is written once" (ADR 0027, amendment of 2026-11-19,
from the approval of option A). Code: `backend/src/services/outageTrialRestart.ts`.

It refuses, and writes nothing, for a household that does not exist, has no
trial, is still on its trial, has Stripe state (a subscription status or id, a
lifetime purchase or a paid plan), has App Store state or a running gift, whose
trial ended outside 2026-09-04 to 2026-11-19, or that was already restarted.
The write is cancelled if any of those fields changed after the read.

**1. Load the production settings**, from the repository root, the same way
as for the outage note:

```bash
export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"
export AWS_PROFILE=family-greenhouse AWS_REGION=us-east-1 AWS_XRAY_CONTEXT_MISSING=IGNORE_ERROR
FN=family-greenhouse-digests-production
for k in TABLE_NAME COGNITO_USER_POOL_ID COGNITO_CLIENT_ID FRONTEND_URL \
         SES_FROM_EMAIL SES_CONFIGURATION_SET SES_REPLY_TO; do
  export "$k=$(aws lambda get-function-configuration --function-name "$FN" \
    --query "Environment.Variables.$k" --output text)"
done
```

**2. Check the trial-email copy fix is live.** The digests Lambda must run
#1179 (commit `5ad1b06f`), or a household with plants from before the restart
is told on day 10 that it has none. v0.53.2 is the first release with it.

```bash
git fetch origin
SHA=$(aws lambda get-function-configuration --function-name "$FN" \
  --query "Environment.Variables.GIT_SHA" --output text)
git merge-base --is-ancestor 5ad1b06f "$SHA" && echo "copy fix is live" || echo "NOT live yet"
```

If it is not live, deploy the release that carries it before running
`--confirm`. The day-10 email is due 10 days after the restart, but deploy
first rather than count on that.

**3. Find the household id** from the address the reply came from (reads only;
the id and the address stay in your terminal):

```bash
SUB=$(aws cognito-idp list-users --user-pool-id "$COGNITO_USER_POOL_ID" \
  --filter 'email = "person@example.com"' \
  --query 'Users[0].Attributes[?Name==`sub`].Value' --output text)
aws dynamodb query --table-name "$TABLE_NAME" --index-name GSI1 \
  --key-condition-expression 'GSI1PK = :pk AND begins_with(GSI1SK, :hh)' \
  --expression-attribute-values "{\":pk\":{\"S\":\"USER#$SUB\"},\":hh\":{\"S\":\"HOUSEHOLD#\"}}" \
  --query 'Items[].householdId.S' --output text
```

If that lists more than one household, restart only the one the dry run
accepts (the others refuse).

**4. Dry run, then write:**

```bash
HH=<household id>

# dry run: reads only (GetItem and Query), writes nothing, prints dates and counts only
npm run trial:restart-outage --workspace backend --silent -- "$HH"

# write
npm run trial:restart-outage --workspace backend --silent -- "$HH" --confirm
```

**What to expect.** The dry run prints six lines, dates and counts only (never
an address, a name or an id):

```text
No-card trial restart (trial-restart-2026-11): dry run
Old trial: <start> to <end>, ended during the outage.
New trial: starts <now>, ends <now + 14 days> (the two trial dates written).
Trial emails: day 10 due from <end - 4 days>, day 14 from <end> until <end + 3 days>; 0 earlier trial-email markers.
Admins: A, R with email and trial notices on.
Dry run only: nothing was written. Pass --confirm to start the trial.
```

A refusal prints `Refused: <reason> Nothing was written.` and exits 1.
`--confirm` prints the same lines (`WRITING` in place of `dry run`), then
`Restarted: the trial runs from <start> to <end>.` and exits 0. A second
`--confirm` for the same household is refused (`already restarted once`).
The dates `--confirm` writes are taken at the moment it runs, not from the
earlier dry run.

**What happens after a restart** (checked against the code on 2026-11-19):

- **Trial emails.** The daily `trialEmails` job (`handlers/digests`, 17:30
  UTC, on in production) reads the trial as `active` again. It sends day 10
  from the first run with 4 days or fewer left, and day 14 from the first run
  after the end, up to 3 days late (`trialEmailDue`). Each goes once per admin,
  through the usual marker, consent (`prefs.email` and `prefs.trialNotices`),
  quiet hours and suppression checks. No markers are left from the outage: a
  failed send released its slot, and the trials that ended before 2026-10-29
  were never mailed. The dry run prints the marker count for the household; if
  it is not 0, that email will not be sent again.
- **What the emails say.** Facts are counted from the new start, so "plants
  added" means added since the restart. With the copy fix (#1179), a household
  that already had plants and added none is told
  "Your household has N active plants." instead of "You have not added a
  plant yet."; the day-10 "Add your first plant" lead shows only when the
  household has no active plants (or the count could not be read). The emails
  name no price.
- **In the app.** `GET /billing/me` reports the trial `active` with the new end
  date, so the dashboard and Settings → Billing show "trying Garden free until
  {date}", then the ending-soon notice in the last 3 days. The household gets
  Garden's caps and features, metered at Seedling (ADR 0027, decision 7).
- **Checkout during the restarted trial** (#1050, `checkoutTrialFor`). A
  household that starts a paid plan while the restarted trial runs adds a card
  and is first charged on the new end date, not 14 days later. Inside the last
  48 h 30 min, or after the end, checkout charges at once. A household that
  had already used a card trial (`trialConsumedAt`) is charged at once either
  way. Once it subscribes, Stripe state owns its entitlement and the trial
  emails stop for it.
- **At the end** it falls back to Seedling on the clock, with nothing deleted,
  exactly as the first time.

---

## Reminders not sending

**Symptom:** users report missing watering reminders.

**Diagnosis:** reminders run hourly via an EventBridge rule → `reminders` Lambda → SES (email) / SNS (SMS) / web push.

1. EventBridge → rule `family-greenhouse-reminders-production` → confirm it's enabled and firing.
2. `reminders` Lambda logs (CloudWatch) → did the scan run? Any errors per channel?
3. **Email silent** → SES still in sandbox, or `SES_FROM_EMAIL` unset/unverified. **SMS silent** → `SMS_NOTIFICATIONS_ENABLED` not `1`, or SNS spend limit hit. Each channel falls back to a structured log line when unconfigured — grep for it.

---

## Cost spike

**Symptom:** the monthly budget alarm emailed (80% actual or 100% forecast).

**Diagnosis:** Cost Explorer → group by service. Usual suspects: a Lambda in a retry loop (esp. `chat` → Bedrock), DynamoDB throttle-retry storm, or unexpected egress.

**Fix:** trace the runaway to a handler, fix or disable it, then confirm the dashboard normalizes. The budget is a guardrail, not a circuit breaker — it won't stop spend on its own.

---

## Lambda cold-start / latency

**Symptom:** `family-greenhouse-latency-fast-burn-production` or
`family-greenhouse-latency-slow-burn-production` in ALARM; intermittent slow first requests, `p95`
panel elevated.

**Diagnosis:** cold starts are expected at low traffic, and the burn-rate alarms are calibrated so
that the _expected_ rate of them does not page — fast fires when >72% of requests exceed 500 ms
across most of an hour, slow when >30% do across most of six hours. Replayed over the 28 days to
2026-09-13, fast fired 0 times and slow fired once. So either of these in ALARM means the share of
slow requests has moved, not that a cold start happened. The `chat` Lambda is 512MB/90s on purpose (Bedrock tool loop); others are 256MB/30s. A _sustained_ p95 climb that isn't cold starts points at a downstream dependency (DDB, Bedrock, an external API) — check X-Ray traces (trace id is on every log line).

---

## Data restore (DynamoDB PITR)

**Symptom:** data corruption or accidental deletion needing point-in-time recovery.

> ✅ **Drilled 2026-06-09** against the live table (restore to a throwaway table, validated, deleted). PITR is enabled; the procedure below works.
> **Observed RTO ≈ 3.5 min** (35-item table → ACTIVE; larger tables take longer — minutes, not seconds, even when small). **RPO ≈ 5 min** (DynamoDB PITR's restore granularity — you can lose up to ~5 min of writes).
> ⚠️ Restoring is non-destructive _if_ you restore to a NEW table (below). Never restore over the live table.

1. Confirm PITR + the restorable window:
   ```bash
   aws dynamodb describe-continuous-backups --table-name family-greenhouse-production \
     --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription.{status:PointInTimeRecoveryStatus,earliest:EarliestRestorableDateTime,latest:LatestRestorableDateTime}'
   ```
2. Restore to a **new** table (note `--billing-mode-override` so the restore inherits on-demand billing, not provisioned):
   ```bash
   aws dynamodb restore-table-to-point-in-time \
     --source-table-name family-greenhouse-production \
     --target-table-name family-greenhouse-restore-<date> \
     --use-latest-restorable-time \
     --billing-mode-override PAY_PER_REQUEST     # or --restore-date-time <ISO8601>
   aws dynamodb wait table-exists --table-name family-greenhouse-restore-<date>
   ```
3. **Validate before any cutover.** `ItemCount` metadata lags ~6h, so count for real with a scan:
   ```bash
   aws dynamodb scan --table-name family-greenhouse-restore-<date> --select COUNT --query Count
   # compare to the source; spot-check a known PK/SK (e.g. SK = METADATA rows)
   ```
4. **Cutover** (deliberate, reviewed — not mid-panic): point the Lambdas at the restored table by setting `TABLE_NAME` (the table name is the only thing they key on), **or** copy the needed items back into the live table. The GSIs are restored automatically.
5. **Clean up** the throwaway table when done: `aws dynamodb delete-table --table-name family-greenhouse-restore-<date>`.

Re-run this drill ~quarterly (it's cheap — a few cents on a tiny table).

## A member deleted the wrong plant or task

**Symptom:** "we deleted a plant by mistake" (or a task).

Since #670 a delete moves the item into the household trash for **30 days**.
Point the household at **Settings → Trash → Restore** — any member can do it,
and a plant comes back with its tasks, photos, care history, plant tag and
share link. Two refusals are expected, not bugs: a household at its plant cap
gets the same 402 as adding a plant (archive or upgrade first), and a task
whose plant is also in the trash says to restore the plant first.

Past 30 days, or after someone chose **Delete now**, the rows are gone and
only the PITR restore below can recover them (copy the needed items back; the
photos under `trash/` are gone too once purged, so a PITR recovery restores
rows whose images no longer exist). The daily purge is the digests function's
`{ "job": "trashPurge" }` run; its summary line is `trash.purge_run_complete`
with per-kind counts, alarmed through `*-digests-run-failed`.

## Restoring a household from its export

**Symptom:** "we deleted our household" / "I moved to a new account" / "send
you our export?" — the household has a JSON export (`GET /me/export`,
Settings → Account → Download full data) and wants it back.

Since #669 an admin restores it themselves: create a new household (or use an
empty one), then **Settings → Account → Restore a household from an archive**.
The preview lists what comes back and what does not before anything is written.
What to expect, none of which is a bug:

- **Only into an empty household** (no plants, tasks or spaces). A household
  with data answers `409 not_empty`; the fix is a new household, never a merge.
- **Restored:** every plant in every lifecycle state (notes, house rule, tags,
  catalog id, cutting links) and the tasks of active plants with their
  schedules. **Not restored:** photos (the export holds links, not pictures),
  spaces, care history, members (tasks for people not in the household come
  back unassigned, listed for re-inviting), billing (no plan, subscription or
  trial carries over) and every sitter, kiosk, tag, share, calendar or API
  link — issue new ones.
- **Plan cap:** more active plants than the household's plan allows is
  refused whole (`402 over_plan_limit`, nothing written). Upgrade first.
- **Interrupted restore** (`503 interrupted`): the response says exactly how
  many plants and tasks landed. Running the same restore again finishes it;
  rows have deterministic ids, so nothing is added twice. The household's
  METADATA row carries `archiveImportDigest` / `archiveImportStatus`
  (`in_progress` until every row is in, then `complete`).
- **Audit:** every commit that wrote logs one `archive.imported` line with
  `metadata.outcome` (`complete`, `plan_limit`, `write_failed`), the counts
  and the archive digest — never the file or a note.

- **Format versions.** Exports are version 2 since #669: version 1 plus a
  per-household `manifest` (counts and one SHA-256 per plant and task). The
  restore reads both. A version 2 file is checked against its manifest before
  anything is written; `400 manifest_mismatch` means the file is cut short or
  was edited (the response gives plant and task counts only, never content).
  Have them download a fresh export. A version 1 file has no manifest, so
  the preview says its completeness could not be checked; it is otherwise
  restored the same. A restore begun from a version 1 file cannot be finished
  from a version 2 file of the same household (a different archive:
  `409 other_archive`); finish it with the file it started from.

A newer export version than the deployed build reads is refused by name
(`400 unsupported_version`); that resolves itself once the newer build ships.

## Reset a user's two-step verification

Someone lost their authenticator app and the setup key (#671). There are no
recovery codes yet, so this is the way back in, and it is an account-takeover
path: verify first, act second.

1. **Verify.** The request must come from the account's own email address, and
   the requester must then complete a password reset (`Forgot your password?`)
   — proving they control that inbox _now_, not only that they know the
   address. A request that cannot do both is refused.
2. **Reset.** Turn the software-token factor off for that user (the Cognito
   username is the `sub`, not the email):

```sh
aws cognito-idp admin-set-user-mfa-preference \
  --user-pool-id <pool id> \
  --username <sub> \
  --software-token-mfa-settings Enabled=false,PreferredMfa=false
```

3. **Confirm** with `aws cognito-idp admin-get-user --user-pool-id <pool id>
--username <sub>`: `UserMFASettingList` no longer lists
   `SOFTWARE_TOKEN_MFA`. Reply that they can sign in with their password and
   set up a new authenticator under Settings → Security.

## A parent withdrew consent, or asks to restore it

App-store age assurance (backend `services/appConsent.ts`). When a parent or
guardian withdraws consent for a minor's use of the iPhone app, Apple stops
the app launching on that device and sends `RESCIND_CONSENT` to
`/billing/app-store/notifications` (handled even while purchases are off).
If the minor's account had registered that app download, every membership of
the account is marked `appConsentRevokedAt` and a `USER#<sub> / APP_CONSENT`
row is written: the account reaches no household and cannot create or join
one (`APP_CONSENT_REVOKED`). The log line is `app_consent_rescinded` with the
number of accounts reached, never an identifier.

Apple sends nothing when consent is given again, so restoring access is a
support action. Verify first: the request must come from the parent or
guardian, by email, and say they have re-approved the app in Apple's Family
Sharing settings. Then, with the account's Cognito `sub`, run
`restoreAppConsent('<sub>')` from `services/appConsent.ts` (one-off script
against production, same pattern as the other runbook scripts), which deletes
the consent row and clears the membership marks. A parent who instead wants
the account deleted: delete it as for any deletion request; the app
transaction link is in the account's own partition and goes with it.

## Re-key credentials still stored in plaintext (#450)

**Symptom:** the table still holds a sitter link, kiosk link, caretaker seat,
plant tag or cutting share under its plaintext token (a row keyed
`PLANTTAG#<64 hex>` that carries a `token` attribute, or `SHARE#<32 hex>` with
`code`). Every one of them was minted before that surface was hashed; nothing
new is written this way.

**What already happens without you:** a legacy credential is moved to its
hashed key by the first request that uses it, in one transaction
(`upgradeLegacyRow`), and the person's link, label or display is unchanged.
Each move writes one `credential.lazy_upgrade` line (surface and outcome only,
never a token). Sitter, caretaker and share rows also age out on their own TTL.
What is left is what nobody has used since: mostly plant tags and kiosk links,
which never expire.

**Fix**, from `backend/`, with AWS credentials for the target environment.
Deploy first: the code before #811 reads tags and shares only by the plaintext
key, so re-keying under it would stop every printed label from scanning.

```bash
# dry run first: reads only, prints how many legacy rows each surface has and
# which rows it will skip (and why). Never prints a token.
TABLE_NAME=family-greenhouse-production npm run backfill:token-hashes --workspace backend

# a batch at a time (at most 25 rows per surface per run); run it again for the
# next 25. A moved row is no longer legacy, so every run is new work.
TABLE_NAME=family-greenhouse-production npm run backfill:token-hashes --workspace backend -- --limit 25 --confirm

# or all of it
TABLE_NAME=family-greenhouse-production npm run backfill:token-hashes --workspace backend -- --confirm
```

It is safe to re-run. A row a live request changed or moved while the script was
running is left alone and counted as `raced`; the exit status is 2 when any row
raced, so re-run until it exits 0. It is done when the dry run reports
`0 legacy row(s)` for every surface.

**Rollback:** rolling back only the upgrade-on-use change (to the release that
first hashed tags and shares) is harmless: that code reads both generations, and
a moved row is just a hashed row. Rolling back further is what strands
credentials: a credential minted or moved after #811 deploys is stored hashed,
and the release before #811 cannot read a hashed tag or share. If production is
rolled back to before #811, those labels and links stop resolving until it is
redeployed. Sitter, kiosk and caretaker links are unaffected (main hashed them
already). There is nothing to undo in the table.

---

## Post-deploy test fixtures in production data

**Symptom:** a count of households, members, or plants that does not match what
the product actually has. On 2026-09-04 the production table held 38 households
against two registered users; 35 were named "Smoke Test Household" and belonged
to Cognito accounts that no longer existed. They also kept accruing rows — each
one collected a `PEST_CHECK#<date>` marker every day the background job ran.

**Cause:** `frontend/tests/e2e/post-deploy-smoke.spec.ts` creates a household
through the real API on every production deploy, and its teardown cannot run
when the job is skipped, the run is cancelled, or the runner dies.

**Now in place:** fixture rows carry `isTestFixture: true` at creation
(`TEST_FIXTURE` in `post-deploy-smoke-support.ts`), and the
`sweep-test-fixtures` job in `cd-production.yml` clears marked debris older than
three hours on every deploy, whatever happened to the smoke job.

**To check or clean up by hand** — the script is a dry run unless `--apply` is
passed, so the first command is always safe:

```bash
# What is in there, marked. Reads only.
node scripts/sweep-test-fixtures.mjs --table family-greenhouse-production

# Delete marked fixtures older than 3h.
node scripts/sweep-test-fixtures.mjs --table family-greenhouse-production --apply

# Pre-marker debris. Proposed on evidence — every member's Cognito user gone
# from the pool — never on the household's name. REVIEW THE DRY RUN FIRST.
node scripts/sweep-test-fixtures.mjs --table family-greenhouse-production \
  --include-legacy --user-pool-id <production-user-pool-id>
node scripts/sweep-test-fixtures.mjs --table family-greenhouse-production \
  --include-legacy --user-pool-id <production-user-pool-id> --apply
```

A household holding a member who is not a fixture user is always skipped and
reported, never deleted. `--max-deletes` (default 500) refuses a plan larger
than expected. If a plan proposes something that looks real, stop and read it —
the restore path above is PITR, and it is much cheaper to not delete.

**To count households honestly** while fixtures may still be present:

```bash
aws dynamodb scan --table-name family-greenhouse-production \
  --filter-expression 'entityType = :t AND attribute_not_exists(isTestFixture)' \
  --expression-attribute-values '{":t":{"S":"Household"}}' \
  --select COUNT --query Count
```

## Strip location metadata from stored photos

**Symptom:** a stored plant photo may carry the phone's GPS position. That's
usually the household's home. Before #849, a member upload fell back to the
original file when the browser's canvas resize failed, and the caretaker page
uploaded every photo as picked. Nothing on the server re-encodes a photo. The
object in S3 is the bytes the client sent, and `/plants/*` on CloudFront serves
them to anyone who has the URL, with no signature and no expiry.

**Measure first.** Don't copy photos to a laptop to look at them. The backfill's
dry run is the census. It reads each version in memory and prints counts and
short refs only, never a key, a coordinate or a place name. Run it from AWS
CloudShell in us-east-1 so the bytes stay inside AWS:

```bash
git clone https://github.com/ChelseaKR/family-greenhouse.git && cd family-greenhouse && npm ci
IMAGES_BUCKET="$(aws s3api list-buckets --query "Buckets[?starts_with(Name,'family-greenhouse-images-production-')].Name | [0]" --output text)"
export IMAGES_BUCKET
npm run backfill:photo-metadata --workspace backend            # dry run: reads only
```

The 2026-09-18 census found no GPS, XMP, IPTC place fields or trailing images
in any stored photo, and no old versions. The JPEGs it found carry only the
ColorSpace-and-dimensions EXIF that Safari's canvas encoder writes.

**Fix:** once the release carrying #849 is deployed, run it for real:

```bash
npm run backfill:photo-metadata --workspace backend -- --confirm
# and, only if you want the originals gone before the 30-day lifecycle rule:
npm run backfill:photo-metadata --workspace backend -- --confirm --delete-old-versions
aws cloudfront create-invalidation --distribution-id "$(terraform -chdir=infrastructure output -raw cloudfront_distribution_id)" --paths '/plants/*'
```

- **Old versions.** The bucket is versioned, so `--confirm` alone leaves each
  original behind as a noncurrent version. CloudFront can't serve one: the
  grant is `s3:GetObject` only, and the cache policy forwards no query string.
  The `expire-noncurrent-versions` rule deletes it after 30 days.
  `--delete-old-versions` deletes it now, and that can't be undone.
- **The CDN.** A rewritten photo keeps its key, so the edge can serve the old
  bytes until it's invalidated. Sitter photos are stored with a one-year
  `Cache-Control`.
- **Caches the backfill can't reach.** Browsers, the app's service-worker
  `images` cache (100 entries, 30 days) and email clients that loaded a digest
  thumbnail keep whatever they fetched. Only moving each photo to a new key and
  deleting the old one would break those copies, and that means rewriting every
  DynamoDB row that holds the URL.
- **Exit status 2** means something raced a live request or couldn't be
  parsed. Read the listed refs and run it again. A raced photo is never
  overwritten or brought back.
- **Re-run it** once the native app builds from before #849 are out of use.
  An installed build uploads with the code it shipped with.
