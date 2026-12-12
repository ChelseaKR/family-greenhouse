import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PaidPlanGrid } from '@/features/pricing/PaidPlanGrid';
import {
  annualSavingPercent,
  initialInterval,
  intervalIsOffered,
  priceFor,
  resetRememberedIntervalForTests,
} from '@/features/pricing/planPricing';
import type { Plan, PlanFeatures } from '@/services/billingService';

// The tapped cadence is module memory for the page load (ADR 0042, "Yearly
// first"); tests in this file share the module, so each starts forgetful.
beforeEach(() => resetRememberedIntervalForTests());

/** Feature map with everything off, so a fixture names only what it grants. */
const NO_FEATURES: PlanFeatures = {
  awayKit: false,
  householdToolkit: false,
  plantTags: false,
  crossHomeToday: false,
  kiosk: false,
  caretakerSeats: false,
  moveDay: false,
  chat: false,
  apiKeys: false,
};

// The catalog as the API publishes it after ADR 0014: `limits` and `features`
// alongside the legacy cap fields, with `null` for unlimited.
const seedling: Plan = {
  id: 'seedling',
  name: 'Seedling',
  description: 'A couple and their plants',
  maxPlants: 20,
  maxMembers: 3,
  limits: {
    homes: 1,
    members: 3,
    plants: 20,
    tags: 0,
    analyticsHistoryDays: 30,
    sitterLinkMaxDays: 7,
    sitterLinksActive: 1,
  },
  features: { ...NO_FEATURES },
  monthlyPrice: 0,
  annualPrice: null,
  lifetimePrice: null,
};

const garden: Plan = {
  id: 'garden',
  name: 'Garden',
  description: 'A household that has to coordinate',
  maxPlants: 200,
  maxMembers: null,
  limits: {
    homes: 1,
    members: null,
    plants: 200,
    tags: 50,
    analyticsHistoryDays: null,
    sitterLinkMaxDays: 90,
    sitterLinksActive: null,
  },
  features: {
    ...NO_FEATURES,
    awayKit: true,
    householdToolkit: true,
    plantTags: true,
    moveDay: true,
    chat: true,
  },
  monthlyPrice: 2.99,
  annualPrice: 24.99,
  lifetimePrice: 149,
};

const greenhouse: Plan = {
  id: 'greenhouse',
  name: 'Greenhouse',
  description: 'Many homes, many hands',
  maxPlants: 5000,
  maxMembers: null,
  limits: {
    homes: null,
    members: null,
    plants: 5000,
    tags: null,
    analyticsHistoryDays: null,
    sitterLinkMaxDays: 90,
    sitterLinksActive: null,
  },
  features: {
    ...NO_FEATURES,
    awayKit: true,
    householdToolkit: true,
    plantTags: true,
    crossHomeToday: true,
    kiosk: true,
    caretakerSeats: true,
    moveDay: true,
    chat: true,
    apiKeys: true,
  },
  monthlyPrice: 9.99,
  annualPrice: 79.99,
  lifetimePrice: null,
};

describe('priceFor', () => {
  it('reads the amount for each cadence', () => {
    expect(priceFor(garden, 'month')).toBe(2.99);
    expect(priceFor(garden, 'year')).toBe(24.99);
    expect(priceFor(garden, 'lifetime')).toBe(149);
  });

  it('distinguishes "not sold at this cadence" from free', () => {
    // null must never collapse to 0: a blank price id is a deliberate partial
    // launch (see environments/*.tfvars), and rendering it as $0 would
    // advertise a price the API will refuse to honour.
    expect(priceFor(seedling, 'year')).toBeNull();
    expect(priceFor(seedling, 'month')).toBe(0);
    expect(priceFor(seedling, 'month')).not.toBeNull();
  });

  it('treats a withheld price as unsold rather than free', () => {
    // The server omits price fields entirely while payment activity is off.
    const withheld: Plan = { ...garden, monthlyPrice: undefined };
    expect(priceFor(withheld, 'month')).toBeNull();
  });
});

describe('PaidPlanGrid', () => {
  it('hides the interval toggle when only one cadence is on sale', () => {
    // A monthly-only launch should not show a toggle whose other tabs are
    // all-unavailable.
    const monthlyOnly: Plan = { ...garden, annualPrice: null, lifetimePrice: null };
    render(<PaidPlanGrid plans={[seedling, monthlyOnly]} />);

    expect(screen.queryByRole('group', { name: 'Billing interval' })).not.toBeInTheDocument();
    expect(screen.getByText('$2.99')).toBeInTheDocument();
  });

  it('opens on the first cadence actually offered', () => {
    // Annual-and-lifetime-only catalog must not open on an empty Monthly tab.
    const noMonthly: Plan = { ...garden, monthlyPrice: undefined };
    render(<PaidPlanGrid plans={[noMonthly]} />);

    expect(screen.getByRole('button', { name: /Yearly/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('$24.99')).toBeInTheDocument();
  });

  it('marks the household’s current tier', () => {
    render(<PaidPlanGrid plans={[seedling, garden]} currentPlanId="garden" />);
    expect(screen.getByText('Current plan')).toBeInTheDocument();
  });

  it('lists import, export and the calendar feed under the free tier, not as a paid differentiator', () => {
    // POST /plants/import, GET /me/export and the .ics feed are open to every
    // tier (import is bounded only by the plan's plant cap, which the caps
    // line already shows). The bullets are cumulative, so naming them under
    // Greenhouse claimed the lower tiers lack them — contradicting the
    // "Nothing locked away" band, which promises export to everyone.
    render(<PaidPlanGrid plans={[seedling, garden, greenhouse]} />);
    const card = (name: string) => within(screen.getByRole('heading', { name }).closest('li')!);

    expect(
      card('Seedling').getByText('Import, export and calendar feed (CSV, JSON, .ics)')
    ).toBeInTheDocument();
    expect(card('Garden').queryByText(/import|export/i)).not.toBeInTheDocument();
    expect(card('Greenhouse').queryByText(/import|export/i)).not.toBeInTheDocument();
    // The one paid-only bullet that is actually enforced stays.
    expect(card('Greenhouse').getByText('API keys that can complete tasks')).toBeInTheDocument();
  });

  it('lists no identification bullet on any tier: Garden includes none (ADR 0042)', () => {
    // #607. "Priority support" sat on the $9.99 tier with nothing behind it:
    // features/legal/SupportPage.tsx hands the one SUPPORT_EMAIL to every
    // plan, and no queue, routing rule or response-time target exists to
    // honour it. "Priority plant identification" was a mislabel of a real
    // difference — IDENTIFY_ALLOWANCES (backend/src/services/identifyBudget.ts)
    // gives Seedling 1, Garden 30 and Greenhouse 100 a month — so the bullet
    // now claims the allowance, which is what ships, and not a queue, which
    // does not exist.
    render(<PaidPlanGrid plans={[seedling, garden, greenhouse]} />);
    const card = (name: string) => within(screen.getByRole('heading', { name }).closest('li')!);

    expect(screen.queryByText(/priority/i)).not.toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toMatch(/identification/i);
    expect(
      card('Garden').queryByText('More plant identifications each month')
    ).not.toBeInTheDocument();
    // Greenhouse keeps the two differentiators that are enforced.
    expect(card('Greenhouse').getByText('Everything in Garden')).toBeInTheDocument();
    expect(
      card('Greenhouse').getByText('Unlimited homes — belong to every home you help with')
    ).toBeInTheDocument();
  });

  it('renders no call to action when the caller supplies none', () => {
    // The public pricing page and Settings pass different CTAs; the grid
    // itself must never invent a purchase path.
    render(<PaidPlanGrid plans={[seedling, garden]} />);
    expect(screen.queryByRole('button', { name: /Switch to|Buy / })).not.toBeInTheDocument();
  });
});

describe('withdrawn cadences (annual and lifetime withdrawn from sale)', () => {
  // The API publishes a withdrawn cadence as a null price — the same signal
  // as "this tier never had that cadence" — so the grid must collapse to
  // monthly without any client-side knowledge of the decision.
  const gardenMonthlyOnly: Plan = { ...garden, annualPrice: null, lifetimePrice: null };
  const greenhouseMonthlyOnly: Plan = {
    ...greenhouse,
    annualPrice: null,
    lifetimePrice: null,
  };
  const catalog = [seedling, gardenMonthlyOnly, greenhouseMonthlyOnly];

  it('reports year and lifetime as not offered when every paid tier withdraws them', () => {
    expect(intervalIsOffered(catalog, 'month')).toBe(true);
    expect(intervalIsOffered(catalog, 'year')).toBe(false);
    expect(intervalIsOffered(catalog, 'lifetime')).toBe(false);
  });

  it('renders no interval toggle and no yearly or one-time price text, only monthly amounts', () => {
    render(<PaidPlanGrid plans={catalog} />);

    // No toggle at all — not a disabled tab, not a "coming back" note.
    expect(screen.queryByRole('group', { name: 'Billing interval' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Yearly|Lifetime/ })).not.toBeInTheDocument();
    // Nothing on the page describes a cadence that cannot be bought.
    expect(screen.queryByText(/per year/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^once$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Not available/)).not.toBeInTheDocument();
    // Both paid tiers still sell monthly, at their monthly amounts.
    expect(screen.getByText('$2.99')).toBeInTheDocument();
    expect(screen.getByText('$9.99')).toBeInTheDocument();
    expect(screen.getAllByText('per month')).toHaveLength(3);
  });

  it('still shows the toggle when the API re-offers a cadence, so re-listing is a backend change', () => {
    // The client is deliberately generic: if the catalog ever publishes an
    // annual price again, the toggle returns with no frontend release.
    render(<PaidPlanGrid plans={[seedling, garden, greenhouseMonthlyOnly]} />);
    expect(screen.getByRole('group', { name: 'Billing interval' })).toBeInTheDocument();
  });
});

describe('the caps line reads homes, hands and plants (ADR 0014)', () => {
  const card = (name: string) => within(screen.getByRole('heading', { name }).closest('li')!);

  it('states one home, the member cap and the plant cap on the free tier', () => {
    render(<PaidPlanGrid plans={[seedling, garden, greenhouse]} />);
    expect(card('Seedling').getByText('1 home · 3 members · 20 plants')).toBeInTheDocument();
  });

  it('renders an unlimited cap as "unlimited", never as a number and never as 0', () => {
    // `null` is the wire's unlimited (backend/src/models/plans.ts). Rendering
    // it through a numeric path would print "0 members" — a cap of nothing —
    // which is the opposite of what it means.
    render(<PaidPlanGrid plans={[seedling, garden, greenhouse]} />);
    expect(card('Garden').getByText('1 home · Unlimited members · 200 plants')).toBeInTheDocument();
    expect(
      card('Greenhouse').getByText('Unlimited homes · Unlimited members · 5,000 plants')
    ).toBeInTheDocument();
    expect(screen.queryByText(/0 members|0 homes/)).not.toBeInTheDocument();
  });

  it('falls back to the legacy cap fields when an older backend sends no limits map', () => {
    const legacy: Plan = {
      id: 'garden',
      name: 'Garden',
      description: 'Growing families',
      maxPlants: 200,
      maxMembers: 6,
      monthlyPrice: 4.99,
    };
    render(<PaidPlanGrid plans={[legacy]} />);
    // No homes claim at all — the old shape cannot say, so the line does not
    // invent one — but the caps it does carry are still stated.
    expect(card('Garden').getByText('6 members · 200 plants')).toBeInTheDocument();
  });
});

describe('feature bullets follow the catalog flags, and only where the tier gains them', () => {
  const card = (name: string) => within(screen.getByRole('heading', { name }).closest('li')!);

  it('names the assistant on Garden and API keys on Greenhouse, each once', () => {
    render(<PaidPlanGrid plans={[seedling, garden, greenhouse]} />);
    expect(card('Garden').getByText('AI care assistant')).toBeInTheDocument();
    expect(card('Greenhouse').queryByText('AI care assistant')).not.toBeInTheDocument();
    expect(card('Greenhouse').getByText('API keys that can complete tasks')).toBeInTheDocument();
    expect(card('Seedling').queryByText(/assistant|API access/i)).not.toBeInTheDocument();
  });

  it('puts read-only API keys on Garden and write keys on Greenhouse (ADR 0052)', () => {
    const readLabel = 'Read-only API keys for dashboards and Home Assistant';
    render(
      <PaidPlanGrid
        plans={[
          seedling,
          { ...garden, features: { ...garden.features!, apiKeysRead: true } },
          { ...greenhouse, features: { ...greenhouse.features!, apiKeysRead: true } },
        ]}
      />
    );
    expect(card('Garden').getByText(readLabel)).toBeInTheDocument();
    // Cumulative lists: Greenhouse names only what it adds.
    expect(card('Greenhouse').queryByText(readLabel)).not.toBeInTheDocument();
    expect(card('Greenhouse').getByText('API keys that can complete tasks')).toBeInTheDocument();
    expect(card('Garden').queryByText('API keys that can complete tasks')).not.toBeInTheDocument();
    expect(card('Seedling').queryByText(/API keys/)).not.toBeInTheDocument();
  });

  it('claims nothing from the flags when the backend sends no features map', () => {
    const legacy: Plan = {
      id: 'greenhouse',
      name: 'Greenhouse',
      description: 'Serious plant parents',
      maxPlants: 5000,
      maxMembers: 50,
      monthlyPrice: 9.99,
    };
    render(<PaidPlanGrid plans={[legacy]} />);
    expect(
      card('Greenhouse').queryByText('API keys that can complete tasks')
    ).not.toBeInTheDocument();
  });

  it('hangs a bullet on the tier that first gains it, whatever order the catalog arrives in', () => {
    // The lists are cumulative, so "new here" has to mean a lower TIER, not
    // an earlier array index. A catalog in another order must not move the
    // assistant bullet up to Greenhouse and leave Garden claiming nothing.
    render(<PaidPlanGrid plans={[greenhouse, seedling, garden]} />);
    const card = (name: string) => within(screen.getByRole('heading', { name }).closest('li')!);
    expect(card('Garden').getByText('AI care assistant')).toBeInTheDocument();
    expect(card('Greenhouse').queryByText('AI care assistant')).not.toBeInTheDocument();
    expect(card('Greenhouse').getByText('API keys that can complete tasks')).toBeInTheDocument();
  });
});

describe('the Garden card names the Away Kit (approved 2026-11-18)', () => {
  const card = (name: string) => within(screen.getByRole('heading', { name }).closest('li')!);
  const bullets = (name: string) =>
    card(name)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
  // Garden as the live catalog publishes it: 10 sitter links of up to 90 days.
  const gardenLive: Plan = {
    ...garden,
    limits: { ...garden.limits!, sitterLinksActive: 10 },
  };

  it('lists the sitter lines right after the members line, with the catalog figures', () => {
    render(<PaidPlanGrid plans={[seedling, gardenLive, greenhouse]} />);
    expect(bullets('Garden')).toEqual([
      'Everything in Seedling',
      'Unlimited household members',
      'Sitter links of up to 90 days, with up to 10 live at once',
      'A printable care brief and photos back from your sitter',
      'Full analytics history',
      'AI care assistant',
    ]);
  });

  it('names them on Garden only: not on the free card, not again on Greenhouse', () => {
    render(<PaidPlanGrid plans={[seedling, gardenLive, greenhouse]} />);
    const brief = 'A printable care brief and photos back from your sitter';
    expect(bullets('Seedling')).not.toContain(brief);
    expect(bullets('Greenhouse')).not.toContain(brief);
    expect(bullets('Seedling')).toContain('1 sitter link at a time, up to 7 days');
  });

  it('leaves the sitter-link line out when the catalog sends no figure, and keeps the brief line', () => {
    render(<PaidPlanGrid plans={[seedling, garden, greenhouse]} />);
    expect(bullets('Garden')).toEqual([
      'Everything in Seedling',
      'Unlimited household members',
      'A printable care brief and photos back from your sitter',
      'Full analytics history',
      'AI care assistant',
    ]);
  });

  it('claims no Away Kit for a Garden whose catalog says it has none', () => {
    const noKit: Plan = {
      ...gardenLive,
      features: { ...gardenLive.features!, awayKit: false },
    };
    render(<PaidPlanGrid plans={[seedling, noKit]} />);
    expect(bullets('Garden')).toEqual([
      'Everything in Seedling',
      'Unlimited household members',
      'Full analytics history',
      'AI care assistant',
    ]);
  });
});

describe('the toggle opens on yearly (ADR 0042, "Yearly first")', () => {
  // As the API publishes it after ADR 0042: Garden monthly and yearly,
  // Greenhouse monthly only (its yearly cadence is still withdrawn).
  const greenhouseMonthlyOnly: Plan = { ...greenhouse, annualPrice: null, lifetimePrice: null };
  const catalog = [seedling, garden, greenhouseMonthlyOnly];

  it('opens on Yearly on first render, with the yearly amount and the derived saving', () => {
    render(<PaidPlanGrid plans={catalog} />);
    expect(screen.getByRole('button', { name: /Yearly/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Monthly/ })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.getByText('$24.99')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Yearly/ })).toHaveTextContent('Save ~30%');
    expect(screen.queryByText('$2.99')).not.toBeInTheDocument();
  });

  it('shows a monthly-only tier at its monthly price on the Yearly tab, marked billed monthly', () => {
    render(<PaidPlanGrid plans={catalog} />);
    const card = (name: string) => within(screen.getByRole('heading', { name }).closest('li')!);

    expect(card('Greenhouse').getByText('$9.99')).toBeInTheDocument();
    expect(card('Greenhouse').getByText('per month')).toBeInTheDocument();
    expect(card('Greenhouse').getByText('Billed monthly')).toBeInTheDocument();
    expect(card('Greenhouse').queryByText('per year')).not.toBeInTheDocument();
    expect(screen.queryByText('Not available at this interval')).not.toBeInTheDocument();
    // Only the card that fell back carries the note.
    expect(card('Garden').queryByText('Billed monthly')).not.toBeInTheDocument();
    expect(card('Garden').getByText('per year')).toBeInTheDocument();
    expect(card('Seedling').queryByText('Billed monthly')).not.toBeInTheDocument();
  });

  it('hands each card the cadence its price belongs to, so checkout matches the card', () => {
    const cta = vi.fn(() => null);
    render(<PaidPlanGrid plans={catalog} renderCta={cta} />);
    expect(cta).toHaveBeenCalledWith(expect.objectContaining({ id: 'garden' }), 'year', 24.99);
    expect(cta).toHaveBeenCalledWith(expect.objectContaining({ id: 'greenhouse' }), 'month', 9.99);
    expect(cta).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: 'greenhouse' }),
      'year',
      expect.anything()
    );
  });

  it('drops the note on the Monthly tab, where it would say nothing', async () => {
    render(<PaidPlanGrid plans={catalog} />);
    await userEvent.click(screen.getByRole('button', { name: /Monthly/ }));
    expect(screen.getByText('$9.99')).toBeInTheDocument();
    expect(screen.queryByText('Billed monthly')).not.toBeInTheDocument();
  });

  it('still says unavailable for a paid tier with neither price, never $0', () => {
    const unpriced: Plan = { ...greenhouse, monthlyPrice: null, annualPrice: null };
    render(<PaidPlanGrid plans={[seedling, garden, unpriced]} />);
    const card = within(screen.getByRole('heading', { name: 'Greenhouse' }).closest('li')!);
    expect(card.getByText('Not available at this interval')).toBeInTheDocument();
    expect(card.queryByText('Billed monthly')).not.toBeInTheDocument();
    expect(card.queryByText(/\$/)).not.toBeInTheDocument();
  });

  it('never lends a monthly price to the Lifetime tab', async () => {
    const withLifetime: Plan = { ...garden, lifetimePrice: 149 };
    render(<PaidPlanGrid plans={[seedling, withLifetime, greenhouseMonthlyOnly]} />);
    await userEvent.click(screen.getByRole('button', { name: /Lifetime/ }));
    const card = within(screen.getByRole('heading', { name: 'Greenhouse' }).closest('li')!);
    expect(card.getByText('Not available as a one-time purchase')).toBeInTheDocument();
    expect(card.queryByText('$9.99')).not.toBeInTheDocument();
  });

  it('keeps Monthly one tap away', async () => {
    render(<PaidPlanGrid plans={catalog} />);
    await userEvent.click(screen.getByRole('button', { name: /Monthly/ }));
    expect(screen.getByRole('button', { name: /Monthly/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('$2.99')).toBeInTheDocument();
    expect(screen.getByText('$9.99')).toBeInTheDocument();
    expect(screen.queryByText('$24.99')).not.toBeInTheDocument();
  });

  it('remembers the tapped cadence for this page load, in memory and not in storage', async () => {
    const localBefore = Object.keys(localStorage).sort();
    const sessionBefore = Object.keys(sessionStorage).sort();
    const cookieBefore = document.cookie;
    const first = render(<PaidPlanGrid plans={catalog} />);
    await userEvent.click(screen.getByRole('button', { name: /Monthly/ }));
    first.unmount();
    // Plan status mounting after the pricing page: the person's tap holds.
    render(<PaidPlanGrid plans={catalog} />);
    expect(screen.getByRole('button', { name: /Monthly/ })).toHaveAttribute('aria-pressed', 'true');
    // Nothing was written anywhere a reload could read it back from.
    expect(Object.keys(localStorage).sort()).toEqual(localBefore);
    expect(Object.keys(sessionStorage).sort()).toEqual(sessionBefore);
    expect(document.cookie).toBe(cookieBefore);
    // A fresh page load (the module forgets) is back on the default.
    resetRememberedIntervalForTests();
    expect(initialInterval(['month', 'year'])).toBe('year');
  });

  it('falls back to the first cadence on sale when no tier sells yearly', () => {
    const noYearly: Plan = { ...garden, annualPrice: null };
    render(<PaidPlanGrid plans={[seedling, noYearly, { ...greenhouse, annualPrice: null }]} />);
    expect(screen.getByRole('button', { name: /Monthly/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /Yearly/ })).not.toBeInTheDocument();
    expect(initialInterval(['month', 'lifetime'])).toBe('month');
    expect(initialInterval([])).toBe('month');
  });

  it('ignores a remembered cadence the catalog no longer sells', async () => {
    render(<PaidPlanGrid plans={catalog} />);
    await userEvent.click(screen.getByRole('button', { name: /Lifetime/ }));
    expect(initialInterval(['month', 'year'])).toBe('year');
  });
});

describe('the yearly saving hint is derived from the amounts (ADR 0042)', () => {
  it('says ~30% for $2.99 monthly against $24.99 yearly, never a typed 33', () => {
    expect(annualSavingPercent([seedling, garden, greenhouse])).toBe(30);
    render(<PaidPlanGrid plans={[seedling, garden]} />);
    expect(screen.getByRole('button', { name: /Yearly/ })).toHaveTextContent('Save ~30%');
    expect(document.body.textContent ?? '').not.toContain('33%');
  });

  it('states no saving when no tier offers both cadences', () => {
    expect(annualSavingPercent([seedling, { ...garden, annualPrice: null }])).toBeNull();
  });
});
