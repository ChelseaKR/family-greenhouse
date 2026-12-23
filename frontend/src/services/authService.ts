import { api, refreshSession } from './api';
import { jwtIsExpired } from '@/lib/jwtExpiry';
import { User, useAuthStore } from '@/store/authStore';

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface RegisterData {
  email: string;
  password: string;
  name: string;
}

export interface AuthResponse {
  user: User;
  /** Cognito ID token — what we send in Authorization. Carries the household
   *  custom claims that the backend's requireHousehold middleware checks. */
  idToken: string;
  /** Cognito access token — only for Cognito-direct endpoints (changePassword,
   *  updateProfile) which Cognito SDK rejects ID tokens for. */
  accessToken: string;
  refreshToken: string;
}

/**
 * What `POST /auth/login` returns instead of tokens when the account has an
 * authenticator app on (#671). The session is Cognito's, opaque, single-use
 * and short-lived; `username` is echoed back verbatim with the code.
 */
export interface MfaChallenge {
  challenge: 'SOFTWARE_TOKEN_MFA';
  session: string;
  username: string;
}

export type LoginResult = AuthResponse | MfaChallenge;

export function isMfaChallenge(result: LoginResult): result is MfaChallenge {
  return (result as MfaChallenge).challenge === 'SOFTWARE_TOKEN_MFA';
}

export interface ConfirmEmailData {
  email: string;
  code: string;
}

export interface ForgotPasswordData {
  email: string;
}

export interface ResetPasswordData {
  email: string;
  code: string;
  newPassword: string;
}

/**
 * The Cognito access token header, refreshed first when the session's hour is
 * up. The api interceptor never retries a 401 from `/auth/*`, so without this
 * an app left open past the hour refused a new name or password. Asked ahead
 * of the request rather than after a 401: `/auth/change-password` also answers
 * 401 for a wrong password, and repeating that would spend a second attempt.
 */
async function freshAccessTokenHeader(): Promise<Record<string, string>> {
  const { idToken } = useAuthStore.getState();
  if (idToken && jwtIsExpired(idToken)) await refreshSession().catch(() => undefined);
  const { accessToken } = useAuthStore.getState();
  return accessToken ? { 'X-Cognito-Access-Token': accessToken } : {};
}

export const authService = {
  async login(credentials: LoginCredentials): Promise<LoginResult> {
    const response = await api.post<LoginResult>('/auth/login', credentials);
    return response.data;
  },

  /**
   * Whether this deployment offers passkeys (#671). Public and cacheable;
   * false until the owner turns them on. Callers ask only where a passkey
   * could run at all (lib/webauthn.ts `passkeysUsableHere`).
   */
  async passkeysAvailable(): Promise<boolean> {
    const response = await api.get<{ available: boolean }>('/auth/passkeys/available');
    return response.data.available === true;
  },

  async startPasskeySignIn(email: string): Promise<{
    session: string;
    username: string;
    options: Record<string, unknown>;
  }> {
    const response = await api.post<{
      session: string;
      username: string;
      options: Record<string, unknown>;
    }>('/auth/login/passkey/start', { email });
    return response.data;
  },

  async finishPasskeySignIn(input: {
    username: string;
    session: string;
    credential: Record<string, unknown>;
  }): Promise<LoginResult> {
    const response = await api.post<LoginResult>('/auth/login/passkey/finish', input);
    return response.data;
  },

  /** The second sign-in step: answer the authenticator-code challenge. */
  async completeMfaSignIn(input: {
    username: string;
    session: string;
    code: string;
  }): Promise<AuthResponse> {
    const response = await api.post<AuthResponse>('/auth/login/mfa', input);
    return response.data;
  },

  async register(data: RegisterData): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>('/auth/signup', data);
    return response.data;
  },

  // Cognito's confirmSignUp mints no tokens — POST /auth/confirm returns only a
  // message. The user signs in afterward (the old AuthResponse typing led the
  // confirm page to read undefined tokens and log itself out).
  async confirmEmail(data: ConfirmEmailData): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>('/auth/confirm', data);
    return response.data;
  },

  async resendConfirmationCode(email: string): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>('/auth/resend-code', { email });
    return response.data;
  },

  async forgotPassword(data: ForgotPasswordData): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>('/auth/forgot-password', data);
    return response.data;
  },

  async resetPassword(data: ResetPasswordData): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>('/auth/reset-password', data);
    return response.data;
  },

  async refreshToken(
    refreshToken: string
  ): Promise<{ idToken: string; accessToken: string; refreshToken: string }> {
    const response = await api.post<{
      idToken: string;
      accessToken: string;
      refreshToken: string;
    }>('/auth/refresh', { refreshToken });
    return response.data;
  },

  async getCurrentUser(): Promise<User> {
    const response = await api.get<User>('/auth/me');
    return response.data;
  },

  async changePassword(data: { oldPassword: string; newPassword: string }): Promise<void> {
    await api.post('/auth/change-password', data, { headers: await freshAccessTokenHeader() });
  },

  async updateProfile(data: {
    name: string;
  }): Promise<{ id: string; email: string; name: string }> {
    const response = await api.patch<{ id: string; email: string; name: string }>(
      '/auth/me',
      data,
      { headers: await freshAccessTokenHeader() }
    );
    return response.data;
  },

  /** GDPR self-delete — wipes the user from Cognito and removes them from
   *  their household. Returns 400 if they're the only admin in a household
   *  with other members. */
  async deleteMe(): Promise<void> {
    await api.delete('/me');
  },

  /** GDPR data-portability export — the authoritative server-side artifact
   *  (profile, notification prefs, memberships, and the plants + tasks of
   *  every household the caller belongs to). Fetched as a blob so the auth
   *  token rides the interceptor; the caller triggers the download. */
  async exportMyData(): Promise<Blob> {
    const response = await api.get('/me/export', { responseType: 'blob' });
    return response.data as Blob;
  },
};
