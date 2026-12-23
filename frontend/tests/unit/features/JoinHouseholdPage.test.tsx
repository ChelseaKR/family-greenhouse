import { describe, expect, it, beforeEach } from 'vitest';
import { http, HttpResponse } from 'msw';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { listMyHouseholds } from '@/services/householdService';
import { useActiveHouseholdId } from '@/hooks/useActiveHouseholdId';
import { JoinHouseholdPage } from '@/features/household/JoinHouseholdPage';
import { useAuthStore } from '@/store/authStore';
import { server } from '../../msw/server';

const API = 'http://localhost:4000';

function renderJoin(code: string, home: ReactNode = <div>Home</div>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/join/${code}`]}>
        <Routes>
          <Route path="/join/:inviteCode" element={<JoinHouseholdPage />} />
          <Route path="/" element={home} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('JoinHouseholdPage', () => {
  beforeEach(() => {
    // Authenticated user with NO household yet, holding a token minted before
    // the join (so it lacks the custom:household_id claim).
    useAuthStore.setState({
      isAuthenticated: true,
      idToken: 'stale-id-token',
      refreshToken: 'refresh-1',
      user: {
        id: 'u-briki',
        email: 'briki@example.com',
        householdId: null,
        householdRole: null,
      },
    } as never);
  });

  it('offers logged-out invitees sign-in or free account creation', async () => {
    useAuthStore.setState({ isAuthenticated: false, user: null } as never);
    server.use(
      http.get(`${API}/households/invites/code-public`, () =>
        HttpResponse.json({ valid: true, household: { id: 'hh-9', name: 'The Brikis' } })
      )
    );

    renderJoin('code-public');

    expect(await screen.findByText(/invited to join/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /sign in/i })).toHaveAttribute(
      'href',
      '/login?redirect=/join/code-public'
    );
    expect(screen.getByRole('link', { name: /create account/i })).toHaveAttribute(
      'href',
      '/register?redirect=/join/code-public'
    );
  });

  it('is a main landmark with a level-one heading', async () => {
    // The page had no landmark and its title was an h2.
    useAuthStore.setState({ isAuthenticated: false, user: null } as never);
    server.use(
      http.get(`${API}/households/invites/code-public`, () =>
        HttpResponse.json({ valid: true, household: { id: 'hh-9', name: 'The Brikis' } })
      )
    );

    renderJoin('code-public');

    await screen.findByText(/invited to join/i);
    expect(screen.getByRole('main')).toContainElement(
      screen.getByRole('heading', { level: 1, name: 'Join Household' })
    );
  });

  it('refreshes the token after joining so the new household claim lands (the add-plant 403 fix)', async () => {
    let refreshCalls = 0;
    server.use(
      http.get(`${API}/households/invites/code-1`, () =>
        HttpResponse.json({ valid: true, household: { id: 'hh-9', name: 'The Brikis' } })
      ),
      http.post(`${API}/households/join/code-1`, () =>
        HttpResponse.json({ id: 'hh-9', name: 'The Brikis' })
      ),
      http.post(`${API}/auth/refresh`, () => {
        refreshCalls += 1;
        return HttpResponse.json({
          idToken: 'fresh-id-token',
          accessToken: 'fresh-access',
          refreshToken: 'refresh-2',
        });
      })
    );

    renderJoin('code-1');
    await userEvent.click(await screen.findByRole('button', { name: /join household/i }));

    // The fix: the token is refreshed, so the next request (e.g. POST /plants)
    // carries the custom:household_id claim the join just wrote — instead of
    // 403 "User must belong to a household".
    await waitFor(() => expect(useAuthStore.getState().idToken).toBe('fresh-id-token'));
    expect(refreshCalls).toBe(1);
    expect(useAuthStore.getState().user?.householdId).toBe('hh-9');
  });

  it('still completes the join when the token refresh fails (best-effort)', async () => {
    server.use(
      http.get(`${API}/households/invites/code-2`, () =>
        HttpResponse.json({ valid: true, household: { id: 'hh-7', name: 'Fallback House' } })
      ),
      http.post(`${API}/households/join/code-2`, () =>
        HttpResponse.json({ id: 'hh-7', name: 'Fallback House' })
      ),
      http.post(`${API}/auth/refresh`, () =>
        HttpResponse.json({ message: 'nope' }, { status: 401 })
      )
    );

    renderJoin('code-2');
    await userEvent.click(await screen.findByRole('button', { name: /join household/i }));

    // Membership is recorded locally even if the refresh hiccups; the auth
    // interceptor recovers on the next 401.
    await waitFor(() => expect(useAuthStore.getState().user?.householdId).toBe('hh-7'));
  });

  // Audit 2026-11-08, finding 6: `validateError || !inviteData?.valid` put
  // every failed read under "This invite link is invalid or has expired", so
  // a 503 or a dropped connection sent someone with a good invite back to the
  // admin for a new one.
  describe('a read that failed is not an invalid invite', () => {
    const INVALID = 'This invite link is invalid or has expired.';
    const LOAD_FAILED = 'We couldn’t load this invite just now. Try again in a moment.';

    it.each([
      ['a 503', () => HttpResponse.json({ message: 'Service Unavailable' }, { status: 503 })],
      ['a 500', () => HttpResponse.json({ message: 'Internal Server Error' }, { status: 500 })],
      ['a 429', () => HttpResponse.json({ message: 'Too many requests' }, { status: 429 })],
      ['a dropped connection', () => HttpResponse.error()],
      // A 200 that does not say whether the invite is valid is a read we did
      // not get, not a verdict.
      ['a body with no verdict', () => HttpResponse.json({})],
    ])('says the invite could not be loaded on %s, not that it is bad', async (_, respond) => {
      server.use(http.get(`${API}/households/invites/code-good`, respond));

      renderJoin('code-good');

      expect(await screen.findByText(LOAD_FAILED)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      expect(screen.queryByText(INVALID)).not.toBeInTheDocument();
      expect(screen.queryByText(/ask for a new invite link/i)).not.toBeInTheDocument();
    });

    it('reads the invite again on Try again and shows it once the read succeeds', async () => {
      let reads = 0;
      server.use(
        http.get(`${API}/households/invites/code-flaky`, () => {
          reads += 1;
          return reads === 1
            ? HttpResponse.json({ message: 'Service Unavailable' }, { status: 503 })
            : HttpResponse.json({ valid: true, household: { id: 'hh-9', name: 'The Brikis' } });
        })
      );

      renderJoin('code-flaky');
      await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));

      expect(await screen.findByText('The Brikis')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /join household/i })).toBeInTheDocument();
      expect(screen.queryByText(LOAD_FAILED)).not.toBeInTheDocument();
      expect(reads).toBe(2);
    });

    it.each([
      ['the server answers valid: false', () => HttpResponse.json({ valid: false })],
      [
        'the server answers 404',
        () => HttpResponse.json({ message: 'Not found' }, { status: 404 }),
      ],
    ])('still says invalid or expired when %s', async (_, respond) => {
      server.use(http.get(`${API}/households/invites/code-dead`, respond));

      renderJoin('code-dead');

      expect(await screen.findByText(INVALID)).toBeInTheDocument();
      expect(screen.queryByText(LOAD_FAILED)).not.toBeInTheDocument();
      // The server said the invite is gone, so there is nothing to retry.
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    });
  });

  describe('a user who already belongs to a household opens an invite to a DIFFERENT one', () => {
    beforeEach(() => {
      // The common case this page used to get wrong: almost every onboarded
      // user has a default household via the Cognito claim.
      useAuthStore.setState({
        isAuthenticated: true,
        idToken: 'id-token',
        refreshToken: 'refresh-1',
        user: {
          id: 'u-briki',
          email: 'briki@example.com',
          householdId: 'hh-existing',
          householdRole: 'member',
        },
      } as never);
    });

    it('shows the Join screen (not a redirect) and can accept a second household', async () => {
      server.use(
        http.get(`${API}/households/invites/code-3`, () =>
          HttpResponse.json({ valid: true, household: { id: 'hh-new', name: 'Second House' } })
        ),
        // The invited household ("hh-new") is NOT among this user's existing
        // memberships ("hh-existing") — must NOT be treated as already-joined.
        http.get(`${API}/me/households`, () =>
          HttpResponse.json([
            { householdId: 'hh-existing', name: 'First House', role: 'member', joinedAt: '' },
          ])
        ),
        http.post(`${API}/households/join/code-3`, () =>
          HttpResponse.json({ id: 'hh-new', name: 'Second House' })
        )
      );

      renderJoin('code-3');

      // Regression guard: the old blanket "user?.householdId is set → redirect"
      // check would have bounced to Home before this ever rendered.
      expect(await screen.findByText('Second House')).toBeInTheDocument();
      const joinButton = screen.getByRole('button', { name: /join household/i });

      await userEvent.click(joinButton);
      await waitFor(() => expect(useAuthStore.getState().user?.householdId).toBe('hh-new'));
    });

    it('shows an "already a member" message instead of the Join button when the invite targets a household they\'re already in', async () => {
      server.use(
        http.get(`${API}/households/invites/code-4`, () =>
          HttpResponse.json({ valid: true, household: { id: 'hh-existing', name: 'First House' } })
        ),
        http.get(`${API}/me/households`, () =>
          HttpResponse.json([
            { householdId: 'hh-existing', name: 'First House', role: 'member', joinedAt: '' },
          ])
        )
      );

      renderJoin('code-4');

      expect(await screen.findByText(/already a member/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /join household/i })).not.toBeInTheDocument();
    });
  });

  it('lands in the joined household, and lists it, for someone who already had one', async () => {
    let joined = false;
    let listReads = 0;
    useAuthStore.setState({
      activeHouseholdId: 'hh-2',
      user: {
        id: 'u-briki',
        email: 'briki@example.com',
        householdId: 'hh-1',
        householdRole: 'admin',
      },
    } as never);
    server.use(
      http.get(`${API}/me/households`, () => {
        listReads += 1;
        return HttpResponse.json(
          ['hh-1', 'hh-2', ...(joined ? ['hh-9'] : [])].map((householdId) => ({
            householdId,
            name: householdId,
            role: 'member',
          }))
        );
      }),
      http.get(`${API}/households/invites/code-2`, () =>
        HttpResponse.json({ valid: true, household: { id: 'hh-9', name: 'The Brikis' } })
      ),
      http.post(`${API}/households/join/code-2`, () => {
        joined = true;
        return HttpResponse.json({ id: 'hh-9', name: 'The Brikis' });
      }),
      http.post(`${API}/auth/refresh`, () =>
        HttpResponse.json({ idToken: 'i2', accessToken: 'a2', refreshToken: 'r2' })
      )
    );
    function Home() {
      const { data } = useQuery({
        queryKey: ['me', 'households'],
        queryFn: listMyHouseholds,
        staleTime: 60_000,
      });
      return (
        <div>
          in {useActiveHouseholdId()}; homes {data?.map((m) => m.householdId).join(' ')}
        </div>
      );
    }
    renderJoin('code-2', <Home />);
    await userEvent.click(await screen.findByRole('button', { name: /join household/i }));

    expect(await screen.findByText('in hh-9; homes hh-1 hh-2 hh-9')).toBeInTheDocument();
    expect(listReads).toBe(2);
    useAuthStore.setState({ activeHouseholdId: null });
  });
});
