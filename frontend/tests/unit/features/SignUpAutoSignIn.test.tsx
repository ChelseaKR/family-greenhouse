import { beforeEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { ConfirmEmailPage } from '@/features/auth/ConfirmEmailPage';
import { RegisterPage } from '@/features/auth/RegisterPage';
import {
  HOLD_MS,
  forgetSignUpCredentials,
  holdSignUpCredentials,
  takeSignUpCredentials,
} from '@/features/auth/signUpHandoff';
import { useAuthStore } from '@/store/authStore';
import { server } from '../../msw/server';

vi.mock('@/services/analytics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/analytics')>();
  return { ...actual, track: vi.fn() };
});

vi.mock('@/services/googleAnalytics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/googleAnalytics')>();
  return { ...actual, trackGoogleConversion: vi.fn() };
});

const API = 'http://localhost:4000';
const EMAIL = 'new.person@example.invalid';
const PASSWORD = 'Password1234';

const NEW_USER = {
  id: 'u-new',
  email: EMAIL,
  name: 'New Person',
  householdId: null,
  householdRole: null,
};

function LoginLanding() {
  const state = useLocation().state as { justConfirmed?: boolean } | null;
  return <div>Login Page{state?.justConfirmed && <span> confirmed</span>}</div>;
}

function renderFlow(entry: string = '/register') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/confirm-email" element={<ConfirmEmailPage />} />
        <Route path="/login" element={<LoginLanding />} />
        <Route path="/dashboard" element={<div>Dashboard Route</div>} />
        <Route path="/join/:code" element={<div>Join Route</div>} />
      </Routes>
    </MemoryRouter>
  );
}

/** Answers sign-up and confirm, and counts and records every sign-in. */
function stubApi(options: { confirmStatus?: number; loginStatus?: number } = {}) {
  const logins: unknown[] = [];
  server.use(
    http.post(`${API}/auth/signup`, () =>
      HttpResponse.json({ message: 'Check your email' }, { status: 201 })
    ),
    http.post(`${API}/auth/confirm`, () =>
      options.confirmStatus && options.confirmStatus >= 400
        ? HttpResponse.json(
            { message: 'Invalid confirmation code' },
            { status: options.confirmStatus }
          )
        : HttpResponse.json({ message: 'Email confirmed' })
    ),
    http.post(`${API}/auth/login`, async ({ request }) => {
      logins.push(await request.json());
      if (options.loginStatus && options.loginStatus >= 400) {
        return HttpResponse.json({ message: 'Nope' }, { status: options.loginStatus });
      }
      return HttpResponse.json({
        user: NEW_USER,
        idToken: 'id-new',
        accessToken: 'access-new',
        refreshToken: 'refresh-new',
      });
    })
  );
  return logins;
}

async function signUp(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/full name/i), 'New Person');
  await user.type(screen.getByLabelText(/email address/i), EMAIL);
  await user.type(screen.getByLabelText(/^password\s*\*?$/i), PASSWORD);
  await user.click(screen.getByRole('button', { name: /create account/i }));
  await screen.findByLabelText(/confirmation code/i);
}

async function enterCode(user: ReturnType<typeof userEvent.setup>, code = '123456') {
  const field = screen.getByLabelText(/confirmation code/i);
  await user.clear(field);
  await user.type(field, code);
  await user.click(screen.getByRole('button', { name: /confirm email/i }));
}

describe('sign-up handoff: signed in once the code is accepted', () => {
  beforeEach(() => {
    forgetSignUpCredentials();
    sessionStorage.clear();
    localStorage.clear();
    useAuthStore.getState().logout();
  });

  it('signs the same tab in after the code and skips the second sign-in', async () => {
    const logins = stubApi();
    renderFlow();
    const user = userEvent.setup();

    await signUp(user);
    // Nothing is signed in, and no sign-in was tried, before the code.
    expect(logins).toHaveLength(0);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);

    await enterCode(user);

    expect(await screen.findByText('Dashboard Route')).toBeInTheDocument();
    expect(logins).toEqual([{ email: EMAIL, password: PASSWORD }]);
    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(true);
    expect(state.user?.id).toBe('u-new');
    expect(state.idToken).toBe('id-new');
    // The hardened default: the refresh token stays in this tab's
    // sessionStorage, never localStorage.
    expect(state.rememberMe).toBe(false);
    expect(localStorage.getItem('auth-storage') ?? '').not.toContain('refresh-new');
    expect(sessionStorage.getItem('auth-storage-session') ?? '').toContain('refresh-new');
  });

  it('never writes the password to web storage', async () => {
    stubApi();
    renderFlow();
    const user = userEvent.setup();

    await signUp(user);
    const stored = [localStorage, sessionStorage].flatMap((area) =>
      Array.from({ length: area.length }, (_, i) => area.getItem(area.key(i) ?? '') ?? '')
    );
    // The control applied: the pending confirmation (the email) is stored.
    expect(stored.join('\n')).toContain(EMAIL);
    expect(stored.join('\n')).not.toContain(PASSWORD);
  });

  it('keeps an invite redirect: lands on the invite, not the dashboard', async () => {
    stubApi();
    renderFlow('/register?redirect=%2Fjoin%2Fcode-1');
    const user = userEvent.setup();

    await signUp(user);
    await enterCode(user);

    expect(await screen.findByText('Join Route')).toBeInTheDocument();
  });

  it('does not sign in when the code is refused, and does on the right code after', async () => {
    let confirmStatus = 400;
    const logins: unknown[] = [];
    server.use(
      http.post(`${API}/auth/signup`, () =>
        HttpResponse.json({ message: 'Check your email' }, { status: 201 })
      ),
      http.post(`${API}/auth/confirm`, () =>
        confirmStatus >= 400
          ? HttpResponse.json({ message: 'Invalid confirmation code' }, { status: confirmStatus })
          : HttpResponse.json({ message: 'Email confirmed' })
      ),
      http.post(`${API}/auth/login`, async ({ request }) => {
        logins.push(await request.json());
        return HttpResponse.json({
          user: NEW_USER,
          idToken: 'id-new',
          accessToken: 'access-new',
          refreshToken: 'refresh-new',
        });
      })
    );
    renderFlow();
    const user = userEvent.setup();

    await signUp(user);
    await enterCode(user, '000000');
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid confirmation code/i);
    expect(logins).toHaveLength(0);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);

    confirmStatus = 200;
    await enterCode(user, '123456');
    expect(await screen.findByText('Dashboard Route')).toBeInTheDocument();
    expect(logins).toHaveLength(1);
  });

  it('does not sign in on an expired code, and does on the resent one', async () => {
    const logins = stubApi();
    let resent = false;
    server.use(
      http.post(`${API}/auth/confirm`, () =>
        resent
          ? HttpResponse.json({ message: 'Email confirmed' })
          : HttpResponse.json({ message: 'Confirmation code has expired' }, { status: 400 })
      ),
      http.post(`${API}/auth/resend-code`, () => {
        resent = true;
        return HttpResponse.json({ message: 'Sent' });
      })
    );
    renderFlow();
    const user = userEvent.setup();

    await signUp(user);
    await enterCode(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(/expired/i);
    expect(logins).toHaveLength(0);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);

    await user.click(screen.getByRole('button', { name: /resend/i }));
    await waitFor(() => expect(resent).toBe(true));
    await enterCode(user, '654321');
    expect(await screen.findByText('Dashboard Route')).toBeInTheDocument();
    expect(logins).toHaveLength(1);
  });

  it('falls back to the sign-in page, quietly, when the sign-in is refused', async () => {
    const logins = stubApi({ loginStatus: 401 });
    renderFlow();
    const user = userEvent.setup();

    await signUp(user);
    await enterCode(user);

    expect(await screen.findByText(/Login Page/)).toBeInTheDocument();
    expect(screen.getByText(/confirmed/)).toBeInTheDocument();
    expect(logins).toHaveLength(1);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('falls back to the sign-in page when the account is asked for an authenticator code', async () => {
    server.use(
      http.post(`${API}/auth/signup`, () =>
        HttpResponse.json({ message: 'Check your email' }, { status: 201 })
      ),
      http.post(`${API}/auth/confirm`, () => HttpResponse.json({ message: 'Email confirmed' })),
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json({ challenge: 'SOFTWARE_TOKEN_MFA', session: 's', username: 'u' })
      )
    );
    renderFlow();
    const user = userEvent.setup();

    await signUp(user);
    await enterCode(user);

    expect(await screen.findByText(/Login Page/)).toBeInTheDocument();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('keeps today’s path for a code entered with nothing held (another tab, the email link, a reload)', async () => {
    const logins = stubApi();
    sessionStorage.setItem(
      'fg.pendingConfirmation',
      JSON.stringify({ email: EMAIL, redirect: null })
    );
    renderFlow('/confirm-email');
    const user = userEvent.setup();

    await enterCode(user);

    expect(await screen.findByText(/Login Page/)).toBeInTheDocument();
    expect(logins).toHaveLength(0);
  });
});

describe('signUpHandoff', () => {
  beforeEach(() => forgetSignUpCredentials());

  it('hands the credentials back once, for the same address in any case', () => {
    holdSignUpCredentials({ email: 'Ada@Example.com', password: 'p' }, 1_000);
    expect(takeSignUpCredentials(' ada@example.com ', 2_000)).toEqual({
      email: 'Ada@Example.com',
      password: 'p',
    });
    expect(takeSignUpCredentials('ada@example.com', 2_000)).toBeNull();
  });

  it('gives nothing for another address, and forgets the hold anyway', () => {
    holdSignUpCredentials({ email: 'ada@example.com', password: 'p' }, 1_000);
    expect(takeSignUpCredentials('grace@example.com', 2_000)).toBeNull();
    expect(takeSignUpCredentials('ada@example.com', 2_000)).toBeNull();
  });

  it('gives nothing once the hold is older than HOLD_MS', () => {
    holdSignUpCredentials({ email: 'ada@example.com', password: 'p' }, 1_000);
    expect(takeSignUpCredentials('ada@example.com', 1_000 + HOLD_MS + 1)).toBeNull();
    // Control: inside the window it is handed back.
    holdSignUpCredentials({ email: 'ada@example.com', password: 'p' }, 1_000);
    expect(takeSignUpCredentials('ada@example.com', 1_000 + HOLD_MS)).not.toBeNull();
  });

  it('drops the hold by itself after HOLD_MS, without anyone asking for it', () => {
    vi.useFakeTimers();
    try {
      // `now` is pinned at the hold time, so only the timer can empty it.
      holdSignUpCredentials({ email: 'ada@example.com', password: 'p' }, 1_000);
      vi.advanceTimersByTime(HOLD_MS - 1);
      expect(takeSignUpCredentials('ada@example.com', 1_000)).not.toBeNull();
      holdSignUpCredentials({ email: 'ada@example.com', password: 'p' }, 1_000);
      vi.advanceTimersByTime(HOLD_MS);
      expect(takeSignUpCredentials('ada@example.com', 1_000)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
