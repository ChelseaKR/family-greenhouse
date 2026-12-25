terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.iam]
    }
  }
}

# Account id for scoping IAM resource ARNs (e.g. the SES send fallback below).
data "aws_caller_identity" "current" {}

locals {
  # Web origin first — backend link-building falls back to the FIRST entry of
  # the comma-joined ALLOWED_ORIGIN env (middleware/handler.ts
  # firstAllowedOrigin), so order matters here.
  allowed_origins = concat([var.allowed_origin], var.native_app_origins)
  # AWS managed CORS accepts only HTTP(S) origins. Keep the full exact list in
  # ALLOWED_ORIGIN for Lambda-owned responses, but filter custom WebView
  # schemes (notably capacitor:// on iOS) out of API Gateway / Function URL.
  # Native shells use CapacitorHttp and do not depend on browser CORS. Do NOT
  # remove this managed block: it also stamps Gateway-owned JWT 401 responses,
  # which the website must read in order to run its refresh-token flow.
  managed_cors_origins = [
    for origin in local.allowed_origins : origin
    if can(regex("^https?://", origin))
  ]
  # The Sprout SDK accepts either a Secrets Manager name or a full ARN.
  # Secret-name ARNs carry an AWS-generated suffix, so a name needs a trailing
  # wildcard. When Sprout is disabled, point at a deliberately nonexistent
  # secret instead of granting the role access to every secret in the account.
  sprout_secret_arn = var.sprout_integration_secret_id == "" ? "arn:aws:secretsmanager:*:${data.aws_caller_identity.current.account_id}:secret:family-greenhouse/sprout-disabled" : (
    startswith(var.sprout_integration_secret_id, "arn:") ? var.sprout_integration_secret_id : "arn:aws:secretsmanager:*:${data.aws_caller_identity.current.account_id}:secret:${var.sprout_integration_secret_id}*"
  )
  # The Firebase service-account JSON that services/fcmNotifier.ts signs its
  # FCM HTTP v1 access tokens with. Same name-or-ARN handling and the same
  # nonexistent-secret sentinel as Sprout above: this is unset in every
  # environment today, and pointing the grant at a secret that does not exist
  # is how "device push is not configured" avoids becoming "the notification
  # Lambdas may read every secret in the account".
  fcm_secret_arn = var.fcm_service_account_secret_id == "" ? "arn:aws:secretsmanager:*:${data.aws_caller_identity.current.account_id}:secret:family-greenhouse/fcm-disabled" : (
    startswith(var.fcm_service_account_secret_id, "arn:") ? var.fcm_service_account_secret_id : "arn:aws:secretsmanager:*:${data.aws_caller_identity.current.account_id}:secret:${var.fcm_service_account_secret_id}*"
  )
  # The APNs auth key services/apnsNotifier.ts signs its provider tokens with
  # (iOS goes to APNs directly). Same sentinel pattern: blank grants a secret
  # that does not exist.
  apns_secret_arn = var.apns_auth_key_secret_id == "" ? "arn:aws:secretsmanager:*:${data.aws_caller_identity.current.account_id}:secret:family-greenhouse/apns-disabled" : (
    startswith(var.apns_auth_key_secret_id, "arn:") ? var.apns_auth_key_secret_id : "arn:aws:secretsmanager:*:${data.aws_caller_identity.current.account_id}:secret:${var.apns_auth_key_secret_id}*"
  )
}

# API Gateway
resource "aws_apigatewayv2_api" "main" {
  name          = "${var.project_name}-api-${var.environment}"
  protocol_type = "HTTP"

  cors_configuration {
    allow_origins = local.managed_cors_origins
    allow_methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
    # X-Household-Id pins a non-default household per request (see
    # docs/multi-household.md). X-Cognito-Access-Token carries the Cognito
    # access token alongside the ID token for Cognito-direct calls (see
    # docs/security-review-2026-05-31.md token-split fix). Both must be
    # declared here or strict browsers (Safari, Firefox) reject the
    # preflight before the request reaches Lambda — failure mode is a
    # silent CORS block with no log on our side.
    allow_headers     = ["Content-Type", "Authorization", "X-Household-Id", "X-Cognito-Access-Token", "X-Tag-Pin"]
    allow_credentials = true
    max_age           = 300
  }

  tags = {
    Name = "${var.project_name}-api-${var.environment}"
  }
}

resource "aws_apigatewayv2_stage" "main" {
  api_id      = aws_apigatewayv2_api.main.id
  name        = var.environment
  auto_deploy = true

  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.api_gateway.arn
    format = jsonencode({
      requestId               = "$context.requestId"
      ip                      = "$context.identity.sourceIp"
      requestTime             = "$context.requestTime"
      httpMethod              = "$context.httpMethod"
      routeKey                = "$context.routeKey"
      status                  = "$context.status"
      responseLength          = "$context.responseLength"
      responseLatency         = "$context.responseLatency"
      integrationLatency      = "$context.integrationLatency"
      integrationStatus       = "$context.integrationStatus"
      integrationErrorMessage = "$context.integrationErrorMessage"
      errorMessage            = "$context.error.message"
    })
  }

  default_route_settings {
    throttling_burst_limit = 100
    throttling_rate_limit  = 50
  }
}

resource "aws_cloudwatch_log_group" "api_gateway" {
  name              = "/aws/apigateway/${var.project_name}-${var.environment}"
  retention_in_days = 30
}

# Cognito Authorizer
resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.main.id
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]
  name             = "cognito"

  jwt_configuration {
    audience = [var.cognito_client_id]
    issuer   = "https://cognito-idp.${data.aws_region.current.name}.amazonaws.com/${var.cognito_user_pool_id}"
  }
}

data "aws_region" "current" {}

# Lambda IAM Role
resource "aws_iam_role" "lambda" {
  provider = aws.iam

  name                 = "${var.project_name}-lambda-${var.environment}"
  permissions_boundary = var.permissions_boundary_arn == "" ? null : var.permissions_boundary_arn

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
      }
    ]
  })
}

resource "aws_iam_role_policy" "lambda" {
  name = "${var.project_name}-lambda-policy-${var.environment}"
  role = aws_iam_role.lambda.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "logs:CreateLogGroup",
          "logs:CreateLogStream",
          "logs:PutLogEvents"
        ]
        Resource = "arn:aws:logs:*:*:*"
      },
      {
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:BatchWriteItem",
          "dynamodb:ConditionCheckItem",
          "dynamodb:Query",
          "dynamodb:Scan"
        ]
        Resource = [
          var.dynamodb_table_arn,
          "${var.dynamodb_table_arn}/index/*"
        ]
      },
      {
        # The household members list reads every member's email-suppression
        # row in one call (services/emailSuppression.getDeliveryStates, run by
        # the households Lambda). Without this action that read was denied on
        # every call, so every roster showed "delivery unknown". Its own
        # statement, on the table alone: BatchGetItem cannot read an index, and
        # it reads nothing GetItem above cannot already read row by row.
        Effect   = "Allow"
        Action   = ["dynamodb:BatchGetItem"]
        Resource = var.dynamodb_table_arn
      },
      {
        Effect = "Allow"
        Action = [
          "s3:PutObject",
          "s3:GetObject",
          "s3:DeleteObject",
          # Production image buckets are versioned. Erasure must remove the
          # underlying versions, not merely create another delete marker.
          "s3:DeleteObjectVersion"
        ]
        Resource = "${var.images_bucket_arn}/*"
      },
      {
        # Plant/account deletion enumerates every image below the plant prefix.
        # ListBucket is a bucket-level action and cannot share the object ARN
        # above; keep it constrained to the prefixes the API manages:
        # `plants/` (live photos, served only through URLs this role signs,
        # ADR 0033) and `trash/` (the household trash, #670 — never signed).
        Effect = "Allow"
        Action = [
          "s3:ListBucket",
          "s3:ListBucketVersions"
        ]
        Resource = var.images_bucket_arn
        Condition = {
          StringLike = {
            "s3:prefix" = ["plants/*", "trash/*"]
          }
        }
      },
      {
        Effect = "Allow"
        Action = [
          "cognito-idp:AdminGetUser",
          "cognito-idp:AdminUpdateUserAttributes",
          # DELETE /me removes the caller from Cognito after application data
          # is erased. Without this grant the endpoint completes its DDB work
          # and then returns 500, leaving the login identity behind.
          "cognito-idp:AdminDeleteUser"
        ]
        Resource = "arn:aws:cognito-idp:*:*:userpool/${var.cognito_user_pool_id}"
      },
      {
        # Outbound app email via SES — reminders, digests, the welcome mail and
        # the billing-lifecycle mail (ADR 0023). One role serves every handler
        # Lambda, so no per-handler grant is needed; only the SES_FROM_EMAIL
        # environment variable is per-handler. Scoped to the verified domain identity when
        # one is provisioned (prod). Identity-less environments (dev/staging
        # without a domain) can't send at all — no identity is verified — but
        # rather than fall back to "*", scope to THIS account's SES identities
        # so the grant can never apply outside the account even if one is later
        # verified.
        Effect = "Allow"
        Action = [
          "ses:SendEmail",
          "ses:SendRawEmail"
        ]
        Resource = var.ses_identity_arn == "" ? "arn:aws:ses:*:${data.aws_caller_identity.current.account_id}:identity/*" : var.ses_identity_arn
      },
      {
        # Sending WITH a configuration set is authorized against the identity
        # above on the v1 SendEmail API, but the configuration-set ARN is a
        # separate resource type on the v2 API and in SES's own condition keys.
        # Granting it explicitly means a later move to SendEmailV2 (which
        # multipart HTML and List-Unsubscribe headers will need) doesn't fail
        # with an opaque AccessDenied on the first send.
        Effect   = "Allow"
        Action   = ["ses:SendEmail", "ses:SendRawEmail"]
        Resource = "arn:aws:ses:*:${data.aws_caller_identity.current.account_id}:configuration-set/*"
      },
      {
        # The confirm-reminder pass in the hourly `reminders` Lambda
        # (backend/src/services/confirmReminders.ts) reads the SES ACCOUNT-level
        # suppression list before asking Cognito to resend a confirmation code.
        # Cognito sends through SES with no configuration set, so a bounce or a
        # complaint on the ORIGINAL confirmation email is recorded only on that
        # list, never on the application's own. Read-only. SES defines no
        # resource type for this action, so it cannot be scoped below "*".
        Effect   = "Allow"
        Action   = ["ses:GetSuppressedDestination"]
        Resource = "*"
      },
      {
        # Reminder SMS via SNS. Resource "*" is REQUIRED by AWS here:
        # publishing directly to a phone number has no ARN to scope to (only
        # topic publishes do), so this cannot be tightened further. Web push
        # needs no IAM (VAPID over HTTPS).
        Effect   = "Allow"
        Action   = ["sns:Publish"]
        Resource = "*"
      },
      {
        # Send failed async invocations to the dead-letter queue.
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.lambda_dlq.arn
      },
      {
        # Bedrock for the chat handler. Two ARN shapes are needed:
        #   - The foundation-model ARN (the underlying Claude or Titan
        #     weights) is global (no account in the ARN).
        #   - The inference-profile ARN is account-scoped. Newer Claude
        #     families (Sonnet 4.5+, Opus 4.5+, Haiku 4.5+) on Bedrock
        #     can ONLY be invoked through an inference profile — direct
        #     foundation-model invocation returns ValidationException.
        # AWS requires the caller to hold permission on BOTH the profile
        # ARN and the underlying FM ARNs.
        Effect = "Allow"
        Action = [
          "bedrock:InvokeModel",
          "bedrock:InvokeModelWithResponseStream",
        ]
        Resource = [
          "arn:aws:bedrock:*::foundation-model/anthropic.claude-*",
          "arn:aws:bedrock:*::foundation-model/amazon.titan-embed-*",
          "arn:aws:bedrock:*:*:inference-profile/us.anthropic.claude-*",
          "arn:aws:bedrock:*:*:inference-profile/global.anthropic.claude-*",
        ]
      },
      {
        # Read-only access to encrypted Parameter Store values under the
        # `family-greenhouse/*` prefix. Used by services that fetch
        # credentials at Lambda cold start.
        Effect = "Allow"
        Action = [
          "ssm:GetParameter",
        ]
        Resource = [
          "arn:aws:ssm:*:*:parameter/family-greenhouse/*",
        ]
      },
      {
        # HMAC credential for the optional first-party Sprout chat path.
        # This action is required by services/sprout.ts when the configured
        # SecretId is used instead of the local-development literal fallback.
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = local.sprout_secret_arn
      },
      {
        # Firebase service-account JSON for Android native push (FCM), and the
        # APNs auth key for iOS native push. Read by services/fcmNotifier.ts
        # and services/apnsNotifier.ts on the reminders / notifications /
        # households Lambdas. While a secret id is blank its resource is the
        # disabled sentinel above and the code never calls Secrets Manager.
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = [local.fcm_secret_arn, local.apns_secret_arn]
      },
      {
        # Household chat-channel webhook addresses (#674, ADR 0031):
        # services/channelSecret.ts seals each one with Encrypt when an admin
        # saves it (households Lambda) and opens it with Decrypt to post
        # (households for the test post, reminders for the hourly pass).
        # Scoped to the one key, and — because this role is shared by every
        # handler Lambda — to the one encryption-context purpose, so the grant
        # cannot decrypt anything that was not sealed for this. Every
        # ciphertext is also bound to its householdId by that context.
        Effect   = "Allow"
        Action   = ["kms:Encrypt", "kms:Decrypt"]
        Resource = aws_kms_key.channel_webhooks.arn
        Condition = {
          StringEquals = {
            "kms:EncryptionContext:purpose" = "household-channel-webhook"
          }
        }
      }
    ]
  })
}

# KMS key for household chat-channel webhook addresses (#674, ADR 0031).
#
# A Discord / Slack / Matrix incoming-webhook URL is a bearer credential the
# server must REPLAY on every post, so unlike every other credential in this
# product it cannot be stored as an scrypt hash. It is encrypted directly with
# this key (Encrypt/Decrypt, no data key: the plaintext is ~120 bytes, far
# under KMS's 4 KB limit), so the application never holds key material.
#
# Cost: $1/month for the key plus $0.03 per 10,000 requests — one Decrypt per
# household with a channel per daily post.
resource "aws_kms_key" "channel_webhooks" {
  description         = "Seals household chat-channel webhook URLs for ${var.project_name} (${var.environment}). See services/channelSecret.ts."
  enable_key_rotation = true
  # A deleted key makes every stored webhook undecryptable; households would
  # have to reconnect. Long window, like the email-events key.
  deletion_window_in_days = 30
  policy                  = data.aws_iam_policy_document.channel_webhooks_kms.json

  tags = {
    Name = "${var.project_name}-channel-webhooks-${var.environment}"
  }
}

resource "aws_kms_alias" "channel_webhooks" {
  name          = "alias/${var.project_name}-channel-webhooks-${var.environment}"
  target_key_id = aws_kms_key.channel_webhooks.key_id
}

data "aws_iam_policy_document" "channel_webhooks_kms" {
  # The AWS default root statement: delegates to IAM (the Lambda role policy
  # above is the actual grant) and keeps the key manageable. Without it KMS
  # does not fall back to IAM and the key is locked to nobody.
  statement {
    sid    = "EnableAccountAdministration"
    effect = "Allow"

    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"]
    }

    actions   = ["kms:*"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy_attachment" "lambda_xray" {
  role       = aws_iam_role.lambda.name
  policy_arn = "arn:aws:iam::aws:policy/AWSXRayDaemonWriteAccess"
}

# Lambda Functions
locals {
  # One Lambda per handler group; the bundle name (esbuild output) matches the
  # key. Each group's `handler` export dispatches its routes (see
  # backend/src/middleware/router.ts).
  lambda_handlers = {
    "auth"          = "auth"
    "plants"        = "plants"
    "tasks"         = "tasks"
    "households"    = "households"
    "me"            = "me"
    "notifications" = "notifications"
    "billing"       = "billing"
    "species"       = "species"
    "climate"       = "climate"
    "apiKeys"       = "apiKeys"
    "api"           = "api"
    # Plant Tags (ADR 0016): per-plant QR labels, public scan + complete.
    "plantTags" = "plantTags"
    # Not an HTTP group — invoked by EventBridge (see the schedule below). It
    # gets an unused API integration/permission from the for_each, which is
    # harmless since no route targets it.
    "reminders" = "reminders"
    # Also EventBridge-only: weekly plants-at-risk digest + yearly recap
    # emails. One function, two rules — the constant rule input
    # ({"job": "weekly"} / {"job": "yearRecap"}) selects the routine inside
    # backend/src/handlers/digests/handler.ts.
    "digests" = "digests"
    # Also EventBridge-only: the abandoned-checkout recovery scan (proactive
    # counterpart to the #790 in-app notice) — see the schedule below and
    # backend/src/handlers/checkoutRecovery/handler.ts.
    "checkoutRecovery" = "checkoutRecovery"
    # Also not an HTTP group — SNS-invoked. The SES configuration set publishes
    # bounce/complaint/delivery events to the topic this function subscribes to
    # (see the subscription below), and the handler maintains the outbound
    # suppression list. Same harmless unused API integration as reminders.
    "emailEvents" = "emailEvents"
    # Also not an HTTP group — SES-invoked. Replies to reminder emails
    # (care+<token>@, #667 / ADR 0031) are stored by the `reply-to-act`
    # receipt rule below and handed to this function. That rule exists only
    # when var.email_reply_actions_enabled is true; until then the function is
    # deployed and receives nothing, exactly like emailEvents with no topic.
    "emailReplies" = "emailReplies"
    # Bedrock-backed plant care chatbot. Memory + timeout are higher than the
    # default because a turn can run up to 5 tool calls, each one a Bedrock
    # InvokeModel that takes 2-6 seconds.
    "chat" = "chat"
  }
}

# Non-secret environment shared by every backend Lambda. Provider credentials
# are added only to the handlers that use them below; in particular, the
# public Function URL for chat streaming must never inherit Stripe, SES, SMS,
# VAPID, Plant.id, or other unrelated credentials.
locals {
  lambda_environment = {
    # The process zone every backend Lambda runs in. AWS already defaults the
    # execution environment to UTC, so this changes no behaviour — it changes
    # where the property is DECIDED (#590).
    #
    # Until #342, several date calculations were local-zone arithmetic and
    # were correct only under UTC. `getDailyCompletionCounts`
    # (services/taskService.ts) was the sharpest: it built day buckets from a
    # LOCAL midnight, stringified them through a UTC formatter, and matched
    # completions keyed by UTC date, so under any other zone a real day was
    # published as a count of zero. `completeTask`'s next-due math read the
    # process zone too. They now use explicit UTC accessors, and
    # backend/tests/unit/config/processTimeZoneIndependence.test.ts keeps it
    # that way, so this pin is defence in depth rather than load-bearing.
    #
    # Inherited, that correctness rested on an AWS platform default that a
    # runtime bump, a base-image change, or a future default could move with
    # nothing in this repository noticing. Stated here it is a setting, and
    # backend/tests/unit/config/lambdaTimeZone.test.ts fails if it is removed.
    # #342 removed the dependency itself; the pin is kept regardless.
    #
    # `TZ` is an UNRESERVED Lambda environment variable — it is Lambda's own
    # documented default (`:UTC`) and appears in the "can be extended in your
    # function configuration" list, not the reserved one — so `terraform apply`
    # accepts it rather than rejecting the whole environment block.
    TZ = "UTC"

    NODE_ENV             = var.environment
    TABLE_NAME           = var.dynamodb_table_name
    COGNITO_USER_POOL_ID = var.cognito_user_pool_id
    COGNITO_CLIENT_ID    = var.cognito_client_id
    IMAGES_BUCKET        = var.images_bucket_name
    # Comma-separated: web origin first, then the Capacitor shell origins.
    # middleware/handler.ts resolveCorsOrigins splits this; link-building
    # code uses the first entry only.
    ALLOWED_ORIGIN = join(",", local.allowed_origins)
    # FRONTEND_URL is the user-facing URL the invite + checkout flows
    # use to build links. Same value as ALLOWED_ORIGIN today; kept as a
    # separate var so a future split (e.g. checkout-success URL on a
    # different subdomain) is a tfvars change, not a code change.
    FRONTEND_URL = var.allowed_origin
    # ASSETS_BASE_URL: the base of the photo REFERENCE stored on a plant,
    # `${ASSETS_BASE_URL}/plants/{householdId}/{plantId}/...`. It names the
    # object and serves nothing: no CloudFront behavior reaches the images
    # bucket, and every response swaps the reference for a short-lived signed
    # URL (ADR 0033). Kept, and kept equal to the site origin, because stored
    # rows carry it and the upload confirm step matches against it.
    ASSETS_BASE_URL = var.allowed_origin
    # PUBLIC_API_URL: this API's externally reachable base, stage path
    # included. Email capability links (RFC 8058 one-click unsubscribe) must
    # resolve with no session, so they point at the API — pointing them at the
    # SPA origin would land on the app shell and 404. `aws_apigatewayv2_api`
    # does not depend on the Lambdas (only the integrations do), so reading it
    # here introduces no cycle. Unset means services/email/links.ts omits the
    # unsubscribe header rather than shipping a link it knows is wrong.
    PUBLIC_API_URL = "${aws_apigatewayv2_api.main.api_endpoint}/${var.environment}"
    # Source maps in stack traces: esbuild already emits them; this flag
    # tells Node 20 to actually use them when printing CloudWatch errors.
    NODE_OPTIONS = "--enable-source-maps"
    # Sentry DSNs are intentionally non-secret client ingestion identifiers.
    SENTRY_DSN                = var.sentry_dsn
    SENTRY_TRACES_SAMPLE_RATE = var.sentry_traces_sample_rate
    GIT_SHA                   = var.git_sha
  }

  stripe_environment = {
    STRIPE_SECRET_KEY     = var.stripe_secret_key
    STRIPE_WEBHOOK_SECRET = var.stripe_webhook_secret
    # Garden's two LEGACY prices ($4.99 monthly, $39.99 annual; ADR 0042) stay
    # in the environment so renewals on them still resolve to Garden. The two
    # CURRENT prices follow; the backend sells only at those.
    STRIPE_PRICE_ID_GARDEN             = var.stripe_price_id_garden
    STRIPE_PRICE_ID_GARDEN_ANNUAL      = var.stripe_price_id_garden_annual
    STRIPE_PRICE_ID_GARDEN_299         = var.stripe_price_id_garden_299
    STRIPE_PRICE_ID_GARDEN_ANNUAL_2499 = var.stripe_price_id_garden_annual_2499
    STRIPE_PRICE_ID_GARDEN_LIFETIME    = var.stripe_price_id_garden_lifetime
    STRIPE_PRICE_ID_GREENHOUSE         = var.stripe_price_id_greenhouse
    STRIPE_PRICE_ID_GREENHOUSE_ANNUAL  = var.stripe_price_id_greenhouse_annual
    STRIPE_PRICE_ID_IDENTIFY_TOP_UP    = var.stripe_price_id_identify_top_up
    # Gift subscriptions (ADR 0028): ONE-TIME prices for one gift month of each
    # paid tier, charged with quantity = months. Blank = that tier cannot be
    # given here; checkout answers 400 GIFT_NOT_CONFIGURED.
    STRIPE_PRICE_ID_GIFT_GARDEN_MONTH     = var.stripe_price_id_gift_garden_month
    STRIPE_PRICE_ID_GIFT_GREENHOUSE_MONTH = var.stripe_price_id_gift_greenhouse_month
    STRIPE_AUTOMATIC_TAX_ENABLED          = var.stripe_automatic_tax_enabled
    PAYMENTS_ENABLED                      = var.payments_enabled
    WEB_SALES_PAUSED                      = var.web_sales_paused ? "1" : "0"
    APP_STORE_BILLING_ENABLED             = var.app_store_billing_enabled
    APP_STORE_ENVIRONMENTS                = var.app_store_environments
    POSTHOG_KEY                           = var.posthog_key
    POSTHOG_HOST                          = var.posthog_host
  }

  email_environment = {
    SES_FROM_EMAIL = var.ses_from_email
    # Reply-To on the app's own sends. `hello@` is the sender; `support@` is
    # the address a human reads, so a reply to a reminder reaches somebody.
    SES_REPLY_TO = var.ses_reply_to_email
    # Attaching the configuration set is what turns bounce/complaint feedback
    # on for a message. An unset value sends without one — mail still goes out,
    # but nothing ever learns that it bounced.
    SES_CONFIGURATION_SET = var.ses_configuration_set
  }

  # Reply-to-act (#667). Both values or neither: services/email/replyAddress.ts
  # mints a reply address only when the flag is "true" AND the domain is set,
  # and the flag here is the same variable that creates the receipt rule, so a
  # reminder can never carry a reply address nothing is listening on.
  reply_environment = {
    EMAIL_REPLY_ACTIONS_ENABLED = var.email_reply_actions_enabled ? "true" : "false"
    EMAIL_REPLY_DOMAIN          = var.email_reply_actions_enabled ? var.email_reply_domain : ""
  }

  notification_environment = merge(local.email_environment, {
    WEB_PUSH_VAPID_PUBLIC_KEY  = var.web_push_vapid_public_key
    WEB_PUSH_VAPID_PRIVATE_KEY = var.web_push_vapid_private_key
    WEB_PUSH_VAPID_SUBJECT     = var.web_push_vapid_subject
    SMS_NOTIFICATIONS_ENABLED  = var.sms_notifications_enabled
    # Native push (docs/native-push-setup.md). NATIVE_PUSH_ENABLED is the
    # switch: "false" (the default) sends no device push and tells the apps
    # not to offer it, whatever credentials exist. A blank secret id keeps
    # that transport a no-op that logs one line per container and never
    # opens a socket; production names the APNs secret (iOS first) and leaves
    # FCM blank. Android goes through FCM, iOS to APNs directly
    # (services/apnsNotifier.ts explains why).
    NATIVE_PUSH_ENABLED           = var.native_push_enabled ? "true" : "false"
    FCM_SERVICE_ACCOUNT_SECRET_ID = var.fcm_service_account_secret_id
    APNS_AUTH_KEY_SECRET_ID       = var.apns_auth_key_secret_id
    APNS_ENVIRONMENT              = var.apns_environment
  })

  plant_integration_environment = {
    PLANT_ID_API_KEY          = var.plant_id_api_key
    IDENTIFY_METERING_ENABLED = var.identify_metering_enabled
    # Leaf health uses the same Bedrock model selector as chat.
    BEDROCK_CHAT_MODEL_ID = var.bedrock_chat_model_id
    # Per-household monthly leaf-health caps (services/leafHealthBudget.ts).
    # Empty = code default (flat 200); an empty per-tier value inherits the flat one.
    LEAF_HEALTH_MONTHLY_CAP            = var.leaf_health_monthly_cap
    LEAF_HEALTH_MONTHLY_CAP_SEEDLING   = var.leaf_health_monthly_cap_seedling
    LEAF_HEALTH_MONTHLY_CAP_GARDEN     = var.leaf_health_monthly_cap_garden
    LEAF_HEALTH_MONTHLY_CAP_GREENHOUSE = var.leaf_health_monthly_cap_greenhouse
    # "This environment has no Bedrock." Only then does an access error become
    # the canned demo assessment; everywhere else it is a 503 (services/leafHealth.ts).
    LEAF_HEALTH_DEMO = var.leaf_health_demo ? "1" : "0"
  }

  # The identification pack is SOLD by `billing` and OFFERED by `plants` (the
  # 402 at the monthly cap). Each needs exactly one fact from the other's
  # world, and until 2026-09-13 neither had it: `billing` could not tell whether
  # identification was configured at all, so it sold credits nobody could spend
  # (PLANT_ID_API_KEY had length 0 in production while the $1.99 pack was on
  # sale — #772 makes the sale refuse); and `plants` had neither the pack's
  # price id nor PAYMENTS_ENABLED, so its 402 never offered the pack in
  # production. Exactly those facts cross over — not the vendor's full
  # environment into billing, and not the Stripe secret into plants.
  identify_configured_environment = {
    PLANT_ID_API_KEY = var.plant_id_api_key
  }
  identify_top_up_offer_environment = {
    STRIPE_PRICE_ID_IDENTIFY_TOP_UP = var.stripe_price_id_identify_top_up
    PAYMENTS_ENABLED                = var.payments_enabled
    WEB_SALES_PAUSED                = var.web_sales_paused ? "1" : "0"
  }

  # Plant passport import (#676): the variable exists only when the switch is
  # on, so with it off the plants Lambda's environment - and the plan - is
  # unchanged, the same shape passkeys use for the auth Lambda.
  passport_import_environment = var.passport_import_enabled ? { PASSPORT_IMPORT_ENABLED = "1" } : {}

  weather_environment = {
    OPENWEATHER_API_KEY      = var.openweather_api_key
    OPENWEATHER_DAILY_BUDGET = var.openweather_daily_budget
  }

  # Household chat channel (#674): the key that seals webhook addresses. Only
  # the two Lambdas that touch a webhook get it — households (save + test
  # post) and reminders (the hourly pass). Unset anywhere else, and
  # services/channelSecret.ts refuses to seal or open without it: there is no
  # plaintext fallback.
  channel_webhook_environment = {
    CHANNEL_WEBHOOK_KMS_KEY_ID = aws_kms_key.channel_webhooks.arn
  }

  perenual_environment = {
    PERENUAL_API_KEY_PARAMETER_NAME = var.perenual_api_key_parameter_name
    PERENUAL_DAILY_BUDGET           = var.perenual_daily_budget
  }

  chat_environment = merge(local.weather_environment, {
    BEDROCK_CHAT_MODEL_ID        = var.bedrock_chat_model_id
    BEDROCK_INPUT_USD_PER_MTOK   = var.bedrock_input_usd_per_mtok
    BEDROCK_OUTPUT_USD_PER_MTOK  = var.bedrock_output_usd_per_mtok
    CHAT_ENABLED                 = var.chat_enabled
    BEDROCK_EMBED_MODEL_ID       = var.bedrock_embed_model_id
    SPROUT_INTEGRATION_ENABLED   = var.sprout_integration_enabled
    SPROUT_API_URL               = var.sprout_api_url
    SPROUT_INTEGRATION_SECRET_ID = var.sprout_integration_secret_id
    CHAT_BUDGET_INPUT_TOKENS     = var.chat_budget_input_tokens
    CHAT_BUDGET_OUTPUT_TOKENS    = var.chat_budget_output_tokens
    # Per-tier chat budgets (services/chat/budget.ts). Empty inherits the flat pair above.
    CHAT_BUDGET_INPUT_TOKENS_SEEDLING    = var.chat_budget_input_tokens_seedling
    CHAT_BUDGET_OUTPUT_TOKENS_SEEDLING   = var.chat_budget_output_tokens_seedling
    CHAT_BUDGET_INPUT_TOKENS_GARDEN      = var.chat_budget_input_tokens_garden
    CHAT_BUDGET_OUTPUT_TOKENS_GARDEN     = var.chat_budget_output_tokens_garden
    CHAT_BUDGET_INPUT_TOKENS_GREENHOUSE  = var.chat_budget_input_tokens_greenhouse
    CHAT_BUDGET_OUTPUT_TOKENS_GREENHOUSE = var.chat_budget_output_tokens_greenhouse
  })

  handler_integration_environment = {
    # Passkeys (#671): the variable is added only when on, so with it off the
    # auth Lambda's environment — and the plan — is unchanged.
    auth   = var.passkeys_enabled ? { PASSKEYS_ENABLED = "1" } : {}
    plants = merge(local.plant_integration_environment, local.perenual_environment, local.identify_top_up_offer_environment, local.passport_import_environment)
    tasks  = {}
    # Email for the welcome mail + member upgrade requests; VAPID so the
    # upgrade request can also reach admins as a browser/native push.
    households = merge(local.notification_environment, local.channel_webhook_environment)
    # SES_FROM_EMAIL: DELETE /me sends the account-deletion confirmation
    # (ADR 0023). Without it `emailNotifier.sendEmail` dry-runs and the
    # confirmation is a log line nobody reads.
    me            = local.email_environment
    notifications = merge(local.notification_environment, local.perenual_environment)
    # SES_FROM_EMAIL alongside the Stripe config: the webhook sends the
    # money-lifecycle emails (receipt, renewal notice, payment failure, card
    # expiring, cancellation — ADR 0023). Merged rather than replaced so the
    # Stripe keys are untouched.
    billing = merge(local.stripe_environment, local.email_environment, local.identify_configured_environment)
    species = local.perenual_environment
    climate = local.weather_environment
    apiKeys = {}
    api     = {}
    # Plant Tags (ADR 0016) talks to DynamoDB only — no third-party
    # integration values beyond the shared lambda_environment.
    plantTags = {}
    # Reminders also get weather: services/reminders.ts adds a rain/frost line
    # to the daily reminder ("Rain is forecast — outdoor plants likely don't
    # need watering today"), which is the exact case that advice exists for.
    # Until this is applied the Lambda has no OPENWEATHER_API_KEY, climate
    # reads raise ClimateUnavailableError('not_configured'), and the reminder
    # simply omits the line — it never asserts "no rain expected".
    # Cost: the forecast is read at most once per household per reminder run,
    # cached for an hour per ~10km cell and shared with the climate endpoint.
    reminders = merge(local.notification_environment, local.perenual_environment, local.weather_environment, local.channel_webhook_environment, local.reply_environment)
    # The digests function also runs the trialEmails job (ADR 0039). The
    # variable is added only when on, so with it off this Lambda's
    # environment, and the plan for it, are unchanged.
    digests     = merge(local.email_environment, var.trial_lifecycle_emails_enabled ? { TRIAL_LIFECYCLE_EMAILS_ENABLED = "true" } : {})
    emailEvents = {}
    chat        = local.chat_environment
    # SES only — reads billing.getHouseholdSubscription (DynamoDB) and mails
    # through emailNotifier.ts like reminders/digests, no Stripe key needed:
    # it never creates or touches a Stripe object.
    checkoutRecovery = merge(local.email_environment, {
      WEB_SALES_PAUSED = var.web_sales_paused ? "1" : "0"
    })

    # Reads the stored reply (replies/ in the inbound bucket) and answers it
    # through emailNotifier, so it needs the send config and the bucket — and
    # the reply domain even while minting is off, to resolve tokens already
    # issued (services/email/replyAddress.ts replyDomain).
    emailReplies = merge(local.email_environment, {
      EMAIL_REPLY_DOMAIN = var.email_reply_domain
      EMAIL_REPLY_BUCKET = var.inbound_mail_bucket_name
      EMAIL_REPLY_PREFIX = "replies/"
    })
  }

  handler_environments = {
    for handler in keys(local.lambda_handlers) :
    handler => merge(
      local.lambda_environment,
      local.handler_integration_environment[handler]
    )
  }

  # The streaming function runs the same chat service plus in-handler Cognito
  # verification, but receives only chat/weather integration values.
  chat_stream_environment = merge(
    local.lambda_environment,
    local.chat_environment,
    { APPLICATION_CORS_ENABLED = tostring(var.application_cors_enabled) }
  )
}

resource "aws_lambda_function" "handlers" {
  for_each = local.lambda_handlers

  function_name = "${var.project_name}-${each.key}-${var.environment}"
  role          = aws_iam_role.lambda.arn
  handler       = "handler.handler"
  # Bumped from nodejs20.x (CQ-03 — Node 22 is current LTS; CI/.nvmrc/engines
  # moved together, see CHANGELOG.md). This is a real infrastructure change —
  # applying it redeploys every Lambda function on the new runtime. Reviewed
  # here as a file edit only; `terraform apply` against real AWS is a
  # deliberate action for the maintainer to run, not something done as part
  # of this conformance-remediation pass.
  runtime = "nodejs22.x"
  # arm64 (Graviton2) is ~20% cheaper per GB-second than x86 at equal or better
  # latency. Safe here because esbuild emits pure JS with no native/prebuilt
  # binaries (no sharp/bcrypt in the dependency tree), so the bundle is
  # architecture-independent.
  architectures = ["arm64"]
  # `chat` runs Bedrock InvokeModel up to `MAX_TOOL_CALLS_PER_TURN + 1` = 6
  # times per turn (backend/src/services/chat/index.ts), and each call is
  # bounded at 25s by BEDROCK_CHAT_TIMEOUT_MS (services/chat/bedrock.ts). The
  # worst case is therefore far past 90s, so this ceiling is NOT what keeps a
  # turn in bounds and must not be read as a latency budget.
  #
  # What keeps a turn in bounds is TURN_DEADLINE_MS = 80s in
  # services/chat/index.ts — a whole-turn wall clock deliberately set BELOW
  # this timeout so the handler's `finally` still runs. That `finally`
  # reconciles the RESERVE_INPUT_TOKENS = 8000 budget reservation to real usage
  # and resolves the turn claim; a killed Lambda runs neither, so the household
  # is billed 8,000 input tokens for a turn that produced no answer and the
  # claim sits until its lease expires.
  #
  # So 90 is "the 80s turn deadline plus margin for that cleanup and for cold
  # start", not a per-call figure. Do not lower it to or below 80 without
  # lowering CHAT_TURN_DEADLINE_MS first: that inverts the ordering the
  # deadline depends on and silently restores the unreconciled-reservation bug.
  #
  # This says nothing about which model on purpose. The model is
  # var.bedrock_chat_model_id (variables.tf), whose "" default lets the Lambda
  # fall back to Haiku 4.5 (services/chat/bedrock.ts) — the ordering above
  # holds whatever that variable is pointed at, which a per-model latency
  # figure would not. The memory bump below shortens cold starts.
  timeout     = each.key == "chat" ? 90 : 30
  memory_size = each.key == "chat" ? 512 : 256

  # Cap chat concurrency to bound Bedrock spend + blast radius: a runaway
  # chat loop can't drain the 1000-account concurrency pool and brown out the
  # rest of the API. Other handlers stay unreserved (-1 = use the shared pool).
  reserved_concurrent_executions = each.key == "chat" ? 15 : -1

  filename         = "${path.module}/placeholder.zip"
  source_code_hash = filebase64sha256("${path.module}/placeholder.zip")

  environment {
    variables = local.handler_environments[each.key]
  }

  tracing_config {
    mode = "Active"
  }

  # Failed async invocations (the EventBridge-driven `reminders` Lambda) land
  # in the DLQ after Lambda's internal retries instead of vanishing. No-op for
  # the sync API-Gateway handlers, which return errors to the caller.
  dead_letter_config {
    target_arn = aws_sqs_queue.lambda_dlq.arn
  }

  tags = {
    Name = "${var.project_name}-${each.key}-${var.environment}"
  }

  lifecycle {
    ignore_changes = [
      filename,
      source_code_hash,
    ]
  }
}

resource "aws_cloudwatch_log_group" "lambda" {
  for_each = local.lambda_handlers

  name              = "/aws/lambda/${var.project_name}-${each.key}-${var.environment}"
  retention_in_days = 30
}

# Lambda Permissions for API Gateway
resource "aws_lambda_permission" "api_gateway" {
  for_each = local.lambda_handlers

  statement_id  = "AllowAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.handlers[each.key].function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

# --- Streaming chat (Lambda Function URL, SSE) -------------------------------
# API Gateway HTTP APIs cannot stream responses, so the streaming chat
# endpoint is a STANDALONE Lambda behind a Function URL with
# invoke_mode = RESPONSE_STREAM — not part of the for_each fleet above.
# Bundle: backend `dist/chat-stream.js` (src/handlers/chat/streamHandler.ts,
# an explicit esbuild entry). CD zips it as `handler.mjs` exactly like the
# other bundles, hence the same "handler.handler" handler string.
# Dedicated, least-privilege execution role for the PUBLIC streaming-chat
# Function URL (authorization_type = NONE). The sync fleet's shared role grants
# the union of every backend privilege — secretsmanager:GetSecretValue,
# cognito-idp:AdminUpdateUserAttributes, SES, SNS, S3 — none of which the chat
# path uses (it touches only DynamoDB + Bedrock; climate caches in DDB and
# calls OpenWeather over HTTPS). Putting the most internet-exposed component on
# that shared role meant a flaw in its hand-rolled JWT/SSE path (before the
# in-handler 401) could exfiltrate secrets or escalate household roles. This
# role carries ONLY what chat actually needs, so that blast radius is gone.
resource "aws_iam_role" "chat_stream" {
  provider = aws.iam

  name                 = "${var.project_name}-chat-stream-${var.environment}"
  permissions_boundary = var.permissions_boundary_arn == "" ? null : var.permissions_boundary_arn

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action    = "sts:AssumeRole"
        Effect    = "Allow"
        Principal = { Service = "lambda.amazonaws.com" }
      }
    ]
  })
}

resource "aws_iam_role_policy" "chat_stream" {
  name = "${var.project_name}-chat-stream-policy-${var.environment}"
  role = aws_iam_role.chat_stream.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:*:*:*"
      },
      {
        # Conversation persistence + the read/write tools (plants, tasks,
        # household, climate cache). Same table+indexes scope as the fleet.
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan"
        ]
        Resource = [
          var.dynamodb_table_arn,
          "${var.dynamodb_table_arn}/index/*"
        ]
      },
      {
        # Bedrock for the model turn + RAG corpus embedding. Same dual
        # foundation-model + inference-profile ARN shape as the fleet policy.
        Effect = "Allow"
        Action = [
          "bedrock:InvokeModel",
          "bedrock:InvokeModelWithResponseStream",
        ]
        Resource = [
          "arn:aws:bedrock:*::foundation-model/anthropic.claude-*",
          "arn:aws:bedrock:*::foundation-model/amazon.titan-embed-*",
          "arn:aws:bedrock:*:*:inference-profile/us.anthropic.claude-*",
          "arn:aws:bedrock:*:*:inference-profile/global.anthropic.claude-*",
        ]
      },
      {
        # The streaming and synchronous chat entry points share turnEvents(),
        # including its optional Sprout branch, so both roles need the same
        # narrowly scoped HMAC-secret read.
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = local.sprout_secret_arn
      },
      {
        # dead_letter_config target for failed async invocations.
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.lambda_dlq.arn
      }
    ]
  })
}

# Active tracing needs the same X-Ray write grant as the fleet role.
resource "aws_iam_role_policy_attachment" "chat_stream_xray" {
  role       = aws_iam_role.chat_stream.name
  policy_arn = "arn:aws:iam::aws:policy/AWSXRayDaemonWriteAccess"
}

resource "aws_lambda_function" "chat_stream" {
  function_name = "${var.project_name}-chat-stream-${var.environment}"
  role          = aws_iam_role.chat_stream.arn
  handler       = "handler.handler"
  runtime       = "nodejs22.x"
  # arm64 (Graviton2): ~20% cheaper at equal latency; pure-JS esbuild bundle is
  # architecture-independent. Same rationale as the `handlers` fleet above.
  architectures = ["arm64"]
  # Same sizing rationale as the sync `chat` member of the fleet above: up to
  # 5 Bedrock calls per turn at ~2-6s each.
  timeout     = 90
  memory_size = 512

  # Same blast-radius/Bedrock-spend cap as the sync `chat` member of the fleet
  # above: bound concurrent streaming turns so a runaway loop can't exhaust the
  # account concurrency pool.
  reserved_concurrent_executions = 15

  filename         = "${path.module}/placeholder.zip"
  source_code_hash = filebase64sha256("${path.module}/placeholder.zip")

  environment {
    variables = local.chat_stream_environment
  }

  tracing_config {
    mode = "Active"
  }

  dead_letter_config {
    target_arn = aws_sqs_queue.lambda_dlq.arn
  }

  tags = {
    Name = "${var.project_name}-chat-stream-${var.environment}"
  }

  lifecycle {
    ignore_changes = [
      filename,
      source_code_hash,
    ]
  }
}

resource "aws_cloudwatch_log_group" "chat_stream" {
  name              = "/aws/lambda/${var.project_name}-chat-stream-${var.environment}"
  retention_in_days = 30
}

# authorization_type = "NONE" is deliberate and REQUIRED here, not an
# oversight: the only alternative, AWS_IAM, demands SigV4-signed requests,
# which a browser holding only a Cognito ID token cannot produce. AuthN/AuthZ
# happen INSIDE the handler instead — it verifies the Authorization Bearer
# JWT against the Cognito user pool (aws-jwt-verify: signature, issuer,
# audience, expiry, token_use) and re-checks household membership in DynamoDB
# before streaming a single byte; missing/forged tokens get 401 before any
# model call. So "NONE" means "Lambda itself imposes no IAM auth", NOT
# "unauthenticated".
resource "aws_lambda_function_url" "chat_stream" {
  function_name      = aws_lambda_function.chat_stream.function_name
  authorization_type = "NONE"
  invoke_mode        = "RESPONSE_STREAM"

  cors {
    allow_origins = local.managed_cors_origins
    allow_methods = ["POST"]
    allow_headers = ["content-type", "authorization", "x-household-id"]
    max_age       = 300
  }
}

# With authorization_type = NONE, Lambda does NOT implicitly allow public
# invocation through the URL — this resource-policy statement is what grants
# it (the console adds the equivalent statement automatically; Terraform has
# to be explicit). Without it every Function URL call 403s.
resource "aws_lambda_permission" "chat_stream_url" {
  statement_id           = "AllowPublicFunctionUrlInvoke"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.chat_stream.function_name
  principal              = "*"
  function_url_auth_type = "NONE"

  # Function URL creation also updates the Lambda resource policy. Serialize
  # this explicit statement so first-time stacks do not race two AddPermission
  # calls and fail with ResourceConflictException.
  depends_on = [aws_lambda_function_url.chat_stream]
}

# Since the October 2025 Lambda policy change, NONE-auth Function URLs reject
# requests with a front-door 403 unless the resource policy ALSO grants
# lambda:InvokeFunction (verified empirically on first deploy: the function
# was never invoked). AWS's canonical NONE-auth policy scopes that second
# statement with the `lambda:InvokedViaFunctionUrl` condition so it permits
# URL calls ONLY — but the AWS provider only gained an
# `invoked_via_function_url` argument in major version 6 (we pin ~> 5.0, and
# its `function_url_auth_type` argument is rejected by the API for the
# InvokeFunction action: "FunctionUrlAuthType is only supported for
# lambda:InvokeFunctionUrl").
#
# Until the provider-6 upgrade lands (dependabot PR #56), this ONE statement
# is managed OUTSIDE Terraform via the CLI (same out-of-band convention as
# Secrets Manager values). To (re)create it:
#
#   aws lambda add-permission \
#     --region us-east-1 \
#     --function-name family-greenhouse-chat-stream-production \
#     --statement-id AllowPublicFunctionUrlInvokeFunction \
#     --action lambda:InvokeFunction \
#     --principal "*" \
#     --invoked-via-function-url
#
# Without it the chat-stream URL 403s at the AWS front door — harmless while
# streaming is feature-flagged off (PRODUCTION_CHAT_STREAM_URL unset), but it
# must exist before enabling streaming. When provider 6 lands, replace the
# CLI statement with:
#
#   resource "aws_lambda_permission" "chat_stream_url_invoke" {
#     statement_id              = "AllowPublicFunctionUrlInvokeFunction"
#     action                    = "lambda:InvokeFunction"
#     function_name             = aws_lambda_function.chat_stream.function_name
#     principal                 = "*"
#     invoked_via_function_url  = true
#   }

# API Routes
resource "aws_apigatewayv2_integration" "handlers" {
  for_each = local.lambda_handlers

  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.handlers[each.key].invoke_arn
  payload_format_version = "2.0"
}

# All API routes — one per endpoint. API Gateway matches the route and sets
# `event.routeKey`; each group's Lambda `handler` dispatches on it (see
# backend/src/middleware/router.ts). `auth = "jwt"` attaches the Cognito JWT
# authorizer; "none" is either genuinely public (pre-login /auth/*, the Stripe
# webhook, the public plans endpoint) or API-key-authenticated inside the
# handler (/api/v1/*). The handlers enforce auth themselves, so a wrong flag
# fails closed (401/locked), never open.
locals {
  routes = {
    # Catch-all unauthenticated preflight. While API Gateway managed CORS is
    # present it answers before routing; this route prepares the application
    # to take ownership without an API-wide preflight outage.
    "OPTIONS /{proxy+}" = { group = "api", auth = "none" }

    # --- auth (public except authenticated profile/password) ---
    "POST /auth/signup"          = { group = "auth", auth = "none" }
    "POST /auth/resend-code"     = { group = "auth", auth = "none" }
    "POST /auth/confirm"         = { group = "auth", auth = "none" }
    "POST /auth/login"           = { group = "auth", auth = "none" }
    "POST /auth/refresh"         = { group = "auth", auth = "none" }
    "POST /auth/forgot-password" = { group = "auth", auth = "none" }
    "POST /auth/reset-password"  = { group = "auth", auth = "none" }
    "POST /auth/change-password" = { group = "auth", auth = "jwt" }
    "GET /auth/me"               = { group = "auth", auth = "jwt" }
    "PATCH /auth/me"             = { group = "auth", auth = "jwt" }
    # Two-step verification (#671). The second sign-in step is public — the
    # caller has no token yet, only Cognito's challenge session.
    "POST /auth/login/mfa"        = { group = "auth", auth = "none" }
    "GET /auth/mfa"               = { group = "auth", auth = "jwt" }
    "POST /auth/mfa/totp/setup"   = { group = "auth", auth = "jwt" }
    "POST /auth/mfa/totp/verify"  = { group = "auth", auth = "jwt" }
    "POST /auth/mfa/totp/disable" = { group = "auth", auth = "jwt" }
    # Passkeys (#671). Inert until passkeys_enabled: the handlers answer 404
    # PASSKEYS_DISABLED without PASSKEYS_ENABLED=1 on the auth Lambda.
    "GET /auth/passkeys/available"         = { group = "auth", auth = "none" }
    "POST /auth/login/passkey/start"       = { group = "auth", auth = "none" }
    "POST /auth/login/passkey/finish"      = { group = "auth", auth = "none" }
    "GET /auth/passkeys"                   = { group = "auth", auth = "jwt" }
    "POST /auth/passkeys/register/start"   = { group = "auth", auth = "jwt" }
    "POST /auth/passkeys/register/finish"  = { group = "auth", auth = "jwt" }
    "DELETE /auth/passkeys/{credentialId}" = { group = "auth", auth = "jwt" }

    # --- household plant spaces + plants ---
    "GET /spaces"                     = { group = "plants", auth = "jwt" }
    "POST /spaces"                    = { group = "plants", auth = "jwt" }
    "PUT /spaces/{id}"                = { group = "plants", auth = "jwt" }
    "DELETE /spaces/{id}"             = { group = "plants", auth = "jwt" }
    "GET /plants"                     = { group = "plants", auth = "jwt" }
    "POST /plants"                    = { group = "plants", auth = "jwt" }
    "POST /plants/move"               = { group = "plants", auth = "jwt" }
    "GET /plants/{id}"                = { group = "plants", auth = "jwt" }
    "PUT /plants/{id}"                = { group = "plants", auth = "jwt" }
    "DELETE /plants/{id}"             = { group = "plants", auth = "jwt" }
    "POST /plants/{id}/image"         = { group = "plants", auth = "jwt" }
    "POST /plants/{id}/image/confirm" = { group = "plants", auth = "jwt" }
    "GET /plants/{id}/photos"         = { group = "plants", auth = "jwt" }
    "GET /plants/{plantId}/history"   = { group = "plants", auth = "jwt" }
    "POST /plants/identify"           = { group = "plants", auth = "jwt" }
    # Leaf-health check: Bedrock vision on an uploaded photo (rate-limited
    # in-handler; demo-mode fallback when Bedrock access is missing).
    "POST /plants/{id}/health-check" = { group = "plants", auth = "jwt" }
    # Bulk CSV/JSON import (≤100 plants/request; partial success on plan cap).
    "POST /plants/import" = { group = "plants", auth = "jwt" }
    # Cutting share: the preview is public by design (like invite preview) —
    # it serves a frozen snapshot (plant card + household name) and no other
    # household data; accept runs through the normal plan-capped createPlant.
    "POST /plants/{id}/share"           = { group = "plants", auth = "jwt" }
    "GET /plants/shared/{code}"         = { group = "plants", auth = "none" }
    "POST /plants/shared/{code}/accept" = { group = "plants", auth = "jwt" }
    # Plant passport (#676): a cutting link that also carries the plant's care
    # summary. Inert until passport_import_enabled: every handler answers 404
    # PASSPORT_IMPORT_DISABLED without PASSPORT_IMPORT_ENABLED=1 on the plants
    # Lambda. The preview is public like the cutting preview (a frozen summary
    # and no other household data); the import takes no body and writes only to
    # the caller's own household under the normal plan cap.
    "POST /plants/{id}/passport-share"           = { group = "plants", auth = "jwt" }
    "GET /plants/shared/{code}/passport"         = { group = "plants", auth = "none" }
    "POST /plants/shared/{code}/passport/import" = { group = "plants", auth = "jwt" }

    # Caretaker photo upload (auth=none, token-scoped). Served by the plants
    # group because it owns the presign/confirm S3 pipeline; the key is minted
    # for the token's household + plant, so a crafted URL cannot cross either.
    "POST /caretaker/{token}/plants/{plantId}/photo"         = { group = "plants", auth = "none" }
    "POST /caretaker/{token}/plants/{plantId}/photo/confirm" = { group = "plants", auth = "none" }

    # --- tasks (templates list is public) ---
    "GET /tasks"                = { group = "tasks", auth = "jwt" }
    "GET /tasks/upcoming"       = { group = "tasks", auth = "jwt" }
    "POST /tasks"               = { group = "tasks", auth = "jwt" }
    "GET /tasks/{id}"           = { group = "tasks", auth = "jwt" }
    "PUT /tasks/{id}"           = { group = "tasks", auth = "jwt" }
    "DELETE /tasks/{id}"        = { group = "tasks", auth = "jwt" }
    "POST /tasks/{id}/complete" = { group = "tasks", auth = "jwt" }
    # Household toolkit (Garden+): schedule-drift read + one-tap match.
    "GET /plants/{plantId}/schedule-drift"  = { group = "tasks", auth = "jwt" }
    "POST /tasks/{id}/match-schedule"       = { group = "tasks", auth = "jwt" }
    "GET /tasks/templates"                  = { group = "tasks", auth = "none" }
    "POST /plants/apply-template-bulk"      = { group = "tasks", auth = "jwt" }
    "POST /plants/{plantId}/apply-template" = { group = "tasks", auth = "jwt" }
    "POST /tasks/{id}/snooze"               = { group = "tasks", auth = "jwt" }
    "POST /tasks/{id}/claim"                = { group = "tasks", auth = "jwt" }
    "POST /tasks/{id}/unclaim"              = { group = "tasks", auth = "jwt" }
    "POST /tasks/{id}/ask"                  = { group = "tasks", auth = "jwt" }
    # Vacation-mode care handoff. Exact-segment route keys win over {id}
    # params in HTTP API route selection, so /tasks/vacation never collides
    # with /tasks/{id}.
    "GET /tasks/vacation"             = { group = "tasks", auth = "jwt" }
    "PUT /tasks/vacation"             = { group = "tasks", auth = "jwt" }
    "DELETE /tasks/vacation/{userId}" = { group = "tasks", auth = "jwt" }

    # Plant-sitter PUBLIC endpoints (auth=none). A no-account sitter opens a
    # time-boxed link; the 256-bit token in the path is the only credential.
    # The handlers validate the token (existence + active + window) on every
    # call, expose only a PII-free due-task projection, and are IP-rate-limited.
    # Served by the tasks group (it owns task listing + completion).
    "GET /sitter/{token}"                          = { group = "tasks", auth = "none" }
    "GET /sitter/{token}/brief"                    = { group = "tasks", auth = "none" }
    "POST /sitter/{token}/tasks/{taskId}/complete" = { group = "tasks", auth = "none" }
    # Away Kit photo-back (auth=none, same token). The upload is the one
    # unauthenticated WRITE into the photo store: 300 KB/file, 60/link
    # (atomic DynamoDB counter), image magic bytes verified, IP + per-token
    # rate limits, refused after expiresAt — handlers/tasks/sitterPhotos.ts.
    "GET /sitter/{token}/photos"  = { group = "tasks", auth = "none" }
    "POST /sitter/{token}/photos" = { group = "tasks", auth = "none" }

    # Kiosk (wall display) PUBLIC endpoints (auth=none). Same token model as
    # the sitter routes above, but LONG-LIVED: the token sits on a screen in a
    # shared room and must be assumed leaked, so the surface is exactly two
    # operations (read today's tasks, complete one), PII-free, IP-rate-limited,
    # and revocable in one click. See backend/src/services/kioskService.ts.
    "GET /kiosk/{token}"                          = { group = "tasks", auth = "none" }
    "POST /kiosk/{token}/tasks/{taskId}/complete" = { group = "tasks", auth = "none" }
    # Caretaker seats PUBLIC endpoints (auth=none). Same token-scoped model as
    # the sitter routes above, but the identity is NAMED and every action is
    # folded into a proof-of-visit record. The permission surface is exactly
    # these three plus the two photo routes in the plants group below —
    # complete a task, leave a note, add a photo — and nothing else.
    "GET /caretaker/{token}"                          = { group = "tasks", auth = "none" }
    "POST /caretaker/{token}/tasks/{taskId}/complete" = { group = "tasks", auth = "none" }
    "POST /caretaker/{token}/notes"                   = { group = "tasks", auth = "none" }

    # --- households (invite preview is public) ---
    "POST /households"                                    = { group = "households", auth = "jwt" }
    "GET /households/{id}"                                = { group = "households", auth = "jwt" }
    "POST /households/{id}/invites"                       = { group = "households", auth = "jwt" }
    "POST /households/{id}/invites/email"                 = { group = "households", auth = "jwt" }
    "DELETE /households/{id}/invites"                     = { group = "households", auth = "jwt" }
    "GET /households/invites/{inviteCode}"                = { group = "households", auth = "none" }
    "POST /households/join/{inviteCode}"                  = { group = "households", auth = "jwt" }
    "GET /households/{id}/activity"                       = { group = "households", auth = "jwt" }
    "GET /households/{id}/audit"                          = { group = "households", auth = "jwt" }
    "GET /households/{id}/analytics/daily"                = { group = "households", auth = "jwt" }
    "GET /households/{id}/analytics/coverage"             = { group = "households", auth = "jwt" }
    "GET /households/{id}/year-in-review"                 = { group = "households", auth = "jwt" }
    "PUT /households/{householdId}/members/{userId}/role" = { group = "households", auth = "jwt" }
    "DELETE /households/{householdId}/members/{userId}"   = { group = "households", auth = "jwt" }
    "POST /households/{id}/leave"                         = { group = "households", auth = "jwt" }
    # Sitter-link management (authed, any household member — ADR 0015; the
    # handler scopes revoke to the creator or an admin). Create returns the
    # token once; list/revoke never expose it. The public sitter routes are above.
    "POST /households/{id}/sitter-links"            = { group = "households", auth = "jwt" }
    "GET /households/{id}/sitter-links"             = { group = "households", auth = "jwt" }
    "DELETE /households/{id}/sitter-links/{linkId}" = { group = "households", auth = "jwt" }
    # Kiosk-link management (authed, admin-gated, Greenhouse-gated). Issue
    # returns the token once and revokes any previous one; get/revoke never
    # expose it. The public kiosk routes are above.
    "POST /households/{id}/kiosk-link"   = { group = "households", auth = "jwt" }
    "GET /households/{id}/kiosk-link"    = { group = "households", auth = "jwt" }
    "DELETE /households/{id}/kiosk-link" = { group = "households", auth = "jwt" }
    # Household chat channel (#674, handlers/households/channelNotifier.ts):
    # admin-only. The webhook address goes in on PUT and never comes back out.
    "GET /households/{id}/channel"       = { group = "households", auth = "jwt" }
    "PUT /households/{id}/channel"       = { group = "households", auth = "jwt" }
    "POST /households/{id}/channel/test" = { group = "households", auth = "jwt" }
    "DELETE /households/{id}/channel"    = { group = "households", auth = "jwt" }
    # Household trash (#670, handlers/households/trash.ts): any member may
    # list, restore, or delete-now. DELETE /plants/{id} and DELETE /tasks/{id}
    # move items in; the daily purge rides the digests function (below).
    "GET /households/{id}/trash"                          = { group = "households", auth = "jwt" }
    "POST /households/{id}/trash/{kind}/{itemId}/restore" = { group = "households", auth = "jwt" }
    "DELETE /households/{id}/trash/{kind}/{itemId}"       = { group = "households", auth = "jwt" }
    # Restore from the app's own export (#669, handlers/households/importArchive.ts):
    # admin-only, into an empty household, preview then commit; 5 MiB body cap.
    "POST /households/{id}/import-archive" = { group = "households", auth = "jwt" }
    # A member asks the household's admins to upgrade for a locked feature
    # (email + push + activity row; once per member per feature per week).
    "POST /households/{id}/upgrade-requests" = { group = "households", auth = "jwt" }
    # Away Kit return recap (authed, any member): replays sitter-attributed
    # activity inside a link's window — handlers/households/awayRecap.ts.
    "GET /households/{id}/away-recap" = { group = "households", auth = "jwt" }
    # Caretaker-seat management (authed). Create/list/revoke are admin-gated
    # like sitter links; the proof-of-visit report is open to any member,
    # because the person handing it to whoever is paying need not be an admin.
    "POST /households/{id}/caretakers"                 = { group = "households", auth = "jwt" }
    "GET /households/{id}/caretakers"                  = { group = "households", auth = "jwt" }
    "DELETE /households/{id}/caretakers/{caretakerId}" = { group = "households", auth = "jwt" }
    "GET /households/{id}/caretaker-report"            = { group = "households", auth = "jwt" }

    # Auto-handoff rule (ADR 0018): admin-only, plan-gated in the handler.
    "PUT /households/{id}/escalation" = { group = "households", auth = "jwt" }
    "PUT /households/{id}/timezone"   = { group = "households", auth = "jwt" }

    # Plant Tags (ADR 0016). Management is any-member (a tag grants strictly
    # less than a member already holds); the PIN is admin-only. The two /tag
    # routes are PUBLIC: the 256-bit token in the path is the only credential,
    # scoped to ONE plant + complete-task-only, PIN-checkable, IP-rate-limited.
    "POST /plants/{plantId}/tag"                = { group = "plantTags", auth = "jwt" }
    "DELETE /plants/{plantId}/tag"              = { group = "plantTags", auth = "jwt" }
    "GET /households/{id}/plant-tags"           = { group = "plantTags", auth = "jwt" }
    "PUT /households/{id}/plant-tags/pin"       = { group = "plantTags", auth = "jwt" }
    "GET /tag/{token}"                          = { group = "plantTags", auth = "none" }
    "POST /tag/{token}/tasks/{taskId}/complete" = { group = "plantTags", auth = "none" }

    # --- me ---
    "DELETE /me"                = { group = "me", auth = "jwt" }
    "GET /me/export"            = { group = "me", auth = "jwt" }
    "GET /me/households"        = { group = "me", auth = "jwt" }
    "GET /me/today"             = { group = "me", auth = "jwt" }
    "GET /me/calendar.ics"      = { group = "me", auth = "jwt" }
    "GET /me/calendar-token"    = { group = "me", auth = "jwt" }
    "POST /me/calendar-token"   = { group = "me", auth = "jwt" }
    "DELETE /me/calendar-token" = { group = "me", auth = "jwt" }
    # Age assurance: the iPhone app's signed app transaction, so a parent's
    # RESCIND_CONSENT notification can reach the account (services/appConsent.ts).
    "POST /me/app-transaction" = { group = "me", auth = "jwt" }
    # Refer-a-friend (ADR 0029): the caller's own code + referral history.
    "GET /me/referral" = { group = "me", auth = "jwt" }
    # Capability URL for calendar apps: the token in the path is the credential.
    "GET /calendar/{token}/family-greenhouse.ics" = { group = "me", auth = "none" }

    # --- notifications ---
    "GET /notifications/prefs" = { group = "notifications", auth = "jwt" }
    "PUT /notifications/prefs" = { group = "notifications", auth = "jwt" }
    # Self-service un-suppression: puts the CALLER'S OWN address back on the
    # send list after a bounce or complaint. The address comes from the JWT,
    # never the request body, so it can only ever affect the caller.
    "DELETE /notifications/email-suppression" = { group = "notifications", auth = "jwt" }
    "POST /notifications/subscribe"           = { group = "notifications", auth = "jwt" }
    "POST /notifications/unsubscribe"         = { group = "notifications", auth = "jwt" }
    "POST /notifications/run-reminders"       = { group = "notifications", auth = "jwt" }
    # Admin-only manual triggers for the EventBridge-scheduled digest/recap
    # jobs, plus the SMS phone-verification flow (code via SNS; SMS sends are
    # gated on a verified number).
    "POST /notifications/run-digests"                = { group = "notifications", auth = "jwt" }
    "POST /notifications/run-year-recap"             = { group = "notifications", auth = "jwt" }
    "POST /notifications/phone/start-verification"   = { group = "notifications", auth = "jwt" }
    "POST /notifications/phone/confirm-verification" = { group = "notifications", auth = "jwt" }
    # Native (Capacitor iOS/Android) push device tokens (docs/native-push-setup.md).
    # `release` is sign-out on a device and is public on purpose: the device
    # token is the credential, because a sign-out after a refused refresh has
    # no session. IP rate-limited in the handler; always 204.
    "POST /notifications/devices"         = { group = "notifications", auth = "jwt" }
    "POST /notifications/devices/remove"  = { group = "notifications", auth = "jwt" }
    "POST /notifications/devices/release" = { group = "notifications", auth = "none" }
    # RFC 8058 one-click unsubscribe (auth=none). The capability token in the
    # query string is the whole credential; it can only turn ONE email
    # category off for ONE user and is revocable per user. GET renders a
    # confirm form (link scanners must not be able to unsubscribe anyone),
    # POST performs it and is also what a mail provider's automated
    # List-Unsubscribe-Post hits. Both are IP rate-limited in the handler.
    "GET /notifications/email/unsubscribe"  = { group = "notifications", auth = "none" }
    "POST /notifications/email/unsubscribe" = { group = "notifications", auth = "none" }

    # --- billing (plans + webhook public; webhook is Stripe-signed) ---
    "GET /billing/plans"            = { group = "billing", auth = "none" }
    "GET /billing/me"               = { group = "billing", auth = "jwt" }
    "POST /billing/checkout"        = { group = "billing", auth = "jwt" }
    "POST /billing/top-up/checkout" = { group = "billing", auth = "jwt" }
    "POST /billing/gift/checkout"   = { group = "billing", auth = "jwt" }
    "POST /billing/gift/redeem"     = { group = "billing", auth = "jwt" }
    "GET /billing/gift/purchases"   = { group = "billing", auth = "jwt" }
    "POST /billing/portal"          = { group = "billing", auth = "jwt" }
    "POST /billing/webhook"         = { group = "billing", auth = "none" }

    # Apple In-App Purchase (ADR 0041). 404 until app_store_billing_enabled is
    # "1". The notifications route is public: Apple signs its body (a JWS the
    # handler verifies against Apple's pinned root), the way Stripe signs the
    # webhook.
    "POST /billing/app-store/purchase-intent" = { group = "billing", auth = "jwt" }
    "POST /billing/app-store/transactions"    = { group = "billing", auth = "jwt" }
    "POST /billing/app-store/notifications"   = { group = "billing", auth = "none" }

    # --- species ---
    "GET /species/search" = { group = "species", auth = "jwt" }
    # Public, no-auth pet-toxicity lookup behind the free "is this plant safe
    # for pets?" page. Resolves a hand-curated static table (no Perenual call),
    # serves no household data, and is cached publicly at the edge. Exact
    # segment, so it wins over the {id} route below in HTTP API selection.
    "GET /species/toxicity" = { group = "species", auth = "none" }
    "GET /species/{id}"     = { group = "species", auth = "jwt" }
    # Thumbnail is fetched by <img> tags, which cannot attach an
    # Authorization header — behind the JWT authorizer every species image
    # 401s. Public by design: the handler only 302-redirects to an
    # allowlisted external image host and serves no household data.
    "GET /species/{id}/thumbnail"        = { group = "species", auth = "none" }
    "GET /species/{id}/guide"            = { group = "species", auth = "jwt" }
    "GET /species/{id}/care-suggestions" = { group = "species", auth = "jwt" }

    # --- climate (household-scoped paths, served by the climate Lambda) ---
    "GET /households/{id}/climate"   = { group = "climate", auth = "jwt" }
    "PUT /households/{id}/location"  = { group = "climate", auth = "jwt" }
    "POST /households/{id}/move-day" = { group = "climate", auth = "jwt" }

    # --- api keys (management; JWT) ---
    "GET /api-keys"         = { group = "apiKeys", auth = "jwt" }
    "POST /api-keys"        = { group = "apiKeys", auth = "jwt" }
    "DELETE /api-keys/{id}" = { group = "apiKeys", auth = "jwt" }

    # --- health (unauthenticated liveness probe for synthetic monitoring) ---
    "GET /health" = { group = "api", auth = "none" }

    # --- first-party telemetry ---
    # Browser failures must be reportable before login; product events use
    # JWT identity so actor/household cannot be forged in the request body.
    "POST /telemetry/frontend" = { group = "api", auth = "none" }
    "POST /telemetry/product"  = { group = "api", auth = "jwt" }

    # --- public API v1 (authenticated by API key inside the handler) ---
    "GET /api/v1/me"          = { group = "api", auth = "none" }
    "GET /api/v1/plants"      = { group = "api", auth = "none" }
    "GET /api/v1/plants/{id}" = { group = "api", auth = "none" }
    "GET /api/v1/tasks"       = { group = "api", auth = "none" }
    "GET /api/v1/activity"    = { group = "api", auth = "none" }
    # Write endpoints: require an API key carrying the write:tasks scope
    # (checked in-handler; legacy all-read keys never gain write implicitly).
    "POST /api/v1/tasks/{id}/complete" = { group = "api", auth = "none" }
    "POST /api/v1/tasks/{id}/snooze"   = { group = "api", auth = "none" }

    # --- chat (Claude on Bedrock + tool use) ---
    "POST /chat/messages"                   = { group = "chat", auth = "jwt" }
    "GET /chat/conversations/{id}/messages" = { group = "chat", auth = "jwt" }
    "GET /chat/budget"                      = { group = "chat", auth = "jwt" }
  }
}

resource "aws_apigatewayv2_route" "routes" {
  for_each = local.routes

  api_id    = aws_apigatewayv2_api.main.id
  route_key = each.key
  target    = "integrations/${aws_apigatewayv2_integration.handlers[each.value.group].id}"

  authorization_type = each.value.auth == "jwt" ? "JWT" : "NONE"
  authorizer_id      = each.value.auth == "jwt" ? aws_apigatewayv2_authorizer.cognito.id : null
}

# Hourly reminder scan: EventBridge invokes the `reminders` Lambda, which scans
# every household for due tasks and fans out notifications. See
# backend/src/handlers/reminders/handler.ts.
resource "aws_cloudwatch_event_rule" "reminders" {
  name                = "${var.project_name}-reminders-${var.environment}"
  description         = "Hourly plant-care reminder scan"
  schedule_expression = "rate(1 hour)"
}

resource "aws_cloudwatch_event_target" "reminders" {
  rule = aws_cloudwatch_event_rule.reminders.name
  arn  = aws_lambda_function.handlers["reminders"].arn

  # Bounded retry, then dead-letter so a delivery failure isn't lost silently.
  retry_policy {
    maximum_retry_attempts       = 4
    maximum_event_age_in_seconds = 3600
  }
  dead_letter_config {
    arn = aws_sqs_queue.lambda_dlq.arn
  }
}

resource "aws_lambda_permission" "reminders_eventbridge" {
  statement_id  = "AllowEventBridgeInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.handlers["reminders"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.reminders.arn
}

# Abandoned-checkout recovery scan: proactive counterpart to PR #790's in-app
# "Checkout left unfinished" notice. Runs on its OWN schedule rather than
# riding the hourly `reminders` invocation — a household that abandoned a
# checkout should hear about it within roughly the window
# PENDING_CHECKOUT_WINDOW_MS (45 minutes) already makes it wait before the
# marker goes stale, not up to an hour later on top of that. See
# backend/src/handlers/checkoutRecovery/handler.ts.
resource "aws_cloudwatch_event_rule" "checkout_recovery" {
  name                = "${var.project_name}-checkout-recovery-${var.environment}"
  description         = "Abandoned-checkout recovery email scan"
  schedule_expression = "rate(20 minutes)"
}

resource "aws_cloudwatch_event_target" "checkout_recovery" {
  rule = aws_cloudwatch_event_rule.checkout_recovery.name
  arn  = aws_lambda_function.handlers["checkoutRecovery"].arn

  retry_policy {
    maximum_retry_attempts       = 4
    maximum_event_age_in_seconds = 3600
  }
  dead_letter_config {
    arn = aws_sqs_queue.lambda_dlq.arn
  }
}

resource "aws_lambda_permission" "checkout_recovery_eventbridge" {
  statement_id  = "AllowEventBridgeInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.handlers["checkoutRecovery"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.checkout_recovery.arn
}

# Billing cold-start mitigation (issue #730). GET /billing/plans is public,
# unauthenticated, and the pricing page's first API call — directly on the
# paid-conversion path. The issue measured this route at a ~62ms warm median
# vs an ~860ms cold median, and cold starts account for nearly all of its
# latency: only 9.3% of five-minute windows across the whole API have any
# non-health traffic at all, so most visitors land on a cold container.
#
# This pings the `billing` Lambda directly every 5 minutes with `{ warmer:
# true }`. `middleware/router.ts` short-circuits that payload before it
# reaches route dispatch or the per-route middy stack (CORS/body-parsing/
# logging all assume a real API Gateway event) — it does nothing but force
# the container's cold-start work (module load, top-level requires) to
# happen on this schedule instead of a visitor's, then return the execution
# environment to the warm pool. Every billing route benefits, not only
# /plans, since they all share this one Lambda.
#
# Chosen over `provisioned_concurrency_config` on this function: provisioned
# concurrency is billed per GB-second for the entire time it's reserved,
# whether or not it's invoked (AWS Lambda pricing, Provisioned Concurrency
# duration, us-east-1: $0.0000041667/GB-s). One unit on this 256 MB function,
# held 24/7, is roughly 0.25 GB * 2,592,000 s/mo * $0.0000041667/GB-s ≈
# $2.70/month before request/execution charges. A ping every 5 minutes
# (8,640 invocations/month, each a near-instant early return) costs a
# fraction of a cent in Lambda duration/request charges, and EventBridge
# itself does not charge for rules that target Lambda. See the PR that
# introduced this for the full comparison — Chelsea should re-check these
# figures against the Cost Explorer / Billing console before relying on them
# for a larger decision; this is an estimate from published list pricing,
# not a measurement.
#
# Retries deliberately OFF, unlike the schedules above: EventBridge's own
# default (no retry_policy set) is up to 185 attempts over 24 hours, which is
# right for reminders/checkoutRecovery/digests — a failed run there is real
# product loss worth chasing down. A missed warm ping isn't: the next one is
# five minutes away, so retrying a stale one is pure waste. No `dead_letter_
# config` on the target either, for the same reason — not because a failure
# here would vanish. `aws_lambda_function.handlers["billing"]` already has
# its own function-level DLQ (dead_letter_config above, shared by every
# handler) for anything that reaches Lambda and then throws; this only opts
# out of the EXTRA per-target retry+DLQ the other schedules add on top.
# (In practice this can't fire at all: `isWarmerPing` returns synchronously
# with no I/O and nothing that can throw.)
resource "aws_cloudwatch_event_rule" "billing_warm" {
  name                = "${var.project_name}-billing-warm-${var.environment}"
  description         = "Scheduled ping to keep the billing Lambda warm (issue #730)"
  schedule_expression = "rate(5 minutes)"
}

resource "aws_cloudwatch_event_target" "billing_warm" {
  rule  = aws_cloudwatch_event_rule.billing_warm.name
  arn   = aws_lambda_function.handlers["billing"].arn
  input = jsonencode({ warmer = true })

  retry_policy {
    maximum_retry_attempts       = 0
    maximum_event_age_in_seconds = 60
  }
}

resource "aws_lambda_permission" "billing_warm_eventbridge" {
  statement_id  = "AllowEventBridgeInvokeWarm"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.handlers["billing"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.billing_warm.arn
}

# Weekly plants-at-risk digest: four Monday passes, six hours apart. Each pass
# respects the recipient's local quiet hours and per-user weekly markers make
# the first eligible delivery win without duplicates.
resource "aws_cloudwatch_event_rule" "digests_weekly" {
  name                = "${var.project_name}-digests-weekly-${var.environment}"
  description         = "Weekly plants-at-risk digest emails"
  schedule_expression = "cron(0 0,6,12,18 ? * MON *)"
}

resource "aws_cloudwatch_event_target" "digests_weekly" {
  rule  = aws_cloudwatch_event_rule.digests_weekly.name
  arn   = aws_lambda_function.handlers["digests"].arn
  input = jsonencode({ job = "weekly" })

  retry_policy {
    maximum_retry_attempts       = 4
    maximum_event_age_in_seconds = 3600
  }
  dead_letter_config {
    arn = aws_sqs_queue.lambda_dlq.arn
  }
}

# Year-in-review recap: four passes on Jan 2, six hours apart — recaps the
# PREVIOUS calendar year (the service defaults the year). Recipient-local DND
# plus annual markers defer quiet-hour recipients without duplicates.
resource "aws_cloudwatch_event_rule" "year_recap" {
  name                = "${var.project_name}-year-recap-${var.environment}"
  description         = "End-of-year recap emails (previous calendar year)"
  schedule_expression = "cron(0 0,6,12,18 2 1 ? *)"
}

resource "aws_cloudwatch_event_target" "year_recap" {
  rule  = aws_cloudwatch_event_rule.year_recap.name
  arn   = aws_lambda_function.handlers["digests"].arn
  input = jsonencode({ job = "yearRecap" })

  retry_policy {
    maximum_retry_attempts       = 4
    maximum_event_age_in_seconds = 3600
  }
  dead_letter_config {
    arn = aws_sqs_queue.lambda_dlq.arn
  }
}

resource "aws_lambda_permission" "digests_eventbridge" {
  statement_id  = "AllowEventBridgeInvokeWeekly"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.handlers["digests"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.digests_weekly.arn
}

resource "aws_lambda_permission" "year_recap_eventbridge" {
  statement_id  = "AllowEventBridgeInvokeYearRecap"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.handlers["digests"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.year_recap.arn
}

# Household trash purge (#670): once a day, delete trash entries past their
# 30-day window (services/trashService.ts `runTrashPurge`). It rides the
# digests function with a constant `{ "job": "trashPurge" }` input rather than
# getting its own, so shipping it adds a schedule and not a Lambda — and so
# not an entry in cd-production.yml's hardcoded function list either. The
# rows' DynamoDB `ttl` and the images bucket's `expire-trash` rule (both at 37
# days) are the backstop if this stops running; this is what makes "30 days"
# true.
resource "aws_cloudwatch_event_rule" "trash_purge" {
  name                = "${var.project_name}-trash-purge-${var.environment}"
  description         = "Daily household-trash purge (entries past 30 days)"
  schedule_expression = "cron(15 9 * * ? *)"
}

resource "aws_cloudwatch_event_target" "trash_purge" {
  rule  = aws_cloudwatch_event_rule.trash_purge.name
  arn   = aws_lambda_function.handlers["digests"].arn
  input = jsonencode({ job = "trashPurge" })

  retry_policy {
    maximum_retry_attempts       = 4
    maximum_event_age_in_seconds = 3600
  }
  dead_letter_config {
    arn = aws_sqs_queue.lambda_dlq.arn
  }
}

resource "aws_lambda_permission" "trash_purge_eventbridge" {
  statement_id  = "AllowEventBridgeInvokeTrashPurge"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.handlers["digests"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.trash_purge.arn
}

# Trial lifecycle emails (ADR 0039): the day-10 "your trial ends in 4 days" and
# day-14 "you are back on Seedling" messages. Rides the `digests` function like
# the trash purge, as a third rule with a constant input. The rule is DISABLED
# unless var.trial_lifecycle_emails_enabled, so an environment that has not
# switched it on never invokes the function for this job, and a digests build
# that predates the job can never receive it (it would fall through to the
# weekly digest routine). Mid-day Pacific, so a recipient is rarely in quiet
# hours; the code skips quiet hours without consuming the send.
resource "aws_cloudwatch_event_rule" "trial_emails" {
  name                = "${var.project_name}-trial-emails-${var.environment}"
  description         = "Daily no-card-trial lifecycle emails (day 10 and day 14)"
  schedule_expression = "cron(30 17 * * ? *)"
  state               = var.trial_lifecycle_emails_enabled ? "ENABLED" : "DISABLED"
}

resource "aws_cloudwatch_event_target" "trial_emails" {
  rule  = aws_cloudwatch_event_rule.trial_emails.name
  arn   = aws_lambda_function.handlers["digests"].arn
  input = jsonencode({ job = "trialEmails" })

  retry_policy {
    maximum_retry_attempts       = 4
    maximum_event_age_in_seconds = 3600
  }
  dead_letter_config {
    arn = aws_sqs_queue.lambda_dlq.arn
  }
}

resource "aws_lambda_permission" "trial_emails_eventbridge" {
  statement_id  = "AllowEventBridgeInvokeTrialEmails"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.handlers["digests"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.trial_emails.arn
}

# --- SES delivery feedback ---------------------------------------------------
# The configuration set (modules/email) publishes bounce/complaint/delivery
# events to an SNS topic; this subscribes the emailEvents Lambda to it. The
# topic is created in the email module (next to the identity it reports on) and
# the subscription here (next to the function it delivers to) so the dependency
# stays one-way — email -> api — instead of becoming a cycle.
#
# `count` rather than an unconditional resource: an environment with no domain
# has no email module, hence no topic. The function is still deployed there;
# it just never receives anything.
#
# The count reads `var.ses_events_enabled`, NOT `var.ses_event_topic_arn`. The
# ARN is a resource attribute of a topic that lives in another module, so on any
# run where that topic has not been created yet it is unknown at plan time and
# Terraform refuses the whole plan:
#
#   Error: Invalid count argument
#   The "count" value depends on resource attributes that cannot be determined
#   until apply
#
# That is a plan-time failure of the ENTIRE root module, so it cannot be reached
# by `terraform validate` (which never resolves cross-module values) and it only
# shows up against a state where the topic is absent. `ses_events_enabled` comes
# from `var.domain_name != ""` in the root — a plain input variable, known before
# anything is refreshed. The ARN is still used for the values below, where an
# unknown is perfectly fine.
resource "aws_sns_topic_subscription" "email_events" {
  count = var.ses_events_enabled ? 1 : 0

  topic_arn = var.ses_event_topic_arn
  protocol  = "lambda"
  endpoint  = aws_lambda_function.handlers["emailEvents"].arn
}

resource "aws_lambda_permission" "email_events_sns" {
  count = var.ses_events_enabled ? 1 : 0

  statement_id  = "AllowSNSInvokeEmailEvents"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.handlers["emailEvents"].function_name
  principal     = "sns.amazonaws.com"
  source_arn    = var.ses_event_topic_arn
}

# --- Reply-to-act (#667, ADR 0031) --------------------------------------------
# Replies to a reminder's per-message address, care+<token>@<domain>, go to
# the emailReplies Lambda. One receipt rule serves every token: SES matches a
# recipient of `care@<domain>` against every `care+<label>@<domain>`, so there
# is no new MX record and no new domain — the apex MX (modules/email
# inbound.tf) already routes this domain to SES.
#
# EVERYTHING below is counted on var.email_reply_actions_enabled (default
# false) and nothing else, so merging this and cutting a `v*` tag creates none
# of it. Turning it on is one tfvars line; see ADR 0031 for the checklist.
#
# The rule lives here, next to the function it invokes, and joins the rule set
# the email module created — the same one-way email -> api arrangement as the
# SNS subscription above. It is ordered after forward-to-maintainer, and the
# two can never both match one recipient: `care` is not a forwarded mailbox.
locals {
  email_reply_rule_name = "reply-to-act"
}

# Read and delete ONLY the replies/ prefix. The forwarded support@/security@
# mail under inbox/ stays out of reach of every backend Lambda. The grant is on
# the shared Lambda role (the emailReplies function is part of the handler
# fleet), which is why it is its own policy and its own `count`.
resource "aws_iam_role_policy" "email_replies_inbound" {
  count = var.email_reply_actions_enabled ? 1 : 0

  name = "${var.project_name}-email-replies-inbound-${var.environment}"
  role = aws_iam_role.lambda.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:DeleteObject"]
      Resource = "${var.inbound_mail_bucket_arn}/replies/*"
    }]
  })
}

resource "aws_lambda_permission" "email_replies_ses" {
  count = var.email_reply_actions_enabled ? 1 : 0

  statement_id   = "AllowSESInvokeEmailReplies"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.handlers["emailReplies"].function_name
  principal      = "ses.amazonaws.com"
  source_account = data.aws_caller_identity.current.account_id
  # Built by hand, as in modules/email inbound.tf: SES validates the invoke
  # permission when the rule is CREATED, so the permission must exist first and
  # cannot reference the rule resource without a cycle.
  source_arn = "arn:aws:ses:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:receipt-rule-set/${var.inbound_rule_set_name}:receipt-rule/${local.email_reply_rule_name}"
}

resource "aws_ses_receipt_rule" "email_replies" {
  count = var.email_reply_actions_enabled ? 1 : 0

  name          = local.email_reply_rule_name
  rule_set_name = var.inbound_rule_set_name
  after         = var.inbound_forward_rule_name
  recipients    = ["care@${var.email_reply_domain}"]
  enabled       = true
  # Spam/virus verdicts AND the DMARC verdict are what the Lambda gates on
  # (services/emailReplies.ts); with scanning off every reply would be dropped.
  scan_enabled = true

  s3_action {
    bucket_name       = var.inbound_mail_bucket_name
    object_key_prefix = "replies/"
    position          = 1
  }

  lambda_action {
    function_arn    = aws_lambda_function.handlers["emailReplies"].arn
    invocation_type = "Event"
    position        = 2
  }

  depends_on = [aws_lambda_permission.email_replies_ses]

  lifecycle {
    precondition {
      condition     = var.email_reply_domain != "" && var.inbound_rule_set_name != "" && var.inbound_mail_bucket_name != ""
      error_message = "email_reply_actions_enabled needs the email module (domain_name set): the reply rule joins its receipt rule set and bucket."
    }
  }
}

# Dead-letter queue for failed ASYNCHRONOUS Lambda invocations. The only async
# path today is the hourly reminders scan (EventBridge → reminders Lambda); a
# sync API-Gateway invoke returns its error to the caller and doesn't use this.
# Without a DLQ, an async failure after Lambda's 2 internal retries is lost
# silently — a whole hour of reminders could vanish with no trace. The queue +
# the monitoring alarm on its depth make that visible. 14-day retention gives
# ample time to inspect/redrive.
resource "aws_sqs_queue" "lambda_dlq" {
  name                      = "${var.project_name}-lambda-dlq-${var.environment}"
  message_retention_seconds = 1209600 # 14 days

  tags = {
    Name = "${var.project_name}-lambda-dlq-${var.environment}"
  }
}

# SQS queue policy: allow EventBridge to send dead-lettered events here.
resource "aws_sqs_queue_policy" "lambda_dlq" {
  queue_url = aws_sqs_queue.lambda_dlq.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "events.amazonaws.com" }
      Action    = "sqs:SendMessage"
      Resource  = aws_sqs_queue.lambda_dlq.arn
      Condition = {
        ArnEquals = {
          "aws:SourceArn" = [
            aws_cloudwatch_event_rule.reminders.arn,
            aws_cloudwatch_event_rule.digests_weekly.arn,
            aws_cloudwatch_event_rule.year_recap.arn,
            aws_cloudwatch_event_rule.checkout_recovery.arn,
            aws_cloudwatch_event_rule.trash_purge.arn,
            aws_cloudwatch_event_rule.trial_emails.arn,
          ]
        }
      }
    }]
  })
}
