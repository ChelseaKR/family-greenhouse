import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/store/authStore';
import { householdService, listMyHouseholds } from '@/services/householdService';
import { authService } from '@/services/authService';
import { getErrorMessage } from '@/services/api';
import { BrandMark } from '@/components/BrandMark';
import { Button } from '@/components/Button';
import { buttonStyles } from '@/components/buttonStyles';
import { Card } from '@/components/Card';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { Alert } from '@/components/Alert';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { track } from '@/services/analytics';
import { Trans, useTranslation } from 'react-i18next';
import { PUBLIC_REGISTRATION_AVAILABLE } from '@/config/commercialStatus';

/**
 * True only when the server answered 404. A 5xx, a rate limit, a timeout or no
 * answer at all is a read that failed, and says nothing about the invite.
 */
function isNotFound(error: unknown): boolean {
  return (error as { response?: { status?: unknown } } | null)?.response?.status === 404;
}

export function JoinHouseholdPage() {
  const { t } = useTranslation();
  useDocumentTitle(t('joinInvite.documentTitle'));
  const { inviteCode } = useParams<{ inviteCode: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAuthenticated, setHousehold, setActiveHouseholdId } = useAuthStore();
  const [error, setError] = useState<string | null>(null);

  const {
    data: inviteData,
    isLoading,
    isFetching: isFetchingInvite,
    error: validateError,
    refetch: refetchInvite,
  } = useQuery({
    queryKey: ['invite', inviteCode],
    queryFn: () => householdService.validateInvite(inviteCode!),
    enabled: !!inviteCode,
  });

  // Belonging to SOME household (the common case — a Cognito claim every
  // onboarded user has) used to redirect away from this page unconditionally,
  // which made it impossible for anyone but a brand-new user to ever accept a
  // second household's invite. Only the household THIS invite targets matters.
  const { data: memberships, isLoading: membershipsLoading } = useQuery({
    queryKey: ['me', 'households'],
    queryFn: listMyHouseholds,
    enabled: isAuthenticated,
    staleTime: 60_000,
  });
  const isAlreadyMember =
    isAuthenticated &&
    !!inviteData?.household &&
    (memberships?.some((m) => m.householdId === inviteData.household.id) ?? false);

  const joinMutation = useMutation({
    mutationFn: () => householdService.joinWithInvite(inviteCode!),
    onSuccess: async (household) => {
      track('household_joined');
      track('invite_accepted');
      setHousehold(household.id, 'member');
      // joinHousehold just wrote our `custom:household_id` claim to Cognito,
      // but the current token predates it — and requireHousehold returns a 403
      // (not a 401), so the auth interceptor's refresh-on-401 never kicks in.
      // Without refreshing here, the very next request (e.g. adding a plant)
      // reaches the backend with no household context and fails with
      // "User must belong to a household". Mirror HouseholdOnboarding's
      // first-household flow and refresh now so the token carries the claim.
      // Best-effort: if it fails, the interceptor still recovers on a 401.
      const { refreshToken, setTokens } = useAuthStore.getState();
      if (refreshToken) {
        try {
          const tokens = await authService.refreshToken(refreshToken);
          setTokens(tokens.idToken, tokens.accessToken, tokens.refreshToken);
        } catch {
          // fall through — the interceptor's on-demand refresh catches up.
        }
      }
      // Open on the household just joined: one picked earlier in the switcher
      // would otherwise still be the active one. The switcher's list was read
      // on this page a moment ago, before the join, so read it again.
      setActiveHouseholdId(null);
      void queryClient.invalidateQueries({ queryKey: ['me', 'households'] });
      navigate('/');
    },
    onError: (err) => {
      setError(getErrorMessage(err));
    },
  });

  if (isLoading || (isAuthenticated && membershipsLoading)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-paper">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  // "Invalid or expired" only when the server said so: `valid: false`, or a
  // 404 (or an address with no code to ask about). `validateError ||
  // !inviteData?.valid` used to put every failed read here too, so a 503 or a
  // dropped connection sent someone holding a good invite back to the admin
  // for a new one. Anything short of a verdict is a read we did not get.
  const verdict = inviteData?.valid;
  const isInvalid =
    verdict === false || (verdict === undefined && (!inviteCode || isNotFound(validateError)));
  const loadFailed = !isInvalid && verdict !== true;

  return (
    // <main> and <h1>: the page had no landmark and its title was an h2.
    <main className="min-h-screen flex flex-col justify-center px-4 py-12 sm:px-6 lg:px-8 bg-paper">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="flex justify-center">
          <BrandMark variant="wordmark" />
        </div>
        <h1 className="mt-6 text-center font-serif text-2xl text-ink">{t('joinInvite.title')}</h1>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <Card>
          {isInvalid ? (
            <div className="text-center space-y-4">
              <Alert variant="error">{t('joinInvite.invalid')}</Alert>
              <p className="text-sm text-gray-500">{t('joinInvite.askNewLink')}</p>
              {isAuthenticated ? (
                <Link to="/onboarding" className={buttonStyles({ variant: 'secondary' })}>
                  {t('joinInvite.goToOnboarding')}
                </Link>
              ) : (
                <Link to="/login" className={buttonStyles({ variant: 'secondary' })}>
                  {t('auth.signInButton')}
                </Link>
              )}
            </div>
          ) : loadFailed ? (
            <div className="text-center space-y-4">
              <Alert variant="error">{t('joinInvite.loadFailed')}</Alert>
              <Button onClick={() => void refetchInvite()} isLoading={isFetchingInvite}>
                {t('common.retry')}
              </Button>
            </div>
          ) : isAlreadyMember ? (
            <div className="text-center space-y-4">
              <Alert variant="info">
                <Trans
                  i18nKey="joinInvite.alreadyMember"
                  values={{ household: inviteData?.household.name }}
                  components={{ strong: <strong /> }}
                />
              </Alert>
              <Link to="/" className={buttonStyles({ variant: 'secondary' })}>
                {t('joinInvite.goToHousehold')}
              </Link>
            </div>
          ) : !isAuthenticated ? (
            <div className="text-center space-y-4">
              <p className="text-gray-600">
                <Trans
                  i18nKey="joinInvite.invitedToJoinNamed"
                  values={{ household: inviteData?.household.name }}
                  components={{ strong: <strong /> }}
                />
              </p>
              <p className="text-sm text-gray-500">
                {PUBLIC_REGISTRATION_AVAILABLE
                  ? t('joinInvite.signInOrCreate')
                  : t('joinInvite.signInExisting')}
              </p>
              <div className="flex gap-3 justify-center">
                <Link to={`/login?redirect=/join/${inviteCode}`} className={buttonStyles()}>
                  {t('auth.signInButton')}
                </Link>
                {PUBLIC_REGISTRATION_AVAILABLE && (
                  <Link
                    to={`/register?redirect=/join/${inviteCode}`}
                    className={buttonStyles({ variant: 'secondary' })}
                  >
                    {t('auth.createAccount')}
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <div className="text-center space-y-6">
              {error && <Alert variant="error">{error}</Alert>}

              <p className="text-gray-600">{t('joinInvite.invitedToJoin')}</p>
              <p className="text-xl font-semibold text-gray-900">{inviteData?.household.name}</p>

              <div className="flex gap-3 justify-center">
                <Link to="/onboarding" className={buttonStyles({ variant: 'secondary' })}>
                  {t('common.cancel')}
                </Link>
                <Button onClick={() => joinMutation.mutate()} isLoading={joinMutation.isPending}>
                  {t('joinInvite.join')}
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </main>
  );
}
