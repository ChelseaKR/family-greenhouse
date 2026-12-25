import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse, delay } from 'msw';
import { AxiosError } from 'axios';
import { api, getErrorMessage, withoutPurchaseCalls } from '@/services/api';
import { track } from '@/services/analytics';
import { NATIVE_PURCHASES_METHODS, nativePlanNoteKey } from '@/services/appStoreAvailability';
import { useAuthStore } from '@/store/authStore';
import { server, handlers } from '../../msw/server';

// `track` is stubbed; everything else in the shim (identify, reset, the
// plan-limit dedupe ledger the interceptor consults) stays real, so the
// 402 tests below exercise the actual dedupe rather than a mock of it.
vi.mock('@/services/analytics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/analytics')>();
  return { ...actual, track: vi.fn() };
});

// What the build was told about website sales (commercial-status.json): open,
// until a test of the pause says otherwise.
const build = vi.hoisted(() => ({ webSalesPaused: false }));
vi.mock('@/config/commercialStatus', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/commercialStatus')>()),
  get PAID_PLANS_PAUSED_ON_WEB() {
    return build.webSalesPaused;
  },
}));

const API = 'http://localhost:4000';

/** /plants that 401s unless presented the given bearer token. */
function plantsGatedBy(validBearer: string) {
  return http.get(`${API}/plants`, ({ request }) => {
    if (request.headers.get('authorization') !== `Bearer ${validBearer}`) {
      return HttpResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }
    return HttpResponse.json([{ id: 'p1', name: 'Pothos' }]);
  });
}

describe('api interceptors', () => {
  it('attaches Authorization header from auth store', async () => {
    useAuthStore.setState({ accessToken: 'access-1' });
    let captured: string | null = null;
    server.use(
      http.get(`${API}/plants`, ({ request }) => {
        captured = request.headers.get('authorization');
        return HttpResponse.json([]);
      })
    );
    await api.get('/plants');
    expect(captured).toBe('Bearer access-1');
  });

  it('refreshes the token on a 401 and retries the original request', async () => {
    useAuthStore.setState({ accessToken: 'expired', refreshToken: 'refresh-1' });

    let plantCalls = 0;
    server.use(
      http.get(`${API}/plants`, ({ request }) => {
        plantCalls += 1;
        const auth = request.headers.get('authorization');
        if (auth === 'Bearer access-2') return HttpResponse.json([{ id: 'p1' }]);
        return HttpResponse.json({ message: 'Unauthorized' }, { status: 401 });
      }),
      handlers.authRefreshOk
    );

    const res = await api.get('/plants');
    expect(res.status).toBe(200);
    expect(plantCalls).toBe(2);
    expect(useAuthStore.getState().accessToken).toBe('access-2');
  });

  it('logs the user out when refresh itself fails', async () => {
    useAuthStore.setState({
      accessToken: 'expired',
      refreshToken: 'rotten',
      isAuthenticated: true,
      user: {
        id: 'u',
        email: 'e',
        name: 'n',
        householdId: null,
        householdRole: null,
      },
    });

    server.use(
      http.get(`${API}/plants`, () =>
        HttpResponse.json({ message: 'Unauthorized' }, { status: 401 })
      ),
      handlers.authRefreshFail
    );

    await expect(api.get('/plants')).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it('does not loop on /auth/* 401s', async () => {
    let refreshCalls = 0;
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json({ message: 'bad' }, { status: 401 })),
      http.post(`${API}/auth/refresh`, () => {
        refreshCalls += 1;
        return HttpResponse.json({ accessToken: 'a', refreshToken: 'r' });
      })
    );
    await expect(api.post('/auth/login', { email: 'a', password: 'b' })).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(refreshCalls).toBe(0);
  });
});

describe('401 refresh queue', () => {
  it('coalesces concurrent 401s into a single refresh and retries all originals', async () => {
    let refreshCalls = 0;
    server.use(
      plantsGatedBy('id-2'),
      http.post(`${API}/auth/refresh`, async () => {
        refreshCalls += 1;
        // Long enough that every concurrent 401 lands while the refresh is
        // still in flight — the scenario that used to fall through to
        // Promise.reject for all but the first request.
        await delay(100);
        return HttpResponse.json({
          idToken: 'id-2',
          accessToken: 'access-2',
          refreshToken: 'refresh-2',
        });
      })
    );
    useAuthStore.setState({
      idToken: 'expired',
      accessToken: 'expired',
      refreshToken: 'refresh-1',
    });

    const [a, b, c] = await Promise.all([
      api.get('/plants'),
      api.get('/plants'),
      api.get('/plants'),
    ]);

    expect(refreshCalls).toBe(1);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(c.status).toBe(200);
    expect(useAuthStore.getState().idToken).toBe('id-2');
    expect(useAuthStore.getState().refreshToken).toBe('refresh-2');
  });

  it('rejects all waiters and logs out exactly once when the refresh fails', async () => {
    let refreshCalls = 0;
    server.use(
      plantsGatedBy('never-issued'),
      http.post(`${API}/auth/refresh`, async () => {
        refreshCalls += 1;
        await delay(100);
        return HttpResponse.json({ message: 'Bad refresh' }, { status: 401 });
      })
    );
    useAuthStore.setState({
      idToken: 'expired',
      accessToken: 'expired',
      refreshToken: 'refresh-1',
    });
    const logoutSpy = vi.spyOn(useAuthStore.getState(), 'logout');

    const results = await Promise.allSettled([api.get('/plants'), api.get('/plants')]);

    expect(refreshCalls).toBe(1);
    expect(results[0].status).toBe('rejected');
    expect(results[1].status).toBe('rejected');
    expect(logoutSpy).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    logoutSpy.mockRestore();
  });
});

describe('tab-local session clearing (multi-tab logout cascade)', () => {
  it('clears only this tab when there is no refresh token — no localStorage rewrite', async () => {
    server.use(plantsGatedBy('never-issued'));
    // Persist a session the "other tabs" depend on…
    useAuthStore.getState().setTokens('id-1', 'access-1', 'refresh-1');
    expect(localStorage.getItem('auth-storage')).toContain('id-1');
    // …then simulate a freshly-opened tab: idToken inherited from
    // localStorage, but the sessionStorage-only refresh token is absent.
    useAuthStore.setState({ refreshToken: null });

    await expect(api.get('/plants')).rejects.toMatchObject({ response: { status: 401 } });

    // This tab's in-memory session is gone…
    expect(useAuthStore.getState().idToken).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    // …but the shared localStorage payload was NOT rewritten, so other tabs
    // (holding valid refresh tokens) are not cascaded into logout.
    expect(localStorage.getItem('auth-storage')).toContain('id-1');
  });

  it('explicit logout still rewrites localStorage (cross-tab propagation)', () => {
    useAuthStore.getState().setTokens('id-1', 'access-1', 'refresh-1');
    useAuthStore.getState().logout();
    const persisted = localStorage.getItem('auth-storage');
    expect(persisted).not.toBeNull();
    expect(persisted).not.toContain('id-1');
  });
});

describe('getErrorMessage', () => {
  it('extracts message field from axios error', () => {
    const err = {
      isAxiosError: true,
      response: { data: { message: 'boom' } },
      message: 'fallback',
    };
    expect(getErrorMessage(err)).toBe('boom');
  });

  it('falls back to error.message for plain errors', () => {
    expect(getErrorMessage(new Error('plain'))).toBe('plain');
  });

  it('handles unknowns gracefully', () => {
    expect(getErrorMessage('string')).toBe('An unexpected error occurred');
  });

  describe('a request that got no answer', () => {
    // Axios's own text for these is English, and it used to reach the screen
    // as is ("Network Error" on the dashboard, in every language, on the
    // website and in the apps).
    const unreachable = "Can't reach Family Greenhouse. Check your connection and try again.";

    it.each([
      ['offline or unreachable', new AxiosError('Network Error', AxiosError.ERR_NETWORK)],
      ['timed out', new AxiosError('timeout of 15000ms exceeded', AxiosError.ECONNABORTED)],
      ['timed out (transitional)', new AxiosError('timeout exceeded', AxiosError.ETIMEDOUT)],
      ['a bare "Network Error" with no code', new AxiosError('Network Error')],
    ])('%s: says so in words, never the raw axios text', (_label, err) => {
      expect(getErrorMessage(err)).toBe(unreachable);
      expect(getErrorMessage(err)).not.toMatch(/Network Error|timeout/);
    });

    it('is translated, not English under every language', async () => {
      const { default: i18n } = await import('@/i18n');
      const { ensureLanguageCatalog } = await import('@/i18n');
      await ensureLanguageCatalog('es');
      await i18n.changeLanguage('es');
      try {
        expect(getErrorMessage(new AxiosError('Network Error', AxiosError.ERR_NETWORK))).toBe(
          'No se puede conectar con Family Greenhouse. Revisa tu conexión e inténtalo de nuevo.'
        );
      } finally {
        await i18n.changeLanguage('en');
      }
    });

    it('still shows what the server said when it did answer', () => {
      const err = new AxiosError(
        'Request failed with status code 503',
        AxiosError.ERR_BAD_RESPONSE
      );
      err.response = {
        data: { message: 'Down for maintenance' },
        status: 503,
        statusText: '',
        headers: {},
        config: {},
      } as never;
      expect(getErrorMessage(err)).toBe('Down for maintenance');
    });

    it('leaves a cancelled request alone (nobody is waiting on it)', () => {
      expect(getErrorMessage(new AxiosError('canceled', AxiosError.ERR_CANCELED))).toBe('canceled');
    });
  });

  describe('standardized error-body contract', () => {
    function axiosErrorWithBody(data: unknown): AxiosError {
      const err = new AxiosError('Request failed with status code 500');
      err.response = { data, status: 500, statusText: '', headers: {}, config: {} } as never;
      return err;
    }

    it('reads message from the JSON contract, with or without details', () => {
      expect(getErrorMessage(axiosErrorWithBody({ message: 'Plant not found' }))).toBe(
        'Plant not found'
      );
      expect(
        getErrorMessage(axiosErrorWithBody({ message: 'Invalid', details: { name: ['required'] } }))
      ).toBe('Invalid');
    });

    it('falls back to a plain-string body', () => {
      expect(getErrorMessage(axiosErrorWithBody('Watering limit exceeded'))).toBe(
        'Watering limit exceeded'
      );
    });

    it('extracts message from JSON delivered as a string (mislabeled content type)', () => {
      expect(getErrorMessage(axiosErrorWithBody('{"message":"Nope"}'))).toBe('Nope');
    });

    it('does not surface HTML gateway pages; uses the axios message instead', () => {
      expect(getErrorMessage(axiosErrorWithBody('<html><body>502</body></html>'))).toBe(
        'Request failed with status code 500'
      );
    });

    it('falls back to the axios message for empty or shape-less bodies', () => {
      expect(getErrorMessage(axiosErrorWithBody(''))).toBe('Request failed with status code 500');
      expect(getErrorMessage(axiosErrorWithBody({ error: 'no message field' }))).toBe(
        'Request failed with status code 500'
      );
    });
  });
});

/**
 * The same distinction one layer up: the axios interceptor's refresh.
 * A refusal ends the session (the test above). A refresh that never got an
 * answer must not — that is what logged people out mid-tunnel, and what
 * emptied the stored session on an offline reload of the installed app.
 */
describe('refresh that never reached the server', () => {
  it('keeps the session when the refresh fails with a network error', async () => {
    useAuthStore.setState({
      idToken: 'expired-id',
      accessToken: 'expired',
      refreshToken: 'good-refresh',
      isAuthenticated: true,
      user: { id: 'u', email: 'someone@example.invalid', name: 'n' },
    } as never);

    server.use(
      http.get(`${API}/plants`, () =>
        HttpResponse.json({ message: 'Unauthorized' }, { status: 401 })
      ),
      http.post(`${API}/auth/refresh`, () => HttpResponse.error())
    );

    await expect(api.get('/plants')).rejects.toBeDefined();

    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(true);
    expect(state.refreshToken).toBe('good-refresh');
    expect(state.idToken).toBe('expired-id');
  });
});

describe('refresh answered by a server error', () => {
  // A 5xx or 429 from /auth/refresh is the server failing to judge the
  // session, not refusing it. Signing out here cost people their 30-day
  // session (and the keychain copy on iOS) for the length of an outage.
  it.each([500, 502, 503, 429])('keeps the session when the refresh answers %i', async (status) => {
    useAuthStore.setState({
      idToken: 'expired-id',
      accessToken: 'expired',
      refreshToken: 'good-refresh',
      isAuthenticated: true,
      user: { id: 'u', email: 'someone@example.invalid', name: 'n' },
    } as never);

    server.use(
      http.get(`${API}/plants`, () =>
        HttpResponse.json({ message: 'Unauthorized' }, { status: 401 })
      ),
      http.post(`${API}/auth/refresh`, () =>
        HttpResponse.json({ message: 'Service unavailable' }, { status })
      )
    );

    // The caller still gets an error to show (and retry from).
    await expect(api.get('/plants')).rejects.toBeDefined();

    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(true);
    expect(state.refreshToken).toBe('good-refresh');
    expect(state.idToken).toBe('expired-id');
  });

  it.each([400, 403])('still signs out when the refresh answers %i', async (status) => {
    useAuthStore.setState({
      idToken: 'expired-id',
      accessToken: 'expired',
      refreshToken: 'rotten',
      isAuthenticated: true,
      user: { id: 'u', email: 'someone@example.invalid', name: 'n' },
    } as never);

    server.use(
      http.get(`${API}/plants`, () =>
        HttpResponse.json({ message: 'Unauthorized' }, { status: 401 })
      ),
      http.post(`${API}/auth/refresh`, () => HttpResponse.json({ message: 'no' }, { status }))
    );

    await expect(api.get('/plants')).rejects.toBeDefined();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().refreshToken).toBeNull();
  });
});

/**
 * The funnel's "hit a limit" step. Every plan cap and locked feature answers
 * 402 from one place in the API, so it is recorded from one place here — the
 * interceptor — rather than at each of the dozen call sites.
 */
describe('plan-limit refusals (402)', () => {
  it('records the refusal once as plan_limit_hit, with the route family it refused', async () => {
    vi.mocked(track).mockClear();
    server.use(
      http.post(`${API}/plants`, () =>
        HttpResponse.json({ message: 'Plan limit reached' }, { status: 402 })
      )
    );

    await expect(api.post('/plants', { name: 'Pothos' })).rejects.toMatchObject({
      response: { status: 402 },
    });
    // A react-query retry of the same read is the same refusal.
    await expect(api.post('/plants', { name: 'Pothos' })).rejects.toMatchObject({
      response: { status: 402 },
    });

    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('plan_limit_hit', { context: 'plants' });
  });

  it('never carries the id from the refused route', async () => {
    vi.mocked(track).mockClear();
    server.use(
      http.post(`${API}/households/a0000000-0000-4000-8000-000000000001/invites`, () =>
        HttpResponse.json({ message: 'Member cap' }, { status: 402 })
      )
    );

    await expect(
      api.post('/households/a0000000-0000-4000-8000-000000000001/invites', {})
    ).rejects.toMatchObject({ response: { status: 402 } });

    expect(track).toHaveBeenCalledWith('plan_limit_hit', { context: 'households_invites' });
  });

  it('leaves every other status alone', async () => {
    vi.mocked(track).mockClear();
    server.use(
      http.post(`${API}/billing/checkout`, () =>
        HttpResponse.json({ message: 'Already subscribed' }, { status: 409 })
      )
    );

    await expect(api.post('/billing/checkout', {})).rejects.toMatchObject({
      response: { status: 409 },
    });

    expect(track).not.toHaveBeenCalled();
  });
});

describe('plan refusals (402) where nothing can be bought', () => {
  function refusal(message: string, status = 402): AxiosError {
    const err = new AxiosError(`Request failed with status code ${status}`);
    err.response = { data: { message }, status, statusText: '', headers: {}, config: {} } as never;
    return err;
  }
  const HOMES =
    'Your Seedling plan includes 1 home and you already belong to 1 household. Upgrade to Greenhouse for unlimited homes.';
  const SITTER =
    'Your Seedling plan allows 1 live sitter link at a time. Revoke one to create another, or upgrade to Garden for several at once.';

  afterEach(() => {
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    build.webSalesPaused = false;
  });

  // The control: on the website the backend's whole message is shown.
  it('on the website: shows the message as the server wrote it', () => {
    expect(getErrorMessage(refusal(HOMES))).toBe(HOMES);
    expect(getErrorMessage(refusal(SITTER))).toBe(SITTER);
  });

  it('on the website while it sells no new plans: drops the call to upgrade', () => {
    build.webSalesPaused = true;
    expect(getErrorMessage(refusal(HOMES))).toBe(
      'Your Seedling plan includes 1 home and you already belong to 1 household.'
    );
    expect(getErrorMessage(refusal(SITTER))).toBe(
      'Your Seedling plan allows 1 live sitter link at a time. Revoke one to create another.'
    );
    // Nothing left: the reason, and never the apps' own line.
    expect(getErrorMessage(refusal('Upgrade to start chatting.'))).toBe(
      'New paid plans are paused'
    );
    // Only a plan refusal is rewritten.
    expect(getErrorMessage(refusal('Upgrade your browser to continue.', 400))).toBe(
      'Upgrade your browser to continue.'
    );
  });

  it('in the app: keeps what the plan allows and drops the call to upgrade or buy', () => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
    };
    expect(getErrorMessage(refusal(HOMES))).toBe(
      'Your Seedling plan includes 1 home and you already belong to 1 household.'
    );
    expect(getErrorMessage(refusal(SITTER))).toBe(
      'Your Seedling plan allows 1 live sitter link at a time. Revoke one to create another.'
    );
    // Not a 402: untouched, even in the app.
    expect(getErrorMessage(refusal('Upgrade the app to continue.', 400))).toBe(
      'Upgrade the app to continue.'
    );
    // The website's pause is never cited in the app.
    build.webSalesPaused = true;
    expect(getErrorMessage(refusal('Upgrade to start chatting.'))).toBe(
      "Plan changes aren't available in the app."
    );
  });

  it('withoutPurchaseCalls: every refusal shape the backend sends', () => {
    expect(
      withoutPurchaseCalls(
        "Your Seedling plan's 1 plant identifications for this month are used up. Buy a top-up pack of 20 identifications, or upgrade for a higher monthly allowance."
      )
    ).toBe("Your Seedling plan's 1 plant identifications for this month are used up.");
    expect(
      withoutPurchaseCalls(
        "During the no-card Garden trial, identifications use the free plan's allowance of 1 a month, and this month's is used up. Choose a paid plan for a higher monthly allowance."
      )
    ).toBe(
      "During the no-card Garden trial, identifications use the free plan's allowance of 1 a month, and this month's is used up."
    );
    expect(
      withoutPurchaseCalls(
        'Your Seedling plan is limited to 20 plants. Remove or archive a plant before adding more.'
      )
    ).toBe(
      'Your Seedling plan is limited to 20 plants. Remove or archive a plant before adding more.'
    );
    // ADR 0042: a price and a pack never survive into the apps.
    expect(
      withoutPurchaseCalls(
        'Identification is not included in Garden. Buy the 20-identification pack for $1.99, or upgrade to Greenhouse for a monthly allowance.'
      )
    ).toBe('Identification is not included in Garden.');
    expect(
      withoutPurchaseCalls(
        "Your Seedling plan's 1 plant identification for this month is used up. Your allowance resets at the start of next month. Buy a top-up pack of 20 identifications, or upgrade to Greenhouse for a higher monthly allowance."
      )
    ).toBe(
      "Your Seedling plan's 1 plant identification for this month is used up. Your allowance resets at the start of next month."
    );
    // Nothing left: the app's neutral line instead of an empty alert.
    expect(withoutPurchaseCalls('Upgrade to start chatting.')).toBe(
      "Plan changes aren't available in the app."
    );
  });

  // In the iPhone app with In-App Purchase on, plans ARE changed in the app,
  // so the neutral line points at the screen that sells them instead.
  it('withoutPurchaseCalls: in the iPhone app that sells plans, points at Plan status', () => {
    vi.stubEnv('VITE_APP_STORE_PURCHASES', 'true');
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
      PluginHeaders: [
        {
          name: 'NativePurchases',
          methods: NATIVE_PURCHASES_METHODS.map((name) => ({ name })),
        },
      ],
    };
    try {
      expect(withoutPurchaseCalls('Upgrade to start chatting.')).toBe(
        'Plans are in Settings → Plan status, where a household admin can subscribe.'
      );
      expect(nativePlanNoteKey()).toBe('appStore.plansInSettings');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('nativePlanNoteKey: the neutral line wherever the app sells nothing', () => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
    };
    expect(nativePlanNoteKey()).toBe('settings.billing.nativeUnavailable');
  });
});
