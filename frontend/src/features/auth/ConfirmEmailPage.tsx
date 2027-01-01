import { useMemo, useState } from 'react';
import { useNavigate, useLocation, Link } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { authService, isMfaChallenge, type LoginCredentials } from '@/services/authService';
import { useAuthStore } from '@/store/authStore';
import { track } from '@/services/analytics';
import { trackGoogleConversion } from '@/services/googleAnalytics';
import { getErrorMessage } from '@/services/api';
import { Button } from '@/components/Button';
import { Input } from '@/components/Input';
import { Alert } from '@/components/Alert';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { AuthShell } from './AuthShell';
import { PUBLIC_REGISTRATION_AVAILABLE } from '@/config/commercialStatus';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  clearPendingConfirmation,
  getPendingConfirmation,
  setPendingConfirmation,
} from './pendingConfirmation';
import { safeAppRedirect } from './safeRedirect';
import { takeSignUpCredentials } from './signUpHandoff';

const makeConfirmSchema = (t: TFunction) =>
  z.object({
    code: z.string().regex(/^\d{6}$/, t('auth.confirmationCodeLength')),
  });

type ConfirmFormData = z.infer<ReturnType<typeof makeConfirmSchema>>;

/**
 * The ordinary password sign-in, run once for a person whose code Cognito
 * just accepted. True only when it produced a session. Anything else (a
 * refused or failed request, an authenticator-code challenge, which a
 * minutes-old account should never have) is false, and the caller falls back
 * to the sign-in page; nothing is shown, because the account itself is fine.
 */
async function signInAfterConfirmation(credentials: LoginCredentials): Promise<boolean> {
  try {
    const result = await authService.login(credentials);
    if (isMfaChallenge(result)) return false;
    const { setRememberMe, setTokens, setUser } = useAuthStore.getState();
    // BEFORE setTokens, as on the sign-in page: the hardened default, so the
    // refresh token stays in this tab (store/authStore.ts). "Keep me signed
    // in" is asked for at a later sign-in, never assumed.
    setRememberMe(false);
    setTokens(result.idToken, result.accessToken, result.refreshToken);
    setUser(result.user);
    return true;
  } catch {
    return false;
  }
}

export function ConfirmEmailPage() {
  const { t } = useTranslation();
  useDocumentTitle(t('auth.confirmDocumentTitle'));
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState('');
  // Set when someone with no session (the reminder email's link, a new
  // browser) says they already hold a code. Kept in state as well as in
  // sessionStorage, because storage can be unavailable in private browsing.
  const [enteredEmail, setEnteredEmail] = useState<string | null>(null);

  const state = (location.state as { email?: string; redirect?: string }) ?? {};
  const pending = getPendingConfirmation();
  const email = state.email ?? pending?.email ?? enteredEmail ?? undefined;
  const redirect = state.redirect ?? pending?.redirect ?? undefined;
  const safeRedirect = safeAppRedirect(redirect);
  const loginHref = safeRedirect ? `/login?redirect=${encodeURIComponent(safeRedirect)}` : '/login';
  const confirmSchema = useMemo(() => makeConfirmSchema(t), [t]);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ConfirmFormData>({
    resolver: zodResolver(confirmSchema),
  });

  const resendConfirmation = async (targetEmail: string) => {
    setError(null);
    setInfo(null);
    setIsResending(true);
    try {
      await authService.resendConfirmationCode(targetEmail);
      setPendingConfirmation({
        email: targetEmail,
        redirect: targetEmail === email ? safeRedirect : null,
      });
      setInfo(t('auth.confirmationResent'));
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsResending(false);
    }
  };

  if (!email) {
    return (
      <AuthShell
        title={t('auth.confirmRecoveryTitle')}
        subtitle={t('auth.confirmRecoverySubtitle')}
      >
        {error && (
          <Alert variant="error" className="mb-4">
            {error}
          </Alert>
        )}
        {info && (
          <Alert variant="success" className="mb-4">
            {info}
          </Alert>
        )}
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void resendConfirmation(recoveryEmail.trim());
          }}
        >
          <Input
            key="confirmation-recovery-email"
            label={t('auth.email')}
            type="email"
            autoComplete="email"
            required
            value={recoveryEmail}
            onChange={(event) => setRecoveryEmail(event.target.value)}
          />
          <Button type="submit" className="w-full" isLoading={isResending}>
            {t('auth.resendConfirmation')}
          </Button>
          {/* The confirm-reminder email carries a fresh code and links here. Go
              straight to code entry rather than requesting yet another code. */}
          <Button
            type="button"
            variant="secondary"
            className="w-full"
            onClick={(event) => {
              const form = event.currentTarget.form;
              if (form && !form.reportValidity()) return;
              const target = recoveryEmail.trim();
              if (!target) return;
              setError(null);
              setInfo(null);
              setPendingConfirmation({ email: target, redirect: safeRedirect });
              setEnteredEmail(target);
            }}
          >
            {t('auth.haveConfirmationCode')}
          </Button>
        </form>
        <div className="mt-4 text-center text-sm text-gray-700">
          {t('auth.existingAccount')}{' '}
          <Link to={loginHref} className="font-medium text-primary-700 hover:text-primary-600">
            {t('auth.signInButton')}
          </Link>
        </div>
        {PUBLIC_REGISTRATION_AVAILABLE ? (
          <div className="mt-3 text-center">
            <Link
              to="/register"
              className="text-sm font-medium text-primary-700 hover:text-primary-600"
            >
              {t('auth.goToRegistration')}
            </Link>
          </div>
        ) : (
          <Alert variant="info" className="mt-4">
            {t('auth.registrationPausedMessage')}
          </Alert>
        )}
      </AuthShell>
    );
  }

  const onSubmit = async (data: ConfirmFormData) => {
    setError(null);
    setInfo(null);
    setIsLoading(true);

    try {
      // Cognito's confirmSignUp returns no tokens. (The old code read
      // undefined tokens off this response and wrote a half-authenticated
      // session, then bounced off /onboarding's ProtectedRoute back to /login
      // anyway.)
      await authService.confirmEmail({ email, code: data.code });
      clearPendingConfirmation();
      track('signup_completed');
      // The same step as a GA4 `email_confirmed`. No field from the form or
      // the address is sent with it.
      trackGoogleConversion({ name: 'email_confirmed' });
      // Only now, with the code accepted: if this same tab signed up a moment
      // ago, sign in with what it typed and go on to the first run, keeping
      // any post-auth redirect (e.g. /join/CODE). Taken once, whatever the
      // outcome (./signUpHandoff).
      const held = takeSignUpCredentials(email);
      if (held && (await signInAfterConfirmation(held))) {
        navigate(safeRedirect ?? '/dashboard', { replace: true });
        return;
      }
      // Anyone else (another tab or device, the reminder email's link, a
      // reload, or a sign-in that did not go through) goes to /login with
      // their email prefilled, carrying the same redirect.
      navigate(safeRedirect ? `/login?redirect=${encodeURIComponent(safeRedirect)}` : '/login', {
        state: { email, justConfirmed: true },
      });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  const handleResend = async () => {
    await resendConfirmation(email);
  };

  return (
    <AuthShell
      title={t('auth.confirmTitle')}
      subtitle={
        <>
          {t('auth.confirmSentTo')} <strong>{email}</strong>
        </>
      }
      footer={
        <>
          {t('auth.resendPrompt')}{' '}
          <button
            type="button"
            className="font-medium text-primary-700 hover:text-primary-600 disabled:opacity-50 disabled:cursor-not-allowed"
            onClick={handleResend}
            disabled={isResending}
          >
            {isResending ? t('auth.sending') : t('auth.resendCode')}
          </button>
          {/* An account that is already confirmed is told so here, and has
              nowhere else to go. */}
          <span className="mt-3 block">
            {t('auth.existingAccount')}{' '}
            <Link to={loginHref} className="font-medium text-primary-700 hover:text-primary-600">
              {t('auth.signInButton')}
            </Link>
          </span>
        </>
      }
    >
      {error && (
        <Alert variant="error" className="mb-6">
          {error}
        </Alert>
      )}
      {info && (
        <Alert variant="success" className="mb-6">
          {info}
        </Alert>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
        <Input
          key="confirmation-code"
          label={t('auth.confirmationCode')}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={6}
          autoComplete="one-time-code"
          required
          error={errors.code?.message}
          helperText={t('auth.confirmationCodeHelper')}
          {...register('code')}
        />

        <Button type="submit" className="w-full" isLoading={isLoading}>
          {t('auth.confirmEmailButton')}
        </Button>
      </form>
    </AuthShell>
  );
}
