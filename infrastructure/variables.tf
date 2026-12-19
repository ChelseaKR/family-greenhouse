variable "aws_region" {
  description = "AWS region for resources"
  type        = string
  default     = "us-east-1"
}

variable "environment" {
  description = "Environment name (staging, production)"
  type        = string

  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "Environment must be staging or production."
  }
}

variable "project_name" {
  description = "Project name used for resource naming"
  type        = string
  default     = "family-greenhouse"
}

variable "public_registration_enabled" {
  description = "Permit Cognito self-signup. Keep false by default; reviewed environment tfvars must opt in explicitly."
  type        = bool
  default     = false
}

variable "passkeys_enabled" {
  description = "Turn on Cognito passkey (WebAuthn) sign-in (#671). OFF by default and in every committed tfvars: the owner flips it after reading the plan, which must show aws_cognito_user_pool.main as `~ update in-place` (web_authn_configuration and sign_in_policy are not ForceNew in provider 6.54) — never `-/+ replace`. Needs passkey_relying_party_id."
  type        = bool
  default     = false
}

variable "trial_lifecycle_emails_enabled" {
  description = "Send the two no-card-trial lifecycle emails (ADR 0039): day 10 \"your trial ends in 4 days\" and day 14 \"you are back on Seedling\". OFF by default and in every committed tfvars. When off, TRIAL_LIFECYCLE_EMAILS_ENABLED is not set on the digests Lambda and the daily EventBridge rule is DISABLED; the code also returns immediately without it. Turning it on needs the digests Lambda to have shipped the trialEmails job first (the rule would otherwise run the weekly digest routine)."
  type        = bool
  default     = false
}

variable "passkey_relying_party_id" {
  description = "WebAuthn relying-party ID for passkeys (the site's registrable domain, e.g. familygreenhouse.net). Required when passkeys_enabled."
  type        = string
  default     = ""
}

variable "domain_name" {
  description = "Email/organizational domain. Also used as the legacy application domain when application_domain is blank."
  type        = string
  default     = ""
}

variable "application_domain" {
  description = "User-facing application hostname. May be a subdomain; defaults to domain_name for backward compatibility."
  type        = string
  default     = ""
}

variable "hosted_zone_name" {
  description = "Route 53 public hosted-zone name containing application_domain. Defaults to domain_name."
  type        = string
  default     = ""
}

variable "application_domain_include_www" {
  description = "Create a www alias and certificate SAN. Usually false for an application subdomain."
  type        = bool
  default     = true
}

variable "alert_email" {
  description = "Email address for CloudWatch alerts"
  type        = string
  default     = ""
}

variable "alert_sms_number" {
  description = "E.164 phone number to SMS-page on alerts (e.g. +15551234567). Empty = no SMS paging."
  type        = string
  default     = ""
}

variable "monthly_budget_usd" {
  description = "Monthly AWS cost budget in USD; breaching 80% actual / 100% forecast emails alert_email."
  type        = string
  default     = "50"
}

variable "cognito_mau_alert_threshold" {
  description = "Monthly active users on the Cognito pool above which alert_email is notified (a Budgets usage budget on the billed MAU usage type; modules/monitoring/main.tf). The 2026-11-10 unit-economics review put the early warning at 15. Cost Explorer showed the pool at 57 in September and 25 in October 2026, so expect the default to fire and raise it here once the number has been read."
  type        = number
  default     = 15
}

variable "enable_monitoring_alarms" {
  description = "Create the CloudWatch metric alarms (~$0.10/alarm/month). Defaults true so production is unaffected; staging sets it false because its alerts topic has no subscribers, so the alarms notified nobody."
  type        = bool
  default     = true
}

variable "enable_monitoring_dashboard" {
  description = "Create the CloudWatch dashboard (~$3/month beyond the account's first three). Defaults true so production is unaffected; staging sets it false."
  type        = bool
  default     = true
}

variable "enable_site_health_check" {
  description = "Create the Route 53 health check that fetches a real (non-`/`) site page every 30 seconds and alarms into the alerts SNS topic when it stops serving this app. ~$2.60/month. Defaults true: with it off, nothing in this stack can tell a total outage from a quiet hour, which is how a forty-minute frontend outage went unnoticed on 2026-09-04 (issue #464). Staging sets it false."
  type        = bool
  default     = true
}

variable "enable_api_health_check" {
  description = "Create the Route 53 health check that fetches GET /health every 30 seconds. ~$2.60/month in Route 53 fees plus ~$2-4/month of API Gateway, Lambda, DynamoDB and log cost from the ~1.3M extra requests it generates. Off by default: .github/workflows/uptime.yml already checks /health every 15 minutes for free. Turn it on to move API-outage detection to ~3 minutes and into the alerts topic."
  type        = bool
  default     = false
}

variable "enable_telemetry_delivery_alarm" {
  description = "Create the alarm that fires when the frontend error rail has not been able to deliver anything for two hours (issue #576). ~$0.10/month for the alarm; the two custom metrics behind it are created regardless and cost ~$0.60/month between them, so the signal as a whole is ~$0.80/month. Defaults true: without it, `FrontendErrors == 0` means either 'no browser errors' or 'no browser could tell us' and nothing distinguishes them. It reads a heartbeat sent every 15 minutes by .github/workflows/uptime.yml, which probes production — so staging sets it false, because an alarm watching for a heartbeat nobody sends is correct to page forever."
  type        = bool
  default     = true
}

variable "email_from_address" {
  description = "Friendly From header for Cognito mail (signup confirmations, password resets). E.g. 'Family Greenhouse <hello@familygreenhouse.net>'. Required when domain_name is set."
  type        = string
  default     = ""
}

variable "email_reply_to" {
  description = "Reply-To header for Cognito mail and for the app's own SES sends (reminders, digest, recap). Defaults to email_from_address when blank."
  type        = string
  default     = ""
}

variable "email_reply_actions_enabled" {
  description = "Reply-to-act (#667, ADR 0031): reminder emails carry a care+<token>@<domain_name> Reply-To, and an SES receipt rule hands replies to the emailReplies Lambda, which can complete or snooze the tasks that one email listed. Default false creates nothing and changes no reminder. Needs domain_name (the existing MX + receipt rule set); no new DNS."
  type        = bool
  default     = false
}

variable "dmarc_rua_email" {
  description = "Mailbox to receive DMARC aggregate reports. Defaults to dmarc@<domain>."
  type        = string
  default     = ""
}

variable "github_org" {
  description = "GitHub org/user for OIDC deploy role binding. Set together with github_repo to provision the CI/CD role; leave blank to skip."
  type        = string
  default     = ""
}

variable "github_repo" {
  description = "GitHub repo name for OIDC deploy role binding (e.g. 'family-greenhouse'). Skip CI/CD provisioning if blank."
  type        = string
  default     = ""
}

# GitHub environments whose jobs may assume the deploy role, the one CI/CD
# role with IAM writes (ADR 0049). EVERY environment named here must carry a
# required reviewer in the repository's settings. AWS cannot check that: the
# reviewer is what stands between a workflow run and this role.
variable "cicd_deploy_environments" {
  description = "GitHub environments trusted to assume the deploy role. Each must have a required reviewer."
  type        = list(string)
  default     = ["production"]
}

# The one-time move to environment-only OIDC trust (ADR 0049). Left empty,
# the deploy role is assumable only from the `production` GitHub environment.
# docs/cicd-setup.md says when an admin passes a value on the command line,
# and when to stop. It is never set in a tfvars file.
variable "cicd_legacy_allowed_refs" {
  description = "Git refs the deploy role may also be assumed from, for the one-time move to environment-only trust. Empty by default and in every tfvars file."
  type        = list(string)
  default     = []
}

# Permissions boundary on the Lambda execution roles (ADR 0049). The boundary
# policy is created by modules/cicd in the production state and named by ARN
# here, so the staging state can use it too. Turn it on for an environment
# only after an admin has applied modules/cicd, or the roles would name a
# policy that does not exist.
variable "iam_permissions_boundary_enabled" {
  description = "Attach the project permissions boundary to this environment's Lambda execution roles. The boundary policy must already exist (modules/cicd, applied by an admin)."
  type        = bool
  default     = false
}

# --- External integrations referenced from the api module ---
#
# Pattern: static credentials are held in SSM SecureString parameters.
# Terraform only carries the parameter name, never the value, so a leak of
# state files doesn't leak the credential. Lambda fetches the value at cold
# start (see backend/src/services/perenual.ts).

variable "perenual_api_key_parameter_name" {
  description = "SSM SecureString parameter name holding the Perenual API key (e.g. '/family-greenhouse/perenual-api-key'). Leave blank to disable Perenual integration."
  type        = string
  default     = ""
}

variable "perenual_daily_budget" {
  description = "Max Perenual API calls per day. Blank lets the code default (80) apply."
  type        = string
  default     = ""
}

# Plant.id powers photo identification. Passed to Terraform only through a
# protected TF_VAR secret in deploy workflows; blank keeps the integration
# disabled and the API reports that honestly.
variable "plant_id_api_key" {
  description = "Plant.id API key. Blank disables real photo identification."
  type        = string
  default     = ""
  sensitive   = true
}

# OpenWeather powers the climate/weather features. Without the key the weather
# service short-circuits to null and those features silently disable in prod.
variable "openweather_api_key" {
  description = "OpenWeather API key. Blank disables the climate/weather features."
  type        = string
  default     = ""
  sensitive   = true
}

variable "openweather_daily_budget" {
  description = "Max OpenWeather API calls per day. Blank lets the code default (800) apply."
  type        = string
  default     = ""
}

variable "bedrock_embed_model_id" {
  description = "Bedrock embedding model ID for the chat RAG corpus. Blank lets the code default (amazon.titan-embed-text-v2:0) apply."
  type        = string
  default     = ""
}

variable "chat_enabled" {
  description = "Incident kill switch for new chat turns. Use '0' to return 503 before any model or persistence work."
  type        = string
  default     = "1"
  validation {
    condition     = contains(["0", "1"], var.chat_enabled)
    error_message = "chat_enabled must be '0' or '1'."
  }
}

variable "sprout_integration_enabled" {
  description = "Set to '1' to route plant-care chat through the first-party Sprout service."
  type        = string
  default     = ""
  validation {
    condition     = contains(["", "1"], var.sprout_integration_enabled)
    error_message = "sprout_integration_enabled must be blank or '1'."
  }
}

variable "sprout_api_url" {
  description = "Base URL of the hosted Sprout API."
  type        = string
  default     = ""
  validation {
    condition = (
      var.sprout_api_url == "" ||
      can(regex("^https://api\\.sprout\\.chelseakr\\.com/?$", var.sprout_api_url))
    )
    error_message = "sprout_api_url must be blank or https://api.sprout.chelseakr.com."
  }
}

variable "sprout_integration_secret_id" {
  description = "Secrets Manager id containing the shared Sprout HMAC secret."
  type        = string
  default     = ""
}

# Native push (APNs/FCM). Android is deferred (iOS first, 2026-10-05), so this
# is blank everywhere: the Firebase project it would name does not exist yet
# (docs/native-push-setup.md). While it is blank the notification Lambdas get
# no Secrets Manager grant beyond a deliberately nonexistent secret, and
# services/fcmNotifier.ts never makes a call.
variable "fcm_service_account_secret_id" {
  description = "Secrets Manager id (name or ARN) holding the Firebase service-account JSON for ANDROID native push (FCM). Blank disables Android device push."
  type        = string
  default     = ""
}

# iOS native push goes to APNs directly, not through FCM: the iOS shell
# registers a raw APNs token, which FCM cannot deliver to without the Firebase
# iOS SDK in the app (services/apnsNotifier.ts). The secret holds
# {"keyId","teamId","privateKey"} from Apple Developer -> Keys.
variable "apns_auth_key_secret_id" {
  description = "Secrets Manager id (name or ARN) holding the APNs auth key JSON ({keyId, teamId, privateKey}) for iOS native push. Blank disables iOS device push."
  type        = string
  default     = ""
}

variable "apns_environment" {
  description = "APNs gateway: \"production\" for TestFlight/App Store builds, \"sandbox\" for builds run from Xcode."
  type        = string
  default     = "production"
  validation {
    condition     = contains(["production", "sandbox"], var.apns_environment)
    error_message = "apns_environment must be \"production\" or \"sandbox\"."
  }
}

# The native push switch. OFF until the owner setup in
# docs/native-push-setup.md is done and verified on a device: while false no
# device push is sent and the apps never offer it, whatever credentials exist.
variable "native_push_enabled" {
  description = "Turn native (APNs/FCM) push on. False keeps it off end to end: no sends, and the apps hide the opt-in."
  type        = bool
  default     = false
}

# The plant passport import switch (#676). OFF: the three passport routes
# answer 404 PASSPORT_IMPORT_DISABLED, no passport link can be made, and the
# recipient page shows the plain cutting card it always has. Turning it on adds
# one Lambda environment variable and nothing else; the routes themselves are
# wired regardless (an API Gateway route that answers 404 is inert).
variable "passport_import_enabled" {
  description = "Turn the plant passport import on (#676). False keeps it off end to end: the routes answer 404 PASSPORT_IMPORT_DISABLED and the apps show nothing new. The plan for flipping it must show only aws_lambda_function.handlers[\"plants\"] updating in place (its environment)."
  type        = bool
  default     = false
}

# Plant.id identify monthly meter. "1" ENFORCES the per-household monthly cap;
# blank only tracks usage (beta default). Production sets "1" so the real
# per-call Plant.id credit can't be cost-amplified by concurrency.
variable "identify_metering_enabled" {
  description = "Set to '1' to enforce the Plant.id identify monthly meter. Blank only tracks usage without blocking."
  type        = string
  default     = ""
}

# --- AI inference cost caps (per household per UTC calendar month) ---
#
# Strings, so "" can mean "use the code default" (same convention as
# perenual_daily_budget / chat_budget_*). With every one of these blank the
# Lambdas behave exactly as they did before the variables existed: a flat 200
# leaf-health checks for every tier and 250k input / 50k output chat tokens
# for every tier. Caps are per household and divide across its members
# (Greenhouse allows 50), so choose them per tier, not per person.
#
# Leaf-health (services/leafHealthBudget.ts). A blank per-tier value inherits
# the flat one; setting ANY per-tier value switches the handler to a plan
# lookup (one extra DynamoDB read per check — the same read identify already
# makes). "0" disables the cap for that tier.
variable "leaf_health_monthly_cap" {
  description = "Flat monthly leaf-health check cap per household, applied to every tier without a per-tier override. Blank = code default (200). '0' = unlimited."
  type        = string
  default     = ""

  validation {
    condition     = var.leaf_health_monthly_cap == "" || can(regex("^[0-9]+$", var.leaf_health_monthly_cap))
    error_message = "leaf_health_monthly_cap must be blank or a non-negative integer."
  }
}

variable "leaf_health_monthly_cap_seedling" {
  description = "Monthly leaf-health check cap for Seedling (free) households. Blank = inherit leaf_health_monthly_cap. '0' = unlimited."
  type        = string
  default     = ""

  validation {
    condition     = var.leaf_health_monthly_cap_seedling == "" || can(regex("^[0-9]+$", var.leaf_health_monthly_cap_seedling))
    error_message = "leaf_health_monthly_cap_seedling must be blank or a non-negative integer."
  }
}

variable "leaf_health_monthly_cap_garden" {
  description = "Monthly leaf-health check cap for Garden households. Blank = inherit leaf_health_monthly_cap. '0' = unlimited."
  type        = string
  default     = ""

  validation {
    condition     = var.leaf_health_monthly_cap_garden == "" || can(regex("^[0-9]+$", var.leaf_health_monthly_cap_garden))
    error_message = "leaf_health_monthly_cap_garden must be blank or a non-negative integer."
  }
}

variable "leaf_health_monthly_cap_greenhouse" {
  description = "Monthly leaf-health check cap for Greenhouse households. Blank = inherit leaf_health_monthly_cap. '0' = unlimited."
  type        = string
  default     = ""

  validation {
    condition     = var.leaf_health_monthly_cap_greenhouse == "" || can(regex("^[0-9]+$", var.leaf_health_monthly_cap_greenhouse))
    error_message = "leaf_health_monthly_cap_greenhouse must be blank or a non-negative integer."
  }
}

# Whether this environment is allowed to answer a leaf-health check with the
# canned demo assessment when Bedrock refuses it. FALSE by default, and that
# default is the point: an environment that is supposed to reach Bedrock must
# surface a credential or model-access regression as a 503 the api-5xx alarm
# can see, not as a fixture at HTTP 200 that reads like a real assessment of
# someone's plant. Set true only for a preview/dev environment whose Lambda
# role genuinely has no Bedrock access.
variable "leaf_health_demo" {
  description = "Allow the canned demo leaf-health assessment when Bedrock refuses this deployment. True ONLY for an environment with no Bedrock access."
  type        = bool
  default     = false
}

# Chat (services/chat/budget.ts). The flat pair has been declared in
# modules/api/variables.tf since the chat budget shipped, but never at this
# level and never passed through main.tf — so a tfvars value was silently
# dropped (an undeclared variable is only a warning) and the code default
# always ran. Declared here so the cap is settable per environment; blank
# keeps today's default. The per-tier pairs work like leaf-health's: a blank
# per-tier value inherits the flat one for that counter, and setting ANY
# per-tier value makes the guard tier-aware. The turn already reads the
# household's plan for its Garden-and-up gate, so tiering adds no read to a
# turn; GET /chat/budget gains one. NOTE: unlike the leaf-health caps, "0"
# here is NOT unlimited — the code reads it as a zero budget and 429s every
# turn — so the validation refuses it on all eight; to lift a cap, raise it.
variable "chat_budget_input_tokens" {
  description = "Per-household monthly chat input-token cap. Blank = code default (250000). Must be a positive integer when set; '0' is not 'unlimited'."
  type        = string
  default     = ""

  validation {
    condition     = var.chat_budget_input_tokens == "" || can(regex("^[1-9][0-9]*$", var.chat_budget_input_tokens))
    error_message = "chat_budget_input_tokens must be blank or a positive integer ('0' would block every chat turn)."
  }
}

variable "chat_budget_output_tokens" {
  description = "Per-household monthly chat output-token cap. Blank = code default (50000). Must be a positive integer when set; '0' is not 'unlimited'."
  type        = string
  default     = ""

  validation {
    condition     = var.chat_budget_output_tokens == "" || can(regex("^[1-9][0-9]*$", var.chat_budget_output_tokens))
    error_message = "chat_budget_output_tokens must be blank or a positive integer ('0' would block every chat turn)."
  }
}

variable "chat_budget_input_tokens_seedling" {
  description = "Monthly chat input-token cap for Seedling (free) households. Blank = inherit chat_budget_input_tokens. Must be a positive integer when set; '0' is not 'unlimited'."
  type        = string
  default     = ""

  validation {
    condition     = var.chat_budget_input_tokens_seedling == "" || can(regex("^[1-9][0-9]*$", var.chat_budget_input_tokens_seedling))
    error_message = "chat_budget_input_tokens_seedling must be blank or a positive integer ('0' would block every chat turn)."
  }
}

variable "chat_budget_output_tokens_seedling" {
  description = "Monthly chat output-token cap for Seedling (free) households. Blank = inherit chat_budget_output_tokens. Must be a positive integer when set; '0' is not 'unlimited'."
  type        = string
  default     = ""

  validation {
    condition     = var.chat_budget_output_tokens_seedling == "" || can(regex("^[1-9][0-9]*$", var.chat_budget_output_tokens_seedling))
    error_message = "chat_budget_output_tokens_seedling must be blank or a positive integer ('0' would block every chat turn)."
  }
}

variable "chat_budget_input_tokens_garden" {
  description = "Monthly chat input-token cap for Garden households. Blank = inherit chat_budget_input_tokens. Must be a positive integer when set; '0' is not 'unlimited'."
  type        = string
  default     = ""

  validation {
    condition     = var.chat_budget_input_tokens_garden == "" || can(regex("^[1-9][0-9]*$", var.chat_budget_input_tokens_garden))
    error_message = "chat_budget_input_tokens_garden must be blank or a positive integer ('0' would block every chat turn)."
  }
}

variable "chat_budget_output_tokens_garden" {
  description = "Monthly chat output-token cap for Garden households. Blank = inherit chat_budget_output_tokens. Must be a positive integer when set; '0' is not 'unlimited'."
  type        = string
  default     = ""

  validation {
    condition     = var.chat_budget_output_tokens_garden == "" || can(regex("^[1-9][0-9]*$", var.chat_budget_output_tokens_garden))
    error_message = "chat_budget_output_tokens_garden must be blank or a positive integer ('0' would block every chat turn)."
  }
}

variable "chat_budget_input_tokens_greenhouse" {
  description = "Monthly chat input-token cap for Greenhouse households. Blank = inherit chat_budget_input_tokens. Must be a positive integer when set; '0' is not 'unlimited'."
  type        = string
  default     = ""

  validation {
    condition     = var.chat_budget_input_tokens_greenhouse == "" || can(regex("^[1-9][0-9]*$", var.chat_budget_input_tokens_greenhouse))
    error_message = "chat_budget_input_tokens_greenhouse must be blank or a positive integer ('0' would block every chat turn)."
  }
}

variable "chat_budget_output_tokens_greenhouse" {
  description = "Monthly chat output-token cap for Greenhouse households. Blank = inherit chat_budget_output_tokens. Must be a positive integer when set; '0' is not 'unlimited'."
  type        = string
  default     = ""

  validation {
    condition     = var.chat_budget_output_tokens_greenhouse == "" || can(regex("^[1-9][0-9]*$", var.chat_budget_output_tokens_greenhouse))
    error_message = "chat_budget_output_tokens_greenhouse must be blank or a positive integer ('0' would block every chat turn)."
  }
}

variable "sms_notifications_enabled" {
  description = "Set to '1' only after this region has SMS production access and an approved origination identity. Blank keeps paid SMS disabled."
  type        = string
  default     = ""

  validation {
    condition     = contains(["", "1"], var.sms_notifications_enabled)
    error_message = "sms_notifications_enabled must be blank or '1'."
  }
}

variable "web_push_vapid_public_key" {
  description = "VAPID public key shared by the browser build and notification Lambdas. Blank disables background web push."
  type        = string
  default     = ""
}

variable "web_push_vapid_private_key" {
  description = "VAPID private key used only by notification Lambdas. Supply through a protected TF_VAR secret, never the frontend build."
  type        = string
  default     = ""
  sensitive   = true
}

variable "web_push_vapid_subject" {
  description = "VAPID contact URI, normally mailto:hello@example.com. Required when a key pair is configured."
  type        = string
  default     = ""

  validation {
    condition = (
      var.web_push_vapid_subject == "" ||
      startswith(var.web_push_vapid_subject, "mailto:") ||
      startswith(var.web_push_vapid_subject, "https://")
    )
    error_message = "web_push_vapid_subject must be blank or start with mailto: or https://."
  }
}

# --- Observability and optional analytics fan-out ---
variable "git_sha" {
  description = "Git SHA deployed by CI. Added to structured logs and optional Sentry releases."
  type        = string
  default     = ""
}

variable "sentry_dsn" {
  description = "Optional backend Sentry DSN. Blank keeps the first-party CloudWatch baseline only."
  type        = string
  default     = ""
  sensitive   = true
}

variable "sentry_traces_sample_rate" {
  description = "Optional backend Sentry trace sample rate, for example 0.1."
  type        = string
  default     = ""
}

variable "posthog_key" {
  description = "Optional PostHog project key for server-side conversion fan-out."
  type        = string
  default     = ""
  sensitive   = true
}

variable "posthog_host" {
  description = "Optional PostHog capture host."
  type        = string
  default     = "https://us.i.posthog.com"
}

# --- Stripe ---
# Mirrors modules/api/variables.tf. These MUST be declared here too: Terraform
# only warns (and silently drops the value) on an undeclared variable passed
# via -var-file or TF_VAR_*, so without these, prod's price ids and the
# CI-injected secret key/webhook secret never reach the Lambdas even though
# terraform.tfvars and cd-production.yml both set them.
variable "stripe_secret_key" {
  description = "Stripe API secret key (sk_test_... or sk_live_...). Required for billing checkout. Prefer SSM/secret-ref over plaintext tfvar."
  type        = string
  default     = ""
  sensitive   = true
}

variable "stripe_webhook_secret" {
  description = "Stripe webhook signing secret. Required for /billing/webhook to verify signatures."
  type        = string
  default     = ""
  sensitive   = true
}

variable "stripe_price_id_garden" {
  description = "LEGACY (ADR 0042): the Stripe price ID Garden MONTHLY was sold at until 2026-11-07 ($4.99/mo). Not sold any more; kept so households that bought at $4.99 keep renewing and the webhook still maps the price to Garden. Never archive the price while a subscription is on it."
  type        = string
  default     = ""
}

variable "stripe_price_id_garden_annual" {
  description = "LEGACY (ADR 0042): the Stripe price ID Garden ANNUAL was sold at until 2026-09-02 ($39.99/yr, withdrawn by ADR 0012). Not sold any more; kept so households still on it keep renewing and the webhook still maps the price to Garden."
  type        = string
  default     = ""
}

variable "stripe_price_id_garden_299" {
  description = "Stripe price ID for the Garden tier MONTHLY at $2.99/mo (ADR 0042, the current price). Set together with stripe_price_id_garden_annual_2499: the commercial_gate_guard precondition refuses a plan with exactly one of the pair set, and GET /billing/plans publishes Garden as unavailable while this is blank. Create the price under the existing Garden product in Stripe; the amount is in the variable name because a Stripe price's amount can never change."
  type        = string
  default     = ""
}

variable "stripe_price_id_garden_annual_2499" {
  description = "Stripe price ID for the Garden tier ANNUAL at $24.99/yr (ADR 0042, the current price). Set together with stripe_price_id_garden_299; the same precondition refuses a plan with exactly one of the pair set, and GET /billing/plans publishes Garden yearly as unavailable while this is blank."
  type        = string
  default     = ""
}

variable "stripe_price_id_garden_lifetime" {
  description = "Stripe price ID for the Garden tier LIFETIME one-time payment ($149). Required for /billing/checkout with interval=lifetime."
  type        = string
  default     = ""
}

variable "stripe_price_id_greenhouse" {
  description = "Stripe price ID for the Greenhouse tier MONTHLY ($9.99/mo). Required for /billing/checkout monthly."
  type        = string
  default     = ""
}

variable "stripe_price_id_greenhouse_annual" {
  description = "Stripe price ID for the Greenhouse tier ANNUAL ($79.99/yr). Required for /billing/checkout with interval=year."
  type        = string
  default     = ""
}

variable "stripe_price_id_identify_top_up" {
  description = "Stripe ONE-TIME price ID for the identification top-up pack (20 identifications, $1.99; ADR 0019). Optional: blank means the pack is not for sale and POST /billing/top-up/checkout answers 400 TOP_UP_NOT_CONFIGURED. Never a fallback price."
  type        = string
  default     = ""
}

variable "stripe_price_id_gift_garden_month" {
  description = "Stripe ONE-TIME price ID for ONE gift month of Garden ($2.99, the monthly price; ADR 0028 and ADR 0042). Charged with quantity = months. Optional: blank means Garden cannot be given as a gift and POST /billing/gift/checkout answers 400 GIFT_NOT_CONFIGURED. Never a fallback price."
  type        = string
  default     = ""
}

variable "stripe_price_id_gift_greenhouse_month" {
  description = "Stripe ONE-TIME price ID for ONE gift month of Greenhouse ($9.99, the monthly price; ADR 0028). Charged with quantity = months. Optional: blank means Greenhouse cannot be given as a gift and POST /billing/gift/checkout answers 400 GIFT_NOT_CONFIGURED. Never a fallback price."
  type        = string
  default     = ""
}

variable "stripe_automatic_tax_enabled" {
  description = "Set to exactly '1' to pass automatic_tax to every Stripe Checkout Session (plan, identification pack, gift). Prerequisites, all in the Stripe Dashboard: Stripe Tax active with the head-office address confirmed; tax code txcd_10103000 (Software as a service, personal use) on EVERY product sold (Garden, Greenhouse, Identification pack), because with the flag on the backend refuses to sell a price whose product carries any other code or none (backend/src/services/stripePrices.ts); a tax registration for each state collected in (California from 2027-01-01). The flag only shapes NEW Checkout Sessions: a subscription that already exists keeps automatic_tax off until it is updated in Stripe (Tax > Migrations)."
  type        = string
  default     = ""
}

# Runtime half of the two-key commercial gate; commercial-status.json is the
# other half and both must open. Defaults closed, so enabling payments is
# always an explicit, reviewable per-environment tfvars change.
variable "payments_enabled" {
  description = "Set to the exact string \"1\" to permit Stripe Checkout and billing-portal session creation. Any other value keeps payment activity disabled."
  type        = string
  default     = "0"

  validation {
    condition     = contains(["0", "1"], var.payments_enabled)
    error_message = "payments_enabled must be exactly \"0\" or \"1\". The backend compares this to the literal string \"1\"; near-misses such as \"true\", \"01\", or a padded value silently disable payments."
  }
}

# Apple In-App Purchase for the iPhone app (ADR 0041). Defaults closed, like
# payments_enabled: turning it on is a reviewed per-environment tfvars change.
variable "app_store_billing_enabled" {
  description = "Set to the exact string \"1\" to open Apple In-App Purchase for the iPhone app (the /billing/app-store/* routes). Requires payments_enabled = \"1\" to take effect."
  type        = string
  default     = "0"

  validation {
    condition     = contains(["0", "1"], var.app_store_billing_enabled)
    error_message = "app_store_billing_enabled must be exactly \"0\" or \"1\". The backend compares it to the literal string \"1\"."
  }
}

# Which App Store environments' signed transactions grant a plan (ADR 0045).
# Production only by default. "Production,Sandbox" is an opt-in an environment
# makes in its own tfvars: staging always, production only for the days App
# Review needs it.
variable "app_store_environments" {
  description = "App Store environments whose transactions grant entitlement: \"Production\" (default) or \"Production,Sandbox\". Sandbox purchases are free, so accept them only where that is intended."
  type        = string
  default     = "Production"

  validation {
    condition     = contains(["Production", "Production,Sandbox"], var.app_store_environments)
    error_message = "app_store_environments must be exactly \"Production\" or \"Production,Sandbox\"."
  }
}

# Manual confirmation gate: Stripe price ids look identical in test and live
# mode, so Terraform can't verify stripe_price_id_* actually match the mode of
# stripe_secret_key. This must be deliberately flipped to true (see the check
# block in main.tf, which warns on plan/apply if a live-looking secret key is
# paired with this still false).
variable "stripe_price_ids_are_live" {
  description = "Set true only after manually confirming every stripe_price_id_* was created in the SAME Stripe mode (test/live) as stripe_secret_key."
  type        = bool
  default     = false
}

# The scope of the attestation above. `stripe_price_ids_are_live` is a bare
# boolean, so it says "I checked" without saying WHAT was checked: once true,
# it stays true while price ids are added, swapped or re-pasted underneath it,
# and nothing notices. That is not hypothetical — the identification top-up id
# (ADR 0019) was added to production on 2026-09-12 under an attestation dated
# 2026-09-02 that names five ids, and the only thing that would have flagged it
# was a `check` block, which warns and lets the apply proceed.
#
# So the attestation names the ids it covers, and a PRECONDITION on
# terraform_data.commercial_gate_guard refuses a live-mode apply that ships a
# price id absent from this list. Adding a sixth id now FAILS the plan instead
# of warning past it.
#
# Naming the ids rather than counting them is deliberate: a count catches an
# added id but not a swapped one, and pasting a test-mode id over a live one is
# precisely the mistake this attestation exists to prevent.
#
# The check is one-directional on purpose. Every id IN USE must be attested; an
# attested id no longer in use is left alone, because a price nothing
# references cannot charge anyone, and failing on it would add churn without
# adding safety.
#
# Default is empty, which BLOCKS rather than passes: an environment that pairs
# a live key with open payments and no attested list cannot apply.
variable "stripe_price_ids_attested" {
  description = "The exact Stripe price ids the stripe_price_ids_are_live attestation covers. Every non-empty stripe_price_id_* must appear here before a live-mode apply with payments_enabled=\"1\" is allowed. Re-attest by adding the new id here in the same reviewed change that introduces it."
  type        = list(string)
  default     = []

  validation {
    condition     = length(var.stripe_price_ids_attested) == length(toset(var.stripe_price_ids_attested))
    error_message = "stripe_price_ids_attested contains a duplicate. Each attested price id must appear exactly once, so the list reads as the literal set of ids the owner confirmed."
  }

  validation {
    condition     = alltrue([for id in var.stripe_price_ids_attested : startswith(id, "price_")])
    error_message = "stripe_price_ids_attested must contain Stripe price ids (price_...). A product id, a lookup key, or a placeholder here would silently attest nothing."
  }
}
