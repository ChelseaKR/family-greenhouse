# Architecture Decision Records

Short, dated records of significant or non-obvious technical decisions — the _why_ behind choices a future contributor (or future you) would otherwise have to reverse-engineer or accidentally undo.

## Format

One file per decision: `NNNN-short-title.md`, numbered sequentially. Each has: **Status** (Proposed / Accepted / Superseded by NNNN), **Context** (the forces at play), **Decision** (what we chose), **Consequences** (the trade-off we accepted). Keep them short — a screen or less.

## When to write one

- A choice with real trade-offs that wasn't obvious (storage model, auth provider, framework, a deliberate deferral).
- A decision someone might reasonably try to reverse later — capture _why not_ so they don't relearn it the hard way.
- Not every PR. Routine changes don't need an ADR.

## Index

This table is GENERATED from the files in this directory by
`scripts/check-adr-index.mjs`, which runs in `npm run verify` and in CI's
`Lint` job. Do not hand-edit it: add the ADR file, then run
`node scripts/check-adr-index.mjs --write && npx prettier --write docs/adr/README.md`.

It used to be hand-maintained, and every branch carrying a decision appended a
row to the same last line — a merge conflict on every parallel PR whose only
correct resolution was mechanical, and whose easiest wrong resolution silently
dropped somebody else's row (issue #475). Deriving it also means a renamed file
can no longer leave a dead link, and an ADR added without a row can no longer
be invisible.

<!-- BEGIN:ADR-INDEX -->

| #                                                                                    | Title                                                                                                                      | Status   |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | -------- |
| [0000](0000-record-architecture-decisions.md)                                        | Record architecture decisions                                                                                              | Accepted |
| [0002](0002-serverless-on-aws.md)                                                    | Serverless on AWS, single region                                                                                           | Accepted |
| [0003](0003-single-table-dynamodb.md)                                                | Single-table DynamoDB                                                                                                      | Accepted |
| [0004](0004-no-waf-on-http-api.md)                                                   | No WAF on the HTTP API (it's unsupported)                                                                                  | Accepted |
| [0005](0005-npm-workspaces-monorepo.md)                                              | npm-workspaces monorepo layout                                                                                             | Accepted |
| [0006](0006-standards-applicability-declarations.md)                                 | Standards applicability declarations                                                                                       | Accepted |
| [0007](0007-i18n-json-catalogs-native-format.md)                                     | i18n: per-locale JSON catalogs, i18next-native message format                                                              | Accepted |
| [0008](0008-unit-aware-rag-grounding.md)                                             | Unit-aware quantitative grounding for RAG answers                                                                          | Accepted |
| [0009](0009-three-state-grounding-verdict.md)                                        | The grounding guard reports a three-state verdict, not a boolean                                                           | Accepted |
| [0010](0010-settled-read-states.md)                                                  | A settled read with no data is its own state, not an empty one                                                             | Accepted |
| [0011](0011-categorical-pet-safety-claims-block.md)                                  | An ungrounded pet-safety claim blocks; it is never merely `unverified`                                                     | Accepted |
| [0012](0012-plant-id-unit-cost-withdraws-annual-and-lifetime.md)                     | Identification has a real per-call cost, and at that cost the annual and lifetime plans lose money                         | Accepted |
| [0013](0013-build-time-prerendering-of-public-routes.md)                             | Build-time prerendering of the public routes                                                                               | Accepted |
| [0014](0014-plans-drawn-on-homes-and-hands.md)                                       | The plan line is drawn on homes and hands, not on collection size                                                          | Accepted |
| [0015](0015-the-away-kit.md)                                                         | The Away Kit: sitter links become the product's paid differentiator                                                        | Accepted |
| [0016](0016-plant-tags-account-free-care-actions.md)                                 | Plant Tags: account-free care actions from a printed QR label                                                              | Accepted |
| [0017](0017-cross-home-today-is-a-work-queue-not-a-global-view.md)                   | Cross-home Today is a work queue, not a global view                                                                        | Accepted |
| [0018](0018-one-assignment-resolver-for-escalation-and-rotation.md)                  | One assignment resolver for auto-handoff escalation and care rotation                                                      | Accepted |
| [0019](0019-identification-top-up-packs.md)                                          | Identification is sold by the pack beyond the plan allowance, not raised in tiers                                          | Accepted |
| [0020](0020-token-scoped-caretaker-seats.md)                                         | Caretaker seats are token-scoped identities, not accounts                                                                  | Accepted |
| [0021](0021-email-rendering-and-usefulness.md)                                       | HTML email, localized, with one-click unsubscribe                                                                          | Accepted |
| [0022](0022-email-deliverability-and-bounce-handling.md)                             | Outbound mail authenticates twice, and a bounce has consequences                                                           | Accepted |
| [0023](0023-billing-lifecycle-emails.md)                                             | Billing lifecycle emails: transactional, idempotent, and never a number we did not read                                    | Accepted |
| [0024](0024-ask-family-to-do-it.md)                                                  | "Ask family to do it" is a second door onto one state                                                                      | Accepted |
| [0025](0025-household-timezone-and-the-due-date-migration.md)                        | A due date is a calendar day in the household's zone, and the migration to it is staged                                    | Proposed |
| [0026](0026-household-counts-over-a-partial-payload-block.md)                        | An answer may not count a household it was only partly given                                                               | Accepted |
| [0027](0027-no-card-garden-trial.md)                                                 | Every new household gets a 14-day Garden trial with no card, and falls back to Seedling on its own                         | Accepted |
| [0028](0028-gift-subscriptions.md)                                                   | A gift is prepaid months of a paid tier, priced at the monthly rate, redeemed by code, and it ends on the clock            | Proposed |
| [0029](0029-refer-a-friend.md)                                                       | Refer-a-friend is a household-invite look-alike that grants a gift, not a household invite with a prize bolted on          | Proposed |
| [0030](0030-household-trash-moves-rows-out-of-the-live-key-space.md)                 | The household trash moves rows out of the live key space instead of flagging them                                          | Proposed |
| [0031](0031-reply-to-act-on-reminder-emails.md)                                      | A reminder can be answered by mail, through a hashed per-email reply address that reaches only the tasks that email listed | Proposed |
| [0032](0032-household-chat-channel-webhooks-sealed-with-kms.md)                      | A household chat-channel webhook is the first replayed secret, so it is sealed with KMS                                    | Proposed |
| [0033](0033-plant-photos-are-served-only-through-short-lived-signed-urls.md)         | Plant photos are served only through short-lived signed URLs                                                               | Accepted |
| [0034](0034-the-app-stays-signed-in.md)                                              | The app stays signed in: the refresh token lives in the device keychain, for a year                                        | Accepted |
| [0035](0035-the-ios-app-opens-signed-out-on-a-native-intro.md)                       | The iOS app opens signed-out on a native intro that hands off to the web's own sign-in and sign-up                         | Accepted |
| [0036](0036-the-ios-app-asks-for-a-rating-after-care-is-recorded.md)                 | The iOS app asks for an App Store rating after care is recorded, with Apple's own sheet                                    | Accepted |
| [0037](0037-the-android-app-gets-the-native-frame-in-kotlin-and-compose.md)          | The Android app gets the native frame, in Kotlin and Jetpack Compose, behind the iOS plugin's interface                    | Accepted |
| [0038](0038-plant-pages-may-carry-a-labeled-paid-link-to-a-plant-shop.md)            | The public plant pages may carry one labeled paid link to a plant shop, off by default                                     | Proposed |
| [0039](0039-trial-lifecycle-emails.md)                                               | Two emails at the end of the no-card trial: day 10 and day 14, off by default                                              | Proposed |
| [0040](0040-seedling-cut-to-8-plants-and-2-people-with-grandfathering.md)            | The free plan is cut to 8 plants and 2 people, and households created before the cut keep 20 and 3                         | Accepted |
| [0041](0041-apple-in-app-purchase-in-the-iphone-app.md)                              | Apple In-App Purchase in the iPhone app, beside Stripe, off by default                                                     | Proposed |
| [0042](0042-garden-repriced-to-2-99-with-identification-sold-only-by-the-pack.md)    | Garden is repriced to $2.99 a month or $24.99 a year, and plant identification leaves the plan                             | Accepted |
| [0043](0043-the-ios-app-is-iphone-only-for-its-first-review.md)                      | The iOS app is iPhone-only for its first App Store review                                                                  | Accepted |
| [0044](0044-the-iphone-app-does-not-spend-identification-packs-bought-on-the-web.md) | The iPhone app does not spend identification packs bought on the website                                                   | Accepted |
| [0045](0045-production-grants-plans-for-production-app-store-transactions-only.md)   | Production grants plans for Production App Store transactions only                                                         | Accepted |
| [0046](0046-an-uploaded-photo-is-checked-and-stored-apart-from-the-upload.md)        | An uploaded photo is checked and stored apart from the upload                                                              | Accepted |
| [0047](0047-an-invite-admits-a-limited-number-of-people-and-can-be-turned-off.md)    | An invite admits a limited number of people and can be turned off                                                          | Accepted |
| [0048](0048-a-changed-email-address-takes-effect-only-after-it-is-verified.md)       | A changed email address takes effect only after it is verified                                                             | Accepted |
| [0049](0049-aws-trusts-github-environments-and-the-pipeline-cannot-widen-itself.md)  | AWS trusts GitHub environments, and the deploy pipeline cannot widen itself                                                | Accepted |
| [0050](0050-seedling-has-no-member-cap.md)                                           | The free plan has no member cap                                                                                            | Proposed |
| [0052](0052-read-only-api-keys-come-with-garden.md)                                  | Read-only API keys come with Garden; keys that can change tasks stay with Greenhouse                                       | Proposed |

> Numbers not in use: 0001, 0051. Gaps are expected — a number can be claimed on a branch that never lands — and this line is generated, so a file that goes missing shows up here instead of silently.

<!-- END:ADR-INDEX -->

> Several earlier decisions (Cognito for auth, React+Vite+TanStack Query, gated external integrations) are documented inline in `docs/architecture.md` / `docs/strategy-review.md` and could be backfilled as ADRs when next touched.
