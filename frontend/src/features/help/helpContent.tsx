import { ReactNode } from 'react';
import { Link } from 'react-router';
import { WEB_SALES_PAUSED } from '@/config/commercialStatus';

/**
 * Said once in each answer about buying, at the point where buying comes up, so
 * the question is still answered first. On the website only (their section is
 * `webOnly`). The same first sentence as the notice on the pricing page.
 */
const WEB_SALES_PAUSED_LINE = WEB_SALES_PAUSED
  ? 'New paid plans, gifts and identification packs are not sold on the website right now. '
  : '';

/** The second half is left out while no pack is sold: the same answer says so. */
const GARDEN_HAS_NO_IDENTIFICATIONS = `Plant identification is not part of the Garden plan${
  WEB_SALES_PAUSED
    ? ''
    : ': it is sold separately as a pack (see the identification question above)'
}.`;

/**
 * Help content, hand-written and hand-verified against the shipped product.
 *
 * Rules for editing this file, in order of importance:
 *
 * 1. Every answer must be true of what is deployed. If you are not sure how
 *    something behaves, read the code; if the code does not settle it, leave
 *    the answer out. An overselling help page turns a confused user into an
 *    angry one, which is worse than no page at all.
 * 2. `text` is a plain-text rendering of `a`, and it must SAY THE SAME THING.
 *    It feeds both the search filter and the FAQPage structured data that
 *    HelpTopicPage publishes, so a `text` that drifts from `a` publishes a
 *    wrong answer to search engines under a right-looking question.
 * 3. `id` is a URL fragment that ships in support replies and search results.
 *    Adding is free; renaming breaks other people's links.
 *
 * Deliberately NOT documented here, and why:
 *
 * - Trial state in Settings. Subscriptions really are created with a trial
 *   (`checkoutTrialFor` in backend/src/models/checkoutTrial.ts: 14 days, or
 *   the rest of a running no-card trial), so the
 *   trial itself is safe to describe. How it is *displayed* is not: on main,
 *   `checkout.session.completed` writes a hardcoded `status: 'active'` for a
 *   subscription whose real status is `trialing`, and whichever Stripe event
 *   lands last wins. The branch `fix/trial-status-from-stripe` changes this.
 *   Until it lands, no answer here promises what the plan card will say during
 *   a trial, or that a trial-end date is shown.
 * - Native push notifications, below. (The calendar feed used to be listed
 *   here, on the grounds that `GET /me/calendar.ics` sits behind the Cognito
 *   authorizer and the Settings URL carries no credential. That is stale:
 *   `GET /calendar/{token}/family-greenhouse.ics` is a working public token
 *   feed with no plan gate, and `whats-free` already advertises it.)
 * - Native push notifications. Device tokens are captured but nothing sends to
 *   them, and the settings UI hides the controls on purpose.
 */

export const SUPPORT_EMAIL = 'support@familygreenhouse.net';

export interface HelpArticle {
  /** Stable URL fragment. Never rename one that has shipped. */
  id: string;
  q: string;
  a: ReactNode;
  /** Plain-text twin of `a`. Feeds search and the FAQPage JSON-LD. */
  text: string;
  /**
   * The answer inside the iOS/Android shells, when the website's names a price
   * or a place to buy (Guideline 3.1.1). `webOnly` hides a whole section; this
   * keeps a question the app can still answer.
   */
  inApp?: Pick<HelpArticle, 'a' | 'text'>;
}

export interface HelpSection {
  id: string;
  title: string;
  description: string;
  /**
   * SERP copy for `/help/<id>`, kept separate from `title`/`description`
   * because those two have on-page jobs: `title` is the H1 AND the sidebar
   * nav label, `description` is the PageIntro lede. Optimised for the nav
   * they read as labels ("Your data", "Tasks and streaks") — strings nobody
   * types into a search box — and the ledes run 41-74 characters, well under
   * the ~110 floor, so Google discarded them and synthesised its own snippet
   * on all nine pages.
   *
   * Same split `careGuides.ts` already uses for the same reason. Both fall
   * back to title/description when absent.
   */
  metaTitle?: string;
  metaDescription?: string;
  articles: HelpArticle[];
  /**
   * Hidden inside the iOS/Android shells. The store builds neither sell plans
   * nor link out to a payment flow, so purchase instructions there are an
   * answer to a question the app cannot act on.
   */
  webOnly?: boolean;
}

export const HELP_SECTIONS: HelpSection[] = [
  {
    id: 'getting-started',
    title: 'Getting started',
    description: 'Your first plant, and what the app does with it.',
    metaTitle: 'How to Add Your First Plant — Family Greenhouse',
    metaDescription:
      'Add your first plant, understand the care tasks Family Greenhouse creates for it automatically, and what happens when a species has no guide.',
    articles: [
      {
        id: 'add-first-plant',
        q: 'How do I add my first plant?',
        a: (
          <>
            <p>
              Open <strong>Plants</strong> and choose <strong>Add plant</strong>. Give it a name,
              start typing a species to pick one from the suggestions, and optionally add a photo
              and a space (&ldquo;kitchen window&rdquo;).
            </p>
            <p>
              Picking a species from the suggestion list is the step that matters. It is what wires
              up the care guide, the pet-toxicity note, and a suggested care schedule. A species you
              type freehand saves perfectly well, but it stays just a label.
            </p>
          </>
        ),
        text: 'Open Plants and choose Add plant. Give it a name, start typing a species to pick one from the suggestions, and optionally add a photo and a space such as kitchen window. Picking a species from the suggestion list is the step that matters: it is what wires up the care guide, the pet-toxicity note, and a suggested care schedule. A species you type freehand saves fine but stays just a label.',
      },
      {
        id: 'auto-care-tasks',
        q: 'Why did (or didn’t) my new plant get care tasks automatically?',
        a: (
          <>
            <p>
              When you add a plant with <strong>Add suggested care tasks</strong> ticked and a
              recognized species, we set up a routine for you:
            </p>
            <ul>
              <li>
                If the species matches one of our curated care bundles (tropical houseplant,
                succulent or cactus, and so on), you get that whole bundle — typically watering,
                fertilizing and pruning on sensible intervals.
              </li>
              <li>
                If it doesn&rsquo;t match a bundle but our species data has a watering cadence, you
                get a single watering task on that cadence.
              </li>
              <li>
                Freehand species text still counts: the bundles are matched on the words you typed,
                so &ldquo;monstera&rdquo; or &ldquo;cactus&rdquo; picks one up even if you never
                chose a species from the list.
              </li>
              <li>
                If the text matches no bundle and the species data has no watering cadence, you get
                nothing automatically — we would rather leave it to you than invent a schedule.
              </li>
            </ul>
            <p>
              You can always add tasks by hand from the plant&rsquo;s page — nothing here is
              required.
            </p>
          </>
        ),
        text: 'When you add a plant with Add suggested care tasks ticked and a recognized species, we set up a routine. If the species matches one of our curated care bundles such as tropical houseplant or succulent and cactus, you get that whole bundle, typically watering, fertilizing and pruning. If it does not match a bundle but our species data has a watering cadence, you get a single watering task on that cadence. Freehand species text still counts: the bundles are matched on the words you typed, so monstera or cactus picks one up even if you never chose a species from the list. If the text matches no bundle and the species data has no watering cadence, you get nothing automatically. You can always add tasks by hand from the plant page.',
      },
      {
        id: 'no-care-guide',
        q: 'Why does my plant have no care guide?',
        a: (
          <>
            <p>
              Care guides come from an external species database, and they only appear for plants
              saved with a species we recognized — that is, one you picked from the autocomplete
              rather than typed freehand.
            </p>
            <p>
              To fix it, edit the plant and re-pick the species from the suggestion list. If the
              species genuinely isn&rsquo;t in the database, there is no guide to show, and we
              won&rsquo;t invent one.
            </p>
          </>
        ),
        text: 'Care guides come from an external species database and only appear for plants saved with a species we recognized, meaning one picked from the autocomplete rather than typed freehand. To fix it, edit the plant and re-pick the species from the suggestion list. If the species is not in the database there is no guide to show, and we will not invent one.',
      },
      {
        id: 'search-shortcut',
        q: 'Is there a keyboard shortcut for search?',
        a: (
          <p>
            Inside the app, press <kbd>⌘K</kbd> on a Mac or <kbd>Ctrl</kbd>+<kbd>K</kbd> elsewhere.
            It searches your plants (by name, species and location) and your tasks (by plant name,
            task type and notes), showing up to eight of each. Press Enter on a result to jump to
            it.
          </p>
        ),
        text: 'Inside the app, press Command-K on a Mac or Ctrl-K elsewhere. It searches your plants by name, species and location, and your tasks by plant name, task type and notes, showing up to eight of each. Press Enter on a result to jump to it.',
      },
    ],
  },

  {
    id: 'plants',
    title: 'Plants and photos',
    description: 'Photos, limits, importing, and what happens when a plant dies.',
    metaTitle: 'Plant Photos, Limits & Importing — Family Greenhouse',
    metaDescription:
      'Photo requirements and size limits, how many plants your plan allows, importing an existing collection, and what to do when a plant dies.',
    articles: [
      {
        id: 'photo-requirements',
        q: 'What photo formats and sizes can I upload?',
        a: (
          <p>
            JPEG, PNG or WebP, up to 5 MB — and the app shrinks large photos in your browser before
            uploading, so most phone photos are fine as they come. If an upload is interrupted, the
            plant is still saved and no broken image is attached; retry from the plant&rsquo;s page.
          </p>
        ),
        text: 'JPEG, PNG or WebP, up to 5 MB. The app shrinks large photos in your browser before uploading, so most phone photos are fine as they come. If an upload is interrupted the plant is still saved and no broken image is attached; retry from the plant page.',
      },
      {
        id: 'plant-limit',
        q: 'I’ve hit my plant limit. What now?',
        a: (
          <>
            <p>
              The cap counts <em>active</em> plants only. Plants you have archived, or marked as
              died or given away, do not count against it — so archiving a plant you are no longer
              caring for frees a slot immediately, and keeps all of its history.
            </p>
            <p>
              The caps are 8 plants on the free Seedling plan, 200 on Garden and 5,000 on
              Greenhouse. Nothing is ever deleted for being over a cap; you just can&rsquo;t add
              more until you are back under it. A household that was already above a cap when it
              changed keeps every plant it has, and a household created before October 24, 2026
              keeps the earlier free cap of 20 plants.
            </p>
          </>
        ),
        text: 'The cap counts active plants only. Plants you have archived, or marked as died or given away, do not count against it, so archiving a plant you are no longer caring for frees a slot immediately and keeps all of its history. The caps are 8 plants on the free Seedling plan, 200 on Garden and 5,000 on Greenhouse. Nothing is ever deleted for being over a cap; you just cannot add more until you are back under it. A household that was already above a cap when it changed keeps every plant it has, and a household created before October 24, 2026 keeps the earlier free cap of 20 plants.',
      },
      {
        id: 'plant-died',
        q: 'One of my plants died. Should I delete it?',
        a: (
          <>
            <p>Probably not. A plant can be in one of four states:</p>
            <ul>
              <li>
                <strong>Active</strong> — being cared for.
              </li>
              <li>
                <strong>Archived</strong> — a neutral, reversible &ldquo;not right now&rdquo;.
              </li>
              <li>
                <strong>Died</strong> or <strong>given away</strong> — a recorded outcome.
              </li>
            </ul>
            <p>
              All three non-active states drop the plant out of your default list, out of your plan
              limit, and out of the reminder scan — so you stop being nagged about it — while
              keeping its photos and care history. Deleting is meant for genuine mistakes: the plant
              and its history go to the trash for 30 days, and after that they are gone.
            </p>
          </>
        ),
        text: 'Probably not. A plant can be active (being cared for), archived (a neutral, reversible not-right-now), or marked died or given away as a recorded outcome. All three non-active states drop the plant out of your default list, out of your plan limit, and out of the reminder scan, so you stop being nagged about it, while keeping its photos and care history. Deleting is meant for genuine mistakes: the plant and its history go to the trash for 30 days, and after that they are gone.',
      },
      {
        id: 'restore-deleted-plant',
        q: 'I deleted a plant by mistake. Can I get it back?',
        a: (
          <p>
            Yes, for 30 days. Deleting a plant or a task moves it to the household&rsquo;s trash
            rather than erasing it, and anyone in the household can open <em>Settings → Trash</em>{' '}
            and choose <strong>Restore</strong>. A plant comes back with its tasks, photos, care
            history, printed tag and share link. There is also an <strong>Undo</strong> on the
            message you see right after deleting. While something is in the trash it is hidden
            everywhere: lists, reminders, the calendar feed, sitter and wall-display links, and
            exports. A restored active plant counts toward your plan&rsquo;s plant limit again, so a
            household at its limit has to make room first. After 30 days, or if someone chooses{' '}
            <strong>Delete now</strong>, it is deleted permanently.
          </p>
        ),
        text: 'Yes, for 30 days. Deleting a plant or a task moves it to the household trash rather than erasing it, and anyone in the household can open Settings then Trash and choose Restore. A plant comes back with its tasks, photos, care history, printed tag and share link. There is also an Undo on the message you see right after deleting. While something is in the trash it is hidden everywhere: lists, reminders, the calendar feed, sitter and wall-display links, and exports. A restored active plant counts toward your plan plant limit again, so a household at its limit has to make room first. After 30 days, or if someone chooses Delete now, it is deleted permanently.',
      },
      {
        id: 'import-plants',
        q: 'Can I import a lot of plants at once?',
        a: (
          <>
            <p>
              Yes — <em>Settings → Account</em> has{' '}
              <strong>Import plants from a CSV or JSON file</strong>, which takes up to 100 plants
              per import with up to 10 care tasks each. A spreadsheet with its own column names
              works too: you match its columns (name, species, location, notes, tags, days between
              waterings) before anything is imported, and any column left unmatched is listed rather
              than dropped silently.
            </p>
            <p>
              The preview shows how many more plants your plan has room for, and rows past that are
              marked and not sent. If the limit is still reached part-way through, the rows already
              created are kept and the rest are reported as skipped. Planta, Greg and Vera do not
              document any way to export your plants to a file, so there is no direct import from
              them.
            </p>
          </>
        ),
        text: 'Yes. Settings then Account has Import plants from a CSV or JSON file, which takes up to 100 plants per import with up to 10 care tasks each. A spreadsheet with its own column names works too: you match its columns (name, species, location, notes, tags, days between waterings) before anything is imported, and any column left unmatched is listed rather than dropped silently. The preview shows how many more plants your plan has room for, and rows past that are marked and not sent. If the limit is still reached part-way through, the rows already created are kept and the rest are reported as skipped. Planta, Greg and Vera do not document any way to export your plants to a file, so there is no direct import from them.',
      },
      {
        id: 'identify-photo',
        q: 'How does identifying a plant from a photo work, and is it limited?',
        a: (
          <>
            <p>
              On the Add plant screen, <strong>Identify from photo</strong> sends one photo to an
              external identification service and offers up to five suggestions with a confidence
              percentage. Accepting one fills in the species field for you.
            </p>
            <p>
              Identification is sold as a 20-identification pack for $1.99; it is not included in
              Garden. A pack is a one-time purchase by a household admin from Settings → Billing,
              its credits last 12 months and are drawn on once any monthly allowance is spent, and
              nothing renews on its own.
            </p>
            <p>
              Seedling and Greenhouse include a monthly allowance, metered per household, per
              calendar month, which resets on the 1st:{' '}
              <strong>1 identification on Seedling, 100 on Greenhouse</strong>. Garden has no
              monthly allowance, so nothing resets there. The app does not show a running count, so
              the first you&rsquo;ll hear of the limit is a message when you reach it. An attempt is
              counted even if the service then fails, so a timeout can still use one.
            </p>
            <p>
              If the feature isn&rsquo;t configured on the server you&rsquo;ll see &ldquo;Photo
              identification is unavailable right now&rdquo; and can still type the species in
              yourself.
            </p>
          </>
        ),
        inApp: {
          a: (
            <>
              <p>
                On the Add plant screen, <strong>Identify from photo</strong> sends one photo to an
                external identification service and offers up to five suggestions with a confidence
                percentage. Accepting one fills in the species field for you.
              </p>
              <p>
                Plant identification isn&rsquo;t included in Garden. Seedling and Greenhouse include
                a monthly allowance, metered per household, per calendar month, which resets on the
                1st: <strong>1 identification on Seedling, 100 on Greenhouse</strong>.
                Identification credits a household already holds are drawn on once any monthly
                allowance is spent. An attempt is counted even if the service then fails, so a
                timeout can still use one.
              </p>
              <p>You can always type the species in yourself.</p>
            </>
          ),
          text: "On the Add plant screen, Identify from photo sends one photo to an external identification service and offers up to five suggestions with a confidence percentage. Accepting one fills in the species field. Plant identification isn't included in Garden. Seedling and Greenhouse include a monthly allowance, metered per household, per calendar month, which resets on the 1st: 1 identification on Seedling, 100 on Greenhouse. Identification credits a household already holds are drawn on once any monthly allowance is spent. An attempt is counted even if the service then fails, so a timeout can still use one. You can always type the species in yourself.",
        },
        text: 'On the Add plant screen, Identify from photo sends one photo to an external identification service and offers up to five suggestions with a confidence percentage. Accepting one fills in the species field. Identification is sold as a 20-identification pack for $1.99; it is not included in Garden. A pack is a one-time purchase by a household admin from Settings then Billing, its credits last 12 months and are drawn on once any monthly allowance is spent, and nothing renews on its own. Seedling and Greenhouse include a monthly allowance, metered per household, per calendar month, which resets on the 1st: 1 identification on Seedling, 100 on Greenhouse. Garden has no monthly allowance, so nothing resets there. The app does not show a running count, so the first you will hear of the limit is a message when you reach it. An attempt is counted even if the service then fails, so a timeout can still use one. If the feature is not configured on the server you will see Photo identification is unavailable right now and can still type the species yourself.',
      },
      {
        id: 'leaf-health',
        q: 'What is the leaf health check — and is it a diagnosis?',
        a: (
          <>
            <p>
              <strong>No, it is not a diagnosis, and you should not treat it as one.</strong> It is
              a cosmetic visual check: you photograph one leaf, and an AI model reports what is
              visible in that single photo — yellowing, browning edges, wilting, spots, visible
              pests — as &ldquo;looking healthy&rdquo;, &ldquo;worth monitoring&rdquo; or
              &ldquo;needs attention&rdquo;. It does not identify diseases and cannot see roots,
              soil, or anything outside the frame. Every result carries its own disclaimer saying
              so.
            </p>
            <p>
              It is available on every plan, including free, and requires a household. It is capped
              per household per calendar month, resetting on the 1st: 100 checks on Garden, 200 on
              Greenhouse, 20 on the free Seedling plan. Running a check adds an entry to your
              household&rsquo;s activity feed, so other members can see that you ran one and what
              the verdict was.
            </p>
            <p>
              If the server can&rsquo;t reach the model you are told so — the check fails with
              &ldquo;temporarily unavailable&rdquo; and nothing is analyzed. On a demo or preview
              server you instead get a clearly-labeled demo result that says &ldquo;Demo
              result&rdquo; on the card. Don&rsquo;t act on that. Either way, you never get an
              assessment the model did not actually make.
            </p>
          </>
        ),
        text: 'No, it is not a diagnosis and you should not treat it as one. It is a cosmetic visual check: you photograph one leaf and an AI model reports what is visible in that single photo, such as yellowing, browning edges, wilting, spots or visible pests, as looking healthy, worth monitoring, or needs attention. It does not identify diseases and cannot see roots, soil, or anything outside the frame. Every result carries its own disclaimer saying so. It is available on every plan including free and requires a household. It is capped per household per calendar month, resetting on the 1st: 100 checks on Garden, 200 on Greenhouse, 20 on the free Seedling plan. Running a check adds an entry to your household activity feed, so other members can see that you ran one and what the verdict was. If the server cannot reach the model the check fails with "temporarily unavailable" and nothing is analyzed; on a demo or preview server you instead get a clearly labeled demo result, which you should not act on. Either way you never get an assessment the model did not actually make.',
      },
    ],
  },

  {
    id: 'tasks',
    title: 'Tasks and streaks',
    description: 'Completing, snoozing, and what the streak number really means.',
    metaTitle: 'Care Tasks, Snoozing & Streaks — Family Greenhouse',
    metaDescription:
      'How marking a task done differs from snoozing it, what the streak number actually counts, and how to pause tasks while you are away.',
    articles: [
      {
        id: 'done-vs-snooze',
        q: 'What’s the difference between Done and Snooze?',
        a: (
          <>
            <p>
              <strong>Done</strong> records that you actually did it. It writes a completion to the
              plant&rsquo;s history and moves the next due date to today plus the task&rsquo;s
              frequency.
            </p>
            <p>
              <strong>Snooze</strong> just moves the due date without recording that anything was
              done. The options are 1 day, 3 days, 1 week, or <em>Skip cycle</em>, which pushes it
              by one full frequency. Snoozing an already-overdue task counts from today, not from
              the old due date, so it doesn&rsquo;t land back in the past.
            </p>
          </>
        ),
        text: 'Done records that you actually did it: it writes a completion to the plant history and moves the next due date to today plus the task frequency. Snooze just moves the due date without recording that anything was done. The options are 1 day, 3 days, 1 week, or Skip cycle, which pushes it by one full frequency. Snoozing an already-overdue task counts from today, not from the old due date, so it does not land back in the past.',
      },
      {
        id: 'streaks',
        q: 'How do streaks work, and why does mine show a “+”?',
        a: (
          <>
            <p>
              A streak counts consecutive completions where the gap to the previous completion
              stayed within about 1.5× the task&rsquo;s frequency. It is a measure of{' '}
              <em>regularity</em>, not punctuality — if you water every nine days on a seven-day
              task, that is a streak, even though every one of those waterings was late.
            </p>
            <p>
              The plus matters. Streaks are counted from the last 10 logged completions for the
              whole plant, shared across all of that plant&rsquo;s tasks. When an unbroken run uses
              up every row we can see, we show &ldquo;10+&rdquo; rather than &ldquo;10&rdquo;,
              because older care is over the horizon and we won&rsquo;t report a ceiling as if it
              were a measurement. The same 10-completion window applies to the care report card on
              the plant page.
            </p>
          </>
        ),
        text: 'A streak counts consecutive completions where the gap to the previous completion stayed within about 1.5 times the task frequency. It is a measure of regularity, not punctuality: if you water every nine days on a seven-day task, that is a streak even though every watering was late. Streaks are counted from the last 10 logged completions for the whole plant, shared across all of that plant tasks. When an unbroken run uses up every row we can see, we show 10+ rather than 10, because older care is over the horizon and we will not report a ceiling as if it were a measurement. The same 10-completion window applies to the care report card on the plant page.',
      },
      {
        id: 'vacation',
        q: 'I’m going away. How do I stop the reminders?',
        a: (
          <p>
            Set a vacation window for yourself. While it is active you get no reminders at all, and
            your assigned tasks route to whoever you nominated as cover. If you didn&rsquo;t
            nominate anyone — or your cover is away too, or has left the household — those tasks
            roll up into everyone&rsquo;s reminder instead, so they don&rsquo;t quietly go
            unwatered.
          </p>
        ),
        text: 'Set a vacation window for yourself. While it is active you get no reminders at all, and your assigned tasks route to whoever you nominated as cover. If you did not nominate anyone, or your cover is away too or has left the household, those tasks roll up into everyone reminder instead, so they do not quietly go unwatered.',
      },
    ],
  },

  {
    id: 'reminders',
    title: 'Reminders and notifications',
    description: 'Why a reminder did or didn’t arrive, and how to turn things off.',
    metaTitle: 'Why Didn’t My Plant Reminder Arrive? — Family Greenhouse',
    metaDescription:
      'Fix missing watering reminders: browser notification permissions, quiet hours and time zones, the weekly digest, and how to turn emails off.',
    articles: [
      {
        id: 'no-reminder',
        q: 'Why didn’t my reminder arrive?',
        a: (
          <>
            <p>Working from the most common cause down:</p>
            <ul>
              <li>
                <strong>Nothing was due.</strong> We remind you about a task on the day it is due
                and on each day it stays overdue, never the day before, and only for active plants.
                &ldquo;The day&rdquo; is in the time zone saved with your notification settings.
              </li>
              <li>
                <strong>You already got one today.</strong> There is at most one reminder per
                person, per household, per channel, per day — and it bundles every due task together
                rather than pinging per plant.
              </li>
              <li>
                <strong>The channel is off.</strong> In <em>Settings → Notifications</em>, email is
                on by default; browser notifications are off until you turn them on and grant
                permission.
              </li>
              <li>
                <strong>It isn&rsquo;t time yet.</strong> The day&rsquo;s reminder goes out when
                your quiet hours end, or at 8:00 if you haven&rsquo;t set any. Nothing is sent
                during quiet hours on any channel, browser notifications included; nothing is lost,
                either — it arrives once the window lifts.
              </li>
              <li>
                <strong>You&rsquo;re on vacation.</strong> An active vacation window suppresses all
                of your reminders.
              </li>
              <li>
                <strong>Browser notifications need more than a tick.</strong> See{' '}
                <Link to="/help/reminders#browser-notifications">the browser question below</Link>.
              </li>
            </ul>
            <p>
              We check hourly, so a reminder due to go out at 8:00 can arrive a little after it.
            </p>
          </>
        ),
        text: 'Working from the most common cause down. Nothing was due: we remind you about a task on the day it is due and on each day it stays overdue, never the day before, and only for active plants. The day is in the time zone saved with your notification settings. You already got one today: there is at most one reminder per person, per household, per channel, per day, and it bundles every due task together rather than pinging per plant. The channel is off: in Settings then Notifications, email is on by default and browser notifications are off until you turn them on and grant permission. It is not time yet: the day’s reminder goes out when your quiet hours end, or at 8:00 if you have not set any. Nothing is sent during quiet hours on any channel, browser notifications included, and nothing is lost either; it arrives once the window lifts. An active vacation window suppresses all of your reminders. Browser notifications need more than a tick. We check hourly, so a reminder due to go out at 8:00 can arrive a little after it.',
      },
      {
        id: 'browser-notifications',
        q: 'I turned on browser notifications but nothing pops up.',
        a: (
          <>
            <p>Browser notifications have more moving parts than the other channels:</p>
            <ul>
              <li>
                Your browser must have <em>granted</em> permission. If you dismissed the prompt
                rather than allowing it, the setting is not saved. If you blocked it, you have to
                unblock the site in your browser before the button will work.
              </li>
              <li>
                Permission is per browser and per device. Enabling it on your laptop does nothing
                for your phone.
              </li>
              <li>
                Some devices support only <em>foreground</em> notifications — pop-ups while a Family
                Greenhouse tab is open. When that&rsquo;s the case the app tells you explicitly that
                background delivery is unavailable on that device.
              </li>
              <li>
                In-tab pop-ups for newly-overdue tasks only appear on the dashboard, and on the
                first load in a browser session anything already overdue is marked as seen without
                popping up. Only tasks that cross the line afterwards will announce themselves.
              </li>
            </ul>
            <p>
              Quiet hours hold browser notifications too, the same as email and text messages. If
              one hasn&rsquo;t arrived yet, check whether you&rsquo;re inside your window.
            </p>
          </>
        ),
        text: 'Browser notifications have more moving parts than the other channels. Your browser must have granted permission: if you dismissed the prompt rather than allowing it the setting is not saved, and if you blocked it you have to unblock the site in your browser first. Permission is per browser and per device, so enabling it on your laptop does nothing for your phone. Some devices support only foreground notifications, meaning pop-ups while a Family Greenhouse tab is open; when that is the case the app tells you explicitly that background delivery is unavailable on that device. In-tab pop-ups for newly overdue tasks only appear on the dashboard, and on the first load in a browser session anything already overdue is marked as seen without popping up, so only tasks that cross the line afterwards announce themselves. Quiet hours hold browser notifications too, the same as email and text messages. If one has not arrived yet, check whether you are inside your window.',
      },
      {
        id: 'quiet-hours-timezone',
        q: 'My quiet hours don’t seem to be working.',
        a: (
          <>
            <p>
              The most likely reason is your time zone. Quiet hours and your daily reminder use the
              time zone saved on your account. When you open the app, it saves your browser&rsquo;s
              or phone&rsquo;s time zone for you, unless you have already chosen one in{' '}
              <em>Settings → Notifications</em>. If you chose one and have since moved, change it
              there and press <strong>Save quiet hours</strong>. An account that has not opened the
              app since this change is still on <strong>UTC</strong> until its next visit.
            </p>
            <p>
              Two other things worth knowing: you must set both a start and an end (one alone is
              rejected), and a window where start and end are identical suppresses nothing. Windows
              that cross midnight — 10:00 PM to 7:00 AM — work as you would expect.
            </p>
          </>
        ),
        text: 'The most likely reason is your time zone. Quiet hours and your daily reminder use the time zone saved on your account. When you open the app, it saves your browser’s or phone’s time zone for you, unless you have already chosen one in Settings then Notifications. If you chose one and have since moved, change it there and press Save quiet hours. An account that has not opened the app since this change is still on UTC until its next visit. You must set both a start and an end, as one alone is rejected, and a window where start and end are identical suppresses nothing. Windows that cross midnight such as 10:00 PM to 7:00 AM work as you would expect.',
      },
      {
        id: 'stop-emails',
        q: 'How do I stop the emails?',
        a: (
          <>
            <p>
              The weekly digest and the annual recap carry an{' '}
              <strong>Unsubscribe from these</strong> link in the footer, and they are sent with the
              headers that put a one-click <strong>Unsubscribe</strong> button at the top of the
              message in Gmail, Apple Mail and other clients that support them. Either one works in
              a single click, and neither needs you to be signed in.
            </p>
            <p>
              For finer control, open <em>Settings → Notifications</em>. Unticking{' '}
              <strong>Email</strong> stops everything, including task reminders — those carry no
              unsubscribe link of their own, because they are answering a task you created. If you
              want reminders but not the Monday summary, untick just{' '}
              <strong>Weekly plant digest</strong> and leave email on. Three kinds of email go out
              regardless of preferences, because each one is a record of something that happened to
              your account rather than a notification you asked for: the welcome message when you
              first create a household, the confirmation that your account was deleted, and billing
              and payment emails.
            </p>
            <p>
              If you can&rsquo;t sign in and have no recent digest to unsubscribe from, email{' '}
              <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> and we&rsquo;ll do it for you.
            </p>
          </>
        ),
        text: 'The weekly digest and the annual recap carry an Unsubscribe from these link in the footer, and they are sent with the headers that put a one-click Unsubscribe button at the top of the message in Gmail, Apple Mail and other clients that support them. Either one works in a single click, and neither needs you to be signed in. For finer control, open Settings then Notifications. Unticking Email stops everything, including task reminders, which carry no unsubscribe link of their own because they are answering a task you created. If you want reminders but not the Monday summary, untick just Weekly plant digest and leave email on. Three kinds of email go out regardless of preferences, because each is a record of something that happened to your account rather than a notification you asked for: the welcome message when you first create a household, the confirmation that your account was deleted, and billing and payment emails. If you cannot sign in and have no recent digest to unsubscribe from, email support and we will do it for you.',
      },
      {
        id: 'weekly-digest',
        q: 'What is the weekly digest, and when does it arrive?',
        a: (
          <p>
            An email summary of what is overdue in your household, sent on Mondays. It is email only
            — there is no browser or SMS version — and it is skipped entirely for households with
            nothing overdue, so a quiet week means no email rather than an empty one. It lists up to
            five plants but the subject line tells you the true total. If it lands during your quiet
            hours, a later pass the same day delivers it.
          </p>
        ),
        text: 'An email summary of what is overdue in your household, sent on Mondays. It is email only, with no browser or SMS version, and it is skipped entirely for households with nothing overdue, so a quiet week means no email rather than an empty one. It lists up to five plants but the subject line tells you the true total. If it lands during your quiet hours, a later pass the same day delivers it.',
      },
      {
        id: 'pest-alerts',
        q: 'What are pest alerts?',
        a: (
          <p>
            An opt-in nudge when one of your plants is entering a typical season for a common pest.
            Turn them on under <em>Settings → Notifications</em>. They only fire for plants with a
            species we recognize, at most one pest per plant, and at most once every 90 days for the
            same plant and pest. They are a seasonal prompt to go and look at the plant — not a
            detection, and not evidence that anything is actually wrong.
          </p>
        ),
        text: 'An opt-in nudge when one of your plants is entering a typical season for a common pest. Turn them on under Settings then Notifications. They only fire for plants with a species we recognize, at most one pest per plant, and at most once every 90 days for the same plant and pest. They are a seasonal prompt to go and look at the plant, not a detection, and not evidence that anything is actually wrong.',
      },
      {
        id: 'sms-reminders',
        q: 'Can I get reminders by text message?',
        a: (
          <p>
            Not right now. SMS is built but switched off — the phone-verification form is hidden and
            the app will tell you that SMS delivery is not enabled. Email and browser reminders work
            normally. We haven&rsquo;t committed to a date for turning it on.
          </p>
        ),
        text: 'Not right now. SMS is built but switched off: the phone-verification form is hidden and the app will tell you that SMS delivery is not enabled. Email and browser reminders work normally. We have not committed to a date for turning it on.',
      },
      {
        id: 'prefs-scope',
        q: 'I’m in two households. Are my notification settings separate?',
        a: (
          <p>
            No. Your notification preferences, quiet hours and time zone are stored once per account
            and apply everywhere. What <em>is</em> per household is the reminder itself: you can
            receive one reminder per household per day, so being in two households means up to two
            reminders.
          </p>
        ),
        text: 'No. Your notification preferences, quiet hours and time zone are stored once per account and apply everywhere. What is per household is the reminder itself: you can receive one reminder per household per day, so being in two households means up to two reminders.',
      },
    ],
  },

  {
    id: 'households',
    title: 'Households and members',
    description: 'Sharing with the people you live with, and taking access back.',
    metaTitle: 'Invite Household Members & Share Plants — Family Greenhouse',
    metaDescription:
      'Invite the people you live with, the difference between admins and members, what each person can see, and how to remove someone’s access.',
    articles: [
      {
        id: 'invite-someone',
        q: 'How do I share my plants with someone?',
        a: (
          <p>
            On the <strong>Household</strong> page, an admin can{' '}
            <strong>Generate invite link</strong> and send it to whoever should join. They create
            their own login and land in your household as a member. The link{' '}
            <strong>works for 7 days and for up to 5 people</strong>; an invitation sent by email
            works for one person. Treat a link as semi-private and don&rsquo;t post it publicly. If
            one gets out, an admin can choose <strong>Turn off invite links</strong> on the
            Household page, which stops every invite made so far. Invites also stop working when
            anyone leaves or is removed from the household.
          </p>
        ),
        text: 'On the Household page, an admin can Generate invite link and send it to whoever should join. They create their own login and land in your household as a member. The link works for 7 days and for up to 5 people; an invitation sent by email works for one person. Treat a link as semi-private and do not post it publicly. If one gets out, an admin can choose Turn off invite links on the Household page, which stops every invite made so far. Invites also stop working when anyone leaves or is removed from the household.',
      },
      {
        id: 'share-the-chores',
        q: 'How do we share plant care without one person nagging?',
        a: (
          <p>
            Two blog posts cover this:{' '}
            <Link to="/blog/sharing-plant-care-without-becoming-the-nag">
              Sharing plant care without becoming the household nag
            </Link>{' '}
            and{' '}
            <Link to="/blog/how-to-remember-to-water-plants">
              How to actually remember to water your plants
            </Link>
            .
          </p>
        ),
        text: 'Two blog posts cover this: Sharing plant care without becoming the household nag, and How to actually remember to water your plants.',
      },
      {
        id: 'admin-vs-member',
        q: 'What can an admin do that a member can’t?',
        a: (
          <>
            <p>Admins alone can:</p>
            <ul>
              <li>Generate invite links</li>
              <li>Change someone&rsquo;s role, and remove members</li>
              <li>Buy, change or cancel the household&rsquo;s plan</li>
              <li>Create and revoke API keys</li>
              <li>Issue and revoke wall-display links, caretaker seats and printed plant tags</li>
              <li>Set the household&rsquo;s time zone, its location, and auto-handoff</li>
            </ul>
            <p>
              Everything else — adding and editing plants, completing, snoozing and claiming tasks,
              photos, activity and analytics — is open to every member, and so are plant-sitter
              links: any member can create one, revoke their own, and an admin can revoke
              anyone&rsquo;s. Roles are per household, so you can be an admin in one and a member in
              another.
            </p>
          </>
        ),
        text: 'Admins alone can generate invite links, change someone role and remove members, buy change or cancel the household plan, create and revoke API keys, issue and revoke wall-display links, caretaker seats and printed plant tags, and set the household time zone, location and auto-handoff. Everything else — adding and editing plants, completing, snoozing and claiming tasks, photos, activity and analytics — is open to every member, and so are plant-sitter links: any member can create one and revoke their own, and an admin can revoke anyone else. Roles are per household, so you can be an admin in one and a member in another.',
      },
      {
        id: 'remove-member',
        q: 'How do I remove someone from my household?',
        a: (
          <>
            <p>
              An admin removes them from the <strong>Household</strong> page. They immediately lose
              access to that household&rsquo;s plants and tasks; their own account and any other
              households are untouched.
            </p>
            <p>Two rules the app enforces:</p>
            <ul>
              <li>
                You cannot remove yourself — to go, use <strong>Leave household</strong> instead.
              </li>
              <li>
                You cannot remove the last admin of a household that still has other members —
                promote someone else first.
              </li>
            </ul>
            <p>
              Their history stays, anonymized. Past completions and activity remain so the
              household&rsquo;s care record stays intact, but their name is replaced with{' '}
              <strong>&ldquo;Former member&rdquo;</strong>. Anything currently assigned to them
              becomes unassigned. Worth knowing: removing someone also revokes the credentials they
              minted — their sitter links, printed plant tags, wall-display links and caretaker
              seats stop working at once, so a helper they had set up will need a new link from
              whoever stays.
            </p>
          </>
        ),
        text: 'An admin removes them from the Household page. They immediately lose access to that household plants and tasks; their own account and any other households are untouched. Two rules are enforced: you cannot remove yourself (to go, use Leave household instead), and you cannot remove the last admin of a household that still has other members, so promote someone else first. Their history stays, anonymized: past completions and activity remain so the household care record stays intact, but their name is replaced with Former member, and anything currently assigned to them becomes unassigned. Removing someone also revokes the credentials they minted: their sitter links, printed plant tags, wall-display links and caretaker seats stop working at once, so a helper they had set up will need a new link from whoever stays.',
      },
      {
        id: 'leave-household',
        q: 'How do I leave a household I’ve joined?',
        a: (
          <>
            <p>
              Open the <strong>Household</strong> page for that household and choose{' '}
              <strong>Leave household</strong> at the bottom. You confirm once and it happens
              straight away. Your account, and every other household you belong to, are untouched.
            </p>
            <p>
              Leaving means you lose access to that household&rsquo;s plants, tasks and activity.
              The household keeps its care record: your past completions and activity stay, with
              your name replaced by <strong>&ldquo;Former member&rdquo;</strong>. Tasks with your
              name on them go back up for grabs, you are taken out of any care rotation, and the
              sitter links, printed plant tags, wall-display links and caretaker seats you created
              stop working. The household&rsquo;s admins are emailed that you left and you get a
              confirmation, unless you have switched those emails off.
            </p>
            <p>It is refused, with the reason on screen, in three situations:</p>
            <ul>
              <li>
                You are the only member. Invite someone and make them an admin first — or, if you
                are done with Family Greenhouse, delete your account, which removes you from every
                household.
              </li>
              <li>
                You are the only admin of a household that still has other members. Make someone
                else an admin first.
              </li>
              <li>
                You are an admin and the household has a paid plan that will renew. Leaving never
                cancels or changes the plan, but if it is billed to your card you cannot reach the
                household&rsquo;s billing once you have gone, so you are asked to confirm first.
              </li>
            </ul>
            <p>Changed your mind? An admin of that household can invite you again.</p>
          </>
        ),
        text: 'Open the Household page for that household and choose Leave household at the bottom. You confirm once and it happens straight away. Your account, and every other household you belong to, are untouched. Leaving means you lose access to that household plants, tasks and activity. The household keeps its care record: your past completions and activity stay, with your name replaced by Former member. Tasks with your name on them go back up for grabs, you are taken out of any care rotation, and the sitter links, printed plant tags, wall-display links and caretaker seats you created stop working. The household admins are emailed that you left and you get a confirmation, unless you have switched those emails off. It is refused, with the reason on screen, in three situations: you are the only member (invite someone and make them an admin first, or, if you are done with Family Greenhouse, delete your account, which removes you from every household); you are the only admin of a household that still has other members (make someone else an admin first); or you are an admin and the household has a paid plan that will renew. Leaving never cancels or changes the plan, but if it is billed to your card you cannot reach the household billing once you have gone, so you are asked to confirm first. Changed your mind? An admin of that household can invite you again.',
      },
      {
        id: 'household-full',
        q: 'Someone can’t join — it says the household is full.',
        a: (
          <p>
            No plan limits how many people share a household, so the plan is never the reason. An
            invite link admits up to 5 people and an emailed invitation admits 1; both stop working
            after 7 days, when an admin turns invite links off, or when a member leaves or is
            removed. Ask an admin to make a new invite from the Household page.
          </p>
        ),
        text: 'No plan limits how many people share a household, so the plan is never the reason. An invite link admits up to 5 people and an emailed invitation admits 1; both stop working after 7 days, when an admin turns invite links off, or when a member leaves or is removed. Ask an admin to make a new invite from the Household page.',
      },
      {
        id: 'multiple-households',
        q: 'Can I belong to more than one household?',
        a: (
          <p>
            Yes — your own place, a parent&rsquo;s plants, a shared house. Use the switcher in the
            sidebar to move between them or add another. Each household has its own plants, tasks,
            members, plan and location; there is deliberately no combined &ldquo;all my
            plants&rdquo; view. Your first household stays your default for anything that
            doesn&rsquo;t use the switcher.
          </p>
        ),
        text: 'Yes: your own place, a parent plants, a shared house. Use the switcher in the sidebar to move between them or add another. Each household has its own plants, tasks, members, plan and location; there is deliberately no combined all-my-plants view. Your first household stays your default for anything that does not use the switcher.',
      },
      {
        id: 'what-members-see',
        q: 'What can other household members see about me?',
        a: (
          <p>
            Your display name, and which tasks you have completed, plus everything in the shared
            household — plants, tasks, photos, notes and the activity feed. They cannot see your
            email address, your phone number, or your notification settings.
          </p>
        ),
        text: 'Your display name and which tasks you have completed, plus everything in the shared household: plants, tasks, photos, notes and the activity feed. They cannot see your email address, your phone number, or your notification settings.',
      },
    ],
  },

  {
    id: 'sitters',
    title: 'Plant sitters',
    description: 'Handing your plants to a neighbor without handing over your account.',
    metaTitle: 'Plant Sitter Links: Share Care Without Your Password',
    metaDescription:
      'Give a neighbor a plant-sitter link instead of your account: what they can see, what they can log, and how to revoke access when you are back.',
    articles: [
      {
        id: 'create-sitter-link',
        q: 'How do I set up a plant sitter?',
        a: (
          <p>
            Any household member creates a sitter link on the <strong>Household</strong> page,
            choosing how long it should last — up to 7 days on the free <strong>Seedling</strong>{' '}
            plan, and up to 90 on <strong>Garden</strong> and <strong>Greenhouse</strong>. The form
            suggests 14, or your plan&rsquo;s maximum where that is lower. You send that link to
            your sitter — they need no account, no password and no app. The link is shown{' '}
            <strong>once, at the moment you create it</strong>, so copy it then; we cannot show it
            to you again afterwards.
          </p>
        ),
        text: 'Any household member creates a sitter link on the Household page, choosing how long it should last: up to 7 days on the free Seedling plan, and up to 90 on Garden and Greenhouse. The form suggests 14, or your plan maximum where that is lower. You send that link to your sitter: they need no account, no password and no app. The link is shown once, at the moment you create it, so copy it then; we cannot show it to you again afterwards.',
      },
      {
        id: 'sitter-sees',
        q: 'What exactly can a plant sitter see?',
        a: (
          <>
            <p>
              It depends on your plan, because <strong>Garden</strong> and{' '}
              <strong>Greenhouse</strong> give the sitter a second page.
            </p>
            <p>
              <strong>On every plan</strong> they get a to-do list. For each task due before the
              link expires, or already overdue, it shows:
            </p>
            <ul>
              <li>the plant&rsquo;s name</li>
              <li>what needs doing (water, fertilize, prune, repot, or your custom task name)</li>
              <li>when it is due, and whether it is overdue</li>
              <li>which space the plant is in, and its placement note</li>
            </ul>
            <p>
              How far ahead it reaches is the link&rsquo;s own window, not a fixed week: a 7-day
              link on <strong>Seedling</strong> lists the next 7 days, a 90-day one on Garden or
              Greenhouse lists all 90. Plants with nothing due are not on this list at all.
            </p>
            <p>
              <strong>On Garden and Greenhouse</strong> the Away Kit adds a printable{' '}
              <strong>plant-care brief</strong>, linked from that list. It covers every plant in
              your active care &mdash; not only the ones with something due &mdash; and for each one
              it adds three things the list does not show:
            </p>
            <ul>
              <li>the plant&rsquo;s latest photo</li>
              <li>
                <strong>your house rule</strong> for it, word for word &mdash; the one-line rule
                from the plant form. If you never wrote one, the brief says the plant has no note.
                It does <strong>not</strong> fall back to the plant&rsquo;s own notes: those stay in
                the household, which is what the privacy policy promises.
              </li>
              <li>its entry in our verified pet-toxicity list, where it has one</li>
            </ul>
            <p>
              On neither page can they see your household members&rsquo; names or contact details,
              your saved location, task notes, the activity feed, analytics, your billing, or any
              other household.
            </p>
            <p>
              The caveat you control: plant names, space names, placement notes and custom task
              names are your own free text, and the sitter sees them verbatim &mdash; as are house
              rules and plant photos once you are on Garden or Greenhouse. A door code, where the
              spare key lives, or anything else you would not hand to a neighbor does not belong in
              any of those fields while a sitter link is live. Move it, or rename the plant, first.
              Your plant <strong>notes</strong> are not in that list: no sitter link has shown them
              since we removed that fallback, and the privacy policy says so.
            </p>
          </>
        ),
        text: "It depends on your plan, because Garden and Greenhouse give the sitter a second page. On every plan they get a to-do list. For each task due before the link expires, or already overdue, it shows the plant's name, what needs doing (water, fertilize, prune, repot, or your custom task name), when it is due and whether it is overdue, and which space the plant is in with its placement note. How far ahead it reaches is the link's own window, not a fixed week: a 7-day link on Seedling lists the next 7 days, a 90-day one on Garden or Greenhouse lists all 90. Plants with nothing due are not on this list at all. On Garden and Greenhouse the Away Kit adds a printable plant-care brief, linked from that list. It covers every plant in your active care, not only the ones with something due, and for each one it adds three things the list does not show: the plant's latest photo; your house rule for it, word for word, and if you never wrote one the brief says the plant has no note rather than falling back to the plant's own notes; and its entry in our verified pet-toxicity list, where it has one. On neither page can they see your household members' names or contact details, your saved location, task notes, the activity feed, analytics, your billing, or any other household. The caveat you control: plant names, space names, placement notes and custom task names are your own free text and the sitter sees them verbatim, as are house rules and plant photos once you are on Garden or Greenhouse. A door code, where the spare key lives, or anything else you would not hand to a neighbor does not belong in any of those fields while a sitter link is live. Move it, or rename the plant, first. Your plant notes are not in that list: no sitter link has shown them since we removed that fallback, and the privacy policy says so.",
      },
      {
        id: 'sitter-can-do',
        q: 'What can a sitter change?',
        a: (
          <p>
            On the free <strong>Seedling</strong> plan, one thing: they can mark a listed task done.
            On <strong>Garden</strong> and <strong>Greenhouse</strong> the Away Kit adds a second:
            they can send you a photo of a plant on their list, with an optional note, which joins
            that plant&rsquo;s timeline without becoming its main picture. On any plan they cannot
            add, edit or delete plants or tasks, snooze anything, invite anyone, or reach settings.
            Both a completion and a photo are recorded as{' '}
            <strong>&ldquo;a plant sitter&rdquo;</strong> rather than attributed to you or to any
            named person, and a completion advances the task&rsquo;s schedule exactly as your own
            do.
          </p>
        ),
        text: "On the free Seedling plan, one thing: they can mark a listed task done. On Garden and Greenhouse the Away Kit adds a second: they can send you a photo of a plant on their list, with an optional note, which joins that plant's timeline without becoming its main picture. On any plan they cannot add, edit or delete plants or tasks, snooze anything, invite anyone, or reach settings. Both a completion and a photo are recorded as a plant sitter rather than attributed to you or any named person, and a completion advances the task schedule exactly as your own do.",
      },
      {
        id: 'revoke-sitter',
        q: 'How do I cut off a sitter’s access?',
        a: (
          <p>
            Whoever created the link revokes it on the <strong>Household</strong> page, and an admin
            can revoke anyone&rsquo;s and it stops working immediately. Otherwise it expires by
            itself on the date you chose — at most 7 days out on the free Seedling plan, and at most
            90 on Garden and Greenhouse. Anyone holding the link can use it — it is the credential,
            so only send it to someone you trust, and revoke it if you forward it to the wrong
            person.
          </p>
        ),
        text: 'Whoever created the link revokes it on the Household page, and an admin can revoke anyone else, and it stops working immediately. Otherwise it expires by itself on the date you chose: at most 7 days out on the free Seedling plan, and at most 90 on Garden and Greenhouse. Anyone holding the link can use it, because it is the credential, so only send it to someone you trust and revoke it if you forward it to the wrong person.',
      },
    ],
  },

  {
    id: 'billing',
    title: 'Plans, payment and canceling',
    description: 'What the free plan keeps, what you get for paying, and how to stop paying.',
    metaTitle: 'Plans, Billing & Canceling — Family Greenhouse',
    metaDescription:
      'What the free plan keeps forever, what paying adds, who in a household can buy, how the 14-day trial works, and how to cancel without losing data.',
    webOnly: true,
    articles: [
      {
        id: 'whats-free',
        q: 'What do I get without paying?',
        a: (
          <>
            <p>
              The free <strong>Seedling</strong> plan is a real plan, not a trial: one home,
              everyone in it and up to 8 plants, with no card required and no expiry. It includes
              plants and photos, unlimited tasks and reminders, invites and task claiming, one
              plant-sitter link at a time (up to 7 days), climate tips, the last 30 days of
              analytics, the calendar feed, data export, and leaf-health checks each month.
            </p>
            <p>
              {WEB_SALES_PAUSED_LINE}People are free on every plan. <strong>Garden</strong> is for a
              household that has to coordinate: one home, 200 plants, the Away Kit, plant tags, your
              full analytics history, and the AI care assistant. <strong>Greenhouse</strong> is for
              many homes and many hands: belong to every household you help with, 5,000 plants, and
              API keys on top. {GARDEN_HAS_NO_IDENTIFICATIONS} Export and your care history are
              never behind a plan.
            </p>
          </>
        ),
        text: `The free Seedling plan is a real plan, not a trial: one home, everyone in it and up to 8 plants, with no card required and no expiry. It includes plants and photos, unlimited tasks and reminders, invites and task claiming, one plant-sitter link at a time (up to 7 days), climate tips, the last 30 days of analytics, the calendar feed, data export, and leaf-health checks each month. ${WEB_SALES_PAUSED_LINE}People are free on every plan. Garden is for a household that has to coordinate: one home, 200 plants, the Away Kit, plant tags, your full analytics history, and the AI care assistant. Greenhouse is for many homes and many hands: belong to every household you help with, 5,000 plants, and API keys on top. ${GARDEN_HAS_NO_IDENTIFICATIONS} Export and your care history are never behind a plan.`,
      },
      {
        id: 'who-can-buy',
        q: 'Who can buy or change the plan?',
        a: (
          <p>
            Only an <strong>admin of that household</strong>, from <em>Settings → Plan status</em>{' '}
            on the web. {WEB_SALES_PAUSED_LINE}Plans belong to households, not to people: one
            subscription covers everyone in that household, and if you belong to two households each
            has its own plan. In an iPhone app version that offers Apple&rsquo;s In-App Purchase, an
            admin can subscribe in the app. The Android app does not offer purchases.
          </p>
        ),
        text: `Only an admin of that household, from Settings then Plan status on the web. ${WEB_SALES_PAUSED_LINE}Plans belong to households, not to people: one subscription covers everyone in that household, and if you belong to two households each has its own plan. In an iPhone app version that offers Apple’s In-App Purchase, an admin can subscribe in the app. The Android app does not offer purchases.`,
      },
      {
        id: 'billing-cadence',
        q: 'Can I pay yearly, or once?',
        a: (
          <p>
            {WEB_SALES_PAUSED_LINE}Garden is <strong>$2.99 a month or $24.99 a year</strong>;
            Greenhouse is $9.99 a month only. The one-off Garden lifetime purchase and yearly
            Greenhouse billing have been withdrawn from sale. If you already hold one of those — or
            a Garden plan bought at an earlier price — you keep it on the terms and the price you
            bought it at: those subscriptions go on renewing, and a lifetime tier stays yours
            permanently.
          </p>
        ),
        text: `${WEB_SALES_PAUSED_LINE}Garden is $2.99 a month or $24.99 a year; Greenhouse is $9.99 a month only. The one-off Garden lifetime purchase and yearly Greenhouse billing have been withdrawn from sale. If you already hold one of those, or a Garden plan bought at an earlier price, you keep it on the terms and the price you bought it at: those subscriptions go on renewing, and a lifetime tier stays yours permanently.`,
      },
      {
        id: 'free-trial',
        q: 'Is there a free trial?',
        a: (
          <>
            <p>
              Yes, two kinds. Every <strong>new household</strong> starts with{' '}
              <strong>14 days of Garden with no card</strong>. Nothing is charged, and when the 14
              days end the household moves to the free Seedling plan on its own. Nothing you added
              is deleted: anything over Seedling&rsquo;s limits stays and can still be edited, and
              only adding more waits. Identifications, leaf-health checks and the care assistant use
              the free plan&rsquo;s monthly allowances during those 14 days, and each account gets
              one such trial.
            </p>
            <p>
              {WEB_SALES_PAUSED_LINE}If you choose a paid plan during those 14 days, checkout
              collects a card and your <strong>first charge is on the day the 14 days end</strong>:
              the trials do not add up. With two days or fewer left, or after the 14 days have
              ended, the first charge is the day you subscribe. A household that never had those 14
              days gets a <strong>14-day free trial</strong> on its <strong>first</strong> paid
              subscription instead; checkout collects a card up front, and billing begins when the
              trial ends unless you cancel before then. Canceling during a trial leaves you on the
              free Seedling plan.
            </p>
            <p>
              The trial is <strong>once per household</strong>, not once per subscription. If your
              household has had one before &mdash; you canceled and came back, or a subscription
              ended when a payment stopped going through &mdash; a new subscription is charged from
              the start instead of after 14 free days.
            </p>
          </>
        ),
        text: `Yes, two kinds. Every new household starts with 14 days of Garden with no card. Nothing is charged, and when the 14 days end the household moves to the free Seedling plan on its own. Nothing you added is deleted: anything over Seedling's limits stays and can still be edited, and only adding more waits. Identifications, leaf-health checks and the care assistant use the free plan's monthly allowances during those 14 days, and each account gets one such trial. ${WEB_SALES_PAUSED_LINE}If you choose a paid plan during those 14 days, checkout collects a card and your first charge is on the day the 14 days end: the trials do not add up. With two days or fewer left, or after the 14 days have ended, the first charge is the day you subscribe. A household that never had those 14 days gets a 14-day free trial on its first paid subscription instead; checkout collects a card up front, and billing begins when the trial ends unless you cancel before then. Canceling during a trial leaves you on the free Seedling plan. The trial is once per household, not once per subscription: if your household has had one before — you canceled and came back, or a subscription ended when a payment stopped going through — a new subscription is charged from the start instead of after 14 free days.`,
      },
      {
        id: 'cancel',
        q: 'How do I cancel?',
        a: (
          <>
            <p>
              Go to <em>Settings → Plan status</em> and press <strong>Manage subscription</strong>.
              That opens our payment provider&rsquo;s billing portal, which is the only place a live
              subscription can be changed or canceled — you must be an admin of the household.
            </p>
            <p>
              Canceling does not cut you off on the spot. You keep the paid plan until the end of
              the period you have already paid for, and the billing page shows the date it ends.
              After that the household drops to the free Seedling plan.
            </p>
            <p>
              The same <strong>Manage subscription</strong> button stays available after you cancel,
              so you can still reach your invoices and receipts.
            </p>
          </>
        ),
        text: 'Go to Settings then Plan status and press Manage subscription. That opens our payment provider billing portal, which is the only place a live subscription can be changed or canceled, and you must be an admin of the household. Canceling does not cut you off on the spot: you keep the paid plan until the end of the period you have already paid for, and the billing page shows the date it ends. After that the household drops to the free Seedling plan. The same Manage subscription button stays available after you cancel, so you can still reach your invoices and receipts.',
      },
      {
        id: 'after-cancel',
        q: 'What happens to my plants when I cancel or downgrade?',
        a: (
          <>
            <p>
              <strong>Nothing is deleted. Ever.</strong> If you drop to a plan whose caps you are
              over, every plant and every member stays exactly where it is, and all of it stays
              readable and editable. Your tasks keep running and your reminders keep arriving.
            </p>
            <p>
              The only thing that changes is that you can&rsquo;t <em>add</em> more plants or
              members until you are back under the cap — the billing page shows a warning telling
              you where you stand. Archiving plants you are no longer caring for is the quickest way
              back under a plant cap.
            </p>
            <p>
              What does move with the tier is which features are switched on. Dropping to the free
              Seedling plan turns off the AI care assistant, the Away Kit (the sitter brief, the
              sitter photo-back and the return recap), the household toolkit, printed plant tags and
              Move Day; analytics go back to the last 30 days; and sitter links go back to one live
              link of up to seven days. Dropping to the free plan also turns off API keys. Dropping
              out of Greenhouse turns off API keys that can change tasks, the wall display,
              caretaker seats and the cross-home Today list. Nothing you made with any of them is
              deleted.
            </p>
          </>
        ),
        text: 'Nothing is deleted, ever. If you drop to a plan whose caps you are over, every plant and every member stays exactly where it is, and all of it stays readable and editable. Your tasks keep running and your reminders keep arriving. The only thing that changes is that you cannot add more plants or members until you are back under the cap, and the billing page shows a warning telling you where you stand. Archiving plants you are no longer caring for is the quickest way back under a plant cap. What does move with the tier is which features are switched on. Dropping to the free Seedling plan turns off the AI care assistant, the Away Kit (the sitter brief, the sitter photo-back and the return recap), the household toolkit, printed plant tags and Move Day; analytics go back to the last 30 days; and sitter links go back to one live link of up to seven days. Dropping to the free plan also turns off API keys. Dropping out of Greenhouse turns off API keys that can change tasks, the wall display, caretaker seats and the cross-home Today list. Nothing you made with any of them is deleted.',
      },
      {
        id: 'change-plan',
        q: 'I already subscribed — why is there no button to switch tiers?',
        a: (
          <p>
            Because a second checkout would start a second subscription alongside the first and bill
            you twice. While you have a live subscription, tier changes go through{' '}
            <strong>Manage subscription</strong> instead, and the app refuses a second purchase
            rather than risking the double charge. If you own Garden outright through one of the
            earlier lifetime purchases, there is nothing left to buy at that tier and we won&rsquo;t
            sell it to you again.
          </p>
        ),
        text: 'Because a second checkout would start a second subscription alongside the first and bill you twice. While you have a live subscription, tier changes go through Manage subscription instead, and the app refuses a second purchase rather than risking the double charge. If you own Garden outright through one of the earlier lifetime purchases, there is nothing left to buy at that tier and we will not sell it to you again.',
      },
      {
        id: 'billing-questions',
        q: 'Something looks wrong with a charge.',
        a: (
          <p>
            Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> with the date and amount
            and we&rsquo;ll investigate. Please don&rsquo;t send card details. Your invoices are in
            the billing portal behind <strong>Manage subscription</strong>. We don&rsquo;t publish a
            refund window, so anything in that territory is handled case by case — ask. The{' '}
            <strong>Refunds</strong> section of the Terms says what canceling does and does not
            return.
          </p>
        ),
        text: 'Email support with the date and amount and we will investigate. Please do not send card details. Your invoices are in the billing portal behind Manage subscription. We do not publish a refund window, so anything in that territory is handled case by case; ask. The Refunds section of the Terms says what canceling does and does not return.',
      },
      {
        id: 'care-assistant',
        q: 'What is the care assistant, and what are its limits?',
        a: (
          <>
            <p>
              A chat assistant, included with <strong>Garden and Greenhouse</strong>, that can look
              at your household&rsquo;s plants, your upcoming tasks and your local climate, and
              search our plant-care knowledge base to answer questions.
            </p>
            <p>
              It <strong>cannot create anything</strong>. When it suggests a reminder you get a
              proposal card, and the task only exists once you press Create. It won&rsquo;t give
              pesticide or fertilizer dosing beyond published nursery guidance, won&rsquo;t identify
              a plant from a written description, and if it can&rsquo;t verify the numbers in an
              answer against its sources it says so rather than guessing.
            </p>
            <p>
              Usage is metered per household per month and shown as a percentage on the chat page.
              Conversations are shared within the household and are kept for 30 days, then deleted
              automatically.
            </p>
          </>
        ),
        text: 'A chat assistant, included with Garden and Greenhouse, that can look at your household plants, your upcoming tasks and your local climate, and search our plant-care knowledge base to answer questions. It cannot create anything: when it suggests a reminder you get a proposal card, and the task only exists once you press Create. It will not give pesticide or fertilizer dosing beyond published nursery guidance, will not identify a plant from a written description, and if it cannot verify the numbers in an answer against its sources it says so rather than guessing. Usage is metered per household per month and shown as a percentage on the chat page. Conversations are shared within the household and are kept for 30 days, then deleted automatically.',
      },
    ],
  },

  {
    id: 'data',
    title: 'Your data',
    description: 'Getting it out, and deleting it for good.',
    metaTitle: 'Export or Delete Your Plant Data — Family Greenhouse',
    metaDescription:
      'Download a copy of your plants and tasks, and permanently delete your Family Greenhouse account and everything in it.',
    articles: [
      {
        id: 'export',
        q: 'How do I export my data?',
        a: (
          <>
            <p>
              From <em>Settings → Account</em>, two different downloads:
            </p>
            <ul>
              <li>
                <strong>Download full data (JSON)</strong> — the complete one. Your profile, your
                notification preferences, and for <em>every</em> household you belong to: its name,
                your role, all plants (including archived, died and given-away ones) and all tasks.
              </li>
              <li>
                <strong>CSV</strong> — two spreadsheet files, one of plants and one of tasks, for
                your <em>currently selected</em> household only. Handy for a spreadsheet, but a
                narrower slice.
              </li>
            </ul>
            <p>
              Both download straight to your device; nothing is emailed and there is no waiting.
              Neither export includes photo image files, task completion history, the activity feed,
              or other members&rsquo; details — plants carry a link to their current photo, not the
              image itself.
            </p>
          </>
        ),
        text: 'From Settings then Account there are two different downloads. Download full data (JSON) is the complete one: your profile, your notification preferences, and for every household you belong to its name, your role, all plants including archived, died and given-away ones, and all tasks. CSV gives two spreadsheet files, one of plants and one of tasks, for your currently selected household only. Both download straight to your device; nothing is emailed and there is no waiting. Neither export includes photo image files, task completion history, the activity feed, or other members details; plants carry a link to their current photo, not the image itself.',
      },
      {
        id: 'delete-account',
        q: 'How do I delete my account, and what actually gets deleted?',
        a: (
          <>
            <p>
              <em>Settings → Account → Delete my account</em>. It is{' '}
              <strong>immediate and permanent</strong> — there is no grace period and no undo, so
              export first if you want a copy. The one caveat, which the confirmation email states
              too: our database backups roll for their retention window, so a copy can persist there
              until it ages out. Nothing reads those backups except a disaster recovery.
            </p>
            <p>
              Deleted outright: your login, your notification preferences and phone verification,
              your browser notification subscriptions, and your delivery history.
            </p>
            <p>
              For a household where you were the <strong>only</strong> member, the whole household
              goes with you — plants, tasks, photos, spaces, chat, sitter links and activity.
            </p>
            <p>
              For a household with other people in it, the shared record survives without you.
              Plants, tasks and photos you created stay, and past completions and activity stay so
              the household&rsquo;s history remains intact — but your name on them is replaced with{' '}
              <strong>&ldquo;Former member&rdquo;</strong>. Anything assigned to you becomes
              unassigned.
            </p>
            <p>
              One blocker: if you are the only admin of a household that still has other members,
              deletion is refused until you promote someone else. Promote them, then try again.
            </p>
          </>
        ),
        text: 'Settings then Account then Delete my account. It is immediate and permanent, with no grace period and no undo, so export first if you want a copy. The one caveat, which the confirmation email states too, is that our database backups roll for their retention window, so a copy can persist there until it ages out. Deleted outright: your login, your notification preferences and phone verification, your browser notification subscriptions, and your delivery history. For a household where you were the only member, the whole household goes with you: plants, tasks, photos, spaces, chat, sitter links and activity. For a household with other people in it, the shared record survives without you. Plants, tasks and photos you created stay, and past completions and activity stay so the household history remains intact, but your name on them is replaced with Former member, and anything assigned to you becomes unassigned. One blocker: if you are the only admin of a household that still has other members, deletion is refused until you promote someone else.',
      },
      {
        id: 'cancel-before-delete',
        q: 'Does deleting my account cancel my subscription?',
        a: (
          <>
            <p>
              <strong>Only for a household you are the last member of.</strong> Plans belong to
              households, not to people. Before anything is deleted we cancel the subscription of
              every household where you are the only member — and if our payment provider does not
              confirm it, the deletion is refused and nothing is touched.
            </p>
            <p>
              A household with other people in it keeps its plan and keeps being billed; you are
              just no longer in it. And if you are that household&rsquo;s only admin, deletion is
              refused until you promote someone else, so a plan is never left running where nobody
              can cancel it.
            </p>
            <p>
              One thing to know: canceling this way is <strong>immediate</strong>, not at the end of
              the period. If you would rather use the time you have already paid for, go to{' '}
              <em>Settings → Plan status</em>, press <strong>Manage subscription</strong>, cancel
              there, and delete your account once the period runs out. If you have already deleted
              an account and think you are still being charged, email{' '}
              <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> straight away and we will sort
              it out.
            </p>
          </>
        ),
        text: 'Only for a household you are the last member of. Plans belong to households, not to people. Before anything is deleted we cancel the subscription of every household where you are the only member, and if our payment provider does not confirm it, the deletion is refused and nothing is touched. A household with other people in it keeps its plan and keeps being billed; you are just no longer in it. And if you are the only admin of that household, deletion is refused until you promote someone else, so a plan is never left running where nobody can cancel it. One thing to know: canceling this way is immediate, not at the end of the period. If you would rather use the time you have already paid for, go to Settings then Plan status, press Manage subscription, cancel there, and delete your account once the period runs out. If you have already deleted an account and think you are still being charged, email support straight away and we will sort it out.',
      },
      {
        id: 'delete-locked-out',
        q: 'I can’t sign in — can you delete my account for me?',
        a: (
          <p>
            Yes. Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> from the address on
            the account; we may ask you to confirm ownership, and we respond within 30 days. The{' '}
            <Link to="/account-deletion">account deletion page</Link> has the full instructions.
          </p>
        ),
        text: 'Yes. Email support from the address on the account; we may ask you to confirm ownership, and we respond within 30 days. The account deletion page has the full instructions.',
      },
      {
        id: 'delete-household',
        q: 'Can I delete a whole household?',
        a: (
          <p>
            Not directly — there is no delete-household button. A household is only destroyed as a
            side effect of the last remaining member deleting their account. If you need one removed
            and that route doesn&rsquo;t fit, email{' '}
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> and ask.
          </p>
        ),
        text: 'Not directly: there is no delete-household button. A household is only destroyed as a side effect of the last remaining member deleting their account. If you need one removed and that route does not fit, email support and ask.',
      },
      {
        id: 'api-keys',
        q: 'What are API keys for?',
        a: (
          <p>
            Reading your household&rsquo;s data from your own scripts or home-automation setup — a
            read-only API for plants, tasks and activity, plus an optional scope for completing and
            snoozing tasks. Creating one needs <strong>Greenhouse</strong> and household admin. The
            key is shown once when you create it and we only store a hash, so if you lose it you
            revoke it and make another. Keys don&rsquo;t expire; revoking is instant.
          </p>
        ),
        text: 'Reading your household data from your own scripts or home-automation setup: a read-only API for plants, tasks and activity, plus an optional scope for completing and snoozing tasks. Creating one needs Greenhouse and household admin. The key is shown once when you create it and we only store a hash, so if you lose it you revoke it and make another. Keys do not expire; revoking is instant.',
      },
    ],
  },

  {
    id: 'limits',
    title: 'Devices and known limits',
    description: 'What works where, and what we haven’t built yet.',
    metaTitle: 'Device Support & Known Limits — Family Greenhouse',
    metaDescription:
      'Which features work on iOS, Android and the web, what needs a browser, and the things we have not built yet — stated plainly rather than hidden.',
    articles: [
      {
        id: 'mobile-apps',
        q: 'What’s different in the iOS and Android apps?',
        a: (
          <>
            <p>
              Plants, tasks, households, sitters and chat work the same. Two things depend on the
              app and its version:
            </p>
            <ul>
              <li>
                <strong>Notifications.</strong> Reminders always reach you by email. Where the app
                can send push notifications to your phone, <em>Settings → Notifications</em> has a
                switch to turn them on; where it can&rsquo;t, the switch isn&rsquo;t shown and
                reminders stay email-only. Web push doesn&rsquo;t work inside the apps.
              </li>
              <li>
                <strong>Plans.</strong> In an iPhone app version that offers Apple&rsquo;s In-App
                Purchase, a household admin can subscribe, restore or manage a plan in{' '}
                <em>Settings → Plan status</em>. Otherwise the app shows your household&rsquo;s plan
                and what it includes, and plans aren&rsquo;t bought or changed in the app.
              </li>
            </ul>
          </>
        ),
        text: 'Plants, tasks, households, sitters and chat work the same. Two things depend on the app and its version. Notifications: reminders always reach you by email. Where the app can send push notifications to your phone, Settings → Notifications has a switch to turn them on; where it can’t, the switch isn’t shown and reminders stay email-only. Web push doesn’t work inside the apps. Plans: in an iPhone app version that offers Apple’s In-App Purchase, a household admin can subscribe, restore or manage a plan in Settings → Plan status. Otherwise the app shows your household’s plan and what it includes, and plans aren’t bought or changed in the app.',
      },
      {
        id: 'dark-mode',
        q: 'Is there a dark mode?',
        a: (
          <p>
            No. There was one, but it only recolored the page background and left cards and forms
            unreadable, so it was removed rather than left half-working. It will come back when the
            components have real dark variants. <em>Settings → Preferences</em> offers display
            density (cozy or compact) and the app language. Both are saved on this device.
          </p>
        ),
        text: 'No. There was one, but it only recolored the page background and left cards and forms unreadable, so it was removed rather than left half-working. It will come back when the components have real dark variants. Settings then Preferences offers display density, cozy or compact, and the app language. Both are saved on this device.',
      },
      {
        id: 'languages',
        q: 'Is the app available in other languages?',
        a: (
          <p>
            Yes, in Spanish. The app follows your browser&rsquo;s or phone&rsquo;s language on your
            first visit, and you can switch between English and Spanish in{' '}
            <em>Settings → Preferences</em>. Some text is still in English on a Spanish screen:
            these help pages, some buttons and labels, and some emails. The Spanish Terms and
            Privacy Policy are a draft translation, and the English text governs.
          </p>
        ),
        text: 'Yes, in Spanish. The app follows your browser’s or phone’s language on your first visit, and you can switch between English and Spanish in Settings then Preferences. Some text is still in English on a Spanish screen: these help pages, some buttons and labels, and some emails. The Spanish Terms and Privacy Policy are a draft translation, and the English text governs.',
      },
      {
        id: 'placement-and-climate',
        q: 'How reliable are the climate tips and placement checks?',
        a: (
          <>
            <p>
              Treat them as prompts to go and look, not measurements. Climate tips need a saved
              household location and come from a public weather service: low-humidity warnings for
              tropicals, freeze alerts for plants in outdoor spaces, and skip-watering suggestions
              on rainy days — the last of which only applies to outdoor spaces you have marked as
              rain-exposed, so a covered porch stays on its normal schedule.
            </p>
            <p>
              Placement checks compare a space&rsquo;s light level and pet access, if you have
              recorded them, against care data for recognized species. Unknown details never produce
              a warning — which means silence is not a clean bill of health.
            </p>
            <p>
              None of this is regulated horticultural advice. If a plant is valuable or sentimental,
              don&rsquo;t rely on our reminders alone.
            </p>
          </>
        ),
        text: 'Treat them as prompts to go and look, not measurements. Climate tips need a saved household location and come from a public weather service: low-humidity warnings for tropicals, freeze alerts for plants in outdoor spaces, and skip-watering suggestions on rainy days, the last of which only applies to outdoor spaces you have marked as rain-exposed, so a covered porch stays on its normal schedule. Placement checks compare a space light level and pet access, if you have recorded them, against care data for recognized species. Unknown details never produce a warning, which means silence is not a clean bill of health. None of this is regulated horticultural advice. If a plant is valuable or sentimental, do not rely on our reminders alone.',
      },
      {
        id: 'something-broken',
        q: 'Something looks broken. Is it me or you?',
        a: (
          <p>
            Check the <Link to="/status">status page</Link> first — it checks our API live and will
            tell you if the problem is ours. If everything there is green, try a reload, then email{' '}
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> with what you did, what you
            expected and what happened. Never include a password or a sign-in code.
          </p>
        ),
        text: 'Check the status page first: it checks our API live and will tell you if the problem is ours. If everything there is green, try a reload, then email support with what you did, what you expected and what happened. Never include a password or a sign-in code.',
      },
    ],
  },
];

/** Questions the support inbox actually gets, surfaced above the fold. */
export const POPULAR: Array<{ section: string; article: string; label: string }> = [
  { section: 'billing', article: 'cancel', label: 'How do I cancel?' },
  {
    section: 'data',
    article: 'cancel-before-delete',
    label: 'Does deleting my account cancel my subscription?',
  },
  { section: 'reminders', article: 'no-reminder', label: 'Why didn’t my reminder arrive?' },
  { section: 'sitters', article: 'sitter-sees', label: 'What can a plant sitter see?' },
  {
    section: 'billing',
    article: 'after-cancel',
    label: 'What happens to my plants if I downgrade?',
  },
  { section: 'households', article: 'remove-member', label: 'How do I remove someone?' },
  { section: 'data', article: 'export', label: 'How do I export my data?' },
  { section: 'plants', article: 'plant-limit', label: 'I’ve hit my plant limit.' },
];

/**
 * Sections visible on this platform. Native store builds drop the billing
 * section: they cannot sell plans or open a payment flow, so purchase
 * instructions there answer a question the app cannot act on.
 */
export function visibleSections(native: boolean): HelpSection[] {
  // While website sales are paused the website takes the `inApp` answers too:
  // they name no price and no place to buy. It keeps its billing section.
  if (!native && !WEB_SALES_PAUSED) return HELP_SECTIONS;
  return HELP_SECTIONS.filter((section) => !native || !section.webOnly).map((section) => ({
    ...section,
    articles: section.articles.map((article) =>
      article.inApp ? { ...article, ...article.inApp } : article
    ),
  }));
}

export function findSection(id: string | undefined, native: boolean): HelpSection | undefined {
  if (!id) return undefined;
  return visibleSections(native).find((section) => section.id === id);
}
