import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { DoubleCareCard } from '@/features/analytics/DoubleCareCard';
import type { DailyAnalytics } from '@/services/householdService';
import { NATIVE_PURCHASES_METHODS } from '@/services/appStoreAvailability';

// Website sales are open unless a test flips this (tests/setup.ts starts every file that way).
const build = vi.hoisted(() => ({ webSalesPaused: false }));
vi.mock('@/config/commercialStatus', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/commercialStatus')>()),
  get PAID_PLANS_PAUSED_ON_WEB() {
    return build.webSalesPaused;
  },
}));

function renderCard(props: { loading: boolean; daily: DailyAnalytics | undefined }) {
  return render(
    <MemoryRouter>
      <DoubleCareCard {...props} />
    </MemoryRouter>
  );
}

const daily = (doubleCare?: DailyAnalytics['doubleCare']): DailyAnalytics => ({
  days: 30,
  series: [],
  doubleCare,
});

describe('DoubleCareCard', () => {
  afterEach(() => {
    build.webSalesPaused = false;
  });

  it('shows a real count when the server counted', () => {
    renderCard({
      loading: false,
      daily: daily({ status: 'ok', month: '2026-09', confirmedDuplicates: 3 }),
    });
    expect(screen.getByText('3 confirmed duplicates')).toBeInTheDocument();
    expect(screen.getByText(/September 2026/)).toBeInTheDocument();
  });

  it('shows a real zero only when the server said ok', () => {
    renderCard({
      loading: false,
      daily: daily({ status: 'ok', month: '2026-09', confirmedDuplicates: 0 }),
    });
    expect(screen.getByText('No double-care confirmed yet this month.')).toBeInTheDocument();
  });

  it('never renders a failed read as zero — analytics failed, field missing, or unavailable', () => {
    const unavailable = 'We couldn’t check double-care just now.';
    const { unmount: a } = renderCard({ loading: false, daily: undefined });
    expect(screen.getByText(unavailable)).toBeInTheDocument();
    a();
    const { unmount: b } = renderCard({ loading: false, daily: daily(undefined) });
    expect(screen.getByText(unavailable)).toBeInTheDocument();
    b();
    renderCard({ loading: false, daily: daily({ status: 'unavailable' }) });
    expect(screen.getByText(unavailable)).toBeInTheDocument();
    expect(screen.queryByText(/confirmed duplicate/)).not.toBeInTheDocument();
  });

  it('renders the locked feature to free households with a way to the plans', () => {
    renderCard({ loading: false, daily: daily({ status: 'not_in_plan' }) });
    expect(screen.getByText(/part of the Garden household toolkit/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See plans' })).toHaveAttribute('href', '/pricing');
  });

  it('while website sales are paused, says so and links to no plans page', () => {
    build.webSalesPaused = true;
    renderCard({ loading: false, daily: daily({ status: 'not_in_plan' }) });
    expect(screen.getByText(/part of the Garden household toolkit/)).toBeInTheDocument();
    expect(
      screen.getByText(/New paid plans are not sold on the website right now\./)
    ).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it.each([
    ['open', false],
    ['paused', true],
  ])(
    'inside the iOS app (website sales %s), says plans do not change here and links to no plans page',
    (_state, paused) => {
      build.webSalesPaused = paused;
      (window as unknown as { Capacitor?: unknown }).Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
      };
      try {
        renderCard({ loading: false, daily: daily({ status: 'not_in_plan' }) });
        expect(screen.getByText(/part of the Garden household toolkit/)).toBeInTheDocument();
        expect(screen.getByText(/Plan changes aren't available in the app\./)).toBeInTheDocument();
        expect(screen.queryByText(/not sold on the website/)).not.toBeInTheDocument();
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
      } finally {
        delete (window as unknown as { Capacitor?: unknown }).Capacitor;
      }
    }
  );

  // With In-App Purchase on, plans ARE changed in the iPhone app: the card
  // must not say they aren't, and still links to no web plans page.
  it('inside the iPhone app that sells plans, points at Plan status instead', () => {
    vi.stubEnv('VITE_APP_STORE_PURCHASES', 'true');
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
      PluginHeaders: [
        { name: 'NativePurchases', methods: NATIVE_PURCHASES_METHODS.map((name) => ({ name })) },
      ],
    };
    try {
      renderCard({ loading: false, daily: daily({ status: 'not_in_plan' }) });
      expect(
        screen.queryByText(/Plan changes aren't available in the app/)
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(
          /Plans are in Settings → Plan status, where a household admin can subscribe\./
        )
      ).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'See plans' })).not.toBeInTheDocument();
    } finally {
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
      vi.unstubAllEnvs();
    }
  });

  it('shows a spinner, not a number, while loading', () => {
    renderCard({ loading: true, daily: undefined });
    expect(screen.queryByText(/confirmed duplicate|couldn’t check/)).not.toBeInTheDocument();
  });
});
