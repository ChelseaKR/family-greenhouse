import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';

import { CareGuidePage } from '@/features/care/CareGuidePage';
import { CARE_GUIDES } from '@/features/care/careGuides';
import { sentenceName } from '@/features/care/plantNames';
import { wateringAnswer } from '@/features/care/wateringAnswer';
import { registerHrefForGuide } from '@/features/onboarding/guidePlantHandoff';
import { PET_TOXICITY } from '../../../../backend/src/models/petToxicity';

/**
 * The template's inline-link handling. `careGuides.ts` prose is `string`
 * rendered straight into JSX, so a path written in the copy used to reach the
 * reader as literal characters — "the free pet-safe checker at /pet-safe" with
 * nothing clickable. These cases pin the two halves of the fix: an anchor in
 * the DOM, and the same sentence WITHOUT the markup in the JSON-LD.
 */
function renderGuide(slug: string) {
  return render(
    <MemoryRouter initialEntries={[`/care/${slug}`]}>
      <Routes>
        <Route path="/care/:slug" element={<CareGuidePage />} />
      </Routes>
    </MemoryRouter>
  );
}

/** A guide whose copy links the checker. */
const LINKED = CARE_GUIDES.find((g) =>
  Object.values(g.sections)
    .flat()
    .some((t) => t.includes('](/pet-safe)'))
)!;

/** A guide with link markup inside a FAQ answer, which FAQPage also publishes. */
const LINKED_FAQ = CARE_GUIDES.find((g) => g.faqs.some((f) => f.a.includes('](/')))!;

describe('CareGuidePage inline links', () => {
  it('renders a real anchor for a path written in the prose', () => {
    renderGuide(LINKED.slug);
    const link = screen.getAllByRole('link', { name: /free pet-safe (checker|tool)/i })[0]!;
    expect(link).toHaveAttribute('href', '/pet-safe');
  });

  it('never renders the link markup as visible text', () => {
    const { container } = renderGuide(LINKED.slug);
    expect(container.textContent).not.toContain('](/pet-safe)');
    // The bare path is what readers saw before withLinks existed.
    expect(container.textContent).not.toMatch(/\sat \/pet-safe/);
  });

  it('publishes the FAQ answer to search engines without the markup', () => {
    const { container } = renderGuide(LINKED_FAQ.slug);
    const script = container.ownerDocument.querySelector('script[type="application/ld+json"]');
    expect(script).not.toBeNull();
    const graph = JSON.parse(script!.textContent!)['@graph'] as {
      '@type': string;
      mainEntity?: { acceptedAnswer: { text: string } }[];
    }[];
    const faq = graph.find((node) => node['@type'] === 'FAQPage')!;
    for (const question of faq.mainEntity!) {
      expect(question.acceptedAnswer.text).not.toContain('](');
      expect(question.acceptedAnswer.text).not.toMatch(/\[[^\]]+\]/);
    }
    // The prose survives, only the syntax is stripped.
    const linked = LINKED_FAQ.faqs.find((f) => f.a.includes('](/'))!;
    const anchor = /\[([^\]]+)\]/.exec(linked.a)![1]!;
    const answers = faq.mainEntity!.map((q) => q.acceptedAnswer.text).join(' ');
    expect(answers).toContain(anchor);
  });
});

/**
 * The dates a care guide publishes.
 *
 * `reviewed` (facts last checked) was being emitted as `datePublished` AND
 * `dateModified` AND the sitemap's `<lastmod>`, so an edit that did not
 * re-verify anything left all three behind the content — 80 days behind on
 * six guides after #649 and #651 landed. `updated` is now the modification
 * date, and the page prints both so the claim is one a reader can check.
 */
describe('CareGuidePage content dates', () => {
  const graphOf = (container: HTMLElement) => {
    const script = container.ownerDocument.querySelector('script[type="application/ld+json"]');
    return JSON.parse(script!.textContent!)['@graph'] as Record<string, unknown>[];
  };

  /** A guide whose content changed after it was last reviewed. */
  const DRIFTED = CARE_GUIDES.find((g) => g.updated !== g.reviewed)!;

  it('reports the modification date, not the review date, as dateModified', () => {
    const { container } = renderGuide(DRIFTED.slug);
    const article = graphOf(container).find((n) => n['@type'] === 'Article')!;
    expect(article.dateModified).toBe(DRIFTED.updated);
    expect(article.dateModified).not.toBe(DRIFTED.reviewed);
  });

  it('emits article:modified_time from the same field', () => {
    const { container } = renderGuide(DRIFTED.slug);
    const tag = container.ownerDocument.querySelector('meta[property="article:modified_time"]');
    expect(tag?.getAttribute('content')).toBe(DRIFTED.updated);
  });

  it('shows the reader the dates its markup claims', () => {
    const { container } = renderGuide(DRIFTED.slug);
    const times = [...container.querySelectorAll('time')].map((t) => t.getAttribute('datetime'));
    expect(times).toContain(DRIFTED.reviewed);
    expect(times).toContain(DRIFTED.updated);
  });

  it('prints the day the date literal names, not the day before it', () => {
    // `new Date('2026-09-05').toLocaleDateString()` is UTC midnight rendered
    // in the host's zone, so it prints the 4th anywhere west of UTC — every
    // US reader, and a mismatch between the UTC-built prerender and the same
    // page after hydration. vitest.config.ts pins TZ to America/New_York, so
    // this assertion is live: the naive call fails it.
    const { container } = renderGuide(DRIFTED.slug);
    const [year, , day] = DRIFTED.updated.split('-');
    const rendered = [...container.querySelectorAll('time')].find(
      (t) => t.getAttribute('datetime') === DRIFTED.updated
    )!.textContent!;
    expect(rendered).toMatch(new RegExp(`\\b${Number(day)}, ${year}\\b`));
  });
});

describe('CareGuidePage care sources', () => {
  it('links every care source with the date it was read, on every guide', () => {
    for (const guide of CARE_GUIDES) {
      const { container, unmount } = renderGuide(guide.slug);
      const block = container.querySelector('[data-testid="care-sources"]');
      expect(block, guide.slug).not.toBeNull();
      const links = [...block!.querySelectorAll('a')];
      expect(
        links.map((a) => a.getAttribute('href')),
        guide.slug
      ).toEqual(guide.careSources.map((s) => s.url));
      const times = [...block!.querySelectorAll('time')].map((t) => t.getAttribute('datetime'));
      expect(times, guide.slug).toEqual(guide.careSources.map((s) => s.accessed));
      unmount();
    }
  });
});

/**
 * The pet answer on the page and in its structured data. It comes only from
 * the cited table (careToxicity.ts): a verdict with its ASPCA listing linked
 * beside it, or "Unknown". FAQPage carries the pet question only when it is
 * cited for every animal.
 */
describe('CareGuidePage pet toxicity', () => {
  type Graph = {
    '@type': string;
    mainEntity?: { name: string; acceptedAnswer: { text: string } }[];
  }[];
  const faqNames = (container: HTMLElement) => {
    const script = container.ownerDocument.querySelector('script[type="application/ld+json"]');
    const graph = JSON.parse(script!.textContent!)['@graph'] as Graph;
    return graph.find((n) => n['@type'] === 'FAQPage')!.mainEntity!;
  };
  const section = (container: HTMLElement) =>
    container.querySelector('[data-testid="care-toxicity"]') as HTMLElement;

  it('prints a cited verdict with its ASPCA listing, and marks it up', () => {
    const { container } = renderGuide('pothos');
    const cats = section(container).querySelector('[data-claim="cats"]')!;
    expect(cats.getAttribute('data-state')).toBe('toxic');
    expect(cats.textContent).toMatch(/^Toxic\./);
    expect(section(container).querySelector('[data-testid="toxicity-caution"]')).toBeNull();
    const source = cats.querySelector('a')!;
    expect(source.getAttribute('href')).toBe(
      'https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/golden-pothos'
    );
    expect(source.textContent).toBe('ASPCA, Golden Pothos (Epipremnum aureum)');
    expect(screen.getByRole('link', { name: /pothos pet-safety page/i }).getAttribute('href')).toBe(
      '/pet-safe/pothos'
    );

    const question = faqNames(container).find((q) => /toxic to cats and dogs/.test(q.name))!;
    expect(question.name).toBe('Is a pothos toxic to cats and dogs?');
    expect(question.acceptedAnswer.text).toMatch(/^Yes\. The ASPCA lists Golden Pothos/);
  });

  it('says "Unknown" for a plant with no listing, and keeps it out of the markup', () => {
    const { container } = renderGuide('zz-plant');
    for (const animal of ['cats', 'dogs']) {
      const line = section(container).querySelector(`[data-claim="${animal}"]`)!;
      expect(line.getAttribute('data-state')).toBe('not-assessed');
      expect(line.textContent).toMatch(/^Unknown\./);
      expect(line.querySelector('a')).toBeNull();
    }
    // Shown to the reader...
    expect(screen.getByText('Is a ZZ plant toxic to cats and dogs?')).toBeInTheDocument();
    // ...but not published as structured data, because nothing cites it.
    expect(faqNames(container).map((q) => q.name)).not.toContain(
      'Is a ZZ plant toxic to cats and dogs?'
    );
    expect(section(container).textContent).not.toMatch(/non-toxic|pet-safe|\bsafe\b to/i);
    // The plain caution, with a dialable poison-control link.
    const caution = section(container).querySelector('[data-testid="toxicity-caution"]')!;
    expect(caution.textContent).toMatch(
      /^ZZ plant isn’t on the ASPCA’s list, so we can’t give a verdict\. Keep it out of reach of pets, and if a pet eats some, call your vet or the ASPCA Animal Poison Control Center \(888-426-4435\)\./
    );
    expect(caution.querySelector('a')!.getAttribute('href')).toBe('tel:+18884264435');
  });

  it('never states a verdict for people', () => {
    const { container } = renderGuide('dieffenbachia');
    const people = section(container).querySelector('[data-claim="people"]')!;
    expect(people.getAttribute('data-state')).toBe('not-assessed');
    expect(people.textContent).toMatch(/^Not covered by our source\./);
    expect(people.querySelector('a')!.getAttribute('href')).toBe('tel:+18002221222');
  });

  it('negative control: removing a listing turns the page to "Unknown" and drops the markup', () => {
    const entry = PET_TOXICITY.find((e) => e.slug === 'pothos')!;
    const saved = entry.aspcaListing;
    try {
      entry.aspcaListing = undefined;
      // Prove the sabotage landed before reading anything off the page.
      expect(PET_TOXICITY.find((e) => e.slug === 'pothos')!.aspcaListing).toBeUndefined();
      const { container } = renderGuide('pothos');
      const cats = section(container).querySelector('[data-claim="cats"]')!;
      expect(cats.getAttribute('data-state')).toBe('not-assessed');
      expect(cats.textContent).toMatch(/^Unknown\./);
      expect(
        section(container).querySelector('[data-testid="toxicity-caution"]')!.textContent
      ).toMatch(/^Pothos isn’t on the ASPCA’s list/);
      // The hand-written quick fact still says "Toxic", but the page must not
      // promote it to a cited verdict or into the structured data.
      expect(faqNames(container).map((q) => q.name)).not.toContain(
        'Is a pothos toxic to cats and dogs?'
      );
      expect(screen.queryByRole('link', { name: /pet-safety page/i })).toBeNull();
    } finally {
      entry.aspcaListing = saved;
    }
    expect(PET_TOXICITY.find((e) => e.slug === 'pothos')!.aspcaListing).toBeDefined();
  });

  it('negative control: a new guide loses its markup when its listing is removed', () => {
    const entry = PET_TOXICITY.find((e) => e.slug === 'poinsettia')!;
    const saved = entry.aspcaListing;
    const intact = renderGuide('poinsettia');
    expect(faqNames(intact.container).map((q) => q.name)).toContain(
      'Is a poinsettia toxic to cats and dogs?'
    );
    intact.unmount();
    try {
      entry.aspcaListing = undefined;
      expect(PET_TOXICITY.find((e) => e.slug === 'poinsettia')!.aspcaListing).toBeUndefined();
      const { container } = renderGuide('poinsettia');
      expect(
        section(container).querySelector('[data-claim="cats"]')!.getAttribute('data-state')
      ).toBe('not-assessed');
      expect(faqNames(container).map((q) => q.name)).not.toContain(
        'Is a poinsettia toxic to cats and dogs?'
      );
    } finally {
      entry.aspcaListing = saved;
    }
    expect(PET_TOXICITY.find((e) => e.slug === 'poinsettia')!.aspcaListing).toBeDefined();
  });

  it('renders the lily guide’s two different verdicts, and a negative control removes them', () => {
    const entry = PET_TOXICITY.find((e) => e.slug === 'lily')!;
    const saved = entry.aspcaListing;
    const intact = renderGuide('lily');
    const claim = (c: HTMLElement, animal: string) =>
      section(c).querySelector(`[data-claim="${animal}"]`)!.getAttribute('data-state');
    expect(claim(intact.container, 'cats')).toBe('toxic');
    expect(claim(intact.container, 'dogs')).toBe('non-toxic');
    expect(faqNames(intact.container).map((q) => q.name)).toContain(
      'Is a true lily toxic to cats and dogs?'
    );
    intact.unmount();
    try {
      entry.aspcaListing = undefined;
      expect(PET_TOXICITY.find((e) => e.slug === 'lily')!.aspcaListing).toBeUndefined();
      const { container } = renderGuide('lily');
      expect(claim(container, 'cats')).toBe('not-assessed');
      expect(claim(container, 'dogs')).toBe('not-assessed');
      expect(faqNames(container).map((q) => q.name)).not.toContain(
        'Is a true lily toxic to cats and dogs?'
      );
    } finally {
      entry.aspcaListing = saved;
    }
    expect(PET_TOXICITY.find((e) => e.slug === 'lily')!.aspcaListing).toBeDefined();
  });

  it('marks up every FAQ it shows except an unsourced pet answer, and nothing else', () => {
    // The guides whose plant has no ASPCA listing of its own.
    const UNLISTED = new Set([
      'zz-plant',
      'string-of-pearls',
      'prayer-plant',
      'croton',
      'chinese-money-plant',
      'air-plant',
      'tradescantia',
      'birds-nest-fern',
    ]);
    for (const guide of CARE_GUIDES) {
      const { container, unmount } = renderGuide(guide.slug);
      const shown = [...container.querySelectorAll('article dl dt')]
        .map((dt) => dt.textContent!)
        .filter((t) => t.endsWith('?'));
      const marked = faqNames(container).map((q) => q.name);
      for (const name of marked) expect(shown, `${guide.slug}: ${name}`).toContain(name);
      const petQuestion = shown.find((t) => /toxic to cats and dogs\?$/.test(t))!;
      expect(petQuestion, guide.slug).toBeDefined();
      expect(marked.includes(petQuestion), guide.slug).toBe(!UNLISTED.has(guide.slug));
      unmount();
    }
  });
});

describe('CareGuidePage structure', () => {
  it('answers propagation, humidity and related plants on every guide', () => {
    for (const guide of CARE_GUIDES) {
      const { container, unmount } = renderGuide(guide.slug);
      const headings = [...container.querySelectorAll('h2')].map((h) => h.textContent!);
      expect(
        headings.some((h) => h.startsWith('How to propagate')),
        guide.slug
      ).toBe(true);
      expect(headings, guide.slug).toContain('Light and humidity');
      expect(headings, guide.slug).toContain('Related plants');
      // The holiday list at the foot of the page is a section of /care links
      // too (holidayGuidesOnCarePages.test.tsx); it is not the related plants.
      const related = [...container.querySelectorAll('section a[href^="/care/"]')]
        .filter((a) => !a.closest('[aria-labelledby="care-holiday-guides"]'))
        .map((a) => a.getAttribute('href'));
      expect(related, guide.slug).toEqual(guide.related.map((s) => `/care/${s}`));
      expect(
        container.ownerDocument.querySelector('link[rel="canonical"]')?.getAttribute('href'),
        guide.slug
      ).toBe(`https://familygreenhouse.net/care/${guide.slug}`);
      unmount();
    }
  });
});

/**
 * The answer and the one call to action sit above the summary. Searchers ask
 * "how often to water <plant>", and the water line used to come after a
 * paragraph of personality; the sign-up link came after the FAQ.
 */
describe('CareGuidePage answer and call to action', () => {
  it('puts the at-a-glance answer, then one plant-named reminder link, before the summary', () => {
    for (const guide of CARE_GUIDES) {
      const { container, unmount } = renderGuide(guide.slug);
      const glance = container.querySelector(`aside[aria-label="${guide.commonName} at a glance"]`);
      const cta = container.querySelector('[data-testid="care-cta"]');
      const summary = [...container.querySelectorAll('p')].find(
        (p) => p.textContent === guide.summary
      );
      expect(glance, guide.slug).not.toBeNull();
      expect(cta, guide.slug).not.toBeNull();
      expect(summary, guide.slug).toBeDefined();
      expect(glance!.textContent, guide.slug).toContain(guide.quickFacts.water);
      const follows = (a: Node, b: Node) =>
        Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(follows(glance!, cta!), guide.slug).toBe(true);
      expect(follows(cta!, summary!), guide.slug).toBe(true);

      // The site header's own sign-up link is chrome. The page body has two,
      // both to the same place: one beside the water answer, one in the box,
      // plus a third under the feeding answer on guides that have one.
      const href = registerHrefForGuide(guide.slug);
      expect(href, guide.slug).toBe(`/register?plant=${guide.slug}`);
      const registers = container.querySelectorAll('main a[href^="/register"]');
      expect(
        [...registers].map((a) => a.getAttribute('href')),
        guide.slug
      ).toEqual(guide.feeding ? [href, href, href] : [href, href]);
      expect(registers[0]!.textContent, guide.slug).toBe(
        `Remind me to water my ${sentenceName(guide.commonName)} →`
      );
      expect(glance!.contains(registers[0]!), guide.slug).toBe(true);
      expect(registers[1]!.textContent, guide.slug).toBe(
        `Get watering reminders for your ${sentenceName(guide.commonName)}`
      );
      unmount();
    }
  });
});

describe('CareGuidePage heading', () => {
  /**
   * `heading` is set only where Search Console showed a narrower question
   * than "<Name> care" (2026-10-29). Google asks that the Article headline
   * match the visible one, so the two must move together.
   */
  it('renders a guide’s heading as the H1 and the Article headline', () => {
    const headed = CARE_GUIDES.filter((g) => g.heading);
    expect(headed.map((g) => g.slug)).toContain('zz-plant');
    for (const guide of [...headed, CARE_GUIDES.find((g) => !g.heading)!]) {
      const { container, unmount } = renderGuide(guide.slug);
      const expected = guide.heading ?? `${guide.commonName} care`;
      expect(screen.getByRole('heading', { level: 1 }).textContent, guide.slug).toBe(expected);
      const script = container.ownerDocument.querySelector('script[type="application/ld+json"]');
      const graph = JSON.parse(script!.textContent!)['@graph'] as {
        '@type': string;
        headline?: string;
      }[];
      expect(graph.find((node) => node['@type'] === 'Article')!.headline, guide.slug).toBe(
        expected
      );
      unmount();
    }
  });

  it('keeps every heading about the plant it is on', () => {
    for (const guide of CARE_GUIDES.filter((g) => g.heading)) {
      expect(guide.heading!.toLowerCase(), guide.slug).toContain(guide.commonName.toLowerCase());
    }
  });
});

describe('CareGuidePage sign-up links carry the plant', () => {
  it('sends every guide’s plant to /register?plant=<slug>, preset or not', () => {
    for (const [slug, expected] of [
      ['zz-plant', '/register?plant=zz-plant'],
      ['monstera', '/register?plant=monstera'],
      ['aloe-vera', '/register?plant=aloe-vera'],
      // Not one of the first run's one-tap plants: carried since 2026-11-21,
      // and the first run starts with its name instead (IA decision D3).
      ['bird-of-paradise', '/register?plant=bird-of-paradise'],
      ['peperomia', '/register?plant=peperomia'],
    ] as const) {
      const { container, unmount } = renderGuide(slug);
      const hrefs = [...container.querySelectorAll('main a[href^="/register"]')].map((a) =>
        a.getAttribute('href')
      );
      const feeds = Boolean(CARE_GUIDES.find((g) => g.slug === slug)!.feeding);
      expect(hrefs, slug).toEqual(feeds ? [expected, expected, expected] : [expected, expected]);
      unmount();
    }
  });
});

/**
 * Answer-first watering section (2026-11-07). The care pages rank around 9 to
 * 10 for "how often to water <plant>" and Google answers that on the results
 * page, so the page has to offer the passage it quotes: the question as a
 * heading and, directly under it, one complete paragraph that answers it.
 */
describe('CareGuidePage short watering answer', () => {
  it('has a "How often should I water" FAQ of quotable length on every guide', () => {
    for (const guide of CARE_GUIDES) {
      const answer = wateringAnswer(guide);
      expect(answer, guide.slug).toBeDefined();
      const words = answer!.split(/\s+/).length;
      expect(words, `${guide.slug}: ${words} words`).toBeGreaterThanOrEqual(20);
      expect(words, `${guide.slug}: ${words} words`).toBeLessThanOrEqual(60);
    }
  });

  it('prints that answer as the first paragraph under the watering heading', () => {
    for (const guide of CARE_GUIDES) {
      const { container, unmount } = renderGuide(guide.slug);
      const heading = [...container.querySelectorAll('article h2')].find((h) =>
        h.textContent!.startsWith('How often to water')
      );
      expect(heading, guide.slug).toBeDefined();
      const next = heading!.nextElementSibling!;
      expect(next.tagName, guide.slug).toBe('P');
      expect(next.getAttribute('data-testid'), guide.slug).toBe('care-water-answer');
      const expected = wateringAnswer(guide)!.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
      expect(next.textContent, guide.slug).toBe(expected);
      // The longer watering prose follows it, unchanged.
      expect(next.nextElementSibling!.textContent, guide.slug).toBe(
        guide.sections.watering[0]!.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      );

      // The markup publishes the same words a reader sees under the heading.
      const script = container.ownerDocument.querySelector('script[type="application/ld+json"]');
      const graph = JSON.parse(script!.textContent!)['@graph'] as {
        '@type': string;
        mainEntity?: { name: string; acceptedAnswer: { text: string } }[];
      }[];
      const faq = graph.find((n) => n['@type'] === 'FAQPage')!;
      const marked = faq.mainEntity!.find((q) => /^how often should i water\b/i.test(q.name));
      expect(marked?.acceptedAnswer.text, guide.slug).toBe(expected);
      unmount();
    }
  });

  it('prints nothing in its place for a guide without the FAQ entry', () => {
    const guide = CARE_GUIDES.find((g) => g.slug === 'pothos')!;
    const saved = guide.faqs;
    guide.faqs = saved.filter((f) => !/^how often should i water\b/i.test(f.q));
    try {
      const { container } = renderGuide(guide.slug);
      expect(container.querySelector('[data-testid="care-water-answer"]')).toBeNull();
    } finally {
      guide.faqs = saved;
    }
  });
});
