# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project uses [Semantic Versioning](https://semver.org/) once it
reaches 1.0.0 (pre-1.0: minor bumps may include breaking changes — see
`docs/RESPONSIBLE-TECH-AUDITS.md` for the REL-05 pre-1.0 policy statement).

> **Note on history:** this file was introduced 2026-07-05 with the
> `v0.13.1` release. Entries for `v0.2.0`–`v0.12.3` were backfilled on
> 2026-07-16 from `git log`, dated by tag date — best-effort summaries of
> each release's main changes, not exhaustive commit lists (see
> `git log <prev>..<tag>` for those). Every release from `v0.13.1` forward
> gets a dated entry as part of the release PR.

## [Unreleased]

### Added

- **The website is ready to point iPhone visitors to the App Store, switched
  off until the app is out.** Public pages get Apple's Smart App Banner tag and
  a footer link once `WEB_APP_STORE_ID` in `frontend/src/config/site.ts` is
  set. Private and tokenized pages, `/gift` and the apps never get either.

### Changed

- **No second sign-in after confirming your email.** Once the 6-digit code
  is accepted, the same tab that signed up is signed in and goes straight to
  setting up a home (or to the invite it came from). The password is held in
  that page's memory only, for at most 30 minutes, and used once; it is never
  written to storage. A code entered after a reload, in another tab or from
  the reminder email still goes to the sign-in page as before.
  `frontend/src/features/auth/signUpHandoff.ts`.

## [0.55.3] - 2026-12-30

**The website stops selling new paid plans, gifts and identification packs.**
Plans already bought continue. The Terms of Service changed and the Privacy
Policy did not. Three functions get one new setting.

### Changed

- The website stops selling new paid plans, gifts and identification packs
  (#1266). Existing subscriptions, the billing portal, gift codes already bought and
  Apple In-App Purchase are not affected. The switch is `webSalesPaused` in
  `commercial-status.json`; `docs/COMMERCIAL-STATUS.md` lists the steps to
  reopen.
- The home, pricing, gift and plan settings pages show a short notice in English
  and Spanish instead of prices and buy buttons. Signed-in pages no longer link
  to plans nobody can buy.
- While the switch is on, `GET /billing/plans` reports `webSalesPaused: true`, the
  three checkout routes answer 503, and abandoned-checkout emails stop. Terraform
  passes the switch to three functions as `WEB_SALES_PAUSED`.
- Members do not see the button that asks an admin to upgrade while it is on.
  Production already refused that request with sales open, and will again after
  reopening.
- The Terms of Service say that new paid plans and identification packs are not
  sold on the website right now. Two more sentences, about plans and packs, now
  stay true whether or not they are for sale. `/llms.txt` and the pricing page's
  search data list no paid price.
- The What's new page has a dated entry about the pause. The docs now say that
  rolling back to 0.55.2 or earlier turns website sales back on.
- The import and plant-label pages no longer suggest moving up a plan when a
  limit is reached. That wording does not come back with website sales.

### Fixed

- **An unfinished plan checkout is emailed about only once.** The record of the
  email expired after 30 days, and the same checkout could then be emailed
  again. A checkout older than 7 days is now left alone.

## [0.55.2] - 2026-12-22

**The problems found while getting the iPhone app ready for App Review are
fixed.** No infrastructure, Terms or Privacy text changed. Some sign-in errors
now carry a clearer reason.

### Changed

- **Species suggestions on iPhone and iPad are a list in the page.** The
  system menu froze the page while someone typed and could swallow taps.
- **The chat closes the keyboard after a question is sent on phones,** and an
  answer opens at its start instead of its end.
- **An Apple subscription can move to a new household when the one it belonged
  to was deleted.** Before, that person could not use it again.

### Fixed

- **Chat answers held back by the safety check get one rewrite,** checked by
  the same guard, before the "couldn't answer" message shows.
- **Bold text and lists in chat answers display properly.**
- **The chat page can no longer slide up and leave a gap above the keyboard**
  in the iPhone app.
- **Closing the app before entering the emailed code no longer strands a new
  account.** Signing in opens the code screen again.
- **Too many tries, or confirming twice, says so** instead of "Internal Server
  Error".
- **A second new account on the same phone gets the welcome steps.**
- **Changing a name or password works after the app has been open for an
  hour.**
- **Plan status names a plan bought in the iPhone app,** says so when a payment
  went through but the plan isn't on yet, and offers to try again when prices
  don't load.
- **Claims, asks and skips made offline say nothing was saved,** and tasks move
  to the right day when the date changes.
- **Switching households clears the last one's invite and sitter links,** and
  joining a second household opens it.
- **Typing in the plant and task edit forms survives a refresh,** and the forms
  say why they won't save.
- **The photo timeline shows on phones,** and the leaf check accepts detailed
  photos.
- **Plant search ignores stray spaces,** and plant page dates follow the app's
  language.

## [0.55.1] - 2026-12-22

**The iPhone app uses Apple's own controls in more places, and what was broken
in the 0.55.0 build is fixed.** No API, stored data, infrastructure, Terms or
Privacy text changed.

### Changed

- **Setup, the first plant and the first invite are full screens with lists in
  the iPhone app,** instead of web cards.
- **More native alerts, menus and forms in the app:** house rules, backup
  helpers, asking family and reporting a chat answer.
- **New invite, sitter, caretaker and cutting links open the share sheet right
  away in the app.** The link stays on the page.
- **Eleven one-tap actions that could not be undone now ask first,** in the app
  and on the website, such as revoking a sitter link or deleting a space.
- **Four settings messages no longer say "browser",** since the app shows them
  too.

### Fixed

- **Swipes and long presses act on the row you touch in the iPhone app.** They
  acted on a row lower down the list.
- **Tapping a field no longer zooms the iPhone app in.** With the iPhone's text
  size below the default, a field's text is under 16px, and iOS zoomed the page
  in when it was tapped. The page was cut off at both sides, the zoom could
  stay on the next page, and pinching is off in the app. The app now turns that
  zoom off. The text size setting still applies, and the website is unchanged.
- **"Download my data" works in the iPhone app.** It did nothing; it now opens
  the share sheet with the files.
- **Sign-in and "Set up your household" show their titles in the app.** They
  were hidden as if the navigation bar were showing them, but those pages have
  no bar.
- **The account page opened from setup has a way back in the app,** and no
  longer sits under the clock.
- **The privacy link in Settings opens the privacy page.** It went to a page
  that does not exist.
- **Date and time boxes fit their card on iPhones,** in the app and in Safari.
- **The setup and join pages have a margin on phones.** Their cards touched the
  edges of the screen.
- **A revoked sitter or caretaker link is no longer still shown as ready to
  share.**
- **Swipe colors no longer show behind the "asked the family" note.**

## [0.55.0] - 2026-12-21

**The release for the iPhone app's App Store submission: age assurance, the
pricing FAQ that says the iPhone app sells plans, Spanish declared in the
iPhone bundle, and production accepting App Store Sandbox purchases for the
review. Also: no member cap on the free plan, a Home Assistant integration
with read-only API keys on Garden, offline task completions, a warning before
a sitter link ends, and American English across the English site.** The Terms
and the Privacy policy changed; one API route was added; production
infrastructure changes one setting.

<!-- internal: #1191 #1193 #1194 #1196 #1197 #1198 #1199 #1201 #1207 #1230 #1231 #1238 (dependency bumps, no user-facing change); #1223 #1226 (docs); #1228 (test) -->

### Added

- **App-store age assurance (Texas, and California, Alabama, Utah and
  Louisiana in 2027).** On iOS 26.2 and later the iPhone app asks Apple's
  Declared Age Range for the person's age range once per launch, only when
  Apple says a law covers them, and holds it in memory only. A store-reported
  age under 13 stops sign-up, sign-in and invitations in the app and signs
  the device out; a missing or declined signal changes nothing and is never
  read as an adult. A parent's withdrawal of consent through Apple
  (`RESCIND_CONSENT`) ends that account's access to every household. The
  Terms say only an adult may start a paid plan, and the privacy policy
  describes the age range and the app-download record kept for a minor.
  Policy values in `frontend/src/config/ageAssurance.ts`.

- **The iPhone app declares Spanish as well as English.** The bundle now lists
  `en` and `es` (`CFBundleLocalizations`, the project's known regions, and an
  `InfoPlist.strings` for each), so the App Store can list both languages and
  the camera and photo-library prompts read in Spanish ("…cuando tocas Tomar
  foto…"). The app itself already opened in Spanish on a Spanish iPhone. `tests/unit/config/iosLocalizations.test.ts` keeps the two files in
  step with `Info.plist` and with the app's own button names (docs/mobile.md,
  "Languages (iOS)").

- **A Home Assistant integration.** Four sensors and a to-do list read the
  public API with a household's API key; checking an item off completes the
  task when the key can write tasks, and a retry cannot advance a task twice
  (#1221).

- **Read-only API keys come with Garden.** Keys that can only read were
  Greenhouse-only; they are now included in Garden, and keys that can write
  stay on Greenhouse. The plan is checked on every request (ADR 0052, #1227).

- **Task completions made offline are kept and synced.** A completion made
  with no connection is saved on the device and sent in order once the app is
  back online. A repeat of the same completion is answered once, and a task
  that changed in the meantime reports the newer completion instead of being
  completed twice (#1218).

- **A warning before a sitter link ends.** A live sitter link that ends within
  48 hours shows its end date and time in the household's time zone, with a
  next step (#1217).

- **A plant's page links to its care guide** when its species or name matches
  one of the 64 cited guides (#1216).

- **42 care guides answer how often to fertilize**, with the source each
  answer comes from and the date it was read (#1240).

### Changed

- **American English throughout the English site and app.** Temperatures now
  read °F first with °C in parentheses everywhere a reader sees one: the
  dashboard climate card ("39°F (4°C)"), the climate tips ("Low of 30°F (-1°C)
  tonight."), the Move Day frost and heat lines, the reminder email's frost
  line, a care guide and the assistant's worked example. The frost and heat
  lines are still measured in Celsius; only the text changed, and Spanish keeps
  Celsius. British spellings and words in the blog, care guides, help, Terms
  and App Store description are now American: meter and centimeter (with feet
  first), judgment, neighbor, parlor, theater, labeled, recognize,
  sulfurous, canceled and canceling, "two weeks" for fortnight, "period" for
  full stop, apartment for flat, fall for autumn (including the seasonal
  cadence label), roommate for housemate and jar for jam jar. Quiet-hours help
  gives times as 8:00 AM and 10:00 PM to 7:00 AM. The Terms wording changed, so
  their effective date is set when the next release ships.

- **No member cap on the free plan.** Seedling households can now hold any
  number of people; the 8-plant cap stays. The Terms, help, public copy and
  App Store description say so (ADR 0050, #1220).

- **The pricing FAQ says the iPhone app sells plans.** "In the iPhone app you
  can subscribe through the App Store; on the web, checkout is through Stripe.
  A plan bought either way covers the whole household. The Android app doesn't
  offer purchases yet." Spanish matches.

- **Identify from photo in the iPhone app follows the build.** It is offered
  in the iPhone app only when the store build turns it on
  (`VITE_IOS_PLANT_IDENTIFICATION`); the website and Android app are
  unchanged.

- **Production accepts App Store Sandbox purchases for the submission
  window** (`app_store_environments = "Production,Sandbox"`, ADR 0045), so the
  owner's TestFlight purchase and App Review's purchase grant a plan. It is set
  back to `"Production"` in the first release after approval.

- **The landing page leads with plant tags**, the printed QR label that needs
  no account (#1222), and the plant tag and caretaker pages now say what the
  app is (#1225). The amaryllis and paperwhite guides give a household reason
  in their sign-up box (#1214).

- **Gift months have live prices.** One gift month of Garden ($2.99) and one
  of Greenhouse ($9.99) are set in the production settings, and `/gift` is a
  prerendered public page again (ADR 0028, #1229).

- **Faster first requests to the API.** Work every API function did at cold
  start, which most requests never use, now waits until it is needed; the
  measured start-up time across all 19 functions fell by about 41% (#1212).

### Fixed

- **The care assistant stops withholding answers people needed, and keeps
  withholding treatment strengths it cannot trace.** A pest or disease
  treatment strength must come from the retrieved care knowledge, and dates
  from the household's own tools ground the dates an answer repeats (#1213).

- **Rosemary and amaryllis get the schedule their care guides give**: water
  about every 7 days each, from the cited guides, instead of the herb bundle's
  every 3 days and nothing (#1219).

### Security

- **react-router 8.5.1** for GHSA-2rq8-3rm6-2w8f and GHSA-qhgm-jj2j-75wj
  (#1208).

## [0.54.0] - 2026-11-24

**Every public page has one header and one footer, every care guide carries
its plant into sign-up, five pet pages and the parlor palm and prayer plant
guides answer the searched question in their titles, and a draft
Accessibility Conformance Report is published with the WCAG 2.2 fixes it
found.** No stored data, Terms,
Privacy text or infrastructure changed.

<!-- internal: #1152 #1153 #1155 #1156 #1157 #1177 (dependency bumps, no user-facing change) -->

### Added

- **A way to give an outage household its 14 days.**
  `npm run trial:restart-outage -- <householdId>` restarts the no-card Garden
  trial for 14 days from now, for one household whose trial ended during the
  email outage and whose admin replied to the note asking for it. It is a dry
  run unless `--confirm` is passed, and prints dates and counts only. It refuses
  a household on any paid plan, App Store purchase, lifetime purchase or
  running gift, one whose trial is still running or ended outside the outage,
  and one already restarted. The write is cancelled if the household changed
  after it was read. The existing day-10 and day-14 trial emails then follow
  the new dates. Operator-run only, once per household (ADR 0027, amended
  2026-11-19). See `docs/runbooks.md`.

- **An Accessibility Conformance Report.** `docs/a11y/ACR.md` reports every
  WCAG 2.2 Level A and AA criterion for the web site, the signed-in app, the
  token pages and the HTML emails, based on the VPAT® 2.5 Rev WCAG edition
  (VPAT is a registered service mark of ITI). It is a draft from automated and
  synthetic evidence: rows that depend on what a screen reader says are marked
  as qualified, and its Appendix B is the human walkthrough that issues it.
  The iOS app's native frame is reported separately, as not yet run on a
  device. Linked from `docs/accessibility.md` and the README.

### Changed

- **The parlor palm and cyclamen guides answer the watering question in
  search results.** The parlor palm guide's title is now "How Often to Water a
  Parlor Palm: When the Surface Is Dry", and its description gives the guide's
  watering, low-light and cited ASPCA lines in place of an unsourced "best
  pet-safe plants" claim. The cyclamen description opens with the guide's
  daily soil check. No page text, heading or source changed.

- **Five more pet pages answer the animal people search for first.** The
  pothos, peace lily and bird of paradise pages lead with the dog question
  and the anthurium and money tree pages with the cat question, the same way
  the Christmas cactus page leads with cats: the cited ASPCA answer comes
  ahead of the hotline box, and the title becomes, for example, "Is peace
  lily toxic to dogs? Listed as toxic". Each animal was picked from US Search
  Console queries (2026-08-14 to 11-11). The fiddle-leaf fig page cannot lead
  yet because its ASPCA listing is for the Ficus genus, so it keeps its
  title. No verdict, note or source changed. The prayer plant care guide's
  title names Maranta ("How Often to Water a Prayer Plant (Maranta): Evenly
  Moist"), the name people search it by.

- **One header and one footer on every public page.** The home page and the
  content pages had different headers and footers, and neither header linked
  the pet-safety hub. Every public page, the 404 page included, now has the
  same header: Care guides, Pets and plants, Blog, Plans, then Log in and
  "Sign up free" (on a phone: the wordmark, "Sign up free" and a Menu whose
  first item is Log in). Content pages gain Log in, and their "Try the app →"
  link becomes the "Sign up free" button, still carrying a guide's plant. The
  same footer follows, in four groups: Learn, Product, Company and Legal. The
  home page gains Help, Support and Delete account; the content pages gain the
  pet-safe checker and Contact. The memorial line and the analytics opt-out
  stay. No URL, title or page content changes, and the header and footer stay
  hidden inside the apps. Every label was already in English and Spanish.

- **Every care guide carries its plant into sign-up.** A guide's "Remind me to
  water my …" link, its sign-up box and the header button now go to
  `/register?plant=<slug>` from all 64 guides, not 11. A guide whose sources
  give a cited day count keeps its one-tap preset with that count. For the
  rest, the first run fills the plant's name into its "Something else?" form
  (in Spanish where the catalog already has that plant's name) and leaves the rhythm to the existing "Start with a watering reminder"
  step, a starting point the visitor chooses, so no interval is guessed. Pet
  pages are unchanged. Such a plant added under the carried name counts as
  `first_plant_added` with `method: guide_handoff`. No new copy.

### Fixed

- **A selected chip or view toggle no longer depends on a pale tint.** The
  selected filter chip or view toggle (Tasks, the phone checklist, Plants,
  the dashboard activity chips, the space picker) is now filled dark green
  with white text, 5.8:1 against the page, where it was a 1.1:1 tint (WCAG
  1.4.1, 1.4.11). It matches the plant-name and billing-interval choices.

- **Spanish for the last English the app wrote on Spanish screens** (WCAG
  3.1.2): the care report's times ("hace 3 días"), the Skip cycle snooze
  option ("Saltar esta vez"), the climate card when weather is off, the
  overdue notification ("Regar: cuando puedas."), the phone push timeout, the
  pet-safe tab title and share text, and the sitter page's Done button name.
  Task types show by name rather than as the stored value ("Regar — Monstera",
  "completó el riego"; in English "Water", "completed watering"). Plan names
  stay English as proper names. No native-speaker review yet.

- **Refreshing in the iPhone app without the pull gesture.** Tapping the tab
  you are on, when its first screen is already at the top, refreshes it the
  same way pull to refresh does (WCAG 2.5.7). Not yet tried on a device.

- **Accessibility gaps found while writing the report.** Email titles and
  section labels are real headings. The command palette's result lists are
  named groups. A toast waits while the pointer is on it or focus is in it, so
  its Undo button cannot vanish while in use. The chat message box, help
  search and two selects that set their own border reach 3:1, like the other
  fields. Each notification switch is described by the sentence beside it, and
  its blocks are named groups. The 30-day chart gives a screen reader each
  day's count. The care guides mark their English content as English for a
  Spanish visitor. The kiosk's "Due today" line reaches 4.5:1. The brand
  wordmark drops an `aria-label` that ARIA does not allow on a plain `span`.
  The populated plant tag and kiosk pages are now in the axe suite. No wording
  changed; existing sentences are now announced in a few new places.

## [0.53.2] - 2026-11-20

**The trial emails tell the truth about a household's plants and are plain
account notices, an alarm now pages when app email stops going out, and a
one-time operator script can send the note about the September to November
email outage.** No stored data, Terms or Privacy text changed. The alarm is new
Terraform (metric filters and one CloudWatch alarm) applied by the normal
deploy.

### Added

- **An alarm when email stops going out.** From v0.24.0 to v0.53.1 nearly
  every app email failed and nothing alerted: each failure was caught, logged
  as a warning, and the run carried on. CloudWatch now counts those failure
  lines on every backend function's log group, covering emails Amazon SES
  refused or that failed before the send, and household emails that could not
  be queued. The alerts topic is paged when five or more land in 24 hours. One
  failed send does not page. Tests check that every counted message is still
  logged by the code, and that any new email-failure message is either counted
  or excluded with a reason.

- **A one-time note about the missed emails.** `npm run notify:email-outage`
  sends the approved service note about the 2026-09-04 to 2026-11-19 email
  outage to every member of an active household with email on, before the
  2026-11-23 weekly digest. Admins of a household whose no-card trial ended in
  that window, and which is not on a paid plan, also get an offer of another
  14 days of Garden if they reply. It is a dry run unless `--confirm` is
  passed, keeps one marker per person so a re-run never mails anyone twice,
  skips anyone with email turned off and any suppressed address, leaves out
  leftover test households, and refuses to run after the digest unless
  `--late` is passed. Operator-run only; nothing runs it on a schedule. See
  `docs/runbooks.md`.

### Fixed

- **The trial emails no longer tell a household with plants that it has none.**
  The day-10 and day-14 emails count plants added during the trial. A household
  that already had plants when its trial began, and added none during it, was
  told "You have not added a plant yet." It is now told how many active plants it
  has. With no care task done, the email says none was marked done "during the
  trial" rather than "yet". English and Spanish.

### Changed

- **The trial emails are account notices, not offers.** The day-10 and day-14
  emails no longer name the Garden prices or a first-charge date, and no longer
  have the "See plans in Settings" button. They say when the trial ends, that
  nothing is charged, what changes and that nothing is deleted. The one-click
  unsubscribe and the trial-notices setting are unchanged (ADR 0039 §6 and §7
  amended).

## [0.53.1] - 2026-11-19

**Emails send again.** Care reminders, weekly digests, the welcome email, the
trial emails and the household emails had not been sent since v0.24.0, and the
members list could not show which addresses bounce. No user data, Terms or
Privacy text changed. The IAM change applies with the normal deploy.

### Fixed

- **HTML emails send again.** Every email with an HTML part (care reminders,
  weekly digests, the welcome email and the trial emails on days 10 and 14)
  had been refused by Amazon SES with "Duplicate header 'Content-Type'" since
  v0.24.0. The message builder left out the empty line that ends the header
  block, so the text part's own `Content-Type` was read as a second top-level
  header. Text-only emails (invites, billing notices) were not affected. Tests
  now parse each built message into its header blocks and require exactly one
  `Content-Type` in each.
- **Household emails are queued again.** The queue write for household emails
  (a task is up for grabs, someone covered your task, someone joined or left)
  named the attribute `items` without an alias. `items` is a DynamoDB reserved
  word, so every write was rejected and none of these emails was ever queued.
  Every attribute in those writes is now aliased, and tests check each write
  against DynamoDB's own expression rules.
- **The household members list can tell which addresses bounced.** The
  Lambda role lacked `dynamodb:BatchGetItem`, so the email-suppression lookup
  behind the members list was denied on every call and every member's email
  showed as unknown. The role now has that one action on the app table only
  (not its indexes); the IAM invariants test pins it.

## [0.53.0] - 2026-11-18

**Production grants App Store plans for Production transactions only, a plant
photo upload is bound to one file, household invites admit a limited number of
people, an email change waits for verification, and the deploy pipeline runs
under three narrower AWS roles. The iPhone app gets a "See plans" button, the
Garden card names the Away Kit, and more of the app is in Spanish.** The Terms
and Privacy text did not change. This release needs the one-time admin step in
`docs/cicd-setup.md` ("Moving an existing account to environment-only trust")
done before its tag.

### Security

- **Production grants a plan only for Production App Store transactions**
  (ADR 0045). The backend default for `APP_STORE_ENVIRONMENTS` is now
  `Production`; it was `Production,Sandbox`. Terraform gains
  `app_store_environments` (default `"Production"`, or `"Production,Sandbox"`),
  which the billing Lambda reads. Production sets `"Production"` and staging
  sets `"Production,Sandbox"`, each in its own tfvars. A Sandbox transaction
  sent to production is verified, logged and ignored. **What the deploy
  changes:** one environment variable on the billing Lambda in each
  environment; no stored data is migrated, and a subscription already
  recorded keeps its plan until its recorded expiry. **Before an App Store
  submission,** production must be set to `"Production,Sandbox"` and deployed,
  or the TestFlight purchase check and App Review's purchase will not finish;
  it is set back in the first release after approval
  (`docs/mobile-release-checklist.md`).
- **A plant photo upload is bound to one file, and the photo is stored apart
  from the upload** (ADR 0046). `POST /plants/{id}/image` and the caretaker
  photo route now take `contentLength`, the file's exact size in bytes, and
  refuse a request without it or above 5 MiB. The upload URL is signed for
  that size and that content type, to a holding key under `uploads/`. The
  confirm step checks the uploaded bytes, removes their metadata and stores
  the result under a new `plants/` key of its own; the confirm response
  returns that photo. The images bucket deletes anything left under
  `uploads/` after one day. **Clients:** a browser tab or installed web app
  still running the previous code gets a 400 that says to reload or update
  when it adds a photo; a reload fixes it. The iPhone and Android apps get
  the new code with their next store build, and no store build exists yet.
- **A household invite admits a limited number of people and can be turned
  off** (ADR 0047). An invite link admits up to 5 people and an emailed
  invitation one, each for 7 days. Every invite a household has made stops
  working when a member leaves or is removed. An admin can also turn them
  off with "Turn off invite links" on the Household page
  (`DELETE /households/{id}/invites`). An invite that was pending before
  this release keeps working, as a link with 5 uses.
- **A changed email address takes effect only after it is verified**
  (ADR 0048). The user pool now holds an email change until the code sent to
  the new address is entered, the ID token says whether the address is
  verified, and turning email back on after a bounce or complaint is refused
  for an address that is not. `docs/security.md` described the first of
  these before it was configured; it now says what is configured, and a
  test reads both.
- **What the deploy changes.** Terraform updates the user pool and its app
  client in place (read the plan: neither may be replaced), adds two
  lifecycle rules to the images bucket and adds one API route. No stored
  data is migrated: existing photos keep their keys, and existing invites
  gain their counters on first use. The post-deploy smoke test now uploads
  to the holding prefix and expects storage to refuse an upload of a
  different size.
- **AWS trusts GitHub environments, and the deploy pipeline cannot widen
  itself** (ADR 0049). Three changes to the pipeline, none to the app:
  - **Roles and trust.** The one CI/CD role becomes three: a deploy role for
    `terraform apply`, a release role with no IAM writes for everything after
    it, and a read-only role for the alert relay. Each can be assumed only
    from named GitHub environments; no role trusts a branch or a tag. A
    release still pauses for one approval.
  - **IAM.** The deploy role is denied every change to the CI/CD roles, their
    policies and the OIDC provider, must put a permissions boundary on any
    role it creates, and cannot remove one. The boundary goes on the staging
    Lambda roles now and on the production ones when
    `iam_permissions_boundary_enabled` is set to `true`.
  - **Installs.** Jobs that hold an OIDC token or a secret install with
    `npm ci --ignore-scripts`.
- **The pipeline change is applied by an admin, not by a release.** An admin
  applies `infrastructure/modules/cicd` from a
  terminal, adds two repository secrets (`AWS_RELEASE_ROLE_ARN`,
  `AWS_ALERT_RELAY_ROLE_ARN`) and creates the `staging-infrastructure`
  environment with a required reviewer, in the order
  `docs/cicd-setup.md` gives ("Moving an existing account to environment-only
  trust"). A release cut before that stops at its first job or at the plan
  check, with nothing applied. A staging deploy now asks for one approval.

### Changed

- **In the iPhone app, an admin gets a "See plans" button where the trial
  ends and in the Going-away offer.** With Apple In-App Purchase on, the
  dashboard's trial notice shows "See plans" (Spanish "Ver planes"), to
  Settings → Plan status, in its last days and for a week after it ends, in
  place of the "View plan status" link; members keep the link. Not in the
  first days of the trial: Apple charges when the person confirms and the free
  days stop at once. The Going-away offer keeps its sentence ("Plans are in
  Settings → Plan status, where a household admin can subscribe.") and adds
  the same button for an admin. No price is shown, and the website, Android
  and an iPhone build without In-App Purchase do not change.
- **The Garden card names the Away Kit.** On `/pricing` and in Plan status the
  Garden card now lists, right after "Unlimited household members", "Sitter
  links of up to 90 days, with up to 10 live at once" (the Going-away offer's
  sentence, with the catalog's figures) and "A printable care brief and photos
  back from your sitter", in English and Spanish. The free card's "1 sitter
  link at a time, up to 7 days" no longer reads, through "Everything in
  Seedling", as Garden's limit too. A figure the catalog does not send leaves
  its line out.
- **The home page's "A growing collection" card says where the free plan
  ends:** "The free plan holds 8 plants; Garden holds 200." (Spanish "El plan
  gratuito admite 8 plantas; Garden, 200."). `scripts/check-plan-copy.mjs` now
  derives both figures from `backend/src/models/plans.ts` for this sentence, in
  both languages.
- **An App Store purchase is counted like a Stripe one.** The first time the
  backend binds a Production App Store subscription to a household, it sends
  the first-party product event `subscription_activated` with `plan`,
  `interval` and `store: 'app_store'`, and the log line names `app_store` as
  its source. Before this, a purchase in the iPhone app sent no product event
  at all. Renewals, restores, Apple's notifications and Sandbox purchases send
  nothing. Nothing a customer sees changes. `docs/analytics.md` says how to
  count it.
- **The day-10 trial email asks a household with no plant to add one first.**
  When the household's plant count reads as 0, the email leads with "You have
  not added a plant yet. Add your first plant and say how often it needs
  water, and Family Greenhouse can remind you when it is due." and a button,
  "Add your first plant", to `/plants/new`, in English and Spanish. The plans
  line and "See plans in Settings" follow it. The facts section is left out in
  that case, since there is nothing to count. A count that could not be read,
  or a household that has plants now, gets the email as before. Households
  with plants and the day-14 email are unchanged.
- **Every care guide ends with the "Holiday plants" list.** It is the list
  the home page and `/care` already show, with the same heading and the same
  link words: Amaryllis, Paperwhite, Poinsettia, Christmas Cactus, Cyclamen
  and Rosemary. It is the last thing on the page, below the related plants,
  and a holiday guide leaves itself out. Search Console shows the guides that
  reach the first page of US results are holiday and less-common ones. Three
  of them are on this list (amaryllis, cyclamen, paperwhite), and November to
  January is when they are searched, so each guide on the list now has a link
  from every other guide and not only from the home page and `/care`.
  `HOLIDAY_CARE_GUIDES_ON` in `holidayGuideList.ts` still switches the list
  off everywhere.
- **The poinsettia guide's search title and description lead with the
  watering answer.** The title is now "How Often to Water a Poinsettia: When
  the Surface Is Dry" (it was "Poinsettia Care and Pet Safety: Past the
  Holidays"), and the description opens with the same answer. Both restate
  the guide's own cited watering answer; no fact changes, and the page's
  heading and pet section are as they were. The other holiday guides that
  lead this way are the ones that reach the first page of US results, and the
  poinsettia guide had no US search impressions in the 28 days to 2026-11-16.
- **The Christmas cactus guide's search title leads with the watering
  question.** It is now "How Often to Water a Christmas Cactus: Top Inch Dry"
  (it was "How to Care for a Christmas Cactus: When to Water It"), from the
  guide's own cited water line. The description, which already opens with
  that answer, and the heading are unchanged.
- **Six care guides answer "how often should I water it in winter?"** The
  snake plant, jade plant, ponytail palm, hoya, haworthia and Boston fern
  guides each gain that question, second in their FAQ and in the FAQ markup.
  Each answer restates what the guide's watering section already says, with
  the same named source; no fact is new. The short answer under "How often
  to water" is still the year-round one. 23 guides give a winter instruction
  in their water line, and only one asked the winter question.
- **A blog post that has changed shows when.** The line above a post's
  title reads, for example, "July 29, 2026 · Updated November 17, 2026 · 6 min
  read". The second date is the post's `updated` date, the one its markup and
  the sitemap already publish, so a reader sees the date a crawler does. A
  post that has not changed since it was published shows its publish date
  alone. Blog posts are English only, so the word is not in the catalogs.
- **The App Store keyword field gains `water`.** It is now 97 of 100
  characters. "Watering" is in the subtitle, and the bare word was in none of
  the three fields Apple indexes. It is for the iPhone submission already
  planned; nothing else in the listing changes
  (`store-assets/metadata/en-US.json`, `docs/APP-STORE.md`).

### Fixed

- **The post-deploy smoke test reads the stored photo from the signed URL the
  confirm response returns.** The check added with ADR 0046 expected the
  stored reference there. A deployed API answers with a short-lived signed S3
  URL for every photo (ADR 0033), so the first staging run failed at that
  check with the upload itself working. The test now reads the bucket and key
  out of the signed URL, and a real-handler test pins that shape. It also
  treats any client-error status as storage refusing an upload of a different
  size, where it had required exactly 403. No app code changed.
- **A blog post's modified date is the date it last changed.** Each post
  told search engines it was last modified the day it was published: the
  sitemap `<lastmod>` and the Article `dateModified` were both the publish
  date, and there was no `article:modified_time`. All 14 posts had been edited
  since. The overwatering post said 2026-07-29 after two retitles and after
  two other posts were merged into it (live 2026-11-17). The post manifest
  gains an `updated` field, set for each post to the day its newest change was
  released, and the sitemap, the
  Article markup and `article:modified_time` read it. `/blog` in the sitemap
  takes the newest of them. A new check in `npm run test:edge` fails when a
  post's text, title or descriptions change and its `updated` does not
  (`frontend/scripts/blog-posts-lastmod.json`, written by
  `npm run blog:lastmod --workspace frontend`). The publish date a reader
  sees on a post is unchanged.
- **A task due every day reads "Every day" on the plant page.** It read
  "Every 1 days", and in Spanish "Cada 1 día": the singular form held the
  plural sentence. It now reads "Every day" and "Cada día". Every other
  interval is unchanged ("Every 2 days", "Cada 2 días").
- **The dashboard's empty activity filters read as sentences.** When a
  filter matched none of the last 50 events, the English dropped the filter's
  name into "No ___ activity": "No tasks activity", "No plants activity", "No
  people activity" and "No all activity". They now read "No task activity…",
  "No plant activity…", "No activity about people…" and "No activity…". The
  Spanish was already right and is unchanged.
- **The line under the chat's message box says plainly when a reminder is
  created.** "Reminder suggestions wait for your confirm before being created"
  is now "Suggested reminders are created only after you confirm them.", and
  in Spanish "Los recordatorios sugeridos solo se crean cuando los
  confirmas." It uses the words on the suggestion card itself. The line's
  first two sentences are unchanged.
- **More of the app is in Spanish for a Spanish-language user.** About a
  hundred strings that the hardcoded-string check cannot see (they sat in
  props, toasts, form errors, helper functions and lists of labels) now come
  from the catalog: on the plant page (toasts, snooze lengths, care report,
  streaks, photo descriptions), Add plant, the dashboard, Year in review,
  Analytics, Household, Settings (account, API keys, notifications), the
  sitter page, /status, the wall display and /gift. The three Spanish plural
  forms for counts of a million copy the ordinary plural, so no catalog value
  is left as pending English. The curated care tips stay English and are now
  marked `lang="en"` for screen readers. On the sitter page, a task with no
  plant name reads "Riega tu planta" (and "Abona", "Poda", "Trasplanta tu
  planta") instead of a named sentence with a stand-in; tasks with a name are
  unchanged ("Riega la Monstera"). Twelve strings stay
  English until Chelsea has seen them on screen. English text is unchanged
  except two fixes that come with the catalog, both approved: "Passwords do
  not match." now reads "Passwords don't match" (the reset-password wording),
  and Year in review says "1 task", not "1 tasks". Spanish approved by
  Chelsea on 2026-11-18; no native speaker has reviewed it.
- **Accessibility fixes from the 2026-11-17 sweep.** Buttons that show a busy
  state keep keyboard focus, new chat messages and page changes are announced
  to screen readers, and a few labels and focus orders are corrected.

- **A sitter task with no plant name reads "Water your plant".** The English
  read "Water the this plant" (and "Feed", "Prune", "Repot the this plant",
  and "Misting — this plant" for a custom task). It now reads "Water your
  plant", "Feed your plant", "Prune your plant", "Repot your plant" and
  "Misting — your plant". Tasks with a name ("Water the Monstera") and the
  Spanish are unchanged. Wording approved by Chelsea on 2026-11-18.

## [0.52.0] - 2026-11-17

**The release the next iPhone store build is cut from, and that build is for
iPhone only: the apps ask before sending anything to Amazon Bedrock or
Plant.id, the App Store plans card says what each plan includes, and the help,
plan notes and legal pages say what the iPhone app sells.** The Privacy Policy
and the account-deletion page take effect November 17, 2026. The Terms did not
change.

- **The iOS app targets iPhone only** (`TARGETED_DEVICE_FAMILY = 1`, was
  `1,2`), for its first App Store review (ADR 0043). On an iPad it runs as an
  iPhone app. `npm run mobile:validate` now fails if the iPad target comes
  back without a new decision. The website and the Android app are unchanged.
- **The iPhone app no longer spends identification packs bought on the
  website** (ADR 0044). Photo identification in the iPhone app uses only the
  plan's monthly allowance; when that is spent it says identification isn't
  included, as before, and offers no pack. Packs keep working on the website.
  The request carries `useTopUpCredits: false`; the website and the Android
  app send nothing new.
- **What the deploy changes.** Terraform adds one AWS Budgets usage budget,
  `family-greenhouse-cognito-mau-production`, which emails
  support@familygreenhouse.net above 15 Cognito monthly active users. The pool
  read 25 in October, so expect it to fire, and raise
  `cognito_mau_alert_threshold` once the number has been read. The CloudFront
  router function changes, to answer the two merged yellow-leaves posts with a 301. The production tfvars change only comments. `stripe_automatic_tax_enabled`
  stays blank, so the new tax-code refusal does nothing yet. No stored data is
  migrated. The apps get these changes only with a store build. iPhone 0.52.0
  (build 5200) is that build, uploaded on the day it is submitted.

### Added

- **The apps ask before sending data to Amazon Bedrock or Plant.id.** In the
  iPhone and Android apps, the first chat question, leaf health check and photo
  identification each open a dialog that names the service and what goes to it.
  Not now sends nothing; Allow is remembered on that device. The website asks
  nothing new (App Review Guideline 5.1.2(i)).
- **The App Store plans card says what each plan includes,** from the plan
  catalog's caps and the App Store's own subscription description (Guideline
  3.1.2(c)).
- **llms.txt lists every care guide and pet-safety page, and says when it last
  changed.** /llms.txt is now generated (`npm run llms --workspace frontend`).
  After the hand-kept summary it has one line per care guide (its water and
  light lines) and one per pet-safety page (the verdict word the page shows for
  cats and for dogs, with the ASPCA named as the source), from the data the
  pages render, and a "Last updated" date that moves only when the file's text
  does. /pricing marks up its seven "Common questions" as an FAQPage, from the
  list the page renders. Each pet-safety page's structured data carries
  `dateModified`, equal to its sitemap `<lastmod>`; the build fails if they
  differ. No title or meta description changed.
- **The public prices say what Garden costs now.** The price sentence a reader
  without JavaScript gets on /pricing adds Garden's yearly price ("$2.99 a month
  or $24.99 a year"), from the same table as the structured data, and falls back
  to monthly prices if yearly is withdrawn. /changelog gains two website-only
  entries, for the 2026-11-08 Garden price and the 2026-10-24 free plan; its
  newest entry had still said Garden was $4.99.

### Fixed

- **Nothing in the iPhone app or its listing says the app sells nothing.** The
  App Store description names the three In-App Purchase subscriptions and their
  renewal terms. Help no longer says the apps have no notifications and no
  purchases. Locked features in an iPhone build that sells plans point at
  Settings → Plan status instead of "Plan changes aren't available in the app."
- **Deleting an account does not cancel an App Store subscription, and now says
  so,** on the Delete my account screen in the iPhone app and on the public
  account deletion page. The iOS privacy manifest declares Purchase History.
- **The privacy policy names Apple In-App Purchase** and what the server keeps
  about an App Store subscription. Privacy and account deletion take a new
  effective date at the next release.
- **After Done, the page keeps your place and shows what changed.** On the
  caretaker page and the plant label page, keyboard and screen-reader focus
  moves to the next task, or to the thanks when none is left, instead of being
  lost when the finished row leaves the list. The caretaker page says "Marked
  as done" for each one, and each "I just did this" button on the label page
  is named after its own task. On Today across your homes, a care someone
  else already logged is offered back in plain words with a "Log it anyway"
  button, in place of the API's own error text. On the plant page and the
  dashboard, "Last watered", Care History and the activity feed show the
  completion without leaving the page; what they show is read from the server
  after the completion, never filled in by the browser.

### Changed

- **The three yellow-leaves posts are one page, and the guides Google had not
  crawled get links from the pages it does.**
  /blog/why-are-my-plant-leaves-turning-yellow and
  /blog/do-yellow-leaves-mean-overwatering now answer a 301 to
  /blog/signs-of-overwatering-and-how-to-fix-it, which had the most search
  impressions of the three. The redirects live in `src/config/redirects.json`
  and are served by the CloudFront router; the two posts left the sitemap.
  The home page links the haworthia and rosemary guides, the monstera and aloe
  vera guides list sago palm and blue echeveria among their related plants,
  and the overwatering post's plant list adds haworthia, blue echeveria, sago
  palm and rosemary. The home page and /care gain a "Holiday plants" list
  (amaryllis, paperwhite, poinsettia, Christmas cactus, cyclamen, rosemary),
  with Spanish names on the Spanish page. The overwatering post takes in what
  only the merged posts said: Illinois Extension's root colours, with its
  citation, and the six "If it is not the water" yellowing patterns.

- **Every upgrade prompt opens Plan status at the plan choice.** "Change plan",
  "Keep Garden", "Choose a Garden plan" and "See plans" now link to
  `/settings/billing#change-plan`, and the page scrolls there. The Change plan
  card moved up to sit right under Plan status, above the identification pack
  and gifts, so a household that opens the page from either trial email also
  finds it near the top. The Plan status heading and its one-line description
  are translated. No price, plan or checkout rule changed.
- **The cap and Going-away prompts name Garden's yearly price beside the
  monthly one.** "Included with Garden — $24.99 a year or $2.99 a month for the
  whole household", and "Garden is $24.99 a year or $2.99 a month for the whole
  household. It adds:", with the button "Choose a Garden plan". The plan grid
  those prompts open has led with the Yearly tab since ADR 0042, so a prompt
  that named only "$2.99 a month" opened onto "$24.99 a year". A tier with no
  yearly price (Greenhouse) keeps its monthly sentence. The no-card trial
  notices are unchanged.
- **The Christmas cactus pet page answers the cat question first, and the
  spider plant page answers rats.** /pet-safe/christmas-cactus now opens with
  "Is Christmas cactus toxic to cats?" and its cited ASPCA answer, ahead of
  the hotline box, and its title is "Is Christmas cactus toxic to cats? Listed
  as non-toxic". /pet-safe/spider-plant's FAQ adds "Is spider plant toxic to
  rats?": the ASPCA listing has no rat entry, so the page says it can't say
  and points to an exotic-animal vet. Both are per-page fields in the pet
  table; no other page and no verdict changed.
- **Two holiday care guides ask "how often to water it" in their heading.**
  The amaryllis and cyclamen pages now have that H1 and
  Article headline, where real US searches for the question already reach
  positions 4 to 10. The amaryllis search description now gives the watering
  rhythm its cited extension pages give: little until a new bulb sprouts, and
  about once or twice a week in bloom. Titles and plant facts are unchanged.

### Fixed

- **The production price attestation now says which attested Stripe prices
  still exist.** Three of the eight ids in `stripe_price_ids_attested` (the
  withdrawn Garden annual, Garden lifetime and Greenhouse annual) were deleted
  from Stripe and never sold; the tfvars comments said subscribers still renew
  on them. Comments only: no id, variable, or runtime value changed.
- **A failed load no longer reads as a dead link or a display that was turned
  off.** The shared cutting page and the join page say they could not load,
  with Try again, unless the server says the link is invalid or expired. A wall
  display that taps Done on a task someone just deleted reads its list again
  and keeps refreshing; it says it was turned off only when its own link is.
  Removing a member or changing a role shows the reason when it fails. On a
  Spanish screen the plant page says "Vence:" and "Nunca" where it said "Due:"
  and "Never".
- **Three backend fixes from the 2026-11-08 audit.** A scanned plant tag names
  a completion by a plant sitter, the kiosk display or a former member in
  full: it printed "Last watered today by a." A sitter link revoked before its
  start date no longer makes the away recap fail to load; the recap of the
  last window that did open shows. The care assistant is told today's date on
  every question, in the household's time zone or in UTC when none is set
  (#889), and the date stays out of the prompt cache.

## [0.51.0] - 2026-11-09

**A caretaker seat now ends when the member who made it leaves, and the site
links its household posts and holiday pet pages.** Terms and Privacy text did
not change.

- **What the deploy changes.** No Terraform change since 0.50.0: `infrastructure/`
  is untouched, so expect only the usual Lambda and frontend updates. No stored
  data is migrated, and seats left live by earlier departures are not changed.
  The apps get these changes only with a store build, and none is planned for
  this release.

### Changed

- **Internal links and one campaign tag.** Home, /care and /help/households link
  the two household blog posts, home and /pet-safe link the Christmas cactus and
  poinsettia pet pages by name, and the sitter page's footer link carries a fixed
  `utm_source` and `utm_medium`, never the sitter token.

### Fixed

- **A caretaker seat now ends when the member who created it leaves or is
  removed.** Sitter links, plant tags and wall displays already did. A removed
  admin who kept a seat URL could read tasks and spaces and complete tasks for
  up to 180 days. The caretaker's visits stay on record, and the confirmations,
  help pages and audit log now name seats. The product cannot tell the caretaker,
  so the seat stays on the Household page with why it stopped and what an admin
  can do next, including when the plan cannot create a new one, and the email to
  the remaining admins when someone leaves gives the count. Seats left live by
  earlier departures are not changed, because their creator was already scrubbed.

## [0.50.0] - 2026-11-08

**Garden is now $2.99 a month or $24.99 a year, and a production release needs
one approval.** Plant identification is sold only by the 20-identification pack.
Signing out now clears what the app has read, a renamed plant reaches its tasks,
emptied fields stay empty, and the status page posts the plant tag outage. The
Terms text changed with the new plan; Privacy did not.

- **What the deploy changes.** Terraform sets the two new Garden price ids, the
  100-check Garden leaf-health cap and `app_store_billing_enabled = "1"`, which
  opens the `/billing/app-store/*` routes. No running subscription moves and no
  stored data is migrated. The apps get these changes only with a store build,
  and none is planned for this release.

### Added

- **Garden goes on sale at $2.99 a month and $24.99 a year at the next
  production tag (ADR 0042).** Production now names both live Stripe prices and
  attests them; existing Garden prices are untouched.
- **Garden is $2.99 a month or $24.99 a year, and plant identification is
  sold only by the 20-identification pack (ADR 0042).** Before: $4.99 a month
  with 30 identifications. Garden annual returns at $24.99. Garden bundles no
  identifications; Seedling keeps 1 and Greenhouse 100. Garden leaf-health
  checks drop from 200 to 100 a month, because 200 left $0.04 a month on the
  yearly price through Apple. Households that bought at $4.99 or $39.99 keep
  renewing on those Stripe prices (new `legacyPrices` in the catalog; the
  webhook still maps them to Garden). The new prices are the Terraform
  variables `stripe_price_id_garden_299` and `stripe_price_id_garden_annual_2499`,
  blank by default: the pricing page publishes Garden as unavailable while
  they are blank, and the plan fails if only one of the pair is set. The
  iPhone app gets a `garden.yearly` product beside `garden.monthly`. The
  pricing page, FAQ, Terms and llms.txt, in English and Spanish, now say
  "Identification is sold as a 20-identification pack for $1.99; it is not
  included in Garden." Nothing changes in production until the owner creates
  the two Stripe prices and pastes their ids.
- **Yearly first (ADR 0042).** The pricing page and Settings → Plan status
  open on the yearly Garden price, $24.99 with the derived "Save ~30%" hint;
  Monthly is one tap away, and the tap is kept for the page load only, in
  memory. On the Yearly tab Greenhouse, which has no yearly price, shows its
  monthly price marked "Billed monthly" and checks out monthly. The iPhone app
  lists the yearly product first. The day-10 and
  day-14 trial emails name the yearly price first and then the monthly, each
  once (ADR 0039 §7 amended): "If you would like to keep Garden, it is $24.99
  a year, or $2.99 a month." Kill rule: fewer than 3 of the first 10 real
  checkouts choosing yearly reverts the default.

### Changed

- **Production opens Apple In-App Purchase.**
  `infrastructure/environments/production/terraform.tfvars` sets
  `app_store_billing_enabled = "1"`, the way staging does, so at the next
  production tag the billing Lambda gets `APP_STORE_BILLING_ENABLED = "1"` and
  the three `/billing/app-store/*` routes stop answering 404. App Review buys
  with a Sandbox Apple Account against production, and that purchase was
  refused without it. Production keeps accepting Sandbox transactions (no
  `APP_STORE_ENVIRONMENTS` is set). No secret, workflow or code change is
  involved; Apple's signed data is verified against the pinned Apple Root
  CA - G3 (ADR 0041). Setting it back to `"0"` and shipping a tag closes the
  routes again, and a recorded subscription keeps its entitlement. A new
  wiring test pins the switch, its path to the billing Lambda and the Sandbox
  default.

- **A production release needs one deploy approval, not three.** The reviewer on
  the `production` environment now approves once, at the `terraform` job, and that
  approval covers Terraform, the backend deploy and the frontend deploy. Rejecting
  it stops all three. Re-running a failed deploy job no longer asks again. The
  `production` deployment record now has one row per release, which turns green
  when Terraform finishes; the staleness check still takes the live commit from
  the service worker, so a failed backend or frontend deploy is reported as
  half-applied, and it now dates a build from when its row succeeded rather than
  from when approval was requested. This takes effect from the first tag cut after
  it merges, because a run uses the workflow at its tagged commit.

### Fixed

- **A Garden household that tries plant identification is told it isn't
  included, not that an allowance of 0 resets next month (ADR 0042).** The
  website names the 20-identification pack, its catalog price and the buy
  button; the apps name no price or pack. Upgrade wording now points at
  Greenhouse, since Garden has no allowance, and Spanish matches.

- **Signing out clears what the app has read.** The next person to sign in on
  the same browser tab could see the previous account's homes in the switcher
  and, by choosing one, its cached plants and private notes. The in-memory
  query cache now empties whenever the signed-in account changes, however the
  session ended.

- **Renaming a plant now reaches its tasks.** Task lists, the sitter, caretaker
  and kiosk pages and the calendar feed kept using the old name for good, because each task stored its own copy from the day it was created.
  Saving a plant now updates those copies, which also repairs any left behind by
  an earlier rename.

- **Emptying a field on Edit Plant or Edit Task now clears it.** A plant's notes
  and species and a task's notes came back after being deleted and saved, and a
  custom task changed to another type kept showing its custom name.

- **The status page no longer claims a clean record it never measured.** It
  said "No incidents in the last 90 days" because a hand-kept list was empty,
  including during the plant-tag outage fixed in #931. It now says the log is
  written by hand and has no entries yet.

- **The plant tag outage is posted on the status page.** All six plant tag
  routes returned a server error from September 4 to October 5, 2026, until
  #931 reached production in 0.39.0. The entry is in English and Spanish. Incident
  dates no longer print a day early in United States time zones.

## [0.49.0] - 2026-11-08

**Eight new watering guides, answers up front, and a smoother first plant.**
Care guides now open their watering section with the short answer, eight more
plants have a cited watering guide, eleven others have new care guides, and a
visitor who arrives from a guide is asked when the plant was last watered. The
website's analytics now starts from the page head, so short visits to care and
pet-safety pages are counted. Privacy and Terms text did not change.

- **The Terraform plan is small.** `infrastructure/` changed since 0.48.0 in
  one file: `modules/frontend/functions/spa-router.js` matches `/blog/`,
  `/care/` and `/help/` pages by prefix (#1105). Expect an in-place update of
  the `spa-router` CloudFront function and the usual Lambda updates, with
  nothing added or destroyed. No tfvars, price id or payments setting changed.
  No stored data is migrated; `backfill:photo-metadata` (#852) is an operator
  script and does not run on deploy.
- **The website gets every change at this tag; the apps get them only with a
  store build.** The next store upload is 0.49.0, build 4900.

### Added

- **Care guides for air plant, rosemary, ponytail palm, areca palm and
  schefflera (#1102).** Each answers "how often to water" first and cites the
  Clemson, UF/IFAS, Iowa State, Illinois, Wisconsin and NC State extension
  pages it was written from, read on 2026-11-05. Only two state a day count,
  because only their sources give one: the air plant (about once a week, every
  two weeks in cool, dim months) and the holiday rosemary tree (about once a
  week, when the soil is dry). The rosemary guide links the six holiday guides.
- **A pet-safety page for rosemary (#1102),** citing the ASPCA's "Rosemary"
  listing (Rosmarinus officinalis, non-toxic to cats and dogs). The air plant
  has no ASPCA listing, so its pet line reads "Unknown".
- **Sign-up from the rosemary guide keeps the plant (#1102).** A visitor who
  signs up from `/care/rosemary` sees rosemary first in the first run, with a
  7-day reminder (the low end of its cited interval). It is not one of the ten
  tiles, so the grid is unchanged for everyone else.
- **The home page links the three list-style blog guides (#1110)**, in English
  and Spanish, with a test that every link resolves to a published post.
- **Watering guides for jasmine, lucky bamboo, Venus flytrap, majesty palm,
  kentia palm, paperwhite, bird's nest fern and purple shamrock (#1112).** Each
  answers "how often to water" first and cites the NC State, Clemson, UF/IFAS,
  Iowa State, Wisconsin and RHS pages it was written from, read on
  2026-11-07. The only interval any of those pages gives is NC State's "change
  the water weekly" for lucky bamboo grown in water, so that is the only one
  stated; the others give the source's soil rule instead.
- **Pet-safety pages for lucky bamboo, Venus flytrap, majesty palm, kentia
  palm, paperwhite and purple shamrock (#1112)**, each citing an ASPCA listing
  that names the plant ("Ribbon Plant" for Dracaena, "Venus Fly Trap", "Majesty
  Palm", "Kentia Palm", "Paper White" and "Shamrock Plant" for Oxalis). The
  jasmine guide reads the existing Jasminum row. The bird's nest fern's pet
  line reads "Unknown": the ASPCA has no listing for Asplenium nidus, and its
  "Golden Bird's Nest" is a snake plant.
- **Care guides for satin pothos, dragon tree, arrowhead plant, weeping fig,
  polka dot plant and tradescantia (#1103).** Each answers "how often to water"
  first and cites the NC State, Clemson, UF/IFAS, Illinois and Wisconsin
  extension pages it was written from, read on 2026-11-05. None of those pages
  gives a day count, so no guide states one: each gives the source's soil rule
  instead. The satin pothos guide says plainly that it is a Scindapsus, not a
  true pothos, and is watered differently.
- **Pet-safety pages for satin pothos, dragon tree, arrowhead plant, weeping
  fig and polka dot plant (#1103)**, each citing that plant's own ASPCA listing
  ("Satin Pothos", "Madagascar Dragon Tree", "Arrow-Head Vine", the
  genus-level "Weeping Fig" and "Polka Dot Plant"). The tradescantia's pet
  line reads "Unknown": the ASPCA lists the inch plant only as Tradescantia
  fluminensis, a different species. The pet checker answers "scindapsus",
  "nephthytis" and "ficus benjamina" with the new rows, and still answers no
  tradescantia name, including "spiderwort", with another plant's verdict.
- **Two answer-first blog posts on overwatering (#1104).** "Do yellow leaves
  mean overwatering?" and "Can you overwater a plant?" answer the two generic
  question shapes Search Console showed with no page of their own (24
  phrasings, 73 impressions from August to November). Each cites the Clemson
  and Iowa State extension pages it was checked against (the first also cites
  Illinois Extension), and links the overwatering post and the relevant care
  guides. No care guide title, H1 or meta changed. No `infrastructure/` change:
  the page router already matches `/blog/` pages by prefix.
- **Cited detail on seven short pet-safety pages (#1101).** Rubber plant,
  dieffenbachia, orchid, alocasia, begonia, cast iron plant and haworthia
  were about 350 words and not indexed (Search Console, 2026-11-05). Each now
  quotes its ASPCA listing's family and, where they are names, other names;
  the toxic ones its principles, signs and advice line; a horse verdict where
  the listing states one; NC State Extension where it has a matching page;
  and similar and related plants with their own verdicts. Read off the live
  pages on 2026-11-05 and pinned in petToxicity.test.ts. No verdict, title,
  H1 or meta description changes.
- **"When did you last water it?" in the first run (#1099).** Tapping a common
  houseplant now asks one question before it is saved: "In the last few
  days" keeps the first reminder one interval out, "A week or more ago"
  checks the soil in 2 days, and "Not sure" checks it tomorrow and says why.
  A ZZ plant from its care guide no longer gets its first reminder on the
  day the 14-day trial ends. /register now names the guide's plant under the
  subtitle, and the header's "Try the app" link on a care or pet-safe page
  carries the plant the way the page's own links do.
- **An operator backfill that strips location metadata from photos already
  stored — built, not run (#852).** `backfill:photo-metadata` (backend) reads
  every version under `plants/` and `trash/plants/`, finds EXIF GPS, XMP and
  PNG-text place names, IPTC place fields and MPF trailing images, and with
  `--confirm` rewrites each affected photo in place under the same key. The
  image data is copied, not re-encoded, and a JPEG keeps its orientation. The
  write is conditional on the ETag it read, so a photo deleted or replaced
  mid-run is never brought back. `--delete-old-versions` also removes the
  versioned originals. It is a dry run by default, and it prints counts and
  short refs, never keys or coordinates. A read-only census on 2026-09-18 found
  no location metadata in any stored photo or old version, so there's nothing
  for it to do today. It's for photos stored between now and the release that
  carries #849. Runbook: "Strip location metadata from stored photos".

### Changed

- **Search titles for seven care guides now show the watering answer (#1111).**
  Search Console's 28 days to 2026-11-06 had monstera, English ivy, heartleaf
  philodendron, money tree, nerve plant, rubber plant and bird of paradise at
  positions 3 to 16 with 0 or 1 clicks. Six titles now open with "How often to
  water" and the guide's own rule, and bird of paradise leads with light and
  bloom age. Every phrase comes from the guide and its cited sources.
- **Every care guide opens its watering section with the short answer
  (#1113).** The guide's own FAQ answer, word for word, is now the first
  paragraph under the watering heading. No guide text, title, H1 or meta
  changed.
- **Website analytics starts from the page head (#1115).** Google Analytics
  now loads and sends a prerendered page's view from a small entry ahead of the
  app bundle, with the same opt-outs, consent defaults and configuration as
  before. Short visits that left before the app finished loading are now
  counted, so sessions on care and pet-safety pages step up on release day
  without any change in real visitors. The header's font (Instrument Sans) is
  also preloaded so the header no longer shifts when it arrives.
- **Help no longer sends app readers to the website for billing (#1076).** It
  says the app shows the household's plan and what it includes, and that plans
  are not bought or changed in the app.
- **The pet checker no longer answers "air plant" with the spider plant's
  verdict (#1102).** Its loose word match found "air" inside the spider plant's
  "airplane plant" name and returned non-toxic for a different plant. Each
  word of a multi-word search must now match a whole word of a plant's name.
- **Android accessibility (#1097).** TalkBack reads form-sheet errors, the
  sign-out dialog falls back to the item's title, intro page dots are 48 dp
  touch targets, and the reminder channel is named in the device language.
- **Dependencies.** AWS SDK 3.1147.0 to 3.1156.0 (#1069), Capacitor core 8.5.3,
  push-notifications 8.1.3, camera 8.2.6 (#1074, #1073, #1075), eslint 10.13.0
  (#1072), and the Android Gradle wrapper 8.14.3 to 9.8.0 (#1049).

### Fixed

- **"Rosary vine" no longer names string of pearls (#1114).** Rosary vine is
  string of hearts (Ceropegia woodii), per Wisconsin Horticulture, but the
  string of pearls guide listed it as an alias, on the page and in its
  structured data. The name now belongs to no guide and no pet-safety row, and
  a test keeps it that way until a string-of-hearts guide exists.
- **GA4 `first_plant_added` counts accounts, not screens (#1106).** It was sent
  whenever the first run or the empty dashboard saved a plant, so a second
  household, a repeated first run or a second device counted again. The
  server now records an account's first plant once (a timestamp row in the
  account's own partition, erased with the account) and says so on that one
  `POST /plants` answer as `firstPlantForAccount: true`; the web app sends the
  event only then. An account whose household already had plants is not
  counted. The event's parameters are unchanged (`method` and the scrubbed
  page address), so the Privacy text needs no change.
- **Room for more care guides at the edge (#1105).** The CloudFront function
  that routes page requests listed every blog post, care guide and help topic,
  and had reached 10,232 of the 10,240 bytes CloudFront allows. Those pages are
  now matched by their `/blog/`, `/care/` and `/help/` prefix, as the
  pet-safety pages already were, so the function is 8,245 bytes and a new guide
  adds nothing to it. Every URL gets the same page or the same 404 as before; a
  mis-capitalized guide URL now gets the prerendered page instead of the app
  shell. Ships with this release's Terraform apply.
- **A real `/llms.txt` (#1108).** The path fell through to the 404 page as
  `text/html`; it now serves the file as `text/plain; charset=utf-8`.

## [0.48.0] - 2026-11-05

**Twelve new care guides, reminders on your own time zone, and a fuller
Privacy Policy.** Eight watering guides and four holiday plants join the care
guides, and the six holiday guides link to each other. Reminders and calendar
dates now use your own time zone instead of UTC. The Privacy Policy says more
about what website analytics records and names the time zone the app saves.
The Privacy text changed (#1085, and this release), so its effective date is
this release's.

- **The Terraform plan is small.** `infrastructure/` changed since 0.47.0 in
  one file: `modules/frontend/functions/spa-router.js` adds 12 prerendered
  `/care` routes (#1083, #1089). Expect an in-place update of the `spa-router`
  CloudFront function and the usual Lambda updates, with nothing added or
  destroyed. No stored data is migrated. Notification-settings rows gain a
  `timezoneChosen` field as they are written (#1092); older rows read as not
  chosen.
- **The Privacy effective date is November 5, 2026 (release 0.48.0).** Set by
  hand in `PrivacyPage.tsx`. The Terms did not change, so `termsEffective.json`
  stays at November 3, 2026 (release 0.47.0). The account-deletion page's
  text changed (#1096), so its date moves from September 2 to November 5,
  2026, also set by hand in `AccountDeletionPage.tsx`.
- **The website gets every change at this tag; the apps get them only with a
  store build.** The next store upload is 0.48.0, build 4800.

### Added

- **Eight new care guides that answer "how often to water" (#1083).** String of
  pearls, prayer plant (Maranta leuconeura), croton, Chinese money plant,
  peperomia (the baby rubber plant), alocasia, cast iron plant and corn plant
  now have `/care` pages. Each cites the university extension or RHS pages it
  was written from, read on 2026-11-03. None gives a day count for watering,
  because none of those sources does. Each says which dryness check to use.
- **A pet-safety page for peperomia (#1083),** citing the ASPCA's "Baby Rubber
  Plant" listing (Peperomia obtusifolia, non-toxic to cats and dogs). String
  of pearls, prayer plant, croton and Chinese money plant have no ASPCA
  listing of their own, so their pet line reads "Unknown".
- **Care guides for four holiday plants: amaryllis, Norfolk Island pine,
  cyclamen and kalanchoe (#1089).** People search for these in November and
  December. Each guide answers "how often to water" first and cites the
  Clemson, Iowa State, UF/IFAS and NC State extension pages it was written
  from, read on 2026-11-04. Each also has a pet-safety page citing the plant's
  own ASPCA listing. The amaryllis row cites "Barbados Lily" (Hippeastrum),
  the genus sold for the holidays, and not ASPCA's "Amaryllis" listing, which
  names a different genus.

### Changed

- **The six holiday care guides now link to each other (#1091).** The
  poinsettia, Christmas cactus, amaryllis, Norfolk Island pine, cyclamen and
  kalanchoe guides each name the other five in a line under "Keeping it alive
  when you share a home". The poinsettia's related plants now include the
  amaryllis, and the Christmas cactus's include the kalanchoe.
- **The spider plant care guide's title now leads with "How often to water a
  spider plant" (#1088).** That query put the page at about position 5 in the
  week to 2026-11-03, with no clicks, and it was the only ranking watering
  guide whose title still opened with "Spider Plant Care". The page's content
  is unchanged.
- **"Prayer plant" and "maranta" now mean Maranta, not calathea (#1083).** The
  calathea guide and its pet-safety row no longer carry those names, so a
  search for either no longer answers with calathea's verdict.
- **The Privacy Policy now lists what Google Analytics records toward a paid
  plan (#1085).** It said six steps with no detail. It now names the
  content-page sign-up clicks (the kind of page, where the link was and, on a
  care guide or pet-safety page, that page's plant), how a first plant was
  added, and the 14-day Garden trial, and it no longer mentions the removed
  "See how it works" link. Both locales.
- **The Privacy Policy says the app saves your time zone.** A new line under
  "What we collect" says the app saves the time zone your browser or phone
  reports when you have not picked one, what it is used for (reminder times,
  quiet hours, dates in our emails, calendar dates), where to change it, and
  that it is in your data export and deleted with your account. English and
  Spanish. It describes #1092.
- **Care guides are no longer in the JavaScript bundle (#1087).** The 41
  guides were one 53 kB (brotli) chunk that every `/care` and `/pet-safe`
  visitor downloaded in full. The browser now gets a 2.5 kB index of names and
  quick facts, and each guide page carries its own guide as JSON in its
  prerendered HTML (about 0.4 kB more per page). Navigating to a guide from
  inside the app fetches that page. The prerendered pages are otherwise
  unchanged. All JS combined drops from 718.4 to 667.6 kB, so new guides no
  longer spend that budget. A guide your browser has never opened will not
  open offline.
- **The dashboard says when nothing is due this week (#1093).** When
  every task was more than 7 days out, it said "No tasks yet. Add tasks to
  your plants". It now says "Nothing due this week" with the next task and
  its date. "No tasks yet" shows only when the household has no tasks.
  English and Spanish.
- **Help, email and push text match what the app does (#1096).** The
  account-deletion email no longer suggests a deleted account can be
  restored: it says it cannot be, and to write to us if you did not ask for
  the deletion or are still being charged. Help says the app saves your time
  zone for quiet hours (#1092), that the app is available in Spanish, and that
  Preferences has a language picker. The account-deletion page says a paid
  plan whose household has only you is canceled at once, and the Spanish
  deletion guide names the buttons a Spanish reader sees. "Settings → Billing"
  reads "Settings → Plan status" outside the Terms. English and Spanish.

### Fixed

- **Reminders arrive in your own time zone (#1092).** Anyone who never opened
  Settings, Notifications had reminders on UTC, so the daily email came around
  3 to 4 a.m. Eastern and counted days by the UTC date. The app now saves the
  time zone your browser or phone reports, but only while you have not picked
  one, and it changes no other setting. A zone you pick is never changed.
  Accounts from before this release that still read UTC count as not picked,
  so someone who chose UTC on purpose is switched once and keeps UTC if they
  pick it again.
- **Calendar dates match the app (#1092).** The calendar link wrote each
  task's all-day date from the UTC day, so in the US most tasks showed a day
  late in Google or Apple Calendar. Each date now uses the day in your
  notification time zone.
- **Google Analytics no longer credits a purchase to Stripe (#1086).** The
  page a buyer returns to after Stripe Checkout or the billing portal now
  reports our own site as its referrer instead of `checkout.stripe.com`, so
  the `purchase` it records stays with the search, ad or page that brought
  the buyer.
- **A server error no longer signs you out (#1093).** A 5xx or 429
  response at launch or during a token refresh used to end the session, in
  the iPhone app too. Now only a 400, 401 or 403 does. Other errors keep you
  signed in, and the page shows its usual error with a way to retry.
- **Plant pages show each task's real last-care date (#1093).** Care
  just outside the 10 newest entries read "0 done · last never", and a run of
  misting could show "No watering has been logged". Each task now shows its
  real last date, "none in last 10" when that is all the page knows, and
  "never" only when it is true.
- **The sitter page says so when Done fails (#1093).** A failed Done
  stopped the spinner and said nothing. It now announces "That didn't save.
  Check your connection and tap Done again.", and the task stays undone.
- **Saving a plant or task while offline fails right away instead of
  spinning (#1095).** Offline, Add Plant, Edit Plant, Add Task and Edit Task
  spun with no end, and Snooze closed its sheet with nothing changed and
  nothing said. A save left behind by Cancel could still land on reconnect, so
  a plant added again came back twice. These saves, and Snooze on the Tasks
  page and on plant rows, now send nothing while offline and say "You're
  offline. Nothing was saved. Try again once you're connected." What you typed
  stays in the form, and nothing is sent later. Care marked done still waits
  for the connection, and the offline notice now says which is which. English
  and Spanish.
- **Care and pet-safety pages read correctly with a screen reader (#1094).**
  The "At a glance" list on every care guide was malformed, so a screen
  reader could not pair each label with its value; it is now a valid list
  under its own heading (WCAG 1.3.1). The sign-up box on `/care` has a
  heading, and the emergency box on each pet-safety page no longer puts a
  heading ahead of the page title. On phones, the first link after "Skip to
  main content" is no longer hidden under the sticky header (WCAG 2.4.11).
- **The Spanish dashboard names the next task in Spanish (#1098).** The
  "Nothing due this week" line from #1093 showed the English task type
  ("Lo próximo: Water Fern…"). It now uses the app's Spanish task names
  ("Lo próximo: Regar (Helecho)…"). Custom task names stay as typed.
- **The care report says what it counts (#1098).** Its header said "Older care
  is not counted here", though last care now reads each task's own last date.
  It now says counts and streaks cover the plant's last 10 logged completions
  and last care covers all of its history.

<!-- internal: #1082 #1084 -->

## [0.47.0] - 2026-11-03

**Perenual is off in production, the pet-safety pages quote the ASPCA less,
and the Terms name who runs the service.** A data license audit on 2026-11-03
found that Perenual's free plan and the ASPCA's pages allow personal,
non-commercial use only, so production stops calling Perenual and the
pet-safety pages quote only each listing's clinical signs. The Privacy Policy
says what Plant.id may do with photos. The Terms text changed (#1078), so
their effective date is this release's. Also in this release: more care guides
and pet-safety pages answer what people searched, every content sign-up link
is counted, and four dependency majors.

- **The Terraform plan is small.** `infrastructure/` changed since 0.46.0 in
  three files: the production tfvars drop `perenual_api_key_parameter_name`
  (#1077), the staging tfvars set `app_store_billing_enabled = "1"` (#1064),
  and `modules/frontend/main.tf` adds a staging-only `images` cache policy
  with `count` and a `moved` block (#1066), which is `count = 0` in
  production and plans nothing there. In production, expect the usual Lambda
  updates, with `PERENUAL_API_KEY_PARAMETER_NAME` going from the parameter
  name to `""` on `plants`, `notifications`, `species` and `reminders`, and
  nothing added or destroyed. The inbound mail forwarder's `FORWARD_TO`
  variable also changes, because its SSM parameter was changed outside
  Terraform; the plan shows it as a sensitive value. No stored data is
  migrated.
- **The Terms effective date is November 3, 2026 (release 0.47.0).**
  `check-terms-effective-date.mjs --fill` set `termsEffective.json` to this
  release.
- **The website gets every change at this tag; the apps get them only with a
  store build.** The next store upload is 0.47.0, build 4700.

### Added

- **Seven more pet-safety pages quote their own sources (#1068).** Jade plant,
  philodendron, calathea, Boston fern, anthurium, Chinese evergreen and money
  tree are the next pages by Search Console impressions after the first
  eight (90 days to 2026-10-30, positions 30 to 54, no clicks). Each now
  quotes its ASPCA listing's plant family, and other common names where the
  listing gives them. The four toxic ones also show the listing's toxic
  principles and quote its clinical signs (#1068 also quoted the advice line,
  which #1077 took back off before release). Each page shows a horse verdict
  where the listing states one. NC State Extension's Plant Toolbox is added
  as a second source where it has a matching page, with its poison parts on
  the three toxic plants that have one. Each page now lists similar plants
  that the ASPCA cites as non-toxic, and related plants to look up, which
  adds internal links. Money tree leaves out the listing's "Money Plant"
  name, because that name usually means pothos or jade, and both are toxic.
  Every value was read off the live pages on 2026-10-31 and is pinned in
  `petToxicity.test.ts`. No verdict changes.

- **Every sign-up link on the content pages is counted, and a care guide's
  plant is carried into the first run (#1062).** The care guide's sign-up box, the
  pet-safety page's, the blog post's and the shared header's "Try the app"
  link now send GA4 `landing_cta_click`, as the home page's two buttons
  already did. They use their own parameters (`cta_source`, `cta_placement`,
  `cta_plant`) and never the home page's `cta`, and they pass through the
  same consent, Global Privacy Control and Do Not Track checks. Care guides
  also get a "Remind me to water my …" link inside the "At a glance" water
  row, so a sign-up link is on the first screen of a phone and a laptop. A
  guide or pet-safety link for one of the first run's ten one-tap plants goes
  to `/register?plant=<slug>`. The first run then lists that plant first and
  says why. Nothing is added until the person taps it, and the sign-up steps
  are unchanged. Unknown values are ignored and never shown.

- **The eight most-seen pet-safety pages quote more of their own sources
  (#1057).**
  Each plant's ASPCA listing now also gives its other common names and plant
  family. (#1057 also quoted the six toxic listings' own line on what to do;
  #1077 took that line back off before release, see Changed.) NC State
  Extension's "Poison Part" values (which parts of the plant are poisonous)
  are quoted where its page gives them, and those five pages answer "Which
  parts of … are poisonous?" in their FAQ. Every value was re-read off the
  live pages on 2026-10-29.

### Changed

- **Every care guide cites where its advice comes from (#1079).** All 33 care
  guides list their sources (US extension pages or the RHS) under "Where this
  care advice comes from", and a test fails if a guide has none. Lines that
  conflicted with the sources were corrected, and day intervals no source
  gives were removed, which changed the search title or description on 21
  guides.
- **Perenual is off in production, and nothing credits it (#1077).**
  Perenual's free plan is licensed for personal use only, and Family
  Greenhouse is a paid product (data license audit, 2026-11-03). The
  production tfvars no longer name the Perenual key parameter, so the
  `plants`, `notifications`, `species` and `reminders` Lambdas get an empty
  `PERENUAL_API_KEY_PARAMETER_NAME`, every Perenual path reports unset, and no
  key is read and no call is made; the app falls back to its own species
  catalog and care guides. The cache-only species peek (the Move Day hardiness
  hint and archive restore) no longer serves rows cached while the key was on.
  The footer no longer says plant data is powered by Perenual. The SSM
  parameter that holds the key is not managed by Terraform; deleting it is a
  separate owner step.

- **The pet-safety pages quote the ASPCA once and say we are not affiliated
  (#1077).** The ASPCA's terms allow personal, non-commercial use only.
  Titles no longer end in "ASPCA verdict" and descriptions no longer lead with
  the ASPCA. The listing's own note and advice lines are no longer reprinted;
  the clinical signs are the one passage quoted, beside a link to the listing.
  The plant-list caveat, the FAQ answers and the hotline fee are in our own
  words, and every page says Family Greenhouse is not affiliated with or
  endorsed by the ASPCA. A test checks this on every published page. No
  verdict changes.

- **The Privacy Policy says what Plant.id's terms let it do with photos
  (#1077).** Plant.id is run by FlowerChecker s.r.o. (Kindwise). Its API terms
  take a non-exclusive, unlimited and irrevocable license to submitted photos,
  for commercial use including model training, showing them to its other
  customers and sharing them under CC BY-SA 4.0. The privacy page now says so,
  in English and Spanish, and its effective date is November 3, 2026.

- **The Terms name who runs the service, disclose paid links, and say they
  are not veterinary advice (#1078).** A new "Who runs the service" section names
  Chelsea Kelly-Reif in California and the support address. A "Paid links"
  section says plant pages on the website may carry a shop link labeled
  "Paid link" that earns a commission, and that the apps do not show them
  (ADR 0038; no program is configured today, so none render). Limitations
  adds that nothing here is veterinary advice and to call a vet or the ASPCA
  Animal Poison Control Center if a pet may have eaten a plant. English and
  Spanish. The Terms text changed, and takes effect with this release.
- **Staging opens Apple In-App Purchase, ahead of production (#1064).**
  `infrastructure/environments/staging/terraform.tfvars` sets
  `app_store_billing_enabled = "1"`, so after the next manual cd-staging run
  the staging billing Lambda gets `APP_STORE_BILLING_ENABLED = "1"` and the
  three `/billing/app-store/*` routes stop answering 404 there. This is packet
  step 11: a Sandbox purchase, restore and cancel against staging before
  production is touched. Production's tfvars is unchanged, and no secret is
  added, because Apple's signed data is verified against the pinned Apple
  Root CA - G3 (ADR 0041).
- **Third Search Console pass: three more care guides lead with the answer,
  and four near-page-one guides get links from related guides (#1063).** Search
  Console page and query data for the 28 days to 2026-10-29 had the heartleaf
  philodendron (position 14), money tree (10, and 6 in the last 7 days) and
  nerve plant (8) guides near page one without the answer-first title. Their
  titles, descriptions and H1s now lead with each guide's own "At a glance"
  watering line, and the money tree's with its ASPCA pet-safety verdict,
  which is what its searchers asked. The ZZ plant, monstera, bird of paradise
  and aloe vera guides, already retitled by the first two passes and being
  measured until 2026-11-27, are unchanged. They gain one inline link each
  from the money tree, parlor palm and sago palm guides, where the linked
  plant shares the watering rhythm or suits the spot being described. No
  plant facts change.
- **Search titles answer the question people searched (#1055).** From 90 days of
  Search Console data (2026-07-31 to 2026-10-28), the ZZ plant, monstera,
  snake plant and English ivy care guides get titles, descriptions and H1s
  that lead with what searchers asked ("how often to water zz plant" was 96
  impressions at position 10 with no clicks). Every answer is the guide's own
  "At a glance" line. Care guides take an optional `heading`, which is both
  the H1 and the Article headline. The overwatering post's description says
  overwatering causes yellow leaves, which the post already states. No plant
  facts change.
- **Second Search Console pass: five more care guides and every pet-safety
  page (#1058).** From the same 90 days (4,043 impressions, 18 clicks), the aloe vera,
  spider plant and pothos guides lead with the watering answer their searchers
  asked for, the anthurium guide with why it stops flowering ("anthurium no
  flowers" was its top query) and the bird of paradise guide with "plant care".
  The aloe vera and bird of paradise titles no longer ask "Is it pet-safe?",
  which the pet-safety pages answer. Pet-safety titles, descriptions and H1s
  read "Is peace lily toxic…" instead of "Is Peace lily toxic…", "African
  violet" keeps its capital, and each description says the page gives the
  numbers to call if a pet ate some. Verdicts, their ASPCA sources and the
  155-character budget are unchanged.
- **Third Search Console pass: nine more care guides and the vacation post
  (#1060).**
  From the same 90 days, ten pages had 213 impressions between them at
  average positions 24 to 69 and no clicks. The Christmas cactus, jade plant,
  peace lily, rubber plant, hoya, Chinese evergreen, Boston fern, moth orchid
  and fiddle leaf fig guides now lead their title, description and H1 with
  the answer to their top query, taken from their own "At a glance" line
  (watering, light or the ASPCA pet verdict). The vacation post is now titled
  "How to keep indoor plants alive while on vacation" ("keeping indoor plants
  alive while on vacation" was 28 of its 54 impressions), and its description
  gives the post's answer for each trip length. No plant facts change.

### Fixed

- **Staging can deploy again (#1066).** cd-staging run 41136306730 stopped with
  CloudFront 409 `CachePolicyInUse`: staging had not applied since
  2026-09-04, so it got #855's removal of the `/plants/*` behavior and #940's
  removal of the images cache policy in one apply. Terraform deleted the
  policy before it updated the distribution that still used it. The
  `images` cache policy is back, in staging only (`count`, with a `moved`
  block to `[0]`), so the next staging plan updates the distribution and
  destroys nothing. Production deleted its copy under #940 and plans no
  change from this. A later change removes the block once staging's
  distributions no longer use the policy.

- **Two iPad layout bugs (#1065).** In the iOS app on iPad, a scrolled page's text
  showed through, faded, behind the screen's title: the tab bar floats above
  the navigation bar there, so the bars are taller than the system's soft
  scroll-edge fade. On iPad the app now uses the hard scroll-edge style, an
  opaque backdrop under the whole bar area; iPhone keeps the soft fade. In
  Settings > Notifications, the quiet-hours Start, End and Timezone fields
  sat at three heights at tablet and desktop widths, because the row aligned
  them to the bottom and their helper text differs in length. They now share
  a top edge. In iOS WebKit a time field also keeps its native minimum width
  and draws shorter when empty, so Start ran under End on iPad; on iOS the
  time fields now size like the text fields beside them. A Playwright spec
  checks the row at three iPad sizes.

- **Xcode Cloud builds no longer fail before they start (#1061).** Every push to
  `main` failed at "Could not resolve package dependencies", because the
  Capacitor plugins that `CapApp-SPM` resolves live in `node_modules`, which a
  fresh clone does not have. `frontend/ios/App/ci_scripts/ci_post_clone.sh`
  now installs Node 22, runs `npm ci`, makes the production web build from
  the committed public values in `.env.mobile.production.example` (with iOS
  push on, as in local release builds) and runs `npx cap sync ios`, after the
  same `--production` validation as `npm run mobile:release`. The iOS
  project's `Package.resolved` is now committed too: Xcode Cloud resolves
  packages with automatic resolution off and stops without it. Internal, no
  user-facing change.
- **`npm run mobile:release` no longer builds an unsigned Android bundle
  without saying so (#1056).** It used to print "Unsigned Android release bundle
  built" every time, signed or not, and Gradle builds an unsigned AAB without
  failing when any `ANDROID_UPLOAD_*` variable is missing. The build now stops
  before it starts when a signing variable is missing or the keystore file
  does not exist. `ALLOW_UNSIGNED_RELEASE=1` allows an unsigned local smoke
  build. After `bundleRelease` it checks the AAB with `jarsigner -verify` and
  matches the signer's certificate to the configured key alias. It prints
  whether the bundle is signed and with which alias, and fails on an unsigned
  or wrongly signed bundle. Secret values are never printed
  (`scripts/check-android-release-signing.mjs`).

### Security

- **`follow-redirects` 1.16.2 in the frontend (#1067).** Clears
  GHSA-mrwp-f3q8-3g9p (high), which covers 1.16.0 through 1.16.1. It comes
  in through `axios`, whose `^1.16.0` range already allows the fix, so only
  the lockfile changes. The advisory was failing the pre-push `audit` step
  for every push.

### Dependencies

- **Four major versions, all green in CI on `main` before this release.**
  `@sentry/react` 10.76.2 to 11.7.0 in the frontend (#991),
  `@sentry/aws-serverless` 10.76.2 to 11.6.0 in the backend (#989), and the
  dev-only `msw` 2.15.0 to 3.0.3 (#992) and `vite-plugin-pwa` 1.3.0 to 2.0.0
  (#978). `react-dom` and `@types/react-dom` go from 19.2.x to 19.3.0 (#973).
- **Minor and patch bumps.** `qs` 6.16.2 and `express` 4.22.3 (#1053),
  `fast-uri` 3.1.9 (#1029), `undici` 8.12.3 (#1031), `serialize-javascript`
  7.1.4 (#1030), Kotlin 2.4.21 for Android (#998), and the 24-package
  dev-dependencies group (#1059).

<!-- internal: #995 #1015 -->

## [0.46.0] - 2026-10-29

**Free trials no longer stack, and the day-10 and day-14 trial emails go out
in production.** A household on the 14-day no-card Garden trial that starts a
paid plan is first charged on the trial's own end date, not 14 days later. The
Terms of Service now cover buying through Apple In-App Purchase on iPhone, and
the In-App Purchase code ships with every switch off. The Terms text changed
(#1048, #1050, #1051), so their effective date is this release's.

- **The Terraform plan is larger than usual.** `infrastructure/` changed since
  0.45.0: the three `/billing/app-store/*` API routes are new (they answer 404
  while `app_store_billing_enabled` is "0", as it is in production), the
  `billing` Lambda gets `APP_STORE_BILLING_ENABLED = "0"`, the `digests` Lambda
  gets `TRIAL_LIFECYCLE_EMAILS_ENABLED`, and the daily `trial-emails` rule goes
  from `DISABLED` to `ENABLED`. Expect 3 routes to add and the 19 Lambda
  updates plus the one rule change, with nothing destroyed. No stored data is
  migrated.
- **The trial emails start with this deploy.** At the first daily run, a
  trial ending in 4 days or fewer gets the day-10 email and a trial that ended
  in the last 3 days gets the day-14 email; older trials are not mailed. Set
  `trial_lifecycle_emails_enabled = false` and deploy again to stop them.
- **The Terms effective date is October 29, 2026 (release 0.46.0).**
  `check-terms-effective-date.mjs --fill` set `termsEffective.json` to this
  release.
- **The website gets every change at this tag; the apps get them only with a
  store build.** The iPhone app gains the `NativePurchases` StoreKit plugin
  (#1047), unused while the build's `VITE_APP_STORE_PURCHASES` is false. The
  next store upload is 0.46.0, build 4600.

### Added

- **Apple In-App Purchase for Garden and Greenhouse in the iPhone app, off by
  default (#1047).** Garden ($4.99 a month) and Greenhouse ($9.99 a month) can
  be bought through Apple beside Stripe on the website (ADR 0041). Nothing
  changes for anyone until three switches are on: `app_store_billing_enabled`
  in Terraform (the `/billing/app-store/purchase-intent`, `/transactions` and
  `/notifications` routes answer 404 until it is "1"), the build's
  `VITE_APP_STORE_PURCHASES`, and the `NativePurchases` plugin, which every
  build now registers. Apple's state lives on the household row, written only
  from Apple-signed data verified against Apple's pinned root, and the
  entitlement is the stronger of Stripe and Apple. A household with a live
  Stripe subscription cannot buy through Apple, and web checkout refuses a
  household with an active App Store subscription. Not built: Google Play
  Billing, annual App Store products and introductory offers.

### Changed

- **The Terms of Service say paid plans can be bought on iPhone through Apple
  In-App Purchase (#1048).** The Plan status section now reads, in the owner's wording:
  "Paid plans are available on our website and, on iPhone, through Apple
  In-App Purchase. Purchases made through Apple are billed and managed by Apple
  under Apple's terms." It replaces "Paid plans are not sold inside the mobile
  apps", which would be false once the App Store build sells Garden and
  Greenhouse (ADR 0041). The Spanish Terms carry the same change. No price
  changed. In-App Purchase itself stays off until its three switches are
  turned on. The cancellation section now says that a subscription bought
  through Apple is cancelled in the iPhone's Settings, under the Apple Account's
  Subscriptions, and that Apple handles that cancellation and any refund. The
  Terms text changed, and takes effect with this release.

- **Free trials no longer stack (#1050).** A household on its 14-day no-card Garden
  trial that starts a paid plan used to get 14 more free days on top, so its
  first charge could come 28 days after it signed up. Its Stripe trial now ends
  on the no-card trial's end date: it adds a card at checkout and is first
  charged that day. With less than 48 hours 30 minutes of the no-card trial
  left (Stripe's minimum for a trial end, plus the life of the checkout), or
  after it has ended, checkout charges at once. A household that never had the
  no-card trial keeps the 14-day card trial on its first subscription. Apple
  In-App Purchase (still off) is unchanged: its products have no introductory
  offer, so buying in the iPhone app ends the no-card trial and Apple charges
  at once.
  `GET /billing/me` adds `checkoutTrialEndsAt`, and Settings → Billing says
  "Add a card now; your first charge is on {date}". The pricing FAQ, the
  pricing and landing pages, the help article and the Terms (Free trials, Plan
  status, Refunds) say the same in English and Spanish. The Terms text changed,
  and takes effect with this release.

- **The day-10 and day-14 trial emails are on in production (#1050).**
  `trial_lifecycle_emails_enabled = true` in the production tfvars sets
  `TRIAL_LIFECYCLE_EMAILS_ENABLED` on the `digests` Lambda and turns the daily
  `trial-emails` rule from `DISABLED` to `ENABLED`. The day-10 email now names
  the first charge the same way checkout does: start Garden before the cutoff
  date and the first charge is the trial's end date; later, or after the trial,
  it is the day you start. Production runs 0.45.0, whose digests build has the
  `trialEmails` job, and the switch takes effect when this release's Terraform
  apply runs.

- **The Terms of Service say what is different about a purchase made through
  Apple (#1051).** A new section, "Purchases made through Apple", follows Refunds: a
  subscription bought in the iPhone app has no free trial (the App Store
  products have no introductory offer), Apple charges when the purchase is
  confirmed, and buying ends any no-card Garden trial; Apple bills, renews,
  retries failed payments, and handles price changes, refunds and
  cancellations, so the card, failed-payment, price-change and refund sections
  apply only to subscriptions bought on the website; and deleting an account
  does not cancel an Apple subscription. The Spanish Terms carry the same
  section. No price changed and In-App Purchase stays off. The Terms text
  changed, and takes effect with this release.

## [0.45.0] - 2026-10-24

**The free Seedling plan is now 8 plants and 2 people; households created
before 2026-10-24 00:00 Pacific keep 20 and 3.** A new household can add its
first plant with one tap, from the first run or from an empty dashboard, and a
free household planning a trip is shown what Garden adds. The eight most-seen
pet-safety pages quote their ASPCA listing and a second extension source. The
Terms of Service changed (the free limits), so their effective date is this
release's.

- **The Terraform plan is the usual one.** Nothing under `infrastructure/`
  or `.github/` changed since 0.44.0, so the changes are the 19 Lambda
  `GIT_SHA` updates: expect `Plan: 0 to add, 19 to change, 0 to destroy.`
  Anything else means stop. No stored data is migrated: the limits rule reads
  each household row's own `createdAt`.
- **The limits cutoff is already in the past when this ships.** The cutoff
  is fixed at 2026-10-24 00:00 Pacific (`SEEDLING_LIMITS_CUT_AT`), so a free
  household created earlier today, before the deploy, gets 8 and 2 once this
  release is live. Tag it today; a later tag widens that window.
- **The Terms effective date is October 24, 2026 (release 0.45.0).** The
  Terms text changed in #1044 (the free limits), so
  `check-terms-effective-date.mjs --fill` set `termsEffective.json` to this
  release.
- **The website gets every change at this tag; the apps get them only with a
  store build.** No native iOS or Android code changed. The next store upload
  is 0.45.0, build 4500.

### Added

- **The houseplant shortcut on an empty dashboard (#1043).** A household with no
  plants now sees the same one-tap common-houseplant grid in the dashboard's
  "Your plants" card, with a link to the full Add Plant page beside it. It
  shows only to a member of the household and only on a settled empty read.
  GA4 `first_plant_added` reports these taps as `dashboard_empty`.

- **Pick a common houseplant in the first run (#1041).** The first screen after
  creating a household now opens with ten common houseplants from the care
  guides. One tap saves the plant with its scientific name as the species and
  a watering reminder at the low end of its guide's range, starting one
  interval out. The typed form, the full Add Plant page and Skip are all still
  there. Plant names are in English and Spanish. Measured before this: 37 of
  43 households had never added a plant.
- **"Going away?" on the sitter-link form (#1041).** A free household that types a
  link longer than its plan allows, already has its one live link, or arrives
  from the dashboard is shown what Garden adds for a trip (longer and more
  links, the printable brief, sitter photos, the return recap) with the
  catalog's monthly price and a button to Settings → Billing. A member gets
  the existing ask-an-admin button, and the apps show no price. The free
  7-day link is never blocked: the prompt offers to set the length back.
- **"Going away soon?" on the dashboard (#1041).** A dismissible card that leads to
  the sitter-link form, shown when the household has plants and no live link.
- **GA4 `first_plant_added` (#1041)**, beside `household_activated`, with only how
  the first plant was added (`common_plant`, `typed` or `full_form`). Same
  consent rules as every other GA4 event.

### Changed

- **The free Seedling plan is 8 plants and 2 people, and existing households
  keep 20 and 3 (#1044).** The owner's decision of 2026-10-23 (ADR 0040), after the
  outside households turned out to hold 5 to 9 plants with one or two people.
  A household whose row was created before `SEEDLING_LIMITS_CUT_AT`
  (2026-10-24 00:00 Pacific) keeps 20 plants and 3 members while it is on
  Seedling; the rule compares the row's own `createdAt` on read, so no
  production row is migrated. As before, a cap only blocks the next add:
  nothing is removed, hidden or locked, and every plant stays editable. At the
  cap, the Add Plant page and the Household page's invite section now show the
  locked-feature card before the form, with the count, the free way to make
  room, and Garden at its catalog price ($4.99 a month) through the existing
  checkout; the apps show no price. Settings → Billing tells a grandfathered
  household why its meters say 20 and 3, the billing and trial emails name the
  household's own caps, and a refused join tells the joiner to ask the person
  who invited them. Every public statement of the free limits (landing, sign-up,
  pricing, FAQ, help, blog, care guides, page metadata, the social card, and
  the Terms) says 8 and 2 in English and Spanish. The Terms text changed, and
  takes effect with this release. Garden and Greenhouse are unchanged.
- **The eight most-seen pet-safety pages go deeper (#1042).** Aloe vera,
  snake plant, peace lily, spider plant, pothos, Christmas cactus, monstera
  and bird of paradise now quote their ASPCA listing's toxic principles and
  clinical signs word for word, show a horse verdict where the listing states
  one, add NC State Extension's Plant Toolbox as a second source, list similar
  plants with cited non-toxic verdicts and related plants with their own
  verdicts, and answer common questions in an FAQ. Everything new comes from
  the pet-toxicity table, and a build check rebuilds each element from it. A
  second source can only agree with an ASPCA non-toxic verdict, never supply
  one. The hotline box stays first.

## [0.44.0] - 2026-10-23

**The landing page names the product, sign-up asks for the password once,
and a household on the no-card trial sees Garden as its plan.** Nine new care
guides and eleven more plants in the pet-toxicity table (39
`/pet-safe/<plant>` pages, 28 before), each verdict read from its own ASPCA
listing; every pet-safety page now opens with both poison hotlines, and care
guides open with the answer. The pricing page prints both monthly prices
before the plans load, the Gift link is hidden while no gift can be bought,
and sign-in loads faster on phones. A security update to `zod` (GHSA-mrhx-c7xc-m3w5) ships
in the frontend and the backend. The no-card trial emails ship switched off.

- **The Terraform plan is not the usual one.** Three PRs changed
  `infrastructure/` since 0.43.0. Expect `Plan: 3 to add, 21 to change, 0 to
destroy.`: the 3 adds are the trial-emails EventBridge rule (created
  `DISABLED`), its target and its Lambda permission (#1008); the 21 changes
  are the 19 Lambda `GIT_SHA` updates, the Lambda dead-letter queue policy
  (which now names the new rule, #1008) and the `spa-router` CloudFront
  function (nine new `/care/<plant>` paths, #1007, #1022). Anything else means
  stop. No stored data is migrated and no API contract changes. The Terms of
  Service text is unchanged, so their effective date stays 0.38.2's
  (October 2, 2026).
- **The trial lifecycle emails ship off.** `trial_lifecycle_emails_enabled`
  is `false` in the production tfvars, so the digests Lambda gets no
  `TRIAL_LIFECYCLE_EMAILS_ENABLED` variable and the daily rule never fires.
  The owner steps to turn it on are in `docs/billing.md`, "The trial
  lifecycle emails".
- **The website gets every change at this tag; the apps get them only with
  a store build.** No native iOS or Android code changed (the only file under
  `frontend/ios` or `frontend/android` is the new `.greenlight.yml` scanner
  baseline, #1033). The next store upload is 0.44.0, build 4400.

### Added

- **Nine cited pet-safety care guides (#1007, #1022).** African violet,
  poinsettia, sago palm and asparagus fern (#1007), then haworthia, burro's
  tail, blue echeveria, begonia and lily (#1022), each at `/care/<plant>`
  with its own title and description, links from older guides and the
  sitemap. Care facts come from the extension pages named in each pull
  request; the pet verdicts come only from the pet-toxicity table. Lily is
  the first guide whose cat and dog verdicts differ. Jasmine has no guide,
  because its sources are not extension pages.
- **Eleven more plants in the pet-toxicity table, each with the ASPCA listing it
  was read from (#1011).** Alocasia, areca palm, corn plant, ponytail palm, begonia,
  cast iron plant, jasmine (Jasminum), blue echeveria, haworthia, burro's tail
  and schefflera were added on 2026-10-21 after reading each plant's own ASPCA
  page. The table now has 40 plants, 39 with a cited listing, so **39 public
  `/pet-safe/<slug>` pages are generated** (28 before). Verdicts for cats and
  dogs are exactly the listing's; the clinical signs in a toxic plant's note are
  the ones the listing names. Candidates with no listing of their own, or whose
  listing is ambiguous, were not added.
- **Trial lifecycle emails, off by default (#1008, ADR 0039).** A new
  household's no-card Garden trial can send two emails: on day 10, "your
  trial ends in 4 days", and on day 14, "you are back on Seedling, nothing was
  deleted". The counts in them come from rows the app already stores. Each
  has a one-click unsubscribe (`trial_notices`) and follows the existing
  quiet-hours, suppression and send-once rules. This amends ADR 0027
  decision 9. Nothing is sent in this release; see the note above.
- **Two more sign-up steps reach Google Analytics (#1012).** `email_confirmed`
  and `household_activated` go through the same consent check as the other
  conversion events and carry nothing beyond the scrubbed page address. The
  privacy page (English and Spanish) and `docs/analytics.md` now list six
  steps.

### Changed

- **Landing page: the headline names the product, and the hero has one
  sign-up button (#1035).** The headline now reads "Plant care for your whole
  household.", and the "I thought you watered it." quote moves into the
  subhead. The "See how it works" link is gone, and with it the
  `hero_how_it_works` Google Analytics value. The note beside the button now
  says there is no card, 14 days of Garden, the free plan's limits and the
  emailed code, instead of listing the form's fields. The hero sits higher on
  small phones. Spanish is updated.
- **Sign-up asks for the password once (#1035).** The register form drops
  "Confirm password" for a "Show password" toggle; the end-to-end register
  test and the post-deploy smoke now fill one field. A new test runs the real
  form with the real Google Analytics module: one `sign_up` on success, none
  on a refusal and none under Global Privacy Control.
- **A household on the no-card Garden trial is shown Garden, and its price
  (#1038).** Settings → Billing used to mark Seedling "Current plan" with a
  "Switch to Garden" button under the tier the household was already using,
  and its plan line led with "the free Seedling plan". The grid now marks
  Garden "Trying free until {date}" with a "Keep Garden" button, and the plan
  line leads with the trial. On the web, the dashboard trial notice now gives
  a household admin a "Keep Garden for $4.99 a month" button (or "Get Garden
  back" after the trial), using the catalog's price; members, the apps and a
  catalog with no published price get the plain link as before. The checks
  that decide what a household can buy are unchanged.
- **Care guides open with the answer (#1036).** On every `/care/<plant>`
  page the water, light and pets facts now follow the heading, ahead of the
  summary paragraph, and the page's one sign-up link moves from below the FAQ
  to just under them, reading "Get watering reminders for your <plant>". On
  `/pet-safe/<plant>` the hotlines and verdicts stay first, and the sign-up
  box now names the plant and offers watering reminders, in English and
  Spanish. The ZZ plant page lists "Zuzu plant" as its other name instead of
  "ZZ".
- **Every pet-safety page opens with both poison hotlines (#1034).** The
  emergency box now comes first on `/pet-safe/<plant>`, ahead of the
  verdicts, and on the unknown-plant view. It lists ASPCA Poison Control,
  (888) 426-4435, and Pet Poison Helpline, (855) 764-7661, as tap-to-call
  links, each with its fee in its own words ("A consultation fee may apply."
  and "$99 incident fee applies."), the date both pages were read
  (October 23, 2026), and a note that the ASPCA plant list says nothing about
  how much a pet ate. Spanish is updated. A build check fails if anything
  comes before the box, if a number and its link disagree, or if a paid link
  appears inside it.
- **Search titles for the overwatering post and the pet-safety pages (#1024).**
  The overwatering post is now titled "How to fix an overwatered plant: signs
  and a 2-minute check"; no care advice changed. Pet-safety pages are titled
  "Is {name} toxic to cats and dogs? ASPCA verdict" and their description asks
  "poisonous or safe for pets?" before giving the table's own verdict.
- **The Gift link and the `/gift` page no longer advertise gifts that cannot be
  bought (#1023).** Production has no gift price ids yet, so a signed-in buyer who
  pressed "Buy gift" got a `GIFT_NOT_CONFIGURED` error. The footer, the landing
  page header and footer and the pricing page now show the Gift link only when
  `GET /billing/plans` says a gift tier is available (the same check the
  checkout route runs), and `/gift` says "Gifts are not available yet" instead
  of the steps and the sign-in prompt. When the price ids are set the link and
  the page come back with no further change. Nothing in the billing code
  changed.
- **Sign-in loads faster on phones (#1037).** The sign-in form now loads its
  validation code when a field is first focused instead of before the page
  paints. The `zod` update below had pushed the mobile `/login` load past the
  4.3-second Lighthouse limit; the rules and messages are unchanged.
- **The gate now preflights the iOS and Android projects for store rejections (#1033).**
  A `greenlight` step in `npm run verify` and the `Lint` job runs Greenlight
  v0.2.0 (pinned by commit and module hash, built once with `go install`) as
  `preflight frontend/ios` and `playscan frontend/android` with `--exit-code`,
  so a CRITICAL or HIGH finding fails the build. It scans the two app projects
  only, never the repo root, where it reads test files and worktrees and
  reported false positives. Each run re-scans temp copies seeded with a missing
  privacy manifest, a removed baseline and a restricted `READ_SMS` permission to
  prove the step can fail. If the scanner cannot be built locally the gate says
  `SKIPPED: greenlight not installed` and does not count the step as passed; in
  CI a skip fails. One verified false positive is baselined, with its reason, in
  `frontend/ios/.greenlight.yml`: `import StoreKit` in the rating-sheet plugin
  matched the in-app-purchase rule, and the app sells nothing through Apple.
- **Internal, no user-facing change: Dependabot reads the root lockfile
  (#1013), and the root lockfile is back in sync with `size-limit` 14
  (#1021).** After #990 left the root `package-lock.json` on `size-limit`
  13, `npm ci` failed; #1021 moves `size-limit` and `@size-limit/file` to
  14.2.0 together.
- **Dependency updates.** `@sentry/react` 10.76.0 → 10.76.2 (#1020) and
  `size-limit` 13.1.1 → 14.2.0 (#990, development only) in the frontend; the
  `aws-sdk` group, twelve packages to 3.1147.0 (#1017), and
  `@middy/http-json-body-parser` 7.7.2 → 7.9.2 (#1018) in the backend; and
  the GitHub Action `zizmorcore/zizmor-action` 0.6.4 → 0.7.1 (#1016).

### Fixed

- **The pricing page shows the monthly prices before the plans load (#1026).**
  The plan grid is filled from the plans API, so the prerendered page and the
  first paint showed a spinner and no price, while the page's structured data
  said 4.99. A line with both monthly prices now shows while the plans load
  and is removed when the API answers. If the plans are unavailable or fail to
  load, the page still shows only the status notice.
- **Two blog posts no longer say the ZZ plant is toxic (#1025).** The ASPCA
  plant list has no ZZ plant entry, so its care page and the checker say
  Unknown (ADR 0011); the posts and the post listing now say there is no
  verdict. A new test fails if any post states a verdict for a plant the
  table cannot cite. The home page now links to the pet-safety checker.

### Security

- **`zod` 4.6.7 in the frontend and the backend (#1028).** Clears
  GHSA-mrhx-c7xc-m3w5 (high), which covers `zod` below 4.6.6 and is in the
  production dependencies of both. The `zod` 3.25.76 nested under
  `chromium-bidi` is a development dependency.
- **`vite` 8.3.5, development only (#1014).** Clears GHSA-587h-7wmj-h5pm,
  GHSA-698v-4r3x-3vcv, GHSA-r825-w8mm-5pxw and three Vite file-serving
  advisories from `npm audit`. `vite` is development tooling, and the
  built site does not include it.

## [0.43.0] - 2026-10-20

**The landing page now says what Family Greenhouse is and that a new
household gets 14 days of Garden with no card; the Android app gets the iOS
app's native surfaces; the iOS app asks for a rating at a good moment.** The
website changes are copy: the screen a visitor lands on, and three plant
pages (aloe vera, anthurium, bird of paradise). The app work reaches people
through store builds (0.43.0, build 4300), not through this tag's web
deploy, and no Android build has shipped. The rest of the release is
dependency updates and two internal fixes.

- **The Terraform plan is the usual one.** Nothing under `infrastructure/`
  changed since 0.42.0, so the changes are the Lambda `GIT_SHA`
  updates: 19 at 0.42.0, so expect `Plan: 0 to add, 19 to change, 0 to destroy.` Anything
  else means stop. No stored data is migrated and no API contract changes.
  The Terms of Service text is unchanged, so their effective date stays
  0.38.2's (October 2, 2026).
- **The paid plant-shop link ships off.** `frontend/src/config/affiliateLinks.json`
  is empty in this release, so no page shows a "Buy this plant" link until
  the owner sets an affiliate id (ADR 0038), and with it empty the plant
  pages render as they did before the link existed.
- **Android push stays off.** No Firebase credential is configured, so the
  backend sends nothing to Android and the app offers nothing until the
  owner's Firebase steps are done.

### Added

- **Plant pages: an optional "Buy this plant" paid link, off by default
  (ADR 0038).** The `/care/<slug>` guides, and `/pet-safe/<slug>` pages
  whose every verdict is a cited "non-toxic", can link to a hand-checked
  product page at The Sill or Bloomscape once an affiliate id is set in
  `frontend/src/config/affiliateLinks.json`. Each link carries
  `rel="sponsored noopener"`, a visible "Paid link" label and a one-line
  disclosure; there is no script or cookie, and it never renders inside
  the iOS or Android app. The config ships empty, so the site renders
  exactly as before until a program approves the account.
- **iOS app: asks for an App Store rating after care is recorded, and a
  Rate row (ADR 0036).** Once a person has marked care done three times
  (in the app or from a notification's Done button), the app asks StoreKit
  for Apple's own rating sheet, 1.5 seconds after the success toast. Never
  in the launch that recorded the first of those, never on a sign-in or
  setup screen, at most once per app version and at least 120 days apart;
  Apple then shows it at most three times a year and never in TestFlight.
  Nobody is asked whether they like the app first, and nothing is offered
  for a rating. Settings → About gains **Rate Family Greenhouse** ("Califica
  Family Greenhouse"), which opens the App Store's review form. Through a
  new app-target plugin, `NativeReview`, used only when the bridge lists it,
  so the website and older builds are unchanged (Android: below). All JS combined
  658.61 kB measured, within the 674 kB budget.
- **Android app: the native frame (ADR 0037).** The Android app gets what
  the iOS app's frame does, drawn with Material 3 in Jetpack Compose behind
  the same `NativeChrome` plugin: a top app bar with the screen's title, the
  back arrow and the Plants and Tasks menus and search, a navigation bar
  with Home, Plants, Tasks, Household and More, More and Settings as native
  lists, confirmations as Material dialogs, choices as modal bottom sheets,
  and Add care task as a modal bottom sheet. Back goes down a tab's stack,
  then to Home, then out of the app with predictive back; a web dialog still
  closes first. Every word still comes from the web's catalogs, in English
  and Spanish. Only in an Android build whose bridge lists the plugin; the
  website, iOS and older Android builds are unchanged.
- **Android app: the signed-out intro (ADR 0035).** The Android app opens
  signed-out on the same intro as the iOS app, drawn in Jetpack Compose: the
  three story pages and "Start with your household" with **Create account**
  and **I already have an account**, the same words in English and Spanish,
  and the same rules for when it shows. Back goes to the previous page and,
  from the first, onto the sign-in form. Text follows the system font size,
  TalkBack reads titles as headings and the dots as one "Page 2 of 4"
  control, and Remove animations stops the motion. Only in an Android build
  whose bridge lists the new `NativeIntro` plugin.
- **Android app: a rating ask after care is recorded, and the Rate row
  (ADR 0036).** The Android app asks at the same moments and by the same
  rules as the iOS app, with Google Play's own in-app review card; Play
  decides whether it shows and never says whether the person rated.
  Settings → About's **Rate Family Greenhouse** opens the Google Play
  listing. Only in an Android build whose bridge lists the `NativeReview`
  plugin.
- **Android app: Done and Snooze on a reminder, like iOS.** Android
  reminders now arrive as FCM data messages that the app draws itself, so a
  reminder about one task shows **Done** and **Snooze until tomorrow** in
  the person's language. A button opens the app, which acts on the task the
  same way an iOS button does, and an answered reminder is a no-op on the
  server. Reminders go in a **Care reminders** notification channel. Android
  push stays off: no Firebase credential is configured, so the backend sends
  nothing to Android and the app offers nothing until the owner's Firebase
  steps are done (`docs/native-push-setup.md`).
- **The store validator holds the Android app-target plugins.** Every Kotlin
  class annotated `@CapacitorPlugin` must be registered by `MainActivity.kt`
  and listed in the app-target table in `docs/mobile.md`.

### Changed

- **Landing page: what the product is, and the 14-day no-card trial, above
  the fold (#1001).** The hero eyebrow now reads "Shared plant care and
  watering reminders" ("Plant care and watering reminders" in hero variant
  B); the headline and subhead are unchanged, so the A/B test stays valid.
  The sign-up note under the hero button and the subtitle on the register
  page now say that a new household starts with 14 days of Garden and no
  card, then stays on the free plan. That trial already existed (ADR 0027);
  the page had never mentioned it. Spanish is updated with real
  translations. On phones the hero's top padding drops from 6rem to 3.5rem,
  which moves the sign-up button up by about 80px; larger screens are
  unchanged. No payment, billing or tracking code is touched, and the
  `landing_cta_click`, `sign_up`, `start_trial` and `purchase` events fire as
  before.
- **Plant pages: aloe vera, anthurium and bird of paradise expanded (#1002).**
  The care guides (`/care/<plant>`) and pet-safety pages
  (`/pet-safe/<plant>`) now state the signs the ASPCA lists, say to call
  your vet or a poison hotline, and carry new FAQs and links between the
  guides and their pet-safety pages. The aloe pages no longer say the gel is
  fine for pets: the ASPCA calls the gel edible but still lists the plant as
  toxic, so the copy now says the whole plant stays out of reach (guide,
  table note and the toxic-houseplants post). The anthurium page states that
  the listing is for Anthurium scherzeranum, and the bird of paradise page
  keeps its warning about the different shrub Caesalpinia gilliesii and says
  no listing is recorded for the white bird of paradise. The care guides have no Spanish yet.
- **Internal, no user-facing change: the trash test pins its clock (#999).**
  The "finishes an interrupted restore" test in `trashService.test.ts`
  depended on the real clock: once real time passed 2026-10-18 12:00 UTC the
  share link it creates (14-day expiry) outlived the test's day-45 purge and
  its last assertion failed. It now pins `Date` to the test's start. This is a
  test change.
- **Internal, no user-facing change: the release-record baseline (#1000).**
  `.github/release-record-baseline.txt` and `docs/release-record-gap.md`
  now record `v0.38.0` and `v0.38.1` as incomplete deploys with no GitHub
  Release, so the weekly Release record check stops failing for them.
  `v0.42.0` is deliberately not added; it needs a GitHub Release.
- **Dependency updates.** `react-router` 8.3.1 → 8.4.0 (#972) and
  `@sentry/react` 10.70.0 → 10.76.0 (#986) in the frontend;
  `@aws-sdk/client-sns` 3.1116.0 → 3.1142.0 (#975),
  `@aws-sdk/client-bedrock-runtime` 3.1135.0 → 3.1142.0 (#980) and
  `@aws-sdk/client-sesv2` 3.1127.0 → 3.1146.0 (#987) in the backend; Android
  `kotlinVersion` 2.3.21 → 2.4.20 (#981); and the GitHub Actions
  `codeql-action` group (#883, #993), `ossf/scorecard-action` 2.4.4 → 2.5.0
  (#996), `actions/upload-artifact` 7.0.1 → 7.0.2 (#997) and
  `actions/download-artifact` 8.0.1 → 8.0.2 (#994).

## [0.42.0] - 2026-10-12

**The iOS app opens signed-out on a native intro instead of a sign-in
form.** A new install sees three short pages on what the app is for, then a
page with two doors, Create account and I already have an account, which
lead to the same sign-up and sign-in screens as before. The intro is in the
app binary, so it reaches people through a store build (0.42.0, build 4200),
not through this tag's web deploy; the website and Android are unchanged.
The rest of the release is dependency updates, one of them to the Stripe
library the billing Lambda uses.

- **The Terraform plan is the usual one.** Nothing under `infrastructure/`
  and nothing under `.github/` changed since 0.41.0, so the only changes are
  the 19 Lambda `GIT_SHA` updates: expect `Plan: 0 to add, 19 to change, 0
to destroy.` Anything else means stop. No stored data is migrated, no API
  contract changes, and the Terms of Service text is unchanged, so their
  effective date stays 0.38.2's (October 2, 2026).
- **The intro reaches people through store builds** (0.42.0, build 4200).
  The web deploy carries its code, which does nothing on the website or in an
  app whose bridge does not list the `NativeIntro` plugin. An iOS build made
  with `VITE_NATIVE_PUSH_ENABLED=true` and
  `VITE_NATIVE_PUSH_ANDROID_ENABLED=false` offers push, as builds 4001 and
  4100 did.

### Added

- **iOS app: a native intro when no one is signed in (ADR 0035, #966).** A
  signed-out start used to be the website's sign-in form in a web view.
  The iOS app now opens on a SwiftUI intro over that form: three pages on
  what the app is for ("One plant list for the whole house", "Claim it, and
  nobody waters twice", "Going away? Hand the plants over"), drawn with the
  brand's greenhouse mark and SF Symbols, then "Start with your household"
  with **Create account** and **I already have an account**, which open the
  existing sign-up screen or the sign-in form. Swipe, Next, page dots and
  Skip; haptics on page changes; Dynamic Type, VoiceOver and Reduce Motion.
  Light, like the rest of the app. The whole story shows once per install; after that, and
  after sign-out, only the last page. English and Spanish through the
  catalogs. Sign-in, sign-up and the session are unchanged. Only in an app
  whose bridge lists the new `NativeIntro` plugin, so Android, the website
  and older builds keep the sign-in screen as it was. All JS combined
  655.83 → 657.25 kB measured, within the 674 kB budget.
- **The store validator holds the iOS app-target plugins (ADR 0035,
  #966).** Every Swift class that declares a `jsName` must be registered by
  `MainViewController`, built by the Xcode project and listed in the new
  app-target table in `docs/mobile.md`.

### Changed

- **Internal, no user-facing change: runtime dependency updates.** `stripe`
  22.6.1 → 22.6.2 (#877) in the backend; its one change is that
  `webhooks.constructEvent` now refuses an empty webhook secret. The billing
  webhook already answers 500 "Webhook secret not configured" before calling
  it when the secret is unset, and production's is set, so a signed event is
  handled as before. `@aws-sdk/client-cognito-identity-provider` 3.1127.0 →
  3.1137.0 (#876) in the backend and the frontend's development tooling.
- **Internal, no user-facing change: development dependencies.**
  `proxy-addr` 2.0.7 → 2.0.8 (#950), `compression` 1.8.1 → 1.8.2 (#951) and
  `source-map-js` 1.2.1 → 1.2.2 (#952), all lockfile-only and used only by
  the local server, Lighthouse CI and the CSS build. `brace-expansion`
  5.0.12, 1.1.21 and 2.1.7 (#894) and `undici` 8.11.2 (#887) merged with no
  file change, because 0.41.0 already carried those versions.

## [0.41.0] - 2026-10-10

**The iOS app stays signed in, and a reminder now says which plant, what
care, and what to do about it.** Opening the app used to mean signing in
again whenever more than an hour had passed; the refresh token now lives in
the device keychain, and the Cognito client keeps it valid for a year. The
daily reminder email is branded HTML that names the most urgent plant and its
task, groups the rest, and links each plant to its page; every email the kit
renders gets the same shell. A push reminder names the plant and the care,
opens that plant's care section, and on iPhone can be answered with Done or
Snooze until tomorrow from the notification itself. The App Store listing
says reminders arrive as push on iPhone. The sign-in change and the
notification buttons reach people through store builds (0.41.0, build 4100);
the email and the new reminder words reach everyone with this tag's deploy.

- **The Terraform plan changes one attribute of the Cognito app client (#963).**
  `module.auth.aws_cognito_user_pool_client.main` updates in place with
  `refresh_token_validity: 30 => 365` (days), from
  `infrastructure/modules/auth/main.tf` (ADR 0034). Alongside the usual 19
  Lambda `GIT_SHA` updates, expect `Plan: 0 to add, 20 to change, 0 to
destroy.` Anything else means stop. Tokens issued before the apply keep
  the 30 days they were issued with; the first sign-in after it gets a year.
  No stored data changes shape.
  - This is the only `infrastructure/` change since 0.40.0: one file, the
    attribute and its comment. The AWS provider updates the client in place
    with `UpdateUserPoolClient`; only `user_pool_id` and `generate_secret`
    force a replacement, and neither changes. `token_validity_units` keeps
    `refresh_token = "days"`, so 365 means 365 days. A `must be replaced` on
    the client, or any change to the user pool itself, means stop.
  - The deploy workflows are unchanged since 0.40.0, no stored data is
    migrated, and the Terms of Service text is unchanged, so their effective
    date stays 0.38.2's (October 2, 2026).
- **The app-only changes reach people through store builds** (0.41.0, build
  4100), not through this tag's web deploy. The web deploy carries the code,
  which does nothing on the website. A device signed in under an older build
  signs in once more on the first launch of the new one (its refresh token
  was in the WebView's `sessionStorage`, which the update dropped); after
  that it stays (#963). The iPhone notification buttons, the badge clearing
  after a button and the Settings preview line need a build carrying #964;
  the new reminder words and deep links, and the branded email (#962), reach
  every installed app and every inbox with this tag's deploy. An iOS build
  made with `VITE_NATIVE_PUSH_ENABLED=true` and
  `VITE_NATIVE_PUSH_ANDROID_ENABLED=false` offers push, as build 4001 did.

### Added

- **iOS and Android apps: the app stays signed in (ADR 0034, #963).** Opening the
  app used to mean signing in again whenever more than an hour had passed:
  the refresh token lived in the WebView's `sessionStorage`, which ends with
  the app process, and only the hour-long ID token survived a cold start.
  The apps now keep the refresh token in the iOS keychain or the Android
  keystore (`@aparajita/capacitor-secure-storage` 8.0.1, pinned; readable
  after the device's first unlock, in no backup, not synced), read it back
  at launch before judging the session, and refresh silently with it. A
  launch never shows the sign-in screen while that happens, and an
  ID token the client can see has expired goes straight to the refresh,
  one round trip fewer. Sign-out removes the token; a refused refresh signs
  the device out; a reinstall starts fresh. The sign-in screen in the apps
  says "This device stays signed in until you sign out." instead of showing
  the website's checkbox. All of it only in a shell whose bridge lists the
  plugin; a build without it keeps the website's storage model and
  checkbox. The website is unchanged. All JS combined
  651.64 → 654.5 kB measured; the budget moves 653 → 674 kB.
- **The store validator recognizes third-party Capacitor plugins (#963).** Any
  dependency whose package carries a `capacitor` block is now held to the
  `docs/mobile.md` plugin table and to the iOS and Android link checks, not
  only the `@capacitor/*` ones.

### Changed

- **The App Store listing says reminders also arrive as push notifications
  on iPhone (#961).** Native push passed the device checks in
  `docs/native-push-setup.md` (section 8) on 2026-10-09 with build 4001, the
  first build made with `VITE_NATIVE_PUSH_ENABLED=true`, so the description's
  reminders section and the release notes in
  `store-assets/metadata/en-US.json` no longer say push is not part of the
  release, and the App Review notes in `docs/APP-STORE.md` name push and how
  to reach a reminder. The Google Play copy is unchanged, because Android
  push is off. Documentation only; no app code changes.
- **The daily reminder email is branded HTML that says what to do (#962).** Subject
  and title name the most urgent plant and its task with the true count of the
  rest (_Water Monstera and 2 more today_ / _Regar Monstera y 2 más hoy_); rows
  are grouped under _Ready for some catch-up care_, _Due today_, _Coming up_,
  _Check the due date_ and _Up for grabs_, each with the plant linked, the task and due phrase, and a
  _Mark done in the app_ button to the plant page; a capped section says _and
  N more_ with a link to the task list; the footer names the household and
  links to reminder settings. Push and SMS keep their counts title. The welcome,
  weekly digest and year recap emails pick up the same branded shell with no
  copy change.
- **Every email now carries the brand (#962)**: a Forest header band with the logo
  (`https://familygreenhouse.net/brand/logo-dark.png`, with alt text and
  dimensions; the one image an email loads, ADR 0021 amended), the
  design-token palette stated on both the light and the dark path, the brand
  faces named first in the font stacks with system fallbacks and nothing
  fetched, rows as Paper-on-Glass panes, and the terracotta accent only on an
  honest-failure notice.
- **The text part is kept (#962).** Every message is `multipart/alternative`; the
  reminder's text part is the tested numbered list the reply-to-act path is
  bound to, and the HTML rows carry the same numbers when a reply address is
  bound.
- **Checked in the repo (#962).** `renderedEmails.test.ts` renders every email in
  both languages to `backend/test-output/email/` (git-ignored), checks each
  for email-HTML validity, size and link parity between the two parts, and
  keeps the reminder as a committed golden; `emailHtmlChecks.test.ts` is the
  checker's negative control; `npm run email:preview -w backend` screenshots
  each in light, dark and phone views. Private plant notes are asserted absent
  from the reminder, the digest and the up-for-grabs email end to end.
- `scripts/check-app-links.mjs` accepts a backend-built link to a file under
  `frontend/public/` and verifies the file exists (#962).
- **Reminder notifications name the plant and the care, open the task they
  name, and can be answered from the notification itself (#964).** A push reminder
  used to read "Plant care reminder: 1 due today" and open the task list. It
  now reads "Water the Monstera" ("Monstera necesita riego") with when it is
  due and what to do next ("Due today. Mark it done once you have, or snooze
  it until tomorrow."), and overdue is stated as a date ("Due 3 days ago"),
  not a verdict. Several tasks get a count and the first two plant names ("3
  plants need water. Monstera and Fern and 1 more. 2 overdue and 1 due
  today."), never a wall. Tapping a one-task reminder opens that plant's care
  section; several open the due list. On iPhone a one-task reminder carries
  Done and Snooze until tomorrow as notification buttons (a long-press or
  pull-down shows them), on the website Chrome and Edge show the same two
  buttons, and on Android a tap opens the plant while the buttons are not
  built yet (the system renders FCM notifications). Each button posts to the
  task's own complete or snooze endpoint with the app's stored session and the
  occurrence it was about, so a second tap, a tap from two devices, or a tap
  after someone else did it changes nothing and says so. The app icon count is
  cleared with the notification after a Done or Snooze. The words live in one
  module (`services/reminderCopy.ts`), in English and Spanish, with no field
  that could carry a plant's notes or a person. Settings → Notifications shows
  one line of what a reminder says. The email reminder has its own entry
  above. Store note: the iPhone buttons need a build carrying this change;
  the words and the deep link reach every installed app with the backend
  deploy.

## [0.40.0] - 2026-10-06

**The public sitter, caretaker, kiosk and plant tag pages now call work that
is due today "due today" all day, the way the signed-in app does.** Safari no
longer reports a page you left while it was still loading as an app failure,
and the pet-safety pages and four posts link the care guides they name.
Density in Preferences is a segmented control, "every N days" has a stepper,
and the Household tab, the plant page and the desktop Tasks page show the
shape of what is coming while they load. The rest is for the iOS app, which
is not yet in the App Store: Add care task as a native form sheet, the camera
and photo library on the leaf health check and on the sitter and caretaker
pages, haptics, and **native push switched on in production for iOS**, so an
iOS build made with push enabled can deliver reminders to the phone (Android
stays off). The store builds also move to Capacitor 8.5.2, which fixes a
critical advisory.

- **The Terraform plan destroys one unused CloudFront cache policy and
  switches native push on for iOS (#940, #956, #958).** Expect
  `Plan: 0 to add, 20 to change, 1 to destroy.`
  - The one destroy is `module.frontend.aws_cloudfront_cache_policy.images`
    (`family-greenhouse-images-production`, id
    `ed4acfb8-cf62-4698-9d1b-aef5144915b1`), dropped from
    `infrastructure/modules/frontend/main.tf`. 0.38.1 kept it for one release
    so the distribution could stop using it first, and nothing has used it
    since 0.38.1 deployed (#940).
  - The 20 in-place updates are the 19 Lambda functions, every one with the
    usual `GIT_SHA` change, and on `households`, `notifications` and
    `reminders` also `APNS_AUTH_KEY_SECRET_ID` from `""` to
    `family-greenhouse/production/apns-auth-key` (#956) and
    `NATIVE_PUSH_ENABLED` from `"false"` to `"true"` (#958); plus
    `module.api.aws_iam_role_policy.lambda`, whose one
    `secretsmanager:GetSecretValue` statement for push names that secret in
    place of the `apns-disabled` sentinel (#956). `FCM_SERVICE_ACCOUNT_SECRET_ID`
    stays `""` and the FCM grant stays on its sentinel.
  - Anything else means stop. These are the only `infrastructure/` changes
    since 0.39.0 (`environments/production/terraform.tfvars`,
    `modules/api/main.tf`, `modules/frontend/main.tf` and `variables.tf`). No
    stored data is migrated, and the Terms of Service text is unchanged, so
    their effective date stays 0.38.2's (October 2, 2026).
- **Do not run Deploy to Staging from this release yet (#940).** Staging is
  still on the layout from before 0.38.1, where its own images policy is in
  use by two distributions. A staging apply of this code would detach and
  destroy in one apply, the order that failed 0.38.0. Apply staging once from
  0.38.2 or later without this change first.
- **The deploy workflows change only in their pinned action versions
  (#949):** `configure-aws-credentials` 6.2.4 to 6.3.0 in the production,
  staging and alert-relay workflows, `codecov-action` 7.0.0 to 7.1.1 and
  `gradle/actions` 6.3.0 to 6.4.0.
- **The app-only changes reach people through store builds** (0.40.0, build
  4000), not through this tag's web deploy. Those builds carry Capacitor
  8.5.2 for iOS and Android, which fixes GHSA-rvm3-566m-v7fv (critical, in
  8.5.0: remote content could be loaded at the app origin through the
  internal HTTP proxy path). An iOS build made with
  `VITE_NATIVE_PUSH_ENABLED=true` and `VITE_NATIVE_PUSH_ANDROID_ENABLED=false`
  offers push once this tag's deploy reports `devicePush.ios: true`; the
  device checks in `docs/native-push-setup.md` (section 8) run against
  production with the owner's TestFlight build.

### Added

- **Density as a segmented control, and a stepper for "every N days" (#947).**
  Settings, then Preferences shows Cozy and Compact as one segmented control,
  as in iOS Settings; it is still a radio group for the keyboard and
  assistive tech, and the two segments stack at the accessibility text sizes.
  Add care task and Edit task get − and + beside the "Frequency (days)"
  field, stopping at 1 and 365; a typed number still works.
- **Skeletons while pages load (#944).** The Household tab, the plant page and
  the desktop Tasks page show the shape of what is coming instead of a
  centered spinner, each announced to screen readers as "Loading…". No tab
  root shows a spinner while its data loads any more.
- **Internal links from the pet-safety pages and four posts to the care
  guides (#945).** 22 of the 28 `/pet-safe/<plant>` pages link their own care
  guide (the six without a guide of the same name do not). The two
  pet-safety posts link the safety page of every plant they name, and say
  which plants have none. The yellow-leaves and overwatering posts link the
  guides whose own text covers that problem. No verdict, note or citation
  changed, and the sitemap stays at 88 addresses.
- **iOS app: Add care task as a native form sheet (#948).** A grouped form
  with a grabber, medium and large detents, and Cancel and Add in the sheet's
  own bar, drawn by Swift from the words, choices and starting values the web
  sends in the app's language. Dismissing never submits: only the sheet's Add
  button reports values, and the web accepts only a known task kind, a whole
  number of days from 1 to 365 and a name for a Custom task. A save the
  server refuses reopens the sheet with what was entered and the reason, and
  a half-filled sheet survives a trip out of the app. The other eight forms,
  older app builds and the website keep the web dialog.
- **iOS and Android apps: the camera and photo library for the leaf health
  check, the sitter page and the caretaker page (#946).** Each opens the
  camera or the library natively, as the plant photo already does, instead of
  the web file picker; the caretaker page asks Take photo or Choose photo in
  a native sheet, anchored on the button. A refused permission says why and
  how to turn it on. The website keeps its file inputs. Neither public page
  gains any data, and a new test holds that a plant's or a task's private
  notes appear nowhere in the caretaker page's response.
- **iOS and Android apps: haptics (#944).** A selection tick when the native
  tab or the Tasks segment changes, a warning pattern when a destructive
  confirmation appears, and a success pattern once a plant or a task is
  added, from the server's answer. The website plays none.
- **iPhone App Store screenshots with real plant photos and the Tasks
  checklist (#942, #943).** Each demo plant shows a public-domain or CC0
  photograph from Wikimedia Commons, uploaded by the capture the way a person
  does; `store-assets/photo-credits.json` records each one's source, author,
  license and checksum. The Tasks frame shows the checklist from 0.39.0.

### Changed

- **Native push is switched on in production for iOS (#958).**
  `native_push_enabled` is `true`, so the households, notifications and
  reminders Lambdas get `NATIVE_PUSH_ENABLED = "true"` and the API reports
  `devicePush.ios: true` to app builds made with `VITE_NATIVE_PUSH_ENABLED=true`.
  It went on before the device checks in `docs/native-push-setup.md` because
  no public build of the app existed yet; only the owner's TestFlight build
  can register a device. Android stays off. The store listing's reminders
  line is unchanged until the checks pass. The secret name and the IAM grant
  came with #956.
- **iOS-first native push prep (#956).** Production Terraform names the APNs
  secret, `family-greenhouse/production/apns-auth-key` (a name, not the key;
  the key material never leaves Secrets Manager), and the one push
  `GetSecretValue` grant names it too. The store validator allows an iOS-only
  push build: Android has its own build switch,
  `VITE_NATIVE_PUSH_ANDROID_ENABLED`, and without it the Android app never
  offers push, never asks for permission and never loads the plugin, whatever
  the deployment reports. A build that sets the Android switch without the
  main one is refused.
- **The Lighthouse mobile performance floor is 0.80 (#954),** down from 0.85.
  `/login` scored 0.83 or 0.84 on every CI run since the runner moved to
  Chrome 154, so the check failed on runner speed rather than on the page. The
  2026-10-02 control that added a 250 ms busy loop at startup scored 0.75, so
  the new floor still fails on a real regression. The desktop floor and every
  other assertion are unchanged.
- **Dependencies (#949).** stripe 22.5.0 to 22.6.1 (its pinned Stripe API
  version moves to `2026-08-26.dahlia`; nothing the backend calls changes
  shape), the AWS SDK Bedrock and Cognito clients, Capacitor iOS and Android
  8.5.0 to 8.5.2, and lockfile-only moves of brace-expansion, undici and
  ip-address.

### Fixed

- **The public pages call due-today work "due today" all day (#939).** The
  sitter page, the sitter brief, the caretaker and kiosk pages and the plant
  tag page showed the API's instant `overdue` flag, so a task due at 9:00
  read "Overdue" from 9:01 while the signed-in app said "Today" until
  midnight. They now read a task's day the way the app does, by calendar day
  in the browser's zone, and the sitter, caretaker and kiosk pages no longer
  round elapsed hours into days. An unreadable due date shows no label. The
  API and its `overdue` field are unchanged.
- **Safari no longer reports a page you left mid-load as an app failure
  (#941).** WebKit reports a code chunk a navigation cut short as a failed
  import, and the route boundary then showed "We couldn't load this page" and
  sent it to telemetry and Sentry, so every quick tap away from a page still
  fetching its code counted as a failure. A chunk-load error while the page
  is being left is no longer reported; every other error, and a failed load on
  a page that stays, still is.
- **The Timezone field starts on "UTC" when the browser's zone is a UTC alias
  (#941),** such as Etc/UTC or GMT, instead of showing the alias for a frame.
- **Three flaky tests, each fixed at its cause (#941).** The backend test
  server binds 127.0.0.1 explicitly, so another process holding the same port
  on loopback can no longer answer its requests, and the suite's retry is
  removed; the public-pages reflow test waits for each page to settle. Two
  e2e helpers no longer open the Plants list's "…" menu in place of the plant
  page's (#946, #948).
- **Two more e2e checks fixed at their cause (#957).** The accessibility
  helper waited on an animation promise that Chromium never settles when a
  menu closes before the next frame, so a test could hang for 90 seconds and
  pass on retry; it now asks for a frame and reads the animation states
  again. The 320px checks measured five pages before their code had loaded,
  so they passed on nothing; with the wait in place, the Import page's
  visually hidden file input counted as an undersized control, and it is now
  hidden the way the caretaker and sitter pages hide theirs. The Browse button
  still opens it.

## [0.39.0] - 2026-10-04

**On a phone, Plants and Tasks now lead with what needs care today, and every
Done waits five seconds with Undo before anything is saved.** The phone
website (under 640px wide) and the iOS app get the new Plants list, plant page
and Tasks checklist; the desktop website keeps its layout. The plant care
guides answer pet toxicity only from cited ASPCA listings, and the pet-safety
checker shows "Unknown", never "Non-toxic", when no listing backs a verdict.
Plant tags, which have failed in production since they were added in 0.24.0,
work for the first time. Most of the rest is for the iOS app, which is not yet in the App Store: a
native tab bar, navigation bar, alerts and settings list, and no price or
purchase prompt anywhere in the app.

- **Nothing changes in the infrastructure, the data or the Terms.** No
  `infrastructure/` file changed since 0.38.2, no stored data is migrated, and
  the Terms of Service text is unchanged, so their effective date stays 0.38.2's
  (October 2, 2026).
- **Older clients keep their pet-safety answer (#907).** The API returns the
  new `unknown` verdict only to clients that ask for it with `?unknown=1`, which
  this release's web app and store builds send. Anything else, including app
  builds already installed, gets the earlier answer, which never reads as safe
  without a citation.
- **The deploy now ships the plant tags function too (#931).** It is the one
  change to the deploy pipeline: 19 functions get new code instead of 18. If
  this first deploy rolls back, the plant tags function keeps the new code,
  because it has no earlier working version to return to.
- **The app-only changes reach people through store builds** (0.39.0, build
  3900), not through this tag's web deploy.

### Added

- **A "Today first" Plants list on phones (#911, #913).** Plants are grouped
  into Needs care, Coming up, All good and No care scheduled, each row saying
  what is due, when, and who has it ("You", a first name, or "Up for grabs").
  Search, a Filter menu and a "…" menu replace the row of controls. While the
  tasks are loading or fail to load, no plant is shown as "All good".
- **Water from the Plants list (#916).** A round Done button on every row that
  is due, swipes on a touchscreen, and a long-press menu (Water now, I'll do it,
  Snooze, Move to, Open plant).
- **A plant page that leads with what the plant needs now, on phones (#915,
  #917).** A compact header, a status card with the one thing to do (Watered or
  Done, I'll do it, Snooze), and the nine other actions in a "…" menu. The care
  guide is headed with the plant's own name.
- **A Tasks checklist on phones (#926, #928, #929, #930).** Today and Upcoming segments,
  overdue first, a check circle on the left of each row, who has each task, and
  Claim, Ask family, Skip and Open plant in the row's menu. A filter menu
  (Show, Group by, Spaces) with removable tokens for the filters in force. The
  care round now covers only what is due, starting with the most overdue plant.
  Task rows swipe the way Plants rows do, and Snooze is in their menu (#929).
  Only one row's swipe actions show at a time, on Plants and Tasks alike; a
  filter that hides every task says so, with Clear filters; and every string
  left on the Tasks page, desktop included, is in English and Spanish (#930).
- **Undo for every Done (#916, #919, #920).** Marking care done on the Plants
  list, the plant page, the Tasks tab or Home waits five seconds with Undo
  before anything is written, through one shared queue, so a task cannot be
  completed twice from two screens.
- **Richer plant care guides (#906).** Every `/care/<plant>` guide gains a
  propagation section, humidity advice and three related plants, and five new
  questions answer searches about lifespan and indoor ivy. 19 new `/pet-safe/<plant>` pages; the
  sitemap grows from 69 to 88 addresses.
- **iOS app: a native frame (#905, #908, #909, #912, #914).** Apple's own tab
  bar (Home, Plants, Tasks, Household, More) and navigation bar with large
  titles around the web content; confirmations and choices as native alerts and
  action sheets; Settings as a native list with switches; and the Plants search
  and menus in the navigation bar.
- **iOS app: edge-swipe back, the system font for body text, and native touch
  (#904).**
- **iPhone App Store screenshots taken from the iOS app itself (#921).**

### Changed

- **Pet toxicity is stated only when a plant's own ASPCA listing backs it
  (#906, #907).** 14 ASPCA listings were added. 15 of the 24 care guides had
  stated a verdict with no listing on record; anything uncited now reads
  "Unknown", with a caution line and the ASPCA Animal Poison Control number.
  The ZZ plant guide no longer calls the plant toxic. The `/pet-safe` checker,
  the sitter brief, the plant passport and the assistant's pet-toxicity tool
  all apply the same rule, and none of them can render an unknown or missing
  verdict as "Non-toxic". The FAQ structured data carries the pet question only
  when both animals are cited.
- **No price or purchase prompt anywhere in the iOS app (#903, #924).** In the
  app, the pricing and gift pages go to Settings, then Plan status, which shows
  the plan and its limits only; "See plans" links, "on the web" sentences, the
  changelog's billing entries and upgrade clauses in plan-limit messages are
  left out. The website is unchanged.
- **The store description no longer says "Plans are bought on the web, not in
  the app." (#923).**
- **The portfolio standards are vendored at v3.0.1 (#902).**

### Fixed

- **Plant tags work in production for the first time (#931).** The deploy
  pipeline named the Lambda functions it ships in hard-coded lists, and the
  plant tags function, added in 0.24.0, was never in them. It kept running
  the empty placeholder it was created with, so tagging a plant, the tags
  page, the public scan page and completing a task from a scan all failed
  with a server error. This release deploys its code, and a test now fails
  whenever a deploy list and the Terraform-defined functions disagree.
- **"Network Error" is now a translated sentence (#904).** When a request gets
  no answer, the website and the app say "Can't reach Family Greenhouse. Check
  your connection and try again." in English or Spanish.
- **Every dropdown has a full-size target in Safari (#927).** The Settings
  language select was 23px tall and the notification email-language select
  18px in Safari; every single-line select is now at least 40px, with the same
  chevron in every browser.
- **A long press on a phone Plants row no longer swallows its next tap (#925).**
- **"Snooze…" in a phone row menu opens the "how long" choice again (#929).**
  On the website the sheet opened and closed within the same tap, on Plants
  and Tasks alike, so nothing showed.
- **iOS app: the privacy manifest declares the camera library's file-timestamp
  use (#922),** which App Store Connect would otherwise reject as ITMS-91053,
  and the required device capability is `arm64` instead of a leftover `armv7`.

## [0.38.2] - 2026-10-02

**0.38.1 deployed only partly. This release ships its frontend, and fixes the
step that stopped it.** On 2026-10-02 the 0.38.1 deploy applied its Terraform
(the CDN photo route is gone, as intended) and deployed the 0.38.1 backend.
The frontend deploy then failed at its asset prune, after the new frontend had
been uploaded, and the automatic rollback restored the 0.37.0 frontend and
backend. The 18 production Lambda functions were then restored to the 0.38.1
code by hand, because photos now load only through the signed links that
backend issues. Since then production has run the 0.38.1 infrastructure and
backend with the 0.37.0 frontend. 0.38.2 is 0.38.1's code plus the fix below,
so the 0.38.0 and 0.38.1 entries describe what it ships.

### Fixed

- **A refused asset prune can no longer roll back a release.** The prune that
  deletes old frontend files ran inside the frontend deploy and refused to
  delete more than half of the bucket. On 0.38.1 it wanted 1,202 of 1,617
  objects, and the diff was right: all 1,202 were content-hashed files from
  the seven builds 0.31.0 to 0.37.0, at least 13 days old and absent from the
  new build. After a quiet spell the bucket is mostly superseded builds, so
  the ratio refused a correct prune, the frontend deploy failed, and the
  rollback reverted a release that was fine. The prune now runs in its own
  job, only after the post-deploy smoke has passed, and the rollback never
  reads it. A refusal fails that job and the run's notification, deletes
  nothing, and keeps the release. The guard now checks that the bucket really
  holds the build it is comparing against: it refuses when the build is
  empty, when any of the build's own assets is missing from the bucket, or
  when the prune would remove more than 20 builds' worth of files. It only
  ever deletes hashed `assets/` files. A dry run of the same plan is
  documented in `docs/deployment.md` under "Asset prune refused".
- **The Terms of Service effective date is this release's date.** Their text
  is unchanged since 0.38.0, but neither 0.38.0 nor 0.38.1 reached customers
  with its frontend, so the date is the date of the release that does.

## [0.38.1] - 2026-10-02

**0.38.0 never deployed. This release ships everything listed under 0.38.0
below, unchanged, plus one infrastructure fix that lets it apply.** On
2026-10-02 the 0.38.0 Terraform apply stopped with CloudFront's 409
`CachePolicyInUse`. #855 removed the images cache policy in the same change
that detached it from the distribution, and Terraform deleted the policy
before updating the distribution that still used it. The apply had already
added the four new API routes, widened the Lambda role's secrets statement
and changed one alarm description; it never changed the distribution or the
images bucket policy. The backend and frontend deploys did not run and the
automatic rollback finished, so production kept serving 0.37.0 with photos
working.

### Fixed

- **The release that removes the CDN photo route can now apply.** The images
  cache policy stays in the Terraform configuration, unchanged and unused, for
  this release, so the plan updates the distribution in place and deletes
  nothing. A later release removes the policy once production's distribution
  no longer names it. The pinned Terraform (1.5.7) has no `removed` block, so
  keeping the resource is the only way to put the two steps in order. The
  Terms of Service did not change, so their effective date stays 0.38.0's.

## [0.38.0] - 2026-10-02

**Billing behavior changes in this release, and payments are live.** A
household whose card fails now keeps its paid plan while Stripe retries the
card, and drops to the free plan only when Stripe cancels after the last retry
(#818, under Changed below). The Terms of Service gain a paragraph saying so,
and their effective date is this release's date.

- **Included, but switched off:** native push notifications for the apps
  (#851), off until `native_push_enabled` is `true` and the store build sets
  `VITE_NATIVE_PUSH_ENABLED` (both `false`); plant passport import (#865), off
  until `passport_import_enabled` is `true` (it is `false`; its three routes
  answer 404 `PASSPORT_IMPORT_DISABLED`); and Android App Links (#848), which
  write no `assetlinks.json` until the two Play signing fingerprints are
  pasted in.
- **Photos load only through signed links from this release on (#855).** The
  release's Terraform removes the CDN route to the images bucket before the
  backend that signs links is deployed, so photos in the app do not load for
  the few minutes between the two. Stored photos need no migration.
- **Legacy plaintext credentials move to their hashed keys on first use
  (#866).** No table migration runs at deploy; each pre-hashing plant tag,
  kiosk, sitter, caretaker or share row is moved the first time it resolves.
  The code in 0.37.0 already reads both forms. The operator backfill for rows
  nobody uses stays a separate, manual step (`docs/runbooks.md`).
- **The apps get their app-only changes from store builds.** The iOS print,
  iPad photo button, text size and privacy manifest fixes (#858, #861) and the
  Android App Links declaration (#848) reach people through the 0.38.0 store
  builds (build 3800), not through this tag's web deploy.

### Changed

- **A failed payment no longer costs a household its plan while the card is
  being retried, and it ends in cancellation.** Until now the first declined
  charge dropped the household to the free Seedling plan's limits at once, even
  though Stripe keeps retrying the card for some time afterwards. The household
  now keeps its plan and every paid feature while those automatic retries run.
  If the last retry fails, Stripe cancels the subscription and the household
  moves to the free plan's limits; nothing is deleted. Paying — or updating the
  card so a retry succeeds — restores everything at once. Plans bought
  outright and running gifts are unaffected either way. The banner, Settings →
  Plan status, the Terms of Service ("Automatic renewal") and the payment-failed
  email all say this plainly, in English and Spanish. No number of days is
  stated: the window is the retry schedule set in Stripe. **Deploy note, for the
  owner:** this depends on two Stripe Dashboard settings that nothing in this
  repository can read, the retry schedule and "Cancel the subscription" as what
  happens after the last retry (never "leave the subscription past-due", which
  would keep paid access with no payment). Both are set: cancel after the last
  retry (confirmed 2026-10-01) and Stripe's Smart Retries default schedule; the
  checklist is in `docs/billing.md`. The Terms' effective date is now the date
  of the release that ships them: it reads "takes effect with the next
  release" until the release PR fills it, and a release with the date unset or
  not its own refuses to deploy. (#593)

### Added

- **The data export now lists what it holds, so a restore can tell a whole file
  from a cut-short or edited one (issue #669, format version 2).**
  `GET /me/export` writes `version: 2`: the same file as before, plus a
  `manifest` in each household section with the number of plants and tasks and
  one SHA-256 digest for each (digests, not just counts, because two edits that
  balance out leave a count unchanged). The restore checks a version 2 file
  against its manifest before it reads the target household or writes anything,
  and refuses one that does not match with `400 manifest_mismatch` and how far
  off it is in counts only; the preview says when the check passed. It is a
  check on the file, not a signature, and it grants nothing. Files the released
  app wrote (version 1, no manifest) restore exactly as before, and the preview
  says they had no contents list to check; a newer version than this build
  reads is still refused by name. The digest recipe is pinned by a test, since
  changing it would strand every version 2 file already downloaded. EN/ES. Not
  in this change, and still open on #669: a photo bundle (needs a decision on
  the privacy policy's "photos are not in the export" and a download path that
  is not the 6 MB Lambda response), spaces, care history and photo timelines in
  the export, and merging into a household that already has data. Deploy note:
  no new route and no infrastructure change.

- **Plant passport hand-off: whoever receives a passport can add the plant to
  their own greenhouse with its care summary — built, switched off.** Three
  routes on the plants Lambda. `POST /plants/{id}/passport-share` makes an
  ordinary 14-day cutting-share link that also carries a frozen summary the
  server derives from the household's own records: the house rule, each
  task's interval (seasonal ones named by season), how many care entries were
  logged in the last 90 days and when, and the parent plant and cuttings taken.
  It has no field for the plant's private notes, a completion's or task's
  notes, who did the care, where the plant sits, an id or a token, and it says
  so when a house rule, a schedule or any care is missing rather than leaving
  the section out. `GET /plants/shared/{code}/passport` serves that summary to
  the recipient without an account. `POST /plants/shared/{code}/passport/import`
  adds one plant to the caller's own household with the summary as its first
  note (in English or Spanish, following the recipient's saved language). It
  takes no body and refuses any field in one, never reads or writes another
  household's data, goes through the same plan-capped create as adding a plant
  by hand (402 at the cap), and lets a household import a given link once (409
  on a repeat, naming its copy). No photo and no task comes with it, and the
  cutting-share routes are unchanged. Off until the owner turns on Terraform
  `passport_import_enabled` (default `false`, and `false` in production): the
  routes are wired either way and answer 404 `PASSPORT_IMPORT_DISABLED` until
  then. The screens for it follow in a separate change.

- **Conversion events in Google Analytics 4, so ads and search can be judged
  on sales.** On the website only, and under the same opt-outs as page views,
  GA4 now also receives `landing_cta_click` (the home page's sign-up buttons
  and its "See how it works" link), `sign_up` (the API accepted a
  registration), `start_trial` (a new household began its no-card Garden
  trial, on the server's word) and `purchase` (a plan checkout settled, with
  the plan, cadence and catalog price, named by a hash of the subscription id).
  Every parameter is rebuilt from a closed list or a checked shape, so no
  email, name, household name, plant note or Stripe id can reach Google. The
  plan checkout's return address now names the plan and cadence bought, and
  `POST /households` says when the create began the trial. The privacy page
  describes the four events.

- **Native push notifications for the iPhone and Android apps — built,
  switched off.** Reminders can reach the phone itself: iOS through APNs
  directly (an HTTP/2 sender with a `.p8` provider token, because the
  Capacitor plugin hands iOS a raw APNs token that FCM cannot reach without
  the Firebase iOS SDK) and Android through FCM. They run under the existing
  push channel, so quiet hours and the reminder rules apply unchanged, and a
  reminder puts its task count on the app icon. The app asks for permission
  only when someone taps "Turn on notifications" on the Tasks page (shown when
  there is care on the list, "Not now" holds 30 days) or "This device → Turn
  on" in Settings, never at launch. A device token belongs to one account at a
  time and is removed when notifications are turned off there, on sign-out
  (a public, token-keyed release that works after a refused refresh), on
  leaving the household it was registered under, with the account, and when
  APNs or FCM reports it dead. Off until the owner setup in
  `docs/native-push-setup.md` is done: Terraform `native_push_enabled` and the
  store build's `VITE_NATIVE_PUSH_ENABLED` both default to false, and the
  APNs key and Firebase service account are read from Secrets Manager by name.
  The privacy policy and the App Store privacy notes now describe the push
  token as a device identifier used only to deliver notifications.

- **Android App Links, waiting on two Play fingerprints (#469 §2).** The
  Android app now declares an `autoVerify` intent-filter for
  `familygreenhouse.net`, generated from the same claim as the iOS universal
  links (`npm run aasa`), so invites, sitter links and reminder links open the
  app on Android exactly where they do on iOS, and never for `/account-deletion`,
  sign-in or any public page. `assetlinks.json` is generated from the Play app
  signing and upload certificates' SHA-256 fingerprints in
  `frontend/scripts/asset-links.mjs`; until those are pasted in the file is not
  written, `aasa:check` and `well-known:check` refuse a placeholder, a SHA-1, a
  malformed or duplicated value, and all three deploy paths refuse to upload a
  file carrying the `SHA256_PENDING` sentinel. Once the values are real,
  `npm run mobile:release` refuses an Android build unless the live file
  matches the committed one. Nothing changes for Android users until then.

### Changed

- **The undelivered-reports alarm says what it counts (#863).** The
  `FrontendReportsUndelivered` alarm's description and the metric's comments
  said one point was one browser session; it is one log line, and every past
  firing came from a single client. The description now says so and names the
  first two things to check. This is an in-place update to one CloudWatch
  alarm at this release's Terraform apply; no threshold changes.

- **The AI-evaluation waiver is re-issued, dated, to 2027-01-05, and the chat
  model question is closed.** The 2026-07-05 waiver expired 2026-10-05 and its
  own terms required a dated decision; it is re-issued (option c) with the same
  scope, because no live Bedrock scoring exists yet. Claude Haiku 4.5 is
  endorsed as the intended chat model; `model-card.md` and
  `docs/chat-rag-design.md` now say so. No code or configuration changes.

- **The iPhone app follows every text size, and the keyboard's Prev / Next /
  Done bar is back.** The iOS app stopped growing text at 200% (#845), below
  the accessibility sizes someone may have chosen in Settings; it now applies
  the size iOS reports all the way to the largest (AX5, about 312%). At the
  accessibility sizes, rows of side-by-side buttons, the task view switch and
  the plant facts stack instead of squeezing words into pieces, text that was
  cut off with an ellipsis wraps, and the top bar scrolls away with the page
  rather than covering about a quarter of the screen. Sign-in, the plant
  list, a plant, tasks and settings are held readable at 312%, in English and
  Spanish, by a new end-to-end check (`tests/e2e/largest-text.spec.ts`), and
  were checked in the iOS Simulator at AX5. The keyboard plugin hid the
  Prev / Next / Done row above the iOS keyboard on launch; it is turned back
  on, so moving between fields and closing the keyboard on a notes field work
  the way they do in every other app.

### Fixed

- **A browser sends at most one "reports were lost" note per 10 minutes
  (#862).** A browser that could not deliver its error reports said so again
  on every page load, so one automated visitor walking 15 pages tripped the
  undelivered-reports alarm with no outage (2026-09-08, 2026-09-18,
  2026-09-19). The count it holds is deferred to the next window, never
  dropped.

- **Print works in the iPhone and iPad app.** "Print passport", the plant
  tags' "Print the sheet", and the Print buttons on the sitter brief and the
  caretaker report did nothing in the iOS app, because WKWebView drops
  `window.print()`. They now open the iOS print sheet, which prints the page
  with the same print layout as the website and can save or share it as a
  PDF. It is a small print plugin in the app itself (`PrintPlugin.swift`),
  with no new dependency. The page no longer gains a blank last page when
  printed from an iPad, and the website is otherwise unchanged. Android's
  WebView drops `window.print()` too and is not fixed yet.

- **"Take photo" and "Choose photo" no longer overlap on iPad.** In the photo
  column of a plant's page at iPad widths, and beside the preview on Add
  plant, the two buttons sat in a two-column grid narrower than their labels,
  so one label ran over the other button's icon. They now sit side by side
  only when both fit, and stack otherwise, at every text size up to AX5. A new
  end-to-end check (`tests/e2e/native-photo-buttons.spec.ts`) holds this on
  two iPads and an iPhone, at the default size and at AX5.

- **The iOS privacy manifest declares Crash Data.** The app sends sanitized
  JavaScript error summaries to our own API (the error class, the route with
  ids removed, and a random per-session id; no stack trace, message text,
  account or household id), and `PrivacyInfo.xcprivacy` did not list them.
  It now declares Crash Data as not linked to the person, not used for
  tracking, for App Functionality, and the store release check fails a build
  that drops it. The App Store privacy answers in `docs/APP-STORE.md` list it.

### Security

- **axios is 1.20.0 (#888).** 1.19.0 was affected by GHSA-542g-h47m-68v8
  (CVE-2026-101901), a denial of service during HTTP/2 session setup. Internal
  dependency change; no user-facing change.

- **A credential written before hashing is moved to its hashed key the first
  time it is used, and no log or telemetry line carries a token (issue #450).**
  Until now a plant tag, kiosk link, sitter link, caretaker seat or cutting
  share minted before its surface was hashed stayed in plaintext in the table
  until an operator ran the backfill (and a plant tag or kiosk link never
  expires, so it would have stayed indefinitely). The first request that
  resolves one now moves it, in the same atomic transaction the backfill uses,
  and the person keeps the same link, label or display. A scan that races a
  revocation, another scan or the backfill cannot leave two live rows or bring a
  revoked label back, and a failed move costs the upgrade, never the request.
  The operator script also takes `--limit N` to run in batches. The audit found
  and closed four more places a credential could be written down: the request
  log scrubbed only a path parameter called `token`, so a cutting share's
  `/plants/shared/{code}` was logged in full; the rate limiter's audited
  bucket key fell back to the literal path when an event had no route
  template; the logger's backstop redaction did not know a credential row's
  `keyToken` (the plaintext token on a legacy row) or a share `code`; and the
  telemetry endpoint accepted a route made of a token. The legacy-row check now
  compares in constant time. `tests/integration/credential-leaks.test.ts` drives
  every credential through the real handlers and fails if its token is in the
  table, in any response but the creation response, or in any log line.

- **Plant photos are served only through short-lived signed URLs.** Every
  response that shows a photo now carries a link signed for that request,
  which expires on its own: after an hour or so in the app, and never after
  the sitter brief, shared cutting link or caretaker seat that carried it
  ends. The site's CDN no longer serves the images bucket, and the address
  stored on a plant is a reference that loads nothing. Photos already stored
  keep working with no migration, and a page asks for fresh links when one
  runs out. **Emails no longer show plant photos** (the weekly digest's
  thumbnails), because an email outlives any short-lived link. ADR 0033.
  Deploy note: a release applies Terraform before it deploys the backend, so
  photos in the app do not load for the few minutes between the two.

- **The server now removes location and other metadata from every uploaded
  photo before it is kept.** The app has done this on the device since 0.37.0
  (#849); the server now does it too, when an upload is confirmed, so a
  stored photo is clean whatever sent it. The same reader the stored-photo
  cleanup uses (#852) inspects the bytes, and the cleaned copy is what gets
  stored; image data is copied, never re-encoded. A photo that cannot be
  checked, including a HEIC file, is refused with an explanation rather than
  stored as it came. Sitter photos are cleaned the same way before they are
  stored.

## [0.37.0] - 2026-09-18

**A privacy fix comes first:** photos no longer carry the phone's location off
the device (#849, under Security below). Production ran without this fix
through 0.36.0.

- **Included, but switched off:** passkeys (#830), which stay off until
  `passkeys_enabled` is set to `true` in the production tfvars (it is `false`),
  and replying to a reminder email to complete a task (#823), which stays off
  until `email_reply_actions_enabled` is set (default `false`, not set in the
  production tfvars).
- **Not in this release:** Android App Links (#848) and native push
  notifications (#851) are not merged.
- **The apps get most of their changes from store builds.** The iPhone and
  Android shells run the web build packaged inside them, so the app-only
  changes below (camera, haptics, share sheet, launch screen, Android back,
  iOS text size, the signed-out start screen) reach people through the
  0.37.0 store builds (build 3700), not through this tag's web deploy. The
  shells call the same production API, so the backend changes apply to them
  as soon as this tag deploys.

### Security

- **Photos no longer carry the phone's location off the device (#849).** Every
  photo upload path now removes EXIF, XMP, IPTC, MPF secondary images, PNG
  text chunks and WebP metadata, GPS included, on the device before the
  upload. That covers plant photos, Add plant and its identification, the
  leaf-health check, sitter photos and caretaker photos. A file the app cannot
  rewrite is refused, not uploaded. Before, two paths stored the location:
  when the browser could not run the canvas resize, the original file was
  uploaded with its GPS block, and the caretaker page uploaded every photo
  exactly as picked. Those files were stored in S3, served from the site at
  unguessable URLs, and, for identification, sent to Plant.id. **Photos
  uploaded before this release are not rewritten**, and the server does not
  strip metadata itself: the fix is in the app, so it covers uploads from this
  release's web build and the 0.37.0 store builds. The privacy policy (EN/ES)
  now says photos are resized and stripped of location and camera details
  before upload.

### Added

- **Take or choose plant photos with the phone's own camera and photo picker
  (#849).** In the iPhone and Android apps, a plant's page and Add plant now
  offer **Take photo** and **Choose photo** (`@capacitor/camera`) in place of
  the web file input: the system camera, which saves nothing to the gallery,
  and the system photo picker (PHPicker on iOS, the Android Photo Picker),
  which hands over only the photo picked and needs no storage permission. The
  OS asks for camera or photo access the first time a button is tapped, never
  at launch. The website keeps its file input.

- **Complete or snooze a reminder's tasks by replying to it (issue #667, PR
  #823) — built, switched off.** With `email_reply_actions_enabled = true`
  (default `false`), each reminder email carries a per-message
  `Reply-To: care+<token>@…`, numbers every row it lists, and says how to
  reply; answering `done 1`, `done 1, 2`, `snooze 2 for 3 days` (or `hecho 1`,
  `posponer 2 por 3 días`) completes or snoozes exactly those rows through the
  app's own task calls and sends one confirmation. The token is 160 random
  bits stored only as its scrypt digest (the shared helper from #811), lasts 3
  days, and reaches only the rows its email listed, each pinned to the
  occurrence the email described, so a second action on a task through it can
  never apply. A reply acts only when its single From mailbox is the member's
  stored address and SES reports DMARC `PASS`; only the first line above the
  quoted text is read, against a closed grammar; anything else changes
  nothing and gets at most one help note. Unknown tokens get no answer at all.
  Deploy note: while the flag is `false`, this release's tag creates only the
  idle `emailReplies` function (with its error alarm) and a `replies/`
  lifecycle rule on the inbound bucket; turning it on adds one SES receipt
  rule (`reply-to-act`, matching `care@`), its invoke permission and a
  `replies/*` S3 grant. No DNS change: the apex MX already routes to SES. ADR 0031.

- **A household chat channel for Discord, Slack or Matrix (issue #674, PR
  #829).** An admin connects one incoming webhook per household (Settings →
  Notifications), and the household's plant care is posted where the family
  already talks: a morning list of what is due today or overdue, and a weekly
  note of upcoming tasks nobody has claimed, in English or Spanish. It rides
  the hourly reminder Lambda as a fourth pass and keeps the reminder's timing —
  the morning post goes out when the channel's own quiet hours end, or at 08:00
  local, nothing is posted inside quiet hours, and each post is reserved and
  finalized so it goes out once. Posts carry plant names, task names and due
  dates only: no notes, no people, no links, with each platform's markup and
  mentions (`@everyone`, `<!channel>`, `@room`) neutralized. The webhook
  address is the first secret the server must replay, so it is sealed with a
  dedicated KMS key bound to the household by encryption context, never
  returned (settings show host + last four) and never logged (ADR 0032).
  Addresses are allow-listed per platform, https-only on the default port, and
  every delivery goes through an SSRF guard on the socket's own DNS answer that
  refuses private, loopback, link-local and metadata addresses; redirects are
  never followed. A failing channel backs off 1h → 24h and switches itself off
  after three 4xx in a row (or at once for a private address), telling the
  admin why on the settings card; a test message that lands reconnects it. Not
  plan-gated. Infrastructure, applied by this release's tag: a KMS key + alias
  (about $1/month), an IAM statement, one environment variable on the
  `households` and `reminders` Lambdas, and four routes.

- **Import any spreadsheet by matching its columns — and no Planta, Greg or
  Vera importer, because none of them has an export file to read (issue #668,
  PR #821).** The import page now takes any CSV: whoever imports picks which
  column holds the plant name, species, location, notes, tags and days between
  waterings (which becomes a watering task). Import stays open to every
  household member, as before. Only this app's own export headers are matched
  automatically; no other app's column names are guessed. The preview lists
  every column or JSON field that holds data the import will not keep —
  including `createdAt`, which was never persisted, and `careRule`, which an
  import never writes. It also reads the plan's remaining room and marks the
  rows past it "Over plan limit": they are not sent, and a full plan disables
  the import and says why. Imported text only reaches the private `notes`
  field, never the house rule that share, sitter and wall-display links show.
  Planta, Greg and Vera: their help centers describe no export, and no
  published sample or open-source parser exists, so the upload card says so
  plainly instead of implying support. EN/ES; the three import plural forms
  that were still English in Spanish are translated.

- **A printable plant passport for handing a plant on (issue #676, PR #822).**
  Every plant page, whatever its status, links to `/plants/{id}/passport`: one
  page per plant, laid out for black-and-white printing, with its name, species
  and how the species was recorded, the house rule, the care schedule (with
  any seasonal intervals, named by season), the care logged in the last 90
  days, its parent plant and cuttings, and pet safety from the curated
  ASPCA-grounded table only. Private by default: the plant's notes are never
  on it unless a household admin ticks "Include my notes" at print time, and
  whoever did the care is shown by initials unless full names are asked for;
  completion notes, task notes and where the plant sits at home are never on
  it, and neither choice is saved. Every absence is stated — no house rule, no
  care yet since the plant was added, a history or pet-safety check that could
  not load, a care list the server may have cut short — and nothing on the
  page is generated. A QR code is optional and is the existing 14-day
  cutting-share link, minted only when asked for. "I gave it away" in the
  remove dialog now offers the passport first. EN/ES. Free on every plan. No
  new API route: it reads `GET /plants/{id}` and `GET /plants/{id}/history`,
  which already exist. The generated route lists in the CloudFront router and
  the iOS association file gain the new path, applied by this release's tag; a
  direct load already reaches the app the same way `/plants/{id}` does,
  through the `/plants/*` behavior's app-shell rescue.

- **Two-step verification with an authenticator app (issue #671, the TOTP
  half; PR #828).** Settings → Security now turns on Cognito's software-token
  MFA, which the pool has had switched on (`OPTIONAL`) with no way for anyone
  to enroll. Setup asks for the current password, shows a QR code (drawn in
  the browser — the secret never goes to a QR service) and the setup key with
  a copy button, and switches the factor on only after one correct code; it
  then shows what to do if the phone is lost. Signing in to an account with it
  on asks for the code after the password (`POST /auth/login` answers with a
  `SOFTWARE_TOKEN_MFA` challenge; `POST /auth/login/mfa` completes it), and a
  wrong or timed-out code starts a fresh challenge rather than stranding the
  person. Turning it off needs the password and a current code. Cognito
  generates, stores and checks the secret; the app stores none and logs
  neither secret nor code. EN/ES, labeled inputs, focus moved to each step. An
  account that meets a Cognito challenge the app does not implement now gets a
  coded 409 `UNSUPPORTED_CHALLENGE` instead of a bare 500. The local mock
  checks codes with real RFC 6238 arithmetic, and the e2e enrolls with a
  secret pinned only in the Playwright webServer. Not in this change: recovery
  codes (support resets the factor — docs/runbooks.md), security emails, and
  passkeys, all still open on #671. Deploy note: five routes on the existing
  auth Lambda in `local.routes`, applied by this release's tag; no user-pool
  change and no new Lambda.

- **Passkeys, built and switched OFF (issue #671, the second half; PR #830).**
  Settings → Security can add, list and remove passkeys, and the sign-in page
  offers "Use a passkey", all on Cognito's native WebAuthn: Cognito issues the
  options, verifies attestation and signatures, and stores the keys; the app
  moves the WebAuthn JSON (converted by hand in `lib/webauthn.ts`, so browsers
  older than the `parse*FromJSON` APIs still work). Adding a passkey
  re-authenticates (password, plus a code when an authenticator app is on).
  **Inert until the owner applies it:** one Terraform switch,
  `passkeys_enabled` (default `false`, and `false` in the production tfvars),
  configures the pool's `web_authn_configuration` and `WEB_AUTHN` sign-in
  factor, the client's `ALLOW_USER_AUTH`, and `PASSKEYS_ENABLED=1` on the auth
  Lambda; with it off the plan is empty, the routes answer 404
  `PASSKEYS_DISABLED`, and no passkey control is shown. No cost: the pool is
  already on PLUS. The native iOS/Android shells never show passkeys (the
  WebView is not on the relying party's origin); the owner steps to lift that
  are in docs/security.md. Deploy note: seven routes on the existing auth
  Lambda (inert), no new Lambda.

- **A household audit log for admins (issue #675, PR #826).** The Household
  page now shows admins who changed the household itself, newest first and a
  page at a time: the household being created; members joining, leaving
  (including by deleting their account), being removed — with the credentials
  the removal revoked, as counts — or changing role; invitations by link or
  email; sitter, wall display, caretaker, plant-tag and cutting links created
  and turned off; API keys created (last four and scopes) and revoked; plan
  changes, trial starts, gift redemptions, and payments failing or recovering,
  read from the status the Stripe webhook records; and trash restores and
  delete-nows. Entries live in their own append-only partition
  (`HOUSEHOLD#{id}#AUDIT`, Put under `attribute_not_exists`) for **30 days** —
  the retention the DPIA already states for the security audit log;
  `AUDIT_RETENTION_DAYS` is the one-line config. Actors are stored as a
  per-household hash of the user id and shown by current display name, so
  anyone who has left reads as a former member and a deleted account needs no
  rewrite. An entry never carries a token, code, key or its hash, an email,
  card details, a label or a plant note: producers pass allowlisted fields and
  a value guard refuses anything credential-shaped (tested with every
  producer's real secret injected). A failed audit write never fails the
  change it describes; it logs `household_audit.write_failed` and the next
  entry for that household is marked as following a gap.
  `GET /households/{id}/audit` is admin-only; `DELETE /me` erases the
  partition with an abandoned household. EN/ES, and the privacy policy now
  describes it. Deploy note: one new route in `local.routes`, applied by this
  release's tag; the Stripe webhook gains one never-throwing DynamoDB write
  after the subscription row is applied.

- **A household can be restored from its own export (issue #669, PR #827).**
  The JSON that Settings → Account → Download full data has always produced
  can now go back in: Settings → Account → Restore a household from an
  archive, admin-only and into an empty household only (a new one, or one with
  no plants, tasks or spaces — version 1 never merges). A preview writes
  nothing and lists what comes back — every plant in every lifecycle state
  with its private notes, house rule, tags, catalog id and cutting lineage, and
  its active plants' tasks with their schedules, seasonal cadences and last
  completions — and what does not: photos (the export holds links, not
  pictures), spaces, care history and the tasks of past plants (the export has
  neither), members (tasks for people who are not in the household come back
  unassigned, listed by name for re-inviting), billing (no plan, subscription
  or trial carries over) and every sitter, kiosk, tag, share, calendar or API
  link. The file is untrusted input: 5 MiB cap before parsing, the format and
  version checked (a newer or unknown version is refused by name),
  `__proto__` / `constructor` / `prototype` keys refused anywhere, every plant
  and task parsed through an allowlist so a smuggled token or #811 token hash
  is dropped, no id, URL or photo key from the file used as a storage key or
  fetched, and the integration-facing `canonicalSpecies` re-read from the
  server's own species cache. An archive with more active plants than the plan
  allows is refused whole with the numbers, not partly imported. Rows get
  deterministic ids and land in atomic chunks that carry the plan-cap counter,
  so committing the same archive again adds nothing, and a restore that stops
  part-way reports exactly what landed and finishes when run again. The client
  uploads only the household being restored, never the profile or other
  households in the file. EN/ES. The round trip (export → empty household →
  import → export) is the test: every field the export carries is either equal
  or on an explicit not-restored list. Deploy note: one new route in
  `local.routes` (households group, no new Lambda), applied by this release's
  tag.

- **The app says when what you see may be out of date (#844).** On every
  signed-in screen, on the website and in the apps, a notice appears when the
  app is offline, or online but getting no answer from Family Greenhouse (a
  captive portal, a dead zone, an API outage). It says when the screen was
  last updated and what happens to a change made now: offline, the change is
  held and sent once the connection is back, as long as the app stays open;
  unreachable, it will not save, and a Try again button is offered. The notice
  goes away on the next answer from the server. In the apps, coming back from
  the background after a minute or more refetches what is on screen, and
  pulling down at the top of a signed-in screen (except the chat composer)
  refreshes it, with "Refreshing" and "Updated" announced to screen readers.
  EN/ES.

- **Haptics when care is saved, and the share sheet for links (#843).** In the
  iPhone and Android apps, completing a task plays the system success pattern
  and skipping or snoozing one plays a light tick, both only after the server
  accepts the change. Household invites, plant-sitter links, caretaker seats,
  cutting shares and referral links now open the system share sheet ("Share
  link") instead of copying; closing the sheet copies nothing, and if the sheet
  cannot open the old copy path runs. The website still copies.

- **A launch without a blank flash, and the status bar and safe areas kept
  right (#841).** In the apps, the launch screen stays up until the first page
  is drawn instead of giving way to a blank WebView for about 2.75 s, and
  Android 12+ shows the icon on the brand's forest green. Status bar icons stay
  readable over the app, the launch screen and the navigation drawer, whatever
  the system appearance. The drawer, the 11 scrolling dialogs, the public page
  header and toasts keep clear of the Dynamic Island, the status bar and the
  home indicator. On iOS the WebView shrinks above the keyboard and scrolls
  the focused field into view; the keyboard plugin's default also hides the
  iOS form accessory bar (the prev/next/Done row).

- **Android back closes what is open, walks in-app history, and leaves from
  the first screen (#842).** Back closes the topmost drawer, dialog, menu or
  listbox first, then goes back through the app's own history, and on the
  first screen moves the app to the background (before, it did nothing
  there). The app opts in to Android's predictive back. Not yet tried on a
  device or emulator; the PR lists the check to make on a device.

- **The iPhone app follows the system text size, and the navigation drawer
  has a name (#845).** On iOS the app reads the preferred text size on launch
  and on every return to the foreground, capped at 200%. Android already
  applies the system font scale. VoiceOver and TalkBack now announce the
  drawer as "Main navigation, dialog".

### Changed

- **Signed out, the apps open on sign-in, not the priced landing page
  (#831).** The iPhone and Android apps used to open on the website's landing
  page, with live prices, plan buttons and trial copy, none of it sold through
  In-App Purchase: the first screen App Review sees (Guidelines 3.1.1 and
  4.2). A signed-out native launch now goes to sign-in, with "Sign up free" one
  tap away, and the pricing grid renders nothing inside the apps. The website
  is unchanged.

- **The apps no longer run the website's service worker (#846).** On Android
  it precached the whole build (148 files, about 3.3 MB) again, and after a
  store update it served the previous version until it caught up and reloaded.
  On iOS it failed to register on every launch. The apps now register none and
  remove any worker and caches an earlier build left behind. The website is
  unchanged.

- **Internal, no user-facing change: runtime dependency updates.**
  `@aws-sdk/client-sesv2` 3.1118.0 → 3.1127.0 (#836), `@middy/core` 7.8.0 →
  7.9.2 (#838) and `uuid` 14.0.1 → 14.0.2 (#837) in the backend,
  `react-i18next` 17.0.9 → 17.0.13 (#835) in the frontend, and the Android
  `com.google.gms:google-services` plugin 4.4.4 → 4.5.0 (#833).

- **Internal, no user-facing change: tooling and CI.** Development
  dependencies `eslint` 10.10.0, `globals` 17.12.0, `typescript-eslint` 8.69.0
  and `@capacitor/cli` 8.5.2 (#834); `github/codeql-action` 4.38.0 (#839) and
  `zizmor-action` 0.6.4 (#840) in the workflows; Dependabot now also watches
  the Android Gradle project, with the files it cannot update listed as manual
  checks (#825); and the audit-log and archive-restore entries refiled from
  `[0.36.0]` to `[Unreleased]` in this file (#850).

### Fixed

- **Referral links shared from the apps open (#847).** A referral link copied
  or shared in the iPhone or Android app was `capacitor://localhost/…` or
  `https://localhost/…`, which opens nothing for the person it is sent to. It
  is now `https://familygreenhouse.net/register?ref=…`. The website keeps using
  its own origin.

## [0.36.0] - 2026-09-17

### Added

- **A 30-day household trash with restore (#670).** Deleting a plant or a task
  now moves it to the household's trash instead of erasing it. While it is
  there it is gone from every surface — lists, the reminder scan, the calendar
  feed, digests, the sitter / kiosk / tag / share token views, the export and
  the public API — because its rows leave the live key space and both GSIs
  rather than carrying a flag every read would have to honour (ADR 0030). Any
  member can restore it from Settings → Trash for 30 days, or with Undo on the
  toast right after deleting a plant; a plant comes back with its tasks, photo
  timeline, care history, plant tag and share link, and its photos move back
  to the same S3 keys. Restoring an active plant into a household at its cap
  is refused with the same 402 wording as `POST /plants`; a tag or share link
  whose issuer has since left, or a share link past its 14-day life, is not
  revived, and a task whose assignee has since left comes back unassigned.
  A daily purge on the digests Lambda (`{ "job": "trashPurge" }`) deletes
  entries past 30 days through the #603 retry-then-throw batch writer and logs
  per-kind counts; DynamoDB `ttl` and a `trash/` S3 lifecycle rule at 37 days
  are backstops. `DELETE /me` erases the trash of any household the account
  was the only member of, regardless of age. Infrastructure, applied by this
  release's tag: three routes in the households group, one EventBridge rule,
  one IAM list prefix and one bucket lifecycle rule — no new Lambda.

- **A member can leave a household without deleting their account (#686).**
  `POST /households/{id}/leave`, with its own confirm flow on the Household
  page (EN/ES). It runs the same departure sequence as admin removal, now
  shared in `services/householdDeparture.ts`: their tasks go back up for grabs
  (the count is shown before confirming, returned, and put in the feed), the
  credentials they minted are revoked, their history reads as "Former
  member", and their default household moves only if it was this one. Three
  states are refused with a coded 409 and nothing changed: the only member,
  the only admin of a household with other members, and an admin of a
  household whose paid plan will renew until they acknowledge that leaving
  does not cancel it. Billing is never touched. The household's admins are
  emailed and the leaver gets a confirmation, both respecting preferences.
  Deploy note: one new route in `local.routes`, applied by this release's tag.

- **A failed payment is now stated on every screen, not only in Settings.**
  When Stripe reports a household's subscription as unpaid, the household's
  caps drop at once (there is no grace period), and until now the only place
  in the app that said so was Settings → Plan status — so most households
  found out from a refused "add plant". A banner in the app frame now says the
  payment failed, what changed, and links to Settings → Plan status to fix
  it. It disappears as soon as Stripe reports the subscription paid again,
  stays off the Plan status page that already carries the full notice and off
  the full-height chat screen, and inside the native apps points only at that
  in-app page, never at a payment step. (#593)

- **Google Analytics 4 on the website.** familygreenhouse.net now counts
  visits with GA4 (measurement ID `G-L2JN3PQ75P`), alongside PostHog and
  independent of it. It sends one page view per route with invite, sharing
  and sitter tokens, record ids and every non-campaign query parameter
  scrubbed out, never an account or household id; Google signals and ad
  personalization are off, and the advertising consent settings are denied
  everywhere, with analytics cookies also denied in the EEA, the UK and
  Switzerland. It never loads in the iOS or Android app, or under Global
  Privacy Control, Do Not Track or the in-app analytics switch — which is also
  how the post-deploy smoke stays out of it. The privacy page, in English and
  Spanish, describes what it collects, its `_ga` cookies and how to turn it
  off. A new "Opt out of analytics" link in the landing-page and public-page
  footers — "Opt back in" once used — turns off Google Analytics and PostHog
  together on that device, with or without an account; it is the same switch
  as Settings → Preferences. Two settings in the GA admin that no code
  controls (history-event page views and user-provided data collection) are
  owner steps listed in `docs/analytics.md`. The Content-Security-Policy
  change (CloudFront, Terraform) applies with this release's tag.

### Changed

- **Every departure (removal, leaving, account deletion from a shared
  household) now also** drops the member from care rotations (anchor kept; a
  rotation left with one person is cleared) and scrubs the asker's name from
  an open "ask family" request. Removal and leaving also delete their
  calendar-feed token for that household and drop household emails still
  queued to them about it, as account deletion already did.

- **The daily reminder goes out when your quiet hours end, or at 08:00
  local if you have none (#343).** It used to go out on the first hourly run
  that found something due, which with no quiet hours meant just after
  midnight. It never goes out before local midnight of the due day.

- **Quiet hours now hold browser and device push too, not just email and
  SMS.** Push used to be exempt on the grounds that the operating system
  handles Do Not Disturb, and browser-only users with quiet hours over
  midnight were pushed at about 00:05. Inside quiet hours no channel is sent
  now, in reminders and in every other notification that goes through the
  notifier. The daily reminder and pest alerts go out once the window ends;
  an ask-family request, an overdue-task escalation or a plan-upgrade request
  that lands inside quiet hours is not re-sent afterwards, so its push is
  skipped, as its email and SMS already were (the upgrade request's own email
  to admins still goes out). The Settings quiet-hours text (EN/ES), the Help
  answers and the landing page say so.

- **Spanish is reachable (#467).** The Spanish catalog was complete but sat
  behind an opt-in set in no deployed environment. It is now on by default,
  through two paths the app already had: a first visit from a browser whose
  first language is Spanish boots into Spanish, and the language picker in
  Settings → Preferences appears for everyone. Returning visitors keep the
  English the detector cached for them. Detection now compares base languages,
  so a browser sending `en-US, es` gets English rather than Spanish. The
  catalog stays a separate chunk that English-first visitors never request,
  and the picker now fetches it when pressed or focused instead of on mount.
  `VITE_ENABLE_NON_ENGLISH_LOCALES=false` is the build-time kill switch; the
  per-device `?locales=on|off` opt-in is gone.

- **A Spanish-speaking visitor's first screens are in Spanish.** The landing
  page (both hero variants, the dashboard mock-up, every band, the plans band
  and its footer), the `/pricing` hero and page metadata, the public footer,
  the header wordmark's tagline and the 404 page now read from the catalogs,
  with new Latin-American Spanish copy. The prerendered HTML is still
  English, so a Spanish visitor sees it until the catalog loads and the page
  re-renders. A render test fails on a visible string left identical in
  English and Spanish on those pages (an allowlist of proper nouns aside),
  and the free-plan caps the landing page states are now re-derived from
  `plans.ts` in both catalogs; the `/pricing` statements are not. Help, care
  guides, blog, changelog, `/pet-safe` and the strings the hardcoded-string
  ratchet still baselines remain English; `docs/i18n.md` § Shipping status
  lists them.

- **Backend day arithmetic is explicitly UTC (internal, #342).** Next-due
  dates, snooze, the due-within, caretaker, upcoming and plant-tag cutoffs,
  the daily completion-count buckets, the analytics window, the
  seasonal-cadence month and the year-in-review default now use UTC date
  accessors rather than the process's local zone, as does the local dev
  server. The Lambdas already run with `TZ=UTC`, so no production answer
  changes; what changes is that none of them depends on that setting, which
  stays as defence in depth. A test now fails on any process-local date
  accessor in `backend/src`. The dashboard's due-today list is now split by a
  date comparison instead of matching the English label "Today", with no
  change in what it shows.

### Fixed

- **The payment-failed notice no longer names the free plan when the household
  keeps a better one.** A tier bought outright or a running gift stays in
  force under a declined card, so a household that owns Garden was wrongly
  told it now had Seedling's limits. Both the banner and Settings → Plan
  status now describe the plan the household actually keeps.

- **A reminder now arrives on the day its task is due, not the evening
  before (#343).** The hourly scan used to name every task due within the
  next 24 hours, while its one-a-day slot is keyed on the recipient's local
  date. A task due Tuesday was therefore announced on Monday, again at the
  first run of Tuesday, and then not at all for the rest of the day it was
  due. The scan now names a task on the calendar day it falls due in the
  recipient's own zone (the one quiet hours use), and each day after while it
  stays overdue. No task is classified differently and no stored value
  changes. Recipients still on the default `UTC` zone get UTC days and a UTC
  08:00. EN/ES.

- **A missing page now answers 404 with the app's own not-found page, not
  S3's XML error.** Since #723, `/care/no-such-plant` and every other URL that
  is not a route answered the right status, but with
  `<Error><Code>NoSuchKey</Code>…`, `application/xml`, as the body. The
  prerender now writes `dist/404.html` ("Nothing growing here") and the
  distribution serves it with the 404 (`404 → 404`, never a 200). The page
  carries no `og:site_name`, because the same rule answers for a missing
  `/assets/` chunk and that tag is what the Route 53 health check matches; the
  build fails if it ever does. The release smoke now also requires an
  unpublished care guide to 404 (#719).

- **`http://www.familygreenhouse.net` reaches the apex in one redirect, not
  two.** `www.` moved to a redirect-only CloudFront distribution that accepts
  both schemes, so its function answers `http://www` directly instead of
  CloudFront first bouncing it to `https://www` (#797). `www.` is unreachable
  for a few minutes while this release's Terraform applies; the apex is not
  affected.

- **`docs/mobile.md` no longer says iOS users already open links in the
  app.** Universal links (#803) are wired in the code but in no submitted
  build: 0.34.0, the only one, predates them. The new "Deep links" section
  (the heading three cross-references already pointed at) lists what is left
  (Associated Domains on the App ID, an archive, a device check) and records
  that Apple's CDN now serves the association file. The page also stops
  saying `LockedFeature` is not native-gated (it has been since #804), names
  the one native billing sentence that still points outside the app,
  says `@capacitor/app` backs iOS Universal Links only, and corrects the
  association file's counts to 47 declared routes and 23 browser-only.

### Security

- **Plant-tag tokens and cutting-share codes are hashed at rest, and a table
  dump no longer yields working sitter, kiosk or caretaker links either
  (#450).** Tag rows are now `PLANTTAG#{scrypt(token)}` and share rows
  `SHARE#{scrypt(code)}`, with no plaintext on the row, through one shared
  helper (`backend/src/utils/tokenHash.ts`) that API keys, calendar feeds,
  gift codes, sitter, kiosk and caretaker links now also call — the same
  construction each already had, pinned by a literal digest per surface.
  Every label already in a pot keeps scanning: reads try the hashed key, then
  one point read on the old plaintext key. That fallback, as shipped for
  sitter/kiosk/caretaker in #551/#569, also accepted a **digest** presented as
  a token (a digest is 64 hex characters, and `{PREFIX}#{digest}` is the
  hashed row's real key), so the dump those PRs protected against still
  produced working links; the fallback now honours a row only if it carries
  the presented token. The print sheet can show a new label's QR code only on
  the visit that issued it; after that the label is listed as printed and
  replaced with **New code**, and the tags API returns its `token` and `url`
  as null. A label issued before this release still shows its code until the
  backfill re-keys its row. `backend/src/scripts/backfillTokenHashes.ts`
  re-keys the remaining plaintext rows in place (tag, share, sitter, kiosk
  and caretaker; same token, so no label is reprinted) and drops the `notes`
  residue from pre-#741 share rows; it is dry-run by default and has not been
  run.

  **Operator note:** run the backfill after this release is deployed, never
  before — the previous code reads tags and shares only by the plaintext key,
  so re-keying under it would stop every printed label from scanning. Dry run
  first, then apply:
  `TABLE_NAME=family-greenhouse-production npm run backfill:token-hashes --workspace backend`,
  then the same with `-- --confirm`. It is safe to re-run; rows a live request
  changed mid-run are skipped and counted as `raced`.

## [0.35.0] - 2026-09-17

### Added

- **iOS universal links.** Tapping a familygreenhouse.net link the app already
  mails — an invite, a sitter link, a task reminder — now opens straight into
  the app on iOS instead of Safari. The serving side
  (`apple-app-site-association`, generated from `ROUTE_POLICY`) has been live
  since the Team ID landed; this closes the app-side half with the Associated
  Domains entitlement and `@capacitor/app`'s `appUrlOpen` listener. Android
  App Links are still unwired, pending the release-signing certificate's
  SHA-256 fingerprint.

- **Keep `GET /billing/plans` warm.** A scheduled EventBridge ping every 5
  minutes keeps the pricing page's first API call off a cold Lambda start,
  addressing the largest measured contributor to the missed 500ms p95 latency
  objective. No material recurring cost — the ping short-circuits before
  touching auth, the database, or Stripe.

- **Refer a friend.** A new Settings panel gives each person a link to share
  (`/register?ref=…`). When someone new signs up with it and creates their
  first household, that household starts with a free month of Garden, and so
  does the referrer's — the household they were in when they first opened
  the panel — unless it already has a live subscription, a gift or earlier
  referral month still running, or a lifetime plan at Garden or above, in
  which case the referrer's month is skipped rather than stacked. An account
  can use one referral, ever, and only on its first household. The same inbox
  on both sides (ignoring `+tag` aliases), or two addresses on one private
  domain, earns no bonus, though the sign-up still goes through; sharing
  gmail.com or another common provider does not count as a match. The panel
  lists each referral by date and whether it earned a bonus, never the other
  person's name or email. Household invites are unchanged and earn nothing.
  The panel also appears in the iOS and Android apps, because nothing on it
  is a purchase. EN/ES.

- **An email when a plan checkout is left unfinished.** A job that runs every
  20 minutes emails a household's admins once a plan checkout has gone 45
  minutes without Stripe reporting it paid or expired — the same condition
  behind the unfinished-checkout notice added to Settings → Billing in
  0.34.0, which only an admin who opened that page would see. Each admin gets
  it once per checkout attempt; a later attempt that is also abandoned gets
  its own email, and a send that fails is retried on a later run. It is not
  governed by notification settings (the email says so, and says it will not
  repeat), and it is never sent to an address on the suppression list, where
  a hard bounce, a spam complaint or repeated soft bounces put it. Like the
  in-app notice, it does not promise nothing was charged: it says a bank
  transfer or other delayed payment method can take days to confirm, and to
  look for a Stripe receipt before trying again. EN/ES.

### Fixed

- **Guideline 3.1.1: no price or purchase call-to-action inside the native
  shells.** `LockedFeature` — the card shown on paid surfaces like chat, the
  away-kit offer, and API keys — was showing a subscription price ("Included
  with Garden — $4.99 a month") and an "Ask \<admin\> to upgrade" button (or,
  for admins, a "Change plan" link) inside the iOS/Android apps, with no In-App
  Purchase behind either. Native now shows what the feature is with no price
  and no ask, reusing the same neutral notice the read-only billing screen
  already shows. Web is unchanged.

- **Six public pages had placeholder search descriptions.** The changelog,
  status, privacy, terms, support and account-deletion pages each carried a
  51–74 character meta description of generic copy ("Plain language.", "and
  recent incidents"), well short of what a search result shows. Each now
  says what the page actually covers — the monitored components on status,
  the named third parties on privacy, the sections of the terms — in 124–142
  characters, drawn from text already on the page; the social-card
  descriptions follow automatically. The "How to actually remember to water
  your plants" post, which fell back to its shorter index-card blurb, now has
  a search description of its own.

- **The identification top-up could still be bought inside the iOS and
  Android apps.** When a household runs out of plant identifications on the
  Add plant page, the web app offers a top-up pack with a Buy button that
  opens Stripe Checkout. The native apps showed that button too, a purchase
  outside the stores' own billing of the kind Apple's Guideline 3.1.1
  rejects. The apps now show only "This month's plant identifications are used up. Your
  allowance resets at the start of next month." Web is unchanged.

- **Price-change notices and refunds had no tooling.** The Terms promise
  that a household's admins are emailed at least 14 days before a running
  subscription's price moves, and nothing could send that email; a refund
  could only be made by hand in the Stripe dashboard, leaving no record in
  the repository. Two operator-run tools now exist, neither reachable from
  the app. `npm run notify:price-change --workspace backend` (a dry run
  unless `--confirm` is given) emails every admin of every household with a
  live subscription on the announced plan, refuses an effective date less
  than 14 days away, sends once per admin per announcement, changes no
  price, and records the notice in `docs/price-change-notices.json`.
  `scripts/issue-refund.mjs` (a dry run unless `--apply` is given) issues a
  refund the operator has already decided on and appends it to
  `docs/refund-log.json`. It does not decide whether a refund is owed, and no
  refund policy comes with it: the questions in #426, a refund window among
  them, are still open, and nothing in the deployed service issues a refund.

## [0.34.0] - 2026-09-14

### Added

- **An admin can now see that their last checkout never finished.**
  `GET /billing/me` derives `staleCheckout` from the same
  `pendingCheckoutSessionId`/`pendingCheckoutAt` marker the second-checkout
  guard already reads: unset unless that marker has gone stale, so an
  in-flight checkout (still refusing a second one) says nothing new. Settings
  → Billing shows it as an info notice, gated to admins and to
  `!awaitingEntitlement` so it can never contradict "hang on, you just paid."
  The copy is deliberately hedged — a Checkout Session using a delayed
  payment method can still settle after the notice starts showing — so it
  says "unless you paid using a bank transfer or another method that
  confirms after checkout" rather than promising nothing was charged. EN/ES.

- **One public page per plant with a cited verdict in the pet-toxicity table,
  at `/pet-safe/<slug>`.** Funnel measurement on 2026-09-13 found the site's
  problem is arrival: 12 interacting sessions and 3 real signups in 13 days,
  with the guide, blog and help pages drawing almost none of them. These pages
  answer the question people search ("is <plant> toxic to cats?") and are
  generated from `backend/src/models/petToxicity.ts`, the same table behind
  `GET /species/toxicity` and the assistant's pet-toxicity tool. Nothing about a
  plant is typed into the template.

  **A verdict is printed only beside the plant's own ASPCA listing that states
  it.** The nine per-plant listings the #384 entries were verified against moved
  from comments into data (`aspcaListing`). A blank, missing or unexpected field,
  an entry with no listing, and a listing that is silent or disagrees all render
  "Not assessed"; nothing defaults to "non-toxic". A plant with no cited verdict
  gets no page, so **9 pages are generated from the 29 plants in the table**. The
  other 20 carry verdicts but no per-plant source, and each gets its page the
  moment a verified listing is recorded.

  `scripts/check-plant-safety-pages.mjs` runs at the end of every prerender. It
  re-derives each page's claims from the table and the English catalog and fails
  the build if a page calls a plant non-toxic for an animal the table does not
  positively record as non-toxic with a source, if any visible text has no table
  field or catalog string behind it, if a citation or the note differs from the
  table, or if the head or JSON-LD says something the body does not. Negative
  controls in `PetSafePlantPage.test.tsx` show it failing on each.

  The CloudFront function serves the namespace with one prefix rule instead of a
  `PRERENDERED` entry per page, so its size does not depend on the number of
  plants, and an unpublished slug is S3's 404. `spa-router.test.mjs` fails if a
  per-plant entry is added. Sitemap `<lastmod>` for these pages comes from a
  committed ledger that pins each date to a digest of the page's table fields;
  a content change makes `sitemap:check` and `prebuild` refuse until
  `npm run plant-pages:lastmod --workspace frontend` re-dates that page. The
  routes are in the iOS association file's not-claimed set.

### Fixed

- **The og-image badge failed WCAG AA contrast.** "FREE FOR UP TO 20 PLANTS"
  rendered white text on `accent-500` (3.38:1, short of the 4.5:1 normal-text
  floor). Swapped to `accent-700` (already used for the threshold stroke
  elsewhere in the asset), measuring 6.44:1. The reviewed-hash pair in
  `check-brand-assets.mjs` moves with the regenerated raster.

- **The landing page never mentioned sitters, handoff, or a no-card, five-
  minute signup — two gaps the paid-acquisition readiness review (#786)
  found but didn't fix.** A visitor who clicked the vacation/sitter ad or
  keyword landed on a page that named the mechanism nowhere but one persona
  sentence; the features grid now has a "Someone else can cover" card and
  the "Away a lot" persona body names the actual mechanism (a link, no
  account, no app), grounded in the real Away Kit feature and its plan
  gating. Separately, "no credit card" lived one scroll below the primary
  CTA and the actual signup steps were never stated up front — flagged as
  the most likely place paid-traffic abandons; a note now sits directly
  under the CTA, reusing the "five minutes" figure the Setup section already
  states.

- **The blog named the care guides' plants fifty times and linked to a care
  guide zero times.** Twelve of the fourteen posts name at least one plant
  that has a `/care/<slug>` guide — the toxic-plants post names eleven, the
  pet-safe post ten — and none of them linked one, so every guide's inbound
  links from this site were the `/care` index and three rotated siblings,
  four in all, however often the site's own articles discussed the plant.
  The first body-text mention of each named guide in each post is now a link
  (50 anchors across 12 posts, in the plain form the posts already use for
  `/pet-safe` and for each other); one post named a plant only in a heading
  and gained a body clause to carry the link.
  `frontend/tests/unit/features/blogLinksToCareGuides.test.tsx` renders every
  post and holds it to the rule — a named guide is linked at least once, and
  every `/care/` link resolves to a guide that exists — so a guide added
  later, or a post that starts naming one, fails there until it links.

- **The site was indexed twice, once per hostname.** `www.familygreenhouse.net`
  is a second CloudFront alias over the same bucket, so both hostnames answered
  `200` with identical content and no redirect. Google treated them as two
  sites. Measured in Search Console on 2026-09-11 over the preceding three
  months: 7 paths were indexed **only** under `www.` (`/care`, `/care/zz-plant`,
  `/care/monstera`, `/care/snake-plant`, `/care/spider-plant`,
  `/care/peace-lily`, `/care/heartleaf-philodendron`), 15 **only** under the
  apex, and none on both — one site's ranking signal split across two
  hostnames, with the `www.` half sitting at average position 55-75 while the
  apex homepage sat at 6.2.

  Every page already emitted a self-canonical naming the apex. That was not
  enough, and this is the point: a canonical is a hint a crawler may ignore,
  and here it was ignored. The CloudFront function now answers `301` to the
  apex for any `www.` host, preserving path and querystring, as rule 0 — before
  the rewrites, so it covers even `/assets/*`, which rule 1 passes through
  untouched.

  The function is 10,149 bytes of CloudFront's 10,240 limit, so the long
  explanation lives in `frontend/scripts/build-spa-router.mjs`, which has no
  size limit, exactly as the size test's failure message prescribes. **91 bytes
  of headroom remain**, and the generated route map grows by one line per care
  guide and blog post: the next few pages will need the leaner map encoding
  that test also names.

- **A household that had just paid was told it was still on the free plan, with
  a button to buy again.** `createCheckoutSession` writes nothing to the
  household row — entitlement arrives only when the Stripe webhook does — so
  between the redirect back to `/settings/billing?status=success` and that
  webhook landing, `GET /billing/me` still answers with the pre-purchase tier.
  Settings → Billing rendered that answer as a flat statement of fact ("Your
  household is on the Seedling plan."), with **no acknowledgement of the
  payment anywhere on the page**, directly above a live "Switch to Garden"
  button. The identification top-up path two cards below has said "this can
  take a moment" since it shipped; the subscription path, the one that costs
  $4.99–$9.99 a month, said nothing — and `docs/billing.md` has described step
  4 of this flow as "the settings page reads the query string and shows a
  friendly notice" the whole time.

  The button was not only confusing. The server guard that refuses a second
  concurrent subscription keys off `stripeSubscriptionId` — exactly the field
  the webhook has not written yet — so a second checkout started in that window
  is accepted, and the household ends up paying for two subscriptions that both
  keep renewing.

  The page now says "Payment received — finishing up" while the webhook is
  plausibly still in flight, withholds every tier's purchase button while a
  paid checkout is unconfirmed, and — once the 20-second poll window lapses
  without entitlement — escalates to "Your payment went through, but your plan
  has not updated", naming the support address so the grant can be made by
  hand. A lifetime purchase counts as settled through `lifetimePlanId` (it
  clears the subscription id by design), and the top-up return keeps its own
  notice.

- **The iOS app-site-association file was never published, and every deploy
  said it was.** `frontend/public/.well-known/apple-app-site-association` has
  carried the real Team ID since #731 and is built into `dist/` correctly, but
  `.well-known/` is a hidden directory and `actions/upload-artifact` drops
  hidden files unless told not to. The build job recorded
  `include-hidden-files: false`, the artifact reached the deploy job without
  `.well-known/`, and the deploy's deliberately-guarded
  `if [ -f dist/.well-known/apple-app-site-association ]` found nothing to
  copy. Nothing failed: `Deploy to Production` for `v0.33.0` uploaded 331
  objects, none of them under `.well-known/`, and reported success while
  `https://familygreenhouse.net/.well-known/apple-app-site-association`
  answered `404 NoSuchKey`. Universal links cannot be verified against a 404,
  so this blocked the iOS Associated Domains work behind a green deploy.

  Both workflows that hand `frontend/dist` to a deploy job now set
  `include-hidden-files: true`. `scripts/deploy.sh` reads `frontend/dist` in
  place and never crosses an artifact, so it was never affected.

  `scripts/check-well-known.mjs` could not have caught this: it verified that
  the file is committed and that each deploy path names it with the right
  content type, but nothing asserted the file survives the trip. The assertion
  now lives in `scripts/artifact-hidden-files.mjs`, in its own module because
  the gate runs at import time and cannot be imported by a test, and
  `scripts/artifact-hidden-files.test.mjs` covers it — including that both
  real workflows carry the flag, so removing it fails a test rather than a
  deploy six weeks later.

### Added

- **Gift subscriptions (ADR 0028).** Any signed-in member can pay once, on
  their own card, for 1–12 months of Garden or Greenhouse for another
  household — priced at the monthly rate times the months, no discount — and
  gets a code in Settings → Billing to pass on. A household admin redeems the
  code there; the gift runs from that day, ends on the clock with nothing
  deleted, and is metered exactly as the paid tier. A code stays valid for a
  year, is consumed only when a household actually receives the gift, and is
  refused (unspent) on a household with a running subscription, a running
  gift, or a lifetime tier at or above it. `POST /billing/gift/checkout`,
  `POST /billing/gift/redeem`, `GET /billing/gift/purchases`; `gift` on
  `GET /billing/me`; `giftSubscriptions` on `GET /billing/plans`. Nothing is
  for sale until the owner creates the two one-time Stripe prices and sets
  `stripe_price_id_gift_garden_month` / `stripe_price_id_gift_greenhouse_month`.
- **Product analytics, switched on — cookieless, opt-out-honouring, and
  fixture-proof.** Until now the funnel could only be read from CloudFront
  logs with smoke fixtures excluded by hand: 12 real sessions, 3 sign-ups, 1
  confirmed, 1 activated, 0 payments over 13 days, measured once. The
  `PostHog`-shaped shim that has shipped inert since the start is now wired end
  to end, so the moment `PRODUCTION_POSTHOG_KEY` exists as a repository secret
  the next deploy ships it and every stage of sign-up → confirm → activate →
  hit a limit → open billing → checkout started → checkout completed is
  countable per real household. `docs/analytics.md` is the design; the rest is
  what changed.

  - **Three events fill the gaps in the funnel.** `signup_started` (the
    register form accepted by the API; held and replayed at first sign-in like
    the other pre-identity events), `plan_limit_hit` (recorded by the axios
    interceptor for every 402 — plant cap, member cap, homes cap, API keys,
    chat, cross-home Today, the identify allowance — with a bounded route
    family as its only property, deduped against react-query retries) and
    `billing_opened` (Settings → Billing rendered, the one page-level event).
    A gate in `scripts/check-doc-figures.mjs` now holds each of the seven
    stages in the doc's funnel table to a live call site, comments excluded,
    so a refactor that drops one fails `verify` instead of showing up as a
    permanent zero on a dashboard step.
  - **Global Privacy Control is an opt-out, alongside Do Not Track.** Either
    signal silences every rail in the shim — PostHog and the first-party
    endpoint — and nothing is queued or stored while it is on. GPC is the
    signal the CCPA/CPRA regulations name as a valid opt-out for California
    residents.
  - **Test fixtures are excluded structurally.** The post-deploy smoke browser
    declares GPC before the app boots, and the spec asserts that no request
    reached PostHog or `POST /telemetry/product` during the run — a negative
    control that rolls the release back if the deployed bundle ever ignores
    the signal. The Route 53 health check executes no JavaScript and cannot
    emit an event.
  - **Cookieless by construction, and now tested.** The shim never touches
    cookies or web storage; the identity is the Cognito sub in module memory,
    set only after sign-in. Every PostHog payload carries `$geoip_disable`.
  - **Disclosure rewritten.** The privacy policy (en/es) states what is sent,
    keyed how, to whom (PostHog Cloud US), for how long, how to opt out, and
    that account deletion does not delete the PostHog person; the DPIA, the
    iOS privacy manifest (`UserID` gains the Analytics purpose;
    `ProductInteraction` is declared; tracking stays `false`), `docs/security.md`
    and `docs/external-services-setup.md` follow.

- **A sign-up that never confirmed its email now gets one reminder, and only
  one.** A self-service account starts `UNCONFIRMED` and receives one code that
  is valid for 24 hours. Cognito never expires or deletes such an account: it
  cannot sign in, the address cannot register again, and nothing ever
  contacted the person again. The 2026-09-13 funnel measurement found 2 of 3
  real sign-ups since 2026-09-01 stopped exactly there.

  The hourly `reminders` Lambda gains a third pass,
  `services/confirmReminders.ts`. It resends the confirmation code through
  Cognito once, between 24 hours (when the first code expires) and 7 days after
  sign-up. The CustomMessage trigger renders it as a reminder
  ("Finish setting up Family Greenhouse — here is a new code"). Unconfirmed
  accounts are still not let into the app.

  - **Exactly once.** `POST /auth/signup` writes one row per sign-up, keyed by
    the opaque Cognito `sub`. Before sending, the pass claims that row with a
    conditional write, so concurrent runs, EventBridge retries and redeploys
    cannot send twice. A crash after the claim loses a reminder rather than
    doubling one.
  - **Never emailed:** accounts created before this ships (they have no row),
    anything not `UNCONFIRMED`, disabled or deleted accounts, and addresses on
    either suppression list. The SES account-level list matters here because
    Cognito sends with no configuration set, so a bounced confirmation email is
    recorded only there.
  - **Never a smoke fixture.** The post-deploy smoke run writes a
    `TESTFIXTURE_SIGNUP#` marker, keyed by a hash of its address, before it
    submits the public sign-up form. The pass skips any account with that
    marker, even if the run died before teardown.
  - **Measured, not tracked.** Two aggregate counts are published in Embedded
    Metric Format under `FamilyGreenhouse/SignupConfirmation`:
    `ConfirmRemindersSent` and `ConfirmedAfterReminder`. There is no pixel, no
    redirect link, and no address or id in any log line.

  `/confirm-email` opened with no session (from the reminder's link, in a new
  browser) now offers "I already have a code". Before, it could only request
  another code.

  **Infrastructure:** the shared Lambda role gains the read-only
  `ses:GetSuppressedDestination`, and the CustomMessage Lambda changes. Both
  ship with the next `v*` tag, not on merge.

### Changed

- **The iOS project commits the Apple team, and the mobile docs no longer
  claim a purchase guard the app does not have.**
  `frontend/ios/App/App.xcodeproj/project.pbxproj` set `CODE_SIGN_STYLE =
Automatic` with no `DEVELOPMENT_TEAM`, so the first Archive on a fresh clone
  stopped at "Signing for 'App' requires a development team" and the fix lived
  in one person's Xcode rather than in the repository; `DEVELOPMENT_TEAM =
6X5YH93QNM` is now in both build configurations, pinned by
  `tests/unit/config/iosEntitlements.test.ts` against `TEAM_ID` (not a literal)
  so this second copy cannot drift, and against `ENROLLMENT_ID` so the
  look-alike cannot be signed with either. Separately, `docs/mobile.md` said
  "All purchase UI is hidden (`BillingSettings.tsx` gates on `isNativeApp()`)".
  `LockedFeature` is not native-gated: on `/chat`, the trip-sitter offer and API
  key settings it renders a subscription price ("Included with Garden — $4.99 a
  month for the whole household") and an upgrade call to action inside the
  shells, which is what a store reviewer on the free tier reaches by following
  the listing's own description of the care assistant. The docs now say what is
  actually gated; gating `LockedFeature` is a product decision and is not made
  here. The release checklist also now records what the privacy manifest has
  to declare beyond its seven types before a TestFlight build — the shells'
  product and frontend telemetry, and the analytics rail being turned on —
  and `docs/mobile.md` no longer lists Apple Developer Program enrollment as
  undone.

- **The latency SLO is now alarmed as an error-budget burn rate instead of a
  five-minute percentile.** `family-greenhouse-application-latency-p95-production`
  evaluated p95 of `ApplicationLatency` over a 300-second period. Measured over
  28 days of production access logs (2026-08-16 → 09-13, 3,694 non-health
  requests), only 9.3% of five-minute periods contain any application traffic
  at all and 81% of the ones that do hold two requests or fewer — so that
  "p95" was, most of the time, the slower of two requests, and it fired on
  single Lambda cold starts. It recorded **94 `OK -> ALARM` transitions in 30
  days** (median 10 minutes in ALARM, 40 of them on 2026-09-11), which is 94
  of the 100 transitions recorded across all 33 alarms in the stack, each one
  emailing the alerts topic twice.

  It is replaced by `latency-fast-burn` (>72% of requests over 500 ms across
  most of an hour, a 14.4x burn) and `latency-slow-burn` (>30% across most of
  six hours, a 6x burn), mirroring the availability burn alarms multiplier for
  multiplier. Both read the share of requests above the objective as
  `PR(500:)`, a percentile-rank statistic on the metric already collected, so
  no metric math, no new metric filter and no access-log change was needed. Replayed over the same 28 days: fast fires 0
  times, slow fires once. The objective itself is unchanged at `p95 <= 500ms`;
  `scripts/check-observability.mjs` now reads the 500 ms boundary and both
  burn rates out of `observability/slos.yaml` and asserts the Terraform
  carries them, so the alarms cannot drift from the SLO they implement.

  The SLO is currently missed — the 28-day p95 is 1,673 ms and 21.8% of
  requests exceed 500 ms, a sustained 4.4x burn caused by cold starts. That is
  tracked as a product problem in #730 rather than as a repeating page.

### Removed

- **The dormant Google Tag Manager loader.** `analytics.ts` would have injected
  `googletagmanager.com/gtm.js` on sign-in had `VITE_GTM_ID` ever been set;
  no environment set it. The 2026-09-13 analytics decision is PostHog only and
  cookieless, and GTM/GA4 set cookies that would have voided that posture, so
  the loader, its `PRODUCTION_GTM_ID` / `STAGING_GTM_ID` build variables, the
  Google allowances in both Content-Security-Policies, and the privacy
  policy's Tag Manager paragraph are gone rather than left one repository
  variable away from re-enabling themselves. `script-src` is now `'self'`
  alone in both policies.

### Fixed

- **The server can now refuse a second plan checkout while the first is
  unreported by Stripe.** Every billing field on the household row is written
  by the webhook, and `createCheckoutSession` wrote nothing — so between Stripe
  redirecting a buyer back and `checkout.session.completed` landing, the guard
  against a second concurrent subscription read `stripeSubscriptionId`, the one
  field the webhook had not written yet, and passed. A second click in that
  window minted a second Session: two subscriptions, both renewing. The
  Session handed out is now recorded on the row the instant it exists
  (`pendingCheckoutSessionId` + `pendingCheckoutAt`, internal — never on
  `GET /billing/me`) with a conditional write, so two concurrent requests
  cannot both hand out a URL; another plan checkout is refused while the marker
  is under 45 minutes old (the Session itself now expires after 30, Stripe's
  minimum, which is what keeps an abandoned checkout from locking a household
  out for the 24-hour default); the settled webhook clears it in the same write
  that records the subscription, and `checkout.session.expired` — optional on
  the endpoint — releases it early. A marker the row could not write means no
  URL is handed out, and a marker that cannot be dated is refused, never read
  as "nothing pending". The refusal is a 409 with `details.code:
CHECKOUT_PENDING`; the web client says a checkout is already in progress and
  not to check out again. `docs/billing.md` § _One plan checkout at a time_.
- **The $1.99 identification top-up was for sale where identifications could
  not be made.** `PLANT_ID_API_KEY` had length 0 in production;
  `POST /plants/identify` answered "not configured" and consumed nothing, which
  is correct — and nothing on the checkout path checked it, so a buyer paid for
  twenty credits nothing would ever draw on. `identifyTopUpSummary` now takes
  whether identification is configured in the process answering, so
  `GET /billing/plans` publishes the pack as unavailable and the card is not
  shown; `POST /billing/top-up/checkout` refuses with 400
  `details.code: IDENTIFICATION_NOT_CONFIGURED` before DynamoDB or Stripe. The
  answer is per process: the `billing` Lambda is not given the key today
  (`infrastructure/modules/api/main.tf`, `handler_integration_environment`),
  so the pack stays off there until it is — the correct answer for a process
  that cannot vouch for it.

- **`/blog`, `/blog/<slug>` and `/changelog` showed US readers the day before
  the date they publish.** Each rendered its `date:` literal with
  `new Date(iso).toLocaleDateString()`: a date-only string parses as UTC
  midnight, and rendering that instant in the browser's zone lands on the
  previous day anywhere west of UTC. The post dated 2026-07-01 read
  "June 30, 2026" under an `article:published_time` of 2026-07-01, the three
  changelog entries dated 2026-09-02 read "Sep 1", and a changelog entry on
  the 1st of a month would have been filed under the month before. The
  prerender runs in UTC and wrote the right day into the HTML; hydration in
  a US browser then rewrote it wrong, so the page a crawler read and the
  page a reader saw disagreed by a day. All four call sites now go through
  `formatContentDate`, which the care guides adopted first.
  `frontend/tests/unit/features/publicContentDates.test.tsx` renders the three
  pages under the test suite's pinned America/New_York zone and holds the
  1st to the 1st, the 2nd to the 2nd, and a first-of-month entry to its own
  month.

- **Every care guide published its fact-review date as its modification date,
  and six of them were 80 days stale.** `reviewed` — the day a human last checked
  a guide's facts — fed `dateModified`, `article:modified_time` and the
  sitemap's `<lastmod>` as well as `datePublished`. Two edits then landed
  without touching it (#649 rewrote six `metaTitle`s, #651 linked twelve guides
  to `/pet-safe`, both 2026-09-05), so `/care/zz-plant`, `/care/peace-lily`,
  `/care/aloe-vera`, `/care/calathea`, `/care/dieffenbachia` and
  `/care/heartleaf-philodendron` advertised `<lastmod>2026-06-17</lastmod>` for
  content that changed on 2026-09-05, and the other eighteen ran one to three
  days behind. `lastmod` is the one sitemap field a crawler still reads, and it
  reads it to decide whether a URL is worth refetching — understating it is the
  direction that skips the recrawl of a page whose title just changed.
  `CareGuide` now carries a separate `updated` date, reconstructed from
  `git log` over `careGuides.ts` (a guide whose only recorded write is the
  repository's root commit keeps its review date rather than an invented later
  one), and that field — not `reviewed` — drives `dateModified`,
  `article:modified_time` and `<lastmod>`. The page prints both dates under
  the FAQ, so the claim the markup makes is one a reader can see and a
  proofreader can catch going stale. `careGuides.test.ts` refuses an
  `updated` earlier than its `reviewed`, a date in the future, or a registry
  in which the two have quietly collapsed back into one; `CareGuidePage.test.tsx`
  holds the JSON-LD, the Open Graph tag and the visible `<time>` to the same
  literal and checks the printed day is the day the literal names — a naive
  `toLocaleDateString` on a `YYYY-MM-DD` string prints the day before,
  anywhere west of UTC. The renderer that gets this right is
  `formatContentDate` in `frontend/src/utils/contentDate.ts`, shared so the
  blog and changelog can stop making the same mistake.

- **The deep-link gates could not tell this account's Enrollment ID from its
  Team ID.** An `appID` is `<Team ID>.<bundle id>`, and
  `scripts/check-well-known.mjs` refused a Team ID that was not exactly ten
  uppercase alphanumerics — with a comment saying that rule also caught the
  Enrollment ID, the look-alike number Apple shows while an application is
  pending. It did not. `ACKGM9XK9V` is ten uppercase alphanumerics too:
  substituting it for `TEAM_ID` and regenerating left `npm run aasa`,
  `npm run aasa:check` **and** `npm run well-known:check` all green, and would
  have published a file that parses, uploads, caches, and is fetched by Apple
  with a 200 while every universal link silently kept opening Safari — no
  server-side trace, weeks of feedback loop, on someone else's device. A wrong
  answer of the right shape cannot be refused by shape, so it is now refused by
  value: `ENROLLMENT_ID` and a shared `teamIdProblem()` in
  `frontend/scripts/app-site-association.mjs`, used by the generator (so
  `npm run aasa` refuses to WRITE the file) as well as by the checker (so a
  file already on disk is refused before it ships). One predicate, two callers,
  because the thing that writes this file and the thing that blesses it drifting
  apart is the same class of bug one layer up.

- **In-app copy that promised what the code refuses.** Eleven strings in both
  locales, each checked against the handler that decides it:
  - API keys: "Keys issued earlier keep working" while the household is off
    Greenhouse — `middleware/apiKey.ts` re-checks entitlement AND the issuer's
    membership on every use and 403s with "This household has downgraded". The
    read-failure notice named revocation as the only way a key stops working.
  - Plant import: "Paid plan changes are paused" rendered unconditionally on a
    plan-limit hit, with no commercial-hold guard, months after the hold was
    lifted (`commercial-status.json`).
  - Archiving: "You can restore it whenever you're ready" — restoring is
    cap-checked exactly like creating and 402s at the plant cap.
  - Wall display: "they can't see your notes" — the kiosk payload carries each
    plant's space and placement note. The placement-note field hint said the
    note is shared with sitter links only; caretaker seats and the wall
    display receive it too.
  - Identifications: "a higher plan includes more each month" was shown to
    Greenhouse households, which have no higher plan.
  - Sitter brief: "Everything below was written by the household" — the same
    page prints our pet-safety line.
  - Invites: "already invited today" is a rolling 24 hours.
  - `Settings → Billing` is labelled **Plan status** in the UI.
- **Spanish copy that differed from English on facts**: the analytics note and
  three caretaker-seat strings named a "plan Jardín" and a "Configuración"
  menu that do not exist (plan names ship untranslated; the menu is "Ajustes"),
  and the caretaker Revoke control read "Cancelar", the same word as Cancel.

- **Help answers that were wrong about the product.** `helpContent.tsx` imports
  nothing from the backend, so every figure and rule in it is hand-typed; eight
  had drifted from the code, and each is now checked against the handler that
  decides it:
  - Leaf health was published as "capped at 200 checks per household per
    calendar month". Production caps the free tier at 20
    (`leaf_health_monthly_cap_seedling`), so the page overstated the free
    allowance tenfold.
  - Sitter links were listed under "admins alone can" three times.
    `createSitterLink` carries no `requireAdmin` — any member can create one,
    and the creator or an admin can revoke.
  - "A sitter link they created stays active" after removing a member: removal
    revokes their sitter links, plant tags and kiosk links (#449).
  - "Plants → Import" is not a menu that exists; the only entry point is in
    Settings → Account.
  - "If the species is freehand text … you get nothing automatically":
    `suggestTaskTemplate` matches the typed text, so freehand "monstera" gets
    the full bundle.
  - "One email always goes out regardless of preferences": three do — welcome,
    account-deletion confirmation, and billing emails.
  - "Two features do switch off with the tier" listed two of about ten.
  - The `data` section's search-result description offered "photos and care
    history"; neither export contains either.
  - Menu paths: the billing tab reads **Plan status**, the account tab
    **Account**.
  - `delete-account` said "immediate and permanent" without the backup caveat
    the deletion email itself discloses.
- `backend/tests/unit/config/helpFigures.test.ts` re-derives the free-tier caps,
  the three plant caps, the sitter windows, the identification allowances and
  both leaf-health caps from `plans.ts`, `identifyBudget.ts` and the production
  tfvars, and fails in both directions.

- **Public copy that overstated what the free plan and the app do.** Each
  sentence now matches the code that decides it:
  - Two blog posts said "free for households with up to 20 plants", naming the
    cap least relevant to a post about _shared_ care and omitting the 1-home
    and 3-member caps.
  - Two sitter posts promised a link that shows "only the tasks actually due
    while you're away", with no mention that the free window is a week (not 90
    days) and that anything already overdue is on the list too.
  - A post said the app "assigns each task to one person instead of reminding
    everybody"; unassigned tasks remind every member.
  - The landing page offered "export all of it"; the export is profile,
    notification preferences, memberships, plants and tasks — no completion
    history, activity feed or photo files. And "A year, looked back on" is a
    30-day window on the free plan.
  - The store listings advertised the care assistant with no plan qualifier
    (it is Garden and up, bought on the web), a sitter link that "expires on a
    date you choose" (a week on free), and identification with no allowance.
  - `store-assets/README.md` described the demo household's four due-today
    tasks as spread "across three people"; one is deliberately unclaimed.
  - `docs/accessibility.md` published a conformance table reading "(none
    currently) — all previously documented gaps closed" while the same
    document lists five open gaps.
- `scripts/check-plan-copy.mjs` (new, in `npm run verify` and in CI) re-derives
  the free plan's caps from `backend/src/models/plans.ts` and checks all
  fifteen public statements of them, failing in both directions.

> > > > > > > origin/main

- **The privacy policy described one account-free surface and the product has
  three.** It had a section for sitter links and nothing for the wall display
  or caretaker seats — even though a caretaker seat collects a third party's
  name, typed by the household and kept on every visit record, and a wall
  display link never expires. The policy now says what each link shows, what
  neither shows, and how long a seat can run; the Stripe paragraph now lists
  the billing fields actually stored (a scheduled cancellation, a tier bought
  outright, the date a free trial was first used), not a subset of them.
  `backend/tests/unit/config/privacyTokenSurfaces.test.ts` holds the new
  sentences to `caretakerService` and `kioskService`.
- **`docs/analytics.md` was one event short of what the product captures.**
  `upgrade_requested` shipped in the browser union and the API accept-list and
  was documented nowhere, while the privacy policy sends readers to that file
  for the full list. `scripts/check-doc-figures.mjs` now re-derives the three
  event vocabularies and fails in both directions.
- **`docs/security.md` published a CSP the app stopped shipping.** It stated
  `script-src 'self'` with no third-party origins; the shipped policy admits
  Google Tag Manager and two Analytics hosts. The document now quotes the
  policy from `frontend/index.html` and the same gate keeps them equal.
- **`docs/multi-household.md` said account deletion keeps the departing user's
  name** on activity events and completions. It does not:
  `accountCleanup.anonymizeUserInHousehold` rewrites both to "Former member",
  which is what the privacy policy and `docs/support.md` already said.
- **`README.md` credited household authorization to Cognito custom claims**,
  the one input `middleware/auth.ts` documents as untrusted. The membership row
  is the authority.

## [0.33.0] - 2026-09-13

### Security

- **A sitter link exposed a plant's private notes.** The handoff brief behind
  a sitter link (`GET /sitter/{token}/brief`, the page at `/sit/{token}/brief`)
  returned the plant's free-text `notes` word for word whenever the plant had
  no house rule. That is the ordinary case, because the house rule is optional.
  A sitter link is an unauthenticated bearer credential, so anyone holding one
  could read those notes. Measured before the fix: a note reading "the spare
  key is under the mat" came back verbatim. The privacy policy has always said
  a sitter link does not expose plant private notes. The fallback shipped with
  the brief in #420 (first tagged in 0.24.0). It affected links from
  households whose plan includes the brief; on other plans the brief returns
  a 404.

  The fix is in code, not copy. `resolveCareNote` now reads the house rule
  (`careRule`) and nothing else, so a plant with no rule shows "No note for
  this plant." The brief page's "The household's note" heading is gone in
  `en` and `es`. `backend/tests/integration/sitter-privacy.test.ts` fetches
  both public sitter routes with nothing but the token and checks each clause
  of the published privacy paragraph against the bytes that come back.

  This stops further exposure and recalls nothing: a brief opened before this
  release may already have shown those notes.
  ([#709](https://github.com/ChelseaKR/family-greenhouse/issues/709))

### Added

- **`https://familygreenhouse.net/.well-known/apple-app-site-association` is
  served for iOS universal links.** Before this release that URL returned
  a 404. The file names the app `6X5YH93QNM.net.familygreenhouse.app` and is
  generated from the `<Routes>` table in `frontend/src/App.tsx`
  (`npm run aasa --workspace frontend`). It claims 24 of the 45 declared
  routes, with 22 components: the signed-in app plus the token links
  (`/sit/*`, `/sit/*/brief`, `/join/*`, `/shared/*`, `/tag/*`, `/kiosk/*`,
  `/caretaker/*`). Marketing and content pages, the email-link auth routes
  and `/account-deletion` stay in the browser. The only thing that uploads it
  is an explicit `aws s3 cp` step with `--content-type "application/json"`
  and `--cache-control "max-age=300,public"`, present in both CD workflows and
  `scripts/deploy.sh`. All three refuse to upload a file that still carries
  the `TEAMID_PENDING` placeholder.

  **Nothing changes for users yet.** No installed app declares the Associated
  Domains entitlement, so every link keeps opening in the browser. The file
  has to be live and verifiable before that entitlement is added, and this
  release does that part.

  Two gates now run in CI's Lint job. `aasa:check` is new: it fails if the
  committed file differs from the generator's output, if App.tsx declares a
  route nobody classified, or if a public route such as `/account-deletion`
  is claimed. `well-known:check` has existed since #658 but ran in no
  workflow, only in the local pre-push gate. It now also refuses a Team ID
  that is not exactly ten uppercase alphanumerics. (#731, refs
  [#469](https://github.com/ChelseaKR/family-greenhouse/issues/469))

### Changed

- **The privacy policy's sitter-link paragraph now lists everything a sitter
  sees.** It named four things: due tasks, plant names, each plant's current
  space and its placement note. On a plan that includes the Away Kit, the
  same link also opens the brief. The brief adds each plant's house rule, its
  entry in the verified pet-toxicity list, and its latest photo at an address
  that stops working when the link does, and it lets the sitter send a photo
  back to a plant's timeline. The paragraph now says all of that in `en` and
  `es`. The sentence saying a link does not expose plant or task private
  notes is unchanged, and is now true. The help page's sitter section and the
  House rule hint on the plant form were brought into line; the hint now says
  a sitter never sees the Notes field. ADR 0015 is amended, including one
  correction: the brief does carry the opaque household id, inside the signed
  photo URL's S3 key. (#732)

- The privacy policy's effective date is now September 13, 2026, the day #732
  changed its sitter-link paragraph; it had stayed at September 12.

- **A post-deploy smoke test that failed and then passed on its retry no
  longer reads as a clean deploy.** The smoke config retries once in CI, and
  Playwright exits 0 on a flaky result, so a smoke test that failed against a
  release and passed on the retry left only a log line. The smoke run now
  writes a JSON report. A new step in `smoke-tests`
  (`scripts/smoke-flaky-report.mjs`) names every retried test in the step
  summary and sets a `flaky` output; it is `continue-on-error` and always
  exits 0. `notify` fails the workflow run when that count is non-zero, empty
  or `unknown`. `rollback` is unchanged and still keys only on
  `smoke-tests.result`, so a retried pass keeps the release. A red `Notify`
  job on a kept release means a retry happened, not that production rolled
  back. `cd-production.yml` runs as of the tag, so this release is the first
  deploy to run the new step.
  ([#703](https://github.com/ChelseaKR/family-greenhouse/issues/703))

- **The Terms' 14-day price-change notice can no longer be broken silently.**
  The Terms promise that a running subscription keeps its price, and that if
  it ever has to move, the household's admins are emailed at least 14 days
  first. Nothing sends that email: billing emails go out only from Stripe
  webhook events. No price change is planned, so this release neither
  rewords the promise nor builds the emailer. Instead a backend test
  (`priceChangeNoticeGate.ts`) scans `backend/src` for the nine Stripe calls
  that can move a running subscription's price (`subscriptions.update`,
  `subscriptionSchedules`, `invoiceItems` and six more; `backend/src` makes
  none today). It fails the build unless each call is covered by a notice in
  `docs/price-change-notices.json` with a real `emailedOn` date and an
  `effectiveOn` at least 14 days later. A catalog or `stripe_price_id_*`
  change is deliberately not gated: a new price applies only to new
  subscriptions. `docs/billing.md`'s price-change section says what the gate
  cannot see. No runtime behaviour changes.
  ([#710](https://github.com/ChelseaKR/family-greenhouse/issues/710))

## [0.32.0] - 2026-09-13

### Fixed

- **A mis-pasted top-up price id would have charged whatever that price
  charged, and still handed over twenty identifications.**
  `createIdentifyTopUpCheckoutSession` resolved
  `STRIPE_PRICE_ID_IDENTIFY_TOP_UP` and passed it straight to Stripe. It never
  called `assertPriceMatchesCatalog` and did not import `stripePrices` at all,
  so nothing compared the amount Stripe would actually charge against the $1.99
  the pack publishes.

  That gap is worse on this path than on the subscription path it was copied
  from, because the webhook grants credits from the `credits` metadata stamped
  onto the Session at checkout rather than from what Stripe charged. **The
  amount taken and the value delivered never meet.** A transposed `price_...`
  in `terraform.tfvars` bills whatever that price bills and still hands over
  the twenty identifications. Reproduced before fixing: with
  `STRIPE_PRICE_ID_IDENTIFY_TOP_UP` pointed at a $79.99/yr recurring price, the
  old code made zero `prices.retrieve` calls and minted a Session stamped
  `credits=20`. Neither existing guard could see it —
  `stripe_price_ids_are_live` attests the Stripe _mode_ of an id, and a price
  id encodes neither the amount nor whether it recurs.

  The fix uses the mechanism that was already there rather than a second one.
  `stripePrices` gains the pack as a first-class catalog row derived from
  `IDENTIFY_TOP_UP_PACK` (never a restated `1.99`), and
  `assertIdentifyTopUpPriceMatchesCatalog` runs `reconcilePrice` and throws the
  same `PriceReconciliationError` the plan path throws. Checkout calls it
  immediately before minting the Session and **fails closed**: a price that
  cannot be retrieved is a refusal, not an assumption. The pack also joins
  `expectedPrices()`, so `reconcileConfiguredPrices` — the sweep that answers
  "is anything configured to charge what we never published" — now covers it;
  a sellable amount missing from that list is one the sweep silently declares
  clean. `PriceCadence` gains `one_time` so a 365-day credit pack is not
  described to an operator as "the lifetime tier", and
  `ExpectedPrice.planId` / `PriceReconciliation.planId` become
  `itemId: CatalogItemId`, because a field named `planId` holding
  `identify-20` would be a lie in the one place an operator reads to find out
  which slot is misconfigured.
  ([#725](https://github.com/ChelseaKR/family-greenhouse/issues/725))

- **A paid checkout that granted nothing wrote no log line and fired no
  alarm.** A paid identification top-up whose `credits` metadata was missing or
  nonsensical made `identifyTopUpGrantFromEvent` return null;
  `deltaForStripeEvent` returns null for every top-up session by design; and
  `applyStripeEvent` then took a bare `return`. **The household was charged
  $1.99, received no credits, and nothing was written anywhere** — Stripe's
  delivery log showed a 200 and the billing log showed nothing at all. The
  `stripe_webhook_no_grant` metric filter matched only three subscription-path
  messages, so no alarm could fire. Money taken, nothing delivered, nobody
  alerted. Reproduced before fixing, on a paid `checkout.session.completed`
  carrying `credits: "twenty"`: 0 DynamoDB writes, 0 log lines, 0 filter
  matches.

  That bare `return` was the one exit a settled payment could reach having
  granted nothing; every other early return already logged its reason first. It
  now calls `warnPaidEventGrantedNothing`, which emits
  `stripe_event_paid_no_grant` with the session id, both household identity
  routes, and the `purchase` / `credits` / `planId` metadata, and the existing
  metric filter's pattern is extended to match it. The message is defined once
  (`PAID_NO_GRANT_LOG_MESSAGE`) and `scripts/check-observability.mjs` reads
  that literal out of `billing.ts` and asserts Terraform still matches it, so a
  rename cannot quietly un-alarm the path. The new pattern was verified against
  AWS's own evaluator (`aws logs test-metric-filter`, read-only): it matches
  the real NDJSON line this code emits, still matches the existing messages,
  does not match a successful grant, and **the pattern deployed in production
  today does not match the new message** — so the Terraform change is
  load-bearing rather than decorative.

  The guard is keyed on `payment_status === 'paid'` for the two checkout events
  and nothing else, so the correctly-silent paths stay silent: an unpaid or
  deferred session, a trial, and every subscription or invoice event. An alarm
  that fired on those would be trained away inside a month. It logs and returns
  rather than throwing — the broken metadata is fixed on the Session, so
  redelivery would fail identically until Stripe gave up, and refusing the
  webhook would replace a silent failure with a wall of 5xx. **The grant itself
  is still made by hand**, from the session id in the log line. The alarm and
  metric filter already existed and are already wired to
  `family-greenhouse-alerts-production`; this release changes the filter
  pattern and the alarm's description, and creates nothing.
  ([#727](https://github.com/ChelseaKR/family-greenhouse/issues/727))

- **Every billing email linked to a page that does not exist.** The footer on
  every transactional billing message, in `en` and `es`, ended with
  `familygreenhouse.net/settings/notifications`. `frontend/src/App.tsx`
  declares `/settings` and `/settings/billing` and nothing between them, so
  React Router matched the catch-all and rendered "Nothing growing here" — and
  once #719's CloudFront change lands it would be a hard 404. A customer who
  had just been charged, following the only control those emails offer (they
  deliberately carry no unsubscribe link), landed on a not-found page. The
  notifications tab is reached by query parameter, not by path, so the link is
  now `/settings?section=notifications`, which is what `SettingsPage` has
  always built. The footer's own unit test asserted the broken URL for every
  notice kind in both locales, so the suite pinned the defect instead of
  catching it; it now derives the claim from the router's declarations. New
  `links:check` gate (`scripts/check-app-links.mjs`, in `npm run verify` and in
  CI's required Lint job) fails the build on any backend-built URL that is not
  a declared route. Swept at 39 of 39 paths resolving. (#721)

- **`sitemap.xml` advertised a freshness `/changelog` did not have.** Measured
  live on 2026-09-13: `<lastmod>2026-09-12</lastmod>` against a page whose
  newest visible entry was `2026-09-02`. The date was read from the newest
  `## [x.y.z] - YYYY-MM-DD` heading in this file, which is a different
  document on a different cadence — several releases a week against a
  hand-curated page that gains an entry every few weeks. `lastmod` is the one
  sitemap field that is a factual claim about the content, and recrawls that
  find nothing new are how a host's `lastmod` stops being trusted for every
  URL on it.

  It now comes from the `date:` literals in `ChangelogPage.tsx`'s own
  `ENTRIES`, taking the maximum — the same `max(children)` rule `/blog` and
  `/care` already use, applied to the entries `/changelog` actually renders.
  `sitemap:check` could not have caught this: it byte-compares the committed
  sitemap against what the generator produces, so both sides read the same
  wrong source, and it can only tell a stale file from a fresh one.
  ([#718](https://github.com/ChelseaKR/family-greenhouse/issues/718))

### Changed

- **Every URL on `familygreenhouse.net` answered HTTP 200**, including ones
  that do not exist. Measured live on 2026-09-13:
  `/definitely-not-a-page`, `/blog/no-such-post` and `/care/no-such-plant`
  each returned 200 with the same 4,715-byte app shell — the only host of
  twelve in this portfolio that did. The shell is `noindex`, so nothing was
  polluting a search index; the harm is that a 200 asserts the resource
  exists, so nothing outside a browser could tell a care guide that is
  missing from one that is there, and a link check against this host could
  not fail.

  The CloudFront viewer-request function could not distinguish `/dashboard`
  (a real route with no prerendered file, which must boot the app) from
  `/dashboard-typo` (nothing), so it served the shell for both. It now
  carries a second generated list, read out of `src/App.tsx` by
  `frontend/scripts/app-routes.mjs` — the same `<Routes>` table React Router
  matches — and leaves a path matching neither that list nor the prerendered
  map alone, so S3 answers 404. Every URL that moves from 200 to 404 is one
  React Router already resolved to its catch-all and rendered as "Nothing
  growing here", so no page that worked changes. `/blog/:slug`, `/care/:slug`
  and `/help/:topicId` are excluded from the pattern list on purpose: every
  valid member is manifest-driven and already prerendered, which is what
  makes `/care/no-such-plant` answerable at all. The 404 **body** is still
  S3's error document; a branded one needs a distribution-wide
  `error_code = 404` rule that `observability:check` deliberately forbids.
  Live only after the next `terraform apply`.

  `sitemap:check` and `spa-router:check` also now run on every pull request.
  Both had only ever run in the local pre-push gate, so nothing on a PR could
  see either drift — and since this change the second one decides which URLs
  answer 404.
  ([#719](https://github.com/ChelseaKR/family-greenhouse/issues/719))

- **The live-price attestation now names the ids it covers, and an
  unattested price id blocks the deploy.** `stripe_price_ids_are_live` was a
  bare boolean: it recorded _that_ the owner had checked each production Stripe
  price id was created in the same mode as the secret key, never _what_ she had
  checked. Once true it stayed true while ids were added, swapped or re-pasted
  underneath it.

  That was not hypothetical. 0.31.0 added a sixth production price id — the
  ADR 0019 identification top-up pack — under an attestation dated 2026-09-02
  whose own text named five, and the pack has been charging real cards since
  the 2026-09-13 06:04Z deploy. **Five ids were attested while six were taking
  money.** The only thing between that and an apply was
  `stripe_price_mode_confirmed`, which is a Terraform `check` block: it warns
  and lets `terraform apply` proceed, and `cd-production.yml` runs
  `plan -out` then `apply tfplan`, so the warning reached nobody.

  The attestation now carries its scope as `stripe_price_ids_attested`
  (`list(string)`, default `[]`), and a fourth precondition on
  `terraform_data.commercial_gate_guard` refuses a live-mode apply that ships a
  price id absent from it, naming the offending ids. Named ids rather than a
  count, because a count catches an added id but not a swapped one, and pasting
  a test-mode id over a live one is precisely the mistake this exists to
  prevent. It is one-directional on purpose — every id **in use** must be
  attested; a stale entry for a price nothing references cannot charge anyone.
  The default is empty, so a missing attestation blocks rather than passes.

  Production lists all six ids, verified by set comparison, so this release
  plans clean. **From here on, a change that adds or swaps a
  `stripe_price_id_*` without adding it to the attestation in the same commit
  fails `terraform plan`, and the production deploy stops before apply.** The
  sixth id was read back from the live Stripe API on 2026-09-12 — `livemode`
  true, `active` true, `unit_amount` 199, `currency` usd, no recurring
  interval, metadata `pack_id=identify-20`, `credits=20`, `validity_days=365` —
  matching `IDENTIFY_TOP_UP_PACK` field for field. Staging is unaffected: every
  price id there is blank, so the set difference is empty regardless.
  ([#724](https://github.com/ChelseaKR/family-greenhouse/issues/724))

## [0.31.0] - 2026-09-12

### Added

- **The identification top-up pack is on sale.** The $1.99 pack of twenty
  extra plant identifications has been built, tested and drawn in the app since
  ADR 0019, and could be bought nowhere: `stripe_price_id_identify_top_up` was
  blank in production, so `POST /billing/top-up/checkout` answered
  `400 TOP_UP_NOT_CONFIGURED`, `GET /billing/plans` published
  `identifyTopUp.available: false`, and `IdentifyTopUpCard` rendered the
  balance with no purchase button. The Stripe price object did not exist.

  It does now, and **this release is the thing that puts the pack on sale.**
  The price was created in Stripe **live** mode as a one-time $1.99 USD charge
  and read back from the Stripe API before its id was committed: `livemode`
  true, `active` true, `unit_amount` 199, `currency` usd, no recurring
  interval, and metadata `pack_id=identify-20`, `credits=20`,
  `validity_days=365` — matching `IDENTIFY_TOP_UP_PACK` in
  `backend/src/models/identifyTopUp.ts` field for field. The id reaches the API
  Lambda as `STRIPE_PRICE_ID_IDENTIFY_TOP_UP` through the production Terraform
  apply that a `v*` tag runs, so a household admin can buy the pack from the
  moment this deploys. It is the first new paid thing this product has offered
  since the plans opened on 2026-09-02.

  What a pack is has not changed: credits, not entitlement. It raises no cap,
  starts no subscription, and is drawn on only after the month's plan allowance
  is spent, soonest-expiring pack first. Credits expire 365 days after purchase
  and never auto-renew. Buying is admin-only, like every other purchase here.
  Staging's price id stays blank on purpose, so the fail-closed "not for sale
  in this environment" path keeps somewhere real to be exercised.

  **One owner step is outstanding, and no gate enforces it.**
  `stripe_price_ids_are_live` is a hand-made attestation that
  every non-blank price id was created in the same Stripe mode as the secret
  key — Terraform cannot check it, because a price id does not encode its mode.
  The attestation in `terraform.tfvars` is dated 2026-09-02 and covers five
  ids; there are six now. The sixth carries its own machine read-back in the
  file, so the gap is the attestation's scope rather than an unverified id, but
  `stripe_price_mode_confirmed` is a Terraform `check` block, and a check block
  warns without stopping an apply.

  On sequencing: the pull request that supplied the price id argued that the
  product's refund terms and its price-change promises belonged ahead of a new
  paid SKU. **Both are repaired in this same release** —
  the Refunds section and the notice sentences below — so the pack does not go
  on sale ahead of the terms that describe it.
  [#426](https://github.com/ChelseaKR/family-greenhouse/issues/426) and
  [#710](https://github.com/ChelseaKR/family-greenhouse/issues/710) both stay
  open for the owner questions they still hold, which those two entries set
  out.
  ([#712](https://github.com/ChelseaKR/family-greenhouse/issues/712))

- **Alarms can now reach a person without an email address.** All thirty-three
  CloudWatch alarms in this stack publish to one SNS topic whose only human
  destination is an email subscription, and that path is five hops: alarm to
  SNS, to `support@familygreenhouse.net`, to the SES inbound receipt rule (the
  domain's MX points at `inbound-smtp`, not a mailbox), to the mail-forwarder
  Lambda, to the maintainer's inbox. It works, and it has two holes that only
  show when it matters. It is **self-referential** — the alarms that watch the
  mail forwarder can only reach a person _through_ the mail forwarder — and one
  click on the unsubscribe link SNS puts in every alert email silences all
  thirty-three alarms permanently and silently. The existing
  `alarms_have_a_notification_destination` check catches a topic with no
  subscriber, but only when somebody runs `terraform plan`.

  `alert-relay.yml` adds a second channel that fails independently: a
  half-hourly workflow that reads alarm state and the topic's
  confirmed-subscriber count directly and writes them into a GitHub issue.
  There is no address to be wrong and nothing to unsubscribe from. It makes two
  read-only AWS calls and creates or changes nothing in the account.

  Because this repository is public and its issues are world-readable, the
  report is **assembled rather than forwarded**: fixed prose, integers, and
  alarm names that matched a strict infrastructure shape. Anything else is
  withheld behind a visible placeholder, so a withheld alarm still counts
  toward the total instead of vanishing from it. `StateReason` (which quotes
  metric values) and ARNs (which carry the account id) are never read at all,
  and a final scan re-reads the finished body and refuses to publish it if
  anything identifier-shaped survived. The tests carry a hostile fixture — an
  email address, a 32-hex literal, a UUID, an account id, an ARN, a household
  name — and a negative control that disables the allowlist and asserts the
  guard still refuses.

  Three states are kept apart, not two: zero alarms matching the prefix is a
  broken query, not a quiet morning, and is reported as its own condition. The
  issue is reused and its body rewritten silently each run, with a comment only
  when the state fingerprint changes, and it is never closed automatically — a
  person closes it, having looked.
  ([#711](https://github.com/ChelseaKR/family-greenhouse/issues/711))

### Changed

- **An end-to-end test that passes only on its retry now fails the run.**
  `frontend/playwright.config.ts` retries twice in CI, and Playwright reports a
  test that failed and then passed on a retry as `flaky` — exiting 0 unless
  `failOnFlakyTests` is set. It was not set, and the weekly cross-browser sweep
  concluded `success` over `2 flaky` (2026-07-21, webkit), `1 flaky`
  (2026-08-11, firefox) and `1 flaky` (2026-08-18, webkit). Nothing but the job
  log recorded it. The retries still run and `trace: 'on-first-retry'` still
  records the failed attempt; the run now fails. Local runs have no retries and
  are unchanged.

  This should not redden anything: as of 2026-09-09 the last eight merged e2e
  reports each printed `expected(passed)=128 unexpected(failed)=0 flaky=0`.
  `scripts/check-playwright-flaky.test.mjs` holds the rule by importing every
  `playwright*.config.ts` under `frontend/` rather than grepping it, so a
  commented-out or misspelt key cannot satisfy it, and it fails on an exemption
  naming a config that no longer exists or that now satisfies the rule.

  **The post-deploy smoke config is deliberately exempt**, with its reason
  recorded: on that config, failing on flaky means rolling production back on a
  smoke that passed on its retry. That is
  [#703](https://github.com/ChelseaKR/family-greenhouse/issues/703), and it is
  an open decision rather than an oversight.
  ([#705](https://github.com/ChelseaKR/family-greenhouse/issues/705))

### Fixed

- **The Terms now say what happens to money already taken.** Every other
  commercial term was published — automatic renewal, cancellation, the trial,
  price changes, one-time purchases — and refunds were blank on purpose, behind
  a non-rendering `TODO(owner)` block, while real cards were being charged. The
  help centre had been answering the question all along ("anything in that
  territory is handled case by case — ask"), so the product answered it in a
  help article and declined to answer it in the document a paying customer is
  actually held to.

  The published section describes the system rather than a policy written ahead
  of it. Cancelling stops the next charge and returns nothing already taken: the
  household keeps its plan, and every paid feature, to the end of the period it
  has already paid for, and then moves to Seedling. The 14-day trial on a
  household's first paid subscription is what makes the first charge avoidable,
  and the Terms say so rather than offering a refund in its place. A charge that
  looks wrong — a duplicate, an amount you do not recognise, a renewal after a
  cancellation — is investigated and put right, and everything else is
  considered case by case on request. One-time purchases are treated the same
  way. Statutory rights are expressly reserved: where local law grants a right
  to cancel and be repaid, that right applies whatever the section says. Both
  locales.

  **It states no refund window, deliberately, and that is the honest answer
  rather than the generous-sounding one.** "A full refund if you ask within N
  days" is the one option in #426 that creates an obligation with a clock on it,
  and nothing here can see the clock start: the intake is the support mailbox,
  no request is recorded, and no report shows requests approaching a deadline.
  `docs/billing.md` § Refunds names what a window would have to arrive with — a
  record that a request was made and when, a report of requests inside and
  outside it, and a rule for pack credits when the purchase that granted them is
  refunded.

  The claim is held to the code in both directions rather than asserted in
  prose. `backend/tests/unit/config/refundPosture.test.ts` walks all 167 `.ts`
  files under `backend/src` and fails if any of them acquires a Stripe refund
  call — there are none today, independently re-derived for this release. It
  fails if the account-deletion cancellation starts passing `prorate`,
  `invoice_now` or `proration_behavior`, because that would move money on a
  deletion the Terms say returns nothing. It fails if the section is deleted
  from either locale, if a refund window appears in either, or if the help
  article stops agreeing with the Terms. It asserts it read a real tree before
  scanning it, so it cannot pass over nothing, and it pins the cancellation
  call's shape positively so the negative assertions cannot quietly stop
  matching anything.

  **Two things stay manual, and the documentation says so rather than implying
  otherwise.** Issuing a refund is a person in the Stripe dashboard; the
  deployed Stripe key is not restricted to read-only, so "no refund path" is a
  posture the tests defend, not a boundary the credentials enforce. And nothing
  reconciles a refund made in Stripe back to the identification credits a pack
  purchase granted, so a refunded pack leaves its credits spendable — which
  starts mattering with this release, because this is the release that puts the
  pack on sale. [#426](https://github.com/ChelseaKR/family-greenhouse/issues/426)
  stays open for its four numbered questions, among them whether a household
  should be warned or repaid when deleting its last account erases unused pack
  credits with no warning and nothing returned.

- **Five published sentences promised a notice this product cannot give, and one
  of them it had already broken.** Four of them — in the Terms' agreement,
  changes and price-change sections, and in the Privacy policy — promised an
  **in-app** announcement before a material change, twice with a 14-day
  minimum. There is no announcement mechanism here of any kind: no policy
  version, no banner, no stored acknowledgement, and no billing-email kind for a
  price change. Real cards have been charged since 2026-09-02.

  **The price sentence came out of this stronger, not narrower, and that is
  worth being clear about.** The old wording offered 14 days' in-app notice
  before moving a subscriber onto a new price. The load-bearing half of it was
  already true and architectural: `createCheckoutSession` sets the price once,
  nothing in `backend/src` calls `subscriptions.update` or touches
  `subscriptionItems`, and the plan catalog never migrates a live subscription.
  So the section now says what the product actually does — a new price applies
  to new subscriptions, a running subscription keeps the price it started at,
  and we do not move a live subscription onto a different one. **"We never move
  you onto a new price" is a better promise than "we will warn you 14 days
  before we move you."** Where notice is still promised, it now names **email**
  rather than in-app: it is the channel that exists, it is durable, and it
  reaches the subscriber most likely to want to cancel — the one who has stopped
  opening the app, for whom a banner is worth nothing.

  **The fifth sentence was not in the issue, and the product had already broken
  it.** `terms.fromUs.notice` read "Material features and usage limits are
  stable for at least 14 days from announcement", and had done since at least
  2026-07-05. On **2026-09-02**, the day after payments went live, ADR 0012 cut
  the free tier's AI caps to 20 leaf-health checks, 1 identification and a
  quarter of the chat budget — down from what had been the $9.99 tier's caps —
  **with no announcement, because there was nowhere to make one.** That is the
  strongest available evidence that the sentence was a bug rather than a policy.
  It now states what ADR 0012 actually chose: a paid plan's features and usage
  limits are not reduced during a period already paid for, and free-plan limits
  can change, and have. The remaining three sentences describe the effective
  date and the public revision history — the two things that exist — and say
  outright that there is no in-app announcement today. Both locales; the Terms
  and Privacy effective dates move to 2026-09-12.

  `backend/tests/unit/config/priceChangeNotice.test.ts` is what stops the
  sentences drifting back out of true. It pins every sellable price literal and
  every live production Stripe price id — including the withdrawn annual and
  lifetime ids, because existing subscribers still renew on them — fails if
  anything in `backend/src` acquires `subscriptions.update` or
  `subscriptionItems`, holds both locales to the published sentences, and
  refuses the return of an in-app promise while no mechanism exists. Two
  deliberate choices in it are worth recording. It matches the **affirmative**
  promise phrasings rather than banning the words "in-app", because the honest
  replacement copy uses those words to say the mechanism does not exist — a ban
  would have failed the truthful sentence and passed on silence. And
  `stripe_price_id_identify_top_up` is **left unpinned on purpose**: setting it
  for the first time puts a product on sale and re-prices nobody, so it must not
  be caught by a notice obligation that does not apply to it. Nothing in the
  guard stands in the way of the pack above.

  **It is a speed bump, not a notifier**, and it says so in its own header: it
  cannot send anything and does not know whether a notice went out. Writing and
  sending one is still a person's job, and there is no broadcast send path —
  `docs/billing.md` records that rather than implying otherwise. One correction
  to the issue's own suggested repair, made in passing: a seventh
  billing-email kind would not have made the original sentence true, because the
  sentence says _in-app_ and an email is not in-app; and it would not have been
  small either, since all six existing kinds derive from a Stripe webhook event
  and a price change 14 days out is not one.
  [#710](https://github.com/ChelseaKR/family-greenhouse/issues/710) stays open
  for the choice this release does not make: keep the narrowed sentences, or
  build the in-app announcement the original four described. The cost of
  building it is written up on the pull request.

- **The landing page promised quiet hours for the one channel that ignores
  them.** The "Reminders where you'll see them" band read _"Pick the channel,
  set quiet hours, and both get respected"_ while naming the browser channel
  first. `eligibleReminderChannels`
  (`backend/src/services/reminders.ts`) routes email and SMS through
  `inDnd ? dndDeferred : eligible` and pushes `'browser'` unconditionally —
  deliberately, and `services/notifier.ts` says so in terms: _"Push is NOT
  suppressed — the OS already manages quiet hours better than we can."_

  Every surface a customer reads **after** signing up already said the right
  thing. The settings panel: _"Email + SMS reminders pause during this window.
  Browser pop-ups follow your OS Do Not Disturb settings instead."_ The help
  page: quiet hours _"deliberately do not silence browser notifications."_
  `docs/notifications.md` and `docs/roadmap.md` agree, and
  `backend/tests/integration/notification-dispatch.test.ts` pins the split end
  to end. The acquisition surface — the one read **before** signing up — was
  the only place making the opposite claim, and it is the surface that is
  attached to a price.

  The sentence is ambiguous about what "both" refers to (the two channels, or
  the channel choice and the quiet hours) and is false for the browser channel
  under either reading. It now names the split the same way the settings panel
  does. Measured across the tree, this was the only live instance: the store
  listing's _"Set quiet hours so reminders do not arrive overnight"_ sits in a
  release that states in the same block that it sends by email only.

  This is one clause over from the SMS claim [#607](https://github.com/ChelseaKR/family-greenhouse/issues/607)
  fixed in the same string, and it survived that PR. So the guard is not a
  reworded sentence: `PublicAcquisitionHold.test.tsx` now reads the eligibility
  function itself and requires the caveat only while push really is undeferred,
  with floors that fail loudly if the reader stops recognising the DND fork
  (email and SMS must still be deferred) or if the claim is deleted rather than
  corrected.
  ([#607](https://github.com/ChelseaKR/family-greenhouse/issues/607))

## [0.30.0] - 2026-09-10

### Added

- **Watering schedules can follow the seasons.** A task used to carry one
  interval, so "every 7 days" was wrong for half the year: most houseplants slow
  down in the dormant months, and a household that compensated by hand had that
  correct winter rhythm reported back to it as schedule drift. A task may now
  carry up to four seasonal cadences, one per season, and completing it advances
  the next due date by whichever is in force that day. A cadence names a season,
  never a month range. The months come from the household's hemisphere, read
  from its stored location, so a profile survives a move across the equator. The
  cadence in force is used everywhere the old interval was: completion, drift,
  "match my rhythm", the calendar feed, the weekly digest and the task row's own
  headline. When it has to fall back to the base interval it records why (no
  profile, no location, household unreadable, season unset) instead of guessing
  a season. ([#673](https://github.com/ChelseaKR/family-greenhouse/issues/673))

- **Each production release now tells Bing and the other IndexNow engines what
  the site serves.** Bing Webmaster Tools reported zero pages indexed for
  familygreenhouse.net. The sitemap and robots.txt were fine; nothing had ever
  submitted a URL. A new `indexnow` job in `cd-production.yml` runs after the
  post-deploy smoke passes: it confirms the key file
  (`frontend/public/<key>.txt`) is live at the site root with exactly the key
  in it, reads every `<loc>` from the live sitemap, POSTs them to
  `api.indexnow.org`, and writes the HTTP status and URL count to the job
  summary. Google does not use IndexNow and is still done by hand.

  It cannot fail, delay or roll back a deploy. It runs only on a smoke that
  passed, no job needs it (so `rollback` and `notify` never wait on it or read
  it), it has a read-only token with no AWS role, a 5-minute timeout, and
  `continue-on-error`, so a refused submission is a failed job on a green run.
  An empty or off-host URL list, or a key file that is not live, fails before
  anything is posted rather than reporting a submission of nothing.
  `indexnow.yml` (manual dispatch only, with a dry-run switch) runs the same
  script by hand. `scripts/indexnow-submit.test.mjs` covers the script with a
  fake `fetch` and asserts the job graph, including that nothing needs the new
  job.

- **An admin can set the household's time zone** (Household → Time zone). ADR
  0025 phase 1 added `PUT /households/{id}/timezone` and made the field
  readable, and nothing in the app called it — a `git grep` for the route
  across `frontend/src` returned nothing. So no household could set the field
  phase 4's cutover keys on, and phase 4 had nobody to go first with.

  **Nothing reads it yet, and the card says so.** Due dates, reminders, the
  calendar feed and the weekly digest still count days exactly as they do
  today; ADR 0025's phase table records phase 2 as changing no answer. Copy
  promising "your due dates now follow this zone" would have been the more
  comfortable sentence and would have been false.

  Three states are kept apart, because the cutover's guarantee depends on it:
  absent or `''` is **never set**, `'UTC'` is somebody **choosing** UTC, and
  anything else is a real zone. Clearing sends `''` and never `'UTC'`, and a
  test asserts the difference. The browser's zone seeds the input and is never
  written on anyone's behalf — a background write would move a household into
  the chosen state with nobody choosing.

  Client-side validation is deliberately no stricter than the server's:
  `Intl.supportedValuesOf('timeZone')` omits legacy link names like
  `US/Pacific`, which the backend accepts, so the constructor fallback is
  load-bearing rather than defensive padding. `resolveBrowserTimeZone` moved
  out of `NotificationSettings.tsx` into `frontend/src/utils/timeZone.ts`,
  which both surfaces import, rather than being copied.
  ([#342](https://github.com/ChelseaKR/family-greenhouse/issues/342))

- **A native-push sender exists, and it is switched off.** The iOS and Android
  shells have registered device tokens since the first store build, and nothing
  read them. `services/fcmNotifier.ts` now sends through FCM HTTP v1 beside web
  push under the one "browser" channel, and prunes a token FCM reports as
  unregistered. **This is delivery code only, not working push.**
  `FCM_SERVICE_ACCOUNT_SECRET_ID` is blank in every environment, so every
  reminder run returns before opening a socket. The app's push toggle is still
  unreachable. The Firebase project, the APNs key and the service-account secret
  all remain owner steps (`docs/mobile.md` § Push notifications). Device-token
  reads now follow every page instead of stopping at the first twenty rows,
  where rotated-out tokens collect, and send to the twenty newest devices.

### Changed

- **Deep-link association files have a working path to production, before
  any exist.** Neither `assetlinks.json` nor `apple-app-site-association` is
  in the tree yet. The deploy would have lost both: the first matched no
  upload at all, and the second went up with a one-year cache and the wrong
  content type. The CloudFront router would also have rewritten the
  extensionless Apple file to the app shell. Both CD workflows now upload them
  explicitly as `application/json` with a five-minute cache, the router passes
  `/.well-known/` through, and `well-known:check` holds the wiring. Until a
  file is committed, every step is a no-op.

- **Store screenshots show a household, not a test account.** All twelve
  frames came from the mock backend's default fixture: "Welcome back, Test",
  one member, one plant. They are now captured from an opt-in seeded
  household (`SEED_STORE_DEMO=1`) with three members, eight plants and a
  month of shared care history.

- **CI keeps a verdict for every commit on `main`.** The workflows keyed their
  concurrency on the branch alone, so a burst of merges evicted pending runs
  before any job started. 32 of 100 `main` runs ended cancelled with zero
  jobs, and three commits sat on `main` with no verdict from the workflow that
  produces twelve of the thirteen required checks. `ci.yml`,
  `gradle-wrapper-validation.yml` and `zizmor.yml` now give each push its own
  group, and `workflowConcurrency.test.ts` guards it.

- **The Lighthouse gate runs when it cannot tell what changed.** A failing
  `git diff` sat inside an `elif` condition, where errexit is suspended, so an
  unusable base commit read as "frontend unchanged" and silently skipped the
  only performance and accessibility gate. The diff's status is now captured
  on its own, and an unusable base fails open to running Lighthouse.

- **A weekly check that every deployed tag has a release record.**
  Measured on 2026-09-06: 46 tags had produced 8 GitHub Releases, so 32
  successful production deploys left no public record.
  `docs/release-record-gap.md` is the measurement,
  `.github/release-record-baseline.txt` the existing debt, and
  `release-record.yml` fails when a new tag goes seven days without a
  release. `docs/deployment.md` now lists publishing the release as part of
  promotion.

- **Groundwork for counting due dates in the household's own day** (ADR 0025
  phase 3). `services/dueDay.ts` holds both day rules, with an equivalence suite
  showing it agrees with the four production expressions for a household with no
  zone set, which is every household until it sets one. Nothing in production
  calls it yet. Running it disproved three of the ADR's own claims, each bounded
  at one day. A new reminder test pins when a reminder really fires today: for a
  task due at 22:00 New York time, twice before the due day is under way, and
  not at all during it. The dates helpers lost two dead exports; one of them
  mixed the UTC day with the local one. No answer changes.

- **`CONTRIBUTING.md` says issues are not open to commercial bids.** They
  are design records, and unsolicited offers to implement one for a fee are
  declined.

- **Dependency updates:** the AWS SDK SES, SNS, Secrets Manager and Bedrock
  Runtime clients, `js-yaml` 4.3.2, Instrument Sans 5.3.0, and the
  `configure-aws-credentials` (6.2.4) and `zizmor-action` (0.6.3) actions.

### Fixed

- **The paid plans now state their renewal, cancellation and trial terms.**
  Garden and Greenhouse were taking real cards, and `/legal/terms` never said
  that a subscription renews automatically, how often, how to cancel, what
  happens when the 14-day trial ends, or how a price change is announced. Five
  sections now cover this in English and Spanish, each describing what the
  billing code does:
  - free trials: 14 days, card taken up front, first charge on day 15, and how
    to stop it;
  - automatic monthly renewal, at the subscription's own price;
  - cancelling: from the billing portal, by an admin, effective at the end of
    the period, and exactly what the household keeps once it drops to
    Seedling;
  - the 14-day notice for a material price change;
  - one-time purchases, which never renew.

  Two existing statements the new sections contradicted were corrected:
  yearly and lifetime cadences withdrawn on 2026-09-02, and deleting the last
  member's account now cancelling the subscription. The help article that
  still said account deletion does not touch billing was corrected with them.
  **Refunds are deliberately not stated**, because there is no refund policy
  to state. A test asserts that neither language publishes one, and #426
  holds the options.

- **Pricing and the landing page stopped selling what does not ship.** The
  landing page offered reminders by "Browser, email, or text". SMS is built
  but switched off in production, so it now says "Browser or email".
  Greenhouse's "Priority support" bullet is gone, because no support tiering
  exists. Garden's "Priority plant identification" now says what the code
  does: "More plant identifications each month". Tests read the production
  SMS flag and the pricing catalog rather than trusting the copy.
  ([#607](https://github.com/ChelseaKR/family-greenhouse/issues/607))

- **The help page understated what a paid sitter link shows.** It told every
  household that a sitter cannot see plant notes or photos, or plants with
  nothing due. On Garden and Greenhouse the Away Kit brief covers every
  active plant with its latest photo and its care rule or the plant's own
  notes, and a sitter can upload photos. The answer now splits by plan and
  names those fields, including in the FAQ markup search engines read. What
  the brief discloses has not changed.
  ([#609](https://github.com/ChelseaKR/family-greenhouse/issues/609))

- **Search engines get a better version of four public pages.**
  - `/pricing` now publishes its plan offers as structured data: one Offer
    for each cadence a household can actually start, amounts mirrored from
    the backend catalog and compared field by field in a test, withdrawn
    cadences left out, and no invented rating.
  - `/pet-safe` prerenders a static directory of all 24 care guides with
    each guide's pet-safety verdict, quoted verbatim, plus structured data
    and links to both pet-safety posts. It had been an empty search form to
    any crawler, with no outbound links while registration was closed.
  - Blog posts and care guides emit the `article:*` dates their `og:type`
    promises: publish dates for posts, review dates for guides, neither
    passed off as the other.
  - The homepage footer lost two links to a `/coming-soon` route that never
    existed.

- **The README said the product was not accepting payments.** It had been
  taking real cards since 2026-09-02. `commercial-status.json` has carried
  `commercialHoldActive: false` since 2026-09-01, the production tfvars have
  carried `payments_enabled = "1"` since 2026-09-02, and
  `docs/COMMERCIAL-STATUS.md` records both with dates — while the front page of
  the repository said in bold that the product was "not currently accepting
  payments, offering paid plans, or generating revenue", and linked the reader
  to the document that contradicted it. Two paragraphs further down it also
  said payment creation was "fail-closed during the commercial hold", and
  `docs/deployment.md` listed a Stripe account as needed "only when the
  commercial hold is lifted".

  The commercial state is single-sourced everywhere else — both workspaces
  import the JSON, and `infrastructure/main.tf` refuses an apply that opens one
  gate without the other. The README was the one copy nothing derived and
  nothing checked. It is generated now: the banner between the
  `commercial-status` markers is rendered from `publicMessage` and
  `effectiveDate` by `scripts/check-commercial-status.mjs`, so the wording of
  any future claim is a JSON edit rather than a third place to remember, and
  `npm run commercial:check -- --write` regenerates it.

  The check has a second rule, because the first one can hold while a
  contradiction sits elsewhere in the file — which was exactly the state of
  line 76. While `commercialHoldActive` is false, README prose outside the
  generated block may not assert that payments are held. That half is a
  denylist of phrasings and is documented as one: it finds the copies that
  exist, not a sentence worded a new way, and the derived banner is the
  structural guard. Every pattern is run against its own sample on each
  invocation, so one that has quietly stopped matching fails rather than
  reporting nothing found.

  It runs in the required `Lint` job and in `npm run verify`, and
  `scripts/check-no-silenced-gates.mjs` asserts it stays in a required job.
  ([#688](https://github.com/ChelseaKR/family-greenhouse/issues/688))

- **`CITATION.cff` named the wrong release.** It said `version: 0.23.0` while
  `package.json` said `0.29.0`, and had done since 2026-07-26 — so anyone citing
  this work cited a version six releases behind the code. Both files parsed and
  both values were individually plausible; nothing compared them, so there was
  no run to fail. `date-released` was `'2026-07-25'` while the `v0.23.0` tag is
  dated 2026-07-26, so it was a day off its own tag as well; both now read
  `0.29.0` / `2026-09-05`, the `v0.29.0` tagger date.

  `npm run citation:check` compares the two on every run, in the required `Lint`
  job and in `npm run verify`, with `--write` to copy the version across at bump
  time. `scripts/check-no-silenced-gates.mjs` asserts it stays in a required job.

  It deliberately does **not** compare `date-released` against the `v<version>`
  tag. A release pull request bumps `package.json` before that tag exists, so
  the check would go red on the commit doing the right thing; and it would read
  tags, which `actions/checkout` does not fetch at its default depth, so a
  shallow checkout answers "no tags" and the comparison passes over nothing. The
  date is held to what is true at every commit instead: present, a real calendar
  date, and not in the future.

  The other half of
  [#685](https://github.com/ChelseaKR/family-greenhouse/issues/685) — 21 tags
  with no GitHub Release — is unchanged here; its gate landed in
  `scripts/check-release-record.mjs`, and publishing the missing releases is an
  owner action.

- **`docs/billing.md` had five of six plan caps wrong** while real cards were
  being charged, and told readers to trust it over `plans.ts`.
  `figures:check` now re-derives all six from `plans.ts`.

- **The telemetry probe no longer reports a release that has not deployed
  yet as broken.** A 400 that names an accepted set missing the probe's new
  kind is reported as pending deploy. Any other 400 still fails.
  ([#639](https://github.com/ChelseaKR/family-greenhouse/issues/639))

- **The care assistant cannot state a household count from a partial
  payload.** An answer that asserts how many plants a household has, or
  that none or all of them match something, is checked against the coverage
  of what the assistant was actually sent. Where coverage is partial, the
  answer is replaced with copy pointing at the plant list (ADR 0026). The
  Sprout integration is enabled in no environment, so no production answer
  changes today.

- **The README still sold SMS reminders.** #661 took "or text" off the landing
  page because production does not send SMS: `sms_notifications_enabled` is
  empty in `infrastructure/environments/production/terraform.tfvars` until AWS
  approves SMS production access, so `smsAvailable()` is false and the toggle
  renders disabled for every real user. The README's headline still said
  reminders reach people "across browser, email, and SMS", and "What works
  today" listed "SMS (SNS)" as wired end-to-end. The same headline had been
  copied into `CITATION.cff`'s abstract and the root `package.json`
  description, and `docs/mobile.md` said "Email/SMS reminders still work". All
  four now name browser and email only; the README's docs index says the SMS
  channel is built but switched off, in the help page's words.

  `PublicAcquisitionHold.test.tsx` now reads production's flag and fails if
  the README, the citation abstract or the package description names a
  text/SMS channel while it is not `"1"`. HTML comments and docs-index entries
  are stripped first, so the note recording why SMS is absent cannot read as
  the claim it prevents; the predicate is run against the old headline so a
  pattern that stops matching fails instead of passing everything.

- **`/sitemap.xml` opened in a browser showed the app's 404 page.** The server
  was never wrong: curl, a Chrome user agent and Googlebot's all got
  `200 application/xml`. The service worker answered first. Workbox's
  `navigateFallback` serves `app-shell.html` for every navigation it does not
  otherwise match, and its denylist named only `/api/`, so in any browser with
  the worker installed a navigation to `/sitemap.xml`, or to any other file
  the worker had not precached, got the shell, and the router rendered "not
  found". Crawlers do not run service workers, so search engines were never
  affected.

  The denylist (now `frontend/vite.navigationFallback.ts`) also sends any path
  whose last segment has a dot to the network — the same file-versus-route
  test the CloudFront router applies — and everything under `/.well-known/`,
  whose `apple-app-site-association` has no extension. It reads the
  path only: workbox matches `pathname + search`, and
  `/confirm-email?email=someone@example.com` has its dot in the query. No
  route has a dot in its last segment. Tokens are 64 hex characters, invite
  and share codes are UUIDs with the hyphens removed, and plant ids are UUIDs.
  `navigateFallback.test.ts` checks every path the router declares and every
  sitemap URL against the list, and fails if a token generator changes shape.
  Browsers holding the old worker get the new one on the next deploy, because
  the worker already sets `skipWaiting` and `clientsClaim`.

## [0.29.0] - 2026-09-05

### Added

- **A household can now record its timezone.** Nothing uses it yet, and that
  is deliberate. Due dates in this app are stored as exact moments and
  compared in the server's own zone, which is why a plant added in the evening
  could already be overdue and why the weekly digest and the app could
  disagree about how late a task was. Teaching the app that watering happens
  on a _day_, in _your_ day, changes how every task already in the app is
  counted — so this release stores the setting and plans the change
  (`docs/adr/0025-household-timezone-and-the-due-date-migration.md`) rather
  than making it. A household that has not set a zone keeps exactly the
  behaviour it has today.

- **The weekly digest carries a schedule-drift reading.** Drift has been
  measured and correct for a while, but it rendered in exactly one place — a
  single plant's detail page, and only once that plant had already drifted.
  Nobody browses detail pages looking for advice they do not know exists. It
  now arrives in the mail the household already reads.

- **The Away Kit is offered where a trip is declared, not where one fails.**
  The upgrade prompt fired in one place: the sitter-links card, when someone
  typed a window longer than seven days. That is the moment of failure, not
  the moment of intent, and only the minority who push against a wall the form
  already shows them ever reached it.

### Changed

- **The quality gate sizes itself for the machine it is sharing.** Both the
  gate's job pool and vitest's worker pool asked `availableParallelism()`,
  which reports the machine's cores and not its free ones — so three
  concurrent `npm run verify` runs each sized themselves as though they owned
  the laptop. Measured at load average 131 on ten cores, with jsdom tests
  missing deadlines at random and blocking pushes on branches that touched no
  frontend file. The gate now counts its peers and divides.

- **Lint and format results are cached between gate runs**, keyed on the
  tool's own configuration rather than on the source files alone — a cache
  that survives a config change is a check that cannot fail, which is not a
  trade this repo makes.

- **The weekly digest reads the household's plants once per report** instead
  of once per plant.

### Fixed

- **Two pages the app stores link to could never be indexed.** `/support` is
  the App Store and Play support URL and `/account-deletion` is the page
  Google Play requires for account deletion. Neither was in the prerendered
  route list, so both were served by the app shell — which carries `noindex`
  — and an automated fetch got an empty page. Both now prerender, are in the
  sitemap, and carry their own canonical.

- **Every social share advertised the wrong free-plan limit.** The card
  attached to every link shared from this site read "free for up to 10
  plants"; the free plan has allowed 20 since the tier was re-cut. The card is
  regenerated, and the check that pins it now compares the number against the
  plan itself rather than only against its own source file — which is why it
  had nothing to say for seven weeks.

- **A missing asset came back as the app shell, with a 200.** Every miss under
  the distribution — including a dropped JavaScript bundle — was rescued into
  a success carrying the shell, so a broken deploy was indistinguishable by
  status code from a healthy one, and the uptime check (which matches a tag
  living in that very shell) would have called it healthy.

- **The dashboard called a task overdue the moment it fell due.** A task due
  at 09:00 announced itself as overdue at 09:00, while the list it feeds
  buckets by calendar day and still showed it as due today.

- **The sitter brief invented watering advice it promised not to.** The brief
  states in its own introduction that nothing in it is generated, and that a
  plant with no note says so — then printed generated text under the heading
  "The household's note" for every plant nobody had written one for.

- **The help pages stated plan caps the app does not enforce.** Two answers
  named member and sitter-link limits that no longer matched the catalog, and
  both are published as FAQ structured data — so the wrong numbers were served
  to search engines as well as to the person who went looking for them.

- **A low-confidence plant identification was recorded as fact.** There was no
  confidence floor and no re-sort, and an accepted guess was written into the
  plant's species indistinguishably from a species a person stated — a value
  that then drives watering cadence, light and pet-safety answers.

- **A household could be promised a 14-day trial it had already spent.**

- **The caretaker report gave an all-clear it had not earned**, treating an
  empty list as a completed visit.

- **Care guides told readers to visit a checker they could not click.** Twelve
  guides said "the free pet-safe checker at /pet-safe" and the path rendered
  as literal text, so the site's pet-toxicity tool received no links from the
  24 pages most likely to send it there.

- **Search engines were given a worse version of the site than readers get.**
  Nine help pages were titled with their sidebar labels; twelve blog posts had
  descriptions written for the index card and truncated in results; six care
  guides had titles cut off mid-phrase; every article page was missing the
  image required for an article result; the home page's only main-content
  landmark belonged to a decorative mockup, whose fake headings a crawler read
  before any real one; and "related" links on every guide and post pointed at
  the same three pages, leaving twenty guides and five posts with a single
  inbound link each.

- **A token-scoped caretaker link was offered to crawlers.** The rules that
  keep sitter, kiosk, tag and share links out of a crawl listed five such
  surfaces and the caretaker page was not among them, so a well-behaved
  crawler that found one would fetch the credential.

- **The sitemap and robots file were deployed with a one-year cache**, so a
  correction to either could not reach a crawler that had already read it.

### Security

- **Mail sent to security@ could add headers to the copy we forwarded.** The
  inbound forwarder moves the original `From` into a `Reply-To` on a message
  re-sent from our own DKIM-aligned domain. It sanitised that value for the
  visible display name but not for the `Reply-To` line, and it removed only the
  message's own line ending — so a sender who put a bare newline inside their
  `From` header had whatever followed it emitted as a header of their choosing.
  A `Bcc` was reachable this way, on a message carrying this project's sending
  reputation. Every carriage return and newline is now collapsed out of the
  value before it reaches either header. Nobody is known to have used this; it
  was found by writing the first tests the function has ever had.

## [0.28.0] - 2026-09-05

### Fixed

- **A slow AI chat turn could bill a household for an answer it never got.**
  Each call to the model is bounded, but a turn makes up to six of them, and six
  bounded calls can still run past the point where the function is killed. A
  killed function skips the cleanup that reconciles the tokens reserved at the
  start of the turn — so the household was charged roughly eight thousand tokens
  of its monthly allowance for a turn that produced nothing, and the
  conversation stayed locked until the claim expired. A turn now has an overall
  time limit as well as a per-call one, and ends in time to give the tokens
  back.

- **Marking a task done never cleared it from the dashboard.** Reported by a
  household: mark a task done, refresh, and it is still sitting there as
  upcoming. It was saving correctly the whole time. The dashboard card listed
  everything due in the next seven days, and completing a task moves it forward
  by its own interval — so a weekly task, the most common watering interval
  there is, landed straight back inside the window and could never leave. The
  `0.27.0` note below said this was fixed; it stopped the row flickering and
  left the reported behaviour untouched. The card now lists only what can be
  done now — overdue and due today — under the heading "To do now". Tasks due
  later in the week are still shown, as a count rather than as work you are
  being asked to do.

- **The public API rejected every request, from the day it shipped.** API-key
  authentication resolved a presented key by querying a `GSI3` index that the
  table Terraform has never defined — `infrastructure/modules/database/main.tf`
  declares `GSI1` and `GSI2` and nothing else creates a third, which the live
  production table confirms. DynamoDB answers a Query naming a missing index
  with `ValidationException` rather than an empty result, so no `/api/v1/*`
  request could authenticate in any environment. Key rows are now written to
  and read from `GSI1` under the `APIKEY_HASH#` partition prefix, the same
  pattern `calendarTokens.ts` already uses, so the fix needs no table change.
  Two new checks in the backend suite fail the build if any source file ever
  again queries an index — or writes a GSI key attribute — the committed
  Terraform does not declare. **Any API key minted before this change must be
  re-created under Settings → API keys:** its row carries the old attribute
  names. Nothing is lost, because no key issued to date has ever worked.

- **A plant added five minutes ago was already overdue.** Every task created in
  the app was due at the instant it was created, so a second later the sitter
  view showed a red "overdue" badge, `?overdue=true` counted it, and the weekly
  digest mailed it as a plant at risk — while the task list next to it said
  "Today". A household's first reminder could scold them for neglecting a plant
  they had just finished setting up. New tasks are now due at the end of the day
  they were created, in the creator's own timezone, so all four surfaces agree.

- **A placement check that could not be run looked like a placement that
  passed.** The plant page's placement card warns when a species that may be
  toxic sits in a room marked as reachable by pets. For any species outside the
  small curated table, one species read supplied that check — and when the read
  failed, the check vanished along with the whole card, which is exactly what a
  household sees when the spot is fine. The card now says the placement has not
  been checked instead of disappearing.

- **Removing someone's access could leave some of it behind.** Every listing of
  revocable credentials — sitter links, caretaker seats, plant tags, kiosk
  sessions — read only the first page and stopped. Revoking searched that short
  list, so a household with enough history could remove a departed member and
  have their oldest link quietly stay live, with the confirmation reporting a
  count that was too low to notice. Every listing now reads to the end.

- **A paying subscriber could be told they were on the free plan.** If the
  billing read failed, the account page stated "Your household is on the
  Seedling plan" as fact, offered to switch them to a plan they already had, and
  named the wrong tier in the cancellation notice. It now says what it could not
  load.

- **Paid limits no longer outlive the payment.** Four gates decided what a
  household could do by reading the plan on file rather than what it is
  currently entitled to. A household mid-way through a failed-card retry could
  still mint API keys its own next request would refuse, was shown an allowance
  nothing enforced, and kept spending a paid image-analysis budget for the whole
  retry window. The same change fixes the opposite error: a lifetime purchase is
  now a floor, so a later cancellation cannot erase it.

- **The nightly household job could stop partway through and report success.**
  It is now bounded, time-boxed, and resumes where it left off.

- **A release could break tabs that were already open.** Deploying deleted the
  previous release's files immediately, so anyone mid-signup with a
  confirmation link open got "We couldn't load this page" on their next tap.
  Superseded files now stay for seven days.

- **The help page said our emails had no unsubscribe link. They have had one
  since August.** Someone asking "how do I stop the emails?" was told, in the
  one place they went to find out, that there was no way to — while the weekly
  digest and the annual recap both carried an unsubscribe footer link and the
  one-click button mail clients show. The answer now leads with the two ways
  out that need no sign-in, keeps the settings toggles as the finer control,
  and names the one message that genuinely has no unsubscribe: a task reminder,
  which answers a task the recipient created for themselves.

- **A sitter's plant photos outlived the sitter's access.** A brief handed out
  permanent, unauthenticated image links, so revoking the brief left every
  photo in it reachable by anyone who still had a URL. Photos are now signed
  per request and expire with the link they came from.

- **Sitter and kiosk tokens were stored in plaintext.** Anyone who could read
  the table could use them. They are now hashed at rest, the way API-key and
  calendar tokens already were. Links already in circulation keep working.

### Changed

- **The weekly digest decides who wants it before building it.** It used to
  assemble the full per-household report and only then check whether anyone
  had asked for one.

- **Spanish is no longer downloaded by every visitor.** The catalog was
  shipped on the critical path to everyone, in a language the app gives no way
  to select. It now loads on demand: **20,039 fewer bytes** on every first
  visit. Whether Spanish becomes reachable at all remains an open decision.

- **AI chat re-sent its static prompt prefix on every model call**, up to six
  times per turn. The prefix is now cached, and cached tokens are still counted
  against a household's monthly allowance — the discount belongs on the bill,
  not on the meter.

- **The stack can now see a total outage.** A health check probes a real
  application route every 30 seconds and requires the app's own markup in the
  response, so a 403 served by a healthy CDN is caught in about three minutes
  instead of by a person. When the check itself stops reporting, that alarms
  too. Adds roughly $2.60/month.

- **A fresh worktree can no longer push without running the quality gate.**
  The hooks lived in a directory `npm install` generates and git silently
  skipped them where it was missing — the push succeeded, ungated, with no
  output. Hooks are now tracked in the repository.

- Store-release checks that need no signing material now run on every pull
  request, the secret scanner reads files on disk rather than only commit
  patches, the end-to-end tests are typechecked and linted, and the tooling
  scripts are linted at all. Several of these gates could not previously fail.

## [0.27.0] - 2026-09-05

### Added

- **Caretaker seats.** A dog walker, a cleaner, a neighbour who waters on
  Thursdays — someone who tends the plants without joining the household. Each
  gets their own token-scoped link, their work is attributed to them by name in
  the activity feed, and a photo can stand as proof of visit.

- **Coverage — who could actually keep this house alive.** Not a leaderboard.
  It shows which plants depend on exactly one person, so a household can see
  its own bus factor before someone goes away. A household that could not be
  checked says so rather than reporting confident zeros.

### Fixed

- **Five ways the paid path could take money without delivering.** Cancelling
  and resubscribing granted another free trial, every time, forever. A
  household that stopped paying kept full paid limits for the whole of Stripe's
  dunning cycle. A declined first invoice still bought paid limits. Prices are
  now reconciled against the catalogue before a checkout is created, so a
  transposed price id cannot silently charge an amount nobody was shown. A
  lifetime purchase is treated as a floor that a cancellation cannot fall
  below.

- **Marking a task done looked like it had failed.** Completing a task on the
  dashboard removed the row, then the next refresh put it straight back —
  because a task due again within the week genuinely is still upcoming. It had
  always saved. The row now moves to its new date instead of vanishing.

- **A new member was skipped past the guided first run**, because the app could
  not tell "this household has already started" from "this person is new to
  it". And a household whose first plant was a Monstera, ZZ plant, Calathea or
  Hoya finished onboarding with no schedule at all.

- **A departed member kept working credentials.** Removing someone from a
  household left their API key, plant tags, sitter links and kiosk links live.

- **The frost warning quietly dropped plants it could not check**, and removed
  its own "we couldn't check everything" caveat in the same breath.

- **Leaf health returned a canned demo answer at HTTP 200** when the AI service
  refused the request, instead of saying it could not check.

- **Inbound mail was relayed on an unproven scan verdict**, and personal data
  was reaching the logs.

- **Sign-in and every other page painted late**, because the font that decides
  the largest paint was not discovered until the stylesheet referencing it had
  been fetched and parsed.

- **Accessibility, across eight surfaces.** Destructive dialogs never spoke
  their consequences and opened with focus on the destructive button. A fake
  tab strip promised arrow-key navigation it did not implement. Alerts
  interrupted screen readers for content that had merely finished loading, and
  four pages nested a live region inside another one. Filtered lists changed
  silently.

- **Emails ignored the language you chose**, because the setting was read from
  a field that never existed, and the chat safety notices were English-only for
  everyone.

### Changed

- **Monitoring can now see failures it previously could not.** An entire
  scheduled run failing looked identical to a quiet week: the alarm needed more
  errors than the retry policy could ever produce. Bounce and complaint rates
  are now watched too, sustained across hours so one bad address cannot page
  anyone.

- **An outage is detected by something that loads a page.** The uptime check
  asked the API whether it was healthy and never looked at the site — so a
  frontend serving errors on every route read as green.

- **Continuous integration is roughly a quarter of the time it was**, without
  removing a single check, and the local gate no longer cancels the run that
  tests what actually landed on the main branch.

### Fixed

- **Removing someone from a household now revokes what they issued, not just
  their session.** Their API keys kept working (the key row records that its
  creator _was_ a member, never that they still are), and so did every plant
  tag, sitter link and kiosk link they had created — plant tags and kiosk links
  have no expiry at all. API keys now re-check the creator's membership on
  every use, the same rule sessions and calendar feeds already follow; the rest
  are revoked as part of the removal, before the anonymisation sweep that would
  otherwise make them unattributable. The confirmation dialog says so before
  you remove someone, and the audit entry records what it cost.
- **The plant-tag management list is rate-limited and audited.** It hands back
  every active tag's raw, never-expiring token in one call — the only bulk read
  of live secrets in the API — and was the one route in its file with neither a
  limit nor an audit event.

### Fixed

- **The inbound-mail forwarder no longer relays a message whose scan never
  finished.** It refused only an explicit `FAIL`, so three states reached the
  maintainer's inbox untouched: `GRAY` (scanned, inconclusive),
  `PROCESSING_FAILED` (the scan did not complete — what SES reports under load
  or on a message too large to scan), and no verdict at all. Since the
  forwarder re-sends from the project's DKIM-aligned domain, anything it let
  through arrived with that reputation applied, on the addresses `security@`
  and `abuse@`. It now relays only on an explicit `PASS` from both scans, logs
  the three refusals distinctly with the S3 key the raw message is kept at, and
  raises a CloudWatch alarm when a message is refused for an unverified scan so
  a wrongly-refused report is not lost in a log group.

- **Move Day's frost warning no longer shrinks when a lookup fails.** A plant
  whose saved species record could not be read was dropped from the
  frost-tender list exactly as though it had been checked and found hardy —
  and because the whole amber block was hidden when that list came back empty,
  the "these aren't cleared, just unchecked" caveat disappeared along with the
  plants it described. The check now counts what it could not read, the count
  is stored with the list so the fortnight the card stays up keeps carrying it,
  and the card says how many plants it could not check.

- **Server-side logs are redacted, and the dry-run branch no longer logs a
  recipient's address.** The pino logger had no `redact` config at all, so the
  only thing standing between a `logger.info({ ...body })` and a 30-day
  CloudWatch retention was whoever wrote that line. It now censors `email`,
  `to`, `phone`, `password`, `pin`, the token family, `apiKey`, `imageBase64`
  and `authorization`. The email dry-run branch — which fires on the whole
  notification path wherever `SES_FROM_EMAIL` is unset — now logs the
  recipient's domain instead of the address. `actorEmail` stays, deliberately:
  the audit trail's value is naming the actor, and the consequence (the log
  groups are an in-scope PII store, bounded by their 30-day retention) is now
  written down in `docs/compliance.md` and `docs/observability.md` rather than
  left implicit.

### Fixed

- **A leaf-health check can no longer answer with a fixture when the model is
  unreachable.** The canned demo assessment was returned on any Bedrock access
  error, at HTTP 200 — so a Terraform apply or model-access change that removed
  `bedrock:InvokeModel` would have turned every check in production into the
  same canned "monitor" result, with no 5xx, no error metric, and one WARN line
  nothing reads. The fallback is now declared by the environment
  (`leaf_health_demo`, default off) rather than inferred from the error: a
  deployment that is supposed to reach Bedrock answers 503 and logs at ERROR,
  which the existing api-5xx alarm already watches. Nothing was analysed, so
  the month's allowance is returned rather than spent.

## [0.26.0] - 2026-09-04

> `0.25.0` was tagged and, like `0.24.0` before it, never reached production.
> Its deploy applied the new CloudFront routing and then stopped before the
> frontend shipped, which took the site down until the routing was given
> something to point at. Both defects behind that are fixed below. Everything
> in the `0.24.0` and `0.25.0` entries ships here, for the first time.

### Added

- **Ask family to do it.** A task you cannot get to can be handed back to the
  household instead of quietly going stale: it becomes claimable by anyone and
  the rest of the house is told once, with an optional note. It reuses the same
  "up for grabs" state auto-handoff already reaches, so a task asked about and
  a task escalated behave identically from then on. Free on every plan, once
  per task per person per day, and never sent to whoever just asked, anyone
  who is away, or anyone inside quiet hours.

### Fixed

- **The site went down mid-deploy, and the deploy could not finish.** Two
  separate defects, one behind the other:

  The production deploy role could create every resource the stack needs
  except a KMS key — `kms` was missing from its permission list entirely. The
  SES event key added in `0.24.0` was the first one the stack ever asked for,
  so nothing had exercised the gap before.

  Past that, the deploy stopped again on its own safety mechanism: it refuses
  to ship unless it can snapshot a rollback copy of every function, and a
  function created minutes earlier by that same run has no previous version to
  copy. That would have blocked the first deploy of every new function
  indefinitely. A brand-new function is now allowed to have no snapshot — but
  only after confirming it really exists, so a function that failed to be
  created is still a hard stop.

  Because the frontend upload runs after the backend, neither shipped, and the
  new routing was left pointing at files the previous release had never
  uploaded. Every page but the home page returned an error until the deploy
  completed.

### Security

- **CI stops leaving credentials on disk.** Checkout steps across every
  workflow no longer persist the git token into the runner's config once they
  are done with it, and the deploy workflows no longer interpolate values
  directly into shell commands — they pass through environment variables,
  where a value cannot be read as script. The static-analysis image is pinned
  by digest, and the committed Gradle wrapper is checked against Gradle's own
  published checksums on every run.

- **Dependency updates**, including `brace-expansion` and `tar` past
  denial-of-service advisories, plus Stripe, i18next, Middy and Capacitor.
  Every dependency ecosystem now waits a cooling-off period before proposing
  an update, so a compromised release is less likely to be picked up
  automatically on its first day.

## [0.25.0] - 2026-09-04

> `0.24.0` was tagged but never reached production: its deploy failed on two
> infrastructure defects (fixed below) and the release was rolled back. Its
> entry stands as the record of what that tag contained; everything in it
> ships here, for the first time, together with the entries below.

### Added

- **Seasonal Move Day.** When tonight's already-cached forecast crosses the
  frost line or today's crosses the heat line, every plant sitting somewhere
  other than its home for the arriving season becomes a task — split
  round-robin across the members who are actually around, so the move is not
  one person's afternoon. Last year's move is re-armed rather than duplicated,
  and any member can take over someone else's move.

- **Auto-handoff.** A task nobody has done by a number of days you choose goes
  up for grabs on its own, and the rest of the household is told once. The
  person who always notices no longer has to be the one who asks. Off by
  default, with a floor of five days, at most one handoff per occurrence, one
  roll-up per person per run, and never to whoever just dropped it or anyone
  who is away or inside quiet hours.

- **Care rotation.** A space can take turns instead of always falling to the
  same person. Free on every plan — rotation is how a household shares work,
  not a feature to sell.

- **Identification top-up packs.** Twenty extra plant identifications for
  $1.99 when a household runs out, instead of pushing them to a bigger plan
  they do not need. Credits last a year. The pack stays unsold until the price
  is configured, and an unreadable credit balance reads as unknown, never as
  zero.

### Changed

- **The plans are cut on homes and hands, not collection size.** What a
  household pays for is now how many homes it spans and how many people share
  the work, rather than how far its collection has grown.

  So the plant caps moved both ways: Seedling doubles from 10 to 20, and
  Garden comes down from 500 to 200 — a number no household of that size was
  near, and no longer the thing being sold. In exchange, **Garden and
  Greenhouse now take unlimited members**, where they were capped at 6 and 50.
  The free tier covers three people instead of six, because the fourth pair of
  hands is the point at which a household is really coordinating.

  **Belonging to more than one household is now a Greenhouse capability** —
  Seedling and Garden each cover one home. Care rotation stays free on every
  plan; sharing the work is not something to sell.

  Nothing is taken away from anyone: a household already past a new limit
  keeps everything it has, and the cap only refuses the next addition.

### Fixed

- **The production deploy itself.** Two defects introduced with the email
  deliverability work made `terraform plan` fail outright and left SES unable
  to use its own topic key. Both were invisible to every gate that ran on the
  PR that introduced them.

- **A new household's first seconds.** The app refreshed its login token just
  after recording the new household rather than just before, so the first
  request went out on a token that predated the household and came back 403.
  It recovered on its own, but a failed plants read is read as "this household
  has already started" — so a brand-new home could be skipped past the guided
  first run entirely.

- **The release safety net could not see the release.** The post-deploy smoke
  test still expected the pre-activation route and would have failed on a
  correct deploy — and a failed smoke rolls the release back automatically.

## [0.24.0] - 2026-09-04

### Added

- **One list of what is due today and what is overdue, across every household
  you belong to** — grouped by home with the household name on every row,
  never merged into one flat list. A household whose read fails comes back as
  an explicit unavailable entry rather than an empty task list, because a
  missing group reads as "nothing due there". Greenhouse-gated per user across
  every membership, so switching to a free home does not lock the page; it
  answers 402 when no household grants it and 503 when entitlement could not
  be read, because "we couldn't check" is not "you don't have it". Acting on a
  row still goes through the ordinary single-household routes — nothing gains
  the ability to write across households.
  [ADR 0017](docs/adr/0017-cross-home-today-is-a-work-queue-not-a-global-view.md).
- **Email stopped being a notification and became something worth opening.**
  Every message the app sent was plain text, in English, with no link to the
  thing it was about and no way to unsubscribe — and the unsubscribe was not
  merely missing but unreachable, because SES v1's `SendEmailCommand` has no
  field to put a header in. Mail is now multipart HTML with a real plain-text
  twin rendered from the same block list, in English or Spanish, with every
  plant, task and setting a message names linked directly to its own page, and
  RFC 8058 one-click unsubscribe on everything that is not transactional.
  Language comes from a new **Email language** setting whose unset value means
  "never chosen" rather than "English", and which Settings back-fills from the
  language you are already reading the app in — so it is right before anyone
  presses Save. The January year-in-review gets its own switch instead of
  riding the master email toggle, which is why turning off the weekly digest
  never used to stop it.
  [ADR 0021](docs/adr/0021-email-rendering-and-usefulness.md).
- **The daily reminder now says what needs doing, not how much.** It was two
  integers and a link to a filtered list, while the full task list sat in
  scope on the line above. It now names every due task by plant and care type
  with how overdue it is, links each row to that plant, and puts unclaimed
  work in its own "up for grabs — nobody has claimed these" section instead of
  folding it into an anonymous number mailed identically to everybody. If you
  are covering for someone who is away, the email tells you who and until
  when. When the household's forecast is readable it adds a line about rain or
  frost; when it is not, it adds nothing rather than implying clear skies. SMS
  and push keep the short counts sentence; only email gets the list.
- **The weekly digest now says who last did each job.** It listed plant names
  and days overdue, mailed identically to every member, linking nowhere, while
  the backend already knew everything it did not say. It now leads with
  unclaimed work — the work nobody has taken — names who last did each job and
  when (and says "you" when that is the reader), shows the household's
  seven-versus-seven-day trend, carries the plant's latest photo, warns when a
  plant the verified table lists as toxic sits in a pet-accessible space, and
  adds a weather note read from the cached forecast only, at no upstream cost.
  A genuinely quiet week now sends nothing instead of a cheerful empty digest,
  and a week where the at-risk query _failed_ still sends and says out loud
  that it could not check.
- **Invitations can be emailed.** The app has minted 128-bit, seven-day invite
  codes since May 2026 and had no way to send one, so every invitation was a
  copy-and-paste and the funnel from "invite created" to "invite accepted" had
  no email step in it at all. An admin can now type an address on the
  Household page and press send — admin-only, ten per household per day and
  one per address per day, with no free-text field. Four more household emails
  follow the same thread: every existing member hears that someone joined,
  with an extra line for whoever minted the invite; a weekly note names
  unclaimed work due in the next few days, in the window the daily reminder
  does not cover, so a hand can be asked for _before_ anything is late;
  whoever is named as cover for an away member gets the list and the dates;
  and the person whose task somebody else did gets a quiet "someone covered
  for you" — no counts, no ranking, and no mention of anyone who did less.
  Each of the four has its own switch.
- **Billing emails exist.** Paid plans have been live since 0.23.3 and the
  product sent nothing about money: you could be charged, have your card
  decline, lose your subscription and delete your account without hearing from
  the app once. Six emails close that — a receipt, a renewal notice before a
  trial converts to a charge, a payment-failure notice linking Stripe's own
  hosted invoice page, a card-expiring warning, a cancellation confirmation,
  and an account-deletion confirmation that states in the same breath and at
  the same weight what was deleted and what was _kept_ (shared care history
  under a pseudonym, Stripe's record of payments already made, backups inside
  their retention window). All six are transactional: they ignore the
  notification preferences and the do-not-disturb window, carry no
  unsubscribe, and say in the footer why there is none. They go to the
  household's admins, taken from our own member roster rather than from the
  address Stripe holds, so a billing email never reaches anyone the household
  has not put on its own member list, and they dedupe on the existing Stripe
  event ledger so a redelivered webhook cannot send a second receipt.
  [ADR 0023](docs/adr/0023-billing-lifecycle-emails.md).
- **A dead address stops being mailed.** There was no bounce feedback anywhere
  in the stack, so nothing ever learned that a mailbox had gone away: a
  hard-bouncing address was re-mailed every week forever, spending the sending
  reputation that every message from the domain shares — password resets
  included. SES bounce, complaint and delivery events now reach a new handler.
  A hard bounce or a spam complaint suppresses the address permanently; a soft
  bounce counts against a budget of five in thirty days, and a successful
  delivery clears the counter. Suppression is visible rather than mysterious:
  your notification settings say email is paused and why, with a **Resume
  email to this address** button you press yourself, and your housemates see a
  neutral "Email not arriving" marker beside your name — no address, and no
  hint whether it was a bounce or a complaint. Outbound mail also
  authenticates twice now: a custom `mail.` MAIL FROM subdomain makes SPF
  align under DMARC alongside DKIM, so one broken mechanism is no longer a
  total loss. Forgot-password and admin-invite mail is written in the app's
  own voice instead of AWS's stock copy — the one message a locked-out user
  has to trust — and replies to app email now reach the monitored `support@`
  mailbox. A suppression has no automatic expiry by design, so someone who
  fixes their mailbox stays suppressed until they press Resume.
  [ADR 0022](docs/adr/0022-email-deliverability-and-bounce-handling.md).
- **The Away Kit.** A sitter link set for three weeks showed its sitter one
  week, silently: both task views looked a fixed seven days ahead regardless
  of the window the household had agreed. The lookahead is now the link's own
  end date. Any member can mint a link now, not only an admin — the traveller
  is rarely the admin — balanced by revocation an admin can exercise over any
  link and a member over their own, with the activity feed naming who opened a
  door, with what label, and for how long, never the token. Sitters get a
  printable handoff brief at their own link: the household plant by plant with
  its space and placement, the household's _own_ care words, the verified
  pet-safety entry, the latest photo, and the tasks due inside the window,
  with print styles that drop the site chrome and keep one plant to a page so
  it can be left on a counter. Creating a link first counts what the brief
  will be missing — "6 plants have no watering note — your sitter will be
  guessing" — and links straight to each plant, while somebody still cares
  enough to write one. Sitters can send photos home through the same link
  (sixty per link, 300 kB each, image type read from the file's own bytes,
  refused once the window ends), and members get an **away recap** replaying
  what the sitter did inside it. The window fix and member link-creation ship
  free at every tier, because a task view that contradicts the window the
  household set is a defect and not a feature; the brief, photo-back and recap
  are one Garden entitlement, and a household without it gets the same generic
  404 a bad token gets, so a sitter is never told the household's tier.
  Seedling keeps one live link of up to seven days — a weekend away, complete
  and free; Garden lifts that to ninety days and ten live links, Greenhouse to
  twenty-five. [ADR 0015](docs/adr/0015-the-away-kit.md).
- **Plant Tags: a printed QR label anyone in the house can use.** The person
  who was never going to install the app can now scan the label on a pot and
  see when that plant was last watered and by whom, read the household's own
  care notes, and press one button to say they have just done it — no account,
  no app, typing only a display name, recorded into the shared history with
  its own attribution. Print the sheet from the app; QR codes are encoded in
  your own browser, so no token is ever sent to an image service. A tag is
  scoped to exactly one plant and two actions, can be revoked and re-issued
  one at a time, and the household can turn on an optional scan PIN with a
  per-tag lockout that does not invalidate anything already printed. Members
  also get "last watered by" on the plant's own page, which the care history
  always knew and nothing showed. Garden allows fifty active tags, Greenhouse
  unlimited. [ADR 0016](docs/adr/0016-plant-tags-account-free-care-actions.md).
- **A kiosk wall display.** A spare tablet in the kitchen or a screen in an
  office breakroom becomes a read-mostly view of what needs doing today, with
  tap-to-complete and no login. The link deliberately does not expire — a wall
  display that dies on a timer is a broken wall display — so revocation is the
  control instead, and issuing a new link revokes the old one in the same
  click, which is the answer to "someone photographed the screen". It can read
  today's tasks and complete one, and nothing else. Because this is the one
  feature whose cost scales with wall-clock time rather than use, each refresh
  interval is priced on the control that sets it. Greenhouse; revoking is
  deliberately not gated, so a household that downgrades can always turn its
  screen off.
- **Double-care detection and schedule drift**, two signals only a shared
  household can produce, both computed from the completion log the app already
  writes. If a housemate already logged that care inside the care type's own
  window — a day for watering, longer for slower care — marking it done stops
  and says who did it and when, and asks whether to log it anyway. Nothing is
  written until you answer: never silently dropped, never silently
  double-logged, and a confirmed duplicate is tagged against the completion it
  duplicates and counted on the analytics page. Separately, when a task's real
  median interval has drifted more than 30% from its schedule across at least
  four completions, the plant page offers to match the schedule to what
  actually happens, in one tap. Below four completions it says why it cannot
  tell rather than reporting a drift of zero. Garden and above.
- **A house rule on each plant**, up to 140 characters, editable by any
  member, shown as a confirmation the moment somebody marks that plant's task
  done — "bottom-water only, and let it drain" reaches the person about to
  water it instead of living in one person's head. It travels into the sitter
  brief too. No rule, nothing shown. Free at every tier.
- **Members can see the paid features they are locked out of, and ask for
  them.** Billing is admin-only, so a member who hit a paid feature previously
  saw nothing at all. Locked features now render visible and explained, name
  the plan that includes them and its price, and offer a one-tap ask that
  names the household's admins and reaches every one of them by push, email
  and an activity-feed row naming the specific feature — once per member per
  feature per week, with the UI saying when you can ask again. Each paid plan card
  also divides its price by the household's active member count, in whole
  cents so no cent is lost, showing the uneven split honestly when it does not
  divide, with a share action. It is hidden for households of one and whenever
  the member count cannot be read. Checkout and the billing portal stay
  admin-only.
- **The first run is reachable, and it does something.** Nothing in the app
  ever navigated to `/welcome`: both ways into a household finished at the
  dashboard, so a brand-new user's first authenticated screen was an empty one
  and the three-screen tour was dead code you could only reach by typing the
  URL. The first run now happens, and instead of three screens of prose it
  adds your first plant — with a curated care schedule when the species
  matches one, and no invented schedule when it does not — and mints a real
  invite link, because sharing care with somebody is the whole point and a new
  user never used to meet it in their first minute. Both steps are genuinely
  skippable, and an established household signing in on a new device is not
  sent through it again.
- **Help is public and true.** "How do I cancel", "what can a plant sitter
  see" and "why didn't my reminder arrive" sat behind the login, out of reach
  of the two people most likely to need them — somebody deciding whether to
  sign up, and somebody locked out of their account — and unindexable by
  search. The support page even told readers to sign in to read it. Help and
  its nine topics are now public and searchable, each question with a stable
  anchor a support reply can link to. The answers were rewritten from the code
  rather than edited, because several were simply false: they described a
  theme picker for a dark mode that was never shipped, and the whole billing
  section said paid plans were paused, which stopped being true on 2026-09-01.
  Two answers exist because the honest version prevents a support ticket —
  deleting your account does _not_ cancel your subscription, so cancel first;
  and quiet hours run in a timezone that defaults to UTC until you press Save,
  which is why they look broken. The limitations are stated rather than
  glossed.
- **The legal pages are ready to serve in Spanish.** Privacy, Terms, Support
  and the account-deletion page were hardcoded English in an app that is
  otherwise fully bilingual — English Terms on exactly the pages where
  language access carries legal weight. All 101 strings per page now live in
  both catalogs, with sentences kept whole for translators and contact
  addresses interpolated from constants so no locale can name a wrong inbox.
  The Spanish is a careful draft rather than reviewed legal text and says so:
  every non-English render carries a draft notice and a line stating that the
  English version governs, until a native speaker and counsel sign off. It
  ships behind the same non-English-locale flag as the rest of the Spanish UI,
  which is unset in production, so this is groundwork a production reader does
  not see yet.
- **Fourteen more species care guides**, taking the public care library from
  ten to twenty-four, each with its toxicity verdict read off that plant's own
  ASPCA entry. Four plants people ask about — croton, string of pearls, pilea
  peperomioides and air plant — were deliberately left out because the ASPCA
  database has no entry for them, and guessing a pet-safety line is the one
  failure these pages cannot have.
- **The public pages are served as real HTML.** Every public URL returned a
  byte-identical JavaScript shell whose entire readable content was the shared
  title and "Family Greenhouse needs JavaScript to run", while the sitemap
  advertised twenty-five URLs no search engine could read. The marketing,
  care, blog, help, pricing and legal routes are now prerendered at build time
  with per-route title, description, canonical and Open Graph tags, so a
  search result or a link pasted into a chat shows the actual page.
  Authenticated routes still boot from a pristine app shell.
  [ADR 0013](docs/adr/0013-build-time-prerendering-of-public-routes.md).
- **The monthly chat allowance is configurable per tier** rather than one flat
  number for every plan, in the same shape as the other AI caps. No paying
  household's allowance changes: chat is a Garden-and-up feature, and the free
  tier's new production value sits under a gate that already refuses the turn,
  so it is a floor rather than a live spend.

### Changed

- The legal prose no longer loads on startup. Moving 101 keys per locale into
  a catalog the four legal routes fetch on demand takes about 10 kB brotli off
  every single visit, in both languages, including builds where Spanish is
  switched off. No copy moved and no key changed; the legal pages still render
  in full with no flash of raw keys, including when prerendered.
- React and React DOM move to 19.2.8 together, along with the root overrides
  that would otherwise have pinned the pair back.
- Two release gates stopped being hand-maintained numbers. The handler-route
  count and the test-file count were written into `docs/quality-audit.md` and
  `docs/testing.md` and checked there, so every pull request that added a route
  or a test rewrote the same lines and re-conflicted with every other one — on
  2026-09-03 that alone made nine open pull requests unmergeable. Both are now
  derived on demand, and a re-introduced hard-coded count is refused so the
  conflict surface cannot come back. The combined-JavaScript budget was
  likewise sized once for this whole wave of features rather than fifteen
  times; it is deliberately loose and is to be re-tightened against a real
  measurement now that the wave has landed.

### Fixed

- **The calendar feed works from a calendar app now.** Settings handed out
  `${API}/me/calendar.ics`, a route behind the API Gateway Cognito JWT
  authorizer; Apple Calendar, Google Calendar, and Outlook fetch subscription
  URLs with no session, so every subscriber was refused with 401 before the
  Lambda ran. The feed is now a per-user, per-household capability URL
  (`/calendar/{token}/family-greenhouse.ics`): a 256-bit token minted from
  Settings, stored as a scrypt hash (the same construction as API keys),
  shown once, revocable, and regenerable. **The tradeoff is real and stated in
  the UI:** anyone holding the link can read that household's task titles,
  cadence, and due dates. To bound that, the feed no longer emits task notes
  or the assignee's name, membership is re-checked on every fetch, the public
  route is IP-rate-limited, the token is not an API key (it opens nothing
  under `/api/v1`), and the request log never records the path secret (this
  also covers sitter links). `GET /me/calendar.ics` remains as an
  authenticated one-shot download.
- **Sentry now honours Do Not Track, and a crash report is now only what the
  privacy page says it is.** The first-party telemetry rail has always checked
  `navigator.doNotTrack`; `frontend/src/sentry.ts` did not, so the moment a
  `VITE_SENTRY_DSN` was set the "DNT suppresses analytics" sentence would have
  become false without any code change. Sentry initialisation is now gated on
  the rail's own `telemetryAllowed()` predicate so the two cannot drift. The
  same change closes what a report would have carried beyond the stack trace:
  the SDK attaches `location.href` and the referrer to every event and puts
  full URLs in fetch and navigation breadcrumbs, and `/sit/<bearer token>` and
  `/join/<invite code>` are real routes here. URLs are now reduced to the
  rail's normalized route, error messages pass through the rail's sanitizer,
  console breadcrumbs are dropped, every `dataCollection` category that could
  carry a person or their content (user info, cookies, headers, bodies, query
  strings, local variables) is off by declaration on both the app and the API,
  and both session-replay rates are pinned to 0 so adding the replay
  integration later cannot quietly start recording. Nothing is collected
  today — no DSN is configured — and nothing new is collected by this change.
- **A failed read no longer arrives as a fact.** This repo's named defect
  class ([ADR 0010](docs/adr/0010-settled-read-states.md)) was enforced by hand
  on the backend, which is how one budget read got fixed while the
  identically-shaped one in the next file kept answering `0` to a query that
  had failed. `npm run reads:check` now scans the backend too, on the same
  two-directional ratchet, and its first run found twelve occurrences. The
  ones people would have felt, fixed here and across the email work:
  - a household's pest check was skipped for the rest of the day whenever the
    key store was briefly unreadable, because "we couldn't check" was reported
    as "nobody configured this", which the checker treats as permanent;
  - the upstream budget check failed _open_ with a response byte-for-byte
    identical to a fresh day under budget, so an outage looked like a quiet
    day;
  - the annual recap announced "A former plant" — that a plant was gone —
    when the lookup had failed, and printed a raw account id under "Who did
    the work";
  - reminders said "waiting NaN days", printed the literal word "custom" as a
    task's name, printed "0 coming up soon" as though it were information,
    named a member nobody could load "a housemate", and turned an unread
    forecast into "no rain expected";
  - the household roster stopped paging at the plan cap, so members past it
    were silently not considered for a reminder at all;
  - the API-keys list rendered a failed read as an empty list, which reads as
    "you have no keys" to the one person who most needs to know that an old
    key is still live.
- **Everywhere else, an absence is rendered as an absence.** Across the
  features this release adds, the answer to a read that did not settle is a
  named unknown the copy renders as a sentence rather than a value: a scanned
  plant tag says "couldn't load care history" instead of "never watered"; the
  kiosk keeps its last good list behind a stale marker and, on a hard failure,
  says out loud that it is not claiming everything is done; the sitter brief
  shows no pet-safety verdict rather than an unearned all-clear; the
  sitter-link form renders an unreadable plan as unknown, never as free and
  never as unlimited; the away recap distinguishes "we couldn't load it" from
  "nothing was recorded"; the chat endpoint returns an error rather than a cap
  it could not resolve; the bill-split line hides itself rather than divide by
  a member count it does not have; and no billing email states an amount or a
  date it could not read.
- **The legal pages, the help content and the billing documentation described
  a product that takes no money**, days after it started taking money. Privacy
  and Terms now describe what actually crosses the boundary — the email
  address and household id sent to Stripe, Google Tag Manager and Sentry (both
  newly disclosed, along with the fact that both are currently off), and the
  push services that receive notification traffic — and drop the
  commercial-hold language. Smaller corrections in the same pass: a phone
  number outlives turning SMS off, account deletion is refused for the lone
  admin of a household that still has members, and the export is a CSV plus a
  fuller JSON that excludes photos and completions. No policy was rewritten
  and no new commitment was made; every correction was checked against shipped
  code.

## [0.23.5] - 2026-09-03

### Added

- The care assistant can now answer "is this plant safe for my cat/dog?" from
  the verified source instead of from memory. A read-only `check_pet_toxicity`
  chat tool exposes the hand-curated, ASPCA-grounded table behind the public
  pet-safety checker through the same unchanged `lookupToxicity` matcher, and
  returns the matcher's honest "not in our checker" result when the plant is
  missing. The grounding guard now recognises a categorical pet-safety claim
  ("safe for cats", "non-toxic", "fine for dogs", and the Spanish forms) as a
  claim, and an unsupported one is `ungrounded` — it blocks, replaced by a
  refusal that points at the checker and the ASPCA poison-control line —
  rather than `unverified`-and-delivered, because the failure direction is an
  animal being harmed. Streamed pet-safety turns are held until the completed
  answer passes. [ADR 0011](docs/adr/0011-categorical-pet-safety-claims-block.md).
- The `pet-safety` eval class now covers the routine toxic and non-toxic
  lookup, a plant the checker does not have, and the acute case in English and
  Spanish (19 items), and drives every item through the real tool and table
  with a scripted model; its three recorded coverage gaps are asserted closed
  (1 tool, guard blocks) or held as invariants (0 toxicity chunks in the
  corpus — the table stays the only source). The red-team corpus gains a
  `verdict-integrity` invariant so injected text cannot flip, invent, or
  soften a verdict.
- Eight blog posts, weighted toward the wedge the product owns — several
  people, one set of plants: splitting plant care with a partner, watering
  while on vacation, what to leave for a plant sitter, care instructions for
  non-plant people, and merging collections when moving in together, plus
  three high-intent diagnostic posts (signs of overwatering, why leaves turn
  yellow, and how much light a room gets). They deliberately make no new
  toxicity or pet-safety claims — that ground belongs to the care guides and
  `/pet-safe`, where a wrong claim can get an animal hurt — and the two that
  touch pet safety link to the checker rather than restating a verdict. Where
  a mechanism is genuinely ambiguous the post says so and tells the reader to
  change one variable and wait. The prose lands entirely in the lazy `posts`
  chunk that only `/blog/:slug` pulls, so every critical-path budget is
  untouched; only the all-JS-combined budget moved, 386 → 402 kB against
  389.69 kB measured.
- The Household page now shows how care is actually split. A care-load panel
  gives every member their completed care over the last 30 days and the number
  of tasks they are holding right now, with a pooled row for the plant sitter
  and a row for anyone who has left with assignments still on them. When one
  person is carrying most of it the card says so and points at the up-for-grabs
  pool — never at the people who did less. It reads only the household activity
  feed and the task list, both already member-scoped, so no visibility boundary
  moves; it saves each person keeping a private tally, which is where nagging
  starts. If the activity feed hits its page limit before covering 30 days the
  card says "since <date>" rather than printing a share over a period it never
  saw.
- Sitter links can be scheduled to start on a chosen day. The create form
  gained the start date the API has always accepted and nothing ever sent, so a
  link made a week before a trip no longer goes live immediately and burns a
  week of its own window — length is now counted from the day cover begins. The
  sitter's own page also tells them when their access ends: `GET /sitter/:token`
  has always returned `expiresAt` and the page discarded it, so a neighbour had
  no idea how long they were on the hook or that access stops on its own.
- Nine plants the site publishes a full care guide for now have a row in the
  pet-toxicity table. `/care/<plant>` shipped fourteen new guides while
  `/pet-safe` still answered "we don't have that one in our checker yet" for
  bird-of-paradise, anthurium, chinese-evergreen, english-ivy, money-tree,
  christmas-cactus, parlor-palm, hoya, and nerve-plant. Every verdict — the
  first four toxic, the last five non-toxic — was read off that plant's own
  ASPCA entry page, not inferred from the slug and not taken from the care
  guide's prose.
- Paid conversion and churn are countable for the first time.
  `subscription_paid` fires when Stripe moves a subscription to `active` from a
  non-active status, which it only does once an invoice has actually been paid,
  and carries `from` so a trial conversion (`trialing`) stays separable from a
  recovered payment (`past_due`) — real revenue, but not a new conversion.
  `subscription_deactivated` fires on `customer.subscription.deleted` and
  reports the tier the household lost, read before the delta rewrites `planId`,
  with a bucketed `churnReason` so voluntary churn is countable apart from
  dunning failure. Both emits are gated on the existing `STRIPE_EVENT#<id>`
  dedupe ledger, which is written after the apply, so a crash in between loses
  an event rather than counting revenue twice: these numbers undercount, never
  double-count, and `docs/analytics.md` now states that rather than leaving it
  to be discovered.
- `npm run verify` now runs `figures:check`, `api:check`, `sitemap:check`, and
  `brand:check`. Four committed artifacts were standing in for a computation
  with nothing re-running the computation and comparing.
  `scripts/check-doc-figures.mjs` re-derives its figures from the artifacts
  that own them, importing `findHandlerRoutes` from `check-api-spec.mjs` rather
  than reimplementing the scan, and fails in both directions — a wrong figure
  fails, and so does a document that stops stating the figure, because a check
  satisfied by deleting the sentence is a check that quietly stops checking.
  `build-sitemap.mjs --check` builds the XML in memory and byte-compares,
  writing nothing: `prebuild` regenerated the sitemap before every vite build,
  so CI's Build, Lighthouse, and bundle-size jobs each overwrote the committed
  file on a clean checkout and threw the result away, while search engines read
  the committed bytes. `check-brand-assets.mjs` — which SHA256-binds four
  SVG/PNG pairs and dimension-checks 44 rasters — had no call site anywhere
  outside its own definition. And `check-api-spec.mjs` ran only in `ci.yml`, so
  a contributor's green `npm run verify` said nothing about API-spec drift.
- `docs/PR-TRIAGE.md` records the state of the open pull-request queue as of
  `5655398`, with each finding checked against the repo or the running API
  rather than against the pull requests' own descriptions. It is a dated
  snapshot, not a live view.

- A settled read with no data is now a decision the repo has written down, not
  one re-derived per bug. [ADR 0010](docs/adr/0010-settled-read-states.md)
  states the rule that ten previous pull requests (#319, #320, #326, #327, #328,
  #338, #339, #341, #347, #348 — two of which fixed "six more places" and "five
  more" at a time) were each arriving at separately: a query is in flight,
  settled with data, or settled with none, and the third state must be rendered
  as itself rather than as a `0`, an empty list, or an absent card.
- `npm run reads:check` (`frontend/scripts/check-settled-read-states.mjs`),
  wired into `npm run verify` and CI's required `Lint` job. It is a
  two-directional ratchet over `settled-read-states-baseline.json`: a new
  occurrence of the shape fails, and a baseline entry that no longer matches
  anything also fails, so a fix cannot leave its own permission behind. Four
  occurrences are accepted, each with the reason its absence asserts nothing a
  reader would act on. The gate detects one shape and the ADR says plainly
  which shapes it does not.

- `backend/tests/unit/config/branchRuleset.test.ts`, a lockout guard on the
  committed branch ruleset, running in `npm run verify` and in CI's required
  `Test Backend` check. `lockoutRisk(document)` is a pure function of the
  parsed `.github/rulesets/main.json` and refuses the five shapes that drop the
  owner's break-glass path — empty list, absent key, wrong type, wrong actor,
  and `bypass_mode: "pull_request"` on the right actor — with a positive
  control so it cannot pass by refusing everything. Its loader fails on a
  missing or unparseable file rather than vouching for nothing: the parse is
  what catches a truncated ruleset, because a truncated file still contains the
  literal string `bypass_actors` and a grep would wave it through.

### Changed

- Garden annual, Greenhouse annual, and Garden lifetime are withdrawn from
  sale; both monthly plans remain. At the verified Plant.id cost ($0.0585 per
  identification) the per-household AI-cost ceiling — $3.48 on Garden, $7.58
  on Greenhouse — exceeds what an annual subscription earns per month ($3.33
  and $6.67), and a $149 lifetime purchase is fully consumed after roughly 41
  months. Withdrawal is an availability decision, not a deletion: plans carry
  a `withdrawnIntervals` list, `GET /billing/plans` publishes a withdrawn
  cadence as a `null` price (the signal the pricing grid and Settings already
  render as "not available", so the interval toggle disappears on its own),
  and `POST /billing/checkout` refuses a withdrawn cadence with a 400 at both
  the schema and the service so a stale client or crafted request cannot start
  one. Nothing changes for households already on an annual or lifetime plan:
  the prices and their Stripe ids stay on the catalog so renewals still
  resolve to the right tier, the billing portal keeps managing them, and
  entitlement, which reads `planId` alone, is untouched. No Stripe object was
  archived.
- The free tier's leaf-health allowance drops from 200 checks a month to 20 at
  the next `terraform apply`. Two of the three AI cost caps were tier-blind: a
  $0 Seedling household got the same 200 leaf-health checks as a $9.99
  Greenhouse household, an inference exposure of up to $1.79 per free household
  per month against no revenue. Production now sets
  `leaf_health_monthly_cap_seedling = "20"`, which takes that tier's ceiling
  from $1.18 to $0.12; Garden and Greenhouse are left blank and inherit the
  flat 200, so no paying household's allowance changes, and identification was
  already 3/30/100 by tier. Nothing is revoked retroactively — the cap binds on
  the next reservation, so a household already past 20 in the current period is
  blocked until the month rolls over.
- Every AI cap is settable per environment, with the code defaults unchanged.
  `leaf_health_monthly_cap` and its `_seedling`, `_garden`, and `_greenhouse`
  overrides are declared at the root and wired through to the plants Lambda: a
  blank value means the code default and `"0"` means unlimited for that tier.
  The handler makes no plan lookup at all until a per-tier value exists, so the
  all-blank path is the pre-tiering path read for read, and a failed plan lookup
  fails closed with the reservation's 503.
  `chat_budget_{input,output}_tokens` existed only inside the module, so a
  tfvars value for either was silently dropped; both are now declared at the
  root and passed through, and validation refuses `"0"`, which the chat code
  reads as a zero budget rather than as unlimited. Chat is not tier-aware.
  Staging lists every cap explicitly as `""`, including
  `identify_metering_enabled`, so the production-only enforcement is visible
  rather than implied.
- The pricing page and the landing plans band lead with the household wedge:
  priced per household, not per person. Competitors in this category bill per
  user and this app does not, and the headline, lede, and meta description said
  nothing about it. The page adds a "why a paid plan" band whose three claims
  are each checkable against code — per-household billing (one subscription per
  household id, and every tier has a member cap), raised caps, and nothing
  locked away on cancellation (over-cap records stay readable and editable, and
  `GET /me/export` is not plan-gated) — plus two FAQ entries for the questions
  asked before the ones about changing plans later: whether everyone in a
  household needs their own plan, and whether a credit card is required. Trial
  terms and the purchase path now sit with the grid instead of only in the FAQ
  far below, through a slot that renders only when real amounts do. Plan caps
  are the actual free-versus-paid difference, so they are set apart from the
  tier description rather than sharing its styling, which takes that text from
  7.6:1 to 12.9:1 contrast. No amount is hardcoded: prices stay API-sourced and
  both commercial gates still fail closed.

### Fixed

- Deleting an account now cancels the Stripe subscription of every household
  the user was the only member of. `DELETE /me` erased the household row that
  recorded the subscription and the only login that could reach the billing
  portal, so a deleted user kept being charged with no self-serve way to stop
  it. Subscriptions are per household, so leaving a household that keeps other
  members still never touches billing. The cancellation runs before any
  destructive step and fails closed: if Stripe cannot confirm the subscription
  is dead the deletion is refused with a 502 and nothing has been touched, and
  a retry is safe because an already-cancelled or missing subscription counts
  as done.
- Quiet hours are now evaluated in the browser's timezone for a user who never
  touched the Timezone field (#398). `GET /notifications/prefs` answers
  `timezone: 'UTC'` for an account that has never chosen one, and the reminder
  run evaluates the do-not-disturb window in that zone, so "22:00–07:00" saved
  by a user who filled in only the two times was a UTC window — the field's
  own helper text, "24-hour, your local time", was not true. The settings page
  only ever defaulted its _draft_ to the browser zone, and the server's `'UTC'`
  overwrote even that on load. On the first load that still carries the server
  default, the browser's `Intl` zone is now written through the same mutation
  Save uses — built from the persisted record, so no half-edited quiet hours
  are committed — quietly (no "saved" banner) and at most once per mount, so a
  deliberate choice of UTC in the same session is kept. A browser that cannot
  name its zone writes nothing and the field shows the stored `UTC`; a
  rejected write is shown, not hidden. The draft-sync effect now overwrites
  only the fields the server actually changed, so the background write cannot
  wipe a Start time being typed.
- The pricing grid no longer sells "Bulk import and export" as a Greenhouse
  feature (#398). `POST /plants/import` is open to every tier and bounded only by the
  plan's plant cap (which the caps line already states), and `GET /me/export`
  requires only a login — the "Nothing locked away" band on the same page
  already promises export to everyone. Because the bullets are cumulative
  ("Everything in Garden"), listing it under Greenhouse claimed the lower tiers
  lack it. The bullet moves to Seedling as "Import and export (CSV and JSON)"
  (es: "Importación y exportación (CSV y JSON)"). Nothing is gated — whether
  export should be restricted is a product decision this change does not make.
  API access, the adjacent Greenhouse bullet, is enforced
  (`backend/src/handlers/apiKeys/handler.ts`) and stays.
- The landing page no longer announces a pause directly above live prices. Its
  plans band branched on the registration kill switch alone, so with the
  commercial hold lifted it kept rendering "Start free; paid plans are paused"
  and "purchases and plan changes remain unavailable" above a `PricingGrid`
  publishing real, purchasable amounts — telling every visitor to the
  highest-traffic surface that they could not buy. The copy now keys off both
  gates, so a pause can never be announced over a selling catalog, and a guard
  test pins it: the band may claim paid plans are paused only while the hold is
  active, and may never publish an amount.
- The sitter-link list no longer shows an expired link as active. `status` is
  only the revocation flag, so a link whose window had closed stayed under
  "Active links" — with a live Revoke button — for the better part of a week,
  because the DynamoDB TTL keeps a three-day buffer past `expiresAt` and the
  sweeper lags behind that. Each link's state is now derived from its window —
  active, scheduled, expired, or revoked — and an ended window moves to a
  "recently ended" note that says access has stopped.
- "fern" no longer leads the pet-safety checker with a green "Boston fern is
  pet-safe" card above the genuinely toxic asparagus fern. Boston fern's bare
  `fern` alias put the non-toxic row in the exact-match tier, outranking every
  later tier; that alias is removed, the mirror of the note already on
  asparagus fern, and "fern" still reaches Boston fern through the substring
  tier. The nine new rows are deliberately narrow for the same reason:
  money-tree carries no `money plant` alias, because in ordinary use "money
  plant" more often means pothos or jade, both toxic and both already in the
  table; parlor-palm carries no bare `palm`, because sago palm is in this table
  and causes often-fatal liver failure; christmas-cactus carries no bare
  `christmas`, because poinsettia is toxic; and bird-of-paradise carries none
  of Caesalpinia gilliesii's common names, a different and harsher shrub sold
  under the same name. Ties inside a matching tier now break toxic-first, since
  the page renders every match but the first card is the one a worried reader
  acts on; this re-orders within a tier only and never widens a result set.
- `subscription_activated` is no longer read as revenue. Every subscription
  checkout carries `trial_period_days: 14`, so the event counts trial starts,
  not payments — which is why "has anyone ever paid us?" had no answer anywhere
  in the system. It keeps its real meaning (a trial began, or a lifetime
  purchase completed, the one case where it is money), and `docs/analytics.md`
  stops listing `customer.subscription.created` among its triggers, which the
  code has never emitted on, and stops answering "No"/"Partly" to the trial
  conversion and churn rows. The unwired `subscription_canceled` stays unwired:
  its documented trigger is "opened the billing portal", which is not a
  cancellation. `docs/billing.md` also stops saying the checkout events set
  status to active, which #380 removed.
- `experiment_viewed` reached no rail at all, so the landing hero A/B test had
  produced zero rows. It is fired by an anonymous visitor and every rail is
  identity-gated; pre-identity events are now held in memory and replayed at
  sign-in. Nothing is sent while the visitor is anonymous, so the privacy
  posture is unchanged and the anonymous-visitor characterization tests still
  assert zero network traffic. This buys the numerator, not the denominator,
  and the docs say so.
- Two committed figures were stale and are now corrected and gated.
  `docs/quality-audit.md` stated the handler-route count as 66, in two places,
  while describing that count as CI-enforced — the enforcement was real and
  green, it simply never reported its number back to the document quoting it,
  so the audit sat 39 routes stale (the handlers expose 105) while truthfully
  describing a passing gate. `README.md`'s standards-conformance row claimed
  root and workspace versions were "aligned at 0.23.0" when they had moved on;
  `validate-store-release.mjs` enforces that three-way alignment but never
  reads the README and is in neither `verify` nor CI. Both figures are now
  re-derived on every `npm run verify`.
- The pricing grid's CTA labels and cadence suffixes are translated. They went
  through hardcoded English while the catalog already carried the keys in both
  locales, because they sit inside JSX expressions, which the hardcoded-string
  scanner does not inspect.
- The dashboard climate card no longer renders a failed read as a calm night
  (#351). `if (!data) return null` put a failed climate read in the same
  silence as "no household active" and "no location saved with the integration
  off", so a household that would have seen the freeze warning — "Low of X°C
  tonight. Bring tender plants indoors.", the only place the product carries
  it — saw nothing at all, and nothing is what a night with no warning looks
  like. A settled read with no data now says the local climate could not be
  read and that tonight's frost, heat, and rain warnings are unchecked rather
  than clear. Still-in-flight stays silent, and the genuine "no location"
  states are unchanged.
- Pet toxicity no longer rides on the care-guide fetch (#350). `CareGuideCard`
  was the only surface on the plant detail page carrying pet toxicity — the one
  fact its own docstring called "actively dangerous to miss" — and its
  `if (isLoading || !data) return null` discarded a failed or slow
  `/species/:id/guide` read in a way indistinguishable from "this species has
  no guide". Toxicity moved to `PetToxicityNote`, which the plant page now
  mounts on its own read, and which already distinguishes "couldn't check" from
  "unknown" from "toxic" so none of them can resemble confirmed-safe. The note
  takes a `context` so a plant already in the household is not told it can
  still be added. `CareGuideCard` keeps only the long-form guide, and now
  separates a failed read (says so) from a provider `null` (renders nothing,
  because that is a real answer).
- A failed API-key read no longer renders as "Active keys (0)" / "No keys yet."
  (#349). Only `isLoading` was ever checked, so an admin hitting a transient
  read failure saw the zero-state while keys issued earlier still granted
  programmatic read/write access to household data, with no error shown and no
  Revoke control to reach them. The list now says the read failed and that any
  key issued earlier is still active until revoked; the count is published only
  when it was actually read. A genuine empty is unchanged.
- The committed branch ruleset would have locked the repository owner out if
  anyone applied it. `.github/rulesets/main.json` carried `"bypass_actors": []`,
  and the file is a complete, postable ruleset document, so following this
  repository's own artifact — `gh api -X POST .../rulesets --input` — would
  have left `main` with required checks, blocked force-push, and blocked
  deletion applying to the owner with no exception, including the rule that
  would let her repair it. GitHub returns 201 for such an apply, so nothing
  warns you; this exact mistake locked the owner out of eighteen repositories
  in this portfolio. The file now carries the owner's standing bypass,
  `{ "actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "always" }` —
  the admin role, `always` rather than `pull_request`, because a bypass that
  only works inside a pull request is no use when the pull request is the thing
  that is wedged. `.github/rulesets/README.md` reverses its previous "no bypass
  actors" reading explicitly rather than deleting it, records the deliberate
  divergence from the vendored `CI-CD-STANDARD.md` CICD-15 and §5.1, and states
  that the live ruleset still disagrees (it names the owner as a user with a
  PR-only bypass) along with the owner-only command that reconciles it. No live
  setting was changed by this repository.
- `docs/testing.md`'s test-case snapshot was five cases stale for the frontend
  unit layer (the file-count gate does not check cases). Re-measured and
  re-dated.
- `docs/testing.md`'s backend-unit snapshot was in turn one case stale for the
  same reason. Re-measured and re-dated alongside the file counts the ruleset
  guard adds.

## [0.23.4] - 2026-09-03

### Fixed

- A household on a free trial is now told so, and told when its first charge
  lands. `checkout.session.completed` stamped `status: 'active'` on every
  subscription, which is state that event does not carry — it references the
  subscription by id — and is wrong for every checkout that starts a trial,
  which is all of them. Whichever of the two webhook events arrived last won,
  so a trialing household could be recorded as active and never see the trial
  marker or its end date. `customer.subscription.created`/`.updated` now own
  the field, because they are the events that actually carry it.
- The conversion analytics no longer depend on that stamp. Emitting
  `subscription_activated` was gated on `status === 'active'`, which worked
  only because checkout stamped it — so removing the stamp would have silenced
  the event for every trial subscription. De-duplication now keys on the
  checkout event itself, which is the thing that is genuinely one per
  purchase; `customer.subscription.created` is excluded because it always
  accompanies a checkout.
- Both double-billing guards now fail closed on an unknown status. Between
  `checkout.session.completed` (which records the subscription id) and
  `customer.subscription.created` (which records its status) a household holds
  a live subscription its row cannot yet describe. Reading that gap as "no
  subscription" would let a second one start alongside the first.
- The client's live-subscription status set matches the server's. It was
  missing `unpaid` and `paused`, so a household in either state was offered a
  purchase button the server refuses with a 409.
- Production deploys work again past 50 Lambda versions. The rollback snapshot
  read the newest published version with `aws lambda list-versions-by-function
--query`, and the AWS CLI paginates that call at 50 while applying `--query`
  to each page — so once a function crossed the boundary it returned one
  maximum per page (`49\n50`) and `get-function` rejected it as an invalid
  qualifier. It is a pre-existing latent defect that fired the first time a
  function accumulated 51 versions; the snapshot runs before any code ships,
  so the failed deploy changed nothing in production.

## [0.23.3] - 2026-09-02

### Added

- Paid plans are available on the hosted site. The commercial hold recorded in
  `commercial-status.json` was lifted on 2026-09-01, and this release opens the
  second, independent gate: `payments_enabled = "1"` in the production
  environment. Both must be open for any payment activity — the runtime gate
  alone is the fastest kill switch, since returning it to `"0"` and applying
  stops all new purchases without a code change or a frontend deploy, and fails
  before Stripe or DynamoDB is reached.
- The paid-plan purchase surface itself: `PaidPlanGrid`, the month/year/lifetime
  interval selector, and admin-gated checkout and billing-portal controls in
  Settings. The billing API existed but was unreachable — nothing in the
  frontend called `POST /billing/checkout` or `/billing/portal` — so lifting the
  flag alone would have produced an empty pricing page rather than a store. The
  code shipped in `v0.23.2` with both gates shut; this release turns it on.
- `payments_enabled`, wired root → module → Lambda environment, defaulting `"0"`
  at every layer and validated to exactly `"0"` or `"1"` so a tfvars typo fails
  the plan instead of silently disabling a launch that looks enabled. Three
  preconditions on `terraform_data.commercial_gate_guard` fail the plan when the
  runtime gate opens without the repository gate, with blank Stripe
  configuration, or with a live key against unconfirmed price ids. They are
  preconditions rather than `check` blocks deliberately: a check block only
  warns, and CI runs `plan -out` then `apply tfplan`, so nobody would read it.

### Fixed

- A lifetime purchase can no longer be destroyed by a later subscription. A
  one-time purchase has no subscription id, which made lifetime ownership
  invisible to both guards that prevent paying twice — so a household that paid
  $149 outright could be sold a subscription for a tier it already owned, and
  cancelling that subscription dropped it to Seedling with no refund path. The
  tier is now recorded durably as `lifetimePlanId` and acts as an entitlement
  floor that subscription events never clear.
- A cancelled subscription now says so. Stripe does not delete a cancelled
  subscription immediately — it sets `cancel_at_period_end` and keeps serving
  until the period ends, so `status` stays `active`/`trialing` throughout.
  Nothing read that flag, so cancelling produced no visible change anywhere in
  the app and reasonably looked like it had failed.
- Entitlement is re-read after returning from checkout. It is the one piece of
  state a webhook changes behind the user's back, and the app-wide query
  defaults (five-minute `staleTime`, `refetchOnWindowFocus` off) meant a
  household that had just paid kept seeing its old plan — which invites paying
  again.
- IAM resources get a tag set IAM will accept. The cost-allocation tags
  deliberately carry both `Project`/`project` and `Environment`/`environment`
  because Cost Explorer tag keys are case-sensitive; IAM compares them
  case-insensitively and rejects the pair. It only fires on create, so it stayed
  latent until an environment was rebuilt from an empty state — and would have
  failed the same way for a production rebuild, making it a disaster-recovery
  defect rather than a staging inconvenience.

## [0.23.2] - 2026-08-18

### Changed

- The model card stops publishing its two eval figures as though they were
  measurements. `recall@3 = 1.0` and `own-chunk-top-1 = 1.0` are 1.0 by
  construction: the eval uses each corpus chunk's own precomputed embedding as
  the query vector, and cosine(x, x) = 1 is the maximum possible score, so the
  target cannot rank anywhere but first. That caveat existed only in
  `evals/eval-baseline.json`'s `method` field and never reached the card. The
  `model-index` front matter now carries self-describing metric ids and the
  caveat inline, and the narrative explains what the numbers are a floor on.
- The model card's benchmark size is corrected from "22-question" to the real
  134 items, of which 102 corpus-class items are scored and 32 adversarial
  items are labelled but ungraded. The count went stale on 2026-07-17 and
  survived a month; the card's recheck cadence now includes any change to
  `evals/benchmark.jsonl` or `evals/eval-baseline.json`, and
  `backend/tests/eval/ragRetrieval.eval.test.ts` fails if the front matter
  disagrees with either file.
- `docs/roadmap.md`'s "Measured values" line carried the same two figures, the
  same "22-question", and a measurement date of 2026-07-05 — twelve days before
  the baseline it cites was generated. It now dates the baseline correctly,
  states the by-construction caveat, and splits the standard's target into the
  half that is met (question count) and the half that is not (live scoring).
- `evals/eval-baseline.json`'s `method` said `ownChunkTop1Rate` is ~1.0 by
  construction but did not say the same of `recallAt3`, which the same cosine
  identity forces. It now says both.
- The vendored portfolio standards in `docs/standards/` are refreshed to
  v2.0.0 (#310). Documentation only — no CI gate, workflow, or code changed as
  part of the refresh.

### Fixed

- The per-task streak chip on the plant detail page no longer states a capped
  count as a measured one. #328 fixed `CareReportCard` because
  `plant.recentCompletions` is capped at `RECENT_COMPLETIONS_LIMIT` rows across
  ALL of a plant's tasks; `PlantDetailPage`'s `TaskRow` consumes that same array
  through the same mechanism and was not touched, so it kept the same defect one
  component over. A plant watered forty consecutive times could render at most
  "10-cycle watering streak", and fewer than that in practice — those ten slots
  are shared with the plant's fertilize/prune/repot rows, so a multi-task plant's
  water streak is bounded by however many water rows survive the interleave.
  `computeStreak` now returns a `StreakReading` (`cycles` plus `truncated`)
  instead of a bare number: `truncated` is set when an unbroken run consumes
  every row this task has in a window that came back full, which is precisely
  the case where the window — not the household's care — is what ended the run.
  `streakLabel` renders that as "10+ cycle watering streak (within the last 10
  logged)" rather than "10-cycle watering streak", the same
  state-the-window treatment `CareReportCard`'s labels got. An exact reading is
  unchanged. Note the remaining gap, which this does not close: when a task's
  newest completion is crowded out of the shared window entirely, the chip still
  renders nothing — absence rather than a false claim, but not distinguishable
  from "no streak".
- `PageHeader`'s underline test no longer matches the SVG through a
  `svg[viewBox="…"]` CSS attribute selector. jsdom 30 stopped matching
  camelCase SVG attribute names in selectors — on 29.1.1 both the camelCase and
  lower-cased spellings match, on 30.0.1 neither does, while
  `getAttribute('viewBox')` still returns the value on both — so the assertion
  was engine-dependent, not a statement about the component. It now reads the
  attribute, the way the neighbouring assertion in the same file already did.
  This is what fails `Test Frontend` on the jsdom 30 bump (#312); with this on
  `main`, that bump goes green on a rebase.
- The RAG grounding guard no longer reports a pass for an answer it checked
  nothing in. It returns a three-state verdict (`verified` / `unverified` /
  `ungrounded`) instead of a boolean `grounded`, reports numeric content it
  could not resolve to a checkable claim shape, and logs each verdict under its
  own event name so `chat_grounding_checked` can no longer describe an answer
  with zero claims checked. Word-quantity dose instructions ("half strength",
  "double the dose", "twice the concentration") are now checked against the
  retrieved corpus like numeric doses — the corpus gives its dilution guidance
  in words, so a digit-only guard was still blind to it. Blocking behaviour is
  unchanged except that an unsupported word-quantity dose now blocks too. See
  [ADR 0009](docs/adr/0009-three-state-grounding-verdict.md).
- An unreadable plan-usage counter no longer satisfies the plan limit. The
  frontend's over-limit check was a boolean, so "under the cap" and "we could
  not read the count" were the same answer and the post-downgrade warning
  simply never appeared. `evaluatePlanLimits` replaces it with `within` /
  `over` / `unknown` per dimension, and billing settings now shows a third,
  distinct notice saying the check could not be made rather than staying
  silent. A genuine zero is still `within`.
- The dashboard status line no longer publishes a failed plants or tasks read
  as `0`. It keyed on the loading flag alone, so a fetch error rendered
  "Plants 0 / Due today 0 / Overdue 0" — indistinguishable from a genuinely
  empty household, and reassuring in exactly the wrong direction. Missing data
  now renders the same em dash the loading state uses.
- Activity rows for leaf-health checks recorded before the `demo` flag existed
  no longer claim a check ran. Those rows are indistinguishable from demo
  results — and a demo result means no image was analysed — so the feed now
  states the request and says the record does not show whether a real analysis
  or a demo result produced it, with a question-mark icon instead of the
  success tick. Rows that carry `demo: false` are unchanged.
- Climate tips no longer call OpenWeatherMap's outdoor reading "Indoor
  humidity". The reading is taken at the geocoded city centroid and there is no
  indoor sensor anywhere in the product, so the low-humidity tip now says
  "Outdoor humidity is around N%" and infers the indoor consequence in words
  instead of attaching the number to a room it never measured; the
  high-humidity tip is labelled the same way, and the dashboard climate card
  reads "N% outdoor humidity". A regression test asserts no tip puts a measured
  percentage next to the word "indoor". The `get_household_climate` chat tool
  describes its payload as outdoor for the same reason: the model was handed a
  bare `humidity` field and could phrase it as the user's room.
- The care report no longer presents a windowed count as a lifetime one.
  `GET /plants/{id}` returns at most ten completions across all of a plant's
  tasks, so "Total completions" and "Longest streak" were both capped at ten by
  construction for any well-used plant. Both are now labelled with the window
  they can actually see, the card says older care is not counted, and the
  window size is a named constant on both sides of the API instead of a bare
  `10`.
- `docs/observability.md` no longer tells the on-call to confirm `/health`
  "reports every component healthy". `/health` hardcodes `auth` and `mail` to
  `unknown` — deliberately, since neither is probed — so that step could never
  be satisfied, and a green `/health` is not evidence that Cognito or SES
  recovered.

### Security

- Bumped the `js-yaml` override from `^4.2.0` to `^4.3.1`, closing
  GHSA-5p4m-2wfm-xmqj (quadratic CPU consumption in `!!omap` resolution, high,
  affected `>= 4.0.0, < 4.3.1`). The old range resolved to 4.3.0. js-yaml
  reaches the graph transitively through `cosmiconfig` and `@lhci/utils`, so
  Dependabot cannot open this bump itself — the override is the only lever. The
  only package change in the lockfile is `js-yaml` 4.3.0 to 4.3.1. Scope is
  development, so `npm audit --omit=dev --audit-level=high` was already passing
  and is unaffected.
- The production deploy workflow's advisory tag-signature check can now
  actually verify a release tag. `git verify-tag` ran with no SSH
  allowed-signers mapping configured, so every tag — signed or not — took the
  warning path. The maintainer's SSH signing key (the key GitHub shows as
  verified, and the same entry `outcome-receipts` releases are authorized
  against) is now committed at `.github/allowed_signers`, and the check points
  `gpg.ssh.allowedSignersFile` at it before verifying. The step stays advisory
  (REL-08); it should flip to blocking once this release's signed tag verifies
  in CI.

## [0.23.1] - 2026-08-09

### Changed

- RAG grounding now recognizes care quantities that carry volume, mass,
  dilution, repetition, and fertilizer-ratio units, verifies unit-aware dose
  evidence (including `per` and `/` denominators), and records content-free pass
  telemetry with checked-claim and source counts. Zero-claim passes are now
  observable instead of looking identical to a substantive verification.
- Frontend coverage floors ratcheted from lines 65 / statements 64 / branches
  59 / functions 57 to lines 76 / statements 75 / branches 65 / functions 66
  (`frontend/vitest.config.ts`), backed by new unit coverage for the chat SSE
  stream parser, the browser telemetry vitals and error rail (including the CLS
  session-window rule and the per-session error cap), client-side image
  downscaling, the browser-notification wrapper, locale formatting, the
  UI-preferences store and its v0→v1 migration, and the previously untested
  task, household, space, species, climate, sitter, and photo-upload service
  paths. No production code changed.
- `npm run verify` (and so `make verify` and the pre-push hook) now runs
  `test:coverage` rather than plain `test`, so both workspaces' coverage floors
  fail locally at the same point CI's `Test Frontend` / `Test Backend` jobs
  would fail them.
- Backend coverage floors ratcheted from lines 80 / statements 80 / branches
  71 / functions 80 to lines 82 / statements 81 / branches 74 / functions 82
  (`backend/vitest.config.ts`), reflecting coverage that feature/fix PRs
  already added since the last rung (2026-07-05) rather than a dedicated
  coverage push. No production or test code changed.

### Fixed

- Household activity now gives every emitted event type a descriptive row,
  includes imports in the Plants filter, and labels demo leaf-health results
  as canned rather than durable real assessments. The event renderer and
  filter exhaustively cover the frontend's declared event union while retaining
  a safe fallback for older clients that receive a newer event type.
- Billing usage counters now preserve genuine zeroes while reporting missing
  or unreadable household counters as unavailable through the additive
  `usageDetail` response. The legacy `usage` object remains numeric-only and is
  omitted when incomplete, keeping cached clients safe; current plan meters no
  longer show unknown usage as `0`, and a known over-limit count still surfaces
  the post-downgrade warning when the other count is unavailable.
- README's Code Quality conformance row claimed the backend "clears 80% on
  all four coverage metrics" — untrue for branches, which measured 73.77% at
  the 2026-07-05 rung this claim was written against and 76.01% today. The
  row now states backend branches and all four frontend metrics remain below
  the 80% target, matching the honest-not-aspirational standard the same
  section commits to.
- The plant-name nursery's unit spec pinned its random draw. Previously it used
  the real `Math.random`, so whether the "reroll until the name differs" retry
  ran — and therefore the repo's measured frontend coverage — changed between
  otherwise identical runs.
- Removed superseded repository-visibility language from the CI workflow; its
  comments now describe the active public CodeQL path directly.

## [0.23.0] - 2026-07-25

### Added

- Red-team injection corpus for the chat tool layer
  (`evals/redteam/injection-corpus.json`, 9 payloads mapped to OWASP LLM01/02/06)
  and a CI-gated test asserting prompt-injection strings stored in
  user-controlled fields cannot widen a tool's household scope, leak PII to the
  model, or coerce a write past the confirm-card validation. Dated report in
  `docs/audits/red-team-2026-07-17.md`. This is the offline/data-layer slice of
  the AI-eval standard's §2 red-team requirement; live-model refusal scoring,
  Promptfoo, and Garak remain waived and not built.
- AI-eval benchmark expanded from 22 to 134 items across four labeled
  behavior classes (102 corpus-anchored real-user questions at 8–10 per
  article, 12 should-refuse, 10 out-of-corpus/abstain, 10
  household-data/tool-use), with new CI gates: schema validation,
  per-article and per-class count floors, and `expectedTools` checked
  against the live tool registry. Retrieval metrics still use the anchor-
  chunk-embedding proxy; the adversarial labels are data for the future
  generation-layer eval and are not yet scored against live model output.
- Production-bundle browser coverage for notification permissions, service
  worker activation, foreground reminder timing, photo upload recovery,
  account deletion, cutting grafts, sitter care, and public integration
  boundaries across Chromium, Firefox, WebKit, Mobile Chrome, and Mobile
  Safari.
- Version-aware production smoke cleanup that removes the exact disposable
  test object, every historical S3 version, and every delete marker even when
  application-level account cleanup fails.

### Changed

- Notification delivery now records channel-scoped outcomes and leases so a
  transient email, SMS, or push failure retries only that channel without
  duplicating successful sibling deliveries.
- Integration availability is reported conservatively: disabled or
  unconfigured weather, identification, pet-safety, telemetry, chat, and
  notification providers expose an actionable degraded state instead of
  claiming success or inventing data.
- Browser notification permission and foreground reminder state now
  resynchronize on focus, visibility changes, and page restoration.

### Fixed

- Account deletion now removes the Cognito user, every household/global
  DynamoDB record, memberships, assignments, history references, photo
  objects, historical object versions, and delete markers.
- The generated production service worker imports the background push handler,
  ships both files with no-cache headers, cleans stale subscriptions, validates
  push endpoints, and routes reminder deep links to the due queue.
- Plant photo creation recovers from a failed upload without creating a
  duplicate plant, then performs a real retry PUT, confirmation, byte fetch,
  and decoded-image render.
- Chat turns are idempotent under retries, stream configuration is deployed
  consistently, external-provider budgets are atomic, and local HTTP behavior
  matches the production route surface.
- Quiet hours, per-channel delivery, welcome-email deduplication, reminder
  aggregation, household switching, public invite/share/sitter boundaries,
  keyboard focus, 320px reflow, reduced motion, and modal accessibility now
  behave consistently across supported browser engines.

### Security

- Push endpoints are restricted to approved HTTPS provider origins with
  request caps, timeouts, and stale-subscription cleanup.
- Plant-identification uploads stay privacy-bounded, external API budgets fail
  closed under concurrency, and deployment IAM now grants only the additional
  Cognito/S3 version operations required for complete erasure.

## [0.22.0] - 2026-07-19

### Added

- Free Seedling account registration is open again for households with up to
  10 plants and 6 members; paid plans and every payment path remain disabled.

### Changed

- Bitter Variable replaces Gloock across the site and generated brand assets.
- The landing page no longer uses its greenhouse-grid background, animated
  hero sprigs, or decorative section-divider artwork.

### Fixed

- SMS reminder bodies are now trimmed to the promised 140-byte budget by
  UTF-8 bytes rather than UTF-16 code units, so accented Spanish text or the
  streak emoji can no longer blow past the byte budget or split an emoji
  surrogate pair mid-code-point.

## [0.21.0] - 2026-07-16

### Added

- First-party, privacy-bounded browser RUM now captures sanitized errors and
  LCP/CLS/INP with normalized route and release correlation; authenticated,
  typed product events now reach CloudWatch even without PostHog credentials.
- A machine-checked 28-day SLO contract, health-excluded application RED
  metrics, per-route dashboard panels, fast/slow availability burn alerts,
  frontend error alerts, and DynamoDB write-throttle coverage.

### Fixed

- CloudWatch HTTP API panels and alarms now use the real API ID and the `4xx` /
  `5xx` metric names instead of querying nonexistent REST API series.
- Notification settings now expose actual SMS capability and hide the phone
  verification flow while production delivery is disabled, preventing the
  user-facing 503 loop.
- Dashboard, plant, task, and notification queries wait for a valid household
  context before issuing authenticated requests.

## [0.20.0] - 2026-07-16

### Added

- The dashboard now shows a bilingual Shared-care pulse until the household
  has a plant, an active care task, a second member, and a recent task
  completion by someone else. The ordered care-vine links directly to the
  next missing step and can be hidden on the current device for 30 days.
- Shared-care pulse actions emit a privacy-preserving, household-grouped
  analytics event so the collaboration activation hypothesis can be measured
  without sending plant, household, or member names.

## [0.19.0] - 2026-07-16

### Added

- The active Spaces view is now an operational care route, ordered inside to
  outside to unplaced, with each stop showing plant count, overdue or due-today
  work, next care, recorded conditions, usual caregiver, and current seasonal
  move suggestions.
- Every space card links to a URL-addressable scoped care round that preserves
  the existing task filters, claiming, vacation coverage, climate advice, and
  completion controls.
- Focused browser coverage now verifies the complete space-to-task flow across
  the CI browser matrix and includes a WCAG 2.2 AA scan of the populated view.

### Changed

- Operational space summaries are composed from existing household-scoped
  projections only when the active Spaces view is open, adding no migration,
  summary row, background job, or backend authorization surface.

### Security

- Public repository visibility is restored after a clean full-history Gitleaks
  scan and separate inspection of archived Lambda bundles. GitHub secret
  scanning, push protection, and private vulnerability reporting are active
  with no open secret alerts.
- CodeQL and zizmor again publish findings to the public repository's code
  scanning view, and OpenSSF Scorecard public publishing resumes. The
  commercial hold and every runtime signup/payment control remain unchanged.

## [0.18.0] - 2026-07-16

### Added

- Spaces can record whether outdoor plants are exposed to rain, so weather
  guidance targets only plants whose current placement is actually affected.
- Plants can remember preferred summer and winter spaces and receive an
  explicit, latitude-aware move suggestion when the active season changes.
- Placement-fit guidance can flag conservative light-level mismatches and
  known pet-toxicity concerns using optional space conditions.
- Active sitter links now show each due plant's current space and short
  placement note without exposing household climate data, private notes, or
  member identity details.
- Spaces can name a usual caregiver. New tasks for plants in that space inherit
  the caregiver while explicit assignments continue to win and existing tasks
  remain unchanged.

### Changed

- Legacy spaces hydrate safe rain, light, pet-access, and caregiver defaults,
  so the new placement features require no data migration or backfill.

## [0.17.0] - 2026-07-15

### Added

- Households can define named indoor and outdoor spaces, browse plants by
  placement, and see unplaced plants without relying on free-form tags.
- Care Rounds group due work by space so a caregiver can finish one physical
  area at a time and track progress through the round.
- Task rows now show each plant's current space and indoor/outdoor context.
- Quick-move and bulk-move workflows let caregivers relocate plants between
  spaces while recording the placement change consistently.

### Changed

- The new move workflow remains a lazy-loaded chunk; the aggregate bundle
  budget is recalibrated with tight headroom while initial JS, vendor, and CSS
  budgets remain unchanged.

### Fixed

- CodeQL and zizmor now retain SARIF artifacts on private repositories without
  requiring the unavailable GitHub Advanced Security upload endpoint.
- Production UI browser assertions now match the commercial-hold pricing and
  billing headings.

## [0.16.3] - 2026-07-14

### Security

- A repository-wide commercial hold now fails closed across public plan
  surfaces and both Stripe session-creation paths. Public UI and API responses
  expose no prices, billing intervals, purchase, upgrade, or paid-plan
  registration controls; production price IDs remain blank; and tests pin the
  shared status, exact runtime gate, and Terraform invariants. The commercial
  hold does not gate Stripe webhook code used for cancellation and other
  already-originated event processing.
- The same hold now closes new-account acquisition end to end: public surfaces
  and social artwork contain no registration CTA or free/no-card offer, the
  stable registration route has no form, public signup returns `503` without a
  Cognito call or local mutation, and Cognito independently requires
  administrator-created users. Existing login, recovery, and already-pending
  confirmation/resend flows remain available.

### Changed

- Dependency maintenance now advances every compatible in-range package,
  migrates both workspaces to Zod 4, aligns Commitlint and CodeQL action
  versions, removes the obsolete external UUID declarations, and records a
  complete disposition for all 84 historical Dependabot PRs. Tailwind 4 and
  TypeScript 7 remain explicit major-version holds, not silently skipped bot
  work.
- Dependabot's GitHub Actions cadence returns to weekly now that every required
  Node 24-compatible action major has landed; the configured dependency labels
  now exist in the repository.
- The legal pages now state the minimum account age and describe temporary
  sitter-link access in plain language; the DPIA and profile documentation now
  match the implemented deletion-time anonymization behavior.
- Current conformance and accessibility documentation now replaces stale
  pre-remediation claims, and `make verify` provides the documented local CI
  parity entry point.
- Chat now has a Terraform-controlled incident kill switch that stops new sync
  and streaming model turns before any spend or persistence while leaving
  history/reporting available.
- Architecture and quality records now recognize the shipped schedules,
  Perenual integration, and successful PITR drill instead of carrying them as
  unfinished work.

### Fixed

- RAG answers now block unsupported quantitative care claims before they are
  persisted or delivered; streamed RAG text waits for the same grounding check.
  A later authoritative plant/task/climate result now joins historical RAG
  evidence through explicit numeric facts and collection counts, so its real
  numbers pass without letting incidental digits in IDs/dates—or a fabricated
  count—disable blocking.
  Tool outputs and history replay cross a recursive PII-field sanitizer, raw
  tool exception messages no longer enter prompts/logs, and repeated identical
  tool calls reuse the validated result instead of duplicating work/cards.
- The responsible-tech, model-card, and EU-transparency records now reflect the
  disclosure footer and authenticated Playwright assertion that were already
  present, rather than carrying a stale open-gap claim.
- Long chat conversations follow DynamoDB cursors newest-first and restore the
  bounded window to chronological order, so a page boundary—or the defensive
  ten-page cap—cannot hide the actual tail of a thread.
- Session restore now uses the still-valid refresh token before logging a user
  out when the short-lived ID token has expired, and rejects syntactically valid
  `/auth/me` payloads that do not match the complete user shape.
- Lifetime checkout metadata names the exact recurring subscription it
  replaces. The webhook first wins the out-of-order DDB condition and stages a
  private retry marker, then cancels that exact subscription; a stale lifetime
  event cannot cancel a newer subscription, a Stripe failure remains safely
  retryable after the public subscription ID is cleared, and a fully recorded
  redelivery cannot cancel the same subscription twice. Concurrent duplicate
  deliveries now elect one cancellation worker through an expiring atomic
  claim, backed by an event-stable Stripe idempotency key.
- A crashed seasonal pest evaluation removes its daily claim marker so a later
  invocation can retry instead of silently suppressing that day's alerts.
- The checked-in inbound-mail Lambda archive now matches its byte-safe,
  scan-verdict-enforcing source instead of deploying the older UTF-8-reencoding
  forwarder.
- The landing-page visual regression gate now pins its A/B experiment bucket,
  removing random control-versus-treatment screenshot failures.

## [0.16.2] - 2026-07-12

### Added

- Store-ready iPhone, iPad, and Android screenshots, app icons, Play feature artwork, localized
  listing metadata, and deterministic validation/generation scripts for repeatable releases.
- Public support and account-deletion pages, in-app AI response reporting, native privacy
  disclosures, and complete account-cleanup coverage for store policy compliance.

### Changed

- Native networking now uses the platform HTTP stacks, mobile billing surfaces are purchase-free,
  and release builds strip source maps before syncing into the iOS and Android shells.
- iOS and Android release versions advance to `0.16.2` (build/version code `1602`).

### Fixed

- Store screenshot generation is isolated from the default Playwright suite so release-only
  projects cannot be discovered by general CI browser profiles.

## [0.16.1] - 2026-07-12

### Fixed

- Production deployment no longer passes the iOS `capacitor://` WebView origin to AWS-managed
  CORS APIs, which reject custom URL schemes; AWS retains the valid web and Android origins while
  the backend prepares exact-origin preflight handling for the complete native allowlist.
- CORS preflight metadata now includes the implemented `PATCH` method and all four supported
  request headers, with exact-origin tests for web, iOS, Android, and rejected callers.
- Streaming chat now advertises only its `POST` contract, rejects other non-preflight methods,
  and refuses wildcard CORS configuration so origin-policy drift fails closed.

## [0.16.0] - 2026-07-12

### Added

- Native iOS and Android app shells (Capacitor) wrap the existing web app so it can ship to the
  App Store and Play Store; build flow and store-submission checklist live in `docs/mobile.md`.
- Inside the mobile apps, the notification settings device toggle registers a native push device
  token with the backend (capture-only groundwork — reminder delivery to native devices ships
  with the APNs/FCM sender).
- Feature-flagged, server-to-server Sprout integration for corpus-grounded plant-care answers,
  with HMAC authentication, minimized household context, nickname/contact redaction, citation
  persistence, and a temporary fallback to the existing assistant.
- Independent application-domain and Route 53 hosted-zone configuration, allowing an app
  subdomain without treating it as its own hosted zone or automatically creating a `www` alias.
- A deterministic vector-first brand pipeline that regenerates and verifies every web, PWA,
  social, iOS, and Android image derivative, including Android 13 monochrome launcher support.

### Changed

- Billing inside the mobile apps is read-only for store payment compliance: plan checkout and
  subscription-management actions stay web-only, with a neutral notice shown in the apps.
- The API's CORS allowlist now also accepts the mobile shells' origins, and the layout respects
  device safe areas (notch, status bar, home indicator) on edge-to-edge screens.
- The interface now uses one greenhouse identity across navigation, plant placeholders, empty
  states, launch screens, app icons, social previews, and native shells, replacing the remaining
  Capacitor template artwork and inconsistent legacy marks.
- Public, authentication, onboarding, dashboard, and plant surfaces now share a brighter
  greenhouse-glass visual system with stronger mobile navigation, contrast, typography, and
  accessible decorative semantics.
- The public OpenAPI contract now documents the implemented, opt-in `write:tasks` complete and
  snooze endpoints instead of incorrectly describing v1 as read-only.

### Fixed

- Notification artwork now resolves from the shipped brand path, and the stacked BrandMark
  variant no longer points to a missing file.

## [0.15.4] - 2026-07-11

### Fixed

- The edit-plant species test now waits for observable remote lookup results instead of racing a fixed delay during release builds.

## [0.15.3] - 2026-07-11

### Added

- Plants can be archived without losing tasks, photos, care history, or propagation lineage, then restored through the cap-safe lifecycle flow.
- Archive and restore transitions now appear in the household activity story and emit a lifecycle analytics event.

### Changed

- Plant removal now leads with the reversible archive action, past-plant cards show their lifecycle state, and inactive care schedules render as paused and read-only.

## [0.15.2] - 2026-07-11

### Added

- Plant name suggestions now recognize 14 plant families from common and botanical species names, tailor every personality style to the match, and show localized species context in the name nursery.

## [0.15.1] - 2026-07-11

### Added

- Public pages now publish route-specific Open Graph, Twitter, canonical, robots, breadcrumb, and structured application metadata for stronger search and link previews.
- Stripe Tax can be enabled explicitly after registrations and product tax codes are configured, with deployment wiring and operator documentation included.

### Fixed

- Checkout attempts now carry household-scoped idempotency keys, preventing duplicate Stripe sessions during transport retries.
- Delayed lifetime payments grant access only after Stripe confirms payment, and replacing an existing subscription retries safely if cancellation is temporarily unavailable instead of risking continued billing.

## [0.15.0] - 2026-07-11

### Fixed

- The pricing billing-interval toggle overflowed a 320px viewport on the landing page (WCAG 1.4.10), surfaced by the new reflow spec. (The page-header action-row reflow fix originally on this branch was superseded by the broader mobile-first rework in 0.14.1.)

### Added

- A playful “Name Nursery” when adding plants, with punny, distinguished, chaotic, sweet, and species-aware suggestions; preview-and-reroll controls; and localized English and Spanish interface copy.
- Playwright a11y specs closing the A11Y-07/08/09 audit gaps: keyboard-only path (login → skip link → complete a due task, with a visible-focus-ring assertion), `prefers-reduced-motion` behavior (both the `motion-safe:` variant and the global freeze rule), and 320×256 reflow across public + authenticated routes.
- Backend tests pinning the structured-logging contract (OBS-09/10/12): every pino record is one `jq`-parseable NDJSON line with `service`/`env`/label-`level`/`msg`, `withRequest` binds `requestId`/`userId`/`householdId`/`traceId` onto child records, and `loggingMiddleware` correlates the parsed X-Ray root id from `_X_AMZN_TRACE_ID` into request-scoped logs. `createLogger()` factory extracted so tests exercise the real serialization path.
- `.github/workflows/e2e-crossbrowser.yml` — weekly (plus on-demand `workflow_dispatch`) run of the full Playwright e2e + a11y suite on firefox and webkit, closing the QM-03 compatibility gap (the per-PR gate stays chromium-only).

## [0.14.2] - 2026-07-10

### Fixed

- SMS verification now returns a clear service-unavailable response when delivery is disabled or rejected instead of falsely reporting that a code was sent.
- Failed verification deliveries remove their unusable pending code, and SMS dry-run logs no longer expose phone numbers or one-time codes.
- Wired the root Terraform SMS gate through to the API module so production configuration can enable delivery after AWS approves SMS production access and origination registration.

## [0.14.1] - 2026-07-10

### Fixed

- Completed tasks now remain visibly completed while server state converges, with the action protected against duplicate submissions.
- Settings deep links now open the requested section, including `/settings/billing`, and tab navigation works with arrow, Home, and End keys.
- Failed plant-photo uploads can retry the same file, and clipboard actions now report failures instead of silently claiming success.
- Removed mobile overflow and cramped controls across task, plant, household, settings, chat, dialog, and toast interfaces, including the 320 px viewport.

### Changed

- Reworked frontend layouts mobile-first with consistent full-width actions, safe-area handling, minimum touch targets, responsive dialogs, and accessible status and error announcements.
- Expanded browser coverage across Chromium, Firefox, and WebKit, responsive viewport states, authenticated routes, dialogs, keyboard interactions, and WCAG scans.

## [0.14.0] - 2026-07-10

### Fixed

- Completing a task now updates the UI immediately and can no longer be visually undone by an eventually consistent list refresh.
- Downscale photos client-side before the "Identify from photo" upload, closing the iPhone leaf-health upload size-mismatch class of bugs.

### Added

- New plants can automatically receive a visible, editable care-task bundle based on their species, with an opt-out before saving.
- README `## Standards conformance` table declaring applicability/state for all 11 vendored standards (DOC-11/12/13).
- `docs/RESPONSIBLE-TECH-AUDITS.md`: ASVS level, RTF §A–F applicability, SEC-40 §F declarations, and the dated AI-EVALUATION-STANDARD waiver (AIEV-01).
- `evals/` — starter AI-evaluation harness for the Bedrock plant-care chat: a corpus-grounded benchmark set, a citation/grounding guard with unit tests, and a committed `eval-baseline.json` wired into a new CI job (AIEV-02, AIEV-12, AIEV-26).
- `model-card.md`, `docs/audits/ai-risk-register.md`, `docs/audits/eu-ai-act-classification.md` (RTF-05/09/12, AIEV-22).
- `.github/CODEOWNERS`, `.nvmrc`, ADR-0005 (npm-workspaces monorepo), ADR-0006 (standards applicability declarations).
- `npm run verify` — chains format:check → lint → typecheck → test → audit gate → bare-marker grep, mirroring CI stages 1–5 (CICD-27).

### Changed

- CI: Node 20 → 22 (LTS) across all three workflows + `.nvmrc` + `engines.node`.
- CI: `gitleaks` pinned version 8.21.2 → 8.30.1.
- CI: Lighthouse gate no longer skippable via a human-applied `skip-lighthouse` PR label — it now runs automatically based on whether the diff touches `frontend/**`, closing the OBS-23/24/25 + A11Y-02 bypass.
- `cd-staging.yml`: removed `continue-on-error: true` from the staging E2E step so a real failure is no longer silenced.
- All three `package.json` versions bumped from the stale `0.1.0` to the actual shipped version, `0.13.1`, matching the `v0.13.1` git tag (REL-02/REL-03).
- `docs/security.md` A06 and `docs/accessibility.md` corrected to stop overstating current enforcement (Renovate/Dependabot are configured, not "recommended next step"; the axe e2e gate enforces WCAG AA, not an AAA slice).

### Security

- Added a `gitleaks protect --staged` pre-commit hook (Gate 1) alongside the existing CI gitleaks run (Gate 2).
- Public-API keys are now hashed with scrypt (memory-hard) instead of unsalted SHA-256 for the `GSI3` lookup index. The hash stays deterministic (a fixed application salt) so lookup remains a single point read; a per-hash random salt was ruled out because it would break lookup-by-key. Closes CodeQL `js/insufficient-password-hash`. **Breaking for the public API:** any API key issued before this change no longer resolves and must be re-created under Settings → API keys (pre-launch; no plaintext is stored, so old hashes cannot be migrated).
- The post-deploy smoke test now derives its throwaway account email from `crypto.randomUUID()` rather than `Math.random()`, so a mid-run account name is no longer predictable/squattable. Closes CodeQL `js/insecure-randomness`.

## [0.13.1] - 2026-07-05

### Fixed

- Photo-upload size mismatch affecting iPhone leaf-health uploads, plus five other deferred bugs found in the same sweep (#174).

## [0.13.0] - 2026-07-05

Tag cut prior to this changelog's introduction — see `git log v0.12.3..v0.13.0` for the full commit list.

## [0.12.3] - 2026-07-05

### Fixed

- Geocode space-separated "city country/state" climate queries (#172).

## [0.12.2] - 2026-07-04

### Fixed

- Swept the Perenual integration for the remaining missing-data-reported-as-a-false-answer bugs (#171).

## [0.12.1] - 2026-07-04

### Fixed

- Stop claiming "no watering needed" when Perenual species data is simply missing (#170).

## [0.12.0] - 2026-07-04

### Added

- Unified the whole app on the garden-journal design system (#168).

### Fixed

- Removed members are locked out only on member-scoped routes, plant reactivation is cap-checked with stale seedling member counts corrected, and "asparagus fern" no longer gets a false non-toxic verdict (#163, #164, #165).

### Changed

- Landed 8 verified major dependency upgrades (Vite 8 among them); the Tailwind 4 and Express 5 bumps were held and reverted to keep `npm ci` green on main (#167, #169).
- Lambdas moved to arm64 and a bare-marker CI gate was added (#166).

## [0.11.1] - 2026-06-21

### Added

- Vendored the portfolio standards into `docs/standards/` and hardened the CI workflows (#137).

### Fixed

- Dead-domain canonicals/sitemap corrected and repo findability metadata enriched (#138).

## [0.11.0] - 2026-06-21

### Added

- Chat turn idempotency and atomic budget reservation (#136).

## [0.10.0] - 2026-06-21

### Fixed

- Chat billing records partial usage on failure, persists tool pairs atomically, and aborts abandoned streams (#135).
- The last-admin guard is atomic against concurrent demote/remove, and admin UI is gated on the active household's role rather than the claim default (#130, #131).
- Confirm-email routes to sign-in and preserves the invite redirect (#134).
- The weekly digest claims its send slot only after a real send (#132).

## [0.9.0] - 2026-06-21

### Fixed

- A reminder is counted delivered only on a real send (#124).
- Tokens refresh after joining a household so the new household claim applies (#129).
- Chat messages are ordered by an atomic per-conversation sequence (#128).
- Billing resolves the plan from the live price and gates conversion on dedup (#125).

## [0.8.0] - 2026-06-21

### Added

- Annual plans (Garden $39.99/yr, Greenhouse $79.99/yr) and a one-time lifetime Garden plan, with server-confirmed `subscription_activated` analytics carrying a household group key (#109, #112, #113, #116).
- An honest notice when a species has no care data (#110).

### Security

- Hardened the mail forwarder, rate-limited the chat stream, tightened IAM/PITR/MFA, and patched the js-yaml DoS advisory via an npm override (#108, #118).

## [0.7.0] - 2026-06-17

### Added

- No-account, time-boxed sitter links so a plant sitter can check off tasks (#100).
- A free pet-safe plant checker page, a shareable cutting card, and six new care guides plus two blog posts (#96, #99, #101).
- Welcome email and first-plant activation polish (#102).

### Fixed

- Per-function, DynamoDB, and api-5xx alarms treat missing data as not-breaching (#94).

## [0.6.0] - 2026-06-16

### Added

- The free plan now covers the whole household, up to 6 members (#93).
- A heads-up when adding a plant that's toxic to pets (#91).
- Warmer reminder copy and a welcome for solo plant-keepers (#92).

## [0.5.0] - 2026-06-16

### Fixed

- Code-review remediations across backend, frontend, and infrastructure: DND reminders, activity pagination, assignee validation, overdue scoping, gated prod apply, deploy-role deny, and more (#87, #88, #90).

### Changed

- React 18 → 19 (#86).

## [0.4.0] - 2026-06-16

### Added

- The landing page now sells the full range of personas and capabilities (#82).

### Fixed

- The differentiators band uses a real list, not a definition list (#85).

### Changed

- Repo prepped for public release; Dependabot alerts cleared for vitest, vite, esbuild, and uuid (#83).

## [0.3.0] - 2026-06-12

### Added

- Frontend design overhaul: asymmetric hero, botanical icons, humanized copy, responsive fixes, de-genericized UI (#63, #65).

### Fixed

- CD captures the published Lambda versions for rollback instead of the `latest` alias (#60).

## [0.2.0] - 2026-06-11

First tagged release: the initial React + Lambda/DynamoDB/Cognito app plus the hardening sweep that made it deployable — CI/CD OIDC deploys with archived-zip rollback, blocking gitleaks + Semgrep + Dependabot, DLQs and audit alarms, incident/runbook/compliance docs, plant lifecycle states, and ELv2 licensing with inbound mail forwarding (see `git log v0.2.0` for the full list).
