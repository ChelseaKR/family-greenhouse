# Billing

> **Status — paid plans are live.** The commercial hold of July 14, 2026 was
> lifted on September 1, 2026 (`commercialHoldActive: false` in
> `commercial-status.json`) and the production runtime gate opened on
> September 2, 2026 (`payments_enabled = "1"`, release 0.23.3). Stripe
> Checkout and the customer portal are on for the hosted web app. The two gates
> below still decide, on every request, whether a session can be created; see
> [`COMMERCIAL-STATUS.md`](./COMMERCIAL-STATUS.md) for their current values
> and the kill switch.

The architecture is Stripe-backed subscriptions and three plans with per-tier
caps. Whenever either gate is shut — the repository hold or an environment's
runtime gate — public plan responses omit prices and the API refuses to create
new Checkout or customer-portal Sessions. Neither gate covers webhook handling,
so a correctly configured environment always processes cancellation and other
supported, already-originated Stripe events; a webhook cannot initiate a
purchase.

## Plans

Source of truth: `backend/src/models/plans.ts`.

| Plan       | Monthly           | Plants cap | Members cap | Notes                                                                             |
| ---------- | ----------------- | ---------- | ----------- | --------------------------------------------------------------------------------- |
| Seedling   | Free              | 8          | Unlimited   | Default for every new household                                                   |
| Garden     | $2.99 ($24.99/yr) | 200        | Unlimited   | Free trial once per household, no stacking; was $4.99 until 2026-11-07 (ADR 0042) |
| Greenhouse | $9.99             | 5000       | Unlimited   | Free trial once per household, no stacking                                        |

`scripts/check-doc-figures.mjs` re-derives all six cap figures above from
`plans.ts` on every `npm run verify`, and fails both when a number is wrong and
when the row stating it is deleted. Do not hand-edit them; change `plans.ts`
and let the gate tell you what this table should say.

The tiers are drawn on **homes and hands**, not collection size
([ADR 0014](adr/0014-plans-drawn-on-homes-and-hands.md)). `plans.ts` states the
reasoning at each limit. Seedling was 20 plants and 3 members, set generously to
buy member #2; on 2026-10-23 the owner cut it to 8 plants and 2 members
([ADR 0040](adr/0040-seedling-cut-to-8-plants-and-2-people-with-grandfathering.md))
after the real households turned out to hold 5 to 9 plants with one or two
people, so the old caps were limits nobody met. A household created before
`SEEDLING_LIMITS_CUT_AT` keeps 20 plants and 3 members while it is on Seedling
(`withSeedlingGrandfather`, read off the row's own `createdAt`, so nothing was
backfilled).

On 2026-12-11 the member cap came off Seedling
([ADR 0050](adr/0050-seedling-has-no-member-cap.md)): by then the apps this one
is compared with shared a household at no charge, so a paywall at the third
person priced the one thing the product is for. Members are now uncapped on
every tier, the grandfathering rule restores the plant cap only, and the
members column records that rather than a boundary. The cap machinery
(`addMember`'s transacted `maxMembers`, the 402 on a lost join) is still in
the code and is handed `null`.

> **Superseded note, kept because it was load-bearing advice.** This paragraph
> used to say Seedling's member cap was "deliberately the same as Garden's, not
> 1", that household sharing was "a free, unrestricted capability by design",
> and — directly — that a reader who saw a smaller number in `plans.ts` should
> not "fix" `plans.ts` but trust this file instead. ADR 0014 re-cut the tiers
> and made all of that false, so the instruction pointed maintainers away from
> the source of truth and at a stale table. `plans.ts` is the source of truth;
> this file follows it, and now the gate enforces that direction.

Caps are enforced in:

- `POST /plants` → counts existing plants in the household, refuses creation with HTTP **402 Payment Required** if at the cap
- `POST /households/join/:inviteCode` → counts existing members, same 402 if full

### Entitlement vs. plan

A household's `planId` says which plan it is **on**. It does not say whether it
is **paying** for it. `getEntitledPlan` (`backend/src/models/plans.ts`) resolves
the second question, and the gates listed below use it rather than
`getPlan(sub.planId)`:

| Stripe `subscription.status`                                       | Caps resolve to  |
| ------------------------------------------------------------------ | ---------------- |
| `active`, `trialing`                                               | the paid plan    |
| `past_due` (Stripe is retrying a failed payment)                   | the paid plan    |
| none recorded (free tier, one-time lifetime grant)                 | the plan on file |
| `unpaid`, `incomplete`, `incomplete_expired`, `paused`, `canceled` | Seedling         |

A household with **no** Stripe state at all and a running no-card trial resolves
to Garden; a household with any Stripe state resolves by the table above and
nothing else. See [The no-card Garden trial](#the-no-card-garden-trial).

**A failed payment keeps the plan while Stripe retries it, and ends in
cancellation.** This is the owner's decision on
[#593](https://github.com/ChelseaKR/family-greenhouse/issues/593): the grace
period on 2026-09-17, and its end state on 2026-09-19. After a failed payment
the household keeps paid access while Stripe's automatic retries run — that is,
while the subscription is `past_due`. When the **last** retry fails, Stripe
**cancels** the subscription (`customer.subscription.deleted`, status
`canceled`, planId reset to `seedling`) and the household is on Seedling's free
caps. This replaces the earlier "no grace period" assumption.
`unpaid`, `incomplete` and `incomplete_expired` stay non-entitled, as does
`paused`. `unpaid` is what "mark the subscription unpaid" would produce, so a
wrong choice between those two settings still fails safe. Lifetime and gift
floors apply underneath exactly as before. Recovery needs no code path of its
own: when the card goes through, Stripe sends `customer.subscription.updated`
with `→ active`, the webhook writes the status, and entitlement follows it. A
subscription that has already been canceled does not recover: the household
starts a new one.

**How long the window lasts is Stripe's, not ours, and it is not a number of
days anywhere in this repository.** It is the retry schedule configured in the
Stripe Dashboard, which nothing here reads, so the Terms and the app say "while
we retry your card" rather than inventing a figure. The code assumes no
particular schedule, only that it is finite and that what happens at its end is
set to cancel. What ends the window is Stripe's "subscription status after all
retries fail" setting, and **that setting is load-bearing**:

| Setting after all retries fail  | What the household gets                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------- |
| Cancel the subscription         | `customer.subscription.deleted` → `canceled`, planId `seedling`: free. **Chosen.** |
| Mark the subscription unpaid    | `customer.subscription.updated` → `unpaid`: free. Safe, but not the decision.      |
| Leave the subscription past-due | stays `past_due` **indefinitely: paid access with no payment** — do not use        |

**Owner checklist.** Nothing in this repository can read or set these, and
the app's copy (the banner, Settings → Plan status, the Terms, the
payment-failed email) says "canceled" as a fact.

| Setting (live mode)    | State                                                                         |
| ---------------------- | ----------------------------------------------------------------------------- |
| After all retries fail | **Done:** Cancel the subscription. Confirmed by the owner on 2026-10-01.      |
| Retry schedule         | **Done:** Stripe's Smart Retries default (about 2 weeks), the owner's choice. |

The steps below are how they were set, and what to check if they change.

1. **Retries.** Stripe Dashboard → **Billing** → **Revenue recovery** →
   **Retries** (`dashboard.stripe.com/revenue_recovery/retries`). Turn retries
   on. Stripe recommends **Smart Retries**, whose default policy is **8 tries
   within 2 weeks**; a custom schedule allows up to three retries, each a set
   number of days after the previous one. Whichever you pick sets how long a
   household keeps paid access after a declined card, so pick the length you
   are willing to give. Nothing in the code or the copy depends on the number.
   **Chosen: the Smart Retries default.**
2. **What happens after the last retry.** The **failed payment settings**
   ("Manage failed payments"), which Stripe's docs place at **Settings** →
   **Billing** → **Subscriptions and emails**
   (`dashboard.stripe.com/settings/billing/automatic#manage-failed-payments`;
   some Stripe pages link the same section under the Revenue recovery
   settings). Choose **Cancel the subscription**. Not "Mark the subscription as
   unpaid", and never "Leave the subscription past-due".
   **Set to Cancel the subscription (confirmed 2026-10-01).**
3. **The webhook keeps the app in step.** The endpoint must be subscribed to
   `customer.subscription.updated`, `customer.subscription.deleted` and (for
   the email) `invoice.payment_failed`; see `docs/external-services-setup.md`.
4. **Watch one happen, in test mode.** Create a customer on a **test clock**
   with the card `4000 0000 0000 0341` (it attaches, then declines every
   charge), subscribe it to a plan, advance the clock past the retry schedule,
   and confirm the household goes `past_due` (banner shows, plan kept), then
   `canceled` (free caps, banner gone). Then the same with a card that is
   updated mid-retry, and confirm it goes back to `active`.
5. **Hard declines wait out the window.** Stripe keeps a scheduled retry
   "pending" for a card that returned a hard decline (a lost or stolen card, for
   example) but does not run it until the customer supplies a new payment
   method. The subscription stays `past_due` for the whole window in that case
   too, so the household keeps paid access for the whole window even though no
   further charge will be attempted. That is the decision as written; a shorter
   schedule is the only lever.

Check these again whenever Stripe billing settings change. This repository
cannot verify them.

This is deliberately the same shape as a downgrade, not a lockout: see
"Plan caps and downgrades" below. Existing plants and members stay readable and
editable; only new creations pause.
`GET /billing/me` reports the same entitled caps in its meters, so the numbers
the UI shows are the numbers the API enforces; `planId` in that response stays
the plan the household is on.

### Starting something new vs. continuing something already issued

The rule above answers "may this household **start** something?". A second
question turned out to be hiding underneath it: **what happens to a thing
already issued and in somebody else's hands?**

An `unpaid` household should not be able to mint a new sitter link. But a
sitter standing in that household's kitchen, holding a link that worked when it
was shared, is not the buyer and cannot enter a payment method — and the plants
are what pay for the mistake. A printed plant tag is a sticker on a pot. A
kiosk is a screen on a wall.

So `models/plans.ts` exposes **two entry points over one concept**:

| Function                             | Question                                               |
| ------------------------------------ | ------------------------------------------------------ |
| `getEntitledPlan(sub)`               | may this household **start** something new?            |
| `getEntitledPlanForIssuedGrant(sub)` | what does an already-issued, unexpired grant **keep**? |

Both apply the lifetime floor. The lenient one is bounded three ways: every
grant it serves carries an expiry that is checked before it is reached, the
plan row itself falls to Seedling when `customer.subscription.deleted` finally
fires, and each use of it is pinned in a reviewed baseline (below).

**Decisions, per surface** (#476):

| Surface                         | Starting                                     | Continuing                                                                 |
| ------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------- |
| Sitter links                    | issuing follows entitlement (402)            | an issued, unexpired link keeps its brief and photo-back to `expiresAt`    |
| Move Day                        | firing a new season follows entitlement      | a season claimed inside the 14-day card window stays visible               |
| Plant tags                      | issuing a label follows entitlement (402)    | scanning is **never** entitlement-checked; revocation is the control       |
| Kiosk                           | issuing a link follows entitlement (402)     | the mounted display is **never** entitlement-checked; revoke stays ungated |
| Caretaker seats                 | creating a seat follows entitlement (402)    | list / revoke / report stay open on every tier                             |
| Auto-handoff (escalation)       | turning the rule ON follows entitlement      | the stored rule survives; the hourly scan simply stops acting on it        |
| Analytics, coverage, away recap | follow entitlement — the reader is the buyer | n/a                                                                        |

Refusing to fire Move Day leaves the season **unclaimed** rather than burning
it, so the next dashboard load after the card is fixed produces the list.

The gates `getEntitledPlan` covers are plant create, plant reactivate,
shared-plant accept, bulk import, household join, the public read API
(`middleware/apiKey.ts`), API key **minting** (`handlers/apiKeys`), the Plant.id
allowance, the care assistant, the leaf-health monthly allowance, the cap
`GET /chat/budget` reports, cross-home Today, sitter-link **issue**, plant-tag
**issue** and the print sheet's allowance, kiosk-link **issue**, caretaker-seat
**create**, auto-handoff **enable** and its hourly scan, Move Day **fire**, the
analytics history window, year in review, coverage, the away recap, and the
double-care detector.

### The ratchet

`backend/scripts/check-entitlement-gates.mjs` (`npm run entitlements:check`,
in `npm run verify` and CI's required Lint job) fails on any new call to
`getPlan` / `planLimits` / `planHasFeature` — or to
`getEntitledPlanForIssuedGrant`, or any index into the catalog, `PLANS[…]` —
that is not in `backend/scripts/entitlement-gates-baseline.json` with a reason
and the pinned argument it is called with. It fails equally on a stale entry
and on an entry whose argument has drifted, so the baseline can only shrink.

It exists because this section used to claim "every paid-feature gate uses it"
and that was not true: the rule stopped applying to code written after #364,
and a new violating gate landed _while_ #476 was open. A hand-maintained list
of gates is a snapshot, not a control.

`PLANS[…]` was added after the fact, and the reason is worth keeping. The gate
originally watched function names only, so `PLANS[h?.planId ?? 'seedling']` —
`getPlan` with the unknown-id fallback written out by hand, reaching the same
wrong answer — was invisible to it. `src/local-server.ts` resolved twenty
paid-feature decisions that way, so the dev server kept granting a `past_due`
household everything and kept dropping a lifetime owner to Seedling, while the
gate reported green. That mattered because the integration suite exercises the
mock: a test could pass against behaviour production does not have.
`tests/integration/local-server-entitlement.test.ts` now pins the mock's
answers against the table above, the way `tests/integration/route-parity.test.ts`
pins its route table.

Still invisible, and stated here rather than left to be found: a bare
comparison against the plan row (`sub.planId === 'greenhouse'`), because
`.planId` is read legitimately almost everywhere; and `strongestPlan(ids)`, the
per-USER homes cap, which resolves from plan rows in `services/homesGate.ts`
and its mock mirror. #476 did not convert the homes cap — whether one
household's failing card should shrink a _different_ household's homes
allowance is an open product question, not an oversight.

The 402 response body carries a friendly explanation referencing the plan name; the frontend shows it as an error toast and links to `/settings/billing`.

## Frontend flow

```
Settings → Billing
   ▲              ▲
   │              │
Pricing CTA   Stripe Customer Portal
   │              ▲
   │              │
   ▼              │
POST /billing/checkout
   ▼
Stripe Checkout (off-site)
   ▲
   │ user pays
   │
   ▼
Stripe webhook → POST /billing/webhook
   ▼
DDB household row updated (planId, status, stripeCustomerId, ...)
```

The client half of this flow is live. `billingService`
(`frontend/src/services/billingService.ts`) exports `listPlans`,
`getCurrentSubscription`, `createCheckout`, `createTopUpCheckout` and
`createPortalSession`; `BillingSettings` calls them (an earlier revision of this
paragraph, written under the commercial hold, said the purchase UI had been
removed — see [`COMMERCIAL-STATUS.md`](./COMMERCIAL-STATUS.md) for the hold's
history).

The "Switch to X" button on `BillingSettings` does:

1. Call the backend `POST /billing/checkout`, which creates a Stripe Checkout Session and returns its URL
2. Frontend `window.location.href = result.url` → user lands on Stripe-hosted checkout
3. After success/cancel, Stripe redirects to `${FRONTEND_URL}/settings/billing?status={success|cancel}`
4. The settings page reads the query string and shows a friendly notice

The portal flow ("Manage subscription") was the same shape — `POST /billing/portal` returns a Stripe Customer Portal URL, frontend redirects there. Cancel + payment-method updates happen in Stripe's UI. Both endpoints answer 503 while the hold is active.

### One plan checkout at a time

Every billing field on the household row is written by the **webhook**, and
`createCheckoutSession` used to write nothing. So between Stripe redirecting a
buyer back (step 3) and `checkout.session.completed` landing, the row said
nothing about the purchase — and the guard that refuses a second concurrent
subscription keys off `stripeSubscriptionId`, exactly the field the webhook had
not written yet. A second click in that window passed it and minted a second
Session: two subscriptions, both renewing, until somebody noticed the extra
charge. (`checkoutAttemptId` is a fresh UUID per click, so Stripe's idempotency
key did not collapse it either.)

`createCheckoutSession` now records the Session it hands out on the row
(`pendingCheckoutSessionId` + `pendingCheckoutAt`, internal — never on
`GET /billing/me`) and refuses another plan checkout while that marker is
**fresh**. The rules, all in `services/billing.ts`:

- **The Session is bounded.** Every plan Session carries
  `expires_at` = creation + `CHECKOUT_SESSION_LIFETIME_SECONDS` (30 minutes,
  the shortest Stripe allows; its default is 24 hours). A Session that can
  still be paid must still be guarded, so the refusal has to hold at least this
  long — and the only signal that a buyer simply closed the Stripe tab is that
  no signal ever comes. At the 24-hour default the same logic would lock a
  household that abandoned a checkout out of buying for a day.
- **The refusal is bounded.** `PENDING_CHECKOUT_WINDOW_MS` is the Session's
  lifetime plus fifteen minutes for the webhook that follows a completion in
  the last moments of it (normally seconds; the allowance covers Stripe's first
  retries). Forty-five minutes is the longest a household can be refused for a
  checkout it walked away from. Any finite window leaves the case of a webhook
  later than that; the settings page tells a returning buyer not to check out
  again in exactly that case (`awaitingEntitlement`), and this guard is what
  makes the instruction unnecessary for the ordinary one.
- **Four states, never two** (`pendingCheckoutState`): `none`, `fresh`
  (refuse), `stale` (older than the window: expired at Stripe by construction —
  proceed), and `undated` — a Session id with no usable timestamp. The claim
  writes both in one update, so `undated` only comes from a hand-edited row; it
  is **refused** and logged (`pending_checkout_marker_undated_refusing`)
  rather than read as "nothing pending", because a marker that cannot be dated
  is a checkout that cannot be ruled out, and a visible lockout an operator can
  clear beats a silent second subscription.
- **The read is the early refusal; the write is the guard.** The marker is
  written with a conditional update that admits only no marker, a stale
  marker, or the same Session id (a safe HTTP retry gets the same Session back
  from Stripe). Two requests that both read "nothing pending" cannot both hand
  out a URL: the loser is refused, and its Session — never handed to anyone —
  expires on its own.
- **Failure direction: a Session the row could not record is not handed
  out.** If the marker write fails, the caller gets an error, not a URL, and
  logs `pending_checkout_marker_write_failed` with the Session id. Nobody has
  that Session's URL, so nobody can complete it.
- **Released by what Stripe reports.** A settled `checkout.session.completed`
  (or `async_payment_succeeded`) clears the marker **in the same write** that
  records the subscription or lifetime tier, so there is no moment at which the
  row says neither. `checkout.session.expired` releases it early, for the
  Session named and no other — optional on the endpoint (see
  [`external-services-setup.md`](./external-services-setup.md)); without it an
  abandoned checkout's hold lifts when the window lapses. An **unsettled**
  completion (`payment_status` neither `paid` nor `no_payment_required`) grants
  nothing and leaves the marker to lapse.
- **The refusal is its own error.** The service throws `CHECKOUT_PENDING:`;
  `POST /billing/checkout` maps it to **409 `details.code: CHECKOUT_PENDING`**
  with a message quoting the window, and the web client shows
  `settings.billing.errorCheckoutPending` — not "already subscribed" (the row
  does not say so yet) and not "provider failed" (nothing failed).
- **A fresh marker is checked with Stripe, not refused outright (2026-11-05).**
  A buyer who taps Stripe's back arrow to pick another plan used to be refused
  for up to 45 minutes. Now `createCheckoutSession` retrieves the Session the
  marker names (`settlePendingCheckout`):
  - `open`: expire it (`checkout.sessions.expire`, after which it can never be
    paid), then mint the new Session and claim it with an extra admission,
    `#pendingCheckoutSessionId = :replacing`, the expired Session's exact id.
    One exception: an open Session stamped with this same click's
    `metadata.checkoutAttempt` (the idempotency key) is a safe retry, and is
    left open so Stripe hands the same Session back.
  - `expired`: replace it the same way, without calling expire.
  - `complete`, or a status Stripe does not state: refuse with
    `CHECKOUT_PENDING` as before. A buyer who paid is never replaced.
  - Any Stripe error (the retrieve fails, the expire fails, including the race
    where the buyer completes it in the same instant, or the expire does not
    come back `expired`): refuse with `CHECKOUT_HOLD_UNVERIFIED`, mapped to
    **503 `details.code: CHECKOUT_HOLD_UNVERIFIED`** ("No new charge was
    made. Please try again in a minute."). Nothing is created.

  A request that loses the claim race also expires the Session it just minted,
  so a double-click never leaves two payable Sessions at Stripe (the negative
  control in `billing.test.ts` shows the race would leave two without it).

- **The cancel return releases the hold.** Stripe sends a buyer who backs out to
  `/settings/billing?status=cancel`. The page says "No charge was made. You
  can choose a plan again." and, for an admin, calls
  `POST /billing/checkout/release` once, which expires the held Session if it is
  still open (`releasePendingCheckout`). The marker is kept on purpose: the
  `checkout.session.expired` webhook clears it if subscribed, and otherwise it
  lapses on its usual clock, so the abandoned-checkout email keeps its timing.
  The next plan click sees the Session as `expired` and goes straight through.
  A failed release is quiet; the next click asks Stripe again.
- **Identification top-ups are outside it.** A second pack is a second pack,
  delivered; it is not a renewing liability. The top-up path keeps its own
  rules (below).

### Members ask, admins buy

Checkout and the portal are `requireAdmin`, so a plain member who hits a paid feature cannot buy it. Rather than hiding the feature, the UI renders it **locked** (`frontend/src/components/LockedFeature.tsx`): what it is, which plan includes it at what monthly price, and a one-tap "Ask _admin name_ to upgrade". The tap calls `POST /households/{id}/upgrade-requests` (`backend/src/handlers/households/upgradeRequests.ts`), which:

- resolves the tier the ask is really for from the household's current plan (`backend/src/models/upgradeFeatures.ts` — cap-shaped features resolve against the live catalog, so a re-cut of `plans.ts` does not strand them);
- resolves **every** admin of the household from the membership rows (never the requester), and sends each an email through SES plus a browser/native push through the normal notifier fan-out, both naming the feature;
- records an `upgrade.requested` row in the household activity feed so the ask stays visible in-app;
- refuses a repeat for the same member + feature inside **7 days** with a DynamoDB conditional Put on `HOUSEHOLD#{id} / UPGRADE_REQUEST#{feature}#{userId}` (429, `details.nextAllowedAt`), which is also what bounds the feature's cost to at most one SES send per admin per member per feature per week;
- answers 409 to an admin (they hold the real controls), 409 when the plan already includes the feature, and 503 while payment activity is paused — an ask nobody can act on is noise.

Nothing on this path touches Stripe. Delivery flags in the response are honest: `emailDelivered: false` means no email left the building (failed or unconfigured), and the card says so instead of claiming success.

Adopting the lock on a new gated surface is three steps: add the feature id to `FEATURE_CATALOG` in `backend/src/models/upgradeFeatures.ts` (mirror it in `frontend/src/services/upgradeRequestService.ts`), add `locked.features.<id>` to both i18n catalogs, and wrap the gated UI in `<LockedFeature feature="<id>">`.

**Where an ask fires matters as much as what it says.** The Away Kit's prompt
used to appear only in `SitterLinksCard`, when someone typed a window longer
than seven days — the moment of _failure_, and only for the minority who push
against a wall the form already shows them. `away_kit` is now also asked from
`TripSitterOffer`, mounted in the vacation form, which is where a person
declares a dated trip and which mentioned sitter links nowhere (#480). The
component says two true things there: that a sitter link exists at all (free,
and the pointer half is not an upsell), and — only from a `sitterLinkMaxDays`
it actually read — how long one link on this plan covers. It renders the
locked card only on `features.awayKit === false`, so a Garden household over
its own 90-day cap is told the cap and offered nothing.

### Split the bill

On each paid tier card in Settings → Billing, `frontend/src/features/pricing/SplitTheBill.tsx` prints "$4.99 ÷ 4 members ≈ $1.25 each" from the live catalog price and the household's active member count (`usageDetail.memberCount` from `GET /billing/me`). The arithmetic is integer cents (`billSplit.ts`): the shares always sum to the total and an uneven split states the exact breakdown. A share action uses the Web Share API where available and copies a plain-text line otherwise. It hides itself for a household of one and whenever the member count is unknown — an unreadable count is never rendered as a split. The app never collects from members; one subscription covers the household.

## Usage response contract

`GET /billing/me` returns the household's subscription state and two usage
representations during the compatibility window:

| Field         | Presence                          | Counter types    | Client contract                                                                |
| ------------- | --------------------------------- | ---------------- | ------------------------------------------------------------------------------ |
| `usageDetail` | Always                            | `number \| null` | Source of truth for current clients; `null` means unavailable, never zero      |
| `usage`       | Only when both counters are known | `number`         | Legacy shape for cached/older clients that do not understand nullable counters |

Both objects carry `plantCount`, `maxPlants`, `memberCount`, and `maxMembers`.
The plan caps are always known. A genuine zero remains `0`; a missing, invalid,
or unreadable metadata counter becomes `null` in `usageDetail`. If either
counter is unknown, the server omits `usage` entirely so a numeric-only client
does not coerce unknown data into a zero-value meter.

When both counters are known, the two representations are identical:

```json
{
  "planId": "seedling",
  "usage": { "plantCount": 4, "maxPlants": 10, "memberCount": 2, "maxMembers": 6 },
  "usageDetail": { "plantCount": 4, "maxPlants": 10, "memberCount": 2, "maxMembers": 6 }
}
```

Partial knowledge is preserved per field, while the legacy object is omitted:

```json
{
  "planId": "seedling",
  "usageDetail": { "plantCount": 10, "maxPlants": 10, "memberCount": null, "maxMembers": 6 }
}
```

New clients prefer `usageDetail` and fall back to `usage` when talking to an
older backend. `evaluatePlanLimits` (`frontend/src/services/billingService.ts`)
turns the counters into three states per dimension — `within`, `over`,
`unknown` — plus an `overall` that a known overage wins, an unknown counter
takes next, and `within` only when every counter is known and inside its cap.
Each dimension is evaluated independently, so an unknown member count neither
manufactures a warning nor hides a known plant overage — and, because
`unknown` is never folded into `within`, an unreadable counter cannot silently
satisfy a limit. The machine-readable contract is in
[`api-spec.yaml`](api-spec.yaml).

## Backend implementation

`backend/src/services/billing.ts` is the single billing service. Key surfaces:

```ts
getStripe(): Stripe                                       // lazy-init Stripe client
getHouseholdSubscription(householdId): Promise<...>       // read planId + Stripe IDs from DDB
updateHouseholdSubscription(householdId, fields): Promise // write back
createCheckoutSession({...}): Promise<{ url }>            // Stripe Checkout
createPortalSession(householdId, returnUrl): Promise<...> // Stripe Customer Portal
deltaForStripeEvent(event): SubscriptionDelta | null      // pure: webhook event → DDB delta
applyStripeEvent(event): Promise                          // calls deltaForStripeEvent then writes
```

### The free trial is once per household, and does not stack

`checkoutTrialFor` (`backend/src/models/checkoutTrial.ts`) decides what a new
subscription checkout gets before its first charge, and both
`createCheckoutSession` and `GET /billing/me` call it on the same row:

| The household                                                       | Checkout gets                                           | `GET /billing/me`                                        |
| ------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------- |
| has `trialConsumedAt` (had a card trial)                            | no trial, charged at checkout                           | `trialAvailable: false`                                  |
| is on its no-card trial, ending at least 48 h 30 min from now       | `subscription_data.trial_end` = the no-card trial's end | `trialAvailable: true`, `checkoutTrialEndsAt` = that end |
| had a no-card trial that has ended, or ends sooner than 48 h 30 min | no trial, charged at checkout                           | `trialAvailable: false`                                  |
| never had a no-card trial                                           | `trial_period_days: 14`                                 | `trialAvailable: true`, no date                          |

The no-stacking rows are the owner's decision of 2026-10-23: a household that
had 14 card-free days and then subscribes is first charged when those days end
("add a card now; your first charge is on {date}"), not 14 days after checkout.
Stripe refuses a Checkout `trial_end` less than 48 hours out; the extra 30
minutes is the Session's own lifetime, so the date stays valid until the
Session expires.

`subscription_data.trial_period_days` is set only when the household has no
`trialConsumedAt` on its metadata row and no no-card trial. That marker is written write-once by the
webhook the first time Stripe confirms a trial (a `trialing` subscription, a
subscription carrying trial dates, or a subscription-mode Session that required
no payment) and is never cleared by cancellation. Re-subscribing after
cancelling stays deliberately possible; collecting a second 14 free days does
not. The marker itself is internal and is not exposed by `GET /billing/me`;
what that endpoint publishes is the derived boolean `trialAvailable`, so the UI
can say which of the two a household is about to buy without ever learning the
date (#602). Every user-facing sentence about the trial has to be written for
both cases — the acquisition surfaces say a household's FIRST subscription,
and Settings → Billing branches on `trialAvailable`.

### Price reconciliation

`backend/src/services/stripePrices.ts` compares the amounts this repository
PUBLISHES against the Price objects Stripe would CHARGE.
`createCheckoutSession` retrieves the price it is about to charge and refuses
unless `unit_amount`, `currency`, and the recurring interval match
`models/plans.ts` — and refuses when the price cannot be retrieved at all.
`createIdentifyTopUpCheckoutSession` does the same against
`IDENTIFY_TOP_UP_PACK` via `assertIdentifyTopUpPriceMatchesCatalog`, and it
matters more there, not less: the top-up webhook grants credits from the
`credits` metadata stamped at checkout rather than from what Stripe charged,
so an unreconciled price id would bill whatever it bills and still hand over
twenty identifications. `reconcileConfiguredPrices` sweeps every sellable
amount — the five plan cadences and the pack — for an ops check.
This is the only thing in the stack that would catch two transposed `price_…`
ids in tfvars: price ids encode neither amount nor cadence, and
`stripe_price_ids_are_live` only guards test-vs-live mode — now scoped by
`stripe_price_ids_attested`, which names the ids that attestation covers so an
unattested id fails the Terraform plan instead of warning past a `check` block.

The same retrieve expands the price's product, and once
`STRIPE_AUTOMATIC_TAX_ENABLED` is `"1"` the product's tax code is part of what
must match: every catalog item is sold as `CATALOG_TAX_CODE`
(`txcd_10103000`, "Software as a service - personal use"; the identification
pack is more uses of the same software and a gift month is prepaid months of
it, so neither takes the gift-card code), and a product carrying any other
code, or none, is a refused checkout. Products are made by hand in the Stripe
Dashboard, so this is the only place the code can be held to anything; with
the flag off the code is ignored, which is why today's products can carry the
account preset without refusing a sale. From 2027-01-01 California taxes
remotely accessed software (SB 122), and the code on the product is what
decides whether a Californian is charged the right tax.

Two gaps worth knowing about. The attested list proves an id was _reviewed_,
not that it charges the right amount, and reconciliation is what proves the
amount — so they are complements, not substitutes. And
`createIdentifyTopUpCheckoutSession` (ADR 0019) does **not** call
`assertPriceMatchesCatalog`: the pack's credits come from session metadata, not
from the price, so a wrong `stripe_price_id_identify_top_up` would charge
whatever that price says and still grant 20 credits. Extending reconciliation
to the one-time pack price is the open follow-up.

`deltaForStripeEvent` is intentionally pure. The webhook handler verifies the Stripe signature, calls `deltaForStripeEvent`, and applies whatever (if anything) it returns. This keeps the test surface small — `billing.test.ts` exercises the delta logic for every Stripe event type without ever touching DDB.

Webhook events we handle:

- `checkout.session.completed` / `checkout.session.async_payment_succeeded` → record customer + subscription IDs and planId from the session metadata, **but only once Stripe says the money settled**. A completed Session is not proof of payment: when a first subscription invoice fails, Stripe still completes the Session with `payment_status: 'unpaid'` while the subscription itself is `incomplete`. `payment_status === 'paid'` implies `active`; `no_payment_required` (a trial) implies `trialing`; anything else grants nothing at all, logs `stripe_checkout_session_unsettled_no_grant`, and waits for the subscription events. **Status is still never guessed** — where Stripe expanded the subscription onto the Session, its status wins over the value implied by `payment_status`, and the subscription events remain the authoritative source afterwards (otherwise every trialing household was recorded as `active`). The async event completes delayed one-time payment methods. A lifetime (`mode: 'payment'`) session is the exception: it has no subscription, so it writes `active` and clears the subscription ids.
- `customer.subscription.created` / `customer.subscription.updated` → record latest status + period-end + planId
- `customer.subscription.deleted` → reset to seedling, status canceled
- `checkout.session.expired` → no delta. Releases the household's pending-checkout marker if — and only if — it names the Session that expired (§ _One plan checkout at a time_). Optional on the endpoint; without it the marker lapses on its own.

Anything else is acknowledged and ignored.

**A paid event that grants nothing is never silent.** `applyStripeEvent` has
one exit a settled payment can reach having granted nothing at all — the
`return` taken when `deltaForStripeEvent` produces no delta — and it logs
`stripe_event_paid_no_grant` (`PAID_NO_GRANT_LOG_MESSAGE`) with the session
id, both household identity routes, and the `purchase` / `credits` / `planId`
metadata before returning. The `stripe_webhook_no_grant` metric filter matches
that message alongside the three subscription-path ones, so the existing
CloudWatch alarm pages on a single occurrence. It fires only for
`payment_status === 'paid'` on the two checkout events: an unpaid or deferred
session, a trial, and every subscription or invoice event are correctly silent
here. The realistic cause is an identification top-up whose `credits` metadata
is missing or nonsensical — the pack's credits come from checkout metadata, so
a break there charges $1.99 and delivers nothing. The event is still
acknowledged rather than retried (the metadata is fixed on the Session, so
redelivery would fail identically); the grant is made by hand from the session
id in the log line. `scripts/check-observability.mjs` asserts the TypeScript
message and the Terraform filter still agree.

Four more event types are read only for the billing emails below and never
change entitlement: `invoice.paid`, `invoice.upcoming`,
`invoice.payment_failed`, `customer.source.expiring`.
`invoice.payment_succeeded` is deliberately **not** handled — Stripe emits it
alongside `invoice.paid` for the same money, and handling both would send two
receipts for one charge.

Three of these also emit a server-side product event (`backend/src/utils/serverAnalytics.ts`). The distinction that matters: a subscription checkout carries `trial_period_days: 14` only when the household has not consumed its trial (see "The free trial is once per household" above), so for a household's FIRST subscription checkout completion is a **trial start**, and the money-moved signal is the later `trialing → active` transition. A household that already spent its trial gets no trial days and is charged at checkout, so `subscription_activated` is not a reliable "no money has moved yet" marker for it — the caveat `applyStripeEvent` already spells out at the emit site. See [`docs/analytics.md`](analytics.md) for the full contract — including why paid conversion keys off `customer.subscription.updated` rather than `invoice.payment_succeeded`, and how the dedupe ledger keeps an at-least-once redelivery from double-counting revenue.

## Billing emails

See [ADR 0023](adr/0023-billing-lifecycle-emails.md) for the reasoning; this is
the operational summary.

| Email                                               | Stripe event                                                                                                  | Phase          | Recipients        |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------- | ----------------- |
| Payment receipt (subscription)                      | `invoice.paid`                                                                                                | `charge`       | household admins  |
| Payment receipt (one-time: a pack, a lifetime tier) | `checkout.session.completed` / `.async_payment_succeeded` with `mode: 'payment'` and `payment_status: 'paid'` | `charge`       | household admins  |
| Renewal notice                                      | `invoice.upcoming`                                                                                            | `charge`       | household admins  |
| Payment failed                                      | `invoice.payment_failed`                                                                                      | `charge`       | household admins  |
| Card expiring                                       | `customer.source.expiring`                                                                                    | `charge`       | household admins  |
| Cancellation scheduled                              | `customer.subscription.updated`, `cancel_at_period_end` false → true                                          | `state_change` | household admins  |
| Cancellation complete                               | `customer.subscription.deleted`                                                                               | `state_change` | household admins  |
| Account deletion confirmation                       | `DELETE /me` (not a Stripe event)                                                                             | —              | the deleting user |

Three modules: `models/billingNotices.ts` (pure — what an event means and which
facts it actually carried), `services/billingEmailCopy.ts` (pure — `en`/`es`
copy and all `Intl` formatting), `services/billingEmails.ts` (recipients,
exactly-once, SES).

Operational notes:

- **All transactional.** Not gated on any notification preference or on the
  do-not-disturb window, and carrying no unsubscribe link. `notificationPrefs`
  is read for `timezone` only, so dates render in the recipient's zone.
- **Exactly once per recipient.** Each send takes
  `PK: STRIPE_EVENT#{eventId}`, `SK: EMAIL#{kind}#{userId}` with the same
  claim/send/finalize lease `welcomeEmail` uses. It is a _different sort key_
  from the ledger's `METADATA` row on purpose: that row is written after the
  apply so a failed apply stays retryable, and an email must not claim it.
  The finalize is allowed to FAIL, and that is the case the marker has to
  survive: a slot left in `sending` still carries a five-minute lease, and the
  claim treats an expired lease as reclaimable, so a Lambda timeout between
  SES accepting and the finalize landing would collect a Stripe retry and send
  a second receipt for one charge. `forceCloseSlot` therefore closes the slot
  unconditionally on that path (`finalizeRecovered: true` on the row marks
  it), because suppressing a receipt is recoverable — replay the event from
  the Stripe dashboard — and un-sending one is not. If BOTH writes fail the
  slot really is reclaimable, and `billing_email_marker_left_reclaimable` says
  so rather than leaving it to be discovered by a customer.
- **Dispatch never throws.** A 5xx would make Stripe redeliver an already
  applied event. A failed send releases its marker, so replaying the event from
  the Stripe dashboard delivers it.
- **Nothing is claimed from a failed read.** An unreadable amount prints no
  number; an unreadable renewal date sends no notice; a genuinely zero invoice
  (every 14-day trial has one) sends no receipt.
- **Payment failure links Stripe's hosted invoice page** (`hosted_invoice_url`
  off the event, validated to an https `stripe.com` host) so a customer can
  settle the invoice in one click. It says what the owner decided (#593): the
  household keeps its plan while the card is retried, and when the last retry
  fails Stripe cancels the subscription and the household moves to the free
  plan's limits (or, when no retry is left, says that cancellation follows
  unless the invoice is paid first). That is true only while Stripe's
  "subscription status after all retries fail" setting is **cancel**, a
  dashboard control this repository does not read: see the owner checklist
  under "Entitlement vs. plan". What entitlement does with whichever status
  arrives is settled: `getEntitledPlan` entitles `active`, `trialing` and
  `past_due`, so the household keeps its plan while Stripe retries, and an
  `unpaid`, `incomplete`, `incomplete_expired` or `canceled` household has
  Seedling's caps from the moment Stripe reports the status, with the lifetime
  floor still underneath it. Nothing is deleted: existing plants, tasks,
  photos and history stay readable and editable, and only new creations are
  refused (see "Plan caps and downgrades"). The email's "nothing is deleted
  either way" is therefore a claim the handlers keep.
- **The app says so too, in two stages** (`paymentFailureStage` in
  `frontend/src/features/billing/paymentFailing.ts`). While Stripe retries
  (`past_due`), `Settings → Plan status` says the payment failed, that the
  household keeps its plan and nothing has changed yet, that if the last retry
  fails the subscription is canceled and the household drops to the free plan's
  limits, and to update the card to keep the plan — no date, for the reason
  above. Once Stripe has given up without canceling (`unpaid`, `incomplete`,
  `incomplete_expired`: the defensive stage, since cancel is the chosen setting)
  it says the caps have dropped, and suppresses the generic over-limit banner while it shows,
  because that banner blames "your current plan" for a cap the plan does not
  have; during the retries the caps are the plan's own, so an over-limit
  warning then is real and stays. Without the lapsed notice the page stated
  the paid plan as a fact over meters showing Seedling's numbers, and the
  declined card appeared nowhere in the product — the email was the only
  notice, and it depends on the endpoint subscribing `invoice.payment_failed`
  and on SES.
- **And on every screen, not only that one** (#593). A household that never
  opens Settings found out from a 402 the next time it added a plant.
  `PaymentFailedBanner` (`frontend/src/features/billing/`) renders in the app
  frame (`Layout.tsx`) on every authenticated page except Settings → Plan
  status, which already says it, and the chat composer, which has no page
  padding. It reads the subscription the frame already holds, so it adds no
  request, and it has no dismiss state: it disappears when Stripe's
  `past_due → active` `customer.subscription.updated` lands and
  `GET /billing/me` reports a paid status. The action is an in-app link to
  Settings → Plan status, never a payment link, so the native shells stay
  within Guideline 3.1.1.
- **"What changed" follows the floor, not a fixed sentence.** Once the
  payment has lapsed, both notices name the free Seedling plan only when that
  is what the household keeps. `planWhilePaymentFails` mirrors
  `getEntitledPlan` for a non-entitled status — Seedling, raised by a lifetime
  tier (`withLifetimeFloor`) or a running gift (`withGift`) — so a household
  that owns Garden outright is not told it now has Seedling's limits.
- **`STRIPE_CUSTOMER#{id}` pointer.** `customer.source.expiring` carries only a
  customer id, so any notice that knows both ids writes this pointer (400-day
  TTL) and that one reads it. No pointer yet ⇒ no warning, never a guess.

If nothing arrives: check that the billing Lambda has `SES_FROM_EMAIL` (an
unset sender makes `emailNotifier.sendEmail` dry-run and return `false`), then
check the endpoint actually subscribes the event
(`docs/external-services-setup.md`), then grep the logs for
`billing_email_household_unresolved`, `billing_email_no_recipient`,
`billing_email_duplicate_skipped` and `billing_email_dispatch_failed` — each
names a different reason for silence.

## Webhook signature verification

The webhook route is the one place we _don't_ run the JSON body parser. Stripe signs the raw bytes of the request body, and any munging breaks the signature. The handler reads `event.body` as a string and calls:

```ts
billing.getStripe().webhooks.constructEvent(rawBody, signature, secret);
```

For this to work in API Gateway:

- The route's integration must be configured with binary media types or "passthrough" body handling so the body is not re-encoded
- The Lambda receives the body as a UTF-8 string (`isBase64Encoded` should be false for `application/json` Stripe requests)
- The `stripe-signature` header must be preserved (API Gateway lowercases header names — handler tries both cases)

## Setup checklist

The frontend needs no Stripe key. The Stripe integration uses the variables
below, but two independent controls sit ahead of them on every request: the
repository hold must be inactive and `PAYMENTS_ENABLED` must be exactly `1`.

| Var(s)                                                           | How it's set                                                                                                                                 |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `STRIPE_PRICE_ID_GARDEN_299` / `_GARDEN_ANNUAL_2499`             | `environments/<env>/terraform.tfvars` — NOT secret, committed; Garden's CURRENT $2.99 / $24.99 prices (ADR 0042), set together or not at all |
| `STRIPE_PRICE_ID_GARDEN` / `_GARDEN_ANNUAL` / `_GARDEN_LIFETIME` | same tfvars — the LEGACY $4.99 / $39.99 prices and the withdrawn $149 lifetime; renewals and the webhook's reverse map only, never sold      |
| `STRIPE_PRICE_ID_GREENHOUSE` / `_GREENHOUSE_ANNUAL`              | same tfvars                                                                                                                                  |
| `STRIPE_PRICE_ID_IDENTIFY_TOP_UP`                                | same tfvars — one-time price; blank = pack not for sale, checkout refuses                                                                    |
| `STRIPE_SECRET_KEY`                                              | GitHub Actions secret → `TF_VAR_stripe_secret_key` (cd-\*.yml)                                                                               |
| `STRIPE_WEBHOOK_SECRET`                                          | GitHub Actions secret → `TF_VAR_stripe_webhook_secret`                                                                                       |
| `commercial-status.json`                                         | committed shared status; `commercialHoldActive: false` since 2026-09-01                                                                      |
| `PAYMENTS_ENABLED`                                               | Terraform `payments_enabled`; defaults `"0"`, set to `"1"` in the production and staging tfvars                                              |

Empty values keep Stripe inert (the pre-billing behavior), so a half-finished
setup never breaks the app. An empty MONTHLY id makes a plan unbuyable; an empty
annual/lifetime id just hides that cadence.

A cadence can also be withdrawn from sale in code while its Stripe price stays
live: `withdrawnIntervals` on a plan (`backend/src/models/plans.ts`) makes
`GET /billing/plans` publish that cadence as `null` — the client already renders
that as "not available" — and makes `POST /billing/checkout` refuse it. The
price and its env var stay on the plan so that renewals on an existing
subscription still resolve to the right tier and the portal keeps managing
them. As of 2026-09-02 both annual cadences and Garden lifetime were withdrawn
(their AI-cost ceiling per household exceeded their monthly revenue); on
2026-11-07 Garden annual came back at $24.99 once identification left the plan
(ADR 0042), and Greenhouse annual and Garden lifetime stay withdrawn. Do not
archive any of those Stripe prices — existing subscriptions renew against them.

A tier can also be REPRICED (ADR 0042): the catalog names a new Stripe price
for a cadence and lists the old one under `legacyPrices`. A legacy price is
never offered, but `planIdFromPriceId` still maps it to its tier so renewals on
it keep resolving, and `reconcileConfiguredPrices` still checks it at its own
amount. Garden's `STRIPE_PRICE_ID_GARDEN` ($4.99) and `_GARDEN_ANNUAL` ($39.99)
are legacy; `_GARDEN_299` and `_GARDEN_ANNUAL_2499` are current, and
`GET /billing/plans` publishes a cadence as unavailable while its current id
is blank in the environment.

`payments_enabled` is per-environment, but `commercial-status.json` is shared
across both. Staging can therefore be opened for verification while production
stays shut, and the fail-closed client behaviour covers the gap: with the
status file lifted but an environment's `payments_enabled` still `"0"`, that
environment's API keeps reporting `paymentsAvailable: false` and the paid UI
renders the unavailable notice rather than a price. Today both environments are
open — production against live-mode Stripe, staging against test mode.

This checklist was completed for staging (test mode) and production (live
mode) when the hold was lifted; it is the procedure for any new environment.
`docs/COMMERCIAL-STATUS.md` holds the ordered runbook these steps sit inside:

1. Create a Stripe account; do the whole flow in **test mode** first, then repeat in live mode.
2. Create two **products** — Garden and Greenhouse (Seedling is free → no Stripe object). Add prices:
   - **Garden**: monthly $2.99 and annual $24.99 (ADR 0042, the current
     prices, `stripe_price_id_garden_299` / `_garden_annual_2499`); the
     earlier monthly $4.99, annual $39.99 and one-time **lifetime** $149 prices
     stay live for the households on them (`stripe_price_id_garden` /
     `_garden_annual` / `_garden_lifetime`) and are never sold again.
   - **Greenhouse**: monthly $9.99, annual $79.99 (no lifetime)
   - Greenhouse annual and Garden lifetime are kept for existing subscribers
     but are withdrawn from sale (`withdrawnIntervals`).
3. Paste the `price_…` ids into `infrastructure/environments/production/terraform.tfvars`. Garden's two current ids go in together: a plan with exactly one set fails.
4. Add `STRIPE_SECRET_KEY` (the `sk_…` key) as a GitHub Actions **repo secret**.
5. Create a Stripe **webhook endpoint** at `<API_URL>/billing/webhook` and subscribe it to the four events above. Production URL:
   ```
   https://ux8jg1lns0.execute-api.us-east-1.amazonaws.com/production/billing/webhook
   ```
6. Add the endpoint's signing secret (`whsec_…`) as the `STRIPE_WEBHOOK_SECRET` GitHub Actions repo secret.
7. Stripe → Settings → Customer Portal: allow cancel, update payment method, view invoices, **and update subscriptions** — listing the Garden and Greenhouse **monthly** prices as the products a customer may switch between, with prorations on so an upgrade takes effect immediately.

   The last capability is not optional, and it is the one that is off by
   default. Changing tier is portal-only by design: `POST /billing/checkout`
   refuses a second purchase on a live subscription with a 409
   (`ALREADY_SUBSCRIBED`, so a household is never billed for two concurrent
   subscriptions), and `BillingSettings` answers a subscribed household with
   "Use 'Manage subscription' above to switch to X" rather than a buy button.
   With subscription updates left off, that sentence opens a portal with no
   such control and an existing subscriber has **no route to a higher tier at
   all** — the checklist's own verification step ("a plan change made there
   re-resolves entitlement from the price id",
   [`COMMERCIAL-STATUS.md`](./COMMERCIAL-STATUS.md)) cannot be performed, and
   the webhook's `planIdFromPriceId` — which exists only to resolve a
   portal-initiated switch — is unreachable.

   List the Garden $2.99 monthly, the Garden $24.99 yearly and the Greenhouse
   monthly. Leave the **withdrawn** cadences and the **legacy** prices out of
   the switchable list (Garden $4.99 monthly and $39.99 annual, Garden
   lifetime, Greenhouse annual): they are not sold to anyone new, and
   offering them in the portal would start one from the surface that checkout
   refuses. Their prices stay live so existing subscriptions keep renewing —
   see § _Withdrawn cadences_ above.

8. Open the two gates — `commercialHoldActive: false` and
   `payments_enabled = "1"` — with the reviews and approvals in
   [`COMMERCIAL-STATUS.md`](./COMMERCIAL-STATUS.md).

For staging, repeat with the **test-mode** Stripe account + the staging tfvars/secrets. Use Stripe's test card `4242 4242 4242 4242` for paid flows.

## Local development

The local Express server never creates Stripe sessions, whatever the gates say:
Checkout and portal requests return 503 and never mutate the in-memory
household. Integration tests that need to exercise entitlement behavior seed an
in-memory plan fixture directly; they do not open a purchase path.

```
POST /billing/checkout -> 503 Payments are currently paused.
POST /billing/portal   -> 503 Billing access is currently paused.
```

This deliberately prevents local-development convenience code from becoming a
second activation path. Stripe mechanics are covered with isolated unit mocks;
do not point development UI at an external billing environment.

For `GET /billing/me`, the local server computes plant and member totals from
its in-memory records. Those reads have no unseeded or unavailable state, so
local responses include both `usage` and `usageDetail` with the same numeric
values. This is an intentional parity limit, not a claim that production
counters are always available. The nullable and partial-counter paths are
covered by the household-usage service, billing-handler, and frontend billing
tests instead of a synthetic local-server failure switch.

## Identification top-up packs

Identification is the one bundled entitlement with a hard per-call vendor
cost ($0.0585; ADR 0012), so beyond the plan's monthly allowance it is sold
by the pack rather than raised in tiers (ADR 0019): **20 identifications for
$1.99**, one-time, valid 12 months from purchase, never auto-renewed.

- **Offer:** `GET /billing/plans` publishes `identifyTopUp`
  (`{ available, credits, validityDays, priceUsd? }`). `available` is true
  only when payments are on AND `STRIPE_PRICE_ID_IDENTIFY_TOP_UP` is set AND
  the process answering holds `PLANT_ID_API_KEY`; `priceUsd` appears only
  when payments are on — the same fail-closed rule as the plan prices.
  **Credits nobody can spend are not for sale:** with no vendor key,
  `POST /plants/identify` answers "not configured" and consumes nothing, so
  a pack sold in that state is $1.99 for twenty identifications that cannot
  be made (found 2026-09-13, when the key had length 0 in production and the
  pack was still offered). The answer is per process — the `billing` Lambda
  must be given the key too (`infrastructure/modules/api/main.tf`, the
  `billing` entry of `handler_integration_environment`; it receives only the
  Stripe and email values today) or it publishes the pack as unavailable and
  refuses to sell it, which is the correct answer for a process that cannot
  vouch for the key.
- **Purchase:** `POST /billing/top-up/checkout` (admin only) opens a
  `mode: 'payment'` Checkout Session with `purchase: identify_top_up` and
  `credits: 20` stamped on its metadata. With the price env var blank it
  answers **400 `details.code: TOP_UP_NOT_CONFIGURED`**, and with no
  `PLANT_ID_API_KEY` in its process **400
  `details.code: IDENTIFICATION_NOT_CONFIGURED`** — both before touching
  DynamoDB or Stripe — never a fallback price, never a free credit, never a
  credit that cannot be spent. The card shows
  `identifyTopUp.errorIdentificationNotConfigured` for the second.
- **Grant:** the webhook grants on a PAID `checkout.session.completed` (or
  the later `async_payment_succeeded` for deferred methods) by creating one
  pack row `HOUSEHOLD#{id}` / `IDCREDIT#{sessionId}` with a conditional put.
  The Stripe **session id is the key**, so a redelivery, a retry after a
  crash between grant and ledger write, or two concurrent deliveries all
  grant nothing the second time — independently of the `STRIPE_EVENT#`
  ledger, which is written after the grant like every other event.
  The household METADATA row is never touched: a pack is credits, not
  entitlement.
- **Consumption:** `POST /plants/identify` draws on the plan allowance
  first and a credit only once the month's allowance is spent
  (`identifyBudget.reserveIdentification`), soonest-expiring pack first, via
  a conditional decrement. The success `usage` object gains `source`
  (`allowance` | `credit`) and, after a credit spend, `credits`
  (`{ remaining, expiresAt }`). The 402 gains `details`:
  `{ code: IDENTIFY_BUDGET_EXHAUSTED, allowance, planName, topUpAvailable, credits, topUp }`.
  An `allowance` of 0 is a plan that bundles none (Garden, ADR 0042): the
  clients say identification is not included, never that it is used up or
  resets, and the apps name no pack or price (`identifyTopUp.notIncludedInApp`).
- **Balance:** `GET /billing/me` carries `identifyCredits`
  (`{ remaining, expiresAt }`), or `null` when the read failed — unknown is
  never published as zero. It also carries `identifyAllowance`
  (`{ monthly, planName }`), the metered allowance Settings reads to pick the
  same wording.

## The no-card Garden trial

Decided 2026-09-13 ([ADR 0027](adr/0027-no-card-garden-trial.md)). Every **new**
household starts 14 days of Garden with no card. When the 14 days end it resolves
to Seedling on its own. Nothing is charged, and no card is asked for to start it.

- **App-side only.** The trial is two attributes on the household METADATA row,
  `noCardTrialStartedAt` and `noCardTrialEndsAt`, written once by
  `householdService.createHousehold`. The one exception is an operator-run
  restart for households whose trial ended during the 2026-09 to 2026-11 email
  outage, once each (ADR 0027, amendment of 2026-11-19; `docs/runbooks.md`). No
  Stripe customer, subscription, trial,
  price or checkout session is created to start, run or end it. No Stripe path
  reads or writes those attributes: `SubscriptionWriteField` excludes them.
- **Ends on the clock.** `noCardTrialState` (`models/plans.ts`) compares the time
  with `noCardTrialEndsAt` on every read. There is no job and no write at day 14.
- **Never combined with Stripe.** `hasStripeEntitlementState` is true for a
  household with a subscription status, a subscription id, a lifetime purchase or
  a paid plan on file. Such a household resolves exactly as before, whatever
  trial attributes its row carries, and is metered at its own tier. The household
  that has been on a card-based Garden trial since 2026-09-03 is one of these.
- **One per account.** The same transaction writes `USER#{userId} / NO_CARD_TRIAL`,
  conditional on it not existing, so an account's second household has no trial.
  Deleting the account's data deletes the claim, so the bound is one trial per
  confirmed account.
- **New households only.** Nothing backfills. A household created before this
  shipped has neither attribute and resolves as it always did.
- **AI is metered at Seedling.** A trial household gets Garden's caps and
  features, the care assistant included, but `getMeteredPlanId` hands identify,
  leaf-health and chat Seedling's allowances. The worst case is worked in
  `evals/UNIT-ECONOMICS.md` §4a.
- **Subscribing during the trial** goes through checkout, and the
  subscription's Stripe trial ends on the no-card trial's end date
  (`subscription_data.trial_end`), so the first charge is that day, not 14 days
  later. With less than 48 hours 30 minutes left, or after the trial, the
  checkout has no trial and charges at once. See "The free trial is once per
  household, and does not stack". Once Stripe state exists the no-card trial is
  no longer consulted for entitlement.

### What a trial household keeps at day 14

The downgrade contract in the next section applies unchanged. Nothing is deleted.

| Made during the trial         | After day 14                                                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plants past Seedling's 20     | Kept, readable and editable. Adding a plant, or reactivating one, is refused with a 402 until fewer than 20 are active.                                                                     |
| Members                       | Everyone stays, and more can join: Seedling has no member cap (ADR 0050).                                                                                                                   |
| Plant tags                    | Printed tags still work when scanned: the scan routes check no plan. The tags page shows the locked state instead of the list, and issuing a tag is refused. Revoking is not plan-gated.    |
| Sitter links                  | Live until their own expiry, with their task list. The handoff brief and photo-back stop, as at a cancelled subscription's period end. A new link follows Seedling's 1 live link of 7 days. |
| Away Kit recap, coverage view | Refused with a 402. The care history they read is kept.                                                                                                                                     |
| Auto-handoff rule             | The stored setting is kept and not acted on. It cannot be turned on.                                                                                                                        |
| Move day                      | A season already claimed stays claimed. The card is locked.                                                                                                                                 |
| Analytics                     | The window narrows to Seedling's 30 days. Older rows are kept.                                                                                                                              |
| Care assistant                | New turns are refused with a 402. Past conversations keep their usual 30-day expiry.                                                                                                        |

`backend/tests/unit/handlers/noCardTrialFallback.test.ts` time-travels a trial
household past day 14 through the real plants, plant-tag and sitter handlers and
fails if any delete, remove, archive, revoke, purge or clear is called.

### What the household is told, and where

`frontend/src/features/billing/NoCardTrialNotice.tsx` renders on the dashboard
and in Settings → Billing, with every figure read from the plan catalog:

- **While it runs:** what Garden adds, that no card is needed, that AI allowances
  stay at the free plan's, and the end date.
- **In its last 3 days:** the end date and the list of what changes.
- **After it ends:** what changed. The dashboard shows it for 7 days; Settings →
  Billing keeps it.

By default no email is sent about the trial. With the lifecycle emails switched on
(below) there are two. A trial ending is not a price change either way: no price,
charge or subscription moves.

### The trial lifecycle emails

[ADR 0039](adr/0039-trial-lifecycle-emails.md). **Off by default; on in
production** (owner decision 2026-10-23, `infrastructure/environments/production/terraform.tfvars`).

- **Day 10:** "Your Garden trial ends in N days", to the admins of a household whose
  trial is active and ends in four days or fewer.
- **Day 14:** "You are back on Seedling, and nothing was deleted", to the admins of a
  household whose trial ended in the last three days.
- **No price, no plans link** (owner decision 2026-11-19, ADR 0039 §7 as amended):
  the emails are notices about the trial's dates. They name no price, no first
  charge and no way to keep Garden, and carry no "See plans" button. Until 0.53.2
  they named the catalog's Garden prices and the first-charge date.
- **Contents:** the end date, plants added and care tasks done during the trial (read
  from existing rows), what Seedling holds (read from the plan catalog), and that
  everything already made is kept. A household with no plants is told "You have not
  added a plant yet." A household that had plants before its trial and added none
  during it is told how many active plants it has instead. A count that could not
  be read is omitted, never printed as 0.
- **Rules:** one-click unsubscribe (category `trial_notices`, preference
  `trialNotices`), quiet hours, bounce and complaint suppression, once per admin.
  A household with Stripe state or a running gift gets nothing.
- **Switch:** `trial_lifecycle_emails_enabled` in Terraform sets
  `TRIAL_LIFECYCLE_EMAILS_ENABLED=true` on the `digests` Lambda and enables the daily
  `trial-emails` rule. Owner steps to turn it on are in the pull request that added it.

### Measuring it without new tracking

The success measure is an aggregate count from logs that already exist, per
weekly cohort of first households:

- **Cohort:** `product_event` with `productEvent = "household_created"` and
  `properties.ordinal = "first"`, created on or after the release that ships this.
  Every one of them starts a trial, except an account's second household.
- **Activated:** the same household's `plant_added` with `ordinal = "first"`.
- **Outcome within 21 days:** the same household's `subscription_upgraded`, which
  the client sends when checkout starts.

```
filter msg = "product_event" and productEvent in ["household_created", "plant_added", "subscription_upgraded"]
| stats sum(productEvent = "household_created" and properties.ordinal = "first") as created,
        sum(productEvent = "plant_added" and properties.ordinal = "first") as activated,
        sum(productEvent = "subscription_upgraded") as checkoutStarts by householdId
| filter created > 0 and activated > 0
| stats count(*) as activatedHouseholds, sum(checkoutStarts > 0) as startedCheckout
```

Run it over a window from the cohort week's start to 21 days past its end. The
`householdId` values are collapsed by the second `stats` and never returned.

**Not measurable per household today:** opening Settings → Billing. `GET /billing/me`
is also fetched by the app shell on every page, so it does not mean the billing page
was opened, and frontend route telemetry carries no household. Distinct sessions
rendering `/settings/billing` are available only as an unattributed total.

## Gift subscriptions

Proposed 2026-09-13 ([ADR 0028](adr/0028-gift-subscriptions.md)). A signed-in
member pays once for **1–12 months of Garden or Greenhouse for another
household**, gets a code, and a household admin redeems it. Priced at the tier's
**monthly price times the months, with no discount** — a discounted twelve-month
gift would be the annual plan ADR 0012 withdrew, and a gift month must earn what
a subscription month earns because it is metered the same way.

- **Offer:** `GET /billing/plans` publishes `giftSubscriptions`
  (`{ minMonths, maxMonths, redeemWindowDays, plans: [{ planId, available }] }`).
  `available` per tier is true only when payments are on AND that tier's gift
  price env (`STRIPE_PRICE_ID_GIFT_GARDEN_MONTH` / `_GREENHOUSE_MONTH`) is set.
  The per-month amount is the tier's `monthlyPrice`, already on the catalog.
- **Purchase:** `POST /billing/gift/checkout` `{ planId, months }` — any member,
  not admin-only, because it charges the **buyer's own card** and changes nothing
  about the buyer's household. A `mode: 'payment'` Session against the one-month
  price with `quantity: months`, reconciled against the catalog first
  (`assertGiftPriceMatchesCatalog`). The Session carries **no `householdId` and
  no `client_reference_id`**, and attaches no Stripe customer: the buyer's
  household is neither granted nor receipted (`billingNotices.oneTimeReceipt`
  returns null for a gift), and no household admin's saved card can be offered.
  With the env var blank: 400 `details.code: GIFT_NOT_CONFIGURED` before Stripe.
- **Grant:** on a PAID checkout event the webhook (`applyStripeEvent` →
  `giftCodes.grantGiftPurchase`) writes three rows in **one transaction**:
  `GIFT#{sessionId}` (conditional put — the Session id is the idempotency key,
  so a redelivery creates nothing and mints no second code), `GIFTCODE#{hash}`
  (hash → session; the row never carries the code) and
  `USER#{buyerId} / GIFT#{sessionId}` (the buyer's copy, code in plain text, in
  the buyer's own partition, deleted with the account). Then the
  `STRIPE_EVENT#` ledger, after the grant like every other event. A paid gift
  whose metadata is broken reaches `stripe_event_paid_no_grant` (alarmed).
- **The code** is `FG` + 16 Crockford base32 symbols (80 bits from the OS
  CSPRNG), shown as `FG-XXXX-XXXX-XXXX-XXXX`. It is a bearer credential: never
  stamped on a Stripe object, never logged, shown only to the buying account via
  `GET /billing/gift/purchases`. Redemption normalises case, separators and the
  Crockford confusables (`O`→`0`, `I`/`L`→`1`). No email carries it yet.
- **Redeem:** `POST /billing/gift/redeem` `{ code }` — admin-only, rate-limited
  5/min per IP and 20/hour per user. It places `giftPlanId` / `giftEndsAt` on the
  household METADATA row and consumes the code **in the same transaction**, each
  half conditioned (`giftCodes.redeemGift`): a spent code never grants, a refused
  household never spends one. The gift runs from redemption for whole calendar
  months (day clamped: 31 Jan + 1 month = 28/29 Feb). A code may be redeemed
  within 365 days of purchase.
- **Refusals, none of which consume the code** (`details.code`):
  `GIFT_CODE_INVALID` (unknown or malformed — one answer for both),
  `GIFT_CODE_EXPIRED`, `GIFT_CODE_REDEEMED`, `GIFT_HOUSEHOLD_SUBSCRIBED` (a live
  Stripe subscription — `hasLiveStripeSubscription`, the `ALREADY_SUBSCRIBED`
  rule, fail-closed on an id with no status yet), `GIFT_ALREADY_ACTIVE` (one is
  running; `details.endsAt`), `GIFT_ADDS_NOTHING` (lifetime tier at or above the
  gift), `GIFT_REDEEM_CONFLICT` (a concurrent change; retry).
- **Entitlement:** `giftState` in `models/plans.ts`, derived on every read like
  the trial. A running gift is a **raise-only floor**: it lifts the household to
  the gifted tier, never lowers it, sits on top of the lifetime floor, and is
  **not** switched off by Stripe state (it was paid for — a subscription that
  lapses into dunning mid-gift keeps the gifted months). `getMeteredPlanId`
  meters AI at the gifted tier. The no-card trial defers to a running gift
  (`noCardTrialState` is `none` while one runs), so a gift month is never
  metered at the free tier.
- **The card trial** (`trialConsumedAt`) is neither consumed nor granted by a
  gift. **Cancellation at period end** is a live subscription and is refused
  under `GIFT_HOUSEHOLD_SUBSCRIBED`. **`commercialHoldActive` / `PAYMENTS_ENABLED`**
  gate the purchase (like every payment surface) and not the redemption, which
  originates no payment — the same reasoning as webhook handling.
- **Ending:** on the clock at `giftEndsAt`. The downgrade contract below applies
  unchanged; nothing is deleted. `GET /billing/me` publishes
  `gift: { planId, endsAt, state } | null` and never the raw attributes.
- **Not written by any Stripe path:** `SubscriptionWriteField` excludes
  `giftPlanId` / `giftEndsAt`, exactly like the trial attributes.
- **Known gap, deliberately left:** a gifted household can still subscribe
  during the gift (checkout is unchanged), and is then charged after its card
  trial while the gift still runs. The billing page shows the gift's end date
  beside the plan grid; refusing that checkout, or starting the subscription
  when the gift ends, is a follow-up decision.

## Apple In-App Purchase (ADR 0041)

The iPhone app can sell Garden and Greenhouse through the App Store, beside
Stripe on the website. It is off by default (`APP_STORE_BILLING_ENABLED`,
Terraform `app_store_billing_enabled`, and the app build's
`VITE_APP_STORE_PURCHASES`); the decision record is
`docs/adr/0041-apple-in-app-purchase-in-the-iphone-app.md` and the app side is
in `docs/mobile.md`, "In-App Purchase".

**One source of truth.** The household METADATA row. Apple's state is the
`appStore` map on it (`planId`, `productId`, `expiresAt`, `willRenew`,
`revoked`, `environment`), written only by `services/appStoreBilling.ts` from
Apple-signed data and never by a Stripe path (`SubscriptionWriteField`
excludes it). `getEntitledPlan` raises a household to the App Store tier while
`appStoreState` is `active`, under the lifetime floor and gifts, exactly as a
Stripe plan. GET /billing/me publishes `appStore` with a server-clock `state`
and never the original transaction id. A running App Store subscription also
ends the no-card trial's metering, like Stripe state.

**Products.** One subscription group, "Family Greenhouse plans":
`net.familygreenhouse.app.garden.monthly` ($2.99 a month),
`net.familygreenhouse.app.garden.yearly` ($24.99 a year; ADR 0042) and
`net.familygreenhouse.app.greenhouse.monthly` ($9.99 a month), no
introductory offer. `models/appStore.ts` maps them to tiers and cadences; the
purchase intent takes an optional `interval` (`month` default, `year`) to pick
the Garden product.

**Routes.**

| Route                                     | Auth                | Does                                                                                                                                                                                                 |
| ----------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /billing/app-store/purchase-intent` | admin               | Refuses a second way to pay (409 `STRIPE_SUBSCRIPTION_ACTIVE`, `APP_STORE_SUBSCRIPTION_ACTIVE`, `PLAN_ALREADY_INCLUDED`), else returns the product id and the household's `appAccountToken`.         |
| `POST /billing/app-store/transactions`    | member              | Verifies and applies StoreKit signed transactions (purchase, restore, launch sync, updates). Per-transaction outcome; `APP_STORE_LINKED_ELSEWHERE` when a subscription belongs to another household. |
| `POST /billing/app-store/notifications`   | none (Apple-signed) | App Store Server Notifications v2. 200 when handled or unplaceable, 400 when the JWS does not verify, 500 on a storage failure (Apple retries).                                                      |

All three answer 404 while the switch is off.

**Verification.** `services/appStoreJws.ts` checks the `x5c` chain against the
pinned Apple Root CA - G3, Apple's two marker extensions, validity at
`signedDate`, and the ES256 signature, with `node:crypto` only. Bundle id
`net.familygreenhouse.app`; production notifications must name app 6812185914. Only Production transactions grant a plan unless the
deployment opts in to Sandbox (ADR 0045): `app_store_environments` in the
environment's tfvars sets `APP_STORE_ENVIRONMENTS` on the billing Lambda.
Staging is `"Production,Sandbox"`. Production is `"Production"`, and is set to
`"Production,Sandbox"` only from the owner's TestFlight purchase check until
Apple approves a build, then set back. A refused transaction is logged as
`app_store_environment_refused` and changes nothing.

**Not paying twice.** The purchase intent refuses a household with a live
Stripe subscription, an active App Store subscription, or a lifetime or gift
that covers the tier. `POST /billing/checkout` refuses a web plan checkout
(409 `APP_STORE_SUBSCRIBED`) while an App Store subscription is active,
whatever the switch says, and Settings → Plan on the website says the plan is
billed through the App Store. A second Apple subscription on the same home is
refused while the first is live; both that and a household found paying
Stripe and Apple at once are logged (`app_store_second_subscription_on_household`,
`app_store_and_stripe_both_live`) for a manual refund.

**Rows.** `APPSTORE_TOKEN#<uuid>` (token to household) and
`APPSTORE_TXN#<originalTransactionId>` (subscription to household, written
once). On the household row: `appStore`, `appStoreAccountToken`,
`appStoreOriginalTransactionId`, `appStoreSignedDate`.

**Refunds.** Apple decides them. A `REFUND` or `REVOKE` notification sets the
revocation date and access ends there; `REFUND_REVERSED` restores it. Nothing
here calls the App Store Server API.

## Refer-a-friend

Proposed 2026-09-16 ([ADR 0029](adr/0029-refer-a-friend.md)). An existing user invites someone
NEW to the app — not a household member joining an existing household (that is the household
invite, `POST /households/:id/invites`), but a genuinely new signup starting their OWN new
household. Both sides get **one free month of Garden**, granted through the exact same
`giftPlanId` / `giftEndsAt` mechanism as gift subscriptions above — a referral bonus is not a new
entitlement path, it is a gift whose source happens to be "someone invited me" instead of "someone
paid for me".

- **The code:** `GET /me/referral` — any authenticated member with an active household, not
  admin-only. Get-or-create, one code per account for life
  (`referralCodes.getOrCreateReferralCode`), `RF` + 10 Crockford base32 symbols, shown as
  `RF-XXXXX-XXXXX`. Not hashed at rest, unlike a gift code: a gift code is a bearer credential
  redeemable for money by whoever holds it, and secrecy is the whole guard; a referral code is
  meant to be shared publicly, and the guard against abuse is the self-referral check below, not
  concealment. Same response also lists the account's referral history (`totalReferrals`,
  `grantedReferrals`, and each signup's date + whether the referrer's side was granted) — never a
  referred signup's name or email.
- **The link:** `/register?ref=CODE` — distinct from a household invite's `/join/CODE` by both
  path and purpose. Stashed in `sessionStorage`
  (`frontend/src/features/referrals/pendingReferralCode.ts`, the same fix
  `pendingShareCode.ts` already applies for a shared cutting link) across register →
  confirm-email → household-onboarding, then sent as an optional `referralCode` field on
  `POST /households`.
- **Eligibility:** only a user's FIRST household (`households/handler.ts`'s `isFirstHousehold`)
  can be a referred signup — an existing user opening a second home is not a new person arriving,
  and is never even looked up against a code they might have pasted. A bad, unknown, expired, or
  self-referred code is never a signup error: `services/referrals.ts#resolveReferralGrant`
  resolves it to "no bonus" and the household is created normally either way.
- **Anti-self-referral (`models/referrals.ts#detectSelfReferral`):** refuses a grant when the
  referrer's and the new signup's emails normalize to the same address (`+tag` stripped — the
  common alias trick) OR share a domain that is NOT a common free/shared provider (gmail.com,
  icloud.com, and the like are exempt — two different people routinely share one of those, and
  refusing on domain match alone would refuse most legitimate referrals). Deliberately does not
  attempt device fingerprinting, IP correlation, or payment-method matching: there is no card to
  compare at signup (both the no-card trial and this bonus are card-free), and this product has no
  paying customers as of this decision.
- **Grant, new household's side:** rides the SAME transaction as `POST /households`
  (`householdService.createHousehold`) — the household METADATA Put gains `giftPlanId: 'garden'`,
  `giftEndsAt` (+1 calendar month), `giftSource: 'referral'`, and a `USER#{id} / REFERRAL_REDEEMED`
  claim (conditional, one per account ever) is added as a 4th transact item alongside the no-card
  trial's own claim. Either claim conflicting falls back to the plain 2-item create with **neither**
  the trial nor the referral bonus — the same simplification the trial alone already made for a
  second-time account.
- **Grant, referrer's side:** `services/referrals.ts#creditReferralAfterSignup`, called by the
  handler right after the new household is created, best-effort and never able to fail the
  signup response. Re-reads the NEW household's own row first (authoritative, not assumed — the
  claim-conflict fallback above can mean no bonus actually landed) then applies the referrer's
  grant with the exact same conditional guard `giftCodes.redeemGift`'s household-side update uses
  (no live Stripe subscription, no gift already running, no lifetime floor at or above Garden). A
  refusal (`stripe_subscribed` / `gift_active` / `owns_tier` / `conflict`) is recorded on the
  referrer's own history rather than silently dropped.
- **Entitlement:** unchanged from gift subscriptions — `giftState` / `withGift` in
  `models/plans.ts` do not know or care whether a gift came from a purchase or a referral. `GET
/billing/me` publishes the same `gift: { planId, endsAt, state } | null` shape plus one
  additive field, `source: 'purchase' | 'referral'` (absent reads as `'purchase'`, the only
  source before this existed).
- **Not written by any Stripe path:** `giftSource` joins `giftPlanId` / `giftEndsAt` in
  `SubscriptionWriteField`'s exclusion list, for the same reason.
- **Native (iOS/Android) shell:** the "Refer a friend" settings panel is **not** gated by
  `isNativeApp()`, unlike every purchase surface in this doc. Nothing on it is a payment — no
  checkout, no price shown as payable, no button that starts one — so App Store guideline 3.1.1
  does not apply to it. `ReferralSettings.test.tsx` asserts both halves: the panel still renders
  on native, and its only control is "Copy link".
- **Known gap, deliberately left:** no email carries the referral link (in-app only, same
  posture gift codes shipped with); and a referrer who redeems a purchased gift AND makes a
  successful referral in the same active window has the second one refused as `gift_active` —
  bonuses do not stack, they queue, exactly like two gift codes.

## Plan caps and downgrades

If a household downgrades from Greenhouse → Seedling and they have 200 plants,
the cap is breached. We don't auto-delete; we just stop allowing new
creations. Billing settings shows an explicit over-limit warning explaining
that existing data remains usable while new plants/members are paused. When a
counter cannot be read, it shows a third, distinct notice saying the check
could not be made — never the silent absence of a warning, which reads as
"you're under your limit".

The household can still read/edit/delete what it has; it just can't add more
until it is back under the new cap. Support follows the same
contract rather than asking users to delete data automatically.

## Reading invoices

Invoice access goes through the Stripe Customer Portal. We don't ingest invoice line items into our DDB. If someone needs detailed reporting:

- Stripe CLI for ad-hoc queries: `stripe invoices list --customer cus_...`
- Stripe Sigma if you want SQL over your billing data
- Or build an admin tool against `stripe.invoices.list` and gate it appropriately

## Testing

- `tests/unit/services/billing.test.ts` — pure tests of `deltaForStripeEvent` for every event type, plus `getHouseholdSubscription` defaults
- `tests/unit/services/householdUsage.test.ts` and `tests/unit/handlers/billing.test.ts` — genuine-zero, partial/invalid counter, read-failure, and compatibility response shapes
- `frontend/tests/unit/features/BillingSettings.test.tsx` — nullable meters, legacy fallback, independent per-dimension evaluation, and the invariant that an unknown counter never resolves to `within`
- `tests/integration/local-server.test.ts` — `describe('billing')` and `describe('plan limits')` blocks exercise checkout, local `usage`/`usageDetail` parity, plan-flip, and plant-cap-402 via supertest
- `tests/unit/models/billingNotices.test.ts` — every event → notice mapping, and the honesty rules: unreadable amounts/dates/expiry render as `null`, a zero invoice sends nothing, and the endpoint's documented event list is held to the code
- `tests/unit/services/billingEmailCopy.test.ts` — both languages for every email, `Intl` money (including a zero-decimal currency) and dates in the recipient's timezone, and the rule that an unknown amount prints no number
- `tests/unit/services/billingEmails.test.ts` — admins-only recipients, sends although every preference is off, the redelivered-webhook-sends-no-second-receipt case, marker release on a dry run, and the customer pointer
- `tests/unit/services/billingEmailWebhook.test.ts` — the two dispatch phases in `applyStripeEvent`, and that a delivery the guards decline sends no cancellation confirmation
- `tests/unit/config/refundPosture.test.ts` — the published Refunds section held to the code: no Stripe refund path anywhere in `backend/src`, an unprorated account-deletion cancellation, the section present in both locales, and no refund window in either
- `tests/unit/config/priceChangeNotice.test.ts` — the price promise held to the code: every sellable price literal and live Stripe price id pinned, no path able to re-price a running subscription, both locales holding the published sentences, and the withdrawn in-app notice promise unable to return

The webhook signature verification is _not_ unit-tested here because mocking `stripe.webhooks.constructEvent` would just be testing our mock. We rely on Stripe's official typings + the `deltaForStripeEvent` test coverage.

For end-to-end verification against Stripe directly, use the Stripe CLI to forward events:

```bash
stripe listen --forward-to localhost:4000/billing/webhook
stripe trigger checkout.session.completed
```

## What the Terms of Service say, and where it comes from

The public Terms (`/legal/terms`, sourced from `legal.terms.*` in
`frontend/src/i18n/locales/{en,es}/legal.json` — the deferred catalog fragment
loaded by `frontend/src/i18n/legalCatalog.ts`, not the startup
`translation.json`) state the commercial terms. Every sentence there is a
description of behaviour in this repo, not a policy written ahead of it — so a
change to any row below is a change to the Terms as well, in **both** locales.

| Terms section       | The behaviour it describes                                                                                                                                                                                                                                                                                                                            | Where it lives                                                                                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plan status         | Monthly only for new subscriptions; annual and Garden lifetime withdrawn but still renewing for existing households; admin-only; not sold in the mobile apps                                                                                                                                                                                          | `models/plans.ts` (`withdrawnIntervals`, `isIntervalOffered`), `requireAdmin` on checkout, `BillingSettings.tsx` `native` gate                                          |
| Free trials         | No-card trial households are first charged when the no-card trial ends (never 14 more days), or at checkout inside the last 48 h 30 min or after it; otherwise 14 days on a FIRST paid subscription only; card collected at checkout; trial-end date shown on the billing page; a household that already consumed a card trial is charged at checkout | `models/checkoutTrial.ts` (`checkoutTrialFor`, `TRIAL_PERIOD_DAYS`); `trialAvailable` and `checkoutTrialEndsAt` on `GET /billing/me`; `BillingSettings.tsx` `trialEnds` |
| Automatic renewal   | Renews until cancelled, charged to the card on file, at the price the subscription runs at                                                                                                                                                                                                                                                            | Stripe subscription against the tier's price id; the plan catalog never migrates a live subscription                                                                    |
| Cancelling          | Through the billing portal, admin only; `cancel_at_period_end` keeps the plan to the end of the paid period; `customer.subscription.deleted` then drops the household to seedling; over-cap data stays readable/editable                                                                                                                              | `createPortalSession`, `deltaForStripeEvent`, and the cap checks on create/import/invite only                                                                           |
| Price changes       | A new price applies to new subscriptions only; a live subscription is never moved onto a different price, and a change that would move one is emailed to the household's admins 14 days ahead                                                                                                                                                         | `line_items: [{ price: priceId }]` set once at checkout and never updated; § _Price changes_ below; § _Setup checklist_ above ("do not archive those Stripe prices")    |
| One-time purchases  | Charged once, never renews; identification credits are a household balance drawn on after the plan allowance, expiring 12 months from purchase and surviving a cancellation                                                                                                                                                                           | `models/identifyTopUp.ts`, `services/identifyCredits.ts`, ADR 0019                                                                                                      |
| Gifts               | **Not yet in the Terms.** A gift is a third one-time purchase with rules the `oneTime` sentence does not cover: redeemable within 365 days, runs from redemption, not refundable, cannot be applied to a subscribed household (ADR 0028)                                                                                                              | `models/giftSubscriptions.ts`, `services/giftSubscriptions.ts`; the Terms sentence is the owner's to write, in both locales                                             |
| Refunds             | Cancelling stops the next charge and returns nothing already taken; no code path issues a refund; a wrong charge is investigated by hand; unused pack credits are not returned, and are erased with the household on last-member deletion                                                                                                             | `accountCleanup.cancelAbandonedHouseholdSubscription` (cancel with `{}`), `deleteAbandonedHouseholdData`, and § _Refunds_ below                                         |
| Account termination | Deleting the last member's account cancels that household's subscription immediately, and refuses the deletion if Stripe cannot confirm it                                                                                                                                                                                                            | `handlers/me/handler.ts` (billing pass), `accountCleanup.cancelAbandonedHouseholdSubscription`                                                                          |

### Price changes, and the notice nothing sends

Until #710 the Terms promised that a price change would be **"announced in-app
at least 14 days before it takes effect, in time to cancel"**, and three
neighbouring sentences promised an in-app notice for any material change.
**There is no in-app announcement mechanism** — no policy version, no banner,
no stored acknowledgement, no billing-email kind for a price change. The six
kinds in `services/billingEmailCopy.ts` are all derived from a Stripe webhook
event, and a price change 14 days in the future is not one.

So the sentences were narrowed to what the system does, and the guarantee
underneath them was kept because it is the stronger half and it is already
enforced by the architecture:

- **A subscription is priced once, at checkout.** `createCheckoutSession` sets
  `line_items: [{ price: priceId, quantity: 1 }]`, and nothing calls
  `subscriptions.update` or touches `subscriptionItems` afterwards, so no code
  path can move a running subscription onto a different price. The plan catalog
  never migrates one either — that is why the withdrawn annual and lifetime
  Stripe prices must not be archived.
- **A change to the catalog therefore only reaches new subscriptions.** The
  Terms say exactly that, and say that if an existing subscription ever does
  have to move, the household's admins are emailed at least 14 days first.

**What is gated:** `backend/tests/unit/config/priceChangeNotice.test.ts`, with
the pure evaluator beside it in `priceChangeNoticeGate.ts`:

- **Every sellable price literal and every live Stripe price id is pinned.**
  Moving one re-prices nobody — a running subscription holds its own Stripe
  price, and Stripe does not allow a price's amount to be edited — so the pin
  exists for deliberate change and for entitlement mapping
  (`planIdFromPriceId` resolves renewals through these ids), not for notice.
  The top-up price id is deliberately left unpinned: setting it for the first
  time puts a new product on sale (ADR 0019) and re-prices nobody.
- **Every Stripe call that can change what a running subscription is charged
  is scanned for** across `backend/src`: editing a subscription or its items,
  migrating it, scheduling it onto new phases, adding invoice items, editing
  invoice lines, deleting a discount, adding to a customer balance, or a raw
  request. Each pattern is proven against a sample it must match and a near
  miss it must not, on every run.
- **Each such call must be covered by a dated notice** in
  `docs/price-change-notices.json`: an `emailedOn` that is not in the future,
  an `effectiveOn` at least 14 days after it, and — while the call exists — an
  `effectiveOn` that has already arrived, so the code cannot merge before the
  date the email gave. A second call under a notice written for one, or a
  notice for code that has gone without being marked `retired`, also fails.
  The ledger is empty because no such call exists. The evaluator's own failure
  cases run on every build, so it is shown to fail rather than assumed to.
- **Both locales are held to the published sentences**, and an in-app notice
  promise cannot come back while no mechanism exists.

**Why the notice is tied to those calls and not to the catalog.** The Terms say
a new price applies to new subscriptions, and need no notice for that. A gate
demanding a 14-day notice before any catalog change would block a change the
Terms allow and invite a notice record for an email nobody had to send — a gate
satisfied by ceremony. The calls above are the only way this codebase could move
a running subscription, so that is where the notice is required.

**What it cannot see, and what stays manual.** `emailedOn` is an attestation;
no test can see an inbox. No repository gate can see the Stripe Dashboard,
where a person can migrate subscriptions without a line of code changing.
What the gate guarantees is that the email is sent — by the path below, or by
hand — and recorded before any code that moves a running subscription can
merge.

**The send path now exists.** `services/priceChangeNotices.ts` +
`backend/src/scripts/sendPriceChangeNotice.ts` (`npm run notify:price-change
--workspace backend --`) is the fan-out this section used to say was not built
ahead of need. It is operator-triggered only — nothing calls it from a
webhook, a schedule, or a request handler, because no price change is planned
and none should be announced by a change no person chose:

- **Who it mails:** every household whose stored `planId` matches the
  announced plan and holds a live Stripe subscription (`stripeSubscriptionId`
  set, status `active` or `trialing`) — every admin on each of them, resolved
  from our own roster the same way `billingEmails.ts` resolves recipients for
  every other billing email. The household row carries no per-cadence field,
  so this cannot tell a Garden monthly subscriber from a Garden annual one;
  both are notified of a Garden price move. That is deliberate: an
  unaffected admin told a price "is changing" costs one unnecessary email,
  under-notifying a truly affected one is the defect #710 was filed about.
- **Idempotent, not lease-based.** Unlike the Stripe-webhook emails, there is
  no at-least-once redelivery stream here — one operator runs one script,
  once. Each admin gets a single conditional DynamoDB marker
  (`PRICE_CHANGE_NOTICE#{id}` / `EMAIL#{userId}`); a failed send releases its
  own marker so a re-run of the same `--id` retries exactly the recipients
  that did not get mailed, without re-mailing the ones that did.
  `backend/tests/unit/services/priceChangeNotices.test.ts` proves the failure
  case specifically — a send that fails leaves no marker, so it is not
  silently treated as done.
- **Dry run by default.** The CLI validates the 14-day rule itself
  (`models/priceChangeAnnouncement.ts`) and prints how many households would
  be notified before sending anything; `--confirm` is required to actually
  mail.
- **It writes the ledger entry for you.** A successful `--confirm` run
  appends (or updates, by `--id`) an entry in
  `docs/price-change-notices.json` with `emailedOn` set to the day it actually
  ran and `sites: []` — exactly the shape the gate above already treats as
  passing ("an email that is out while the code is not written yet"). When
  the PR that actually moves a running subscription's price ships, add that
  PR's `sites` entries to the SAME notice (by its `id`) rather than opening a
  new one.
- **Still manual:** deciding to change a price at all, and running the
  command. Nothing here can see the Stripe Dashboard either, so a price moved
  by hand there without this script first is exactly as unseen as before.

**What was already not kept.** The sentence
`legal.terms.fromUs.notice` used to promise that "material features and usage
limits are stable for at least 14 days from announcement". It has been on
`main` since at least 2026-07-05. On 2026-09-02, one day after payments went
live, ADR 0012 cut the free tier's leaf-health cap from 200 to 20, its monthly
identifications from 3 to 1, and its chat budget to a quarter — with no
announcement, because there was nowhere to make one. The paid tiers were
deliberately untouched, which is why the replacement sentence promises exactly
that and nothing wider.

The replacement sentence deliberately does **not** say where a free-tier change
is recorded. `CHANGELOG.md` carries the cap cut in full, and the repository is
public — but the hand-curated public page at `/changelog`
(`frontend/src/features/changelog/ChangelogPage.tsx`) does not, and its
2026-09-02 entry says "The free Seedling plan is unchanged and stays free" on
the day those caps were cut. Pointing the Terms at "our release notes" would
have published a second promise the product does not keep. That page is a
separate defect and is not touched here.

### Refunds

The Terms publish a `Refunds` section (`legal.terms.refunds.*`, both locales).
It states a policy that the system can actually honour, which is a narrower
thing than a policy a reader might hope for:

- **cancelling stops the next charge and returns nothing already taken** — the
  household keeps the plan to the end of the period it paid for, then drops to
  Seedling. That is `cancel_at_period_end` through the Stripe portal;
- **a subscription's free trial is what makes the first charge avoidable**, and the
  Terms say so rather than offering a refund in its place;
- **nothing in the service issues a refund on its own** — no path in
  `backend/src` calls Stripe's refund API, and
  `cancelAbandonedHouseholdSubscription` cancels with no proration and no
  refund requested, matching the lifetime-grant path and Stripe's default;
- **a wrong charge is investigated and put right**; everything else is
  considered case by case, on request, which is what the help centre has said
  all along;
- **one-time purchases are not returned automatically** either. Identification
  credits survive a cancellation, expire 12 months after purchase, and are
  deleted with the rest of the `HOUSEHOLD#{id}` partition when the last member
  deletes their account (`deleteAbandonedHouseholdData`) — with no warning and
  nothing returned. That last behaviour is a live hazard the moment packs go on
  sale; **issue #426 question 4** holds the choice between warning and
  refunding, and it is separable from the refund policy itself;
- **statutory rights are reserved.** The section says local law wins over it.
  Whether that reservation is sufficient in any given jurisdiction — in
  particular the EU/UK distance-selling withdrawal right, which has its own
  disclosure and consent-to-immediate-performance mechanics — is a legal
  question this repository does not answer. `docs/compliance.md` §3 is where
  that would be worked out.

#### What is gated, and what is done by hand

Gated, so it cannot drift silently:

- `backend/tests/unit/config/refundPosture.test.ts` walks `backend/src` and
  fails if any path acquires a Stripe refund call, fails if the
  account-deletion cancellation starts passing `prorate` / `invoice_now` /
  `proration_behavior`, fails if the Refunds section is deleted from either
  locale, and fails if either locale acquires a refund **window** ("within N
  days"). It also asserts the help article still says the same thing, so the
  two surfaces cannot answer a customer differently.
- `frontend/tests/unit/features/TermsCommercialTerms.test.tsx` renders both
  locales and holds the section's sentences to the page.

Done by hand, and deliberately so:

- **Issuing a refund.** Nothing in the deployed SERVICE (`backend/src`) can
  issue one — `refundPosture.test.ts` still fails if any path there acquires
  the Stripe refund API. The operator issues one by hand, either in the
  Stripe dashboard with their own credentials, or with
  `scripts/issue-refund.mjs` — a repo-root, plain-Node CLI, deliberately
  outside `backend/src` and therefore outside that guard's scope, that wraps
  `stripe.refunds.create` for a target the operator has already decided to
  refund. Dry run by default; `--apply` is required to actually call Stripe.
  Every refund it issues is appended to `docs/refund-log.json` (id, target,
  amount, reason, who decided it, when) — a durable record this repository
  keeps that a dashboard click alone would not leave. The deployed Stripe key
  is still not restricted to read-only, so this remains a posture rather than
  an enforced boundary, same as before — worth noting as a difference from the
  sibling `gtfs-scorecard`, where the key in the Lambdas genuinely cannot
  refund. See the doc comment at the top of the script for the full reasoning
  on why this does not contradict `legal.terms.refunds.policy`.
- **Receiving the request.** The intake is the support mailbox. There is no
  ticket, no request record, and no report of requests approaching a deadline.
  `docs/refund-log.json` records a refund once issued; it is not an intake
  queue and states nothing about requests that were declined or never acted
  on.
- **Reconciling.** Nothing links a refund made in Stripe back to the credits a
  pack purchase granted, so a refunded pack leaves its credits spendable.

That last group is why the Terms state no refund **window**. A window
("full refund if you ask within N days") is the one option in issue #426 that
creates an obligation with a clock on it, and nothing here can see the clock
start. If the owner chooses a window, the machinery that has to come with it
is: a record that a request was made and when, a report of requests inside and
outside the window, and a rule for what happens to pack credits when the
purchase that granted them is refunded. Without those, the window would be a
sentence nothing could keep — which is the defect #426 was filed about, moved
one step along.
