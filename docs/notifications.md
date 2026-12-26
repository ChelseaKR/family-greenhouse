# Notifications

Three channels (browser, email, SMS), each individually opt-in per user, all flowing through one entry point so adding a fourth channel later is small.

Two families of message ride those channels:

- **Reminders and summaries** — "your plants need care". Per-member, plant-shaped, described below.
- **[Household emails](#household-emails)** — "the people you share care with did
  something". By email, push or both, whichever the member has on; event-driven,
  and each individually switchable.

A fourth channel belongs to the **household**, not to a person: the
[household chat channel](#household-chat-channel) posts the morning plant-care
list and a weekly up-for-grabs note into the family's Discord, Slack or Matrix.

## How a reminder gets delivered

```
EventBridge cron (hourly)
        │
        ▼
Lambda runReminders
        │
        ▼
For each member of the household:
  1. Read prefs from DDB (USER#{id} / PREFS)
  2. Roll up their assigned + unassigned tasks due today (their zone) or overdue
  3. Compose one payload {title, body, shortBody, url, tag, badge, push}
     via services/reminderEmail.composeReminderEmail (the email and SMS words)
     and services/reminderCopy.composeReminderShortCopy (the push words)
  4. Reserve each eligible channel's daily delivery marker
  5. notifier.sendToUser(recipient, payload, {channels})
        │
        ├─▶ if prefs.browser → web-push to all stored PushSubscriptions
        │                    → FCM to all stored DeviceTokens (unconfigured)
        ├─▶ if prefs.email   → SES SendEmailCommand
        └─▶ if prefs.sms && prefs.phone → SNS Publish
```

## What the reminder actually says

`services/reminderEmail.ts` holds the copy and layout; `services/reminders.ts`
holds delivery. The composer is pure — no DynamoDB, no environment — which is
what makes the rules below testable
(`backend/tests/unit/services/reminderEmail.test.ts`).

The email leg is branded HTML with this text as its `text/plain` twin; see
[The reminder email](#the-reminder-email) below. The text composition is also
what push and SMS are cut from.

A rendered example of the text part, for a member with nine due rows, one of
them unclaimed, who is covering for someone on holiday:

```
Subject: Plant care reminder: 3 overdue, 1 due today and 5 coming up,
         including 1 nobody has claimed

Here is where your household's plant care stands: 3 overdue, 1 due today and
5 coming up, including 1 nobody has claimed.

Yours, most urgent first:

1. Monstera — water, 6 days overdue
   https://familygreenhouse.net/plants/8f3c…
2. Fiddle Leaf Fig — fertilize, 2 days overdue
   https://familygreenhouse.net/plants/1a22…
…

Showing 6 of 8. The full list is linked at the end of this email.

Up for grabs — nobody has claimed these, so anyone can:

- Snake Plant — repot, 3 days overdue
  https://familygreenhouse.net/plants/77bd…

You're covering for Sam, who is away until 9 June 2026.

Rain is forecast for your area — outdoor plants likely don't need watering
today.

Open any plant above to log the care, or see everything here:

https://familygreenhouse.net/tasks?filter=due
```

The rules the composer enforces:

- **Every row is named and deep-linked** to its own plant (`/plants/{id}`), not
  to the filtered list. The list link is the footer only.
- **A capped list always states the true total.** `rows` is the member's
  complete set; `MAX_LISTED_ASSIGNED` / `MAX_LISTED_UNCLAIMED` cap the display
  and the counts stay real. Same rule, and the same reason, as
  `digest.composeDigestEmail`: under-reporting reassures precisely the
  households that most need the nudge.
- **Zero is never printed as information.** The old body read `5 ready for some
catch-up care, 0 coming up soon`; empty buckets are simply omitted.
- **Unassigned tasks are shown as claimable**, in their own section, instead of
  being folded into an anonymous integer mailed to every member.
- **A failed read is never rendered as a value.** A member row that will not
  load yields "a household member whose name we couldn't load", never a person
  called "a housemate"; an unparseable `nextDue` yields "due date could not be
  read", never `NaN days`; a custom task with no `customType` yields "unnamed
  care task", never the literal `custom`.
- **Both locales.** `reminderEmail` carries complete `en` and `es` catalogs.
  Nothing in the backend stores a user language yet, so `reminders.ts` passes
  `'en'` from a single constant (`REMINDER_LOCALE_ADOPTION`) that becomes a
  read of that field when it lands.

### The reminder email

`reminderEmail.composeReminderMessage` wraps the composition above and adds
the email: its own subject, an HTML part from the shared kit
(`services/email/template.ts`) and a text part. `reminders.ts` hands all three
to `notifier.sendToUser` as `payload.email`, which only the email leg reads;
push and SMS keep the counts title and bodies.

What a person sees, in English and Spanish:

- **Subject and title say what to do**, named after the most urgent row with
  the true count of the rest: _Water Monstera and 2 more today_ / _Regar
  Monstera y 2 más hoy_. "today" is appended only when nothing listed is
  overdue. A custom task keeps the household's own word (_Mist Monstera_); a
  task with no readable label gets _Care for Monstera_ / _Cuidar Monstera_; a
  most-urgent plant whose name could not be read gives a count instead
  (_3 plants need care today_), never a placeholder name. The counts sentence
  that used to be the subject is the inbox preview line.
- **Rows are grouped by state** under headings that ask rather than scold:
  _Ready for some catch-up care_ (overdue), _Due today_, _Coming up_, _Check
  the due date_ (a date that could not be read), then _Up for grabs_ with the
  note that anyone in the household can take those. Each row is the plant name linked to
  its page, the task and the shared due phrase from `describeRow`
  (_Water · 6 days overdue_), and a button, _Mark done in the app_ / _Marcar
  como hecha en la app_, to the plant page where the task is marked done. The
  label says "in the app" because there is no one-tap complete from email
  (ADR 0021 defers it to the plant-tag capability); a button must not promise
  one.
- **A capped section states the true remainder** as a link, _and 2 more_ /
  _y 2 más_, to the due-filtered task list. The aged-out note, the cover note,
  the weather lines (under _Outside today_) and the reply hint follow, then a
  _See all tasks_ button.
- **The footer names the household**: _You are getting this because daily
  plant-care reminders are on for you in The Kim House on Family Greenhouse_,
  the standing no-password line, and a _Reminder settings_ link to
  `/settings?section=notifications`. When the household row cannot be read
  the line says "on Family Greenhouse" and nothing is invented.
- **The text part is the composition's own body** (the numbered list the
  reply-to-act path is bound to), the list link, and the same footer. When a
  reply address is bound, the HTML rows carry the same numbers as the text
  rows, so a reply can name a row from either part.

The household row is read once per household per run, for the footer's name
and the forecast's location together; a failed read is logged and the email
still goes out with the generic footer and no weather line.

Rendered output lives in `backend/test-output/email/` (git-ignored) after
`backend/tests/unit/services/email/renderedEmails.test.ts` runs; the daily
reminder is also committed as a golden under
`backend/tests/unit/services/email/__goldens__/`. `npm run email:preview -w
backend` renders and then screenshots every email in light mode, dark mode and
at phone width with headless Chromium.

### Which day a reminder goes out on (#343)

A task is named on the **calendar day it falls due, in the recipient's zone**,
and on each day after that while it stays overdue — never on the day before.
`reminders.isDueByEndOfLocalDay` is the rule.

It replaced a rolling window, `nextDue <= now + 24h`, which disagreed with the
daily dedupe slot about what "today" is: the slot is keyed on the recipient's
local date. Together they announced a Tuesday task on Monday as soon as it came
within 24 hours (spending Monday's slot), again at the first run of Tuesday
(spending Tuesday's), and then said nothing for the rest of the day it was due.
The rule now uses the same zone as the slot, so the one reminder a person gets
on a day is about that day.

- **The zone is `prefs.timezone`**, the one quiet hours and the slot already
  use, not the household zone of ADR 0025. No task is classified differently;
  every row still reads exactly as before. A recipient still on the default
  `'UTC'` (#342) gets UTC days and a UTC 08:00 — 04:00 in New York — so a
  task due late in their evening falls on the next UTC day and is reminded
  after it was due. Knowing their zone is what fixes that.
- **The hour** (owner decision, 2026-09-17): the day's reminder goes out when
  the recipient's quiet hours end, or at 08:00 local with none set
  (`reminderDeliveryTime`). Never before local midnight of the due day. The
  rule is literal: a daytime window such as 13:00→15:00 makes 15:00 the
  delivery time. It is a floor on the hourly scan, so the send is the first
  run at or after it, and the clocks decide it on a DST day.
- **Quiet hours hold every channel.** Browser and device push used to be
  exempt ("the OS manages quiet hours") and reached browser-only recipients at
  about 00:05; they are now deferred exactly like email and SMS, in the
  reminder scan and in `notifier.sendToUser` for every other sender.
- **The query reads 26 hours ahead**, not 24 (`DUE_QUERY_HORIZON_MS`). It has to
  return everything due by the end of any recipient's today before anyone's
  zone is known, and the longest local day in the tz database is 26 hours
  (`Antarctica/Troll`; an ordinary fall-back day is 25).

### The far edge of the due window

The due query gives the reminder a near edge — ask before it's late, nag
after. It had no far edge: `taskService.getTasksDueBy` queries `GSI1SK <=
cutoff` with no lower bound, so every overdue task stayed in the window at any
age. The result inverted the product's own anti-nag reasoning. A household
keeping up hears from us only when something is genuinely due; a household that
has fallen behind was reminded **every morning, indefinitely**, about a list
that only grew, each row carrying a `daysOverdue` with no ceiling.

`REMINDER_OVERDUE_DECAY_DAYS` (14) is the far edge. A task that many whole days
overdue drops out of the daily reminder and is carried by the weekly digest
instead — `digestReport.gatherAtRisk` has no age ceiling and is deliberately not
given one. Three consequences:

- Nothing is hidden. The reminder states the count it is not listing
  (`restingCount` on `ReminderEmailInput`), the digest still ranks every one of
  them, and the app shows them all. What ends is the daily re-reading.
- A household whose entire backlog has aged past the edge gets **no reminder at
  all**, and the member/vacation reads are not paid for either. That silence is
  the fix, not a regression.
- The count stays out of the subject and out of `shortBody`. A subject line
  that grows without bound as a household falls behind is the loop the constant
  exists to cut, and a 140-byte SMS has no room to caveat a number.

Two things it deliberately does not touch: a task whose `nextDue` did not parse
(we don't know how overdue it is, so we can't decide it is old — and that row
is the one most in need of a human), and the auto-handoff pass, which is still
handed the unfiltered due list so a display rule cannot change who a task hands
off to.

### Weather

The reminder reads the household's cached forecast and adds a rain or frost
line when one applies — a watering reminder on a rain day is exactly the case
`climate.deriveClimateTips` exists for. The read happens at most once per
household per run, and only when a member is actually being composed a
reminder, so the daily dedupe marker keeps it to roughly one forecast read per
household per day.

If the forecast cannot be read — the Lambda has no `OPENWEATHER_API_KEY`, the
household has no saved location, the provider is down — the email says nothing
about the weather. It never says "no rain expected", which would be a claim
derived from a failed read.

`OPENWEATHER_API_KEY` reaches the `reminders` Lambda through
`local.weather_environment` in `infrastructure/modules/api/main.tf`. Until that
is applied the reminder simply omits the line.

### `shortBody`

SMS is capped at one 140-byte segment and a push body shows two or three lines,
so the payload carries a `shortBody` — the counts sentence on its own. Email
gets the full list and SMS gets `shortBody`. Push gets neither: it has its own
words, below. Callers that omit both are unchanged: `body` is used everywhere.

### What a push notification says

`services/reminderCopy.ts` composes the short form of a reminder: the title
and body a notification shows, which web push and the native shells share and
which an email heading can reuse. It is pure like the email composer, with no
transport in it: it does not know what a URL, an APNs category or a service
worker is. `reminders.ts` attaches the destination and the task, as the
`push` presentation on the payload (`notifier.PushPresentation`), and the
push legs show it instead of the email's subject and list.

The rules, held by `backend/tests/unit/services/reminderCopy.test.ts` in both
languages:

- **The title names the action and the plant.** "Water the Monstera"; in
  Spanish "Monstera necesita riego", because "Riega la Monstera" would need
  the gender of a name the household chose. A custom task keeps the household
  wording, plant first: "Monstera: Mist the leaves". Several tasks name what
  they have in common ("2 plants need water", "2 plantas necesitan riego") or
  the count ("3 care tasks").
- **The body says when, and what happens next.** "Due today. Mark it done
  once you have, or snooze it until tomorrow." / "Toca hoy. Márcala como hecha
  cuando la hagas, o pospónla hasta mañana."
- **Overdue is a date, not a verdict.** "Due yesterday", "Due 3 days ago"
  ("Tocaba hace 3 días"). The household that is behind is the one the product
  must not nag.
- **Many tasks get a count and the first two names, not a wall.** "Monstera
  and Fern and 3 more. 2 overdue, 2 due today and 1 with no readable due date.
  Tap to see the list."
- **Nothing private.** The row type has no field for a plant's `notes`, its
  care rule, a person or an address, so the words cannot carry them; the test
  renders a fixture that has every one of those fields and asserts none
  appears. A push payload crosses Apple's, Google's or a browser vendor's
  servers and sits on the lock screen of whoever holds the phone.
- **A failed read is never a value.** A plant whose name did not load, a
  custom task with no name and an unreadable due date get the same wording the
  email uses ("We could not read its due date; please check it in the app").

**Where a tap goes.** One task: that plant's care section,
`/plants/{plantId}?task={taskId}#care` (the plant page scrolls to it).
Several: `/tasks?filter=due`. Both are routes the iOS and Android apps claim
(`docs/mobile.md`, "Deep links"), so a tap opens the app where it is
installed. The email keeps its own footer link.

**Acting from the notification.** A reminder about exactly one task carries
the task it names (`task` on the push payload: `taskId`, `plantId` and the
occurrence's `expectedNextDue`; ids only) and the labels of two actions,
**Done** and **Snooze until tomorrow** ("Hecho", "Posponer hasta mañana").
Where the platform shows them:

| Platform | Buttons                                                                                                                                    | What a chosen button does                                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iOS      | The registered category `FG_TASK_REMINDER` (`AppDelegate.swift`; `aps.category` is set by `apnsNotifier.ts`). Long-press or pull down.     | `nativePush.ts` receives `actionId` "done" / "snooze" and posts to `POST /tasks/{id}/complete` or `/snooze` with the stored session.                                         |
| Web push | `actions` on the notification (Chrome, Edge; Firefox and Safari show none).                                                                | `push-handler.js` has no session, so it posts the choice to an open page, or to the page it opens at the plant, as a `fg:push-action` message; `pushActions.ts` performs it. |
| Android  | Drawn by the app from an FCM data message (`push/ReminderNotifications.kt`), with the labels the backend sent in the recipient's language. | The app opens; `NativePushActionsPlugin.kt` reports `pushAction` with "done" / "snooze" and `nativePush.ts` posts it exactly as for iOS. A tap opens the plant.              |

Every action echoes `expectedNextDue`, so a second tap, a tap from two
devices, or a tap after someone else did it is a no-op on the server
(`taskService.completeTaskWithOutcome`), and the app says "already handled"
rather than "done" when the task it got back was not completed just now. A
request that cannot be made (no session, offline, the app suspended before it
ran) changes nothing; on iOS the plugin retains the event until the web layer
is listening, so an app that was not running acts at its next launch. Nothing
in a notification is a credential, and nothing in it is trusted for
authorization.

**The badge.** `badge` is the number of tasks the reminder names: this
member's open tasks due today or overdue (not the resting ones). The app
clears it when opened, and after a Done or Snooze from a single-task
notification, since the one task it counted is no longer open today.

### Accepted is not delivered

A finalized reminder marker records that **a provider accepted** the
notification. `emailNotifier.sendEmail` returns `true` the moment SES resolves
`SendEmailCommand`; there is no SES configuration set, bounce destination or
suppression list, so a hard bounce still finalizes the day's marker as `sent`.
Nothing in the reminder path may treat `status: 'sent'` as evidence of receipt.
Closing that gap (bounce/complaint handling and suppression) is deliberately
outside this path.

Failures in one channel never block the others — each call is wrapped in a
per-channel try/catch that logs the failure and lets the other dispatches
continue. A provider-accepted channel finalizes only its own daily marker; a
failed channel releases its lease for the next hourly retry. During DND every
channel, browser push included, remains unmarked and is retried after the
window ends.

## User-facing surface

`Settings → Notifications` lets each user choose:

- **Browser**: a single button that requests `Notification.permission` and registers a service-worker push subscription if VAPID is configured. The user's browser-permission state is captured + reflected (granted / denied / default).
- **Email**: a checkbox. Defaults to **on** because we already have the user's email from Cognito; nothing extra needed.
- **SMS**: a checkbox + phone-number input. The number must be E.164 (`+15551234567`); the form validates client-side and the backend re-validates. Disabling SMS keeps the verified number so re-enabling it does not force another verification; changing or clearing the number clears verification.

The dashboard also fires lightweight in-tab `Notification` pop-ups when a previously-fresh task slips into overdue while the user is on the page — see `frontend/src/hooks/useOverdueAlerts.ts`. These don't require web-push and work even without VAPID.

## Storage

### Notification preferences

Stored under the user partition with `SK = "PREFS"`:

```
PK: USER#{userId}
SK: PREFS
entityType: NotificationPreferences
userId, browser, email, sms, phone, phoneVerified,
dndStart, dndEnd, timezone, timezoneChosen, pestAlerts, weeklyDigest,
yearRecap, trialNotices, emailLocale, memberJoined, taskUpForGrabs,
coverageUpdates, careCredit, updatedAt
```

#### Time zone

`timezone` is the member's IANA zone. Quiet hours, the daily reminder's slot
and send time, and the calendar feed's all-day dates are all read in it.

It defaults to `'UTC'`, and for a long time it was only set when someone
opened Notification settings, so most members got reminders around 3-4 a.m.
Eastern and saw feed dates a day late. Two fields now fix that:

- **`timezoneChosen`** is true once a PUT changes the zone. Re-sending the
  stored value, as every toggle does, does not count as choosing it.
- **The app fills in the browser's zone on load** (`useDetectedTimeZone`,
  mounted in `Layout`). It sends `PUT /notifications/prefs` with
  `timezoneSource: 'detected'`, and the server
  (`notificationPrefs.applyDetectedTimeZone`) applies it only while the zone is
  unset: not chosen, and still `'UTC'` or empty. It validates the zone, writes
  nothing else, ignores UTC aliases, and is conditional on the row being
  unchanged since its read. It leaves `timezoneChosen` false.

**Existing rows.** Rows written before `timezoneChosen` existed read it as
false, so a stored `'UTC'` is treated as unset and gets filled on the member's
next visit. The data cannot tell those defaults apart from someone who
deliberately chose UTC before this change. Such a person, if their browser
reports a different zone, gets switched once. Choosing UTC again then sticks,
because changing the zone sets `timezoneChosen`. Members who never open the app
again stay on UTC.

`memberJoined`, `taskUpForGrabs`, `coverageUpdates` and `careCredit` are the
household-email switches; `yearRecap` gates the annual recap, which used to
have no control at all — it was gated on `email` alone, so a user who unticked
the weekly digest, the only summary opt-out the UI offered, still received the
January summary. Like `weeklyDigest`, all of them are optional in the PUT body
and default-on at read time _only when `email` is on_, so a row written before
they existed is not silently opted into new mail it never accepted, and an
older client that omits them keeps the stored value instead of resetting it.

`trialNotices` gates the two no-card-trial emails (ADR 0039, off unless the
`TRIAL_LIFECYCLE_EMAILS_ENABLED` flag is on). It follows the same default as
`yearRecap` and is switched off by the one-click unsubscribe link in those emails;
it is not in the PUT body yet.

`emailLocale` is the exception to that pattern: it defaults to `''`, not to a
language, because "never chosen" has to stay distinguishable from a choice.

One row per user. Read on every reminder fan-out; written when the user saves the settings page.

### Email capability secret

```
PK: USER#{userId}
SK: EMAILCAP
entityType: EmailCapabilitySecret
secret
```

A random 256-bit value used to sign unsubscribe capability URLs. On its own row
so a capability write can never touch delivery preferences. Rotating it revokes
every outstanding link for that user.

### Push subscriptions

Stored under the user partition with one row per device:

```
PK: USER#{userId}
SK: PUSH#{endpointHash}
entityType: PushSubscription
userId, householdId, endpoint, keys: { p256dh, auth }, createdAt
```

Endpoint hash is the first 64 bits of SHA-256. The point is to dedupe per
device without putting a long provider URL in the sort key. When the browser
drops a subscription (404/410 from web-push), the notifier deletes the row.

### Device tokens (native shells)

The same shape for APNs/FCM registration tokens, written by the iOS/Android
shells through `POST /notifications/devices`:

```
PK: USER#{userId}
SK: DEVICE#{sha256(token)[:16]}
GSI1PK: DEVICE_TOKEN#{sha256(token)}     GSI1SK: USER#{userId}
entityType: DeviceToken
userId, householdId, platform: ios|android, token, createdAt
```

A row's lifecycle, and what removes it:

| Event                                               | What happens                                                                                                                                                                                              |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The person turns notifications on in the app        | `POST /notifications/devices` writes the row, and first deletes every OTHER account's row for the same token (found through GSI1), so a phone that changes hands never shows the last account's reminders |
| They turn it off on that phone                      | `POST /notifications/devices/remove` deletes it, and answers how many push endpoints (browsers + devices) remain                                                                                          |
| They sign out on that phone                         | `POST /notifications/devices/release` (public; the device token is the credential) deletes every row for that token, so it works after a refused refresh too                                              |
| They leave, or are removed from, the household      | `householdDeparture` deletes the rows registered under that household; if they still have one, the app registers again under it when it next opens (at most six hours later)                              |
| They delete their account                           | `deleteUserScopedData` sweeps the whole `USER#` partition                                                                                                                                                 |
| APNs answers 410 `Unregistered`, FCM `UNREGISTERED` | The send deletes the row (token rotation, app removed)                                                                                                                                                    |
| The OS permission was revoked in Settings           | The app notices on its next launch or resume and removes the row                                                                                                                                          |

`notifier.sendDevicePush` reads these, sends iOS rows to APNs directly
(`services/apnsNotifier.ts`) and Android rows through FCM
(`services/fcmNotifier.ts`), and deletes any row either reports dead. It is
capped at the 20 newest devices per user for the fan-out, after following
every DynamoDB page; a user over that cap logs `device_tokens_capped`.

**The channel is off.** `native_push_enabled` (Terraform, default `false`)
becomes `NATIVE_PUSH_ENABLED`; while it is not `"true"` no device push is
sent, and the preferences payload tells the apps `devicePush: {ios: false,
android: false}`, so they offer nothing. The two credentials are blank in
every environment as well. The owner setup is docs/native-push-setup.md.

### Reminder channel markers

Each accepted reminder channel is stored independently:

```
PK: USER#{userId}
SK: REMINDED#{localDate}#HOUSEHOLD#{householdId}#CHANNEL#{browser|email|sms}
entityType: ReminderMarker
channel, status, sentAt, ttl
```

Before a provider call, the row is conditionally written with
`status = "sending"`, a five-minute lease, and a reservation ID. Success
finalizes that channel; failure deletes only that reservation. This prevents
overlapping manual/scheduled runs from duplicating a channel while allowing
failed or DND-deferred siblings to retry. Older aggregate marker shapes remain
authoritative until their TTL expires, so rolling deployment does not resend a
reminder on deploy day.

The same hourly Lambda then runs `runHouseholdEmails`, which offers up any
long-overdue unassigned tasks and delivers each member's queued household
emails. It is wrapped so a failure there cannot take down the reminder pass, and
vice versa.

## Channel-by-channel details

### Browser pop-ups (no infra)

Pure client-side. `frontend/src/utils/notifications.ts` is a thin wrapper around the `Notification` API plus a localStorage flag remembering the user's "I want this" choice. `useOverdueAlerts` watches the upcoming-tasks query and fires once per task as it crosses the overdue line.

No env vars. Works offline.

### Web push (VAPID)

Generate a VAPID keypair once per environment:

```bash
npx web-push generate-vapid-keys
# Public Key:  BPp7...
# Private Key: KS9q...
```

Set:

- Backend: `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_VAPID_SUBJECT` (mailto: address that vendors can contact)
- Frontend: `VITE_VAPID_PUBLIC_KEY` (same value as backend public key)

The generated Workbox service worker imports the checked-in
`frontend/public/push-handler.js`. It displays the server payload in the
background, opens same-origin deep links on click, and rejects cross-origin
notification URLs. The worker and push handler are deployed with `no-cache`
headers so browsers see handler fixes promptly.

Without these env vars, `notifier.sendBrowserPush` logs a `push_dry_run` line and returns — the rest of the fan-out is unaffected.

### Native push (APNs for iOS, FCM for Android)

The `browser` preference covers both push transports. Web push reaches
browsers; the native shells have no Push API, so they register a device token
instead and `notifier.sendDevicePush` delivers to it. Both legs run
concurrently under the one `browser` channel and one reminder marker, and
either arriving counts as the delivery. Quiet hours suppress it exactly like
every other channel (`sendToUser`), and the reminder rules — the daily slot,
the per-channel lease, the overdue decay — are the reminder path's own, so
native push adds none of its own. A reminder carries the number of tasks it
names as the app-icon badge (`aps.badge` on iOS, the notification's number
on Android); the app clears it when opened. The words, the deep link and the
Done / Snooze actions are described under "What a push notification says"
above; on iOS a single-task reminder sets `aps.category` to
`FG_TASK_REMINDER` and carries the task ids as custom keys. On Android every
reminder is an FCM **data** message (`kind: fg.reminder.v1`, with the title,
body, link, badge, task ids and button labels as strings), which FCM never
draws: the app's `FgMessagingService.kt` draws it, so a single-task reminder
gets Done and Snooze there too. An Android build without that service would
show nothing, and none has shipped.

**Why iOS goes to APNs directly.** `@capacitor/push-notifications` gives the
iOS shell a raw APNs token. FCM cannot send to that without the Firebase iOS
SDK compiled into the app (and a GoogleService-Info.plist, AppDelegate
swizzling and more for the privacy manifest to declare). Sending to APNs
directly needs one Apple-issued key and no app change, and fits the backend
the same way the FCM sender does: `node:http2` and one ES256 signature from
`node:crypto`, no provider SDK in the Lambda bundle.

- iOS: `APNS_AUTH_KEY_SECRET_ID` (Terraform `apns_auth_key_secret_id`) names a
  Secrets Manager secret holding `{"keyId", "teamId", "privateKey"}`;
  `APNS_ENVIRONMENT` (`apns_environment`) is `production` or `sandbox`.
- Android: `FCM_SERVICE_ACCOUNT_SECRET_ID` (`fcm_service_account_secret_id`)
  names a Firebase service-account JSON. `services/fcmNotifier.ts` reads it
  once per Lambda container, signs an RS256 JWT, exchanges it for a
  `firebase.messaging` access token, and reuses that token for the whole
  fan-out.

Failure states are deliberately distinct:

| State                                       | Log                                        | Effect                                      |
| ------------------------------------------- | ------------------------------------------ | ------------------------------------------- |
| Secret id blank (every environment today)   | `device_push_unconfigured`, once/container | No network call. Channel behaves as before. |
| Secret set but unreadable or not valid JSON | `device_push_credentials_unavailable`      | Warn, back off 15 min, prune nothing.       |
| FCM answers 404 / `UNREGISTERED`            | —                                          | The token row is deleted.                   |
| Anything else (5xx, 429, timeout, 400)      | `device_push_failed`                       | Token kept, retried next run.               |

The last two rows are the important pair. `INVALID_ARGUMENT` is a 400 and is
NOT treated as a dead token: FCM returns it for a message body it cannot parse
as well as for a token it cannot parse, so pruning on it would delete every
registration in the installed base the first time a payload bug shipped. APNs
has the same trap: `BadDeviceToken` is also what a token from the other APNs
environment gets, so only 410 `Unregistered` prunes an iOS row
(`apns_unconfigured`, `apns_credentials_unavailable` and `apns_send_failed`
are the APNs log lines).

### Email (SES)

Set `SES_FROM_EMAIL` to a verified SES identity. The Lambda role needs `ses:SendEmail` on that identity (or the wildcard for all).

Out of the SES sandbox, you can send to anyone. In sandbox mode, the recipient address must also be verified — fine for staging, fatal for production. File a support case to get out of sandbox before launch.

The reminder is branded HTML with a multi-line text twin; see "What the
reminder actually says" above for the text layout and the rules it holds, and
"The reminder email" for the HTML. The digest, recap and welcome emails compose
their own bodies through the same kit.

Replies to an app email reach `support@` via `SES_REPLY_TO` (Terraform:
`ses_reply_to_email`), which the inbound SES rule set forwards to a human —
see [ADR 0022](adr/0022-email-deliverability-and-bounce-handling.md). Under
`SendRawEmailCommand` that value becomes a `Reply-To:` MIME header rather than
a command parameter, because raw sends have no `ReplyToAddresses`.

When reply-to-act is switched on (`email_reply_actions_enabled`, off by
default — [ADR 0031](adr/0031-reply-to-act-on-reminder-emails.md)), the daily
reminder's email leg instead carries a per-message `Reply-To:
care+<token>@<domain>`, numbers every row it lists (up-for-grabs rows continue
after the member's own), and ends with a line on how to reply (`done 1`,
`snooze 2 for 3 days`). A reply is handled by the `emailReplies` Lambda, which
can complete or snooze only those rows. Push and SMS never see the address.
Every other email keeps `Reply-To: support@`.

Without `SES_FROM_EMAIL`, the notifier logs an `email_dry_run` line and returns.

`SES_FROM_EMAIL` reaches the `households`, `notifications`, `reminders`,
`digests`, `billing` and `me` Lambdas (`infrastructure/modules/api/main.tf`).
The last two were added for the billing-lifecycle emails
([ADR 0023](adr/0023-billing-lifecycle-emails.md)); without it every receipt,
renewal notice and account-deletion confirmation is a dry-run log line.

#### Deliverability and the suppression list

Two more env vars, both set by Terraform when the email module is provisioned
(see [ADR 0022](adr/0022-email-deliverability-and-bounce-handling.md)):

- `SES_CONFIGURATION_SET` — attached to every send. **This is what makes SES
  publish bounce and complaint events at all.** Unset, mail still goes out and
  nothing ever learns that it bounced.
- `SES_REPLY_TO` — `Reply-To` header, pointing at the `support@` mailbox
  `infrastructure/modules/email/inbound.tf` forwards to a human.

The configuration set publishes to SNS, which invokes
`backend/src/handlers/emailEvents/handler.ts`. That handler maintains one row
per address:

```
PK: EMAIL#{lowercased address}
SK: DELIVERY_STATE
entityType: EmailDeliveryState
state ('transient' | 'suppressed'), reason, detail,
softBounceCount, firstEventAt, lastEventAt, suppressedAt, ttl
```

- A **hard bounce** or a **complaint** suppresses the address permanently
  (no TTL). Every product email to it stops.
- A **soft bounce** increments a counter under a 30-day TTL and keeps sending;
  the fifth inside that window suppresses.
- A **delivery** clears a transient counter. It never clears a suppression.

`emailNotifier.sendEmail` checks the list before every send. A failed lookup
returns `unknown` and the send is DECLINED rather than guessed either way —
scheduled jobs release their marker and retry (ADR 0010).

A suppressed address is visible in two places: the household roster carries
`emailStatus` per member (deliverability without the address), and the owner's
notification settings show the reason plus a **resume** button
(`DELETE /notifications/email-suppression`, 5/hour, caller's own address only).
There is no admin override and no automatic expiry.

**`sendEmail` returning `true` means SES accepted the message, not that anyone
received it.** Use `sendEmailAccepted` for the typed result. Delivery is
reported asynchronously, by the events above.

#### Transactional email is not governed by these preferences

Everything on this page — reminders, digest, recap, pest alerts — is gated on
`notificationPrefs` and the do-not-disturb window. The billing emails
([`docs/billing.md`](billing.md#billing-emails)) deliberately are **not**: a
person who turned off plant reminders has not agreed to be charged silently,
and a quiet hour is not a reason to delay telling someone their card failed.
They read `notificationPrefs` for the `timezone` field only, and they carry no
unsubscribe link — instead a footer states that they are billing messages and
why there is no unsubscribe. The welcome email is the third member of this
group: it also ignores preferences, by design.

#### Multipart HTML + text (ADR 0021)

Every email may carry both an HTML and a plain-text part. The send path is
`SendRawEmailCommand`, not `SendEmailCommand`: the simple API has no header
surface at all, so `List-Unsubscribe` was unreachable and every body was
text-only. ADR 0021 records why raw MIME over SESv2, and answers the
phishing rationale the old text-only policy rested on point by point.

The rendering kit lives in `backend/src/services/email/`:

| File                 | What it owns                                                                                                                                                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `template.ts`        | `renderEmail(doc, { textBody? })` → `{ html, text }`. Blocks: heading, text, notice, row (with an optional action button), button, link, divider. Tables + inline styles, the brand header band with the logo, the design-token palette on both the light and the dark path, 600px cap, preheader. Escapes every interpolated value. |
| `links.ts`           | The only place an email builds a URL. `plantUrl`, `taskUrl`, `tasksUrl`, `settingsUrl`, `notificationSettingsUrl`, `unsubscribeUrl`, `brandLogoUrl`, plus `safeLinkUrl`. The logo is the one image: a fixed file on our origin, no query string. An email carries no photos (ADR 0033).                                              |
| `catalog.ts`         | English + Spanish strings, `t()` / `tn()`, `formatCount`, `formatDaysAgo`.                                                                                                                                                                                                                                                           |
| `locale.ts`          | `resolveEmailLocaleForUser(userId, householdId?)` — **the accessor every composer should call.**                                                                                                                                                                                                                                     |
| `capability.ts`      | Revocable per-user tokens for one-click unsubscribe.                                                                                                                                                                                                                                                                                 |
| `mime.ts`            | `multipart/alternative` assembly and RFC 2047 subject encoding.                                                                                                                                                                                                                                                                      |
| `unsubscribePage.ts` | The (deliberately unstyled) landing page.                                                                                                                                                                                                                                                                                            |

The plain-text part is generated from the same block list by its own layout
rules, so it reads as a real document rather than stripped HTML.

Adopted so far: the welcome email, the weekly digest, the annual recap, and the
daily reminder (through `payload.email` on `notifier.sendToUser`, the
structured part only the email leg reads). The pest-alert payload still goes
out text-only through the generic `{title, body, url}` shape; the invite,
household and billing emails compose their own text and have no HTML part yet.

#### What every email promises

The rendering kit's header comment is the contract, and
`backend/tests/unit/services/email/renderedEmails.test.ts` checks every email
the kit renders against it, in both languages: table layout, inline styles, no
script, no remote stylesheet, no web font, no `url()`, no form; the one image
(the brand logo, with alt text, width and height, on our own origin, no query
string); `color-scheme` meta and dark-mode rules; absolute http(s) links on our
origins only, every one present in BOTH parts; and under 100 kB.
`emailHtmlChecks.test.ts` is that checker's negative control: each rule is fed
a document that breaks it and must name the problem.

**Private plant notes never reach an email.** A plant's `notes`, `careRule`
and `placementNote` and a task's `notes` are asserted absent from every part
of the reminder (end to end through `remindHousehold`), the weekly digest
(through `gatherAtRisk`) and the up-for-grabs household email (through the
queue row and `renderQueued`), with a control that the plant itself did reach
the message. The welcome, invite, billing and recap builders take no plant
row, so there is nothing of the kind for them to leak.

#### Email language

`emailLocale` on the preferences row: `'en'`, `'es'`, or `''` for **never
chosen**. The empty sentinel is the fix for the timezone trap documented below
— `timezone` cannot distinguish "never set" from "chose UTC", so quiet hours
can silently apply in the wrong zone. `emailLocale` can, and the settings page
back-fills the detected language on load rather than waiting for a Save.

Resolution order, via `resolveEmailLocaleForUser`:

1. the recipient's own `emailLocale`
2. the household's — the most common language its members chose, ties broken by
   earliest joiner
3. `en`

Every resolution returns a `source` (`user` / `household` / `default` /
`unavailable`) and callers log it, so a fallback to English is countable rather
than silent.

The catalog is backend-local because a Lambda cannot reach the frontend
workspace. **Every i18n CI gate scans `frontend/` only, so none of them sees
it.** Its guard is `backend/tests/unit/services/email/catalog.test.ts`, which
enforces key parity, placeholder parity and the CLDR plural categories each
locale requires, and runs inside `npm run verify`.

#### What the weekly digest says

`services/digestReport.ts` gathers it; `services/digest.ts` delivers it. Every
data source returns a discriminated result, so a failed read renders as a
sentence saying we could not look — never as an empty list or a zero.

| Section                                             | Source                                                            | Failure renders as                                     |
| --------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------ |
| At-risk plants (unclaimed first, then most overdue) | `getTasksDueBy` + `getPlants('all')`                              | "We could not check which plants need care this week…" |
| Who last did it, and when                           | `getTaskCompletions(plantId, 1)` per listed row                   | "Care history could not be loaded for this plant."     |
| Weather tip                                         | `climate.peekCachedWeather` — cache only                          | "We could not read your local forecast this week."     |
| 7-vs-7-day trend                                    | `getDailyCompletionCounts(30)`                                    | "We could not load your household's 30-day trend."     |
| Pet safety                                          | curated `models/petToxicity.ts` × `PlantSpace.petAccess === true` | "We could not check which spaces your pets can reach." |
| One schedule-drift reading (Garden and up)          | `doubleCare.getScheduleDriftForPlant` per listed row              | nothing — see below                                    |

Reading plants with the `'all'` filter costs the same single query and lets the
gather step tell a task on a plant that legitimately died from a task whose
plant row is missing entirely; the latter is counted and logged as
`digest.orphan_overdue_tasks`.

**The drift line is the one section that says nothing when it fails**, and
that is a deliberate exception to the rule above rather than an oversight.
Every other section makes a positive claim when it is quiet ("nothing is
overdue", "no pet risk"), so its silence has to be explained; this one either
names a schedule worth changing or says nothing at all, which is the rule
`ScheduleDriftHint` already states on the plant page. And its `unavailable`
state fires on a failed BILLING read, when the tier is unknown — a "we could
not check your schedules" line would then advertise a paid feature to free-tier
households on the strength of a read that did not land. All four states
(`ok` with a finding, `ok` with none, `not_in_plan`, `unavailable`) stay
discriminated in the payload and in the logs.

It scans only the plants the digest is already listing, which sees the
UNDER-care direction only: a task done less often than scheduled runs
chronically overdue and is therefore in that list, while a task done MORE often
than scheduled pushes its own `nextDue` forward and never appears. Covering the
over-care direction needs a household-wide completion scan and is not built.

**The weather is cache-only on purpose.** `climate.getWeatherCached` calls
OpenWeatherMap on a miss, spends from the shared daily budget, and throws
without `OPENWEATHER_API_KEY` — which the digests Lambda deliberately does not
have. `peekCachedWeather` reads the cached row and nothing else, so the digest
uses a fresh snapshot when the household's own app use put one there and says
nothing about the weather otherwise.

**When no digest is sent.** A quiet week — nothing overdue, nothing failed —
is skipped and logged as `digest.skipped_nothing_to_say` rather than mailing a
cheerful nothing. A week whose at-risk read FAILED still sends, carrying the
line above, because silence would otherwise read as an all-clear. Members with
an active vacation window receive nothing; their plants are named on the
covering member's copy.

#### Is this household drifting away?

`services/householdLapse.ts` answers that and **nothing else**: no email, no
row, no change to who receives a digest. It is called once per household per
weekly digest run, immediately after gate 1, and its answer is one structured
log line, `retention.household_engagement`.

The reason it is a module rather than a boolean is the repo's named defect class
(ADR 0010) at its sharpest: a failed completions query is indistinguishable
from a household that has completed nothing, so the careless version marks
every household lapsing the day DynamoDB throttles. Five states, not two:

| State          | Means                                                 | Never confused with          |
| -------------- | ----------------------------------------------------- | ---------------------------- |
| `active`       | somebody completed a task inside `LAPSE_SILENCE_DAYS` | —                            |
| `lapsing`      | 21+ days of silence **and** work waiting              | any of the three below       |
| `idle`         | silence, but the household owes its plants nothing    | `lapsing`                    |
| `never_active` | nobody has ever completed a task here                 | `lapsing` — new ≠ drifted    |
| `unavailable`  | a read failed, with the reason attached               | `never_active` and `lapsing` |

Four separately-named unavailable reasons, because each is a different
question we could not answer: `completions_read_failed` (the query threw),
`completion_scan_incomplete` (the page budget ran out before the partition
did — "we didn't look everywhere" is not "there is nothing there"),
`completion_timestamp_unreadable` (a completion we can see and cannot date —
not "0 days ago", which reads as engaged), and `overdue_unreadable` (the
at-risk half of the definition was not available).

Cost: one page-capped GSI1 query on `HOUSEHOLD#{id}#ACTIVITY`, plus one
GetItem for the household's creation date **only** on the `never_active`
branch. The at-risk count is handed in from the digest's existing read rather
than re-queried, and the call sits after gate 1 so a household with nothing
overdue is still rejected for two reads. The trade-off is that `idle` is a
state the classifier can express and this call site will almost never produce.

Deciding what — if anything — to send a lapsing household is a product
decision and is not made here.

#### One-click unsubscribe (RFC 8058)

Non-transactional email carries:

```
List-Unsubscribe: <https://api.../notifications/email/unsubscribe?t=TOKEN>
List-Unsubscribe-Post: List-Unsubscribe=One-Click
```

- `GET /notifications/email/unsubscribe?t=…` renders a confirm form and
  **changes nothing** — link scanners fetch every URL in a message.
- `POST` performs it, and is what a provider's automated one-click hits.

Both are unauthenticated and both make an authorization decision, so both are
throttled per source IP, keyed per method so one cannot starve the other:

| Route  | Limit  | Why                                                                                                                                                                                                                                                          |
| ------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`  | 30/min | Mutates nothing, and the traffic that hits it is machines — Safe Links, scanning proxies, prefetchers — arriving from a shared corporate egress IP. A tight limit would spend one organisation's budget on its scanner and 429 the employee who then clicks. |
| `POST` | 10/min | The one that writes. Nothing legitimate calls it more than once or twice.                                                                                                                                                                                    |

Neither is load-bearing against forgery (the token is an HMAC-SHA256 over a
per-user 256-bit secret), and both sit behind API Gateway's stage throttle of
50 rps / 100 burst. The dev mirror in `local-server.ts` carries the same two
limits, via `express-rate-limit` with a separate store per route, so local
behaviour matches production. That is a **devDependency** alongside `express`
itself: the dev server is not in the Lambda bundle
(`backend/esbuild.config.js` takes only `handlers/**/handler.ts`), so it adds
no production bytes.

The token is an HMAC over `userId`, category and expiry, signed with a random
per-user secret on `USER#{id} / EMAILCAP` (its own row: an upsert onto `PREFS`
would create a record reading `email: false` and silently unsubscribe the user
from everything). It can turn one category off for one user and nothing else.
Revoke by rotating the secret.

Categories: `weekly_digest`, `year_recap`, `pest_alerts`. Transactional mail is
not unsubscribable and carries no header.

Requires `PUBLIC_API_URL` in the Lambda environment. Unset in production, the
header and footer link are omitted rather than pointing somewhere that 404s.

### SMS (SNS)

SMS is paid. SNS direct-publish to a phone number costs ~$0.0075 per US message and varies internationally. To prevent accidental cost from a misconfigured staging stack, we require an explicit `SMS_NOTIFICATIONS_ENABLED=1` environment flag on top of the AWS credentials.

Phone numbers are stored in E.164 (e.g. `+15551234567`). The frontend, the schema, and the SNS adapter all validate this independently. SMS bodies are truncated to 140 bytes (one segment); we don't pay for multi-segment messages today.

We mark messages as `Transactional` (vs `Promotional`) — this gets you better delivery rates, slightly higher per-message cost, and is the legally appropriate choice for "your plant needs water." Marketing messages would be Promotional, which we don't send.

#### Sandbox + verification

In SNS sandbox mode (default for new accounts), you can only send to verified phone numbers. To get out of sandbox you fill in a use-case form in the SNS console; AWS approves on the order of a day. Until then your test recipients need to verify themselves via the console.

Production must also set `sms_notifications_enabled = "1"` in the root
Terraform environment after sandbox exit and origination registration. The
phone-verification endpoint returns 503 while the flag is off or SNS rejects
delivery; it never reports a code as sent unless SNS accepted the publish.

#### Phone-number verification

Users enter an E.164 number, receive a six-digit one-time code, and confirm it
before SMS can be enabled. Codes expire after ten minutes, are stored only as
hashes, and lock after five incorrect attempts. Changing the number clears its
verified state.

## Household emails

`services/householdEmails.ts` + `services/inviteEmail.ts`, with all copy in
`services/emailCopy.ts`.

Every other email in the product is addressed to one person about their plants.
These are about the household as a group of people, which is the thing
`docs/roadmap.md` measures (_"active members per household ≥1.5"_) and the thing
`docs/strategy-review.md` calls the moat.

| Email                       | Trigger                                         | Audience                | Deep links                                       | Pref                          | Cap                                  |
| --------------------------- | ----------------------------------------------- | ----------------------- | ------------------------------------------------ | ----------------------------- | ------------------------------------ |
| **Invite**                  | `POST /households/{id}/invites/email` (admin)   | one address, no account | the join link                                    | n/a — recipient is not a user | 10/household/day + 1/address/day     |
| **Someone joined**          | a successful `POST /households/join/{code}`     | every existing member   | `/household`                                     | `memberJoined`                | once per join                        |
| **Someone left**            | a successful `POST /households/{id}/leave`      | the remaining admins    | `/household`, `/tasks`                           | `memberJoined`                | once per departure                   |
| **You left** (confirmation) | a successful `POST /households/{id}/leave`      | the leaver only         | `/dashboard`                                     | `email` (master switch)       | once per departure, sent immediately |
| **Up for grabs**            | hourly scan: unclaimed, due in (24h, 7d]        | every member            | `/plants/{id}` per task, `/tasks?filter=overdue` | `taskUpForGrabs`              | 1/household/ISO week                 |
| **You're covering**         | `PUT /tasks/vacation`                           | the named cover         | `/plants/{id}` per task, `/tasks`                | `coverageUpdates`             | once per window (keyed on its dates) |
| **Someone covered for you** | a completion by someone other than the assignee | the assignee only       | `/plants/{id}` per task, `/dashboard`            | `careCredit`                  | 1/recipient-local day, rolled up     |

### Email, push, or both

These used to go by email only, so a member who chose push instead of email
stopped hearing about their household. Now the queued ones (everything in the
table except the invite and the leaver's own confirmation) go to whichever of
`email` and `browser` (push: browsers and the phone apps) the member has on. The per-message
switches say **what** to hear about; the channel switches say **how**. Settings
calls the group "Household updates" and dims it only when both channels are off.

- The push title is the email's subject; `services/householdPushCopy.ts` writes a
  one- or two-sentence body in the same language. It never carries the note
  someone left with a completion, which the email does quote.
- With email on, a queued row is finished when SES accepts the email. A push that
  arrived while the email failed is recorded as `pushSentAt`, so the retry sends
  only the email. With email off, the row is finished when a push arrives, and is
  retried until it goes stale if no device could be reached.
- SMS doesn't carry these. The weekly digest, the year in review and everything
  about accounts and billing stay email only.

### Leaving a household (#686)

**Someone left** mirrors **Someone joined** and shares its switch (Settings
labels it "someone joins or leaves the household"): the same rare
membership-change event seen from the other side, where a second toggle for
the rarer half would be noise. It goes to the remaining **admins** only — they
are who can re-invite, pick up the released tasks and re-mint the sitter links
and plant tags the departure revoked — and names the leaver, whose name is read
before the membership row is deleted. Everyone else sees an anonymised
`member.left` row in the activity feed.

**You left** is the one household email that is not queued. The queue is
flushed per _member_ of a household on the hourly pass, and a person who just
left their only household is a member of none, so a queued confirmation would
never be delivered. It is a receipt for an action taken seconds earlier, so
there is no quiet window to wait out; it respects the `email` master switch and
the leaver's language. It is not sent when the count of households they still
belong to could not be read, rather than stating a guessed number.

A departure also drops any household email still **pending** in the leaver's
own queue about the household they left (`discardQueuedForHousehold`) —
otherwise another household's hourly pass would deliver it after they had gone.
Delivered rows stay: they are dedupe markers, not mail.

### Why the invite email is the important one

`householdService.createInvite` has minted a 128-bit code with a 7-day TTL since
May 2026 and the product could never send one — invites were copy-and-paste
only, so `invite_sent → invite_accepted` (the loop `docs/analytics.md` names as
unmeasurable) had no email step at all.

Because it mails an address the service has never seen, it is bounded on four
sides: admin-only, a per-household daily cap enforced by a conditional counter
(not a read-then-write), one email per address per household per day, and a
per-user route limit. There is no free-text field an inviter can fill — prose we
send on someone's behalf to a person who has not consented to hear from them is
how an invite feature becomes an open relay. An invite that cannot name its
sender **and** its household is not sent at all; the endpoint answers 503 and the
UI falls back to the copyable link.

The response always carries the link and a `status` (`accepted` /`unavailable` /
`identity_unavailable` / `recipient_cooldown`). `accepted` means SES took the
message — which is not delivery, since there is no bounce destination wired yet
— and the field is named for what we actually know.

### Why "up for grabs" only looks forward

The daily reminder names everything due today in its recipient's zone, and
everything already overdue, and [#427](https://github.com/ChelseaKR/family-greenhouse/pull/427)
gives that email its own "Up for grabs" section for the unclaimed rows in it. A
dedicated email about unclaimed _overdue_ tasks would therefore name the same
task twice on the same morning, to every member.

So the two are **disjoint**, which is the split #427 proposed: the reminder
owns everything due today or overdue, and this email owns `(24h, 7d]` — the
unclaimed work nobody is being told about at all. The end of a recipient's day
is at most 24 hours away on every ordinary day, so nothing past 24 hours is in
that day's reminder; the one exception is the first hour of a 25-hour fall-back
day. `REMINDER_DUE_WINDOW_MS` in `services/householdEmails.ts` is where this
email's edge is encoded. It is household-level, with no zone to find a
recipient's day in, which is why it is a fixed 24 hours.

It is also the better half to own. Asking for a hand _before_ anything is late
is the anti-nag version of the ask; asking after is the nag.

The cadence is one per recipient per ISO week, not per day, because this is the
only household email whose trigger is a standing state rather than an event — a
forward list of unclaimed work barely changes overnight, so a daily cadence
would be the same email again. The lookahead equals the cadence on purpose, so
nothing falls between the two surfaces: a task further out is caught by a later
weekly pass while still unclaimed, and one that crosses inside 24 hours first is
caught by the daily reminder on its due day.

**If #427 does not land**, unclaimed overdue tasks stay an anonymous integer in
the reminder and no email names them. The fix is one constant
(`REMINDER_DUE_WINDOW_MS` → `0`), not a redesign.

### Why "someone covered for you" is not a leaderboard

It fires only when a task **had** an assignee and somebody else completed it, and
it goes only to that assignee. It carries no per-person counts, no ordering by
volume, no mention of the recipient's own contribution, and no mention of anyone
who did less. Chore apps do monetize contribution scoreboards (Tody's FairShare,
Sweepy's family leaderboard), but a floor left uncleaned is an annoyance and a
plant left unwatered dies, and ranking is the mechanism by which a chore app
nags. Broadcasting "Sam watered the Monstera" to the whole household was the
obvious alternative and is deliberately not built: to most recipients it is a
stranger's chore, and to the rest it is the digest's bystander problem with a
friendlier subject line.

### The queue

Three of the four fire on a one-shot event, and a one-shot send has nowhere to
retry and no way to respect a quiet window. So each is written to a row first and
delivered by `flushUser`, which the hourly reminder Lambda already calls per
member:

```
PK: USER#{userId}
SK: HHEMAIL#{dedupeKey}
entityType: HouseholdEmailQueueItem
kind, householdId, email, items (list of JSON payload fragments),
overflow, status: pending|sent, pushSentAt?, createdAt, expiresAt, ttl
```

- **DND** — a row whose owner is inside their quiet window is left alone and
  picked up by a later hourly pass.
- **Retry** — an SES exception or a dry run (`sendEmail` returning `false`) leaves
  the row `pending`.
- **Dedupe** — the sort key _is_ the marker, and a delivered row is kept as `sent`
  until TTL rather than deleted, so a repeated trigger cannot produce a second
  email. Daily keys use the **recipient's** local date, not the server's; the
  weekly `up_for_grabs` key is UTC-based, so a member who travels cannot collect
  two copies of one week.
- **Roll-up** — `care_credit` appends, so ten covered tasks in an afternoon
  produce one email. Past the list cap the surplus becomes an `overflow` count
  the email states truthfully.
- **Staleness** — a row undelivered after 36 hours is dropped with a
  `household_email.expired` log line rather than sent as stale news.

Preferences are re-read at send time, not trusted from enqueue time, so a user
who switches an email off never receives one already queued.

### Honest failure

`docs/adr/0010-settled-read-states.md` applies to the copy, not just the data:

- A member row that could not be read yields `null`, and the copy says the name
  is missing with a link to the surface that has it. It never becomes a person
  called _"a housemate"_ (`reminders.ts`) or a plant called _"A former plant"_
  (the recap in `digest.ts`).
- A coverage email's task list is `null` when the read did not settle and `[]`
  when it settled and there is genuinely nothing. Those are different sentences.
- A household with unassigned overdue tasks but an empty active-plant read is
  reported as `unknown`, never as "nothing to do" — the hole in
  `computePlantsAtRisk`, where a non-throwing short read makes a broken week and
  a healthy week identical.
- `runHouseholdEmails` returns `unknown` and `failed` alongside `sent`, and the
  reminder Lambda reports `householdEmails: null` when the whole pass throws, so
  a broken hour can never be read as a calm one.

### Localization

These are the first emails in the product written in both languages. The i18n
system is frontend-only, so `services/emailCopy.ts` carries its own EN/ES
catalog: per-language plural forms rather than the `total === 1 ? 'plant' :
'plants'` ternaries the digest bakes into logic, and `Intl` for every date and
number, which `docs/i18n.md` requires and the older composers violate (the
i18n gate only scans `frontend/`).

The invite email takes its language from the request, because the invitee has no
account and therefore no stored preference — the inviter's UI locale is the best
signal available. The other four call `preferredEmailLocale(prefs)`, which reads
a `locale` field on the preferences row if one is present and otherwise returns
English. That field is being added on a parallel branch; when it lands these
switch language with no change here.

### Unsubscribe

Every household email ends with a link to `/settings`. A real
`List-Unsubscribe` header needs `emailNotifier.sendEmail` to move to the SES v2
API, which is out of scope here.

## Household chat channel

An admin connects one Discord, Slack or Matrix **incoming webhook** per
household (Settings → Notifications → Household chat channel). The household's
plant care is then posted where the family already talks — the member who will
never install the app still sees what needs doing. #674;
[ADR 0032](adr/0032-household-chat-channel-webhooks-sealed-with-kms.md) records
the security decisions.

| Post             | What it lists                                                                                           | When                                                 | Dedupe                    |
| ---------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------- |
| **Morning list** | every task due by the end of today in the channel's zone, or overdue (not yet past the 14-day far edge) | end of the channel's quiet hours, else 08:00 local   | one per channel-local day |
| **Up for grabs** | unassigned tasks due in (24h, 7d] — the up-for-grabs email's window, so the two never overlap           | same floor, first run of the ISO week with something | one per ISO week          |

Both are opt-in per channel; a day or week with nothing to list posts nothing.
There is no plan gate: neither the issue nor ADR 0014's tier table puts it on a
paid plan, and it costs one HTTPS request per household per day.

### What a post may contain

**Plant names, task names and due dates.** Nothing else, structurally: the
composer's row type (`channelMessages.ChannelRow`) has no field that could hold
a note or a person, and `householdChannelRun.channelRowFor` copies four facts
from a task by name.

- No plant `notes`, and not even the `careRule` a sitter link may show
  (`resolveCareNote`) — a family chat can hold people the household would never
  hand a sitter link to.
- No person — no names, emails or phones, not even who a task is assigned to.
  "Nobody has claimed it" is the only statement about people. This is why the
  member-named household emails (joined, covering, covered for you) are not
  posted.
- No links at all, so no sitter, kiosk, tag, share or calendar token can reach
  a chat.

Household-typed text is escaped per platform, and so are mentions: Discord gets
`allowed_mentions: { parse: [] }` plus backslash escaping and `SUPPRESS_EMBEDS`;
Slack gets `mrkdwn: false` with `&`, `<`, `>` escaped (so `<!channel>` is inert);
Matrix (matrix-hookshot's `{ text, html }`) gets escaped HTML and a word joiner
inside `@room`. `tests/unit/services/channelMessages.test.ts` renders every post
on every platform in both languages from a fixture carrying every sensitive
field the product stores and asserts none of it appears.

### The address is a password

- **Sealed with KMS**, not hashed — the server must replay it
  (`services/channelSecret.ts`). Encryption context binds each ciphertext to its
  household; the IAM grant is conditioned on the context's `purpose`. No key, no
  feature: `GET` answers `available: false` and `PUT` 503s. There is no plaintext
  fallback.
- **Never returned or logged.** Responses carry `maskedUrl` (host + last four);
  the audit line names the platform only; `webhookUrl` / `sealedUrl` are on the
  logger's redaction list as a backstop.
- **Allow-listed** (`models/householdChannel.parseWebhookUrl`): `https:` on the
  default port, no user-info, query or fragment; Discord only at
  `discord.com/api/webhooks/{id}/{token}`, Slack only at
  `hooks.slack.com/services/…`, Matrix at a public DNS name ending
  `/webhook/{id}`. IP literals and internal names are refused at save time.
- **SSRF-guarded at the socket** (`services/channelSsrfGuard.ts`): the guard is
  the `lookup` passed to `https.request`, so the address checked is the address
  connected to. Any private, loopback, link-local, CGNAT, ULA, NAT64, 6to4 or
  v4-mapped answer refuses the whole name. Redirects are never followed; a 3xx
  counts as a refusal.

### Failure

One attempt per channel per hourly run, never retried inside a run, and one
failed post ends that channel's hour. Then:

| Answer                           | Effect                                                                  |
| -------------------------------- | ----------------------------------------------------------------------- |
| 2xx                              | Marker finalized; failure streak cleared                                |
| 5xx, timeout, network, KMS error | Backoff 1h, 2h, 4h … capped at 24h                                      |
| 429                              | Same backoff, or `Retry-After` if longer; not counted towards disabling |
| 4xx or 3xx, three in a row       | **Disabled** (`repeated_client_errors` / `redirect`)                    |
| a non-public address             | **Disabled** at once (`blocked_address`)                                |
| ten failures of any kind         | **Disabled** (`repeated_failures`)                                      |

A disabled channel shows the admin the reason and the way back on the settings
card. Pasting the address again starts a clean slate; a test message that lands
re-enables it. A failed test changes nothing but its 30-second cooldown.

### Storage

```
PK: HOUSEHOLD#{householdId}
SK: CHANNEL#WEBHOOK
GSI1PK: HOUSEHOLD_CHANNELS          ← sparse; the hourly pass queries it
GSI1SK: HOUSEHOLD#{householdId}
entityType: HouseholdChannel
platform, sealedUrl (KMS ciphertext), urlVersion, host, last4, events,
quietStart, quietEnd, timezone, locale, status, disabledReason,
consecutiveFailures, consecutiveClientErrors, nextAttemptAt, lastFailure,
lastDeliveredAt, lastTestAt, connectedBy, connectedAt, updatedAt

PK: HOUSEHOLD#{householdId}
SK: CHANNELPOST#{daily_due|up_for_grabs}#{localDate|isoWeek}
entityType: ChannelPostMarker
status: sending|sent, reservationId, leaseExpiresAt, sentAt, ttl (9 days)
```

The row is in the household partition, so account erasure's partition sweep
removes it. Outcomes are written conditionally on `urlVersion`, so a post in
flight when an admin replaces or disconnects the address can neither resurrect
the row nor count its failure against the new address. Disconnecting deletes the
row; the next hourly run posts nothing.

### Infrastructure

A KMS key and alias (`alias/family-greenhouse-channel-webhooks-{env}`), a
`kms:Encrypt`/`kms:Decrypt` statement on the Lambda role, the
`CHANNEL_WEBHOOK_KMS_KEY_ID` variable on the `households` and `reminders`
Lambdas, and four routes. All Terraform; live on the next `v*` tag deploy.

## Sending arbitrary notifications

Code outside the reminder loop can call `notifier.sendToUser(recipient, payload)` to deliver any notification. Today the only caller is `runReminders`. Household emails deliberately do not use it: they are email-only by nature and should not be rerouted to SMS or suppressed by a window aimed at real-time pings — they defer inside it instead.

A payload whose `body` runs to more than a couple of lines should also set
`shortBody`; SMS and browser push use it, email does not.

## Local development

All channels degrade to structured `pino` log lines when their env vars aren't set:

```
{"level":"info","msg":"email_dry_run","to":"alice@example.com","subject":"Plant care reminder"}
{"level":"info","msg":"sms_dry_run"}
{"level":"info","msg":"push_dry_run","userId":"user-1","count":2,"payload":{...}}
```

The local Express server's `POST /notifications/run-reminders` does the same
dry-run with `console.log` so you can observe recipient routing without AWS or
VAPID setup. It returns
`{ "sent": 0, "simulated": N, "simulatedByChannel": { "browser": B, "email": E, "sms": S } }`.
`sent` is deliberately zero because no provider accepted a message. The local
dedupe markers are channel-scoped too, so adding a missing push subscription
retries push without simulating email twice. To trigger it manually:

```bash
curl -X POST http://localhost:4000/notifications/run-reminders \
  -H "Authorization: Bearer mock-token-550e8400-e29b-41d4-a716-446655440000-1"
```

## Testing

- Unit tests for the prefs model, each notifier, and the fan-out logic in `notifier.ts`
- `services/reminderEmail.test.ts` covers the reminder copy in both locales:
  list rendering, the capped-subset-with-true-total rule, each honesty rule,
  the vacation-cover path and the climate lines
- `services/remindersContent.test.ts` runs the same rules end to end through
  `remindHousehold`, including the once-per-run forecast read and a cross-check
  that the reminder's rain/frost predicates agree with
  `climate.deriveClimateTips`
- Integration tests against the local server cover prefs CRUD and simulated
  recipient routing; they do not claim provider receipt
- The notifier's per-channel error paths are unit-tested by mocking SES/SNS/web-push to throw and asserting the other channels still execute
- Household emails have unit tests per trigger, per preference gate, for both
  rate limits on the invite path, and for every honest-failure path (unreadable
  name, unreadable task list, empty active-plant read, dry run, provider
  exception, stale row). Copy is asserted in both languages
