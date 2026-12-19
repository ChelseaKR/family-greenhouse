environment                    = "production"
aws_region                     = "us-east-1"
project_name                   = "family-greenhouse"
public_registration_enabled    = true
domain_name                    = "familygreenhouse.net"
application_domain             = "familygreenhouse.net"
hosted_zone_name               = "familygreenhouse.net"
application_domain_include_www = true
alert_email                    = "support@familygreenhouse.net"
email_from_address             = "Family Greenhouse <hello@familygreenhouse.net>"
email_reply_to                 = "support@familygreenhouse.net"
dmarc_rua_email                = "dmarc@familygreenhouse.net"

# Perenual: OFF in production. Its free plan is licensed for personal use only,
# and Family Greenhouse is a paid product (data license audit, 2026-11-03). With
# perenual_api_key_parameter_name left at its default (""), the Lambdas get an
# empty PERENUAL_API_KEY_PARAMETER_NAME, every Perenual path reports "unset",
# no call is made, and the app falls back to its own species catalog and care
# guides. Turning it back on needs a plan whose terms allow commercial use.
# The SSM parameter /family-greenhouse/perenual-api-key is not managed here;
# deleting it is a separate owner step.

# CI/CD: provisions the GitHub OIDC provider, the three CI/CD roles and the
# permissions boundary (modules/cicd, ADR 0049). The role ARNs go into the
# AWS_PRODUCTION_ROLE_ARN, AWS_RELEASE_ROLE_ARN and AWS_ALERT_RELAY_ROLE_ARN
# repo secrets. Each role is assumable only from named GitHub environments of
# this repo; none trusts a branch or a tag. An admin applies changes to that
# module; CD refuses to (docs/cicd-setup.md).
github_org  = "ChelseaKR"
github_repo = "family-greenhouse"

# GitHub environments whose jobs may assume the deploy role (ADR 0049):
# `production` for the production Terraform job, `staging-infrastructure` for
# the staging one. BOTH must have a required reviewer under Settings ->
# Environments. An environment listed here with no reviewer is a way to the
# deploy role that nobody approves, and GitHub creates a missing environment,
# with no reviewer, the first time a job names it. Create and protect
# `staging-infrastructure` before an admin applies this.
cicd_deploy_environments = ["production", "staging-infrastructure"]

# Permissions boundary on the Lambda execution roles (ADR 0049). OFF until
# staging has run under it: set to true once a staging deploy and its smoke
# test have passed with the boundary on. Until then a production role's own
# policy is the only limit on it. CD can turn this on and cannot turn it off
# again: removing a boundary is an admin action
# (aws iam delete-role-permissions-boundary), as docs/cicd-setup.md describes.
iam_permissions_boundary_enabled = false

# Cost guardrail. The running app is ~$2-3/mo; this catches a runaway. Cost
# Anomaly Detection (monitoring module) handles spend *spikes* separately.
monthly_budget_usd = "30"

# --- AI inference cost caps (per household per UTC month) ---
#
# Enforce the Plant.id identify monthly meter (1 / 30 / 100 by plan) in
# production: block once a household exceeds its allowance, so the real
# per-call Plant.id credit can't be cost-amplified by concurrency. This is the
# ONLY environment that enforces it — the code default and staging are
# tracking-only ("") — so an identify-cap bug is invisible everywhere but here.
identify_metering_enabled = "1"

# Leaf-health checks (Bedrock vision, a fraction of a cent each) and chat
# tokens. Blank = the code default, which is EXACTLY what ran before these
# variables existed: 200 checks and 250k/50k tokens per household per month,
# identical for the free tier and the $9.99 tier. Nothing changes until a
# value is filled in.
#
#   leaf_health_monthly_cap            flat cap, every tier without an override
#   leaf_health_monthly_cap_<tier>     per tier; blank inherits the flat cap;
#                                      "0" = unlimited for that tier
#   chat_budget_{input,output}_tokens  flat token caps, every tier without an
#                                      override; "0" is NOT unlimited (it
#                                      would 429 every turn — leave blank)
#   chat_budget_{input,output}_tokens_<tier>
#                                      per tier; blank inherits the flat pair
#
# Setting any per-tier leaf-health value adds one household read per check
# (the same read identify already makes). A household already past a newly
# lowered cap is blocked until the month rolls over, so lower caps on the 1st.
leaf_health_monthly_cap          = ""
leaf_health_monthly_cap_seedling = "20"
# Garden: 100, not the flat 200 (ADR 0042). At $2.99 a month / $24.99 a year
# with identification out of the plan, the tier's AI ceiling is leaf-health
# plus chat; at 200 checks that ceiling ($1.73) was 98% of what a yearly
# subscription earns per month through Apple ($1.77 after the 15% cut). At
# 100 it is $1.14, 64% of that row and under 45% of the monthly ones.
leaf_health_monthly_cap_garden     = "100"
leaf_health_monthly_cap_greenhouse = ""
chat_budget_input_tokens           = ""
chat_budget_output_tokens          = ""

# Free-tier chat: 25% of the flat 250k / 50k. The care assistant is gated to
# Garden and up in code (a Seedling turn is refused with a 402 before any
# budget is reserved), so today this is a floor UNDER that gate, not a live
# spend: it is what a Seedling household would get if the gate were ever
# relaxed (a trial, say), instead of the full paid-tier budget. Garden and
# Greenhouse stay blank (the flat pair). Lowering a cap a household is already
# past blocks it until the month rolls over — change these on the 1st.
chat_budget_input_tokens_seedling    = "62500"
chat_budget_output_tokens_seedling   = "12500"
chat_budget_input_tokens_garden      = ""
chat_budget_output_tokens_garden     = ""
chat_budget_input_tokens_greenhouse  = ""
chat_budget_output_tokens_greenhouse = ""

# Keep SMS fail-closed until AWS approves SMS Production Access in us-east-1
# and the required origination identity/registration is active. Once both are
# confirmed, change this to "1" and deploy; the API returns 503 while disabled
# instead of claiming that an undelivered verification code was sent.
sms_notifications_enabled = ""

# Native push (iOS via APNs, Android via FCM). ON for iOS as of 2026-10-05
# (owner decision). It went on before the device checks in
# docs/native-push-setup.md section 8 because no public build of the app
# existed at the time: only the owner's TestFlight build could register a
# device, so production is the test environment for those checks. Android
# stays off: the FCM id is blank, so the notification Lambdas' grant for it
# keeps pointing at the nonexistent "fcm-disabled" sentinel (modules/api),
# the backend reports devicePush.android = false, and no Android device is
# ever sent to.
#
# The APNs secret was created in Secrets Manager on 2026-10-05 and its NAME is
# set below (names are not secret; the key material never leaves Secrets
# Manager). The secret name and the GetSecretValue grant landed with #956.
#
# The release that carries this change sets NATIVE_PUSH_ENABLED = "true" on
# the households, notifications and reminders Lambdas (it was "false").
# Nothing else in the plan comes from this file.
native_push_enabled           = true
fcm_service_account_secret_id = ""
apns_auth_key_secret_id       = "family-greenhouse/production/apns-auth-key"
apns_environment              = "production"

# Plant passport import (#676). OFF: the three passport routes answer 404 and the
# apps show nothing new. The routes are wired by the tag that carries this file
# either way; setting passport_import_enabled = true is the switch. Read the
# plan first: it must show only aws_lambda_function.handlers["plants"] changing
# in place (its environment gains PASSPORT_IMPORT_ENABLED = "1").
passport_import_enabled = false

# --- Stripe billing ---
# Price IDs are NOT secret (they're just `price_…` references), so they live
# here. Leaving one "" disables that cadence: an empty monthly ID makes the whole
# plan unbuyable; an empty annual/lifetime ID just hides that interval. The
# SECRET key + webhook secret are NOT here — they come from the STRIPE_SECRET_KEY
# / STRIPE_WEBHOOK_SECRET GitHub Actions secrets via TF_VAR (see cd-production.yml).
#
# ⚠️ Price ids are identical-looking in test and live mode (both `price_…`), so
# the mode here MUST match the secret key's mode: live prices need an sk_live_
# key, test prices need sk_test_. Mixing them fails at checkout. Live prices +
# live keys charge real cards (the 4242 test card is rejected); test prices +
# sk_test_ let you verify with 4242.
#
# Price ids stay empty until the reviewed reactivation change supplies
# LIVE-mode ids (see docs/COMMERCIAL-STATUS.md). Payment activity additionally
# requires payments_enabled = "1" below AND commercialHoldActive = false in
# commercial-status.json; a check block in main.tf refuses an apply that opens
# one gate without the other, or that enables payments with blank Stripe
# configuration.
stripe_price_id_garden            = "price_1Tkur4AhnUt8CMG0b07WYF1t"
stripe_price_id_garden_annual     = "price_1TkurVAhnUt8CMG0ebSAipxL"
stripe_price_id_garden_lifetime   = "price_1Tkus1AhnUt8CMG0JkC7YgYO"
stripe_price_id_greenhouse        = "price_1UB7JuAhnUt8CMG05o9ktQLa"
stripe_price_id_greenhouse_annual = "price_1UB7JuAhnUt8CMG0yFUs1tl8"
# Garden repriced 2026-11-07 (ADR 0042): $2.99 a month or $24.99 a year, with
# plant identification out of the plan. The two ids above named `garden` and
# `garden_annual` are now LEGACY ($4.99 / $39.99): keep them, never archive
# those prices, so a household that bought at the old price keeps renewing on
# it and the webhook still maps it to Garden. (Only the $4.99 monthly ever had
# a subscriber; the $39.99 annual never sold and no longer exists in Stripe —
# see the 2026-11-10 note below.) The two below are the CURRENT
# prices and are BLANK until the owner creates them. While both are blank
# GET /billing/plans publishes Garden as not available and nothing sells it;
# the commercial_gate_guard precondition refuses a plan with exactly one of
# them set, so the repricing goes live whole or not at all.
# Owner step (Stripe Dashboard, LIVE mode, the existing "Garden" product):
#   1. Add a recurring price: $2.99 USD, monthly, metadata plan_id=garden
#      interval=month adr=0042. Paste its id into stripe_price_id_garden_299.
#   2. Add a recurring price: $24.99 USD, yearly, metadata plan_id=garden
#      interval=year adr=0042. Paste its id into stripe_price_id_garden_annual_2499.
#   3. Add both ids to stripe_price_ids_attested below, with comments.
#   4. Customer Portal: replace the $4.99 Garden monthly price with the $2.99
#      monthly and the $24.99 yearly in the list a customer may switch to.
stripe_price_id_garden_299         = "price_1UZebQAhnUt8CMG0fKwhJAwy"
stripe_price_id_garden_annual_2499 = "price_1UZebdAhnUt8CMG0vpZCVGdE"
# Identification top-up pack (ADR 0019): a ONE-TIME price for "20
# identifications, $1.99", created in Stripe LIVE mode. Blank = not for sale;
# POST /billing/top-up/checkout answers 400 TOP_UP_NOT_CONFIGURED and no credit
# is ever granted. Owner step: create the product + one-time price in Stripe
# LIVE mode, paste its id here, re-attest stripe_price_ids_are_live, apply.
stripe_price_id_identify_top_up = "price_1UExJSAhnUt8CMG0fGgIyAzZ"

# Gift months (ADR 0028): ONE-TIME prices for one gift month of each paid
# tier, charged with quantity = months. Blank = that tier cannot be given and
# POST /billing/gift/checkout answers 400 GIFT_NOT_CONFIGURED.
#
# Both were created in Stripe LIVE mode on account acct_1E4J3YAhnUt8CMG0 on
# 2026-12-12 through the Stripe API, by Claude at the owner's request, and
# each create response read: livemode true, active true, currency usd, no
# recurring interval, unit_amount 299 (Garden) and 999 (Greenhouse), which is
# each tier's monthlyPrice in backend/src/models/plans.ts. Each sits on its
# own product ("Garden gift month", "Greenhouse gift month") carrying tax
# code txcd_10103000. That is a machine reading of the mode. The owner's
# attestation of these two ids is her merging this change.
stripe_price_id_gift_garden_month     = "price_1UltvvAhnUt8CMG0BHZ0JIUu"
stripe_price_id_gift_greenhouse_month = "price_1UltvwAhnUt8CMG0yGEwgIFI"
# Manual confirmation gate (see check block in main.tf): only set true once
# every non-empty stripe_price_id_* above has been verified to exist in the
# SAME Stripe mode (test/live) as the STRIPE_SECRET_KEY secret. Terraform
# cannot check this automatically — price ids don't encode their mode.
#
# Attested by the repository owner on 2026-09-02: the five subscription and
# lifetime ids above were created in Stripe LIVE mode.
#
# stripe_price_id_identify_top_up was added 2026-09-12. It was created in
# Stripe LIVE mode on account acct_1E4J3YAhnUt8CMG0 and read back from the
# Stripe API the same day: livemode true, active true, unit_amount 199,
# currency usd, no recurring interval, metadata pack_id=identify-20 credits=20
# validity_days=365 — which matches IDENTIFY_TOP_UP_PACK in
# backend/src/models/identifyTopUp.ts. That is a machine verification of the
# mode, which is the thing Terraform cannot check for itself.
#
# Re-attested by the repository owner on 2026-09-13: the attestation now covers
# all six ids named in stripe_price_ids_attested below, the sixth being
# stripe_price_id_identify_top_up (price_1UExJSAhnUt8CMG0fGgIyAzZ).
#
# Note what this attestation is catching up with rather than authorising. That
# id was already applied to production by the 2026-09-13 06:04Z deploy — the
# run's Terraform Apply succeeded from commit ea48db2b, which carried the id —
# so the pack has been on sale since this morning. Five ids were attested and
# six were live, which is precisely the drift the list below exists to make
# impossible, and precisely why a bare boolean could not catch it.
#
# Read back from the LIVE account (acct_1E4J3YAhnUt8CMG0) on 2026-11-10 with
# the Stripe CLI, read only. Five of the eight ids in stripe_price_ids_attested
# exist and are active: the $4.99 Garden monthly, the $9.99 Greenhouse
# monthly, the identification pack, and the $2.99 / $24.99 Garden pair. The
# other three — Garden annual $39.99, Garden lifetime $149 and Greenhouse
# annual $79.99 — answer resource_missing to `stripe prices retrieve <id>
# --live` and are in neither the active nor the archived price list, so they
# were deleted from Stripe on or before 2026-11-10 (no price.deleted event is
# inside the 30-day event window, so the day is not known). Nothing was ever
# sold on them: the live account holds one subscription (canceled) and one
# invoice ($0), both on the $4.99 monthly, no charges and no payment intents,
# and Stripe only deletes a price that has never been used. So the
# "existing subscribers still renew" the two annual entries used to claim was
# never true of a live customer, and no renewal can land on these ids. They
# stay configured and listed: the list is one-directional (a stale entry
# cannot charge anyone), both withdrawn cadences are refused by
# isIntervalOffered before Stripe is reached, the webhook's reverse lookup
# only compares ids, and nothing in production retrieves them
# (reconcileConfiguredPrices has no runtime caller). To sell one of these
# cadences again, create a NEW live price, paste it into the slot, and attest
# it here; never reuse these three ids.
stripe_price_ids_are_live = true

# The SCOPE of that attestation, and the thing that makes it enforceable.
#
# `stripe_price_ids_are_live` is a bare boolean: it records that the owner
# checked, not WHAT she checked. Once true it stays true while price ids are
# added, swapped or re-pasted underneath it. The `check` block in main.tf
# cannot close that hole — a check block WARNS and lets `terraform apply`
# proceed, and CI runs `plan -out` then `apply tfplan`, so the warning reaches
# nobody.
#
# This list names the ids the attestation covers, and a precondition on
# terraform_data.commercial_gate_guard FAILS THE PLAN when a configured price
# id is missing from it. The first five were attested on 2026-09-02; the sixth
# on 2026-09-13.
#
# The list is one-directional on purpose: every id in use must be attested, but
# a stale entry here is harmless, because a price nothing references cannot
# charge anyone. It names ids rather than counting them, because a count
# catches an id being ADDED and not one being SWAPPED — and pasting a test-mode
# id over a live one is exactly what this attestation exists to prevent.
stripe_price_ids_attested = [
  "price_1Tkur4AhnUt8CMG0b07WYF1t", # Garden monthly
  "price_1TkurVAhnUt8CMG0ebSAipxL", # Garden annual $39.99, legacy; never sold, deleted from Stripe (read 2026-11-10, note above)
  "price_1Tkus1AhnUt8CMG0JkC7YgYO", # Garden lifetime $149, withdrawn; never sold, deleted from Stripe (read 2026-11-10, note above)
  "price_1UB7JuAhnUt8CMG05o9ktQLa", # Greenhouse monthly
  "price_1UB7JuAhnUt8CMG0yFUs1tl8", # Greenhouse annual $79.99, withdrawn; never sold, deleted from Stripe (read 2026-11-10, note above)
  "price_1UExJSAhnUt8CMG0fGgIyAzZ", # Identification top-up pack, 20 credits, $1.99 one-time (ADR 0019)
  "price_1UZebQAhnUt8CMG0fKwhJAwy", # Garden $2.99 monthly (ADR 0042), created by the owner in LIVE mode 2026-11-08
  "price_1UZebdAhnUt8CMG0vpZCVGdE", # Garden $24.99 yearly (ADR 0042), created by the owner in LIVE mode 2026-11-08
  "price_1UltvvAhnUt8CMG0BHZ0JIUu", # Garden gift month, $2.99 one-time (ADR 0028), created in LIVE mode 2026-12-12 (note above)
  "price_1UltvwAhnUt8CMG0yGEwgIFI", # Greenhouse gift month, $9.99 one-time (ADR 0028), created in LIVE mode 2026-12-12 (note above)
]

# Stripe Tax. Flip to "1" for 2027-01-01, when California taxes remotely
# accessed software (SB 122), and only once all three are true in the LIVE
# Stripe Dashboard: (1) tax code txcd_10103000 (Software as a service,
# personal use) is on all three products (Garden, Greenhouse, Identification
# pack) — with the flag on, checkout REFUSES a price whose product carries any
# other code or none (stripe_automatic_tax_enabled in variables.tf); (2) the
# head-office address under Tax settings is the address on the CDTFA seller's
# permit; (3) a California registration exists, active from 2027-01-01.
# Prices stay tax-exclusive: the account's default tax behavior is Automatic
# (exclusive for USD), so $2.99 is still $2.99 plus tax at checkout.
stripe_automatic_tax_enabled = ""

# Runtime commercial gate. The backend compares this to the literal string
# "1"; every other value disables Checkout and billing-portal creation before
# any configuration, DynamoDB, or Stripe access. Flip to "1" only in the same
# reviewed change that sets commercialHoldActive = false, and only once the
# five price ids above are populated with verified LIVE-mode ids.
#
# This is also the fastest kill switch: returning it to "0" and applying stops
# all new payment activity without a code change or a frontend deploy.
#
# Opened 2026-09-02, after the v0.23.2 deploy wired the live price ids and
# proved the Stripe webhook secret reached the Lambda.
payments_enabled = "1"

# Passkeys (#671) — Cognito native WebAuthn sign-in. OFF. The code, routes and
# UI ship with it off and stay inert (404 PASSKEYS_DISABLED, no passkey control
# shown) until this is true. Before flipping it:
#   1. Read the plan: aws_cognito_user_pool.main must be `~ update in-place`
#      (web_authn_configuration + sign_in_policy), the app client gains
#      ALLOW_USER_AUTH, and the auth Lambda gains PASSKEYS_ENABLED=1. If the
#      pool shows `-/+` (replace), STOP: that would recreate every account.
#   2. No tier or price change: the pool is already PLUS, which includes
#      passkeys.
# The relying-party ID is the apex domain the web app is served from, so a
# passkey made on familygreenhouse.net works there (and on subdomains).
passkeys_enabled         = false
passkey_relying_party_id = "familygreenhouse.net"

# No-card-trial lifecycle emails (ADR 0039): the day-10 and day-14 messages.
# ON by the owner's decision of 2026-10-23. This sets
# TRIAL_LIFECYCLE_EMAILS_ENABLED=true on the digests Lambda and turns the daily
# trial-emails rule from DISABLED to ENABLED. The deployed digests build must
# already contain the trialEmails job (0.44.0 or later): an older build reads
# the rule's input as the weekly digest. See docs/billing.md, "The trial
# lifecycle emails". Set back to false to stop them; send markers are kept.
trial_lifecycle_emails_enabled = true

# Apple In-App Purchase for the iPhone app (ADR 0041), exactly as staging sets
# it (#1064). It sets APP_STORE_BILLING_ENABLED = "1" on the billing Lambda, so
# the three /billing/app-store/* routes stop answering 404. It needs
# payments_enabled = "1" above and commercialHoldActive = false in
# commercial-status.json, both already true. No secret is involved: Apple's
# signed transactions and notifications are verified against the pinned Apple
# Root CA - G3. Kill switch: set "0" and ship a tag; a recorded subscription
# keeps its entitlement.
app_store_billing_enabled = "1"

# Which App Store environments grant a plan (ADR 0045). "Production" means a
# Sandbox purchase, which is free, grants nothing here. It sets
# APP_STORE_ENVIRONMENTS on the billing Lambda.
#
# The only other value is "Production,Sandbox". Use it for the days around an
# App Store submission, from the owner's TestFlight purchase check until Apple
# approves the build: both buy in Sandbox against this API. To open it, change
# the value and put a dated note on the line directly above it, in this form
# (a wiring test refuses the open value without the note):
#
#   sandbox-window: opened 2027-01-05 for App Review
#
# Set it back to "Production" and delete the note in the first release after
# approval. Each change takes effect at the next production tag. A Sandbox
# subscription recorded while it was open keeps its plan until the expiry
# already recorded; later renewals are not applied.
# sandbox-window: opened 2026-12-21 for TestFlight and App Review
app_store_environments = "Production,Sandbox"
