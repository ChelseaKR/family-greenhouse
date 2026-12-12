# 0051 — The iOS Today widget reads a snapshot the app writes, and holds no credential

**Status:** Proposed

**Date:** 2026-12-11

**Deciders:** Chelsea Kelly-Reif

**Related:** [ADR 0034](0034-the-app-stays-signed-in.md) (where the session lives),
[ADR 0036](0036-the-ios-app-asks-for-a-rating-after-care-is-recorded.md) (the in-target plugin
pattern this follows), [ADR 0043](0043-the-ios-app-is-iphone-only-for-its-first-review.md),
`frontend/ios/App/TodayWidget/`.

## Context

The iPhone app is a Capacitor shell around the web app. It has native chrome, purchases, a
rating prompt and push, and nothing on the Home Screen. A household's question, "is anything due
today, and is it mine?", is answered only by opening the app.

A Home Screen widget answers it without opening anything. It is also something a web page cannot
do, which matters for an app whose first App Store submission was rejected, although this ADR does
not claim to know that a widget would have changed that outcome.

The design question is where a widget gets its data. A widget extension is a separate process. It
cannot see the web view's storage, where the session lives (ADR 0034).

## Decision

1. **The widget reads a snapshot from an App Group; it never calls the network.** The web app
   already holds the household's tasks. It passes a small snapshot to a Capacitor plugin in the app
   target, the plugin writes it to the App Group's `UserDefaults`, and asks WidgetKit to reload.
2. **The extension holds no credential.** No token is copied to a shared Keychain. A widget that
   could call the API would need one, and would put a household credential in a second process to
   save the user one tap.
3. **The widget is read-only.** No "mark done" button. That needs a credential in the extension,
   or an App Intent that wakes the app, and neither is worth it for a first version.
4. **The snapshot carries labels and first names only**: the household name, two counts, up to
   six task lines with the assignee's display name, the local day, and when it was written. No ids,
   notes, emails or photos. A Home Screen is readable on a locked phone.
5. **Three states, drawn as themselves** (ADR 0010): no snapshot, a snapshot from an earlier day,
   and today's. The first two say to open the app. Neither shows zeros or yesterday's counts as
   today's. Today's shows the time it was written.
6. **The app clears the snapshot** on sign-out, account deletion and household switch.

## What exists and what does not

`frontend/ios/App/TodayWidget/` holds the three Swift files. They were written without Xcode and
**have not been compiled**. They are in no target, so they change nothing in the app that is built.
The web-side service, its call sites and their tests are not written. The README in that folder
lists the wiring steps and what is still to do.

## Consequences

- An App Group has to be created on the developer account and added to both provisioning
  profiles. This is account work that cannot be done from the repository.
- The widget is as fresh as the last time the app was open. It says when that was. A household
  whose tasks were done by someone else since then sees them as still due until the app is opened.
  Background refresh from a push would narrow that and is not part of this decision.
- The extension needs its own privacy manifest for reading `UserDefaults`.
- A new extension means a new build for App Review.
- Android has no equivalent here. The Kotlin frame (ADR 0037) would need its own.

## Alternatives considered

- **The extension calls the API with a shared token.** Always fresh, and it would allow
  completing a task. Rejected for the credential in a second process.
- **A Lock Screen accessory only.** Smaller, but the count alone does not say whose turn it is,
  which is the part this product is for.
