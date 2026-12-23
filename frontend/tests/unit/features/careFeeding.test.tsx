import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';

import { CareGuidePage } from '@/features/care/CareGuidePage';
import { CARE_GUIDES, findCareGuide, type CareGuide } from '@/features/care/careGuides';
import { careFeeding } from '@/features/care/careFeeding';
import { toCareGuide } from '@/features/care/careGuideContent';
import { registerHrefForGuide } from '@/features/onboarding/guidePlantHandoff';

/**
 * "How often to fertilize <plant>" on the care guides.
 *
 * The answers are the 42 lines Chelsea approved word for word on 2026-12-18
 * (growth/houseplant-handbook-2026-12-18/data/feeding-lines-approved.json),
 * plus 3 for batch 7 approved on 2026-12-19 (lady palm, staghorn fern, basil).
 * Each was written from a page the guide already cites. These tests hold the
 * parts that can drift: every answer still points at one of its guide's own
 * citations, says nothing the approval excluded, and is shown only where it
 * exists.
 */

const FED = CARE_GUIDES.filter((g) => g.feeding);

/** Words the approved lines were filtered against: doses, strengths, pets, chemicals. */
const EXCLUDED =
  /\b(dilute\w*|strength|label|rate|dose\w*|npk|\d+-\d+-\d+|superphosphate|fluorine|pets?|cats?|dogs?|toxic\w*|safe|poison\w*)\b/i;

function renderGuide(slug: string) {
  return render(
    <MemoryRouter initialEntries={[`/care/${slug}`]}>
      <Routes>
        <Route path="/care/:slug" element={<CareGuidePage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('care guide feeding answers', () => {
  it('covers the 45 guides with an approved line', () => {
    expect(FED).toHaveLength(45);
  });

  it('resolves every source to a citation the guide already lists', () => {
    for (const g of FED) {
      const resolved = careFeeding(g);
      expect(resolved, g.slug).toBeDefined();
      expect(
        resolved!.sources.map((s) => s.url),
        g.slug
      ).toEqual(g.feeding!.sources);
    }
  });

  it('dates the reading, not in the future and not before the guide was reviewed', () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const g of FED) {
      expect(g.feeding!.read, g.slug).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(g.feeding!.read <= today, g.slug).toBe(true);
      expect(g.feeding!.read >= g.reviewed, g.slug).toBe(true);
      // The answer changed the page, so the page's modification date moved with it.
      expect(g.updated >= g.feeding!.read, g.slug).toBe(true);
    }
  });

  it('gives no dose, strength or pet claim, and stays one short paragraph', () => {
    for (const g of FED) {
      const answer = g.feeding!.answer;
      expect(answer, g.slug).not.toMatch(EXCLUDED);
      const words = answer.split(/\s+/).length;
      expect(words, g.slug).toBeGreaterThanOrEqual(4);
      expect(words, g.slug).toBeLessThanOrEqual(35);
    }
  });

  it('negative control: an answer whose source is not cited by the guide is withheld', () => {
    const pothos = findCareGuide('pothos')!;
    const broken: CareGuide = {
      ...pothos,
      feeding: { ...pothos.feeding!, sources: ['https://extension.example.edu/not-cited'] },
    };
    expect(careFeeding(broken)).toBeUndefined();
    expect(careFeeding({ ...pothos, feeding: undefined })).toBeUndefined();
  });

  it('negative control: the excluded-word check catches a dose', () => {
    expect('Feed monthly at half strength.').toMatch(EXCLUDED);
    expect('Feed monthly with a 20-20-20 fertilizer.').toMatch(EXCLUDED);
  });
});

describe('the prerendered JSON', () => {
  it('round-trips a guide with a feeding answer', () => {
    const pothos = findCareGuide('pothos')!;
    const parsed = toCareGuide(JSON.parse(JSON.stringify(pothos)), 'pothos');
    expect(parsed?.feeding).toEqual(pothos.feeding);
  });

  it('rejects a feeding source that is not an https URL', () => {
    const pothos = findCareGuide('pothos')!;
    const tampered = {
      ...pothos,
      feeding: { ...pothos.feeding!, sources: ['javascript:alert(1)'] },
    };
    expect(toCareGuide(JSON.parse(JSON.stringify(tampered)), 'pothos')).toBeUndefined();
  });
});

describe('CareGuidePage feeding section', () => {
  it('prints the answer under its question, names the source and links to sign-up', () => {
    const pothos = findCareGuide('pothos')!;
    renderGuide('pothos');
    const section = screen.getByTestId('care-feeding');
    expect(
      within(section).getByRole('heading', { name: 'How often to fertilize a pothos' })
    ).toBeInTheDocument();
    expect(screen.getByTestId('care-feeding-answer')).toHaveTextContent(pothos.feeding!.answer);
    for (const source of careFeeding(pothos)!.sources) {
      expect(within(section).getByRole('link', { name: source.publisher })).toHaveAttribute(
        'href',
        source.url
      );
    }
    expect(screen.getByTestId('care-feeding-cta')).toHaveAttribute(
      'href',
      registerHrefForGuide('pothos')
    );
    expect(screen.getByTestId('care-sources')).toHaveTextContent(
      'The watering, feeding, light and humidity advice'
    );
  });

  it('shows no feeding section on a guide whose sources give no feeding advice', () => {
    const unfed = CARE_GUIDES.find((g) => !g.feeding)!;
    renderGuide(unfed.slug);
    expect(screen.queryByTestId('care-feeding')).toBeNull();
    expect(screen.getByTestId('care-sources')).toHaveTextContent(
      'The watering, light and humidity advice'
    );
  });
});
