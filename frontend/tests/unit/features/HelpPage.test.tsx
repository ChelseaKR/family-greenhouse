import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HelpPage } from '@/features/help/HelpPage';
import { HelpTopicPage } from '@/features/help/HelpTopicPage';
import { HELP_SECTIONS, POPULAR, visibleSections } from '@/features/help/helpContent';
import {
  SITTER_LINK_MAX_DAYS_CEILING,
  sitterLinkLimitsFor,
} from '@/features/household/sitterPlanLimits';

/** The published plain-text answer for one article, by section and id. */
function articleText(sectionId: string, articleId: string): string {
  const article = HELP_SECTIONS.find((s) => s.id === sectionId)?.articles.find(
    (a) => a.id === articleId
  );
  if (!article) throw new Error(`no help article ${sectionId}#${articleId}`);
  return article.text;
}

// Partial: the auth store, which the help pages pull in, reads the bridge's
// plugin headers through this module too (hasNativePlugin), and a strict
// factory would throw on that export.
vi.mock('@/lib/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform')>()),
  isNativeApp: vi.fn(() => false),
  getNativePlatform: vi.fn(() => 'web'),
}));

import { isNativeApp } from '@/lib/platform';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/help" element={<HelpPage />} />
        <Route path="/help/:topicId" element={<HelpTopicPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('help content', () => {
  it('gives every article a plain-text twin, because that text is published as FAQ data', () => {
    // `text` feeds both the search filter and the FAQPage JSON-LD on the topic
    // pages. An empty or stub `text` publishes a blank answer to search engines
    // under a real-looking question.
    for (const section of HELP_SECTIONS) {
      for (const article of section.articles) {
        expect(article.text.trim().length, `${section.id}/${article.id}`).toBeGreaterThan(80);
      }
    }
  });

  it('keeps article ids unique so anchors in support replies stay unambiguous', () => {
    const ids = HELP_SECTIONS.flatMap((s) => s.articles.map((a) => `${s.id}#${a.id}`));
    expect(new Set(ids).size).toBe(ids.length);
    const sectionIds = HELP_SECTIONS.map((s) => s.id);
    expect(new Set(sectionIds).size).toBe(sectionIds.length);
  });

  it('points every "start here" shortcut at an article that exists', () => {
    for (const item of POPULAR) {
      const section = HELP_SECTIONS.find((s) => s.id === item.section);
      expect(section, `unknown section ${item.section}`).toBeDefined();
      expect(
        section!.articles.some((a) => a.id === item.article),
        `unknown article ${item.section}#${item.article}`
      ).toBe(true);
    }
  });

  it('hides the billing topic in native builds, which cannot sell a plan', () => {
    expect(visibleSections(false).some((s) => s.id === 'billing')).toBe(true);
    expect(visibleSections(true).some((s) => s.id === 'billing')).toBe(false);
  });

  // The iPhone app can send push notifications and sell plans through In-App
  // Purchase; the answer must not tell a reviewer the opposite, on either
  // platform. Neither switch is on in every build, so it names the condition.
  describe('the "different in the apps" answer', () => {
    const article = (native: boolean) =>
      visibleSections(native)
        .flatMap((s) => s.articles)
        .find((a) => a.id === 'mobile-apps')!;

    it.each([true, false])(
      'makes no blanket "no notifications" or "no purchases" claim (native %s)',
      (native) => {
        const { text } = article(native);
        expect(text).not.toMatch(
          /No notifications at all|No purchases|not shipped in the mobile apps/
        );
        expect(text).toContain('In-App Purchase');
        expect(text).toContain('Settings → Notifications');
      }
    );

    it('renders the same answer on the page as in its plain-text twin', () => {
      render(<>{article(true).a}</>);
      expect(screen.queryByText(/No notifications at all/)).toBeNull();
      expect(screen.getByText(/In-App Purchase/)).toBeInTheDocument();
    });
  });

  // The same rule for the billing topic. This answer used to end "Purchases are
  // not available inside the iOS and Android apps", the opposite of the answer
  // above, and with website sales paused it left a reader nowhere to buy.
  it('the "who can buy" answer names the iPhone app, on the page and in its plain-text twin', () => {
    const { a, text } = HELP_SECTIONS.find((s) => s.id === 'billing')!.articles.find(
      (article) => article.id === 'who-can-buy'
    )!;
    const { container } = render(<>{a}</>);
    for (const answer of [text, container.textContent!]) {
      expect(answer).toContain(
        'In an iPhone app version that offers Apple’s In-App Purchase, an admin can subscribe in the app. The Android app does not offer purchases.'
      );
      expect(answer).not.toContain('not available inside the iOS and Android apps');
    }
  });

  describe('the identify-photo answer (ADR 0042)', () => {
    const article = (native: boolean) =>
      visibleSections(native)
        .flatMap((s) => s.articles)
        .find((a) => a.id === 'identify-photo')!;

    it('on the website states the pack, its price, and that Garden has nothing to reset', () => {
      const { text } = article(false);
      expect(text).toContain(
        'Identification is sold as a 20-identification pack for $1.99; it is not included in Garden.'
      );
      expect(text).toContain('Settings then Billing');
      expect(text).toContain('Garden has no monthly allowance');
      expect(text).not.toMatch(/0 on Garden/);
    });

    it('in the apps states no price and no place to buy (Guideline 3.1.1)', () => {
      const { text } = article(true);
      expect(text).toContain("Plant identification isn't included in Garden.");
      expect(text).toContain('1 identification on Seedling, 100 on Greenhouse');
      expect(text).not.toMatch(/\$\d|pack|Billing|one-time purchase/i);
    });

    it('renders the same split on the page, not only in the plain-text twin', () => {
      vi.mocked(isNativeApp).mockReturnValue(true);
      const { unmount } = render(<>{article(true).a}</>);
      expect(screen.queryByText(/\$1\.99/)).toBeNull();
      expect(screen.queryByText(/Settings → Billing/)).toBeNull();
      expect(screen.getByText(/isn.t included in Garden/)).toBeInTheDocument();
      unmount();
      vi.mocked(isNativeApp).mockReturnValue(false);
      render(<>{article(false).a}</>);
      expect(screen.getByText(/\$1\.99/)).toBeInTheDocument();
    });
  });

  // The help text is fixed when its module loads, so the paused state is read
  // from a fresh copy of the module with the status switched.
  describe('while website sales are paused', () => {
    const LEAD =
      'New paid plans, gifts and identification packs are not sold on the website right now. ';

    async function pausedHelp() {
      vi.resetModules();
      vi.doMock('@/config/commercialStatus', async (importOriginal) => ({
        ...(await importOriginal<typeof import('@/config/commercialStatus')>()),
        WEB_SALES_PAUSED: true,
        PAID_PLANS_PAUSED_ON_WEB: true,
      }));
      return import('@/features/help/helpContent');
    }
    afterEach(() => {
      vi.doUnmock('@/config/commercialStatus');
      vi.resetModules();
    });

    // [article, how its answer still begins, what the line comes right before]
    it.each([
      ['whats-free', 'The free Seedling plan', 'People are free on every plan.'],
      ['who-can-buy', 'Only an admin of that household', 'Plans belong to households'],
      ['billing-cadence', `${LEAD}Garden is $2.99 a month`, 'Garden is $2.99 a month'],
      ['free-trial', 'Yes, two kinds.', 'If you choose a paid plan during those 14 days'],
    ])(
      'answers %s first and says once that nothing is sold, on the page and in its plain-text twin',
      async (id, begins, before) => {
        const billing = (await pausedHelp())
          .visibleSections(false)
          .find((s) => s.id === 'billing')!;
        const article = billing.articles.find((a) => a.id === id)!;
        const { container } = render(<>{article.a}</>);
        for (const answer of [article.text, container.textContent!]) {
          expect(answer.startsWith(begins)).toBe(true);
          expect(answer).toContain(LEAD + before);
          expect(answer.split(LEAD)).toHaveLength(2);
        }
      }
    );

    it('does not say identification is sold in the answer that says packs are not', async () => {
      const billing = (await pausedHelp()).visibleSections(false).find((s) => s.id === 'billing')!;
      const { a, text } = billing.articles.find((article) => article.id === 'whats-free')!;
      const { container } = render(<>{a}</>);
      for (const answer of [text, container.textContent!]) {
        expect(answer).toContain('Plant identification is not part of the Garden plan. Export');
        expect(answer).not.toContain('sold separately');
      }
      // Negative control: with sales open the answer points at the pack.
      expect(articleText('billing', 'whats-free')).toContain(
        'Plant identification is not part of the Garden plan: it is sold separately as a pack (see the identification question above). Export'
      );
    });

    it('leaves the answers an existing customer needs as they are', async () => {
      const billing = (await pausedHelp()).visibleSections(false).find((s) => s.id === 'billing')!;
      for (const id of ['cancel', 'after-cancel', 'billing-questions']) {
        const article = billing.articles.find((a) => a.id === id)!;
        expect(article.text, id).toBe(articleText('billing', id));
        expect(article.text, id).not.toContain('not sold on the website');
      }
    });

    it('gives the website the identification answer with no price and no place to buy', async () => {
      const { visibleSections: paused } = await pausedHelp();
      const { text, a } = paused(false)
        .flatMap((s) => s.articles)
        .find((article) => article.id === 'identify-photo')!;
      expect(text).toContain("Plant identification isn't included in Garden.");
      expect(text).not.toMatch(/\$\d|pack|Billing|one-time purchase/i);
      render(<>{a}</>);
      expect(screen.queryByText(/\$1\.99/)).toBeNull();
      // The website keeps its billing topic; the apps still have none.
      expect(paused(false).some((s) => s.id === 'billing')).toBe(true);
      expect(paused(true).some((s) => s.id === 'billing')).toBe(false);
    });

    it('negative control: with sales open no answer carries the line', () => {
      for (const section of visibleSections(false)) {
        for (const article of section.articles) {
          expect(article.text, article.id).not.toContain('not sold on the website');
        }
      }
      expect(articleText('billing', 'billing-cadence').startsWith('Garden is $2.99 a month')).toBe(
        true
      );
    });
  });

  // docs/mobile.md, "Store payment rules": nothing in the apps sends a reader
  // to the website to pay. The limits topic is shown in the apps, and its
  // mobile-apps answer once ended "Use the website for anything to do with
  // billing."
  it('never points a reader in the apps to the website for billing', () => {
    for (const section of visibleSections(true)) {
      for (const article of section.articles) {
        expect(article.text, `${section.id}#${article.id}`).not.toMatch(
          /\b(use|on|visit|go to|open) (the|our) (website|web)\b|in a (web )?browser to (pay|buy|upgrade)/i
        );
      }
    }
    expect(articleText('limits', 'mobile-apps')).toMatch(
      /plans aren’t bought or changed in the app/
    );
  });

  // The plan facts in these answers are also published as FAQPage JSON-LD, so
  // a stale number here is a wrong answer served to search engines as well as
  // to the person who came looking for it. Both articles below had drifted
  // from the catalog: `household-full` named caps of 6/6/50 and sent the
  // reader to Greenhouse, and the sitter articles named a 60-day ceiling that
  // has never existed in `sitterPlanLimits`.

  it('answers "the household is full" with the caps the catalog actually enforces', () => {
    const article = articleText('households', 'household-full');

    // backend/src/models/plans.ts: members are UNLIMITED on every tier since
    // ADR 0050, so no plan can be the reason a join is refused. The retired
    // numbers must not come back, and neither may an upsell: sending the
    // reader to a paid tier for a cap that does not exist bills them for
    // nothing.
    expect(article).toMatch(/no plan limits how many people share a household/i);
    expect(article).not.toMatch(/holds two people/i);
    expect(article).not.toMatch(/\b6 on (Seedling|Garden)\b/i);
    expect(article).not.toMatch(/\b50 on Greenhouse\b/i);
    expect(article).not.toMatch(/move to (Garden|Greenhouse)/i);

    // What can actually stop a join is the invite (ADR 0047): 5 people per
    // link, 1 per emailed invitation, 7 days.
    expect(article).toMatch(/invite link admits up to 5 people/i);
    expect(article).toMatch(/after 7 days/i);

    // The billing topic must agree: no member figure on the free plan.
    expect(articleText('billing', 'whats-free')).toMatch(/everyone in it and up to 8 plants/i);
    expect(articleText('billing', 'whats-free')).not.toMatch(/up to 2 members/i);
  });

  // Not a stale number this time, but a privacy assurance a household acts on,
  // and it has now been rewritten twice in opposite directions — so read the
  // history before changing it again.
  //
  // #609 found this answer telling every household flatly that a sitter sees
  // no "plant or task notes, photos", while the Away Kit brief was in fact
  // handing over the photo and, through `resolveCareNote`, the plant's
  // free-text notes whenever no care rule was written. The fix then was to
  // make the help page disclose the notes, and this test was written to hold
  // it there.
  //
  // #709 settled it the other way, and settled it in code: the privacy policy
  // had always promised that a sitter link does not expose plant private
  // notes, and a published promise outranks a fallback, so the fallback was
  // removed rather than the sentence. The brief now carries the house rule
  // (`careRule`) and nothing else, and a plant without one reads as having no
  // note. So the assertions below are inverted ON PURPOSE: what this test used
  // to require the page to admit, it now requires the page to deny, because
  // the behaviour underneath it changed. The photo half is untouched — a
  // sitter on Garden or Greenhouse does still see it.
  it('says the Away Kit brief shows the house rule and the photo, and NOT the plant’s notes', () => {
    const article = articleText('sitters', 'sitter-sees');

    // The absolutes retired by #609 stay retired: the brief does show photos,
    // and it lists every plant in active care, not only the ones with a task
    // due.
    expect(article).not.toMatch(/plant or task notes, photos/i);
    expect(article).not.toMatch(/cannot even see plants that have nothing due/i);

    // Task notes are private on both surfaces — a brief task carries only
    // taskId, type, due date and overdue — and since #709 plant notes are too.
    expect(article).toMatch(/task notes/i);
    expect(article).toMatch(/plant notes/i);

    // What the brief adds, and which plans add it.
    expect(article).toMatch(/Garden and Greenhouse/);
    expect(article).toMatch(/latest photo/i);
    expect(article).toMatch(/house rule/i);

    // The claim that must not come back: the notes fallback, in either the
    // page's words or the ones #609 put here.
    expect(article).not.toMatch(/plant notes and plant photos/i);
    expect(article).not.toMatch(/the plant.s own notes,? word for word/i);

    // Rule 2 of helpContent.tsx: `text` is a plain-text twin of `a`. A twin
    // that kept the old disclosure would publish it as FAQPage JSON-LD under a
    // corrected on-page answer, which is the worse half to get wrong.
    const rendered = renderAt('/help/sitters').container.textContent ?? '';
    expect(rendered).toMatch(/Garden and Greenhouse/);
    expect(rendered).toMatch(/latest photo/i);
    expect(rendered).toMatch(/house rule/i);
    expect(rendered).not.toMatch(/plant notes and plant photos/i);
  });

  it('does not promise a sitter cannot send photos, which the Away Kit lets them do', () => {
    // POST /sitter/:token/photos (backend/src/handlers/tasks/sitterPhotos.ts)
    // is admitted on any plan with the Away Kit, and SitterPhotoBack renders
    // the control for it on the sitter's own page.
    const article = articleText('sitters', 'sitter-can-do');
    expect(article).not.toMatch(/upload photos/i);
    expect(article).toMatch(/send you a photo/i);
    expect(article).toMatch(/Garden and Greenhouse/);
  });

  it('names only sitter-link windows that a plan actually allows', () => {
    // Derived from the client's own mirror of the catalog rather than
    // restated, so a future change to the caps fails here instead of leaving
    // the help pages quietly wrong again.
    const planDays = (['seedling', 'garden', 'greenhouse'] as const).map(
      (id) => sitterLinkLimitsFor(id)!.maxDays
    );
    expect(planDays).toContain(SITTER_LINK_MAX_DAYS_CEILING);
    // 14 is the create form's suggested default (SitterLinksCard.tsx).
    const allowed = new Set([...planDays, 14]);

    const sitters = HELP_SECTIONS.find((s) => s.id === 'sitters')!;
    for (const article of sitters.articles) {
      for (const [, n] of article.text.matchAll(/\b(\d+)\s+days?\b/g)) {
        expect(allowed, `${article.id} names a ${n}-day window no plan grants`).toContain(
          Number(n)
        );
      }
    }
  });
});

describe('HelpPage', () => {
  it('renders answers into the DOM while collapsed, so find-in-page and crawlers see them', () => {
    renderAt('/help');
    // The cancellation answer must be present without anyone opening anything.
    expect(
      screen.getByText(/only place a live subscription can be changed or canceled/i)
    ).toBeInTheDocument();
  });

  it('uses real disclosure widgets rather than a JS-only accordion', () => {
    const { container } = renderAt('/help');
    const details = container.querySelectorAll('details');
    expect(details.length).toBeGreaterThan(20);
    // Native <details> is keyboard-operable for free; nothing should be forced
    // open, and more than one may be opened at a time.
    details.forEach((d) => expect(d.open).toBe(false));
  });

  it('filters on answer text, not just on the question wording', async () => {
    const user = userEvent.setup();
    renderAt('/help');
    // "Former member" appears only in answer bodies.
    await user.type(screen.getByLabelText(/search the help pages/i), 'Former member');
    expect(await screen.findByText(/answers? match/i)).toBeInTheDocument();
    expect(screen.getByText(/How do I remove someone from my household\?/i)).toBeInTheDocument();
    expect(screen.queryByText(/Is there a dark mode\?/i)).not.toBeInTheDocument();
  });

  it('offers a way out instead of a blank page when nothing matches', async () => {
    const user = userEvent.setup();
    renderAt('/help');
    await user.type(screen.getByLabelText(/search the help pages/i), 'zzzzqqq');
    const empty = screen.getByText(/Nothing here matches/i);
    expect(empty).toBeInTheDocument();
    // The dead end offers both a way back to browsing and a human to email.
    expect(within(empty).getByRole('button', { name: /full list/i })).toBeInTheDocument();
    expect(
      within(empty).getByRole('link', { name: /support@familygreenhouse\.net/i })
    ).toBeInTheDocument();
  });

  it('drops billing questions from search inside the native shell', async () => {
    vi.mocked(isNativeApp).mockReturnValue(true);
    try {
      const user = userEvent.setup();
      renderAt('/help');
      await user.type(screen.getByLabelText(/search the help pages/i), 'cancel');
      expect(screen.queryByText(/^How do I cancel\?$/)).not.toBeInTheDocument();
    } finally {
      vi.mocked(isNativeApp).mockReturnValue(false);
    }
  });
});

describe('HelpTopicPage', () => {
  it('renders one topic with a heading per question and a stable anchor id', () => {
    const { container } = renderAt('/help/sitters');
    const sitters = HELP_SECTIONS.find((s) => s.id === 'sitters')!;
    for (const article of sitters.articles) {
      const heading = container.querySelector(`h2#${CSS.escape(article.id)}`);
      expect(heading, `missing anchor for ${article.id}`).not.toBeNull();
      expect(heading!.textContent).toBe(article.q);
    }
  });

  it('publishes FAQ structured data whose answers match the rendered ones', () => {
    renderAt('/help/billing');
    const script = document.querySelector('script[type="application/ld+json"]');
    expect(script).not.toBeNull();
    const payload = JSON.parse(script!.textContent!);
    // The payload is a @graph now that the page also emits a BreadcrumbList,
    // so the FAQPage is a node inside it rather than the root.
    const graph = payload['@graph'] as { '@type': string; mainEntity?: unknown[] }[];
    const faq = graph.find((node) => node['@type'] === 'FAQPage')!;
    expect(faq).toBeDefined();
    const billing = HELP_SECTIONS.find((s) => s.id === 'billing')!;
    expect(faq.mainEntity).toHaveLength(billing.articles.length);
    const cancel = (faq.mainEntity as { name: string; acceptedAnswer: { text: string } }[]).find(
      (q) => q.name === 'How do I cancel?'
    )!;
    expect(cancel.acceptedAnswer.text).toContain('Manage subscription');
  });

  it('publishes a breadcrumb trail for the topic page', () => {
    renderAt('/help/billing');
    const payload = JSON.parse(
      document.querySelector('script[type="application/ld+json"]')!.textContent!
    );
    const crumbs = (payload['@graph'] as { '@type': string; itemListElement?: unknown[] }[]).find(
      (node) => node['@type'] === 'BreadcrumbList'
    )!;
    expect(crumbs).toBeDefined();
    const names = (crumbs.itemListElement as { name: string; position: number }[]).map(
      (c) => c.name
    );
    const billing = HELP_SECTIONS.find((s) => s.id === 'billing')!;
    expect(names).toEqual(['Home', 'Help', billing.title]);
  });

  it('sends an unknown topic to a signposted dead end rather than a blank page', () => {
    renderAt('/help/not-a-topic');
    expect(screen.getByText(/We don’t have that topic/i)).toBeInTheDocument();
    // The page's own list; the site footer has lists of its own.
    const list = within(screen.getByRole('main')).getByRole('list');
    expect(within(list).getAllByRole('link').length).toBe(HELP_SECTIONS.length);
    // A valid-looking URL that resolves to nothing must not be indexed.
    expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex, nofollow'
    );
  });
});
