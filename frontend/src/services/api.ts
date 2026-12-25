/**
 * The single axios instance every frontend service uses. Two interceptors
 * run on every request:
 *
 *   1. Request: attach `Authorization: Bearer <idToken>` (Cognito ID token,
 *      which carries custom:household_id — falls back to the access token
 *      for pre-2026-05-31 persisted sessions where idToken is null).
 *   2. Response: on a 401 to a non-/auth/* route, call /auth/refresh once
 *      and retry the original request. If refresh itself 401s, log the user
 *      out silently — letting the ProtectedRoute kick them to /login.
 *
 * The access token (Cognito access token, distinct from idToken) is sent in
 * `X-Cognito-Access-Token` only for the two routes that need it for
 * Cognito-direct calls: PATCH /auth/me and POST /auth/change-password.
 *
 * Concurrency: a single shared `refreshPromise` serializes refreshes when
 * many requests 401 simultaneously. The first request to 401 starts the
 * refresh; every subsequent 401 awaits the SAME promise and retries its own
 * original request with the new token. If the refresh fails, all waiters
 * reject and logout fires exactly once (from the refresh promise itself).
 */
import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { useAuthStore } from '@/store/authStore';
import { planLimitHitContext, track } from '@/services/analytics';
import i18n from '@/i18n';
import { isNativeApp } from '@/lib/platform';
import { sessionVaultAvailable } from '@/services/sessionVault';
import { isAuthRejectionStatus } from '@/lib/authRejection';
import { nativePlanNoteKey } from '@/services/appStoreAvailability';
import { PAID_PLANS_PAUSED_ON_WEB } from '@/config/commercialStatus';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

export const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

/** Minimal shape of the auth state the header builder reads. */
type AuthHeaderState = {
  idToken: string | null;
  accessToken: string | null;
  activeHouseholdId: string | null;
};

/**
 * Build the shared auth headers — `Authorization: Bearer <idToken>` (falling
 * back to the access token for pre-fix persisted sessions) plus the active
 * household pin. Used by both the axios request interceptor and the chat
 * stream's raw `fetch`, so the scheme can't drift between them.
 */
export function buildAuthHeaders(state: AuthHeaderState): Record<string, string> {
  const headers: Record<string, string> = {};
  const authToken = state.idToken ?? state.accessToken;
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  if (state.activeHouseholdId) {
    headers['X-Household-Id'] = state.activeHouseholdId;
  }
  return headers;
}

// Request interceptor to add auth token + active household pin.
api.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    // Authorization carries the ID token, which is the only one that carries
    // the `custom:household_id` claim the backend's requireHousehold reads
    // (access-token fallback handles pre-fix persisted sessions). The
    // `X-Household-Id` pin lets a switched-household user scope requests; the
    // backend resource handlers refuse cross-household access, so a forged
    // header still can't read another household's data. See buildAuthHeaders.
    if (config.headers) {
      const headers = buildAuthHeaders(useAuthStore.getState());
      // A request that already carries X-Household-Id addressed a specific
      // home on purpose — cross-home Today acting on a row from a household
      // other than the active one (ADR 0017). The active-household pin must
      // not overwrite it; the backend still membership-checks whatever is
      // sent, so this widens nothing.
      const explicitHousehold = config.headers.get('X-Household-Id');
      for (const [k, v] of Object.entries(headers)) {
        if (k === 'X-Household-Id' && explicitHousehold) continue;
        config.headers[k] = v;
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Shared in-flight refresh. While set, every 401 awaits this single promise
// instead of racing its own refresh (Cognito refresh tokens are reusable, but
// a stampede still burns requests and can interleave setTokens writes).
// Resolves with the bearer token to retry with; rejects if the refresh failed.
let refreshPromise: Promise<string> | null = null;

/**
 * The refresh token to try with, or null. Inside the shells the token lives
 * in the device keychain and reaches state only once the store has read it
 * (authStore.restoreVaultedSession), so a request that 401s at launch,
 * before that read has landed, waits for it rather than concluding there is
 * nothing to refresh with. On the website this is a plain state read.
 */
async function usableRefreshToken(): Promise<string | null> {
  const { refreshToken, restoreVaultedSession } = useAuthStore.getState();
  if (refreshToken || !sessionVaultAvailable()) return refreshToken;
  await restoreVaultedSession();
  return useAuthStore.getState().refreshToken;
}

/**
 * Did the server answer, and refuse? An axios error carries a `response`
 * only when one arrived; a request error (no `response`) is a network
 * failure. Anything that is not an axios error at all is a bug in our own
 * code rather than a verdict on the session, so it is not a refusal either.
 */
function refreshWasRefused(error: unknown): boolean {
  // An answer is a refusal only when it says no to the session (400/401/403).
  // A 5xx or 429 is the server failing to judge it, not a verdict.
  return (
    axios.isAxiosError(error) &&
    error.response !== undefined &&
    isAuthRejectionStatus(error.response.status)
  );
}

function startRefresh(refreshToken: string): Promise<string> {
  return axios
    .post(`${API_URL}/auth/refresh`, { refreshToken })
    .then((response) => {
      const { idToken, accessToken, refreshToken: newRefreshToken } = response.data;
      useAuthStore.getState().setTokens(idToken, accessToken, newRefreshToken);
      // Prefer the ID token (household claims); tolerate refresh responses
      // that only carry an access token, mirroring the request interceptor.
      return (idToken ?? accessToken) as string;
    })
    .catch((refreshError: unknown) => {
      // Fires once, here, no matter how many requests are waiting.
      // Silently logout - don't force redirect, let ProtectedRoute handle it.
      //
      // But only when the server actually refused. A refresh that never got
      // an answer — offline, DNS, a dropped connection, a timeout — says
      // nothing about whether this session is still good, and treating it as
      // a refusal threw the user out of the app for the duration of a tunnel.
      // The session stays; the next answered 401 still ends it.
      if (refreshWasRefused(refreshError)) useAuthStore.getState().logout();
      throw refreshError;
    })
    .finally(() => {
      refreshPromise = null;
    });
}

// Response interceptor for token refresh
api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };

    // A 402 is the API saying "your plan does not include this" — a cap
    // reached or a locked feature met. It is the funnel's "hit a limit" step
    // (docs/analytics.md), recorded here once for every gated surface rather
    // than at each call site, so a newly gated route is counted without anyone
    // remembering to instrument it. The context is the route family, never
    // the route (ids dropped), and retries of one refusal count once.
    if (error.response?.status === 402) {
      const context = planLimitHitContext(originalRequest?.url);
      if (context) track('plan_limit_hit', { context });
    }

    // Only handle 401 once per request and don't handle auth endpoints
    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !originalRequest.url?.includes('/auth/')
    ) {
      originalRequest._retry = true;

      const refreshToken = await usableRefreshToken();

      if (!refreshToken) {
        if (sessionVaultAvailable()) {
          // A shell with the keychain: one WebView, no other tabs. A session
          // this device cannot refresh is over, and a full sign-out clears
          // the stale tokens so the next launch does not retry them.
          useAuthStore.getState().logout();
          return Promise.reject(error);
        }
        // No refresh token in THIS tab (refresh tokens are sessionStorage-
        // only). Clear this tab's in-memory session without rewriting the
        // shared localStorage payload — other tabs may hold valid sessions
        // and a full logout() here would cascade to all of them.
        useAuthStore.getState().clearLocalSession();
        return Promise.reject(error);
      }

      if (!refreshPromise) {
        refreshPromise = startRefresh(refreshToken);
      }

      try {
        const bearer = await refreshPromise;
        if (originalRequest.headers) {
          originalRequest.headers.Authorization = `Bearer ${bearer}`;
        }
        return api(originalRequest);
      } catch {
        // Refresh failed. A refusal already logged out inside startRefresh;
        // a 5xx or network failure kept the session for a retry.
        // Reject with the original 401 so callers see a consistent error.
      }
    }

    return Promise.reject(error);
  }
);

/**
 * Run the shared token refresh (or join the one already in flight) and resolve
 * with the new bearer. For the few AUTHENTICATED `/auth/*` routes — the
 * interceptor above never retries a `/auth/*` 401, because on the sign-in
 * routes a 401 means "wrong password", not "stale token". Rejects without
 * touching the session when this tab holds no refresh token.
 */
export async function refreshSession(): Promise<string> {
  const refreshToken = await usableRefreshToken();
  if (!refreshToken) throw new Error('No refresh token in this tab');
  if (!refreshPromise) refreshPromise = startRefresh(refreshToken);
  return refreshPromise;
}

/**
 * Shape of a backend error body. The `details` field is populated by the
 * Zod-backed validation middleware as `{ "field": ["message1", ...] }`.
 */
export interface ApiError {
  message: string;
  code?: string;
  details?: Record<string, string[]>;
}

/**
 * Best-effort error-to-string for displaying in toasts/alerts. The backend
 * standardizes errors to JSON `{"message": string, "details"?: unknown}`,
 * but we still tolerate plain-string bodies (legacy text/plain responses,
 * proxies, or JSON the client failed to parse). Falls back to the JS Error
 * message, then a generic string. Never throws.
 *
 * A request that got no answer at all (offline, the API unreachable, a
 * timeout) has nothing from the server to show, and axios's own text for it
 * is the English "Network Error" or "timeout of 15000ms exceeded". That used
 * to be shown as is, in every language, on the website and in the apps; it is
 * now the translated `connection.requestUnreachable`.
 */
export function getErrorMessage(error: unknown): string {
  const message = serverErrorMessage(error);
  // A 402 is the plan refusing something, and its message usually ends by
  // telling a web reader to upgrade or buy. Inside the apps, which cannot sell
  // a plan (Guideline 3.1.1), and on the website while it sells none, those
  // sentences are dropped and the rest — what the plan allows, what to remove
  // first — is kept.
  if (
    axios.isAxiosError(error) &&
    error.response?.status === 402 &&
    (isNativeApp() || PAID_PLANS_PAUSED_ON_WEB)
  ) {
    return withoutPurchaseCalls(message);
  }
  return message;
}

/**
 * `message` without the calls to action the backend's plan refusals carry:
 * a sentence that starts with "Upgrade", "Buy" or "Choose a paid plan", and a
 * trailing ", or upgrade …" clause. When nothing else is left, the app's
 * neutral line (`nativePlanNoteKey`): "Plan changes aren't available in the
 * app.", or in the iPhone app that sells plans, where to find them. The website
 * says that new paid plans are paused.
 */
export function withoutPurchaseCalls(message: string): string {
  const kept = message
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !/^(upgrade|buy|choose a paid plan)\b/i.test(sentence.trim()))
    .map((sentence) => sentence.replace(/,\s*or (upgrade|choose a paid plan)\b[^.!?]*/i, ''));
  const text = kept.join(' ').trim();
  if (text) return text;
  return i18n.t(
    PAID_PLANS_PAUSED_ON_WEB && !isNativeApp() ? 'commercialHold.headline' : nativePlanNoteKey()
  );
}

function serverErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    if (isNoResponseError(error)) {
      return i18n.t('connection.requestUnreachable');
    }
    const data: unknown = error.response?.data;
    // Standard contract: JSON body with a string `message`.
    if (
      data &&
      typeof data === 'object' &&
      typeof (data as { message?: unknown }).message === 'string' &&
      (data as { message: string }).message
    ) {
      return (data as { message: string }).message;
    }
    // Plain-string body. It may still be JSON text if the server mislabeled
    // the content type — try to pull `message` out before using it verbatim.
    if (typeof data === 'string' && data.trim()) {
      try {
        const parsed: unknown = JSON.parse(data);
        if (
          parsed &&
          typeof parsed === 'object' &&
          typeof (parsed as { message?: unknown }).message === 'string'
        ) {
          return (parsed as { message: string }).message;
        }
      } catch {
        // Not JSON — fall through to the raw string.
      }
      // Don't surface gateway HTML error pages as toast text.
      if (!data.trimStart().startsWith('<')) {
        return data;
      }
    }
    return error.message || i18n.t('common.unexpectedError');
  }
  if (error instanceof Error) {
    return error.message;
  }
  return i18n.t('common.unexpectedError');
}

/** No response came back: offline, unreachable, or timed out (not cancelled). */
function isNoResponseError(error: AxiosError): boolean {
  if (error.response) return false;
  return (
    error.code === AxiosError.ERR_NETWORK ||
    error.code === AxiosError.ECONNABORTED ||
    error.code === AxiosError.ETIMEDOUT ||
    error.message === 'Network Error'
  );
}
