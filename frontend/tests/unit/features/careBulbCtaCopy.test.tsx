import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';

vi.mock('@/config/commercialStatus', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/commercialStatus')>()),
  PUBLIC_REGISTRATION_AVAILABLE: true,
}));

vi.mock('@/services/googleAnalytics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/googleAnalytics')>();
  return { ...actual, trackGoogleConversion: vi.fn() };
});

vi.mock('@/services/petToxicityService', () => ({
  petToxicityService: { lookup: vi.fn() },
}));

import { trackGoogleConversion } from '@/services/googleAnalytics';
import { CareGuidePage } from '@/features/care/CareGuidePage';
import { CARE_CTA_SENTENCE, careCtaSentence } from '@/features/care/careCtaCopy';

/**
 * The two holiday bulb guides put the household reason in the sign-up box
 * (owner-approved copy, 2026-12-09). Every other guide keeps the default
 * sentence, and the button and its `landing_cta_click` event do not change.
 */
const AMARYLLIS =
  'More than one person watering? Too much water can rot a bulb. Family Greenhouse shows everyone when your amaryllis was last watered, and by whom. Free for your whole home and 8 plants, no card.';
const PAPERWHITE =
  "More than one person topping up the bowl? Family Greenhouse shows everyone when it was last done, and by whom, and anyone can claim it so it's done once. Free for your whole home and 8 plants, no card.";

function renderGuide(slug: string) {
  return render(
    <MemoryRouter initialEntries={[`/care/${slug}`]}>
      <Routes>
        <Route path="/care/:slug" element={<CareGuidePage />} />
        <Route path="/register" element={<p>register</p>} />
      </Routes>
    </MemoryRouter>
  );
}

const boxSentence = () => within(screen.getByTestId('care-cta')).getByText(/./, { selector: 'p' });

afterEach(() => {
  cleanup();
  vi.mocked(trackGoogleConversion).mockClear();
});

describe('bulb guide sign-up box', () => {
  it('holds exactly the approved copy, and only for the two bulb guides', () => {
    expect(CARE_CTA_SENTENCE).toEqual({ amaryllis: AMARYLLIS, paperwhite: PAPERWHITE });
    expect(careCtaSentence('zz-plant')).toBeUndefined();
    // Not an inherited key: a slug like "constructor" must not match.
    expect(careCtaSentence('constructor')).toBeUndefined();
  });

  it.each([
    ['amaryllis', AMARYLLIS, 'amaryllis'],
    ['paperwhite', PAPERWHITE, 'paperwhite'],
  ])('shows the household sentence on /care/%s and keeps the button', (slug, sentence, plant) => {
    renderGuide(slug);
    expect(boxSentence().textContent).toBe(sentence);
    const button = within(screen.getByTestId('care-cta')).getByRole('link');
    expect(button.textContent).toBe(`Get watering reminders for your ${plant}`);
    expect(button.getAttribute('href')).toBe(`/register?plant=${slug}`);
  });

  it('still counts the box button as landing_cta_click with the plant', async () => {
    const user = userEvent.setup();
    renderGuide('amaryllis');
    await user.click(within(screen.getByTestId('care-cta')).getByRole('link'));
    expect(vi.mocked(trackGoogleConversion).mock.calls.map(([c]) => c)).toEqual([
      { name: 'landing_cta_click', source: 'care_guide', placement: 'body', plant: 'amaryllis' },
    ]);
  });

  // Negative control: a guide without its own sentence must render the
  // default, so the assertions above would fail if the override stopped
  // applying (they compare against text the default never contains).
  it('leaves every other guide on the default sentence', () => {
    renderGuide('zz-plant');
    const text = boxSentence().textContent ?? '';
    expect(text).toContain('reminds the right person in your household');
    expect(text).not.toBe(AMARYLLIS);
    expect(text).not.toBe(PAPERWHITE);
  });
});
