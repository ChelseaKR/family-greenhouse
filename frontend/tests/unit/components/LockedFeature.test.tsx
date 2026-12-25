import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { delay, http, HttpResponse } from 'msw';
import { AskToUpgrade, LockedFeature } from '@/components/LockedFeature';
import { formatNameList } from '@/utils/nameList';
import { useAuthStore } from '@/store/authStore';
import { server } from '../../msw/server';

const API = 'http://localhost:4000';

// Website sales are open unless a test flips this (tests/setup.ts starts every file that way).
const build = vi.hoisted(() => ({ webSalesPaused: false }));
vi.mock('@/config/commercialStatus', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/commercialStatus')>()),
  get PAID_PLANS_PAUSED_ON_WEB() {
    return build.webSalesPaused;
  },
}));

const PLANS = [
  { id: 'seedling', name: 'Seedling', description: '', maxPlants: 10, maxMembers: 6 },
  {
    id: 'garden',
    name: 'Garden',
    description: '',
    maxPlants: 500,
    maxMembers: 6,
    monthlyPrice: 4.99,
  },
  {
    id: 'greenhouse',
    name: 'Greenhouse',
    description: '',
    maxPlants: 5000,
    maxMembers: 50,
    monthlyPrice: 9.99,
  },
];

function roster(members: Array<{ userId: string; name: string; role: 'admin' | 'member' }>) {
  return {
    id: 'hh-1',
    name: 'Home',
    createdAt: '',
    createdBy: 'u-admin',
    members: members.map((m) => ({ ...m, joinedAt: '' })),
  };
}

function signIn(role: 'admin' | 'member') {
  useAuthStore.setState({
    accessToken: 'access-1',
    user: {
      id: 'u-me',
      email: 'me@example.com',
      name: 'Sam',
      householdId: 'hh-1',
      householdRole: role,
    },
    activeHouseholdId: 'hh-1',
  });
  server.use(
    http.get(`${API}/me/households`, () =>
      HttpResponse.json([{ householdId: 'hh-1', name: 'Home', role, joinedAt: '' }])
    )
  );
}

function stubReads({
  paymentsAvailable = true,
  webSalesPaused = false,
  planId = 'seedling',
  plans = PLANS as Array<Record<string, unknown>>,
  members = [
    { userId: 'u-admin', name: 'Maria', role: 'admin' as const },
    { userId: 'u-me', name: 'Sam', role: 'member' as const },
  ],
} = {}) {
  server.use(
    http.get(`${API}/billing/plans`, () =>
      HttpResponse.json({
        paymentsAvailable,
        webSalesPaused,
        commercialHold: { active: false, effectiveDate: '2026-09-01' },
        plans,
      })
    ),
    http.get(`${API}/billing/me`, () => HttpResponse.json({ planId })),
    http.get(`${API}/households/hh-1`, () => HttpResponse.json(roster(members)))
  );
}

function renderLocked(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    ...render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>{ui}</MemoryRouter>
      </QueryClientProvider>
    ),
    // Exposed so a test can wait on the SUBSCRIPTION read having settled
    // rather than on the absence of something, which is true on the first
    // tick whether or not the code under test is right.
    queryClient,
  };
}

describe('formatNameList', () => {
  it('joins names the way the locale reads them', () => {
    expect(formatNameList(['Maria'], 'en')).toBe('Maria');
    expect(formatNameList(['Maria', 'Tom'], 'en')).toBe('Maria and Tom');
    expect(formatNameList(['Maria', 'Tom', 'Sam'], 'en')).toBe('Maria, Tom, and Sam');
    expect(formatNameList(['Maria', 'Tom'], 'es')).toBe('Maria y Tom');
    expect(formatNameList([], 'en')).toBe('');
  });
});

describe('LockedFeature', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the feature LOCKED for a member: what it is, which plan includes it, and a one-tap ask naming the admin', async () => {
    signIn('member');
    stubReads();
    renderLocked(
      <LockedFeature feature="chat">Ask about your plants in plain language.</LockedFeature>
    );

    expect(await screen.findByRole('heading', { name: 'Plant care chat' })).toBeInTheDocument();
    expect(screen.getByText('Ask about your plants in plain language.')).toBeInTheDocument();
    expect(await screen.findByTestId('locked-included')).toHaveTextContent(
      'Included with Garden — $4.99 a month for the whole household'
    );
    expect(await screen.findByRole('button', { name: 'Ask Maria to upgrade' })).toBeEnabled();
    expect(screen.queryByRole('link', { name: 'Change plan' })).not.toBeInTheDocument();
  });

  it('names every admin when the household has more than one', async () => {
    signIn('member');
    stubReads({
      members: [
        { userId: 'u-admin', name: 'Maria', role: 'admin' },
        { userId: 'u-admin-2', name: 'Tom', role: 'admin' },
        { userId: 'u-me', name: 'Sam', role: 'member' },
      ],
    });
    renderLocked(<LockedFeature feature="api_keys" />);

    expect(
      await screen.findByRole('button', { name: 'Ask Maria and Tom to upgrade' })
    ).toBeInTheDocument();
    // Read-only API keys start at Garden (ADR 0052), so that is the tier named.
    expect(await screen.findByTestId('locked-included')).toHaveTextContent(/Included with Garden/);
  });

  it('sends the ask for THIS feature and reports who was told', async () => {
    signIn('member');
    stubReads();
    const bodies: unknown[] = [];
    server.use(
      http.post(`${API}/households/hh-1/upgrade-requests`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(
          {
            feature: 'chat',
            targetPlanId: 'garden',
            requestedAt: '2026-09-03T10:00:00.000Z',
            nextAllowedAt: '2026-09-10T10:00:00.000Z',
            admins: [{ userId: 'u-admin', name: 'Maria' }],
            emailDelivered: true,
            pushDelivered: false,
          },
          { status: 201 }
        );
      })
    );
    renderLocked(<LockedFeature feature="chat" />);

    await userEvent.click(await screen.findByRole('button', { name: 'Ask Maria to upgrade' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Sent. Maria will get a note in the app and by email.'
    );
    expect(bodies).toEqual([{ feature: 'chat' }]);
    expect(screen.queryByRole('button', { name: /upgrade/ })).not.toBeInTheDocument();
  });

  it('does not claim an email went out when the server says it did not', async () => {
    signIn('member');
    stubReads();
    server.use(
      http.post(`${API}/households/hh-1/upgrade-requests`, () =>
        HttpResponse.json(
          {
            feature: 'chat',
            targetPlanId: 'garden',
            requestedAt: '2026-09-03T10:00:00.000Z',
            nextAllowedAt: '2026-09-10T10:00:00.000Z',
            admins: [{ userId: 'u-admin', name: 'Maria' }],
            emailDelivered: false,
            pushDelivered: true,
          },
          { status: 201 }
        )
      )
    );
    renderLocked(<AskToUpgrade feature="chat" />);

    await userEvent.click(await screen.findByRole('button', { name: 'Ask Maria to upgrade' }));

    expect(await screen.findByRole('status')).toHaveTextContent(/the email could not be sent/);
  });

  it('shows when the member can ask again after the server rate-limits the repeat', async () => {
    signIn('member');
    stubReads();
    server.use(
      http.post(`${API}/households/hh-1/upgrade-requests`, () =>
        HttpResponse.json(
          {
            message: 'You already asked for this recently.',
            details: { nextAllowedAt: '2026-09-10T10:00:00.000Z' },
          },
          { status: 429 }
        )
      )
    );
    renderLocked(<AskToUpgrade feature="chat" />);

    await userEvent.click(await screen.findByRole('button', { name: 'Ask Maria to upgrade' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /You already asked about this\. You can ask again on Sep 10, 2026\./
    );
    // The button stays so a later week's ask is still one tap away.
    expect(screen.getByRole('button', { name: 'Ask Maria to upgrade' })).toBeInTheDocument();
  });

  it('gives an admin the change-plan link instead of an ask', async () => {
    signIn('admin');
    stubReads({
      members: [
        { userId: 'u-me', name: 'Sam', role: 'admin' },
        { userId: 'u-2', name: 'Maria', role: 'member' },
      ],
    });
    renderLocked(<LockedFeature feature="chat" />);

    expect(await screen.findByRole('link', { name: 'Change plan' })).toHaveAttribute(
      'href',
      '/settings/billing#change-plan'
    );
    expect(screen.queryByRole('button', { name: /upgrade/ })).not.toBeInTheDocument();
  });

  // The whole sentence. It may not go on to say that the feature is out of
  // reach: a gift code and the iPhone app's In-App Purchase still unlock it.
  const NO_ASK =
    'New paid plans are not sold on the website right now, so a request to upgrade can’t be sent.';

  it('offers no ask while the API says payments are paused', async () => {
    signIn('member');
    stubReads({ paymentsAvailable: false });
    renderLocked(<LockedFeature feature="chat" />);

    expect(await screen.findByText(NO_ASK)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /upgrade/ })).not.toBeInTheDocument();
  });

  // Website sales paused: the API still reports payments on (the iPhone app
  // sells through Apple) and adds `webSalesPaused`. On the website that is
  // "nothing to buy here", for the member's ask and for the admin's link.
  it('offers a member no ask while website sales are paused', async () => {
    signIn('member');
    stubReads({ webSalesPaused: true });
    renderLocked(<LockedFeature feature="chat" />);

    expect(await screen.findByText(NO_ASK)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /upgrade/ })).not.toBeInTheDocument();
    // No price either: the catalog's amounts are withheld with the sale.
    expect(screen.getByTestId('locked-included')).toHaveTextContent('Included with Garden');
    expect(screen.getByTestId('locked-included')).not.toHaveTextContent('$');
  });

  it('sends an admin to no plan grid while website sales are paused', async () => {
    signIn('admin');
    stubReads({
      webSalesPaused: true,
      members: [{ userId: 'u-me', name: 'Sam', role: 'admin' }],
    });
    renderLocked(<LockedFeature feature="chat" />);

    expect(await screen.findByText('New paid plans are paused')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Change plan' })).not.toBeInTheDocument();
    expect(screen.queryByText(/you can change the household’s plan/)).not.toBeInTheDocument();
    expect(screen.getByTestId('locked-included')).not.toHaveTextContent('$');
  });

  // The build knows about the pause before the plan list answers, and still
  // knows when it never does: neither moment may offer a way to buy.
  describe('before the plan list answers, or when it fails', () => {
    afterEach(() => {
      build.webSalesPaused = false;
    });
    const NO_ANSWER = [
      {
        when: 'is still loading',
        status: 'pending',
        plans: async () => {
          await delay('infinite');
          return HttpResponse.json({});
        },
      },
      {
        when: 'has failed',
        status: 'error',
        plans: () => HttpResponse.json({ message: 'nope' }, { status: 500 }),
      },
    ];
    async function renderWithNoPlanList(
      role: 'admin' | 'member',
      { status, plans }: (typeof NO_ANSWER)[number]
    ) {
      let asked = 0;
      signIn(role);
      stubReads(role === 'admin' ? { members: [{ userId: 'u-me', name: 'Sam', role }] } : {});
      server.use(
        http.get(`${API}/billing/plans`, () => {
          asked += 1;
          return plans();
        })
      );
      const { queryClient } = renderLocked(<LockedFeature feature="chat" />);
      // Not before the request has gone out, and (for a failure) come back.
      await waitFor(() => {
        expect(asked).toBeGreaterThan(0);
        expect(queryClient.getQueryState(['plans'])?.status).toBe(status);
      });
    }

    it.each(NO_ANSWER)('admin, sales paused, the list $when: no link', async (answer) => {
      build.webSalesPaused = true;
      await renderWithNoPlanList('admin', answer);

      expect(await screen.findByText('New paid plans are paused')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Change plan' })).not.toBeInTheDocument();
    });

    it.each(NO_ANSWER)('admin, sales open, the list $when: the link', async (answer) => {
      await renderWithNoPlanList('admin', answer);

      expect(await screen.findByRole('link', { name: 'Change plan' })).toBeInTheDocument();
      expect(screen.queryByText('New paid plans are paused')).not.toBeInTheDocument();
    });

    it.each(NO_ANSWER)('member, sales paused, the list $when: no ask', async (answer) => {
      build.webSalesPaused = true;
      await renderWithNoPlanList('member', answer);

      expect(await screen.findByText(NO_ASK)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /upgrade/ })).not.toBeInTheDocument();
    });

    it.each(NO_ANSWER)('member, sales open, the list $when: an ask that waits', async (answer) => {
      await renderWithNoPlanList('member', answer);

      expect(await screen.findByRole('button', { name: /upgrade/ })).toBeDisabled();
      expect(screen.queryByText(NO_ASK)).not.toBeInTheDocument();
    });
  });

  it('never guesses a TIER: a failed subscription read names no plan on a cap feature', async () => {
    // `plant_cap` is one of the two features (with `member_cap`) whose target
    // tier is resolved from the household's CURRENT caps rather than from a
    // fixed minimum, so the current plan is load-bearing input. With the read
    // defaulted to 'seedling', this rendered "Included with Garden — $4.99 a
    // month" — which for a household actually on Greenhouse is a downgrade
    // offered as the fix, with a price on it. The catalog read succeeds here,
    // so the only thing missing is the tier: absence of the line is therefore
    // attributable to the subscription read alone.
    signIn('member');
    stubReads();
    server.use(
      http.get(`${API}/billing/me`, () => HttpResponse.json({ message: 'boom' }, { status: 500 }))
    );
    const { queryClient } = renderLocked(<LockedFeature feature="plant_cap" />);

    // Positive end-state: the subscription query has actually run and failed,
    // and the card has finished rendering around it.
    await waitFor(() =>
      expect(queryClient.getQueryState(['subscription', 'hh-1'])?.status).toBe('error')
    );
    expect(
      await screen.findByRole('heading', { name: 'Room for more plants' })
    ).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Ask Maria to upgrade' })).toBeEnabled();

    // Only now is the absence meaningful.
    expect(screen.queryByTestId('locked-included')).not.toBeInTheDocument();
    expect(screen.queryByText(/Included with/)).not.toBeInTheDocument();
  });

  it('names the yearly price first when the plan sells yearly, the price its Change plan opens on', async () => {
    // ADR 0042: the plan grid opens on Yearly. A card that named only the
    // monthly price sent an admin to a different number.
    const yearly = PLANS.map((plan) =>
      plan.id === 'garden' ? { ...plan, monthlyPrice: 2.99, annualPrice: 24.99 } : plan
    );
    signIn('admin');
    stubReads({
      plans: yearly,
      members: [{ userId: 'u-me', name: 'Sam', role: 'admin' }],
    });
    renderLocked(<LockedFeature feature="plant_cap" />);

    expect(await screen.findByTestId('locked-included')).toHaveTextContent(
      'Included with Garden — $24.99 a year or $2.99 a month for the whole household'
    );
    expect(await screen.findByRole('link', { name: 'Change plan' })).toHaveAttribute(
      'href',
      '/settings/billing#change-plan'
    );
  });

  it('keeps the monthly sentence for a tier with no yearly price, and for a yearly price of null', async () => {
    // Greenhouse sells monthly only; the API publishes `annualPrice: null`
    // for a cadence whose Stripe price is not configured.
    const noYearly = PLANS.map((plan) =>
      plan.id === 'garden' ? { ...plan, monthlyPrice: 2.99, annualPrice: null } : plan
    );
    signIn('member');
    stubReads({ plans: noYearly });
    renderLocked(<LockedFeature feature="plant_cap" />);

    expect(await screen.findByTestId('locked-included')).toHaveTextContent(
      'Included with Garden — $2.99 a month for the whole household'
    );
    expect(screen.getByTestId('locked-included')).not.toHaveTextContent(/a year/);
  });

  it('names the tier once the subscription read settles', async () => {
    // The control for the test above: same feature, same catalog, a settled
    // read — the line must still appear, so the fix is "wait", not "delete".
    signIn('member');
    stubReads({ planId: 'seedling' });
    renderLocked(<LockedFeature feature="plant_cap" />);

    expect(await screen.findByTestId('locked-included')).toHaveTextContent(
      'Included with Garden — $4.99 a month for the whole household'
    );
  });

  it('never guesses a name: a failed roster read asks "your household admin"', async () => {
    signIn('member');
    stubReads();
    server.use(
      http.get(`${API}/households/hh-1`, () =>
        HttpResponse.json({ message: 'boom' }, { status: 500 })
      )
    );
    renderLocked(<AskToUpgrade feature="chat" />);

    expect(
      await screen.findByRole('button', { name: 'Ask your household admin to upgrade' })
    ).toBeInTheDocument();
  });

  describe('inside the native (Capacitor) shells', () => {
    beforeEach(() => {
      // Simulate the global the Capacitor bridge injects (lib/platform.ts
      // reads it instead of importing @capacitor/core).
      (window as unknown as { Capacitor?: unknown }).Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
      };
    });

    afterEach(() => {
      build.webSalesPaused = false;
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    });

    it.each(['admin', 'member'] as const)(
      'never cites the website’s pause to a signed-in %s',
      async (role) => {
        build.webSalesPaused = true;
        signIn(role);
        stubReads(role === 'admin' ? { members: [{ userId: 'u-me', name: 'Sam', role }] } : {});
        renderLocked(<LockedFeature feature="chat" />);

        expect(
          await screen.findByText("Plan changes aren't available in the app.")
        ).toBeInTheDocument();
        expect(document.body.textContent).not.toMatch(/paused|not sold on the website/);
      }
    );

    it('shows what the feature is, with no price and no ask, for a member (Guideline 3.1.1)', async () => {
      signIn('member');
      stubReads();
      renderLocked(
        <LockedFeature feature="chat">Ask about your plants in plain language.</LockedFeature>
      );

      expect(await screen.findByRole('heading', { name: 'Plant care chat' })).toBeInTheDocument();
      expect(screen.getByText('Ask about your plants in plain language.')).toBeInTheDocument();
      expect(
        await screen.findByText("Plan changes aren't available in the app.")
      ).toBeInTheDocument();
      expect(screen.queryByTestId('locked-included')).not.toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/\$\s*\d/);
      expect(screen.queryByRole('button', { name: /upgrade/i })).not.toBeInTheDocument();
    });

    it('shows the same neutral notice for an admin, with no Change plan link', async () => {
      signIn('admin');
      stubReads({
        members: [
          { userId: 'u-me', name: 'Sam', role: 'admin' },
          { userId: 'u-2', name: 'Maria', role: 'member' },
        ],
      });
      renderLocked(<LockedFeature feature="chat" />);

      expect(
        await screen.findByText("Plan changes aren't available in the app.")
      ).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Change plan' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('locked-included')).not.toBeInTheDocument();
    });
  });
});
