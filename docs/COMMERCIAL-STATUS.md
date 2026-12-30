# Commercial status

**Paid-activity hold effective:** July 14, 2026
**Free registration reopened:** July 19, 2026
**Paid-activity hold lifted:** September 1, 2026 — `commercialHoldActive: false` in `commercial-status.json` (PR #369)
**Production payment gate opened:** September 2, 2026 — `payments_enabled = "1"` in the production tfvars (PR #377, release 0.23.3)
**Annual and lifetime withdrawn from sale:** September 2, 2026 — [ADR 0012](adr/0012-plant-id-unit-cost-withdraws-annual-and-lifetime.md); `withdrawnIntervals` in `backend/src/models/plans.ts`
**Website sales paused:** from the first release that ships `webSalesPaused: true` in `commercial-status.json`. The owner's cutoff is December 31, 2026: nothing new is sold on the website after that day. No code waits for the date, so new checkouts stop with the production deploy, and any release cut from `main` before the cutoff stops them early. `CHANGELOG.md` names the release
**Status:** Free accounts open; nothing new sold on the website. Existing subscriptions, the billing portal and Apple In-App Purchase are not affected. The rest of this section describes web sales as they work when they are open

Family Greenhouse accepts free Seedling accounts for one home, any number of
people and up to 8 plants; no credit card is required. Paid Garden and Greenhouse
plans are sold on the hosted web app through Stripe Checkout as **monthly
subscriptions**, with free trials that never stack: a household on its
no-card trial (below) that subscribes is first charged when that trial ends; one
that never had it gets a 14-day trial on its first subscription; the trial is
once per household (`trialConsumedAt` survives cancellation, so a household that
resubscribes is charged at once; see `checkoutTrialFor` in
`backend/src/models/checkoutTrial.ts`), and a household admin manages
the plan from Settings → Billing via the Stripe customer portal. Stripe Checkout
is never offered inside the mobile apps; the iPhone app sells plans through Apple
In-App Purchase ([ADR 0041](adr/0041-apple-in-app-purchase-in-the-iphone-app.md)).

Every **new** household also starts a 14-day Garden trial that needs no card
([ADR 0027](adr/0027-no-card-garden-trial.md)). It is app-side entitlement only:
no Stripe object is created, nothing is charged, and when the 14 days end the
household is on Seedling again with nothing deleted. It is one per account, it is
never granted to a household that already existed, and it is never applied to a
household with any Stripe subscription state.

Gift subscriptions ([ADR 0028](adr/0028-gift-subscriptions.md), proposed
2026-09-13) let a signed-in member pay once, on their own card, for 1–12 months of
Garden or Greenhouse for another household, at the monthly price times the months
with no discount; the recipient's admin redeems a code and the gift ends on the
clock. **Nothing is for sale on that path until the owner creates the two
one-time Stripe prices** (`stripe_price_id_gift_garden_month`,
`stripe_price_id_gift_greenhouse_month`) and attests them; until then
`POST /billing/gift/checkout` answers 400 `GIFT_NOT_CONFIGURED`.

Garden annual, Greenhouse annual, and the one-time Garden Lifetime purchase were
withdrawn from sale on 2026-09-02 by [ADR 0012](adr/0012-plant-id-unit-cost-withdraws-annual-and-lifetime.md):
at the verified Plant.id per-identification cost, each of those cadences earns
less per month than the tier's AI-cost ceiling. Households already on them keep
their plans and their renewals — the Stripe prices are deliberately not archived
— but a new one cannot be started. `withdrawnIntervals` in
`backend/src/models/plans.ts` is the single authority; `isIntervalOffered()`
reads it on both the publish path and the checkout path, so there is no separate
list to keep in step.

The source repository and its history remain public portfolio artifacts.
Pricing, launch, and customer-acquisition documents written during the hold are
design hypotheses from that period, not evidence of revenue. Current prices
live in `backend/src/models/plans.ts` and on the pricing page.

## Current controls

Payment activity is allowed only when **both** gates below are open
(`isPaymentActivityAllowed` in `backend/src/config/commercialStatus.ts`
requires `commercialHoldActive === false` **and** `PAYMENTS_ENABLED` equal to
the exact string `"1"`). Both are open in production today.

| Gate            | Source                                                                          | Value today                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Repository hold | `commercialHoldActive` in [`commercial-status.json`](../commercial-status.json) | `false`, `effectiveDate` `2026-09-01`; pinned by `backend/tests/unit/config/commercialStatus.test.ts`                          |
| Runtime gate    | Terraform `payments_enabled` → Lambda `PAYMENTS_ENABLED`                        | `"1"` in `infrastructure/environments/production/terraform.tfvars` and in staging; default `"0"` at the root and module layers |

- `webSalesPaused` in the same file is a third, narrower switch; the status
  lines above say which way it is set.
  It stops new Stripe Checkouts and leaves everything already sold alone; see
  [Pausing and reopening website sales](#pausing-and-reopening-website-sales).
- [`commercial-status.json`](../commercial-status.json) is the shared status
  source imported by the frontend and backend. Registration is available only
  when `publicRegistrationAvailable` is exactly `true` (it is); registration
  and the paid gates are independent of each other.
- The `/register` route and public acquisition links offer the Seedling free
  account. `POST /auth/signup` validates the 12-character Cognito password
  policy (uppercase, lowercase, and digit), is rate-limited, and creates an
  unconfirmed user who must verify their email.
- Cognito explicitly permits public self-signup
  (`allow_admin_create_user_only = false`). This is an in-place user-pool policy
  change, not a pool replacement.
- `GET /billing/plans` reports `paymentsAvailable` from the two gates. With
  both open it includes the price fields (`planSummary(plan, includePrices)` in
  `backend/src/models/plans.ts`); with either shut it reports `false` and omits
  every price field, and the public plan surfaces show no prices, intervals,
  purchase, upgrade, or portal controls. `webSalesPaused` is published beside
  them and changes neither, because the iPhone app reads the same catalog.
- A **withdrawn** cadence publishes as an explicit `null` price rather than a
  number, so a current client renders "not available" instead of an offer. That
  is why `annualPrice` and `lifetimePrice` publish as `null` on every tier
  today, while `monthlyPrice` still carries a number on both paid tiers.
- `POST /billing/checkout` refuses a withdrawn cadence with a 400 before it
  reaches Stripe. The request schema's `isIntervalOffered` refine catches a
  well-formed request; `createCheckoutSession` raises `INTERVAL_WITHDRAWN` for
  any path that gets around the schema, and the handler maps it to the same 400. Both say "That billing option is no longer offered. Existing
  subscriptions are unaffected."
- The three Checkouts (plan, gift, identification pack) call
  `assertWebSalesAllowed()`, which is both gates and the website switch;
  `POST /billing/portal` calls `assertPaymentActivityAllowed()`, the two gates
  alone. Each runs before any Stripe call. When refused they answer 503
  (`Payments are currently paused.` / `Billing access is currently paused.`)
  and originate nothing.
  `payments_enabled` is wired root → module → Lambda environment and defaults
  to `"0"` at both layers, so a new environment never inherits live payment
  collection; production and staging each set it to `"1"` explicitly.
- Production `stripe_price_id_*` values are populated for all five prices and
  `stripe_price_ids_are_live = true` — the annual and lifetime ids stay
  configured on purpose, because the subscriptions already on them must keep
  renewing (ADR 0012); staging carries test-mode ids with
  `stripe_price_ids_are_live = false`. `STRIPE_SECRET_KEY` and
  `STRIPE_WEBHOOK_SECRET` are GitHub Actions secrets forwarded as `TF_VAR_…`
  by the deploy workflows, never committed.
- `terraform_data.commercial_gate_guard` carries four **preconditions** that
  fail the plan — not `check` blocks, which only warn and would let
  `terraform apply` proceed unread in CI. Enabling `payments_enabled` fails
  unless the repository hold is also lifted, the Stripe secret/webhook/monthly
  price IDs are all populated, a live key is paired with a confirmed
  `stripe_price_ids_are_live`, and every configured price ID is named in
  `stripe_price_ids_attested`.
- **The attestation names the IDs it covers.** `stripe_price_ids_are_live` is a
  boolean: it records that the owner checked, not what she checked, so once
  true it stays true while price IDs are added or swapped underneath it. That
  happened — the ADR 0019 top-up ID reached production under an attestation
  naming five IDs. `stripe_price_ids_attested` lists them, the fourth
  precondition refuses an apply that ships an ID absent from the list, and the
  error names the offending ID. Adding a price ID therefore means re-attesting
  in the same reviewed change, or the plan fails.
- Every purchase surface in the frontend is gated on the API's own
  `paymentsAvailable` field rather than on the compile-time constant, so a
  frontend deployed ahead of its backend — or an environment whose runtime gate
  is shut — degrades to the "payments unavailable" notice
  (`CommercialHoldNotice`) instead of advertising prices the server will
  refuse. For `webSalesPaused` the website believes either one: `listPlans()`
  sells nothing if the API or the build says so. The apps keep the API's answer.
- Neither gate covers Stripe webhook verification for already-originated
  events such as subscription cancellation; a webhook can never originate a
  new Checkout or portal session.
- The local Express server (`backend/src/local-server.ts`) never creates
  Stripe sessions: `/billing/checkout` and `/billing/portal` answer 503
  regardless of the gates, and tests that need a paid entitlement seed the
  in-memory fixture directly.

## Pausing and reopening website sales

`webSalesPaused` in `commercial-status.json` is the whole switch. The website
imports it at build time. Terraform reads the same file and gives
`WEB_SALES_PAUSED` (`"1"` or `"0"`) to the `billing`, `plants` and
`checkoutRecovery` functions. No code changes in either direction.

While it is `true`:

- A plan, gift or identification-pack Checkout answers 503 before any Stripe
  call or billing write. A more specific refusal can come first: 409
  `APP_STORE_SUBSCRIBED` for a household that pays Apple, or 400 when that
  product is not configured.
- The website shows the pause notice where prices and buy buttons were.
  `GET /billing/plans` reports `webSalesPaused: true`, with gifts and the pack
  unavailable. Help articles still name prices, after a sentence saying that
  nothing new is sold. The changelog page keeps its dated entries with prices,
  under a newer one about the pause.
- Abandoned-checkout emails stop. After reopening they cover only checkouts
  left unfinished in the last 7 days.
- Apple In-App Purchase, the billing portal, renewals, cancellations, webhooks,
  gift codes already bought and credits already bought work as before. Someone
  who already subscribes can still change plan in Stripe's portal, if the portal
  is set to allow it.
- A Checkout page opened before the pause can still be paid, and is honored: a
  plan page for 30 minutes after it was opened, a gift or identification-pack
  page for 24 hours. Only the plan Checkout sets its own limit; the other two
  keep Stripe's default. So the last web sale can come a day after the deploy.
  For a firm last day, deploy at least 24 hours before it ends, or expire the
  open gift and pack Sessions through Stripe's API right after the deploy.
- A member's request that an admin upgrade
  (`POST /households/{id}/upgrade-requests`) is refused, but not because of the
  pause. Terraform gives the `households` function neither `PAYMENTS_ENABLED`
  nor `WEB_SALES_PAUSED`, so every deployed environment answers 503 with sales
  open too. Reopening does not change that.

`payments_enabled = "0"` is not a substitute: it also closes the portal and
Apple In-App Purchase. `effectiveDate` stays the day the hold was lifted. The
pause has no date field, so public copy says "right now".

To pause or reopen, change these together and ship them in one release:

1. `commercial-status.json`: `webSalesPaused` and `publicMessage`. The check in
   step 3 refuses one without the other.
2. `commercialHold.message` in both `frontend/src/i18n/locales` catalogs; the
   English one must equal `publicMessage`.
3. `npm run commercial:check -- --write`, which redraws the README banner.
4. The cost paragraph in `frontend/scripts/llms-header.txt`, then
   `npm run llms --workspace frontend`. Its test wants no price while paused and
   the current prices when open.
5. The sentence about website sales in the Terms (`legal.terms.planStatus.body`,
   both catalogs), then `node scripts/check-terms-effective-date.mjs --pending`,
   and `--fill` in the release PR. `repriceCopy.test.ts` refuses Terms that say
   the opposite of the switch.
6. The status lines at the top of this file and of `docs/billing.md`, and the
   quotes from the Terms in `docs/APP-STORE.md` and `docs/mobile.md`.
7. A dated entry at the top of `ChangelogPage.tsx`, marked `webOnly`, then
   `npm run sitemap --workspace frontend`.

Fix two older problems before reopening. The pause hides both:

- The unfinished-checkout email looks only at the checkout, so it can reach a
  household that has since bought through Apple or used a gift code
  (`processHousehold` in `checkoutRecoveryEmails.ts`).
- A member who asks an admin to upgrade is told that new paid plans are not sold
  on the website, because the request is always refused (above). Give the
  `households` function both variables, or change the sentence.

To reopen with the words that were live before the pause (release 0.55.2, commit
`7003175f`), use these; the Terms are the owner's to approve:

- `publicMessage` and the English `commercialHold.message`: "Free account
  registration is open. Paid plans are available on the web; purchases and plan
  changes are made by a household admin in Settings."
- The Spanish `commercialHold.message`: "El registro de cuentas gratuitas está
  abierto. Los planes de pago están disponibles en la web; las compras y los
  cambios de plan los realiza una persona administradora del hogar en Ajustes."
- The Terms in English: "Paid plans are available on our website and, on iPhone,
  through Apple In-App Purchase."
- The Terms in Spanish: "Los planes de pago están disponibles en nuestro sitio web
  y, en iPhone, mediante la compra dentro de la app de Apple (In-App Purchase)."
- The cost paragraph: `git show 7003175f:frontend/scripts/llms-header.txt`.

After the deploy, `GET /billing/plans` must report the value you shipped. The
functions sell when `WEB_SALES_PAUSED` is missing, so this is the check that it
arrived. Each refused purchase is a 503, and `application-5xx` alarms on a single
one: during a pause that alarm can mean an old tab was still open.

**Rolling back to 0.55.2 or earlier turns website sales back on,** because that
code doesn't read the switch. This includes the automatic rollback after a failed
deploy or smoke test, and deploying an old tag by hand. `WEB_SALES_PAUSED` can
still be `"1"` on the functions, so check `GET /billing/plans` instead: if it has
no `webSalesPaused` field, the website is selling. Fix the problem and ship a new
paused release.

## Closing registration again

Set `publicRegistrationAvailable` to `false`, deploy the backend before removing
public signup controls, and set Terraform's `public_registration_enabled` to
`false` so Cognito applies `allow_admin_create_user_only = true`. Keeping an
application gate and an identity-boundary gate makes a future pause deliberate
and fail-closed. The Cognito app-client ID is necessarily public, so direct
Cognito `SignUp` calls bypass the hosted API gate and its per-container limiter
while pool self-signup is open; the Terraform policy is the authoritative
emergency-stop control.

## Reopening paid activity after a pause

This is the sequence that lifted the hold on 2026-09-01/02 (PRs #369 and #377,
release 0.23.3), kept as the runbook for reopening after any future commercial hold
or `PAYMENTS_ENABLED` shutdown. For `webSalesPaused`, use "Pausing and reopening
website sales" above.
Free registration does not enable payments. Reopening paid activity requires a
new dated status decision, ownership/outside-activity review, privacy/security
and tax review, reviewed price configuration, fresh non-production tests, and a
separately approved production deployment. Live secrets must remain in a secret
store and must never be committed.

The steps below are the whole sequence, in order. Nothing before step 6 can
charge anyone.

### 1. Record the decision

Add the new dated decision to this file, with the reviews it rests on. Update
`commercial-status.json`'s `effectiveDate` and the assertion in
`backend/tests/unit/config/commercialStatus.test.ts` that pins it.

### 2. Configure Stripe in TEST mode

Create both products and their prices in Stripe **test mode**, then set the
five `stripe_price_id_*` values in `infrastructure/environments/staging/terraform.tfvars`.
Add `STAGING_STRIPE_SECRET_KEY` (`sk_test_…`) and `STAGING_STRIPE_WEBHOOK_SECRET`
(`whsec_…`) as GitHub Actions secrets; `cd-staging.yml` forwards both as
`TF_VAR_…`. Point a Stripe test webhook at the staging API's
`/billing/webhook` and subscribe the five events listed in `docs/billing.md`.

### 3. Open both gates in staging only

Set `payments_enabled = "1"` in the staging tfvars **and** `commercialHoldActive`
to `false` in `commercial-status.json`. The guard refuses a plan that opens one
without the other. Note that the status file is shared, so this is the step
where the paid UI becomes visible everywhere — production stays safe because
its own `payments_enabled` is still `"0"`.

### 4. Stand staging up, then verify the full loop

**There is no standing staging environment.** `cd-staging.yml` is
`workflow_dispatch` only and the staging Terraform state holds zero resources;
a staging apply provisions a complete separate stack (Cognito, DynamoDB, API
Gateway, CloudFront) and costs money for as long as it exists. Dispatch the
workflow to create it, take the API URL from the Terraform output, point the
Stripe test webhook at `<that URL>/billing/webhook`, run the checks below, and
`terraform destroy` the staging state when finished.

The Stripe CLI (`stripe listen --forward-to localhost:4000/billing/webhook`)
is a cheaper first pass and catches most breakage, but it cannot substitute
for the hosted run: it bypasses API Gateway, which is exactly where raw-body
handling and webhook signature verification fail. That failure is expensive —
the customer is charged and entitlement never lands.

#### Standing staging up and tearing it down

Staging is disposable by design and costs nothing while destroyed. Its
Terraform state is isolated under the `staging/terraform.tfstate` key, so a
teardown cannot reach production.

**Up** — run the `Deploy to Staging` workflow (Actions → Deploy to Staging →
Run workflow); it is `workflow_dispatch` only, deliberately. Then read the API
URL locally:

```bash
cd infrastructure
terraform init -reconfigure -backend-config="key=staging/terraform.tfstate"
terraform output api_url
```

**Down** — from that same init:

```bash
terraform destroy -var-file=environments/staging/terraform.tfvars
```

CloudFront takes roughly 15–20 minutes in each direction; everything else is
quick.

What makes the cycle repeatable, and what to keep that way:

- The frontend and images buckets set `force_destroy = var.environment !=
"production"`. Without it a destroy fails on the deployed site and any
  uploaded photos, stranding a half-destroyed stack that still bills. **Do not
  extend this to production** — there, a non-empty bucket is the wall an
  accidental destroy should hit.
- Bucket versioning is already `Suspended` outside production, so no object
  versions survive a teardown.
- Bucket names carry a `random_id` suffix, so a fresh apply never collides
  with a name still being deleted.
- A rebuild produces a **new API URL and a new Cognito pool**, so the Stripe
  test webhook must be re-pointed each cycle. Prefer completing the checks
  below in one sitting.
- `modules/email/inbound.tf` names its bucket by AWS account, not environment,
  so staging and production would collide over it. It is dormant only because
  staging sets `domain_name = ""` (`count = 0`). Fix that naming before ever
  giving staging a domain.

Idle cost while a staging stack is left _running_ is small but not zero —
about 15 CloudWatch alarms plus log and S3 storage. There are no NAT gateways,
Elastic IPs, KMS customer keys, or hosted zones in the stack, and DynamoDB is
`PAY_PER_REQUEST`, so destroying takes it to effectively zero.

Using Stripe test card `4242 4242 4242 4242`:

- monthly checkout completes and grants entitlement
- checkout for a **withdrawn** cadence is refused with a 400 and originates no
  Stripe session — today that is Garden `year`, Garden `lifetime`, and
  Greenhouse `year`
- `GET /billing/plans` publishes `null` for every withdrawn cadence's price, and
  the pricing page shows no interval toggle or Lifetime card for it
- the webhook updates the household's plan (entitlement comes from the
  webhook, never from the checkout response)
- the billing portal opens, and a plan change made there re-resolves
  entitlement from the price id, not stale metadata — including for a household
  still on a withdrawn annual or lifetime price
- a second purchase attempt on a live subscription is refused with 409
- cancelling returns the household to Seedling at period end

Add back the annual and lifetime purchase checks only if a future decision puts
one of those cadences back on sale by removing it from `withdrawnIntervals`.
ADR 0012 records what would have to change first.

### 5. Configure Stripe in LIVE mode

Repeat step 2 in live mode. Set the production `stripe_price_id_*` values,
update the corresponding assertion in `commercialStatus.test.ts`, and set
`stripe_price_ids_are_live = true` only after manually confirming every id was
created in live mode — Terraform cannot detect a mode mismatch, because price
ids look identical in both.

Then list those exact ids in `stripe_price_ids_attested`. That list is what
makes the attestation enforceable: the plan fails, naming the id, if a
configured price is missing from it. Re-attesting is part of adding a price,
not a follow-up to it.

### 6. Deploy production

Set `payments_enabled = "1"` in the production tfvars as its own reviewed
change, then run the production deployment. `cd-production.yml` already orders
`deploy-backend` before `deploy-frontend`, so the API accepts checkout before
the UI offers it.

### Pausing again (kill switch)

Returning `payments_enabled` to `"0"` in the production tfvars and applying
stops all new payment activity within one Terraform run — no code change, no
frontend deploy. It fails before Stripe or DynamoDB access, so nothing new can
be originated. It does **not** hide the paid UI, which reads the API's
`paymentsAvailable` and will correctly show the unavailable notice; and it does
not touch existing subscriptions, whose cancellation webhooks keep processing
by design. To also withdraw the offer, set `commercialHoldActive` back to
`true` with a new dated `effectiveDate` (and update the assertion in
`commercialStatus.test.ts`), then deploy the frontend.
