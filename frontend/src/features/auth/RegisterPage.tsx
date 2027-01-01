import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { authService } from '@/services/authService';
import { getErrorMessage } from '@/services/api';
import { track } from '@/services/analytics';
import { trackGoogleConversion } from '@/services/googleAnalytics';
import { Button } from '@/components/Button';
import { Input } from '@/components/Input';
import { Alert } from '@/components/Alert';
import { PUBLIC_REGISTRATION_AVAILABLE } from '@/config/commercialStatus';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { AuthShell } from './AuthShell';
import { setPendingConfirmation } from './pendingConfirmation';
import { forgetSignUpCredentials, holdSignUpCredentials } from './signUpHandoff';
import { safeAppRedirect } from './safeRedirect';
import { setPendingReferralCode } from '@/features/referrals/pendingReferralCode';
import {
  carriedGuideSlug,
  getPendingGuidePlant,
  guidePlant,
  setPendingGuidePlant,
} from '@/features/onboarding/guidePlantHandoff';
import type { CommonPlant } from '@/features/onboarding/commonPlants';

// Three fields, not four. The form used to ask for the password twice. A
// "Show password" toggle catches a typo the same way without a fourth field,
// and a forgotten password is recoverable from the sign-in page. Most
// visitors who reach this form arrive cold from search, so each extra field
// is a chance to leave (docs/analytics.md, "The funnel").
const makeRegisterSchema = (t: TFunction) =>
  z.object({
    name: z.string().trim().min(2, t('auth.nameMin')).max(100, t('auth.nameMax')),
    email: z.string().email(t('auth.invalidEmail')),
    password: z
      .string()
      .min(12, t('auth.passwordMin'))
      .regex(/[A-Z]/, t('auth.passwordUppercase'))
      .regex(/[a-z]/, t('auth.passwordLowercase'))
      .regex(/[0-9]/, t('auth.passwordNumber')),
  });

type RegisterFormData = z.infer<ReturnType<typeof makeRegisterSchema>>;

export function RegisterPage() {
  const { t } = useTranslation();
  useDocumentTitle(t('auth.signUpTitle'));
  const [searchParams] = useSearchParams();
  const redirect = safeAppRedirect(searchParams.get('redirect'));
  const loginHref = redirect ? `/login?redirect=${encodeURIComponent(redirect)}` : '/login';
  // Refer-a-friend (ADR 0029): `?ref=CODE` names the referring user's link,
  // distinct from a household invite (`?redirect=/join/CODE`, handled by
  // `safeAppRedirect` above and applied after signup by a different flow
  // entirely). Stashed in sessionStorage because register -> confirm-email
  // -> household-onboarding drops query params along the way; read back and
  // sent on `POST /households` by HouseholdOnboarding. A malformed or absent
  // code is simply not stashed — the server treats a bad code as "no bonus",
  // never as a signup error, so there is nothing to validate here.
  const referralCode = searchParams.get('ref');
  useEffect(() => {
    if (referralCode) setPendingReferralCode(referralCode);
  }, [referralCode]);
  // `?plant=<slug>` from a care guide's sign-up link: kept for this visit so
  // the first run can start from that plant (features/onboarding/
  // guidePlantHandoff). Anything that is not a published guide is ignored
  // there, and the value is never rendered.
  const guidePlantSlug = searchParams.get('plant');
  useEffect(() => {
    setPendingGuidePlant(guidePlantSlug);
  }, [guidePlantSlug]);
  // The plant named on the page: the one in the address, or one this tab
  // already carried here (a visitor who went to /login and came back). It is
  // named only when it is one of the first run's preset plants, whose
  // translated names exist; any other guide's plant is carried silently.
  const [storedGuidePlant] = useState(getPendingGuidePlant);
  const addressGuide = carriedGuideSlug(guidePlantSlug);
  const carriedPlant = addressGuide ? guidePlant(addressGuide) : storedGuidePlant;

  if (!PUBLIC_REGISTRATION_AVAILABLE) {
    return (
      <AuthShell
        title={t('auth.registrationPausedTitle')}
        subtitle={t('auth.registrationPausedSubtitle')}
        footer={
          <>
            {t('auth.existingAccount')}{' '}
            <Link to={loginHref} className="font-medium text-primary-700 hover:text-primary-600">
              {t('auth.signInButton')}
            </Link>
          </>
        }
      >
        <Alert variant="info">{t('auth.registrationPausedMessage')}</Alert>
      </AuthShell>
    );
  }

  return (
    <RegistrationForm
      redirect={redirect}
      loginHref={loginHref}
      referred={!!referralCode}
      carriedPlant={carriedPlant}
    />
  );
}

function RegistrationForm({
  redirect,
  loginHref,
  referred,
  carriedPlant,
}: {
  redirect: string | null;
  loginHref: string;
  /** A referral code was captured from `?ref=` — show why signing up here
   *  earns a bonus. Purely informational: whether the bonus actually lands
   *  is decided server-side when the household is created. */
  referred: boolean;
  /** The plant a care guide sent this visitor here for, if the first run can
   *  offer it. Said once under the subtitle, so the visitor knows the plant
   *  came along and what happens to it next. */
  carriedPlant: CommonPlant | undefined;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // Preserve a post-auth redirect (e.g. /join/CODE from a shared invite) across
  // register → confirm → login so an invite-accept flow resumes after signup.
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const registerSchema = useMemo(() => makeRegisterSchema(t), [t]);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
  });

  const onSubmit = async (data: RegisterFormData) => {
    setError(null);
    setIsLoading(true);
    // A second attempt never inherits the first one's password.
    forgetSignUpCredentials();

    try {
      await authService.register({
        name: data.name,
        email: data.email,
        password: data.password,
      });
      // The funnel's first step, fired only once the API has accepted the
      // account. The visitor has no identity yet, so this is held in memory
      // and replayed at first sign-in (services/analytics.ts).
      track('signup_started');
      // The same step as a GA4 `sign_up`, so ads and search can be judged on
      // accounts rather than visits. It carries no field from the form.
      trackGoogleConversion({ name: 'sign_up' });
      setPendingConfirmation({ email: data.email, redirect });
      // Held in this page's memory only, so the confirm page can sign the
      // person in once their code is accepted (./signUpHandoff).
      holdSignUpCredentials({ email: data.email, password: data.password });
      navigate('/confirm-email', { state: { email: data.email, redirect } });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthShell
      title={t('auth.registerTitle')}
      subtitle={
        <>
          {t('auth.registerSubtitle')}
          {carriedPlant && (
            // A block inside the shell's subtitle paragraph: one line under
            // the subtitle, never the slug.
            <span data-testid="guide-plant-next" className="mt-2 block font-medium text-ink">
              {t('auth.guidePlantNext', {
                name: t(`firstRun.picker.plants.${carriedPlant.slug}`),
              })}
            </span>
          )}
        </>
      }
      footer={
        <>
          {t('auth.existingAccount')}{' '}
          <Link to={loginHref} className="font-medium text-primary-700 hover:text-primary-600">
            {t('auth.signInButton')}
          </Link>
        </>
      }
    >
      {referred && (
        <Alert variant="info" className="mb-6">
          {t('auth.referredNotice')}
        </Alert>
      )}

      {error && (
        <Alert variant="error" className="mb-6">
          {error}
        </Alert>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
        <Input
          label={t('auth.fullName')}
          type="text"
          autoComplete="name"
          required
          error={errors.name?.message}
          {...register('name')}
        />

        <Input
          label={t('auth.email')}
          type="email"
          autoComplete="email"
          required
          error={errors.email?.message}
          {...register('email')}
        />

        <div>
          <Input
            label={t('auth.password')}
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            minLength={12}
            required
            error={errors.password?.message}
            helperText={t('auth.passwordHelper')}
            {...register('password')}
          />
          <label className="mt-2 inline-flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary-700"
              checked={showPassword}
              onChange={(event) => setShowPassword(event.target.checked)}
            />
            <span className="text-sm text-gray-700">{t('auth.showPassword')}</span>
          </label>
        </div>

        <Button type="submit" className="w-full" isLoading={isLoading}>
          {t('auth.createAccount')}
        </Button>
      </form>
    </AuthShell>
  );
}
