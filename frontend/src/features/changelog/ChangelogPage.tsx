import { Link } from 'react-router';
import { PublicShell, PageIntro } from '@/components/PublicShell';
import { useMetaTags } from '@/hooks/useMetaTags';
import { formatContentDate } from '@/utils/contentDate';
import { isNativeApp } from '@/lib/platform';
import { groupByMonth } from './groupByMonth';

/**
 * Public changelog. Lightweight transparency move — show what changed,
 * when, in plain language. Hand-curated like the blog (a CMS would be
 * over-engineering for an entry every few weeks).
 *
 * Entries are most-recent first. Group by month for easy scanning. Each
 * entry has a category tag so power users can skim for the kind of
 * change they care about ("Reliability" vs "Feature").
 */

type Category = 'Feature' | 'Improvement' | 'Reliability' | 'Design' | 'Fix';

interface Entry {
  date: string;
  category: Category;
  title: string;
  body: React.ReactNode;
  /**
   * Shown on the website only. Inside the iOS and Android apps an entry that
   * names a price or says where plans are bought is a call to action toward a
   * purchase outside the app's own billing (App Review Guideline 3.1.1 /
   * 3.1.3), so it is left out there. See docs/mobile.md, "Store payment rules".
   */
  webOnly?: boolean;
}

// Category tags stay inside the garden palette (greens, terracotta,
// amber, warm stone) — stock blue/purple read as another product's UI.
const CATEGORY_STYLES: Record<Category, string> = {
  Feature: 'bg-primary-100 text-primary-900',
  Improvement: 'bg-accent-100 text-accent-900',
  Reliability: 'bg-amber-100 text-amber-900',
  Design: 'bg-secondary-100 text-secondary-800',
  Fix: 'bg-stone-100 text-stone-700',
};

const ENTRIES: Entry[] = [
  {
    date: '2026-12-30',
    category: 'Improvement',
    title: 'New paid plans are paused on the website',
    webOnly: true,
    body: (
      <>
        The website has stopped selling new paid plans, gifts and identification packs for now.
        Existing plans continue, and a household admin can still manage or cancel one in Settings.
        Gift codes and identification credits already bought still work. The free plan is unchanged.
      </>
    ),
  },
  {
    date: '2026-12-11',
    category: 'Improvement',
    title: 'The free plan has no limit on people',
    body: (
      <>
        Every household can now have any number of members on the free Seedling plan. It used to
        stop at 2 people. The free plan is still one home and up to 8 plants, and a household
        created before October 24, 2026 still keeps 20 plants for as long as it stays on Seedling.
      </>
    ),
  },
  {
    date: '2026-11-08',
    category: 'Improvement',
    title: 'Garden is $2.99 a month, or $24.99 a year',
    webOnly: true,
    body: (
      <>
        Garden now costs $2.99 a month or $24.99 a year for the whole household. It was $4.99 a
        month. Greenhouse is still $9.99 a month. Plant identification is no longer part of Garden:
        it is sold as a pack of 20 identifications for $1.99.{' '}
        <Link to="/pricing">See the plans</Link>.
      </>
    ),
  },
  {
    date: '2026-10-24',
    category: 'Improvement',
    title: 'The free plan is 2 people and 8 plants',
    webOnly: true,
    body: (
      <>
        The free Seedling plan is now one home, up to 2 people and 8 plants. A household created
        before October 24, 2026 keeps 3 people and 20 plants for as long as it stays on Seedling. A
        new household starts with 14 days of Garden and no card; when they end it moves to Seedling
        on its own and keeps everything it added.
      </>
    ),
  },
  {
    date: '2026-09-02',
    category: 'Feature',
    title: 'Paid plans are open',
    webOnly: true,
    body: (
      <>
        Garden ($4.99 a month) and Greenhouse ($9.99 a month) can now be bought on the web. A
        household admin buys and manages the plan in Settings, and new subscriptions start with a
        14-day free trial, with a card collected at checkout. The free Seedling plan is unchanged
        and stays free. <Link to="/pricing">See the plans</Link>, or read{' '}
        <Link to="/help/billing">how billing and cancelling work</Link>.
      </>
    ),
  },
  {
    date: '2026-09-02',
    category: 'Fix',
    title: 'A cancelled plan now says it is cancelled',
    webOnly: true,
    body: (
      <>
        Cancelling leaves you on the paid plan until the period you already paid for runs out, so
        nothing on screen used to change and cancelling looked like it had failed. Billing now shows
        the date your plan ends. A separate fix protects existing lifetime plans: a tier you bought
        outright can no longer be sold to you twice, or lost when a later subscription is cancelled.
      </>
    ),
  },
  {
    date: '2026-09-02',
    category: 'Improvement',
    title: 'Help is public, and much bigger',
    body: (
      <>
        The <Link to="/help">help pages</Link> used to be locked behind sign-in, which is precisely
        the wrong place for &ldquo;how do I cancel&rdquo; and &ldquo;I cannot log in&rdquo;. They
        are now public, split into topics you can link straight to, and rewritten against what the
        product actually does — including the parts that are unfinished.
      </>
    ),
  },
  {
    date: '2026-08-18',
    category: 'Fix',
    title: 'Streaks stopped overstating themselves',
    body: (
      <>
        A plant&rsquo;s care streak is counted from its last 10 logged completions, shared across
        all of that plant&rsquo;s tasks — so a plant watered forty times in a row could never show
        more than ten. It read as a measurement. An unbroken run that fills the window now reads
        &ldquo;10+&rdquo;, because the rest of the history is genuinely out of view.
      </>
    ),
  },
  {
    date: '2026-07-19',
    category: 'Feature',
    title: 'Free accounts are open again',
    body: (
      <>
        New households can sign up for the free Seedling plan again: up to 10 plants and 6 members,
        with no credit card. (Paid plans were still paused at this point; they reopened on
        2026-09-02.)
      </>
    ),
  },
  {
    date: '2026-07-19',
    category: 'Design',
    title: 'A new serif and a quieter landing page',
    body: (
      <>
        Bitter now carries headlines and the wordmark across the site and exported brand artwork.
        The landing page also loses its illustrated background and decorative sprig dividers for a
        calmer, flatter presentation.
      </>
    ),
  },
  {
    date: '2026-07-04',
    category: 'Design',
    title: 'The reading room joins the greenhouse',
    body: (
      <>
        The care guides, blog, pricing, changelog, legal pages, and this status page&rsquo;s
        siblings now share the same paper-and-ink look as the rest of the site — one header, one
        footer, and a seed-packet facts card on every care guide. Inside the app, dialogs, chat, and
        analytics picked up the same palette, and a batch of low-contrast small text got darker.
      </>
    ),
  },
  {
    date: '2026-06-12',
    category: 'Design',
    title: 'A landing page that sounds like a person',
    body: (
      <>
        Rewrote the marketing copy in plain language and redrew the landing page: a left-aligned
        hero, six hand-drawn botanical feature icons, varied card layouts, and the sprig dividers
        the rest of the site already used. Also fixed a batch of small-screen layout bugs (the
        sign-up button no longer wraps on phones, tablets get proper two-column grids) and bumped
        low-contrast helper text across the app.
      </>
    ),
  },
  {
    date: '2026-06-12',
    category: 'Feature',
    title: 'Spider plant care guide',
    body: (
      <>
        New in the <Link to="/care">care guides</Link>: the spider plant — why brown tips are
        usually your tap water, and what to do with all those plantlets.
      </>
    ),
  },
  {
    date: '2026-06-12',
    category: 'Fix',
    title: 'Dark mode removed (for now)',
    body: (
      <>
        The old toggle only recolored the page background, which left cards and forms unreadable.
        It&rsquo;s gone until components get real dark variants.
      </>
    ),
  },
  {
    date: '2026-04-25',
    category: 'Design',
    title: 'New brand identity',
    body: (
      <>
        Refreshed visual identity — illustrated greenhouse mark, Gloock for headlines, Instrument
        Sans for body, and a new color palette built around the Leaf Mid green. Affects the whole
        app: header, sidebar, marketing, blog, and the favicon.
      </>
    ),
  },
  {
    date: '2026-04-25',
    category: 'Feature',
    title: 'Public /blog and /changelog pages',
    body: (
      <>
        New blog at <code>/blog</code> with longer-form posts about plant care + collaboration. This
        page (the changelog) is the other side of the same coin — what we&rsquo;re shipping, in
        plain language.
      </>
    ),
  },
  {
    date: '2026-04-24',
    category: 'Reliability',
    title: 'Notification dispatcher matrix test',
    body: (
      <>
        17 cases pinning channel × Do-Not-Disturb × timezone behavior so we can&rsquo;t accidentally
        send a 3am SMS via timezone math. DND windows that wrap past midnight, locale-aware quiet
        hours, half-open window edges all covered.
      </>
    ),
  },
  {
    date: '2026-04-24',
    category: 'Feature',
    title: 'Multi-household per user',
    body: (
      <>
        You can now belong to more than one household — vacation place, a parent&rsquo;s plants, a
        roommate group. The sidebar gets a switcher; your &ldquo;default&rdquo; (first) household
        stays attached to your login for clients without the switcher.
      </>
    ),
  },
  {
    date: '2026-04-23',
    category: 'Feature',
    title: 'Local climate awareness',
    body: (
      <>
        Set a household location and the dashboard surfaces local weather plus derived care tips:
        humidity warnings, freeze alerts, &ldquo;skip watering today&rdquo; on rainy days.
        OpenWeatherMap-backed; degrades cleanly when not configured.
      </>
    ),
  },
  {
    date: '2026-04-23',
    category: 'Feature',
    title: 'Care analytics dashboard',
    body: (
      <>
        New{' '}
        <Link to="/" className="text-primary-700 underline">
          Analytics
        </Link>{' '}
        page with KPI tiles, 30-day trend with a 7-day moving average, per-task-type breakdown,
        plants-at-risk ranked by days overdue, and per-member contributions for the year. Pure
        SVG/CSS, no charting library dependency.
      </>
    ),
  },
  {
    date: '2026-04-22',
    category: 'Feature',
    title: 'Perenual species data integration',
    body: (
      <>
        Smarter species autocomplete (10K+ plants), suggested watering schedules at plant creation,
        long-form care guides on each plant&rsquo;s detail page, image fallbacks, and opt-in
        seasonal pest alerts. Feature-gated by an environment variable so the app degrades cleanly
        when the integration is off.
      </>
    ),
  },
  {
    date: '2026-04-22',
    category: 'Improvement',
    title: 'Quality audit + fixes',
    body: (
      <>
        Tightened observability (X-Ray traces correlated to logs), CDN caching on public endpoints,
        per-user write-side rate limits, end-to-end coverage on the create-plant flow, language
        picker gated until non-English content is real, refactor of branchy account-deletion paths.
      </>
    ),
  },
  {
    date: '2026-04-21',
    category: 'Improvement',
    title: 'Bulk apply care templates',
    body: (
      <>
        From the Plants page, pick a template and check the plants you want to apply it to. Capped
        at 50 plants per call so the request stays small.
      </>
    ),
  },
  {
    date: '2026-04-20',
    category: 'Feature',
    title: 'Cmd-K global search',
    body: (
      <>
        Press{' '}
        <kbd className="rounded-sm border border-primary-200/70 bg-parchment px-1 font-sans text-xs">
          ⌘K
        </kbd>{' '}
        anywhere to search across plants and tasks. Results split by type; press Enter to jump.
      </>
    ),
  },
];

/** The entries this platform shows: all of them on the website, and the app without `webOnly`. */
function visibleEntries(native: boolean): Entry[] {
  return native ? ENTRIES.filter((entry) => !entry.webOnly) : ENTRIES;
}

export function ChangelogPage() {
  useMetaTags({
    title: 'Changelog — Family Greenhouse',
    description:
      "What's new in Family Greenhouse: feature releases, fixes, and reliability improvements, grouped by month, in plain language.",
  });

  const grouped = groupByMonth(visibleEntries(isNativeApp()));

  return (
    <PublicShell contentLang="en">
      <PageIntro
        eyebrow="Changelog"
        title={'What’s new'}
        lede={'Things we’ve shipped, in plain language. Most recent first.'}
      />

      <div className="mt-12 space-y-12">
        {[...grouped.entries()].map(([month, entries]) => (
          <section key={month}>
            <h2 className="font-serif text-2xl tracking-tight text-ink border-b border-primary-100/80 pb-2">
              {month}
            </h2>
            <ul className="mt-6 space-y-8">
              {entries.map((e, i) => (
                <li key={`${e.date}-${i}`}>
                  <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.15em]">
                    <span className={`rounded-full px-2 py-0.5 ${CATEGORY_STYLES[e.category]}`}>
                      {e.category}
                    </span>
                    <span className="text-gray-600 normal-case tracking-normal">
                      {formatContentDate(e.date, 'short')}
                    </span>
                  </div>
                  <h3 className="mt-2 font-serif text-xl tracking-tight text-ink">{e.title}</h3>
                  <p className="mt-2 text-base text-gray-700 leading-relaxed">{e.body}</p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </PublicShell>
  );
}
