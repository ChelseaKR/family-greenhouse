import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NoCardTrialNotice, NoCardTrialNoticeView } from '@/features/billing/NoCardTrialNotice';
import {
  NO_CARD_TRIAL_ENDED_DASHBOARD_DAYS,
  NO_CARD_TRIAL_ENDING_SOON_DAYS,
  noCardTrialNoticeKind,
  type NoCardTrialPlacement,
} from '@/features/billing/noCardTrialNoticeKind';
import { formatDate } from '@/i18n/format';
import {
  billingService,
  effectivePlanId,
  type Plan,
  type PlanCatalog,
  type SubscriptionState,
} from '@/services/billingService';

vi.mock('@/services/billingService', async () => {
  const actual = await vi.importActual<typeof import('@/services/billingService')>(
    '@/services/billingService'
  );
  return {
    ...actual,
    billingService: { getCurrentSubscription: vi.fn(), listPlans: vi.fn() },
  };
});
vi.mock('@/hooks/useActiveHouseholdId', () => ({ useActiveHouseholdId: () => 'hh-1' }));
const isAdmin = vi.fn(() => false);
vi.mock('@/hooks/useActiveHouseholdRole', () => ({ useIsHouseholdAdmin: () => isAdmin() }));
const appStoreOn = vi.fn(() => false);
vi.mock('@/services/appStoreAvailability', async () => {
  const actual = await vi.importActual<typeof import('@/services/appStoreAvailability')>(
    '@/services/appStoreAvailability'
  );
  return { ...actual, appStorePurchasesAvailable: () => appStoreOn() };
});

const DAY = 24 * 60 * 60 * 1000;

const CATALOG = {
  paymentsAvailable: true,
  commercialHold: { active: false, effectiveDate: '2026-09-01' },
  plans: [
    {
      id: 'seedling',
      name: 'Seedling',
      description: '',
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
    },
    {
      id: 'garden',
      name: 'Garden',
      description: '',
      maxPlants: 200,
      maxMembers: null,
      limits: {
        homes: 1,
        members: null,
        plants: 200,
        tags: 50,
        analyticsHistoryDays: null,
        sitterLinkMaxDays: 90,
        sitterLinksActive: 10,
      },
    },
  ] as unknown as Plan[],
} as PlanCatalog;

function trialEndingIn(ms: number, state: 'active' | 'ended'): SubscriptionState {
  return {
    planId: 'seedling',
    trialAvailable: true,
    noCardTrial: { state, endsAt: new Date(Date.now() + ms).toISOString() },
  };
}

function renderNotice(placement: NoCardTrialPlacement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <NoCardTrialNotice placement={placement} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.mocked(billingService.listPlans).mockResolvedValue(CATALOG);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  isAdmin.mockReturnValue(false);
});

describe('noCardTrialNoticeKind', () => {
  const now = new Date('2026-09-25T12:00:00.000Z');
  const sub = (endsAt: string, state: 'active' | 'ended'): SubscriptionState => ({
    planId: 'seedling',
    noCardTrial: { state, endsAt },
  });

  it('says nothing for a household with no no-card trial, including one on Stripe', () => {
    expect(noCardTrialNoticeKind(undefined, 'dashboard', now)).toBeNull();
    expect(noCardTrialNoticeKind({ planId: 'seedling' }, 'dashboard', now)).toBeNull();
    expect(
      noCardTrialNoticeKind(
        { planId: 'garden', status: 'trialing', noCardTrial: null },
        'billing',
        now
      )
    ).toBeNull();
  });

  it(`starts, then warns in the last ${NO_CARD_TRIAL_ENDING_SOON_DAYS} days`, () => {
    expect(NO_CARD_TRIAL_ENDING_SOON_DAYS).toBe(3);
    expect(noCardTrialNoticeKind(sub('2026-10-04T23:30:00.000Z', 'active'), 'dashboard', now)).toBe(
      'started'
    );
    expect(noCardTrialNoticeKind(sub('2026-09-28T12:00:00.000Z', 'active'), 'dashboard', now)).toBe(
      'endingSoon'
    );
    expect(noCardTrialNoticeKind(sub('2026-09-28T12:00:00.001Z', 'active'), 'dashboard', now)).toBe(
      'started'
    );
  });

  it(`says what changed; the dashboard stops after ${NO_CARD_TRIAL_ENDED_DASHBOARD_DAYS} days, billing does not`, () => {
    expect(NO_CARD_TRIAL_ENDED_DASHBOARD_DAYS).toBe(7);
    const endedEightDaysAgo = sub('2026-09-17T12:00:00.000Z', 'ended');
    expect(noCardTrialNoticeKind(sub('2026-09-24T12:00:00.000Z', 'ended'), 'dashboard', now)).toBe(
      'ended'
    );
    expect(noCardTrialNoticeKind(endedEightDaysAgo, 'dashboard', now)).toBeNull();
    expect(noCardTrialNoticeKind(endedEightDaysAgo, 'billing', now)).toBe('ended');
  });

  it('trusts the server that a trial has ended even when the local clock disagrees', () => {
    expect(noCardTrialNoticeKind(sub('2026-10-30T00:00:00.000Z', 'ended'), 'billing', now)).toBe(
      'ended'
    );
  });
});

describe('effectivePlanId', () => {
  it('is Garden while a no-card trial runs, and the plan on file otherwise', () => {
    expect(effectivePlanId(trialEndingIn(5 * DAY, 'active'))).toBe('garden');
    expect(effectivePlanId(trialEndingIn(-DAY, 'ended'))).toBe('seedling');
    expect(effectivePlanId({ planId: 'seedling' })).toBe('seedling');
    expect(effectivePlanId({ planId: 'garden', status: 'trialing', noCardTrial: null })).toBe(
      'garden'
    );
    expect(
      effectivePlanId({
        planId: 'greenhouse',
        noCardTrial: { state: 'active', endsAt: '2999-01-01T00:00:00.000Z' },
      })
    ).toBe('greenhouse');
    expect(effectivePlanId(undefined)).toBeNull();
  });
});

describe('NoCardTrialNotice', () => {
  it('at the start: what the trial includes, that no card is needed, and when it ends', async () => {
    const sub = trialEndingIn(11 * DAY, 'active');
    vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(sub);
    renderNotice('dashboard');
    const date = formatDate(sub.noCardTrial!.endsAt, { month: 'long' });

    expect(
      await screen.findByText(`Your household is trying Garden free until ${date}`)
    ).toBeInTheDocument();
    const notice = screen.getByTestId('no-card-trial-notice');
    expect(notice).toHaveAttribute('data-kind', 'started');
    expect(notice).toHaveTextContent('No card is needed, and nothing will be charged.');
    expect(
      await screen.findByText(
        /more than 3 members, up to 200 plants, several sitter links at once of up to 90 days/
      )
    ).toBeInTheDocument();
    expect(notice).toHaveTextContent(
      'Plant identifications, leaf-health checks and the care assistant use the free plan’s monthly allowances during the trial.'
    );
    expect(notice).toHaveTextContent(
      `On ${date} the household moves to the free Seedling plan on its own. Nothing is charged, and nothing you added is deleted.`
    );
    expect(screen.getByRole('link', { name: 'Plans and billing' })).toHaveAttribute(
      'href',
      '/settings/billing'
    );
  });

  it('before the end: the date, and exactly what changes', async () => {
    const sub = trialEndingIn(2 * DAY, 'active');
    vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(sub);
    // Plans are on sale here (the catalog says so), which is what the line
    // about checkout waits for.
    isAdmin.mockReturnValue(true);
    renderNotice('billing');
    const date = formatDate(sub.noCardTrial!.endsAt, { month: 'long' });

    expect(
      await screen.findByText(`Your household’s Garden trial ends on ${date}`)
    ).toBeInTheDocument();
    expect(screen.getByTestId('no-card-trial-notice')).toHaveAttribute('data-kind', 'endingSoon');
    expect(screen.getByText('When it ends:')).toBeInTheDocument();
    expect(
      await screen.findByText(
        'Every plant stays and can still be edited. Adding a plant waits until fewer than 20 are active.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Everyone stays. Nobody new can join until the household has fewer than 3 members.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Sitter links already shared keep their task list until they expire, without the handoff brief or photo-back. A new link can cover up to 7 days, one at a time.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText('Analytics show the last 30 days. Older history is kept, not deleted.')
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Choosing a paid plan replaces this trial with a subscription, which goes through checkout and needs a card.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Plans and billing' })).not.toBeInTheDocument();
  });

  it('at fallback: what changed, and that nothing was charged or deleted', async () => {
    const sub = trialEndingIn(-DAY, 'ended');
    vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(sub);
    renderNotice('dashboard');
    const date = formatDate(sub.noCardTrial!.endsAt, { month: 'long' });

    expect(
      await screen.findByText(`Your household’s Garden trial ended on ${date}`)
    ).toBeInTheDocument();
    const notice = screen.getByTestId('no-card-trial-notice');
    expect(notice).toHaveAttribute('data-kind', 'ended');
    expect(notice).toHaveTextContent(
      'The household is on the free Seedling plan. Nothing was charged, and nothing was deleted.'
    );
    expect(await screen.findByText('What changed:')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Printed plant tags keep working when scanned. Managing and printing tags needs Garden.'
      )
    ).toBeInTheDocument();
    expect(notice).not.toHaveTextContent('No card is needed');
  });

  it('the billing-page view holds no query of its own: it renders with no QueryClient at all', () => {
    const sub = trialEndingIn(2 * DAY, 'active');
    render(
      <MemoryRouter>
        <NoCardTrialNoticeView placement="billing" subscription={sub} plans={CATALOG.plans} />
      </MemoryRouter>
    );
    expect(screen.getByTestId('no-card-trial-notice')).toHaveAttribute('data-kind', 'endingSoon');
    expect(billingService.getCurrentSubscription).not.toHaveBeenCalled();
    expect(billingService.listPlans).not.toHaveBeenCalled();
  });

  it('renders nothing for a household on a Stripe subscription or card trial', async () => {
    vi.mocked(billingService.getCurrentSubscription).mockResolvedValue({
      planId: 'garden',
      status: 'trialing',
      trialAvailable: false,
      noCardTrial: null,
    });
    const { container } = renderNotice('billing');
    await vi.waitFor(() => expect(billingService.getCurrentSubscription).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
  });

  it('leaves out every line that needs a figure the catalog has not delivered, rather than guessing it', async () => {
    vi.mocked(billingService.listPlans).mockReturnValue(new Promise(() => {}));
    const sub = trialEndingIn(2 * DAY, 'active');
    vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(sub);
    renderNotice('billing');

    const notice = await screen.findByTestId('no-card-trial-notice');
    expect(notice).toHaveTextContent('No card is needed, and nothing will be charged.');
    expect(notice).not.toHaveTextContent(/\d+ plants|\d+ days\.|\d+ members/);
    expect(screen.queryByText('When it ends:')).not.toBeInTheDocument();
  });
});

describe('NoCardTrialNotice inside the native (Capacitor) shells', () => {
  // The global the Capacitor bridge injects (lib/platform.ts reads it).
  beforeEach(() => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
    };
  });
  afterEach(() => {
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it('on Plan status: what changes, but no "choosing a paid plan goes through checkout" line', async () => {
    const sub = trialEndingIn(2 * DAY, 'active');
    vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(sub);
    // An admin with payments on, so it is the app, not a missing right to
    // buy, that leaves the line out.
    isAdmin.mockReturnValue(true);
    renderNotice('billing');
    const date = formatDate(sub.noCardTrial!.endsAt, { month: 'long' });

    expect(
      await screen.findByText(`Your household’s Garden trial ends on ${date}`)
    ).toBeInTheDocument();
    expect(screen.getByText('When it ends:')).toBeInTheDocument();
    const notice = screen.getByTestId('no-card-trial-notice');
    expect(notice).not.toHaveTextContent(/paid plan|checkout|card\./i);
  });

  it('on the dashboard: the link is named for the read-only Plan status it opens', async () => {
    const sub = trialEndingIn(11 * DAY, 'active');
    vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(sub);
    renderNotice('dashboard');

    expect(await screen.findByRole('link', { name: 'View plan status' })).toHaveAttribute(
      'href',
      '/settings/billing'
    );
    expect(screen.queryByRole('link', { name: 'Plans and billing' })).not.toBeInTheDocument();
  });

  describe('in the iPhone app with In-App Purchase on', () => {
    beforeEach(() => {
      appStoreOn.mockReturnValue(true);
    });
    afterEach(() => {
      appStoreOn.mockReturnValue(false);
      isAdmin.mockReturnValue(false);
    });

    it('an admin gets "See plans" to Plan status while the trial is ending, with no price', async () => {
      isAdmin.mockReturnValue(true);
      vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(
        trialEndingIn(2 * DAY, 'active')
      );
      renderNotice('dashboard');

      expect(await screen.findByRole('link', { name: 'See plans' })).toHaveAttribute(
        'href',
        '/settings/billing'
      );
      expect(screen.queryByRole('link', { name: 'View plan status' })).not.toBeInTheDocument();
      expect(screen.getByTestId('no-card-trial-notice').textContent).not.toContain('$');
    });

    it('an admin gets "See plans" after the trial has ended', async () => {
      isAdmin.mockReturnValue(true);
      vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(
        trialEndingIn(-DAY, 'ended')
      );
      renderNotice('dashboard');

      expect(await screen.findByRole('link', { name: 'See plans' })).toHaveAttribute(
        'href',
        '/settings/billing'
      );
    });

    it('no button in the first days of the trial: an Apple purchase would end the free days', async () => {
      isAdmin.mockReturnValue(true);
      vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(
        trialEndingIn(11 * DAY, 'active')
      );
      renderNotice('dashboard');

      expect(await screen.findByRole('link', { name: 'View plan status' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'See plans' })).not.toBeInTheDocument();
    });

    it('a member keeps the "View plan status" link and gets no button', async () => {
      vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(
        trialEndingIn(2 * DAY, 'active')
      );
      renderNotice('dashboard');

      expect(await screen.findByRole('link', { name: 'View plan status' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'See plans' })).not.toBeInTheDocument();
    });

    it('Plan status itself gets no button: the plans are already on that screen', async () => {
      isAdmin.mockReturnValue(true);
      vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(
        trialEndingIn(2 * DAY, 'active')
      );
      renderNotice('billing');

      expect(await screen.findByText('When it ends:')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'See plans' })).not.toBeInTheDocument();
    });
  });

  it('an iPhone build without In-App Purchase gives an admin no button', async () => {
    isAdmin.mockReturnValue(true);
    vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(
      trialEndingIn(2 * DAY, 'active')
    );
    renderNotice('dashboard');

    expect(await screen.findByRole('link', { name: 'View plan status' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See plans' })).not.toBeInTheDocument();
    isAdmin.mockReturnValue(false);
  });
});

/** The catalog as the API publishes it with payments on: Garden carries its price. */
const PRICED_PLANS = CATALOG.plans.map((plan) =>
  plan.id === 'garden' ? { ...plan, monthlyPrice: 4.99 } : { ...plan, monthlyPrice: 0 }
) as Plan[];

function renderView(
  sub: SubscriptionState,
  {
    placement = 'dashboard',
    canBuy = true,
    plans = PRICED_PLANS,
  }: {
    placement?: NoCardTrialPlacement;
    canBuy?: boolean;
    plans?: Plan[];
  } = {}
) {
  return render(
    <MemoryRouter>
      <NoCardTrialNoticeView
        placement={placement}
        subscription={sub}
        plans={plans}
        canBuy={canBuy}
      />
    </MemoryRouter>
  );
}

describe('NoCardTrialNotice: what keeping Garden costs, on the dashboard', () => {
  afterEach(() => isAdmin.mockReturnValue(false));

  it('offers an admin Garden at its catalog price while the trial runs and after it ends', () => {
    renderView(trialEndingIn(11 * DAY, 'active'));
    expect(screen.getByRole('link', { name: 'Keep Garden for $4.99 a month' })).toHaveAttribute(
      'href',
      '/settings/billing#change-plan'
    );
    // The plain link stays beside it.
    expect(screen.getByRole('link', { name: 'Plans and billing' })).toBeInTheDocument();
    cleanup();

    renderView(trialEndingIn(2 * DAY, 'active'));
    expect(screen.getByRole('link', { name: 'Keep Garden for $4.99 a month' })).toBeInTheDocument();
    cleanup();

    renderView(trialEndingIn(-DAY, 'ended'));
    expect(screen.getByRole('link', { name: 'Get Garden back for $4.99 a month' })).toHaveAttribute(
      'href',
      '/settings/billing#change-plan'
    );
  });

  it('names no price to a member, on Plan status, or when the catalog published none', () => {
    const sub = trialEndingIn(11 * DAY, 'active');
    renderView(sub, { canBuy: false });
    expect(screen.queryByRole('link', { name: /a month/ })).not.toBeInTheDocument();
    cleanup();

    // Settings → Billing has the plan grid directly below the notice.
    renderView(sub, { placement: 'billing' });
    expect(screen.queryByRole('link', { name: /a month/ })).not.toBeInTheDocument();
    cleanup();

    // Payments paused: the API withholds every price, and no amount is guessed.
    renderView(sub, { plans: CATALOG.plans });
    expect(screen.queryByRole('link', { name: /a month/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Plans and billing' })).toBeInTheDocument();
  });

  it('the dashboard notice offers it only to an admin, with payments on', async () => {
    vi.mocked(billingService.listPlans).mockResolvedValue({ ...CATALOG, plans: PRICED_PLANS });
    vi.mocked(billingService.getCurrentSubscription).mockResolvedValue(
      trialEndingIn(11 * DAY, 'active')
    );
    isAdmin.mockReturnValue(true);
    renderNotice('dashboard');
    expect(
      await screen.findByRole('link', { name: 'Keep Garden for $4.99 a month' })
    ).toBeInTheDocument();
    cleanup();

    vi.mocked(billingService.listPlans).mockResolvedValue({
      ...CATALOG,
      paymentsAvailable: false,
      plans: PRICED_PLANS,
    });
    renderNotice('dashboard');
    expect(await screen.findByRole('link', { name: 'Plans and billing' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /a month/ })).not.toBeInTheDocument();
  });

  it('on Plan status with no plan for sale: what changes, without the line about checkout', () => {
    // Website sales paused, or payments off: Settings passes `canBuy` false.
    const sub = trialEndingIn(2 * DAY, 'active');
    renderView(sub, { placement: 'billing', canBuy: false, plans: CATALOG.plans });
    const paused = screen.getByTestId('no-card-trial-notice');
    expect(paused).toHaveAttribute('data-kind', 'endingSoon');
    expect(screen.getByText('When it ends:')).toBeInTheDocument();
    expect(paused).not.toHaveTextContent(/checkout|needs a card/);
    cleanup();

    // Negative control: with plans on sale the same notice says it.
    renderView(sub, { placement: 'billing', canBuy: true, plans: CATALOG.plans });
    expect(screen.getByTestId('no-card-trial-notice')).toHaveTextContent(
      'Choosing a paid plan replaces this trial with a subscription, which goes through checkout and needs a card.'
    );
  });

  it('is never shown inside the apps (Guideline 3.1.1)', () => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
    };
    try {
      renderView(trialEndingIn(2 * DAY, 'active'));
      expect(screen.queryByRole('link', { name: /a month/ })).not.toBeInTheDocument();
    } finally {
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    }
  });
});

describe('NoCardTrialNotice: the household’s own plant count against its after-trial cap', () => {
  const OVER = 'no-card-trial-over-plants';
  function withPlants(
    sub: SubscriptionState,
    plantCount: number | null,
    afterMaxPlants?: number | null
  ): SubscriptionState {
    return {
      ...sub,
      noCardTrial: {
        ...sub.noCardTrial!,
        ...(afterMaxPlants === undefined ? {} : { afterMaxPlants }),
      },
      usageDetail: { plantCount, maxPlants: 200, memberCount: 2, maxMembers: null },
    };
  }

  it('before the end and after it: a household over the cap is told its own count', () => {
    for (const [ms, state] of [
      [2 * DAY, 'active'],
      [-DAY, 'ended'],
    ] as const) {
      renderView(withPlants(trialEndingIn(ms, state), 11, 8));
      expect(screen.getByTestId(OVER)).toHaveTextContent(
        'You have 11 active plants, more than Seedling’s 8. They all stay. Adding another is paused until you have fewer than 8.'
      );
      cleanup();
    }
  });

  it('says nothing about the count while the trial has days to run', () => {
    renderView(withPlants(trialEndingIn(11 * DAY, 'active'), 11, 8));
    expect(screen.queryByTestId(OVER)).not.toBeInTheDocument();
  });

  it('says nothing for a household at or under the cap', () => {
    renderView(withPlants(trialEndingIn(2 * DAY, 'active'), 8, 8));
    expect(screen.queryByTestId(OVER)).not.toBeInTheDocument();
  });

  it('uses the server’s after-trial cap, so a grandfathered household is not told it is over', () => {
    // Catalog Seedling holds 20 in this fixture; the server says 25 for this household.
    renderView(withPlants(trialEndingIn(2 * DAY, 'active'), 22, 25), { plans: CATALOG.plans });
    expect(screen.queryByTestId(OVER)).not.toBeInTheDocument();
    expect(screen.getByTestId('no-card-trial-notice')).toHaveTextContent(
      'Adding a plant waits until fewer than 25 are active.'
    );
  });

  it('shows no line when the count is unread, the cap is unlimited, or an older backend sent no cap', () => {
    for (const sub of [
      withPlants(trialEndingIn(2 * DAY, 'active'), null, 8),
      withPlants(trialEndingIn(2 * DAY, 'active'), 11, null),
      withPlants(trialEndingIn(2 * DAY, 'active'), 11),
    ]) {
      renderView(sub);
      expect(screen.queryByTestId(OVER)).not.toBeInTheDocument();
      cleanup();
    }
  });
});
