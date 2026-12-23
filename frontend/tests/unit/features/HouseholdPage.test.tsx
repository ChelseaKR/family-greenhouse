import { describe, expect, it, beforeEach } from 'vitest';
import { http, HttpResponse } from 'msw';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HouseholdPage } from '@/features/household/HouseholdPage';
import { useAuthStore } from '@/store/authStore';
import { useToastStore } from '@/store/toastStore';
import { Toaster } from '@/components/Toaster';
import { server } from '../../msw/server';

const API = 'http://localhost:4000';

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <HouseholdPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

/** Requests the admin-only audit log card made (#675). */
let auditRequests = 0;

describe('HouseholdPage', () => {
  beforeEach(() => {
    auditRequests = 0;
    // A plain member (not admin) — the roster is visible to everyone in the
    // household, so this is the caller the privacy bug actually affected.
    useAuthStore.setState({
      isAuthenticated: true,
      idToken: 'id-token-1',
      refreshToken: 'refresh-1',
      user: {
        id: 'user-1',
        email: 'alice@example.com',
        name: 'Alice',
        householdId: 'hh-1',
        householdRole: 'member',
      },
    } as never);

    server.use(
      http.get(`${API}/households/hh-1`, () =>
        HttpResponse.json({
          id: 'hh-1',
          name: 'The Kelly-Reifs',
          createdAt: '',
          createdBy: 'user-1',
          members: [
            {
              userId: 'user-1',
              name: 'Alice',
              // Defense-in-depth: even if a response somehow still carried an
              // email, the page must never render it.
              email: 'alice@example.com',
              role: 'member',
              joinedAt: '',
            },
            {
              userId: 'user-2',
              name: 'Bob',
              email: 'bob@example.com',
              role: 'admin',
              joinedAt: '',
            },
          ],
        })
      ),
      http.get(`${API}/tasks/vacation`, () => HttpResponse.json([])),
      // The care-split card reads the household's own activity feed and task
      // list — both already member-visible, neither previously fetched here.
      http.get(`${API}/households/hh-1/activity`, () => HttpResponse.json([])),
      http.get(`${API}/tasks`, () => HttpResponse.json([])),
      // The admin-only auto-handoff card reads the plan catalog + subscription.
      http.get(`${API}/billing/plans`, () =>
        HttpResponse.json({
          paymentsAvailable: false,
          commercialHold: { active: false, effectiveDate: '' },
          plans: [
            {
              id: 'seedling',
              name: 'Seedling',
              description: '',
              maxPlants: 10,
              maxMembers: 6,
              householdToolkit: false,
            },
            {
              id: 'garden',
              name: 'Garden',
              description: '',
              maxPlants: 500,
              maxMembers: 6,
              householdToolkit: true,
            },
          ],
        })
      ),
      http.get(`${API}/billing/me`, () => HttpResponse.json({ planId: 'seedling' })),
      // The admin-only caretaker-seats card lists existing seats regardless of
      // plan — revoking a live credential is never paywalled.
      http.get(`${API}/households/hh-1/caretakers`, () => HttpResponse.json([])),
      // The sitter-links card. Unhandled, these two reach whatever is really
      // listening on port 4000, and a dev server's 401 signs the test out.
      http.get(`${API}/households/hh-1/sitter-links`, () => HttpResponse.json([])),
      http.get(`${API}/plants`, () => HttpResponse.json([])),
      // The admin-only household audit log (#675).
      http.get(`${API}/households/hh-1/audit`, () => {
        auditRequests += 1;
        return HttpResponse.json({ retentionDays: 30, items: [], nextCursor: null });
      }),
      http.get(`${API}/me/households`, () =>
        HttpResponse.json([
          { householdId: 'hh-1', name: 'The Kelly-Reifs', role: 'member', joinedAt: '' },
        ])
      )
    );
  });

  it('renders member names but never their email addresses', async () => {
    renderPage();

    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.queryByText('alice@example.com')).not.toBeInTheDocument();
    expect(screen.queryByText('bob@example.com')).not.toBeInTheDocument();
    expect(screen.queryByText(/@example\.com/)).not.toBeInTheDocument();
  });

  it('flags a member whose email is bouncing, without naming the address', async () => {
    server.use(
      http.get(`${API}/households/hh-1`, () =>
        HttpResponse.json({
          id: 'hh-1',
          name: 'The Kelly-Reifs',
          createdAt: '',
          createdBy: 'user-1',
          members: [
            { userId: 'user-1', name: 'Alice', role: 'member', joinedAt: '', emailStatus: 'ok' },
            {
              userId: 'user-2',
              name: 'Bob',
              role: 'admin',
              joinedAt: '',
              emailStatus: 'undeliverable',
            },
          ],
        })
      )
    );

    renderPage();

    // Exactly one badge — the member who is actually unreachable. Before this
    // the failure was invisible: the roster looked identical either way.
    expect(await screen.findByText('Email not arriving')).toBeInTheDocument();
    expect(screen.getAllByText('Email not arriving')).toHaveLength(1);
    expect(screen.queryByText(/@example\.com/)).not.toBeInTheDocument();
  });

  it('shows no badge for `unknown` — a failed check is not an accusation', async () => {
    server.use(
      http.get(`${API}/households/hh-1`, () =>
        HttpResponse.json({
          id: 'hh-1',
          name: 'The Kelly-Reifs',
          createdAt: '',
          createdBy: 'user-1',
          members: [
            {
              userId: 'user-1',
              name: 'Alice',
              role: 'member',
              joinedAt: '',
              emailStatus: 'unknown',
            },
          ],
        })
      )
    );

    renderPage();

    expect(await screen.findByText('Alice')).toBeInTheDocument();
    // Telling the household "Alice is unreachable" on the strength of a failed
    // lookup would be the same defect in the other direction.
    expect(screen.queryByText('Email not arriving')).not.toBeInTheDocument();
  });

  it('shows every member the same care split, admin or not', async () => {
    renderPage();

    // The caller here is a plain member: the split is shared visibility, not
    // an admin report.
    expect(await screen.findByText('Who’s carrying the care')).toBeInTheDocument();
    const rows = await screen.findAllByRole('rowheader');
    expect(rows.map((row) => row.textContent)).toEqual(['Alice (you)', 'Bob']);
  });

  /** Admin caller — the invite card is admin-only, like the link generator. */
  function becomeAdmin() {
    useAuthStore.setState({
      user: {
        id: 'user-1',
        email: 'alice@example.com',
        name: 'Alice',
        householdId: 'hh-1',
        householdRole: 'admin',
      },
    } as never);
    server.use(
      http.get(`${API}/me/households`, () =>
        HttpResponse.json([
          { householdId: 'hh-1', name: 'The Kelly-Reifs', role: 'admin', joinedAt: '' },
        ])
      ),
      http.get(`${API}/households/hh-1/climate`, () =>
        HttpResponse.json({ configured: false, location: null, weather: null, tips: [] })
      )
    );
  }

  it('emails an invite and shows the link alongside the confirmation', async () => {
    becomeAdmin();
    let received: unknown = null;
    server.use(
      http.post(`${API}/households/hh-1/invites/email`, async ({ request }) => {
        received = await request.json();
        return HttpResponse.json(
          {
            code: 'ABC',
            expiresAt: '2099-01-01T00:00:00.000Z',
            url: 'http://localhost:3000/join/ABC',
            status: 'accepted',
          },
          { status: 201 }
        );
      })
    );
    const user = userEvent.setup();
    renderPage();

    await user.type(
      await screen.findByLabelText('Send an invitation by email'),
      'friend@example.com'
    );
    await user.click(screen.getByRole('button', { name: /Send invite/i }));

    expect(await screen.findByText(/Invitation sent/i)).toBeInTheDocument();
    expect(received).toMatchObject({ email: 'friend@example.com' });
    // The copyable link is still offered — the email is the fast path, not the
    // only one.
    await waitFor(() =>
      expect(screen.getByLabelText('Invite link')).toHaveValue('http://localhost:3000/join/ABC')
    );
    // An emailed invitation admits one person, and the line under it says so.
    expect(screen.getByText('This link works for 7 days and for one person.')).toBeVisible();
  });

  it('says a generated link works for 7 days and for up to 5 people', async () => {
    becomeAdmin();
    server.use(
      http.post(`${API}/households/hh-1/invites`, () =>
        HttpResponse.json(
          {
            code: 'LINK',
            expiresAt: '2099-01-01T00:00:00.000Z',
            url: 'http://localhost:3000/join/LINK',
          },
          { status: 201 }
        )
      )
    );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Generate invite link/i }));
    expect(await screen.findByLabelText('Invite link')).toHaveValue(
      'http://localhost:3000/join/LINK'
    );
    expect(screen.getByText('This link works for 7 days and for up to 5 people.')).toBeVisible();
    // The button that was pressed is gone. Focus goes to the link it made
    // rather than to the top of the page, so the link is also read out.
    expect(screen.getByLabelText('Invite link')).toHaveFocus();
  });

  it('turns off invite links: asks the server, clears the link on screen and says so', async () => {
    becomeAdmin();
    let revokeRequests = 0;
    server.use(
      http.post(`${API}/households/hh-1/invites`, () =>
        HttpResponse.json(
          {
            code: 'LINK',
            expiresAt: '2099-01-01T00:00:00.000Z',
            url: 'http://localhost:3000/join/LINK',
          },
          { status: 201 }
        )
      ),
      http.delete(`${API}/households/hh-1/invites`, () => {
        revokeRequests += 1;
        return HttpResponse.json({ revokedAt: '2026-11-17T12:00:00.000Z' });
      })
    );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Generate invite link/i }));
    expect(await screen.findByLabelText('Invite link')).toBeVisible();
    // What it does is said before the button is pressed.
    expect(screen.getByText(/stops every link and emailed invitation made so far/i)).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Turn off invite links' }));
    // Asked first: nothing has been sent yet.
    const dialog = await screen.findByRole('dialog', { name: 'Turn off invite links?' });
    expect(revokeRequests).toBe(0);
    await user.click(within(dialog).getByRole('button', { name: 'Turn off' }));

    expect(
      await screen.findByText(
        'Invite links are off. Links made before now no longer work. You can make a new one.'
      )
    ).toBeVisible();
    expect(revokeRequests).toBe(1);
    // The link that just stopped working is not left on screen as if usable.
    expect(screen.queryByLabelText('Invite link')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Generate invite link/i })).toBeVisible();

    // Making a new one clears the notice.
    await user.click(screen.getByRole('button', { name: /Generate invite link/i }));
    expect(await screen.findByLabelText('Invite link')).toBeVisible();
    expect(screen.queryByText(/Invite links are off/)).not.toBeInTheDocument();
  });

  it('says so when invite links could not be turned off, and leaves the link on screen', async () => {
    becomeAdmin();
    server.use(
      http.post(`${API}/households/hh-1/invites`, () =>
        HttpResponse.json(
          {
            code: 'LINK',
            expiresAt: '2099-01-01T00:00:00.000Z',
            url: 'http://localhost:3000/join/LINK',
          },
          { status: 201 }
        )
      ),
      http.delete(`${API}/households/hh-1/invites`, () =>
        HttpResponse.json({ message: 'Admin access required' }, { status: 403 })
      )
    );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Generate invite link/i }));
    await screen.findByLabelText('Invite link');
    await user.click(screen.getByRole('button', { name: 'Turn off invite links' }));
    const dialog = await screen.findByRole('dialog', { name: 'Turn off invite links?' });
    await user.click(within(dialog).getByRole('button', { name: 'Turn off' }));

    expect(await screen.findByText('Admin access required')).toBeVisible();
    // The dialog is gone, so the reason is not behind it.
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByText(/Invite links are off/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Invite link')).toBeVisible();
  });

  it('does not offer the control to a member who is not an admin', async () => {
    renderPage();
    await screen.findByText('The Kelly-Reifs');
    expect(screen.queryByRole('button', { name: 'Turn off invite links' })).not.toBeInTheDocument();
  });

  it('never claims a send that did not happen, and still hands over the link', async () => {
    becomeAdmin();
    server.use(
      http.post(`${API}/households/hh-1/invites/email`, () =>
        HttpResponse.json(
          {
            code: 'ABC',
            expiresAt: '2099-01-01T00:00:00.000Z',
            url: 'http://localhost:3000/join/ABC',
            status: 'unavailable',
          },
          { status: 201 }
        )
      )
    );
    const user = userEvent.setup();
    renderPage();

    await user.type(
      await screen.findByLabelText('Send an invitation by email'),
      'friend@example.com'
    );
    await user.click(screen.getByRole('button', { name: /Send invite/i }));

    expect(await screen.findByText(/couldn't send that email/i)).toBeInTheDocument();
    expect(screen.queryByText(/Invitation sent/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Invite link')).toHaveValue('http://localhost:3000/join/ABC');
  });

  it('surfaces the daily-cap refusal rather than pretending it sent', async () => {
    becomeAdmin();
    server.use(
      http.post(`${API}/households/hh-1/invites/email`, () =>
        HttpResponse.json(
          { message: 'This household has sent its 10 invite emails for today.' },
          { status: 429 }
        )
      )
    );
    const user = userEvent.setup();
    renderPage();

    await user.type(
      await screen.findByLabelText('Send an invitation by email'),
      'friend@example.com'
    );
    await user.click(screen.getByRole('button', { name: /Send invite/i }));

    expect(await screen.findByText(/10 invite emails for today/i)).toBeInTheDocument();
    expect(screen.queryByText(/Invitation sent/i)).not.toBeInTheDocument();
  });

  it('does not offer a dead location form when the climate provider is unavailable', async () => {
    useAuthStore.setState({
      user: {
        id: 'user-1',
        email: 'alice@example.com',
        name: 'Alice',
        householdId: 'hh-1',
        householdRole: 'admin',
      },
    } as never);
    server.use(
      http.get(`${API}/me/households`, () =>
        HttpResponse.json([
          { householdId: 'hh-1', name: 'The Kelly-Reifs', role: 'admin', joinedAt: '' },
        ])
      ),
      http.get(`${API}/households/hh-1/climate`, () =>
        HttpResponse.json({ configured: false, location: null, weather: null, tips: [] })
      )
    );

    renderPage();

    expect(
      await screen.findByText(/Climate-aware tips are unavailable right now/i)
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('City')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save location' })).not.toBeInTheDocument();
  });

  it('offers location setup when the climate provider is configured', async () => {
    useAuthStore.setState({
      user: {
        id: 'user-1',
        email: 'alice@example.com',
        name: 'Alice',
        householdId: 'hh-1',
        householdRole: 'admin',
      },
    } as never);
    server.use(
      http.get(`${API}/me/households`, () =>
        HttpResponse.json([
          { householdId: 'hh-1', name: 'The Kelly-Reifs', role: 'admin', joinedAt: '' },
        ])
      ),
      http.get(`${API}/households/hh-1/climate`, () =>
        HttpResponse.json({ configured: true, location: null, weather: null, tips: [] })
      )
    );

    renderPage();

    expect(await screen.findByLabelText('City')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save location' })).toBeDisabled();
  });

  // Audit 2026-11-08, finding 11: neither mutation had an `onError`, so a
  // refused or failed remove/role change did nothing at all on screen. The
  // admin was left looking at an unchanged roster with no reason given.
  describe('a member change that fails says so', () => {
    function renderWithToasts() {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      return render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <HouseholdPage />
            <Toaster />
          </MemoryRouter>
        </QueryClientProvider>
      );
    }
    const notifications = () => screen.getByRole('region', { name: 'Notifications' });

    beforeEach(() => {
      useToastStore.setState({ toasts: [] });
    });

    it('shows the server’s reason when removing a member is refused', async () => {
      becomeAdmin();
      server.use(
        http.delete(`${API}/households/hh-1/members/user-2`, () =>
          HttpResponse.json(
            { message: 'Promote another member to admin before removing the last admin' },
            { status: 400 }
          )
        )
      );
      const user = userEvent.setup();
      renderWithToasts();

      await user.click(await screen.findByRole('button', { name: 'Remove Bob' }));
      await user.click(await screen.findByRole('button', { name: 'Remove' }));

      expect(
        await within(notifications()).findByText(
          'Promote another member to admin before removing the last admin'
        )
      ).toBeInTheDocument();
      // The confirmation is closed, so the message is not left behind it.
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
      );
      // Nothing was removed, and the page does not pretend otherwise: Bob is
      // still on the roster, with his remove button.
      expect(await screen.findByRole('button', { name: 'Remove Bob' })).toBeInTheDocument();
    });

    it('says the app could not be reached when removing a member gets no answer', async () => {
      becomeAdmin();
      server.use(http.delete(`${API}/households/hh-1/members/user-2`, () => HttpResponse.error()));
      const user = userEvent.setup();
      renderWithToasts();

      await user.click(await screen.findByRole('button', { name: 'Remove Bob' }));
      await user.click(await screen.findByRole('button', { name: 'Remove' }));

      expect(
        await within(notifications()).findByText(
          "Can't reach Family Greenhouse. Check your connection and try again."
        )
      ).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: 'Remove Bob' })).toBeInTheDocument();
    });

    it('names the role button with the words on it first, then whose role it is', async () => {
      // It read "Make member" and was named "Demote Bob to member": someone
      // using voice control who says what they see matched nothing (2.5.3).
      becomeAdmin();
      renderWithToasts();
      const button = await screen.findByRole('button', { name: 'Make member, Bob' });
      expect(button).toHaveTextContent(/^Make member/);
      expect(button).not.toHaveAttribute('aria-label');
    });

    it('shows the server’s reason when a role change is refused', async () => {
      becomeAdmin();
      server.use(
        http.put(`${API}/households/hh-1/members/user-2/role`, () =>
          HttpResponse.json(
            { message: 'Promote another member to admin before demoting the last admin' },
            { status: 400 }
          )
        )
      );
      const user = userEvent.setup();
      renderWithToasts();

      await user.click(await screen.findByRole('button', { name: 'Make member, Bob' }));

      expect(
        await within(notifications()).findByText(
          'Promote another member to admin before demoting the last admin'
        )
      ).toBeInTheDocument();
      // Still an admin: the button still offers the demotion.
      expect(screen.getByRole('button', { name: 'Make member, Bob' })).toBeInTheDocument();
    });

    it('says the app could not be reached when a role change gets no answer', async () => {
      becomeAdmin();
      server.use(
        http.put(`${API}/households/hh-1/members/user-2/role`, () => HttpResponse.error())
      );
      const user = userEvent.setup();
      renderWithToasts();

      await user.click(await screen.findByRole('button', { name: 'Make member, Bob' }));

      expect(
        await within(notifications()).findByText(
          "Can't reach Family Greenhouse. Check your connection and try again."
        )
      ).toBeInTheDocument();
    });
  });

  it('shows the household audit log to an admin', async () => {
    becomeAdmin();
    renderPage();
    expect(await screen.findByText('Household audit log')).toBeInTheDocument();
    expect(await screen.findByText('Nothing recorded yet')).toBeInTheDocument();
    expect(auditRequests).toBe(1);
  });

  it('neither shows nor requests the audit log for a plain member', async () => {
    renderPage();
    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.queryByText('Household audit log')).not.toBeInTheDocument();
    expect(auditRequests).toBe(0);
  });
});

describe('switching household with the page open', () => {
  it('drops the other household’s invite link and drafts', async () => {
    const home = (id: string, name: string) =>
      HttpResponse.json({
        id,
        name,
        createdAt: '',
        createdBy: 'user-1',
        members: [{ userId: 'user-1', name: 'Alice', role: 'admin', joinedAt: '' }],
      });
    useAuthStore.setState({
      isAuthenticated: true,
      idToken: 'id-token-1',
      activeHouseholdId: null,
      user: {
        id: 'user-1',
        email: 'alice@example.com',
        name: 'Alice',
        householdId: 'hh-1',
        householdRole: 'admin',
      },
    } as never);
    server.use(
      http.get(`${API}/me/households`, () =>
        HttpResponse.json(
          ['hh-1', 'hh-2'].map((householdId) => ({ householdId, name: householdId, role: 'admin' }))
        )
      ),
      http.get(`${API}/households/hh-1`, () => home('hh-1', 'First Home')),
      http.get(`${API}/households/hh-2`, () => home('hh-2', 'Second Home')),
      http.get(`${API}/households/:hh/sitter-links`, () => HttpResponse.json([])),
      http.get(`${API}/households/:hh/caretakers`, () => HttpResponse.json([])),
      http.get(`${API}/households/:hh/audit`, () =>
        HttpResponse.json({ retentionDays: 30, items: [], nextCursor: null })
      ),
      http.get(`${API}/households/:hh/climate`, () =>
        HttpResponse.json({ status: 'no_location', configured: true })
      ),
      http.get(`${API}/tasks/vacation`, () => HttpResponse.json([])),
      http.get(`${API}/tasks`, () => HttpResponse.json([])),
      http.get(`${API}/plants`, () => HttpResponse.json([])),
      http.get(`${API}/billing/plans`, () => HttpResponse.json({ plans: [] })),
      http.get(`${API}/billing/me`, () => HttpResponse.json({ planId: 'seedling' })),
      http.post(`${API}/households/hh-1/invites`, () =>
        HttpResponse.json({ code: 'c', url: 'https://example.test/join/first-home' })
      )
    );
    renderPage();
    await screen.findByRole('heading', { name: 'First Home' });
    await userEvent.click(screen.getByRole('button', { name: /generate invite link/i }));
    await screen.findByDisplayValue('https://example.test/join/first-home');

    act(() => useAuthStore.getState().setActiveHouseholdId('hh-2'));

    await screen.findByRole('heading', { name: 'Second Home' });
    expect(screen.queryByDisplayValue('https://example.test/join/first-home')).toBeNull();
    useAuthStore.setState({ activeHouseholdId: null });
  });
});
