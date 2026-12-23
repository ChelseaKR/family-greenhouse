import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { authService } from '@/services/authService';
import { useAuthStore } from '@/store/authStore';
import { server, handlers } from '../../msw/server';

describe('authService', () => {
  it('login returns the user/tokens payload', async () => {
    server.use(handlers.authLoginOk);
    const res = await authService.login({
      email: 'test@example.com',
      password: 'password123',
    });
    expect(res.user.email).toBe('test@example.com');
    expect(res.accessToken).toBe('access-1');
  });

  it('login surfaces 401 as a thrown error', async () => {
    server.use(handlers.authLoginOk);
    await expect(
      authService.login({ email: 'test@example.com', password: 'wrong' })
    ).rejects.toMatchObject({ response: { status: 401 } });
  });

  it('getCurrentUser sends bearer token from the store', async () => {
    useAuthStore.setState({ accessToken: 'access-1' });
    server.use(handlers.authMe);
    const me = await authService.getCurrentUser();
    expect(me.id).toBe('u1');
  });

  // `/auth/*` calls are never retried by the api interceptor, so an app left
  // open for more than an hour refused a new name or password.
  describe('with an ID token that has expired', () => {
    const API = 'http://localhost:4000';
    const jwt = (exp: number) => `h.${btoa(JSON.stringify({ exp }))}.s`;
    const stale = jwt(Math.floor(Date.now() / 1000) - 60);
    const fresh = jwt(Math.floor(Date.now() / 1000) + 3600);

    it.each([
      ['updateProfile', () => authService.updateProfile({ name: 'Ada' })],
      [
        'changePassword',
        () => authService.changePassword({ oldPassword: 'a', newPassword: 'Password1234' }),
      ],
    ])('%s refreshes first and sends the new tokens, once', async (_name, call) => {
      useAuthStore.setState({ idToken: stale, accessToken: 'old', refreshToken: 'refresh-1' });
      const seen: Array<[string | null, string | null]> = [];
      const answer = ({ request }: { request: Request }) => {
        const bearer = request.headers.get('authorization');
        seen.push([bearer, request.headers.get('x-cognito-access-token')]);
        return bearer === `Bearer ${fresh}`
          ? HttpResponse.json({ id: 'u1', email: 'a@b.com', name: 'Ada' })
          : HttpResponse.json({ message: 'Unauthorized' }, { status: 401 });
      };
      server.use(
        http.post(`${API}/auth/refresh`, () =>
          HttpResponse.json({ idToken: fresh, accessToken: 'new', refreshToken: 'refresh-1' })
        ),
        http.patch(`${API}/auth/me`, answer),
        http.post(`${API}/auth/change-password`, answer)
      );
      await call();
      expect(seen).toEqual([[`Bearer ${fresh}`, 'new']]);
    });
  });
});
