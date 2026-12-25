# Mobile apps (iOS + Android)

The mobile apps are the **same built web bundle** (`frontend/dist`) wrapped in
native [Capacitor](https://capacitorjs.com) shells. There is no second
frontend: React code, i18n catalogs, and the API client are shared 1:1 with
the web app. The native projects live in `frontend/ios` and `frontend/android`
and are committed source; the web assets copied into them by `npx cap sync`
are build artifacts and gitignored.

- App ID: `net.familygreenhouse.app` (both platforms)
- Config: `frontend/capacitor.config.ts`
- Platform detection: `frontend/src/lib/platform.ts` (`isNativeApp()`), which
  reads the injected `window.Capacitor` global so web visitors never download
  the Capacitor runtime.

## Native capabilities

This is the whole list. `scripts/validate-store-release.mjs` asserts that the
table names exactly the Capacitor plugins in `frontend/package.json`, and that
both native projects actually link each one — so a plugin cannot be added,
removed, or left un-synced without this table moving with it.

<!-- capacitor-plugins:start -->

| Plugin                                | What it backs                                                                                                                                                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@aparajita/capacitor-secure-storage` | The refresh token, in the iOS keychain and the Android keystore, so the app stays signed in across launches (`frontend/src/services/sessionVault.ts`). See "Staying signed in" below.                                          |
| `@capacitor/app`                      | `appUrlOpen` for iOS Universal Links and Android App Links (`frontend/src/services/nativeDeepLinks.ts`). See "Deep links" and "Android App Links", below.                                                                      |
| `@capacitor/camera`                   | The native camera and system photo picker for plant photos on the plant page and Add plant, the leaf health check, the sitter photo page and the caretaker page (`frontend/src/services/nativeCamera.ts`). See "Photos" below. |
| `@capacitor/haptics`                  | A success tap when a task is completed and a light tick when one is snoozed, after the server accepts it (`frontend/src/services/nativeHaptics.ts`).                                                                           |
| `@capacitor/keyboard`                 | Resizes the iOS WebView above the keyboard, so the header stays put and fields stay in view. See "Keyboard" below.                                                                                                             |
| `@capacitor/push-notifications`       | APNs device-token registration and notification taps (`frontend/src/services/nativePush.ts`). On for iOS from build 4001, off for Android — see "Push notifications" below.                                                    |
| `@capacitor/share`                    | The OS share sheet for invite, sitter, caretaker, cutting and referral links (`frontend/src/services/nativeShare.ts`).                                                                                                         |
| `@capacitor/splash-screen`            | Holds the launch screen until the first route renders (`frontend/src/services/nativeShell.ts`). See "Launch" below.                                                                                                            |
| `@capacitor/text-zoom`                | iOS Dynamic Type: the text size set in iOS Settings, every size including the accessibility ones (`frontend/src/hooks/useNativeTextSize.ts`).                                                                                  |

<!-- capacitor-plugins:end -->

Some plugins live in the app targets rather than npm, so the table above
(npm packages only) does not list them. On iOS each is registered by
`MainViewController.swift`, which `Main.storyboard` names as the bridge view
controller; on Android by `MainActivity.kt`, before the bridge loads the page.
The web uses each only when `Capacitor.PluginHeaders` lists it, so an app built
without one keeps the web's own version. `npm run mobile:validate` holds this
table to both: every Swift class that declares a `jsName` and every Kotlin
class annotated `@CapacitorPlugin` is listed here and registered (and the
Swift ones built by the Xcode project), and nothing else is listed.

<!-- app-target-plugins:start -->

| Plugin              | What it backs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NativeChrome`      | iOS: Apple's tab bar, navigation bar, alerts, action sheets and form sheets around the one web view (`NativeChromePlugin.swift` and `NativeFrame*.swift`). Android: Material 3's top app bar, navigation bar, dialogs and bottom sheets (`android/app/src/main/java/net/familygreenhouse/app/frame/`). See "The native frame (iOS)" and "The native frame (Android)" below.                                                                                                                                                                                                                                                                                             |
| `NativeIntro`       | The signed-out intro: native pages that say what the app is for, then "Create account" and "I already have an account", over the web's sign-in screen (iOS: `NativeIntroPlugin.swift`, `NativeIntroView.swift`, `NativeIntroModel.swift`; Android: `android/app/src/main/java/net/familygreenhouse/app/intro/`; ADR 0035). See "The signed-out intro (iOS)" and "The signed-out intro (Android)" below.                                                                                                                                                                                                                                                                 |
| `NativeReview`      | The store's rating card: Apple's sheet on iOS (`NativeReviewPlugin.swift`, `AppStore.requestReview(in:)`), Google Play's in-app review on Android (`review/NativeReviewPlugin.kt`); ADR 0036. The web asks for it after care has been marked done three times, never on a first launch or a setup screen, once per app version and at least 120 days apart (`frontend/src/lib/reviewPromptState.ts`, `frontend/src/services/nativeReview.ts`). See "Ratings (iOS)" and "Ratings (Android)" below.                                                                                                                                                                       |
| `NativeAgeRange`    | iOS only: app-store age assurance (`NativeAgeRangePlugin.swift`, over the vendored `frontend/ios/AgeAssurance` package). `requestAgeRange` asks Apple's Declared Age Range for the person's age range once per launch on iOS 26.2 and later, only when Apple says a state law covers them; `appTransaction` returns Apple's signed app transaction, which the web registers with the server only for a known minor (`POST /me/app-transaction`, for `RESCIND_CONSENT`). The web keeps the answer in memory and gates sign-up, sign-in and invitations for a store-reported under-13 (`frontend/src/config/ageAssurance.ts`, `frontend/src/services/nativeAgeRange.ts`). |
| `NativePurchases`   | iOS only: Apple In-App Purchase with StoreKit 2 (`NativePurchasesPlugin.swift`, ADR 0041): App Store products and prices, the purchase sheet, current entitlements, Restore purchases, finishing a transaction after the server answered, Apple's Manage Subscriptions sheet, and `Transaction.updates` as a `transaction` event. The web drives it only when the build sets `VITE_APP_STORE_PURCHASES=true`. See "In-App Purchase" below.                                                                                                                                                                                                                              |
| `NativePushActions` | Android only: a tap, or the Done and Snooze buttons the app draws on a single-task reminder (`push/ReminderNotifications.kt`, from the FCM data message `push/FgMessagingService.kt` receives), reported to the web as `pushAction` with the same ids iOS uses (`push/NativePushActionsPlugin.kt`). See docs/notifications.md, "What a push notification says".                                                                                                                                                                                                                                                                                                         |
| `Print`             | The iOS print sheet (`PrintPlugin.swift`). WKWebView drops `window.print()`, so the print buttons on the plant passport, plant tags, sitter brief and caretaker report call `frontend/src/services/nativePrint.ts`: AirPrint, or Share to save or send a PDF. Android has no counterpart yet, and its WebView drops `window.print()` too.                                                                                                                                                                                                                                                                                                                               |

<!-- app-target-plugins:end -->

Everything else the apps do is the same web code running in a WebView. One
thing looks native and is not, because it has been written into review notes
before:

- **Offline.** The shells work offline because `dist/` is copied into the
  binary, not because anything caches at runtime. The PWA service worker is
  a web-only feature, and `initPwaRegistration()`
  (`frontend/src/services/pwaRegistration.ts`) no longer registers it inside
  the shells. On iOS it never could: the shell is served from
  `capacitor://localhost`, a custom `WKURLSchemeHandler` scheme where service
  workers are unavailable. On Android it did. The shell is served from
  `https://localhost`, so the worker precached the whole build again (148
  files, about 3.3 MB, measured on an API 36 emulator) and answered launches
  from that copy. The first launch after a store update therefore ran the
  previous build until the new worker took over and reloaded the page. The
  shells now remove a worker an earlier build left behind, along with its
  caches.

### Photos

**Every photo screen is native in the shells.** On a plant's page
(`PlantImageUpload.tsx`), on Add plant (`AddPlantPage.tsx`), on the leaf
health check (`LeafHealthCard.tsx`), on the sitter photo page
(`SitterPhotoBack.tsx`) and on the caretaker page (`CaretakerPage.tsx`, which
asks Take photo or Choose photo in a native sheet anchored on the button), the
shells show **Take photo** and **Choose photo** in place of the file input
(`NativePhotoButtons.tsx` over `services/nativeCamera.ts`; the last three
since #946, in 0.40.0):

- **Take photo** opens the system camera (`Camera.takePhoto`). Nothing is
  saved to the gallery.
- **Choose photo** opens the system photo picker (`Camera.chooseFromGallery`,
  one photo): PHPicker on iOS, and the Android Photo Picker on Android 11+,
  which Google Play services backports to older Android 11 and 12 devices
  through the `ModuleDependencies` entry in `AndroidManifest.xml`. Without that
  it falls back to the system document picker. None of these needs a storage
  permission, and the app receives only the photo the person picked.
- **Permissions are asked by the OS the first time a button is tapped**, never
  at launch. A denial shows how to turn access back on in Settings.
  `scripts/validate-store-release.mjs` fails if the Android manifest ever
  declares a storage, media or camera permission. A declared `CAMERA`
  permission would make the camera intent require a runtime grant it
  otherwise does not need.

In a browser every photo path is still the WebView `<input type="file">`, and
an app build from before #946 keeps it on the leaf-health check, the sitter
photo page and the caretaker page. `LeafHealthCard` adds
`capture="environment"` to that input, which makes iOS open the camera
directly from the WebView picker. **`NSCameraUsageDescription` and
`NSPhotoLibraryUsageDescription` must stay in `Info.plist` for both reasons**:
iOS terminates the app if a purpose string is missing when either the plugin
or the WebView picker opens, and the validator requires both, non-empty.

**Every photo leaves the device without its metadata, on every platform.**
`prepareImageForUpload()` (`frontend/src/utils/image.ts`) downscales the photo
through a canvas, which keeps pixels only. When the canvas pipeline is
unavailable it uses the original file instead, and in both cases
`stripImageMetadata()` (`frontend/src/utils/imageMetadata.ts`) rewrites the
bytes without EXIF, XMP, IPTC, MPF secondary images, PNG text chunks or WebP
EXIF/XMP chunks, deciding the format from the bytes. A file it cannot rewrite
is not uploaded. Before this, the fallback uploaded the original with its GPS
block, and the caretaker page uploaded every photo as picked. That covers
plant photos, Add plant, identification (sent to Plant.id), the leaf-health
check, sitter photos and caretaker photos.
`tests/unit/utils/imageMetadata.test.ts` builds photos carrying a location in
each of those containers and parses the result to prove the GPS block is gone.

### Languages (iOS)

**The iPhone app declares English and Spanish.** Every string inside the app
is the web's (`src/i18n/locales`), but two things belong to the bundle, and
until 0.53 it declared English only:

- **The App Store's Languages line** is read from the bundle, so it said
  "English" over a full Spanish catalog.
- **The permission prompts.** iOS shows the camera and photo-library purpose
  strings, and its own buttons and system sheets, in the app's language.

The web view's language never depended on it. On an iOS 26.5 simulator set to
Spanish (Mexico), `navigator.languages` was `["es-MX"]` and the app opened in
Spanish with the English-only bundle as well as with this one (2026-11-21), so
the i18n detector (`src/i18n/index.ts`) already picked Spanish on a first
launch. A choice made in Settings → Preferences is stored and wins either way.

What declares them: `CFBundleLocalizations` (`en`, `es`) in `Info.plist`, `es`
in the project's `knownRegions`, and an `InfoPlist.strings` for each language
(`App/en.lproj`, `App/es.lproj`) in the App target's resources. `Info.plist`
keeps the English purpose strings as the fallback, and `en.lproj` repeats them
word for word. `tests/unit/config/iosLocalizations.test.ts` holds all of it:
both languages declared, every purpose key translated into each, English equal
to `Info.plist`, and each prompt naming the button the person just tapped
(`plants.photoPicker.take` and `.choose`) in that language. Adding a purpose
key to `Info.plist` fails that test until both files carry it.

The push permission prompt has no purpose string; iOS writes all of it, in the
app's language. The reminder buttons are chosen in `AppDelegate.swift` from the
device's first preferred language (see "Push notifications").

### Deep links

**iOS: wired in the app, not yet in a shipped build.**
`frontend/public/.well-known/apple-app-site-association` carries the real
Apple Team ID and is the SERVING side of iOS universal links. It is live at
the domain, and Apple's CDN
(`https://app-site-association.cdn-apple.com/a/v1/familygreenhouse.net`)
serves it too — checked 2026-09-17, after a stretch of cached 404s — which is
the "live and Apple-verified first" precondition this section set for the app
side. The APP side landed in #803: `ios/App/App/App.entitlements` declares
`com.apple.developer.associated-domains` (`applinks:familygreenhouse.net`),
`@capacitor/app` is installed and linked into both native projects, and
`frontend/src/services/nativeDeepLinks.ts` (started from `main.tsx`) turns the
`appUrlOpen` event into an in-app navigation via `history.pushState` + a
manual `popstate` dispatch (`<BrowserRouter>` only re-syncs on `popstate`,
which `pushState` does not fire on its own). `AppDelegate.swift` already
forwarded `continue userActivity` to `ApplicationDelegateProxy` before any of
this — nothing to add there.

None of that reaches a user until an iOS build carrying it is archived and
installed: the binary pins its own copy of the frontend and its entitlements
(see "Build flow"), and 0.34.0 — the first submitted build — predates #803.
Before naming universal links in review notes, tap a familygreenhouse.net link
from Mail or Notes on a device running that build and confirm it opens the
app.

**Still outstanding, and on whom.** Adding a new entitlement re-requests a
capability from the Apple Developer portal the same way Push Notifications
did (#469 §3) — expect to enable Associated Domains on the App ID and redo the
Signing & Capabilities dance (or at minimum regenerate/reselect the Release
provisioning profile) on the next archive. On iOS every link the backend
mails — invites, sitter links, the `/tasks?filter=due` reminder link — opens
the app once a build carrying #803 is installed.

**Android: wired in the app, waiting on two Play fingerprints.** The
`autoVerify` intent-filter is committed and generated from the same claim; the
`assetlinks.json` it verifies against is generated the moment the Play app
signing and upload certificates' SHA-256 fingerprints are pasted in. Until
that file is live, Android keeps opening those links in the browser. See
"Android App Links" below. Tracked in
[#469](https://github.com/ChelseaKR/family-greenhouse/issues/469) §2.

### The iOS association file

`frontend/public/.well-known/apple-app-site-association` is **generated**, not
hand-written: `npm run aasa --workspace frontend` derives it from the
`<Routes>` table in `src/App.tsx` via `frontend/scripts/app-site-association.mjs`,
and `npm run aasa:check` (a step of `npm run verify` and of CI's Lint job)
fails if the committed bytes are not what the generator produces. The file is
a second copy of the route table, and every second copy in this repository has
drifted (#615, #719, #721); the two directions it would drift in are a claimed
path the app no longer routes (the app opens onto "Nothing growing here") and
a new route nobody claimed (its links keep opening Safari).

**What is claimed, and what is deliberately not.** The claim is a decision per
declared route, recorded in `ROUTE_POLICY`; a route App.tsx declares and the
policy does not classify fails the gate, so "no" is never the silent default.
25 of the 48 declared routes are claimed by 23 components. The 23 that stay in
the browser are the marketing and content pages (including `/pet-safe/:slug`
and `/gift`, both added after this count was first written), the email-link
auth routes (`/login`, `/register`, `/confirm-email`, `/reset-password`,
`/forgot-password`, `/welcome`) — a confirmation link is followed once, often
on a device that does not have the app — and `/account-deletion`. That last
one is not a judgement call: App Review checks that account deletion is
reachable, and a deletion route that opens the app strands the person who
cannot sign in and wants their data gone. It sits one wildcard away from the
claimed `/account`, so the gate asserts explicitly that no component matches
it.

**Wildcards are read the conservative way.** Apple's two primary sources
disagree about whether `*` crosses a `/` — the documentation's example
comments read as prefix matching, while WWDC19 session 717 says matching works
"the same way it is in terminal". The generator treats `*` as one path segment
that never crosses a slash, which is correct under either reading: the extra
components that reading emits are harmless supersets if Apple is more
permissive, whereas the opposite choice is wrong-and-silent if Apple is
stricter. The visible consequence is that `/sit/:token/brief` gets its own
component, while `/plants/new`, `/plants/import` and
`/household/caretaker-report` are each one segment below a claimed prefix and
are covered by `/plants/*` and `/household/*` without being restated.

**The Team ID cannot be a placeholder — or the Enrollment ID.**
`scripts/check-well-known.mjs` fails on the `TEAMID_PENDING` sentinel, on a
missing or empty `appIDs`, and on anything that is not exactly ten uppercase
alphanumerics before the bundle identifier. It used to say that last rule also
caught the Enrollment ID. It did not: `ACKGM9XK9V` is also ten uppercase
alphanumerics, and substituting it for `TEAM_ID` left `npm run aasa`,
`npm run aasa:check` and `npm run well-known:check` all green while the
published file claimed the wrong team. The Enrollment ID is now refused BY
VALUE (`ENROLLMENT_ID` and `teamIdProblem()` in
`frontend/scripts/app-site-association.mjs`), in the generator as well as the
checker, so `npm run aasa` refuses to write the file rather than only refusing
to bless it afterwards. All three deploy paths carry the same refusal inline, because
`scripts/deploy.sh` is run by hand and CI is not the last thing that can
publish this object. A wrong Team ID is the most expensive defect the file can
carry: it parses, uploads, caches, and is fetched successfully by Apple while
every universal link silently keeps opening Safari.

### Android App Links

**Built, and waiting on two values only the maintainer can supply.** The app
half is committed: `MainActivity` carries an `android:autoVerify="true"`
intent-filter for `https://familygreenhouse.net`, and `nativeDeepLinks.ts`
already turns Android's `appUrlOpen` into an in-app navigation exactly as it
does on iOS. The serving half is wired and gated. What is missing is the
SHA-256 fingerprint of the two certificates an installed copy can be signed
with, which is what `assetlinks.json` names.

**The claim is the iOS claim.** The intent-filter lives between
`android-app-links:start`/`end` markers in `AndroidManifest.xml` and is
**generated** by `frontend/scripts/build-asset-links.mjs` from the same
`componentPatterns()` that builds the Apple file: one `<data>` path per iOS
component, in the same order. `npm run aasa` regenerates both platforms and
`npm run aasa:check` checks both, so a route cannot start opening the app on
one platform and not the other. The check evaluates every declared route
against the committed manifest with Android's own matching rules, because they
differ from Apple's: Android's `pathPrefix` and `.*` cross `/`, so `/plants/*`
becomes `pathPrefix="/plants/"`, which also accepts `/plants/a/b`. That
widening only ever happens below a claimed prefix, and the gate proves no
public route (`/account-deletion` included) is opened by any Android path.
Only `familygreenhouse.net` is claimed, the same single domain as the iOS
entitlement (the gate asserts the two agree): `www.` redirects to the apex,
and Android's verifier does not follow redirects.

**The fingerprints are config, and a placeholder never ships.** They live in
`SIGNING_CERTIFICATES` in `frontend/scripts/asset-links.mjs`, as
`SHA256_PENDING_…` sentinels until they are pasted in. While they are pending:

- `npm run aasa` writes the intent-filter but **not** `assetlinks.json`;
- `npm run aasa:check` fails if an `assetlinks.json` is in the tree anyway
  (only a hand-written file could be, and a hand-written fingerprint is a
  guessed one), and fails if only one of the two is set, if both are the same
  value, or if either is a SHA-1, lowercase, malformed or a one-byte stand-in;
- `npm run well-known:check` refuses a committed `assetlinks.json` with any of
  those, or with the wrong package or relation;
- all three deploy paths grep the built file for `SHA256_PENDING` and exit 1
  before uploading it.

A wrong fingerprint deploys green and is fetched by Google's verifier with a
200, and every App Link silently keeps opening the browser, so this is
refused at every layer rather than trusted at one.

**Why a store build is not refused while they are pending.** Play creates the
app signing key when the first bundle is uploaded, so the app-signing
fingerprint cannot exist before that first upload, and refusing the build
would deadlock it. A bundle built while the values are pending is the status
quo: on Android 12+ its links open the browser exactly as with no
intent-filter, older releases offer a chooser, and Android verifies again on
every update. `npm run mobile:validate` prints that state (a warning in CI, a
note in `--production`). Once the values are real, `--production` fetches the
live `https://familygreenhouse.net/.well-known/assetlinks.json` and refuses the
build unless it is served as `application/json` and matches the committed
file, so a store build cannot reach devices ahead of the file it verifies
against.

**Owner steps.**

1. Upload the first signed bundle to a Play testing track, if that has not
   happened yet (this is what makes Play create the app signing key).
2. Play Console → **Test and release → App integrity → App signing**. Copy the
   **SHA-256 certificate fingerprint** from the **App signing key
   certificate** card and from the **Upload key certificate** card, exactly as
   shown (uppercase, colon-separated). The upload value can be cross-checked
   locally with `keytool -list -v -keystore <upload.jks> -alias <alias>`.
3. Paste them into `SIGNING_CERTIFICATES` in
   `frontend/scripts/asset-links.mjs` (`playAppSigning`, then `upload`), run
   `npm run aasa --workspace frontend`. Commit the module and the generated
   `frontend/public/.well-known/assetlinks.json` in one PR.
4. After that release deploys, confirm the file is live and that Google
   agrees:

   ```bash
   curl -sSI https://familygreenhouse.net/.well-known/assetlinks.json
   curl -sS "https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://familygreenhouse.net&relation=delegate_permission/common.handle_all_urls"
   ```

5. Build the next Android release with `npm run mobile:release`; it refuses
   to continue if the live file does not match. On a device, check with
   `adb shell pm get-app-links net.familygreenhouse.app` and expect
   `verified` for `familygreenhouse.net`. To retry verification on a build
   that was installed before the file went live:

   ```bash
   adb shell pm verify-app-links --re-verify net.familygreenhouse.app
   ```

### The serving half

The deploy and CDN path for both association files is wired and gated:

- Both CD workflows and `scripts/deploy.sh` upload each file explicitly, with
  `--content-type application/json` and `max-age=300`. The uploads are guarded
  on the file existing, so the Android one is a no-op until it does.
- The immutable asset sync excludes `.well-known/*`, so nothing else can claim
  those keys. This matters: before, `assetlinks.json` was excluded from the
  first sync by its `*.json` filter and not picked up by the second sync's
  `*.html` filter, so **no sync uploaded it at all** and the deploy still went
  green; `apple-app-site-association` is extensionless, so it matched no
  exclude and went up with a 1-year immutable cache and a guessed
  `binary/octet-stream`.
- The CloudFront viewer-request function passes `/.well-known/` through
  untouched. Without that, `apple-app-site-association` — extensionless by
  Apple's spec — was rewritten to `/app-shell.html`, so Apple would have
  fetched `200 text/html` no matter what the deploy uploaded. Passing it
  through also means a missing file answers an honest 404 instead of a 200
  carrying HTML, which is the difference between Android's verifier reporting
  "not found" and reporting a JSON parse error.
- `npm run well-known:check` (`scripts/check-well-known.mjs`, a step in
  `npm run verify` and CI's Lint job) fails if any of that is removed, or if a
  file appears in `frontend/public/.well-known/` that the deploy path does not
  name or that is not valid JSON.

## Build flow

```bash
# One-time local setup; the populated file is gitignored.
cp frontend/.env.mobile.production.example frontend/.env.mobile.production

# Validates versions, metadata, assets, secrets hygiene, production env,
# source-map removal, and synchronized native bundles. With JAVA_HOME set to
# JDK 21 it also builds the release AAB signed with the upload key. It refuses
# to start when any ANDROID_UPLOAD_* variable is missing (ALLOW_UNSIGNED_RELEASE=1
# allows an unsigned local smoke build), then checks the AAB with
# jarsigner -verify and prints whether it is signed and with which key alias.
npm run mobile:release -- frontend/.env.mobile.production

cd frontend
npx cap open android
npx cap open ios
```

**Xcode Cloud.** The "Default" workflow clones the repo without
`node_modules` or `frontend/dist`, and `CapApp-SPM/Package.swift` resolves
every plugin from `node_modules`. `frontend/ios/App/ci_scripts/ci_post_clone.sh`
(Xcode Cloud only runs scripts from a `ci_scripts/` folder next to
`App.xcodeproj`) installs the Node major in `.nvmrc` with Homebrew, runs
`npm ci`, builds the web bundle with `MOBILE_STORE_BUILD=true` and runs
`npx cap sync ios`. It runs the `--production` validator first, as
`mobile:release` does, then checks the iOS copy carries `VITE_API_URL`. Its build variables come from the committed
`.env.mobile.production.example`, which holds public client values only, with
`VITE_NATIVE_PUSH_ENABLED` defaulting to `true` as in local store builds. No
secret is needed. A variable set in the workflow's Environment section
overrides the template (for example `VITE_APP_STORE_PURCHASES=true` or
`VITE_POSTHOG_KEY`).

Xcode Cloud also turns off automatic package resolution, so it needs the
committed `App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved`
(the pins for `capacitor-swift-pm`, `ion-ios-camera` and `keychain-swift`).
When a Capacitor or plugin upgrade changes one of those, open the project in
Xcode (or run `xcodebuild -resolvePackageDependencies` in `frontend/ios/App`)
after `npx cap sync ios` and commit the updated file, or the next Xcode Cloud
build stops at "a resolved file is required".

`npx cap run android`/`npx cap run ios` builds and launches on a connected
device or emulator/simulator. iOS builds require a Mac (or a macOS CI runner
such as GitHub Actions `macos-` images); the iOS project uses Swift Package
Manager, so no CocoaPods setup is needed.

Because the binary pins a snapshot of the frontend, plan on shipping a store
release for user-facing frontend changes (or adopt a live-update service such
as Ionic Appflow/Capgo later). Backend/API changes reach the apps immediately.

Keep `VITE_CHAT_STREAM_URL` unset in store builds for now. Capacitor's native
HTTP bridge is used for ordinary API requests and image uploads, while the
streaming client expects an incrementally readable browser `ReadableStream`.
With no stream URL, chat uses the supported synchronous API endpoint.

## What differs inside the native shells

| Area                 | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Billing              | `BillingSettings.tsx` gates on `isNativeApp()`, so the billing screen is read-only, and since #804 so is every other purchase surface: `LockedFeature` shows what a paid feature is with no price and no ask, and `AskToUpgrade` renders only inside the web-only plan grid. Since 2026-10-02 `/pricing` and `/gift` open Settings → Plan status, and no screen links to them — see "Store payment rules" below, and do not add purchase links without reading it.                                                                                                                                                                                                                                                                                                                     |
| Haptics              | Completing a task plays the system success pattern and snoozing one a light tick, fired from the mutation's `onSuccess`, so the tap means the server accepted it. The OS decides whether to play them (System Haptics on iOS).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Share sheet          | Every link the app hands out (household invite, plant-sitter link, caretaker seat, cutting share, referral link) opens the system share sheet instead of copying, and the button reads "Share link". Making an invite, sitter, caretaker or cutting link opens the sheet by itself; a link shown only once stays on the page after it closes. Copy is one of the sheet's actions. Closing the sheet does not copy behind the person's back. The website keeps its copy buttons.                                                                                                                                                                                                                                                                                                        |
| Push notifications   | Web push does not exist in the WebViews. Native push (APNs for iOS, FCM for Android) is built and OFF: the opt-in and the Settings row appear only when the build sets `VITE_NATIVE_PUSH_ENABLED` (Android also needs `VITE_NATIVE_PUSH_ANDROID_ENABLED`) and the deployment sets `native_push_enabled`. See "Push notifications" below.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Back (Android)       | `nativeBackButton.ts` listens through `@capacitor/app`: back closes an open dialog, menu or the drawer first, then goes back in the app, and on the first screen moves the app to the background like any Android app. It was a no-op there before. Predictive back works: the handler is switched off whenever back would leave, so Android animates it. With the native frame, the web handles only the first step and the frame does the rest (see "The native frame (Android)").                                                                                                                                                                                                                                                                                                   |
| Back (iOS)           | With the native frame showing, the back chevron and the edge swipe are the tab's navigation controller's, within the tab only (see "Navigation (iOS)"). On sign-in and setup, where there are no bars, the edge swipe from the left goes back through the app's own history, with WebKit's page-peel animation (`allowsBackForwardNavigationGestures`, set in `MainViewController.swift`). It is on only while `BackSwipePolicy` allows the page behind: never on the first screen, never onto `/` (which only redirects), another origin or nothing, and never across the line between sign-in or setup and the signed-in app, so it cannot go back into sign-in after signing in. `frontend/tests/unit/config/nativeBackSwipe.test.ts` keeps its route names in step with `App.tsx`. |
| Look and touch       | `<html data-native>` (set at boot by `markNativePlatform`, before the first paint) switches on native-only CSS in `index.css`: body text in the system font (SF on iOS) with headings on the brand faces, no gray tap highlight, no link-preview callout on links and buttons, and no text selection on chrome (navigation, buttons, tabs, labels). Content and every form field stay selectable. The website never gets the attribute, so none of it applies there (`tests/e2e/native-shell-polish.spec.ts`).                                                                                                                                                                                                                                                                         |
| Navigation (iOS)     | Apple's own tab bar (Home, Plants, Tasks, Household, More) and navigation bar, drawn in Swift around the one web view: large titles on each tab's first screen that collapse on scroll, the system back chevron and edge swipe within a tab, and More as a native list. The web's header, drawer, sidebar, site footer and "Back to …" links are hidden there by `native-frame:` utilities, keyed on `<html data-native-frame>`, which `markNativeFrame` sets before the first paint only when the app registered the NativeChrome plugin. See "The native frame (iOS)" below.                                                                                                                                                                                                         |
| Navigation (Android) | Material 3 in Jetpack Compose around the one web view: a top app bar with the screen's title, the back arrow and the screen's own menus and search, and a navigation bar with the same five tabs. More and Settings are native lists; confirmations are Material dialogs, choices modal bottom sheets, and Add care task a modal bottom sheet. The same `native-frame:` utilities hide the web's own chrome. See "The native frame (Android)" below.                                                                                                                                                                                                                                                                                                                                   |
| Dialogs (iOS)        | Confirmations and choices open as Apple's own alerts and action sheets over the native bars, and only a tap on a non-cancel button confirms anything. Forms stay web dialogs. See "Alerts and action sheets (iOS)" below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Networking           | `CapacitorHttp` patches `fetch`/`XMLHttpRequest` to use native networking. This lets iOS call the API and lets both shells PUT to presigned S3 image URLs without relying on WebView CORS. Keep API Gateway managed CORS enabled for the website: it makes gateway-generated JWT 401s readable so the web client can refresh tokens. `native_app_origins` remains an exact application-layer allowlist, not a reason to remove managed web CORS.                                                                                                                                                                                                                                                                                                                                       |
| Safe areas           | `viewport-fit=cover` + `env(safe-area-inset-*)` keep content clear of the notch, status bar and home indicator: `body` (index.css), the sticky headers (Layout.tsx, SiteHeader.tsx), the navigation drawer, the `safe-area-y` utility on every scrolling dialog overlay, and the toasts. Android WebViews older than 140 report 0 here; Capacitor pads them inside the system bars instead.                                                                                                                                                                                                                                                                                                                                                                                            |
| Launch               | The launch screen stays up until the first page's heading renders, then fades (`SplashScreen.launchAutoHide: false`, released by `nativeShell.ts`; a 5 s fallback armed in `nativeLaunchBoot.ts` means a startup error cannot leave it up). The WebView background is the launch screen's forest green, not white.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Status bar           | The app has no dark theme, so the bar follows the surface under it, not the system appearance: light icons on the launch screen and the drawer, dark icons on the app. iOS declares `UIUserInterfaceStyle` Light; Android's theme is Light with the page's paper background, and the Android frame's Material colors are the brand's light scheme whatever the system appearance (`FgTheme.kt`).                                                                                                                                                                                                                                                                                                                                                                                       |
| Keyboard             | `@capacitor/keyboard` resizes the iOS WebView above the keyboard (its default `native` mode); Capacitor's SystemBars pads the Android one by the IME inset. `nativeShell.ts` then scrolls the focused field to the middle of what is left. The plugin hides the iOS Prev / Next / Done bar on load with no setting to stop it, so `restoreKeyboardAccessoryBar()` turns it back on at launch.                                                                                                                                                                                                                                                                                                                                                                                          |
| Signed-out start     | A signed-out native `/` redirects to `/login` (`App.tsx`), so the shells open on sign-in rather than the marketing landing page, and `main.tsx` does not hydrate the prerendered landing markup the binary still carries. `PricingGrid` renders nothing natively. In both apps the native intro opens over sign-in (see "The signed-out intro (iOS)" and "(Android)"). See the Guideline 4.2 item under "Review-proofing".                                                                                                                                                                                                                                                                                                                                                             |
| Auth                 | Email/password against our API — no hosted-UI redirect, so no deep-link/custom-scheme handling is needed for login. The refresh token is kept in the device keychain and read back at launch, so the app stays signed in until sign-out (ADR 0034). See "Staying signed in" below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Text size            | iOS: WKWebView ignores Dynamic Type, so `useNativeTextSize` reads the preferred size through `@capacitor/text-zoom` on launch and on every return to the foreground, and applies it as the page's text-size adjustment, every size from the smallest to AX5 (about 312%), with no cap: a layout that clips at a large size is fixed by wrapping or scrolling, never by a smaller size (owner decision, 2026-09-18). From AX1 up `<html data-text-size="large">` switches on the `large-text:` variant (index.css), which stacks side-by-side rows and lets the top bar scroll away. `tests/e2e/largest-text.spec.ts` holds the main screens at 312% in English and Spanish. Android's WebView already applies the system font scale.                                                   |
| Screen readers       | The navigation drawer is announced by name ("Main navigation"), not as an unnamed dialog.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

### The native frame (iOS)

The iOS app is still one WKWebView with one copy of the website's code, but the
frame around it is UIKit: a `UITabBarController` whose five tabs each hold a
`UINavigationController`. The web view moves into whichever screen is showing;
every other screen in a tab's stack keeps a picture of its page, so the system
push, pop and edge-swipe animations slide real content.

Who owns what:

- **The web** owns the route -> tab map, the titles and labels (in the i18n
  catalogs, en and es), and the More list: `frontend/src/config/nativeFrame.ts`.
  `NativeFrameBridge.tsx` (a lazy chunk the website never loads) reports every
  route change and follows every native tap.
- **Swift** owns each tab's back stack and the bars:
  `NativeFrameModel.swift` (plain Swift, no UIKit, so it compiles and runs on
  its own with `swiftc`), `NativeFrameController.swift` (UIKit) and
  `NativeChromePlugin.swift` (the bridge).

The plugin's API, in full:

| Direction     | Name               | Payload                                                                                                                                                                                                                                                                                                                       |
| ------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| web -> native | `configure`        | `{ tabs: [{ id, title, symbol, selectedSymbol, root }], moreTitle, moreSections: [{ title?, items: [{ id, title, symbol?, path?, checked?, destructive? }] }], signOutConfirm: { title, confirm, cancel }, settings: { title, sections } }` (`settings.sections` has the shape of `moreSections`)                             |
| web -> native | `update`           | `{ path, key, title, tab, canGoBack, largeTitle, chrome: 'tabs' or 'none', navigation: 'push', 'replace' or 'pop', rightButton?: { id, symbol, label } }`                                                                                                                                                                     |
| native -> web | `tabSelect`        | `{ tab, path, reselect }`: show `path` (null for More's native list)                                                                                                                                                                                                                                                          |
| native -> web | `back`             | `{ path }`: the back chevron or the edge swipe popped a screen; show `path`                                                                                                                                                                                                                                                   |
| native -> web | `moreSelect`       | `{ id, path? }`: a More row (open `path`; or sign out, or switch household)                                                                                                                                                                                                                                                   |
| native -> web | `rightButton`      | `{ id }`: the navigation bar's trailing button (Plants' "+")                                                                                                                                                                                                                                                                  |
| web -> native | `present`          | `{ token, kind: 'alert' or 'actionSheet', title?, message?, actions: [{ id, title, style: 'default', 'destructive' or 'cancel' }], anchor?: { x, y, width, height } }`, answered `{ id }`: the tapped action, or null for no choice. See "Alerts and action sheets (iOS)"                                                     |
| web -> native | `updatePresented`  | `{ token, title?, message? }`: new words for the alert showing                                                                                                                                                                                                                                                                |
| web -> native | `dismissPresented` | `{ token }`: the web closed it (an alert or a form sheet); it answers no choice                                                                                                                                                                                                                                               |
| web -> native | `presentForm`      | `{ token, title, message?, cancel, submit, fields }`, answered `{ values }` or `{ values: null }` (see "Form sheets")                                                                                                                                                                                                         |
| web -> native | `setBarTools`      | `{ path, menus: [{ id, label, symbol, groups: [{ title?, items: [{ id, label, checked? }] }] }], search: { placeholder, text } or null }`: a screen's own pull-down menus beside the "+" and its search field (Plants' Filter and More menus). Empty `menus` with `search: null` removes them. See `config/nativeBarTools.ts` |
| native -> web | `barMenuSelect`    | `{ path, id }`: an item of those menus was picked (only ids the web sent)                                                                                                                                                                                                                                                     |
| native -> web | `barSearch`        | `{ path, text }`: the bar's search text changed ('' on Cancel)                                                                                                                                                                                                                                                                |

Rules worth knowing before changing it:

- **No bars on sign-in, setup, `/` and the wall display** (`chrome: 'none'`),
  and none before there is a household. Signing out resets every tab.
- **A route with no tab stays in the tab it was opened from**; a route of
  another tab switches to that tab with the tab's root beneath it, so a deep
  link always has a way back. `tests/unit/config/nativeFrame.test.ts` fails on
  any route in `App.tsx` nobody decided about, and holds the field names above
  to the Swift that reads them.
- **The title** is the tab's name on a tab's first screen, otherwise the page's
  h1, otherwise the More row's label, otherwise the page's first h2. When the
  bar shows the h1's words, the h1 is hidden from sight but stays for
  VoiceOver and for the launch screen (`#main-content h1`).
- **Insets.** With the bars there, WebKit reports `env(safe-area-inset-top)`
  and `-bottom` as the full bar heights while the scroll view already insets
  the page by that much, and `position: fixed` already lays out between the
  bars. So inside the frame nothing pads by `env()` top or bottom again
  (`index.css`, the Toaster, the pull-to-refresh indicator, the chat composer).
- **Large titles.** A bar that came up inline stays inline at the top unless
  the page is pulled past its top, which this web view (no bounce, for the
  page's own pull to refresh) never is; the controller does that once, and
  attaches the web view to a tab's screen before UIKit shows it. One scroll
  view is registered with one bar at a time, or the next tab's large title
  never draws.
- **Deep links** arrive through `nativeDeepLinks.ts` with React Router's key
  `"default"` every time, so the model treats a report as the same screen only
  when its key and path both match.
- **Settings is a native list** on the More stack: More's Settings row has the
  path `native:settings`, which Swift opens itself (`TabHistory.pushNativeList`,
  without telling the web), as an inset-grouped list of every section
  (`buildSettingsSections`, from `features/settings/settingsSections.ts`, the
  same list the web page uses). Each row opens that section's web page, titled
  with the section; inside the frame the page draws no section picker or tabs.
  A native list is never replaced by a web report, and back to it sends the
  web nothing.
- **Switches.** The checkbox of a true on/off setting (email, the digests,
  SMS, pest alerts, product analytics, what a plant passport prints) gets `role="switch"` from
  `nativeSwitchRole()` inside the frame, and `index.css` draws it as an iOS
  switch. It is the same checkbox with the same `onChange`, so it writes what
  it wrote before (`NativeSettingsSwitches.test.tsx` compares the app and the
  website). Choices in a form that saves later (a channel's events, an API
  key's scopes) stay checkboxes.
- An app build without the plugin gets the web header and drawer, as before.
  Android has its own frame; see "The native frame (Android)".

### Alerts and action sheets (iOS)

Inside the frame, a web dialog would open between the native bars with the
tab bar still live under its scrim. So the app's confirmations and choices
are Apple's own `UIAlertController`, presented over everything, through
NativeChrome's `present`:

- **Alerts** for every `ConfirmDialog`: remove a member, leave a household and its billing follow-up, delete the account,
  remove a passkey, revoke an API key, a plant tag or the calendar feed,
  regenerate the calendar feed, purge from the trash, move a plant to the
  trash, and "already done, log it anyway?". The one-tap destructive actions
  ask through `useConfirmAction` (`frontend/src/hooks/useConfirmAction.tsx`):
  turn off invite links, clear the location, revoke a sitter link or a
  caretaker seat, cancel a vacation, delete a space, turn off or replace the
  wall display link, disconnect the chat channel, switch the scan PIN off and
  replace a plant tag's code. The confirm button is `.destructive` (red) when
  the dialog is a danger one. A plant's house rule, shown before its task is
  marked done (`CareRuleDialog`), is an alert too, with a plain button.
- **Action sheets** for choices: Remove plant (Archive, I gave it away, the
  passport, It died, then Delete in red, which asks again in a red alert),
  the snooze durations on a plant's task, and who backs up a plant on the
  Coverage card (up to nine people; more keep the web form's list). On iPad they are popovers at the
  button that opened them.

The rule both sides keep: **only a tap on a button that is not the cancel
button is a choice.** Swift answers `{ id: null }` for Cancel, a tap outside,
a swipe, the app going to the background (an alert left up is closed then:
the resume refresh may change what it asked about), the web closing it, or
another one replacing it (`NativePresentModel.swift`, which also refuses a
request without exactly one cancel action). The web accepts an id only if it
names a non-cancel action of the request it sent (`chosenAction` in
`frontend/src/config/nativePresent.ts`), and anything else calls the dialog's
`onClose`, as the web dialog's Cancel, Escape and scrim do.

The dialogs keep their props, so their callers do not change; `ConfirmDialog`,
`CareRuleDialog` and `RemovePlantDialog` render `NativeDialog` (a lazy chunk the website never
downloads) when `hasNativePresent()` is true, which needs the iOS app with the
NativeChrome plugin listing `present`. Everywhere else, the web dialogs render
exactly as before. Forms other than Add care task (Edit plant, Move plants
and the rest) are still web dialogs in the app.

### Form sheets

Add care task is a native form sheet in the app (NativeChrome `presentForm`,
`ios/App/App/NativeFormSheet.swift`): a grouped form in a sheet with a
grabber, medium and large detents, and Cancel and Add in the sheet's own bar.
The web owns the words, the choices and the starting values
(`frontend/src/config/nativeFormSheet.ts`) and saves through the same request
as the web form; Swift only draws the fields and hands the values back.

The rule both sides keep: **only the sheet's own submit button reports
values**, and only with every required field that shows filled in (the
button is disabled until then). Cancel, a swipe down, the web closing it, or
another sheet or alert replacing it answer `{ values: null }`
(`NativeFormSheetModel.swift`, plain Swift that compiles on its own with
`swiftc`), and the web accepts values only if they are exactly what this form
sends (`formSheetValues`); anything else closes the form without writing. A
save the server refuses opens the sheet again with what was entered and the
reason. Unlike an alert, a form sheet is not closed when the app goes to the
background, so nothing typed is lost. An app built before `presentForm`, and
the website, keep the web dialog.

"Ask family" (`features/tasks/AskFamilyDialog.tsx`) and "Report response" in
chat (`features/chat/ReportResponseControl.tsx`) are form sheets by the same
rule. `message` is drawn as an error, and iOS shows no placeholder in a
multiline field, so words the person needs before sending go in the field's
label. If a sheet cannot be shown (`failed` in the answer), both open their
web form instead.

### The signed-out intro (iOS)

A signed-out start in the iOS app (the first launch, a launch after
sign-out, a sign-out) opens on a native intro instead of the bare web
sign-in form (ADR 0035). It is SwiftUI, presented full screen over the web
view by the `NativeIntro` plugin, and the web's sign-in screen is underneath
it the whole time.

- **Pages.** Three story pages ("One plant list for the whole house",
  "Claim it, and nobody waters twice", "Going away? Hand the plants over"),
  then the last page, "Start with your household", with **Create account**
  and **I already have an account**. Swipe or tap Next to move, tap a dot to
  jump, Skip (top right) goes to the last page. A light selection tick plays
  on every page change; a tap on a door plays a light impact.
- **Pictures.** The brand's greenhouse mark, its two plants growing up from
  the threshold, and the empty-state art's greenhouse frame around an SF
  Symbol (a water drop being claimed, a suitcase with a link), redrawn in
  Swift from `public/brand/*.svg` and `components/illustrations`. Body text
  is SF Pro and titles are the system serif: the brand faces are web fonts
  and are not bundled in the binary.
- **Who owns what.** The web owns every word, in the en and es catalogs
  (`auth.intro.*`, plus the sign-up screen's own `auth.createAccount` and the
  brand tagline), built by `config/nativeIntro.ts` and sent with each
  request, so Swift carries no strings of its own. Swift owns the pages,
  paging, motion and haptics, and answers only which door was tapped
  (`{ choice: 'create' | 'signIn' | null }`). The web then opens its own
  sign-up screen, or puts focus in the sign-in form's email field. Nothing in
  sign-in, sign-up, Cognito or the session changes.
- **When.** The whole story once per install, until it is answered or the
  person signs in on this install (`lib/nativeIntroState.ts`, a
  `localStorage` mark iOS deletes with the app). After that, a signed-out
  start shows only the last page. At most once per signed-out stretch: from
  sign-in to sign-up and back does not bring it up again. Not after a
  `?redirect=` link to sign-in or a just-confirmed email, where the person
  already chose to sign in. With registration paused it offers only the
  sign-in door.
- **Accessibility.** Dynamic Type at every size (the page scrolls when it no
  longer fits, and the picture shrinks at the accessibility sizes), VoiceOver
  (titles are headings and get focus on a page change, the dots are one
  adjustable "Page 2 of 4" element, the two-finger escape skips to the last
  page or closes the intro from it), Reduce Motion (nothing moves but the
  system's page swipe), safe areas, and iPad width. The intro is light, like
  the rest of the app: Info.plist pins `UIUserInterfaceStyle` to Light and iOS
  reports that pin through every trait, so the intro's dark palette is unused
  while the pin stays in Info.plist.
- **Fallback.** The web asks for the intro only when the bridge lists
  `NativeIntro` with `present` and `dismiss`. The website and an app build
  without the plugin render the sign-in screen exactly as before, and never
  load the plugin's code.

`tests/e2e/native-intro.spec.ts` plays a signed-out launch, both doors, the
relaunch, a sign-out, Spanish, the no-plugin build and the website with the
shell pretended; `tests/e2e/native-review-hygiene.spec.ts` holds the intro's
words to the store payment rules.

### The signed-out intro (Android)

The Android app shows the same intro, with the same pages, words, doors and
rules (when it shows, from which page, what counts as a choice), drawn in
Jetpack Compose by its own `NativeIntro` plugin (`NativeIntroPlugin.kt`,
`NativeIntroView.kt`, `NativeIntroModel.kt`, a port of the Swift model with
JVM tests in `NativeIntroModelTest.kt`). The web side is shared: `hasNativeIntro()`
accepts Android when the bridge lists the plugin. What differs:

- **Material, not iOS.** A horizontal pager, Skip as a text button, the main
  door as a filled button and the other as an outlined one. Material Symbols
  stand in for the SF Symbols in the pictures (a water drop, a suitcase, a
  check and a link). Titles are the system serif.
- **Back.** Android back goes to the previous page; on the first page shown
  (the only page, after a sign-out) it closes the intro with no choice, onto
  the sign-in form. It never leaves the app while the intro is up.
- **Over the frame.** The intro covers the whole window, the native frame
  included, and everything under it is hidden from TalkBack until it closes.
  The status bar icons are dark on its Paper background.
- **Accessibility.** Text follows the system font scale (the page scrolls
  and the picture shrinks at large sizes), titles are headings and each page
  is a pane TalkBack announces, the dots are one adjustable "Page 2 of 4"
  element, and with Remove animations on nothing slides or grows. A tick
  plays on every page change and a confirm on a door.
- **Light only**, like the rest of the Android app (`FgTheme.kt`).
- **Reinstall.** The "seen" mark is in `localStorage`; on Android, Auto
  Backup (`allowBackup`) can restore it with the app's data, and then a
  reinstall opens on the last page instead of the story.

### The native frame (Android)

The Android app has the same frame as the iOS app, drawn with Material 3 in
Jetpack Compose instead of UIKit, behind the same `NativeChrome` plugin
(`NativeChromePlugin.kt`): the same methods, payloads and events, so every
word, route, tab and menu still comes from the web (`config/nativeFrame.ts`
and friends), and `lib/platform.ts` turns the frame on only when the bridge
lists the plugin. An Android build without it keeps the web's header and
drawer.

- **Layout.** `NativeFrameController.kt` replaces Capacitor's layout with a
  column: a top app bar, the web view, and a navigation bar, plus a layer over
  the web view for the More and Settings lists. The web view does not move
  between screens (Android's bars do not slide whole screens); the page
  changes under Material's motion: fade through between tabs, a short slide
  forward and back within one, none when animations are off.
- **Back stacks.** `NativeFrameModel.kt` is a line-for-line port of
  `NativeFrameModel.swift`, so a route opens in the same tab with the same way
  back on both platforms (`NativeFrameModelTest.kt`).
- **Back.** Android back, the back gesture and the top bar's arrow go back
  down the tab's stack; on another tab's first screen, to Home; on Home's
  first screen, out of the app with the system's predictive back animation.
  On sign-in and setup (no bars), back walks the web view's own history under
  the rule of iOS's `BackSwipePolicy` (`BackPolicy.kt`). The web's handler
  (`nativeBackButtonHandler.ts`) still closes an open web dialog, menu or
  drawer first: its `@capacitor/app` callback is registered after the frame's,
  and is on only while something is open. Within the app, a back gesture
  moves the page a little as it is drawn (predictive back).
- **Insets.** With the bars there, the web view gets no top or bottom system
  bar insets, so `env(safe-area-inset-*)` reads 0 there; the bars take the
  status bar and the gesture bar. Without them, the page is edge to edge as
  before.
- **Theme.** A Material 3 color scheme from the brand palette
  (`FgTheme.kt`, `docs/brand.md`), light only, not the wallpaper's dynamic
  colors. Icons are Material Symbols standing in for the SF Symbols the web
  names (`NativeFrameIcons.kt`; `BackPolicyAndContractTest.kt` fails on a
  symbol with no counterpart). Switches in the frame draw as Material 3
  switches (`index.css`).
- **Accessibility.** Every bar control has a label from the web or AndroidX's
  own localized descriptions (Navigate up, Search, Clear query); titles and
  list headers are headings; the More and Settings lists hide the page under
  them from TalkBack; the stepper in a form sheet is one adjustable control.
  Text follows the system font scale.
- **Alerts, sheets and forms** keep iOS's rules: only a tap on a button that
  is not the cancel button is a choice, only the form's own submit with every
  shown required field filled reports values, and nothing answers twice
  (`NativeSheetsModel.kt`, `NativeSheetsModelTest.kt`).

### Ratings (iOS)

The iOS app asks for an App Store rating with Apple's own sheet, and only
after something went well (ADR 0036). The owner, 2026-10-12: ask "at a good
moment", plus a "Rate" row, with no incentives and no sentiment pre-filter
(App Review Guideline 5.6.1).

- **When it asks.** `noteCareDone()` (`frontend/src/services/nativeReview.ts`)
  runs next to the success haptic when the server accepts a care task marked
  done: on the task list and plant pages, on Today across homes, and from a
  notification's Done button. The rules are in
  `frontend/src/lib/reviewPromptState.ts`: three completions since the last
  ask (or since install), not in the launch that recorded the first of
  them, never on a sign-in or setup screen, once per app version
  (`App.getInfo().version`) and at least 120 days apart. The sheet is asked
  for 1.5 seconds after the success toast, and only if the page is still
  visible and still allowed. Guest pages (sitter, caretaker, wall display,
  plant tag) never count.
- **Apple decides the rest.** `NativeReviewPlugin.swift` hands the request to
  StoreKit (`AppStore.requestReview(in:)`, iOS 16 and later;
  `SKStoreReviewController` on iOS 15) on the active scene. StoreKit shows
  the sheet at most three times in 365 days, never in TestFlight, and never
  to someone who turned off In-App Ratings and Reviews. With no scene in the
  foreground the plugin answers `requested: false` and nothing is recorded,
  so the next completion may try again.
- **Nobody is screened or rewarded.** There is no "Do you like the app?"
  question before the sheet, and nothing is offered for a rating.
- **The Rate row.** Settings → About shows "Rate Family Greenhouse" in the
  iOS app only. It is a plain link to
  `https://apps.apple.com/app/id6812185914?action=write-review`; the shell
  hands any outside link to iOS, which opens the App Store app on the
  review form. Android and the website do not show it.
- **Gated on the plugin header.** `hasNativeReview()` is true only on iOS
  when `Capacitor.PluginHeaders` lists `NativeReview` with `requestReview`
  (and `App` with `getInfo`), so a build without the plugin and the website
  record nothing and load nothing. The state is one `localStorage`
  key, `fg.reviewPrompt`, which iOS deletes with the app.

### Ratings (Android)

The Android app asks at the same moments, by the same rules and the same
`localStorage` state (`hasNativeReview()` accepts Android when the bridge
lists the plugin). The ask goes to Google Play's In-App Review API
(`com.google.android.play:review`) through `review/NativeReviewPlugin.kt`,
which answers the same `{ requested }`.

- **Play decides the rest.** Play keeps its own quota, shows nothing to an
  app that was not installed from Play (a sideloaded or emulator build), and
  never says whether the person rated. The plugin answers `requested: true`
  only when Play started its flow; when the app is not in the foreground or
  Play cannot start one, it answers `false`, nothing is recorded, and the
  next completion may try again.
- **The Rate row** in Settings → About opens the Google Play listing
  (`https://play.google.com/store/apps/details?id=net.familygreenhouse.app`),
  which Play opens in the Play Store app, with the hint "Opens Google Play,
  where you can leave a rating or review." It points at a listing that exists
  only once the first build is uploaded to Play.

### Fresh data, offline and unreachable

A phone app is resumed far more often than it is launched, and
`refetchOnWindowFocus` is off app-wide, so the shells used to show whatever
was loaded last as if it were current. Three things now keep the screen
honest about its age:

- **Resume.** Back from the background after a minute or more, the app
  refetches every query on screen (`useNativeResumeRefresh`, through
  `@capacitor/app`'s `appStateChange`).
- **Pull to refresh.** At the top of any signed-in screen except the chat
  composer, pulling down refetches what is on screen (`PullToRefresh.tsx`).
  Capacitor turns the WebView's bounce off, so the shells had no refresh
  gesture of their own. A status region announces "Refreshing" and
  "Updated". Screen reader users get the same result from the resume refresh
  and the notice's Try again button.
- **Offline or unreachable.** `ConnectionNotice` (every signed-in screen)
  says when the app is offline, or online but getting no answer from the
  API, which covers captive portals, dead zones and an API outage. It says
  when the screen was last updated and what happens to a change made now:
  offline, TanStack Query holds the mutation and sends it on reconnect while
  the app stays open; unreachable, it fails and says so. Any answer from the
  server, error statuses included, counts as reachable
  (`services/connectionStatus.ts`).

The notice shows on the website too. The resume refresh and pull to refresh
are native only.

### Staying signed in

A WebView drops `sessionStorage` whenever the app process ends (a force quit,
a reboot, iOS reclaiming memory), and `sessionStorage` is where the website
keeps the refresh token unless "Keep me signed in" is ticked. So every cold
start of the app more than an hour after the last one, when the ID token had
expired, began on the sign-in screen (ADR 0034). Inside the shells:

- **The refresh token lives in the device keychain** (iOS keychain, Android
  Keystore), through `@aparajita/capacitor-secure-storage`, and in no web
  storage (`services/sessionVault.ts`). The item is readable only after the
  device's first unlock, is in no backup, and is not synced. The user and the
  short-lived tokens stay in `localStorage`, so the first render already
  knows the person is signed in and shows the loading state, never the
  sign-in screen, while the keychain is read.
- **A launch reads the keychain before judging the session**
  (`authStore.verifySession`), and the api interceptor waits for the same
  read before deciding there is nothing to refresh with. A known-expired ID
  token goes straight to the refresh (`lib/jwtExpiry.ts`); an offline launch
  keeps the session, as before.
- **Sign-out removes the item.** A refused refresh is a full sign-out. A
  reinstall is a fresh start: with no session in `localStorage`, a token the
  keychain kept through the reinstall is dropped, not used.
- **The sign-in screen does not ask.** Instead of the website's checkbox it
  says "This device stays signed in until you sign out." The website keeps
  its opt-in.
- **Only when the bridge lists the plugin.** `sessionVaultAvailable()` reads
  `Capacitor.PluginHeaders` for `SecureStorage`, the way the native frame is
  detected. A shell without it (an app build that does not register the
  plugin, or a test that pretends the shell without it) keeps the website's
  storage model and checkbox exactly; the plugin's JavaScript is never
  loaded without its native half (driven that way, its first read is an
  endless chain of promise callbacks and the page stops answering; measured
  2026-10-09, ADR 0034).
- **The Cognito client's refresh-token validity is 365 days** (was 30). It is
  fixed at sign-in and not extended on use, so a phone signs in again once a
  year.

To check on a device: sign in, force quit, reopen (signed in, no sign-in
flash); reboot the phone, reopen (same); wait past an hour, reopen (same,
with one silent refresh); sign out, reopen (sign-in screen).
`tests/e2e/native-stays-signed-in.spec.ts` plays the same sequence with the
shell pretended.

## Store payment rules (read before touching billing UI)

Subscriptions here are "digital goods", so both stores forbid selling them in
the app through Stripe:

- **Apple (Guideline 3.1.1):** no buttons, external links, or calls to action
  that direct users to a purchase mechanism other than In-App Purchase. This
  is why the native billing screen shows a neutral "Plan changes aren't
  available in the app." with **no URL** (one sentence for a household whose
  payment is failing is the exception; see below). Adding a "subscribe on our
  website" link is a rejection in every storefront but the United States.
  The United States storefront no longer needs an entitlement for links or
  buttons (App Review Guidelines 3.1.1(a) and 3.1.3, since 2025-05-01), but
  this app does not use that: see `docs/APP-STORE.md`, "Availability and the
  payment position".
- **Google Play (Payments policy):** same principle with Play Billing.

Options if in-app purchasing is ever wanted: implement StoreKit/Play Billing
(RevenueCat is the usual cross-store glue and can reconcile with Stripe), or
keep the current free companion model where the app honors an existing account
entitlement without directing users to a purchase flow.

**There is no plans page in the apps (owner decision 2026-10-02).** Inside
the shells `/pricing` and `/gift` redirect to Settings → Plan status
(`PricingPage.tsx`, `GiftLandingPage.tsx`), which shows the household's plan
and its limits and nothing else: no prices, no "on the web" wording, no gift
link, no purchase path. The public footer and header drop their Plans and
Gift links there (`Footer.tsx`, `SiteHeader.tsx`), and the in-app "See plans"
links on locked features (plant tags, auto-handoff, double-care, sitter
links) and the Today page's "Upgrade … to Greenhouse" give way to the same
neutral "Plan changes aren't available in the app." Web prices and billing
help are not rendered inside the shells.
`frontend/tests/unit/features/NativeReviewHygiene.test.tsx` and
`frontend/tests/e2e/native-review-hygiene.spec.ts` hold each of these from
both sides: absent in the app, unchanged on the website.

**The locked-feature card is gated too (#804).** `LockedFeature`
(`frontend/src/components/LockedFeature.tsx`) renders on `/chat`
(`feature="chat"`), on the trip-sitter offer (`away_kit`) and in API key
settings (`api_keys`) — the first screen a reviewer on a free-tier store
build reaches after reading about the chat assistant. It used to show a
subscription price ("Included with Garden — $4.99 a month"), a **Change plan**
button and **"Ask <admin> to upgrade"** inside the shells. It now checks
`isNativeApp()`: native shows what the feature is and the same neutral
"Plan changes aren't available in the app." as the billing screen, with no
price and no ask; the web keeps the full card.
`frontend/tests/unit/components/LockedFeature.test.tsx` ("inside the native
(Capacitor) shells") holds it.

**Nothing points outside the app any more.** A household whose payment is
failing used to see, on the read-only billing screen, "Open Family Greenhouse
in a web browser to update the card." (#767). It was an instruction to pay
somewhere other than In-App Purchase, and it was cut on 2026-10-02 (owner
decision): the apps now show the payment-failed notice and the neutral
"Plan changes aren't available in the app." Do not bring that pattern back
onto any surface.

**The 2026-10-04 sweep (US-only availability, ship as built).** With the
decision to ship without In-App Purchase on the United States storefront
(`docs/APP-STORE.md`, "Availability and the payment position"), every other
route a price or a purchase prompt could take into the app was closed:

- `/changelog` (reachable from Help) leaves out its two billing entries,
  "Paid plans are open" (prices and "can now be bought on the web", with a
  link to the plans) and "A cancelled plan now says it is cancelled", via
  `webOnly` on the entry (`ChangelogPage.tsx`).
- Analytics drops its "See plans" link under the free plan's history-window
  note (`AnalyticsPage.tsx`).
- The no-card trial notice drops "Choosing a paid plan replaces this trial
  with a subscription, which goes through checkout and needs a card." on
  Plan status, and its dashboard link reads "View plan status"
  (`NoCardTrialNotice.tsx`).
- Archive restore's plan-limit refusals say what happened without "until
  you upgrade" / "Upgrade, then restore again" (`overLimitInApp`,
  `stoppedAtLimitInApp` in both catalogs).
- The server's 402 plan refusals end with "Upgrade to …", "Buy a top-up
  pack …", "Choose a paid plan …" or ", or upgrade to …". Inside the shells
  `getErrorMessage` (`services/api.ts`) drops those sentences and clauses and
  keeps the rest ("Your Seedling plan allows 1 live sitter link at a time.
  Revoke one to create another."); with nothing left, it shows "Plan changes
  aren't available in the app."

Each has a test from both sides (in the app: absent; on the website:
unchanged). The Terms page (legal text, owner decision) is the one exception.
While website sales are paused it says "New paid plans and identification packs
are not sold on our website right now; anything already bought there continues
on these terms. On iPhone, paid plans are available through Apple In-App
Purchase." App builds up to 5502 carry the Terms from before the pause: "Paid
plans are available on our website and, on iPhone, through Apple In-App
Purchase." Both go on: "Purchases made through Apple are billed and managed by
Apple under Apple's terms."

## In-App Purchase (ADR 0041)

The owner chose Apple In-App Purchase for the iPhone app on 2026-10-24. It is
built and **off by default**: every rule in "Store payment rules" above still
holds for a build without the switch below, which is every build until the
owner steps are done. Google Play Billing is not built.

**Three switches, all off by default.**

1. Server: `APP_STORE_BILLING_ENABLED` must be exactly `"1"` (Terraform
   `app_store_billing_enabled`) and payments must be available. Otherwise the
   three `/billing/app-store/*` routes answer 404.
2. Build: `VITE_APP_STORE_PURCHASES=true` in the local
   `.env.mobile.production`. The template keeps it `false`, and
   `scripts/validate-store-release.mjs` fails a template that does not.
3. Binary: the iOS app registers `NativePurchases`
   (`ios/App/App/NativePurchasesPlugin.swift`, StoreKit 2, in the app target
   like NativeReview). The web reads it from the bridge's plugin headers.

**With all three on.** Settings → Plan shows the App Store card
(`features/billing/AppStorePlans.tsx`): Garden and Greenhouse at StoreKit's
own `displayPrice`, Apple's purchase sheet, Restore purchases, Apple's Manage
Subscriptions sheet, the auto-renewal terms and links to the Terms of Use and
Privacy Policy (Guideline 3.1.2). The neutral "Plan changes aren't available in
the app." line gives way to it. `LockedFeature` names the plan (no price) and
sends an admin to Settings → Plan; a member reads "A household admin can change
the plan in Settings." The catalog's prices are still never rendered in the
app, and nothing in it names the website or Stripe. A household that already
pays another way sees "This household already has a paid plan." and no buttons.

**How a purchase flows.** The app asks `POST /billing/app-store/purchase-intent`
(admin only), which refuses a second way to pay for the same home and returns
the product id and the household's `appAccountToken`. StoreKit's sheet stamps
that token into the transaction. The app posts the signed transaction to
`POST /billing/app-store/transactions`, and finishes it only after the server
answered. At launch, and on every `Transaction.updates` event, the app posts
what StoreKit holds (`hooks/useAppStoreTransactionSync.ts`). Apple's App Store
Server Notifications v2 reach `POST /billing/app-store/notifications`. The
server verifies every JWS against Apple Root CA G3 before reading it. ADR 0041
has the entitlement and double-billing rules.

**Testing locally.** `ios/App/App/FamilyGreenhouse.storekit` is a StoreKit
configuration with both products. In Xcode, Product → Scheme → Edit Scheme →
Run → Options → StoreKit Configuration, pick it; purchases then run against
Xcode's local store with no App Store Connect setup. Transactions from it are
signed by Xcode, not Apple, so the server refuses them (by design); the local
store exercises the sheet, Restore purchases, Ask to Buy, refunds and renewals
on the app side. End-to-end server verification needs Sandbox: a TestFlight
build, or a Sandbox Apple Account on a device, against an environment with the
server switch on and Sandbox accepted. Staging always accepts Sandbox.
Production accepts it only while `app_store_environments` is
`"Production,Sandbox"` in its tfvars (ADR 0045); at any other time a Sandbox
purchase against production is ignored and the app reports that the purchase
didn't finish.

**Known simulator bug.** On the iOS 26.5 simulator, StoreKit Testing purchases
can fail with `SKInternalErrorDomain Code=3`. It is Apple's bug, not this
code's; the app reports "The purchase didn't finish." Test purchases on a
device or in Sandbox instead.

**Before submitting a build with purchases on**, also: the Terms page, which
is shown inside the app, now names Apple In-App Purchase in the owner's
wording, and that release must be deployed first so the page the reviewer
opens already says it; the App Review notes should say how to reach Settings → Plan with the reviewer
account. The owner steps for App Store Connect are kept outside the repository.

## Push notifications

**On for iOS, off for Android.** The steps, the secret names, and the device
checklist are in [`docs/native-push-setup.md`](native-push-setup.md). There
are two switches, both off by default:

- **Deployment:** Terraform `native_push_enabled` (`NATIVE_PUSH_ENABLED` on the
  Lambdas). While it is off, no device push is sent, and the notification
  preferences report `devicePush: {ios: false, android: false}`, so the apps
  show no opt-in and no Settings row, whatever credentials exist.
- **Store build:** `VITE_NATIVE_PUSH_ENABLED` in the local
  `.env.mobile.production` turns push on for iOS. Android needs
  `VITE_NATIVE_PUSH_ANDROID_ENABLED` as well: one web bundle goes into both
  shells, and while the Android switch is `false` an Android shell never loads
  the push plugin, so an iOS-only push build needs no `google-services.json`.
  The committed template must say `false` for both
  (`scripts/validate-store-release.mjs` enforces that). A `--production` build
  that sets the Android switch `true` must carry `google-services.json` for
  the Android package, and every mode requires the committed iOS
  `aps-environment` entitlement.

**Delivery.** iOS goes to APNs directly (`backend/src/services/apnsNotifier.ts`,
HTTP/2 with a `.p8` provider token). Android goes through FCM HTTP v1
(`services/fcmNotifier.ts`). They differ because the Capacitor plugin hands
the iOS app a raw APNs token, and FCM can't send to that without the Firebase
iOS SDK in the app, so the earlier "upload the APNs key to Firebase" plan
would have failed every iOS send. Both run under the `browser` channel of
`notifier.sendToUser`, so quiet hours and the reminder rules (daily slot,
per-channel lease) apply unchanged. A reminder sets the app-icon badge to the
number of tasks it names. The app clears it when opened.

**What a reminder says, and what a tap does.** A reminder about one task
reads "Water the Monstera" ("Monstera necesita riego") with when it is due
and what to do next; several tasks get a count and the first two plant names.
The words are composed in `backend/src/services/reminderCopy.ts` and the
rules are in `docs/notifications.md` ("What a push notification says").
Tapping a one-task reminder opens that plant's page at its Care Tasks
(`/plants/{id}?task={taskId}#care`); several open `/tasks?filter=due`. Both
are claimed routes (see "Deep links"), so the app opens either way.

**Done and Snooze from the notification (iOS).** A one-task reminder also
carries two buttons, **Done** and **Snooze until tomorrow**, shown on a
long-press or a pull-down. `AppDelegate.swift` registers the
`FG_TASK_REMINDER` category with those two actions at every launch, and the
backend sets `aps.category` to it on a one-task reminder only. A chosen button
reaches `nativePush.ts` as `pushNotificationActionPerformed` with `actionId`
"done" or "snooze", which posts to the task's own complete or snooze endpoint
with the stored session and the occurrence the reminder was about, so a
repeat, a tap from two devices, or a tap after someone else did it is a no-op
on the server. The buttons do not open the app: iOS starts it in the
background for the request, and the Capacitor plugin retains the event until
the web layer is listening, so an app that was not running acts at its next
launch at the latest. After a Done or Snooze the notification and the icon
count are cleared. Android shows no buttons (the system renders FCM
notifications, and buttons need a native builder the shell does not have);
the ids ride in `data` for a later handler, and a tap opens the plant. The
device checks are steps 3 to 8 of the setup doc.

**When permission is asked.** Only after a tap: the opt-in card on the Tasks
page (`NativePushPrompt`), shown when there's care on the list and the OS
hasn't been asked yet, or **This device → Turn on** in Settings →
Notifications. Never at launch. "Not now" holds for 30 days. If the OS
already said no, the app explains where to turn it back on rather than
offering a button that can't work. Badges follow the same permission.

**Device-token lifecycle.** A token is one account's at a time. Registering
it removes any other account's row for it. It's deleted when the person turns
notifications off on that phone, signs out on it (a public
`POST /notifications/devices/release`, keyed by the token, so it works after
a refused refresh), leaves the household it was registered under, or deletes
the account, and when APNs or FCM reports it dead. The full table is in
`docs/notifications.md`.

**Verified end to end on iOS, 2026-10-09.** `native_push_enabled` was set to
`true` in production on 2026-10-05, before the setup doc's step 8 device
checks, because no public build existed to be affected: only the owner's
TestFlight build could register a device. Step 8 then passed against
production on an iPhone running build 4001, the first build made with
`VITE_NATIVE_PUSH_ENABLED=true`: the opt-in row and the Tasks card, the
one-time permission prompt, a reminder delivered as a push with the badge,
and quiet hours honored. The App Store listing says so from 0.40.0; name push
in review notes only for a build made with the switch. Android is unverified
and off.

## Store submission checklist

### One-time setup

- [x] **Apple Developer Program** — $99/year, <https://developer.apple.com>.
      Enrolled and approved; Team ID `6X5YH93QNM`. The Enrollment ID shown
      while the application was pending is a different number of the same
      shape — see "The iOS association file".
- [ ] **Google Play Console** — $25 one-time, <https://play.google.com/console>.
      New personal accounts must run a closed test (≥12 testers for 14 days)
      before production access is granted — start this early.
- [x] App icons and launch screens: branded iOS/Android assets are generated
      from the greenhouse mark by `frontend/scripts/render-brand-assets.sh`.
- [x] Google Play 1024×500 feature graphic and both store icons in
      `store-assets/`.
- [x] Review-safe screenshots for 6.9" iPhone, 13" iPad, and Android phone.
      Regenerate the iPhone set from the iOS app itself with
      `npm run store:screenshots:ios --workspace frontend`, and the iPad and
      Android sets with `npm run store:screenshots --workspace frontend`.

### Every submission

- [ ] Bump the native version numbers (`versionCode`/`versionName` in
      `android/app/build.gradle`; `MARKETING_VERSION`/`CURRENT_PROJECT_VERSION`
      in Xcode) — keep them in step with `package.json`.
- [ ] Run `npm run mobile:release -- frontend/.env.mobile.production`; verify
      login, account deletion, plant/task CRUD, photo uploads, and AI reporting
      on physical devices.
- [ ] **Android:** Android Studio → Build → Generate Signed App Bundle (.aab),
      upload to a Play testing track, roll out.
- [ ] **iOS:** Xcode → Product → Archive → distribute to TestFlight, then
      submit for review.

### Review-proofing (first submission especially)

- [ ] Privacy policy (`/legal/privacy`), support (`/support`), and account
      deletion (`/account-deletion`) URLs filled in on both store listings.
- [ ] Apple "App Privacy" + Play "Data safety" forms: declare account data
      (email, name), phone number (optional, SMS reminders), photos users
      upload (Photos or Videos, App Functionality, linked to the user, not
      tracking; the app removes their location and camera metadata on the
      device before upload, and camera and photo-library access happen only
      when the user taps to add a photo, so there is no Precise or Coarse
      Location collected from photos), and the analytics rails as they actually ship — product
      interaction keyed to the account id and performance data under the
      Analytics purpose, and crash data (sanitized error summaries from
      `frontendTelemetry.ts`, not linked) under App Functionality — matching
      `ios/App/App/PrivacyInfo.xcprivacy` entry for entry (`docs/APP-STORE.md`
      §2 has the full table). Sentry only if a DSN is configured for the store build.
      See the privacy manifest item in `docs/mobile-release-checklist.md`.
- [ ] **Account deletion** is reachable at `/account` even before household
      setup; point reviewers at Account & data → Delete my account.
- [ ] Apple Guideline 4.2 (minimum functionality): wrapped web apps get extra
      scrutiny, so the argument is built from what a reviewer can see that
      mobile Safari does not do, and nothing else. Name only what is true of
      the build being submitted, and check each item on a device running that
      build first.
  - **The first screen is the app, not the website.** Signed out, the shells
    open on sign-in (`App.tsx` sends a native `/` to `/login`). Up to and
    including 0.36.0 they opened on the marketing landing page, which is the
    screen a reviewer sees before typing the demo credentials. That page had
    its header under the status bar and Dynamic Island, a browser-window
    mockup captioned "familygreenhouse.net", and the live plan catalog with
    prices, plan buttons and trial terms. The prices are a 3.1.1 problem on
    their own; `PricingGrid` now renders nothing inside the shells in case
    another page embeds it later.
  - **Links open the app.** iOS Universal Links are wired (#803; "Deep links"
    above). With a build that carries them, tapping a familygreenhouse.net
    link from one of the app's emails (an invite, a sitter link, a task
    reminder) opens the native app instead of Safari. It doesn't help 0.34.0,
    which predates it. Android App Links are wired too, but verify only once
    the Play signing-certificate fingerprints are committed and
    `assetlinks.json` is live; until then do not claim them for Android.
  - **Everything in "Native capabilities" above.** The validator checks that
    table against the installed plugins and both native projects, so it is
    the list to write review notes from. Keep adding to it as native
    behavior lands. A row that isn't in the table isn't in the app.
  - **Photos come from the native camera and photo picker.** On a plant's
    page and on Add plant, the build shows Take photo and Choose photo, which
    open the system camera and the system photo picker (see "Photos" above).
    Mobile Safari only offers a file input.
  - **What is not an argument.** Opening offline is what a bundled web app
    does anyway, so it doesn't count as a feature. Push is an argument only for a build
    made with `VITE_NATIVE_PUSH_ENABLED=true` (4001 onward, verified on an
    iPhone on 2026-10-09; see "Push notifications" above); a build made
    without it shows no push UI, and
    [#469](https://github.com/ChelseaKR/family-greenhouse/issues/469) is the
    record of what claiming it too early costs.

  A 4.2 rejection is a multi-week loop. Talk to review, don't resubmit
  blind.

- [ ] Demo credentials for a seeded household in the review notes (both
      stores log into the app during review).

## Local development against the shells

```bash
# Terminal 1: mock API
npm run dev --workspace backend   # local-server on :4000

# Terminal 2: web build served to the emulator with live reload
cd frontend
npx cap run android -l --external   # or: npx cap run ios -l --external
```

`--external` binds Vite to the LAN so the device/emulator can reach it; the
Android emulator reaches the host's localhost API at `10.0.2.2:4000`, so set
`VITE_API_URL=http://10.0.2.2:4000` for that flow.
