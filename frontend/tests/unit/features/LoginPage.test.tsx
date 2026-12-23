import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { LoginPage } from '@/features/auth/LoginPage';
import { useAuthStore } from '@/store/authStore';
import { server, handlers } from '../../msw/server';
import { bufferToBase64url } from '@/lib/webauthn';

function renderLogin(entry = '/login') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/dashboard" element={<div>Dashboard Page</div>} />
        <Route path="/shared/:code" element={<div>Shared Cutting Page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('LoginPage', () => {
  it('keeps existing-account login and links to free registration', () => {
    renderLogin();
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /sign up free/i })).toHaveAttribute(
      'href',
      '/register'
    );
  });

  it('keeps deep-link intent when switching from login to registration', () => {
    renderLogin('/login?redirect=/join/code-1');

    expect(screen.getByRole('link', { name: /sign up free/i })).toHaveAttribute(
      'href',
      '/register?redirect=%2Fjoin%2Fcode-1'
    );
  });

  it('rejects invalid emails before submission', async () => {
    const user = userEvent.setup();
    renderLogin();
    await user.type(screen.getByLabelText(/email/i), 'not-an-email');
    await user.type(screen.getByLabelText(/password/i), 'pw');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText(/valid email/i)).toBeInTheDocument();
  });

  it('logs in and navigates to dashboard on success', async () => {
    server.use(handlers.authLoginOk);
    const user = userEvent.setup();
    renderLogin();
    await user.type(screen.getByLabelText(/email/i), 'test@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await screen.findByText('Dashboard Page');
    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(true);
    expect(state.accessToken).toBe('access-1');
  });

  it('honors a same-origin ?redirect after login (graft-a-cutting loop)', async () => {
    server.use(handlers.authLoginOk);
    const user = userEvent.setup();
    renderLogin('/login?redirect=/shared/abc123');
    await user.type(screen.getByLabelText(/email/i), 'test@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    // Lands back on the shared cutting card, not the default dashboard.
    expect(await screen.findByText('Shared Cutting Page')).toBeInTheDocument();
  });

  it.each(['//evil.example.com', '/%5Cevil.example.com', '/%255Cevil.example.com'])(
    'ignores an off-origin or backslash ?redirect: %s',
    async (redirect) => {
      server.use(handlers.authLoginOk);
      const user = userEvent.setup();
      renderLogin(`/login?redirect=${redirect}`);
      await user.type(screen.getByLabelText(/email/i), 'test@example.com');
      await user.type(screen.getByLabelText(/password/i), 'password123');
      await user.click(screen.getByRole('button', { name: /sign in/i }));

      expect(await screen.findByText('Dashboard Page')).toBeInTheDocument();
    }
  );

  it('shows error message on bad credentials', async () => {
    server.use(handlers.authLoginOk);
    const user = userEvent.setup();
    renderLogin();
    await user.type(screen.getByLabelText(/email/i), 'test@example.com');
    await user.type(screen.getByLabelText(/password/i), 'wrong');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/invalid credentials/i);
    });
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  // The app was closed while its owner read the emailed code, so it reopened
  // on sign-in. Signing up again says the account exists; this is the way back.
  it('takes an account that never confirmed its email to the code entry', async () => {
    server.use(
      http.post('http://localhost:4000/auth/login', () =>
        HttpResponse.json(
          {
            message: 'Please confirm your email first',
            details: { code: 'EMAIL_NOT_CONFIRMED' },
          },
          { status: 401 }
        )
      )
    );
    function ConfirmLanding() {
      return <div>Confirm Page {JSON.stringify(useLocation().state)}</div>;
    }
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/login?redirect=/join/code-1']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/confirm-email" element={<ConfirmLanding />} />
        </Routes>
      </MemoryRouter>
    );
    await user.type(screen.getByLabelText(/email/i), 'new@example.com');
    await user.type(screen.getByLabelText(/password/i), 'Password1234');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText(/confirm page/i)).toHaveTextContent(
      '{"email":"new@example.com","redirect":"/join/code-1"}'
    );
  });
});

describe('LoginPage — two-step verification (#671)', () => {
  const API = 'http://localhost:4000';

  /**
   * A mock of the Cognito-backed contract: every password sign-in answers
   * with a NEW challenge session, and only `123456` against a live session
   * signs in. Sessions are spent by a failed attempt, as Cognito may do.
   */
  function mfaServer() {
    let issued = 0;
    const live = new Set<string>();
    const logins: string[] = [];
    const answers: Array<{ session: string; code: string }> = [];
    server.use(
      http.post(`${API}/auth/login`, async ({ request }) => {
        const body = (await request.json()) as { password: string };
        if (body.password !== 'password123') {
          return HttpResponse.json({ message: 'Invalid email or password' }, { status: 401 });
        }
        const session = `s-${++issued}`;
        live.add(session);
        logins.push(session);
        return HttpResponse.json({ challenge: 'SOFTWARE_TOKEN_MFA', session, username: 'u1' });
      }),
      http.post(`${API}/auth/login/mfa`, async ({ request }) => {
        const body = (await request.json()) as { session: string; code: string };
        answers.push(body);
        const wasLive = live.delete(body.session);
        if (!wasLive) {
          return HttpResponse.json(
            { message: 'expired', details: { code: 'MFA_SESSION_EXPIRED' } },
            { status: 401 }
          );
        }
        if (body.code !== '123456') {
          return HttpResponse.json(
            { message: 'mismatch', details: { code: 'INVALID_CODE' } },
            { status: 400 }
          );
        }
        return HttpResponse.json({
          user: {
            id: 'u1',
            email: 'test@example.com',
            name: 'Test',
            householdId: 'hh-1',
            householdRole: 'admin',
          },
          idToken: 'id-mfa',
          accessToken: 'access-mfa',
          refreshToken: 'refresh-mfa',
        });
      })
    );
    return { logins, answers };
  }

  async function passPasswordStep(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText(/email/i), 'test@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    return screen.findByRole('heading', { name: /two-step verification/i });
  }

  it('asks for the code instead of signing in, and focuses the code field', async () => {
    const calls = mfaServer();
    const user = userEvent.setup();
    renderLogin();
    await passPasswordStep(user);

    const field = screen.getByLabelText(/authentication code/i);
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveAttribute('autocomplete', 'one-time-code');
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(calls.answers).toHaveLength(0);
  });

  it('a wrong code is refused, and the retry uses a fresh challenge and signs in', async () => {
    const calls = mfaServer();
    const user = userEvent.setup();
    renderLogin();
    await passPasswordStep(user);

    await user.type(screen.getByLabelText(/authentication code/i), '000000');
    await user.click(screen.getByRole('button', { name: /verify code/i }));
    expect(await screen.findByText(/didn.t match/i)).toBeInTheDocument();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);

    await user.type(screen.getByLabelText(/authentication code/i), '123 456');
    await user.click(screen.getByRole('button', { name: /verify code/i }));
    await screen.findByText('Dashboard Page');

    // Second attempt ran against a NEW session, never the spent one.
    expect(calls.logins).toEqual(['s-1', 's-2']);
    expect(calls.answers.map((a) => a.session)).toEqual(['s-1', 's-2']);
    expect(calls.answers[1].code).toBe('123456');
    expect(useAuthStore.getState().accessToken).toBe('access-mfa');
  });

  it('rejects a malformed code without a request', async () => {
    const calls = mfaServer();
    const user = userEvent.setup();
    renderLogin();
    await passPasswordStep(user);

    await user.type(screen.getByLabelText(/authentication code/i), '12ab');
    await user.click(screen.getByRole('button', { name: /verify code/i }));
    expect(await screen.findByText(/enter the 6 digits/i)).toBeInTheDocument();
    expect(calls.answers).toHaveLength(0);
  });

  it('"Start over" returns to the password step', async () => {
    mfaServer();
    const user = userEvent.setup();
    renderLogin();
    await passPasswordStep(user);

    await user.click(screen.getByRole('button', { name: /start over/i }));
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/authentication code/i)).not.toBeInTheDocument();
  });
});

describe('LoginPage — passkeys (#671)', () => {
  const API = 'http://localhost:4000';
  type WindowWithShims = Window & { PublicKeyCredential?: unknown };
  const bytes = (...values: number[]) => new Uint8Array(values).buffer;
  const get = vi.fn();

  function installWebAuthn() {
    (window as WindowWithShims).PublicKeyCredential = function PublicKeyCredential() {};
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { create: vi.fn(), get },
    });
  }

  afterEach(() => {
    get.mockReset();
    delete (window as WindowWithShims).PublicKeyCredential;
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: undefined });
  });

  function passkeyLoginServer(opts: { available: boolean; noPasskey?: boolean }) {
    const sent = { probes: 0, start: [] as unknown[], finish: [] as unknown[] };
    server.use(
      http.get(`${API}/auth/passkeys/available`, () => {
        sent.probes += 1;
        return HttpResponse.json({ available: opts.available });
      }),
      http.post(`${API}/auth/login/passkey/start`, async ({ request }) => {
        sent.start.push(await request.json());
        if (opts.noPasskey) {
          return HttpResponse.json(
            { message: 'none', details: { code: 'NO_PASSKEY' } },
            { status: 409 }
          );
        }
        return HttpResponse.json({
          session: 'webauthn-session',
          username: 'u1',
          options: { challenge: bufferToBase64url(bytes(1, 2)), rpId: 'localhost' },
        });
      }),
      http.post(`${API}/auth/login/passkey/finish`, async ({ request }) => {
        sent.finish.push(await request.json());
        return HttpResponse.json({
          user: {
            id: 'u1',
            email: 'test@example.com',
            name: 'Test',
            householdId: 'hh-1',
            householdRole: 'admin',
          },
          idToken: 'id-pk',
          accessToken: 'access-pk',
          refreshToken: 'refresh-pk',
        });
      })
    );
    return sent;
  }

  it('not offered when the deployment has passkeys off (after the probe answers)', async () => {
    installWebAuthn();
    const sent = passkeyLoginServer({ available: false });
    renderLogin();
    await waitFor(() => expect(sent.probes).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('button', { name: /use a passkey/i })).not.toBeInTheDocument();
  });

  it('signs in with a passkey: email, browser ceremony, assertion JSON, dashboard', async () => {
    installWebAuthn();
    get.mockResolvedValue({
      id: 'cred-1',
      rawId: bytes(3),
      type: 'public-key',
      authenticatorAttachment: 'platform',
      getClientExtensionResults: () => ({}),
      response: {
        clientDataJSON: bytes(4),
        authenticatorData: bytes(5),
        signature: bytes(6),
        userHandle: null,
      },
    });
    const sent = passkeyLoginServer({ available: true });
    const user = userEvent.setup();
    renderLogin();

    await user.type(screen.getByLabelText(/email/i), 'test@example.com');
    await user.click(await screen.findByRole('button', { name: /use a passkey/i }));
    await screen.findByText('Dashboard Page');

    expect(sent.start).toEqual([{ email: 'test@example.com' }]);
    const publicKey = get.mock.calls[0][0].publicKey as PublicKeyCredentialRequestOptions;
    expect(Array.from(new Uint8Array(publicKey.challenge as ArrayBuffer))).toEqual([1, 2]);
    expect(sent.finish).toEqual([
      {
        username: 'u1',
        session: 'webauthn-session',
        credential: expect.objectContaining({
          id: 'cred-1',
          response: {
            clientDataJSON: bufferToBase64url(bytes(4)),
            authenticatorData: bufferToBase64url(bytes(5)),
            signature: bufferToBase64url(bytes(6)),
          },
        }),
      },
    ]);
    expect(useAuthStore.getState().accessToken).toBe('access-pk');
  });

  it('an account without a passkey is told so and stays on the page', async () => {
    installWebAuthn();
    passkeyLoginServer({ available: true, noPasskey: true });
    const user = userEvent.setup();
    renderLogin();

    await user.type(screen.getByLabelText(/email/i), 'test@example.com');
    await user.click(await screen.findByRole('button', { name: /use a passkey/i }));
    expect(await screen.findByText(/no passkey for this account yet/i)).toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });

  it('asks for a valid email before starting', async () => {
    installWebAuthn();
    const sent = passkeyLoginServer({ available: true });
    const user = userEvent.setup();
    renderLogin();

    await user.click(await screen.findByRole('button', { name: /use a passkey/i }));
    expect(await screen.findByText(/valid email/i)).toBeInTheDocument();
    expect(sent.start).toHaveLength(0);
  });
});

describe('LoginPage — staying signed in (ADR 0034)', () => {
  afterEach(() => {
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it('asks on the website, off by default', () => {
    renderLogin();
    const box = screen.getByRole('checkbox', { name: /keep me signed in on this device/i });
    expect(box).not.toBeChecked();
  });

  it('inside a shell with the keychain plugin says the device stays signed in instead of asking', () => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
      PluginHeaders: [
        {
          name: 'SecureStorage',
          methods: [
            { name: 'internalGetItem', rtype: 'promise' },
            { name: 'internalSetItem', rtype: 'promise' },
            { name: 'internalRemoveItem', rtype: 'promise' },
          ],
        },
      ],
    };
    renderLogin();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(
      screen.getByText(/this device stays signed in until you sign out\./i)
    ).toBeInTheDocument();
    // Password recovery is still one tap away.
    expect(screen.getByRole('link', { name: /forgot/i })).toBeInTheDocument();
  });

  it('inside a shell whose bridge does not list the plugin keeps the website checkbox', () => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
    };
    renderLogin();
    expect(
      screen.getByRole('checkbox', { name: /keep me signed in on this device/i })
    ).not.toBeChecked();
    expect(screen.queryByText(/stays signed in until you sign out/i)).not.toBeInTheDocument();
  });
});
