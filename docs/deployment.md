# Deployment

How to take the app from "passing CI" to "running on AWS at family-greenhouse.example.com." Pair this with [`production-checklist.md`](production-checklist.md) which lists the items that need provisioning.

## Topology

```
Route 53 ── CloudFront ┬─ S3 (static frontend bundle)
                       └─ API Gateway ── Lambda(s) ─┬─ DynamoDB (single table)
                                                    ├─ Cognito user pool
                                                    ├─ S3 (plant images bucket)
                                                    ├─ SES (transactional email)
                                                    ├─ SNS (transactional SMS)
                                                    └─ Stripe (billing webhooks come back inbound)

EventBridge cron ── runReminders Lambda ── SES + SNS + Web Push
```

Both environments use the root `infrastructure/` configuration with separate
`environments/{staging,production}/terraform.tfvars` files and separate remote
state keys (`staging/terraform.tfstate` versus the production backend default).
Shared modules live under `infrastructure/modules/`.

## Prerequisites

- AWS account with admin or scoped IAM (CloudFormation, IAM, Lambda, API Gateway, DDB, Cognito, SES, SNS, S3, CloudFront, Route 53)
- Domain name in Route 53 (or external NS pointed at AWS)
- Terraform 1.5+
- AWS CLI authenticated (`aws sso login` or static creds — OIDC for CI is best, see below)
- A Stripe account for payment activity. `isPaymentActivityAllowed` requires
  both `commercialHoldActive: false` in `commercial-status.json` and
  `PAYMENTS_ENABLED` equal to the exact string `"1"`; billing stays inert while
  its keys and price IDs are blank, whatever those two say. `webSalesPaused` in
  the same file stops new website Checkouts only
- A Sentry project (optional but recommended)
- An SES verified domain identity (out-of-sandbox)

## One-time bootstrap

Terraform needs a state backend before it can manage anything. Create it manually once per AWS account:

```bash
# An S3 bucket for state
aws s3api create-bucket --bucket family-greenhouse-tf-state --region us-east-1
aws s3api put-bucket-versioning --bucket family-greenhouse-tf-state \
  --versioning-configuration Status=Enabled

# A DynamoDB table for state locking
aws dynamodb create-table \
  --table-name family-greenhouse-tf-locks \
  --attribute-definitions AttributeName=LockID,AttributeType=S \
  --key-schema AttributeName=LockID,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST
```

`infrastructure/backend.tf` already references these names; if you rename, update there too.

## Environment variables / secrets

The Lambdas read everything from environment variables that Terraform sets at deploy time. Here's the full set:

### Required (deployment fails without these)

| Variable               | Source             | Notes                                        |
| ---------------------- | ------------------ | -------------------------------------------- |
| `AWS_REGION`           | Terraform          | E.g. `us-east-1`                             |
| `STAGE`                | Terraform          | `staging` or `production`                    |
| `TABLE_NAME`           | Terraform output   | DDB table name                               |
| `COGNITO_USER_POOL_ID` | Terraform output   |                                              |
| `COGNITO_CLIENT_ID`    | Terraform output   |                                              |
| `IMAGES_BUCKET`        | Terraform output   |                                              |
| `ALLOWED_ORIGIN`       | Terraform variable | e.g. `https://family-greenhouse.example.com` |
| `FRONTEND_URL`         | Terraform variable | Used for invite + checkout return URLs       |

### Optional but recommended

| Variable                    | Effect                                       |
| --------------------------- | -------------------------------------------- |
| `SENTRY_DSN`                | Backend Sentry. No-op without it.            |
| `SENTRY_TRACES_SAMPLE_RATE` | Default `0.1`                                |
| `GIT_SHA`                   | Release correlation in logs and Sentry       |
| `POSTHOG_KEY`               | Optional confirmed-conversion vendor fan-out |
| `LOG_LEVEL`                 | `info` default; `debug` if you need verbose  |

### Notification channels

| Variable                     | Channel                                                  |
| ---------------------------- | -------------------------------------------------------- |
| `WEB_PUSH_VAPID_PUBLIC_KEY`  | Browser push                                             |
| `WEB_PUSH_VAPID_PRIVATE_KEY` | Browser push                                             |
| `WEB_PUSH_VAPID_SUBJECT`     | mailto: address embedded in push messages                |
| `SES_FROM_EMAIL`             | Email reminders. Domain must be SES-verified.            |
| `SMS_NOTIFICATIONS_ENABLED`  | `1` to actually send SMS via SNS (paid). Off by default. |

### Plant identification (optional)

| Variable                  | Effect                                                                                                                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLANT_ID_API_KEY`        | Real Plant.id calls. Demo without it.                                                                                                                                                          |
| `PLANT_ID_USD_PER_CREDIT` | USD accounted per credit on the `plant_id_identify` log line — cost accounting only, never gating. Default `0.0585` (€0.05 × 1.17). Not yet a Terraform variable, so the default is what runs. |

### AI inference cost caps

Per-household, per-UTC-month ceilings on the paid AI calls. Each is a Terraform variable of the same name in lower case, declared in `infrastructure/variables.tf` and set per environment in `environments/{staging,production}/terraform.tfvars`. Blank means "use the code default", which is exactly what ran before the variables existed, so an all-blank deploy changes nothing.

| Variable                                                                                                                             | Guard                                                         | Blank means                           | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IDENTIFY_METERING_ENABLED`                                                                                                          | `services/identifyBudget.ts` — 1 / 30 / 100 per month by plan | track only, never block               | `1` enforces. **Production sets `1`; staging and the code default only track.**                                                                                                                                                                                                                                                                                                                                                                     |
| `LEAF_HEALTH_MONTHLY_CAP`                                                                                                            | `services/leafHealthBudget.ts`                                | `200`, every tier                     | Applies to every tier without a per-tier value. `0` = unlimited.                                                                                                                                                                                                                                                                                                                                                                                    |
| `LEAF_HEALTH_MONTHLY_CAP_SEEDLING` / `_GARDEN` / `_GREENHOUSE`                                                                       | same                                                          | inherit the flat cap                  | Setting any one makes the guard tier-aware, which adds one household read per check (the read identify already makes). `0` = unlimited for that tier.                                                                                                                                                                                                                                                                                               |
| `CHAT_BUDGET_INPUT_TOKENS` / `CHAT_BUDGET_OUTPUT_TOKENS`                                                                             | `services/chat/budget.ts`                                     | `250000` / `50000`, every tier        | Applies to every tier without a per-tier value. `0` is **not** unlimited — it blocks every turn — so leave blank rather than zero.                                                                                                                                                                                                                                                                                                                  |
| `CHAT_BUDGET_INPUT_TOKENS_SEEDLING` / `_GARDEN` / `_GREENHOUSE` and `CHAT_BUDGET_OUTPUT_TOKENS_SEEDLING` / `_GARDEN` / `_GREENHOUSE` | same                                                          | inherit the flat cap for that counter | Setting any one makes the guard tier-aware. A turn already reads the plan for its Garden-and-up gate, so no extra read there; `GET /chat/budget` gains one. `0` is a zero budget here too. **Production sets Seedling to 25% (62500 / 12500)**; a Seedling turn is refused with a 402 before the budget is reserved, so for a Seedling household that is a floor under the gate. A household on the no-card Garden trial spends against it (below). |

All three guards reserve through a conditional DynamoDB `ADD` before the paid call, so concurrent requests cannot overshoot a cap. Caps are read per request (the flat chat pair once per cold start): a tfvars change takes effect on the next apply with no code deploy, and a household already past a newly lowered cap is blocked until the month rolls over — nothing already counted is revoked or clamped, and a chat turn in flight still reconciles its actual usage — so lower caps on the 1st.

**The no-card Garden trial ([ADR 0027](adr/0027-no-card-garden-trial.md)).** A household on it has Garden's features and caps but is metered at **Seedling's** values in all three guards above (`getMeteredPlanId` in `backend/src/models/plans.ts`). Production's Seedling values (1 identification, 20 leaf-health checks, 62,500 / 12,500 chat tokens a month) are therefore live spend for every running trial, not only a floor under the chat gate. Changing a Seedling value changes what a trial household may spend. The worst-case cost of one trial is worked in `evals/UNIT-ECONOMICS.md` §4a.

### Billing

| Variable                                             | Effect                                                                                                                                                                                                                                                         |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STRIPE_SECRET_KEY`                                  | Stripe API key (`sk_live_...` or `sk_test_...`)                                                                                                                                                                                                                |
| `STRIPE_WEBHOOK_SECRET`                              | Set on the webhook handler Lambda only                                                                                                                                                                                                                         |
| `STRIPE_PRICE_ID_GARDEN_299` / `_GARDEN_ANNUAL_2499` | Price IDs for Garden at $2.99 a month / $24.99 a year (ADR 0042). `STRIPE_PRICE_ID_GARDEN` and `_GARDEN_ANNUAL` are the LEGACY $4.99 / $39.99 prices, kept for renewals only.                                                                                  |
| `STRIPE_PRICE_ID_GREENHOUSE`                         | Price ID for the $9.99 plan                                                                                                                                                                                                                                    |
| `STRIPE_PRICE_ID_IDENTIFY_TOP_UP`                    | One-time price ID for the 20-identification top-up pack ($1.99, ADR 0019). Blank = not for sale; checkout answers 400 `TOP_UP_NOT_CONFIGURED`. Terraform `stripe_price_id_identify_top_up`.                                                                    |
| `STRIPE_PRICE_ID_GIFT_GARDEN_MONTH`                  | One-time price ID for ONE gift month of Garden ($2.99 — the monthly price; ADR 0028), charged with `quantity` = months. Blank = Garden cannot be given; checkout answers 400 `GIFT_NOT_CONFIGURED`. Terraform `stripe_price_id_gift_garden_month`.             |
| `STRIPE_PRICE_ID_GIFT_GREENHOUSE_MONTH`              | One-time price ID for ONE gift month of Greenhouse ($9.99 — the monthly price; ADR 0028), charged with `quantity` = months. Blank = Greenhouse cannot be given; checkout answers 400 `GIFT_NOT_CONFIGURED`. Terraform `stripe_price_id_gift_greenhouse_month`. |

Use AWS Secrets Manager or SSM Parameter Store for any of these that look like secrets — Terraform pulls them in via `data` blocks rather than hardcoding.

## Frontend build-time variables

`Vite` reads `VITE_*` env vars at build time. CI sets these in the GitHub Actions workflow before running `npm --workspace frontend run build`:

```
VITE_API_URL=https://api.family-greenhouse.example.com
VITE_VAPID_PUBLIC_KEY=BPp7...   # same value as backend WEB_PUSH_VAPID_PUBLIC_KEY
VITE_SENTRY_DSN=https://...@sentry.io/...
VITE_GIT_SHA=$GITHUB_SHA
```

After build, sync `frontend/dist/` to the static S3 bucket and invalidate CloudFront:

```bash
aws s3 sync frontend/dist/ s3://family-greenhouse-frontend-prod/ --delete
aws cloudfront create-invalidation --distribution-id E... --paths '/*'
```

The CD workflows in `.github/workflows/` do this for you.

## Cognito user pool setup

Terraform creates the user pool, but the _attribute schema_ matters and is hard to migrate after the fact. Make sure the pool has these custom attributes set as **Mutable**, **String**:

- `custom:household_id`
- `custom:household_role`

The Lambda role needs `cognito-idp:AdminUpdateUserAttributes` and
`cognito-idp:AdminDeleteUser` on the user-pool ARN. The former keeps household
claims current; the latter is required for self-service `DELETE /me` to finish
erasing the Cognito identity instead of returning 500 after deleting
application data.

For SES email sending in confirmation emails, point the user pool's email config at SES (not Cognito's default service) — the default has a 50/day cap.

## DynamoDB

A single table named whatever `TABLE_NAME` resolves to (e.g. `FamilyGreenhouse-prod`). Keys:

- `PK` (String), `SK` (String) — base table
- GSI1: `GSI1PK` (String), `GSI1SK` (String)
- GSI2: `GSI2PK` (String), `GSI2SK` (String)
- TTL attribute: `ttl` (Number)
- PITR: enabled
- On-demand billing for variable load

See [`architecture.md`](architecture.md) for the access-pattern map.

## API Gateway

REST API with a Cognito user-pool authorizer attached to every protected route. Exceptions (no auth):

- `POST /auth/*` (everything in the auth flow)
- `GET /billing/plans`
- `POST /billing/webhook` (Stripe-signature verified instead)

The webhook route needs to be configured for **raw body** so Stripe's signature check passes — API Gateway can be set to pass through binary, or you preserve `event.body` as a string and parse it yourself. The handler in `handlers/billing/handler.ts` does the latter.

## CI/CD

The deployment-relevant workflows in `.github/workflows/` (the security and
availability ones are covered elsewhere; the count is deliberately not stated
here, because a hand-maintained count in prose goes stale — this list said "two"
while naming three):

- `ci.yml` — runs on every PR + push to `main`: lint, typecheck, test, build
- `cd-staging.yml` — manual staging deploy (`workflow_dispatch`)
- `cd-production.yml` — version tag (`v*`) or manual dispatch deploys to production
- `release-record.yml` — weekly and on every `v*` tag: asserts each deployed tag
  left a GitHub Release behind it (`docs/release-record-gap.md`)
- `indexnow.yml` — manual only: submits the live sitemap to IndexNow
  ([below](#search-engine-submission-indexnow))

Use OIDC federated identity from GitHub to AWS instead of static keys:

```yaml
permissions:
  id-token: write
  contents: read

- uses: aws-actions/configure-aws-credentials@v4
  with:
    role-to-assume: arn:aws:iam::123456789012:role/github-deploy-prod
    aws-region: us-east-1
```

Configure the IAM role with a trust policy bound to your repo + branch.

## Deploy steps (high level)

Use the staging workflow from a merged `main` commit:

```bash
gh workflow run cd-staging.yml --ref main
gh run watch <run-id> --exit-status
```

The workflow runs Terraform from `infrastructure/` with the staging tfvars and
isolated state key, then deploys the backend and frontend and runs the deployed
Playwright smoke. Staging currently has no automatic rollback, so do not
promote a failed or incomplete run.

After Terraform completes, build + deploy the application bundles. CI does this automatically:

```bash
# Backend bundle (esbuild → /backend/dist/)
npm --workspace backend run build

# Frontend bundle (vite → /frontend/dist/)
npm --workspace frontend run build

# Push backend artifacts: the CD workflow publishes each esbuild bundle to its
# unqualified Lambda function and archives the published zip for rollback.
# Push frontend artifacts: aws s3 sync as shown above
```

## Promotion

**If the Terms of Service changed since the last release,** run
`node scripts/check-terms-effective-date.mjs --fill` in the release PR after
writing its `## [x.y.z] - YYYY-MM-DD` CHANGELOG heading. It sets the Terms
effective date to that release date. `cd-production.yml` runs the same script
with `--release` and refuses a tag whose Terms date is unset (`UNRELEASED`) or
is not a CHANGELOG release date (#593).

Staging → production uses an approval gate in `cd-production.yml`. Tag a release:

```bash
git tag -s v1.2.3 -m 'v1.2.3'
git push origin v1.2.3
```

The workflow pauses once, at the `terraform` job, for a reviewer on the
`production` environment. That one approval authorizes the whole release:
Terraform apply, then the backend deploy, then the frontend deploy, in that order
with no further pause. Rejecting it fails `terraform`, and every job that changes
production is skipped.

`terraform` is the only job that declares `environment: production`, and
`scripts/production-approval-gate.test.mjs` pins that. Two things follow:

- **Re-running a failed deploy job does not ask again.** "Re-run failed jobs" after
  a failed `deploy-backend` or `deploy-frontend` runs on the original approval,
  because `terraform` already succeeded and is not re-run. "Re-run all jobs" or a
  new tag does ask again.
- **The `production` deployment row turns green when Terraform finishes**, before
  the backend or frontend ships, so that row does not mean the release is live.
  Check the run itself. `scripts/check-deploy-staleness.mjs` reads the commit in the
  live service worker for this reason, and reports a mismatch as half-applied.

**A `v*` tag is a deployment, not a bookmark.** `cd-production.yml` triggers on
`push: tags: ['v*']`, so pushing the tag is the act that ships to production and
to real paying customers. There is no separate "deploy" command to decide on
afterwards.

**Publishing the GitHub Release is part of the procedure, not an optional
flourish.** `RELEASE-AND-VERSIONING-STANDARD.md` §4 step 7 and §6 require it,
carrying the SBOM, the provenance attestation, and the tag's `CHANGELOG.md`
section as its notes. Nothing automates it, so it is done by hand after the
deploy succeeds:

```bash
gh release create v1.2.3 --title 'v1.2.3' --notes-file <the CHANGELOG section>
```

This step was skipped for 38 of the 46 tags cut before 2026-09-06;
[docs/release-record-gap.md](release-record-gap.md) is the measurement and
`.github/workflows/release-record.yml` is what stops the gap growing further.

## Rolling back

Production has no Lambda aliases or traffic split. Before changing code, the
workflow downloads the latest published package for every function and stores
it in the rollback bucket. A failed deploy or smoke re-publishes those packages
to the unqualified functions. Because functions update sequentially, a brief
mixed-handler window is possible during deployment.

For DynamoDB, PITR gives 35-day recovery. Restoring is a destructive operation against the live table — coordinate downtime first.

For frontend, the production workflow snapshots the complete live bucket
before sync and restores it plus a CloudFront invalidation when deploy/smoke
fails. That run-scoped snapshot is purged after a successful smoke or verified
rollback; a later manual rollback therefore needs a retained build artifact or
careful S3-version restoration.

Rolling back to 0.55.2 or earlier turns website sales back on, even while
`webSalesPaused` is `true`. See "Pausing and reopening website sales" in
[COMMERCIAL-STATUS.md](COMMERCIAL-STATUS.md).

The automatic rollback also restores the pre-deploy Cognito registration
policy. It does not generically reverse other Terraform changes. The plan runs
after the approval, inside the `terraform` job, and applies straight away, so
run the plan locally before approving a release that changes infrastructure, and
use a targeted follow-up plan if infrastructure—not application code—must be
reverted.

## Superseded frontend assets

The asset sync never uses `--delete`, so a tab left open across a release can
still load the previous build's lazy chunks. The `prune-frontend-assets` job
in `cd-production.yml` removes them later, with
`scripts/prune-frontend-assets.mjs`. It deletes a key only when it is a
content-hashed `assets/<name>-<hash>.<ext>` file, absent from the build just
deployed, and last modified more than seven days ago.

The job runs only after the post-deploy smoke has passed, and nothing that can
roll production back reads it. Before 0.38.2 the prune was a step inside
`deploy-frontend`. On v0.38.1 it refused a correct backlog of 1,202 assets
(the seven builds v0.31.0 to v0.37.0, all at least 13 days old), which failed
the frontend deploy and rolled back a release that was fine.

### Asset prune refused

A refusal deletes nothing, fails the `prune-frontend-assets` job and `notify`,
and leaves the release live. It refuses when the build is empty, when any of
the build's hashed assets is missing from the bucket (the wrong bucket, the
wrong prefix, or an incomplete listing), or when the prune would remove more
than 20 builds' worth of assets.

To investigate, run the same plan read-only against the live bucket, using
the `frontend-dist-<tag>` artifact of the deploy run:

```bash
gh run download <run-id> -R ChelseaKR/family-greenhouse -n frontend-dist-<tag> -D /tmp/fg-dist
aws s3api list-objects-v2 --bucket <frontend-bucket> \
  --query 'Contents[].[Key,LastModified]' --output text > /tmp/fg-objects.tsv
node scripts/prune-frontend-assets.mjs --dist /tmp/fg-dist --listing /tmp/fg-objects.tsv
```

The output names every key it would delete, or every reason it refused. If
the list is right, the owner can delete it with
`--bucket <frontend-bucket> --apply` in place of `--listing`, or wait for the
next release, which runs the same plan. A refusal that says the build's assets
are missing from the bucket is never safe to override: find out which build
production is serving first.

## Health checks

After every deploy, run the smoke test:

```bash
curl -fsSL https://api.family-greenhouse.example.com/health
# {"status":"ok"}
```

The manually triggered staging workflow and every production deploy run a
focused deployed Playwright smoke. The production suite creates unique
disposable Cognito users,
verifies public signup reaches the confirmation-ready state, exercises the
authenticated critical path with a separate confirmed fixture, and verifies a
repository PNG traverses the live plant-create, S3 presign/PUT, confirm, and
rendered-image path. Teardown uses the real account-erasure endpoint to remove
S3 photos before its Cognito/DynamoDB administrative fallback, then
independently purges and verifies every Version/DeleteMarker for only the exact
object URL issued to that disposable fixture.

## Search-engine submission (IndexNow)

After a production deploy passes its post-deploy smoke, `cd-production.yml`'s
`indexnow` job sends every `<loc>` in the live `sitemap.xml` to
`api.indexnow.org`, which passes it on to Bing, Yandex, Seznam, Naver and the
other IndexNow engines (`scripts/indexnow-submit.mjs`). Google does not use
IndexNow; Search Console is done by hand.

- **The key** is the one 32-hex-character `.txt` file in `frontend/public/`,
  containing exactly its own name. Vite copies it to the site root, and the
  CloudFront router serves it as a file (it leaves alone any path whose last
  segment has a dot). The script will not submit unless the live copy matches.
- **It cannot hurt a release.** It runs only when smoke passed. No job `needs`
  it, so it cannot trigger or block `rollback`. It has a read-only token, no AWS
  role and a 5-minute timeout, and it is `continue-on-error`, so a refusal shows
  as a failed job on a green run. The job summary gives the outcome, the HTTP
  status and the URL count. `scripts/indexnow-submit.test.mjs` asserts the job
  graph.
- **By hand:** `gh workflow run indexnow.yml --ref main`, or add
  `-f dry_run=true` to check the key file and sitemap without submitting. The
  release that first carries the key file also carries the job, so it submits on
  its own; the manual run is for confirming that, or for resubmitting without
  cutting a release. A first answer of `202` (key validation pending) counts as
  accepted.
- **Rotating the key** means replacing the file, not adding a second one (the
  script refuses two), then releasing.

## Costs roughly

For ~100 households, ~10k plants, ~50k reminders/month:

- Lambda + API Gateway: ~$1/mo
- DynamoDB on-demand: ~$2/mo
- S3 + CloudFront: ~$3/mo (mostly bandwidth)
- Cognito: free up to 50k MAUs
- SES: ~$0.10/1000 emails
- SNS SMS: ~$0.0075/SMS in US (this is the expensive one — most cost will come here if SMS reminders take off)

Sentry and Stripe costs are vendor-dependent. Plant.id's is not: it is prepaid,
pay-as-you-go, one credit per identification call, priced in EUR only
(<https://www.kindwise.com/pricing>, read 2026-09-02):

| Tier | Credits   | € / credit | Minimum purchase |
| ---- | --------- | ---------- | ---------------- |
| A    | 1,000     | €0.05      | €50              |
| B    | 10,000    | €0.03      | €300             |
| C    | 50,000    | €0.02      | €1,000           |
| D    | 200,000   | €0.015     | €3,000           |
| E    | 800,000   | €0.012     | €9,600           |
| F    | 1,500,000 | €0.01      | €15,000          |

100 free credits on registration. "Purchased credits are valid for 3 months
(this does not apply to purchases under 30 000 credits)" — so a Tier A or B
purchase does not expire. At our volume we are Tier A: **€0.05 ≈ $0.0585 per
identification** at the 1.17 USD/EUR assumed in
`backend/src/config/upstreamCosts.ts`. That is the number the plan allowances
(1 / 30 / 100 identifications a month) are priced against, and it is why the
annual and lifetime plans were withdrawn from sale — see
[ADR 0012](adr/0012-plant-id-unit-cost-withdraws-annual-and-lifetime.md) and
[`evals/UNIT-ECONOMICS.md`](../evals/UNIT-ECONOMICS.md).
