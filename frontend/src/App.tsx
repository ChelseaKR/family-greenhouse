import { Suspense, lazy, useEffect, type MouseEvent } from 'react';
import { Routes, Route, Navigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@/store/authStore';
import { Layout } from '@/components/Layout';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { NotFoundPage } from '@/components/NotFoundPage';
import { Toaster } from '@/components/Toaster';
import { RouteAnnouncer, ROUTE_LOADING_ATTRIBUTE } from '@/components/RouteAnnouncer';
import { RouteErrorBoundary } from '@/components/RouteErrorBoundary';
import { AppBannerGuard } from '@/components/AppBannerGuard';
import { GoogleAnalyticsPageViews } from '@/components/GoogleAnalyticsPageViews';
import { NativeLaunchReady } from '@/components/NativeLaunchReady';
import { NativeFrame } from '@/components/NativeFrame';
import { HomeRedirect } from '@/features/onboarding/HomeRedirect';
import { useNativeTextSize } from '@/hooks/useNativeTextSize';
import { useAppStoreTransactionSync } from '@/hooks/useAppStoreTransactionSync';
import { loadLegalCatalog } from '@/i18n/legalCatalog';
import { isNativeApp } from '@/lib/platform';
import { noteSignedIn } from '@/lib/nativeIntroState';
import { AgeGate } from '@/features/auth/AgeGate';
import { loadAgeSignal } from '@/services/nativeAgeRange';

// Route-level code splitting. Each feature module compiles into its own
// chunk; the initial bundle drops by ~150 KB because the marketing landing
// page, plant flows, billing, etc. don't ship until the user navigates to
// them. The named-export helper keeps the rest of the codebase ergonomic.
const lazyNamed = <K extends string, T extends Record<string, React.ComponentType<unknown>>>(
  importer: () => Promise<T>,
  name: K
) => lazy(() => importer().then((m) => ({ default: m[name] })));

// The legal pages' copy is a deferred catalog fragment, not part of the startup
// i18n bundle (see src/i18n/legalCatalog.ts). Awaiting it inside the lazy
// factory — in parallel with the page's own chunk — means the component never
// mounts before its strings are registered, so a legal page cannot flash raw
// `legal.foo.bar` keys on navigation, on hydration of a prerendered page, or in
// the build-time prerender.
const lazyLegal = <K extends string, T extends Record<string, React.ComponentType<unknown>>>(
  importer: () => Promise<T>,
  name: K
) => lazyNamed(() => Promise.all([importer(), loadLegalCatalog()]).then(([m]) => m), name);

const LandingPage = lazyNamed(() => import('@/features/landing/LandingPage'), 'LandingPage');
const LoginPage = lazyNamed(() => import('@/features/auth/LoginPage'), 'LoginPage');
const RegisterPage = lazyNamed(() => import('@/features/auth/RegisterPage'), 'RegisterPage');
const ConfirmEmailPage = lazyNamed(
  () => import('@/features/auth/ConfirmEmailPage'),
  'ConfirmEmailPage'
);
const ForgotPasswordPage = lazyNamed(
  () => import('@/features/auth/ForgotPasswordPage'),
  'ForgotPasswordPage'
);
const ResetPasswordPage = lazyNamed(
  () => import('@/features/auth/ResetPasswordPage'),
  'ResetPasswordPage'
);
const DashboardPage = lazyNamed(
  () => import('@/features/dashboard/DashboardPage'),
  'DashboardPage'
);
const PlantsPage = lazyNamed(() => import('@/features/plants/PlantsPage'), 'PlantsPage');
const PlantDetailPage = lazyNamed(
  () => import('@/features/plants/PlantDetailPage'),
  'PlantDetailPage'
);
const AddPlantPage = lazyNamed(() => import('@/features/plants/AddPlantPage'), 'AddPlantPage');
const PlantPassportPage = lazyNamed(
  () => import('@/features/plants/PlantPassportPage'),
  'PlantPassportPage'
);
const ImportPlantsPage = lazyNamed(
  () => import('@/features/plants/ImportPlantsPage'),
  'ImportPlantsPage'
);
const SharedPlantPage = lazyNamed(
  () => import('@/features/plants/SharedPlantPage'),
  'SharedPlantPage'
);
const TasksPage = lazyNamed(() => import('@/features/tasks/TasksPage'), 'TasksPage');
const CrossHomeTodayPage = lazyNamed(
  () => import('@/features/today/CrossHomeTodayPage'),
  'CrossHomeTodayPage'
);
const HouseholdPage = lazyNamed(
  () => import('@/features/household/HouseholdPage'),
  'HouseholdPage'
);
const AwayRecapPage = lazyNamed(
  () => import('@/features/household/AwayRecapPage'),
  'AwayRecapPage'
);
const SettingsPage = lazyNamed(() => import('@/features/settings/SettingsPage'), 'SettingsPage');
const AccountPage = lazyNamed(() => import('@/features/settings/AccountPage'), 'AccountPage');
const HelpPage = lazyNamed(() => import('@/features/help/HelpPage'), 'HelpPage');
const HelpTopicPage = lazyNamed(() => import('@/features/help/HelpTopicPage'), 'HelpTopicPage');
const AnalyticsPage = lazyNamed(
  () => import('@/features/analytics/AnalyticsPage'),
  'AnalyticsPage'
);
const ChatPage = lazyNamed(() => import('@/features/chat/ChatPage'), 'ChatPage');
const WelcomeFlow = lazyNamed(() => import('@/features/onboarding/WelcomeFlow'), 'WelcomeFlow');
const HouseholdOnboarding = lazyNamed(
  () => import('@/features/household/HouseholdOnboarding'),
  'HouseholdOnboarding'
);
const JoinHouseholdPage = lazyNamed(
  () => import('@/features/household/JoinHouseholdPage'),
  'JoinHouseholdPage'
);
const BlogIndex = lazyNamed(() => import('@/features/blog/BlogIndex'), 'BlogIndex');
const BlogPost = lazyNamed(() => import('@/features/blog/BlogPost'), 'BlogPost');
const CareIndex = lazyNamed(() => import('@/features/care/CareIndex'), 'CareIndex');
const CareGuidePage = lazyNamed(() => import('@/features/care/CareGuidePage'), 'CareGuidePage');
const PetSafePage = lazyNamed(() => import('@/features/petsafe/PetSafePage'), 'PetSafePage');
const PetSafePlantPage = lazyNamed(
  () => import('@/features/petsafe/PetSafePlantPage'),
  'PetSafePlantPage'
);
const SitPage = lazyNamed(() => import('@/features/sitter/SitPage'), 'SitPage');
const SitBriefPage = lazyNamed(() => import('@/features/sitter/SitBriefPage'), 'SitBriefPage');
const KioskPage = lazyNamed(() => import('@/features/kiosk/KioskPage'), 'KioskPage');
const ScanTagPage = lazyNamed(() => import('@/features/tags/ScanTagPage'), 'ScanTagPage');
const PlantTagsPage = lazyNamed(() => import('@/features/tags/PlantTagsPage'), 'PlantTagsPage');
const CaretakerPage = lazyNamed(
  () => import('@/features/caretaker/CaretakerPage'),
  'CaretakerPage'
);
const CaretakerReportPage = lazyNamed(
  () => import('@/features/caretaker/CaretakerReportPage'),
  'CaretakerReportPage'
);
const ChangelogPage = lazyNamed(
  () => import('@/features/changelog/ChangelogPage'),
  'ChangelogPage'
);
const PrivacyPage = lazyLegal(() => import('@/features/legal/PrivacyPage'), 'PrivacyPage');
const AccountDeletionPage = lazyLegal(
  () => import('@/features/legal/AccountDeletionPage'),
  'AccountDeletionPage'
);
const SupportPage = lazyLegal(() => import('@/features/legal/SupportPage'), 'SupportPage');
const TermsPage = lazyLegal(() => import('@/features/legal/TermsPage'), 'TermsPage');
const StatusPage = lazyNamed(() => import('@/features/status/StatusPage'), 'StatusPage');
const PricingPage = lazyNamed(() => import('@/features/pricing/PricingPage'), 'PricingPage');
const GiftLandingPage = lazyNamed(
  () => import('@/features/gift/GiftLandingPage'),
  'GiftLandingPage'
);

/**
 * Single source of truth for the /onboarding route gate. Default: bounce
 * already-onboarded users to /welcome. With `?mode=add`, render the
 * onboarding form so a user with an existing household can spin up a
 * second one (multi-household).
 */
function OnboardingGate({ hasHousehold }: { hasHousehold: boolean }) {
  const [params] = useSearchParams();
  const isAddingAnother = params.get('mode') === 'add';
  if (hasHousehold && !isAddingAnother) {
    return <Navigate to="/welcome" replace />;
  }
  return <HouseholdOnboarding />;
}

function RouteFallback() {
  const { t } = useTranslation();
  return (
    <div
      className="flex min-h-[60vh] items-center justify-center"
      role="status"
      {...{ [ROUTE_LOADING_ATTRIBUTE]: '' }}
    >
      <LoadingSpinner size="lg" />
      <span className="sr-only">{t('common.loading')}</span>
    </div>
  );
}

function focusPrimaryContent(event: MouseEvent<HTMLAnchorElement>) {
  const main = document.querySelector<HTMLElement>('main');
  if (!main) return;

  // The hash target wraps the router so it exists during lazy-route loading,
  // but authenticated layouts render their repeated sidebar inside that
  // wrapper. Native fragment focus would therefore resume Tab traversal in
  // the navigation. Move focus to the page's actual main landmark instead.
  event.preventDefault();
  main.tabIndex = -1;
  if (window.location.hash !== '#main-content') {
    window.history.pushState(null, '', '#main-content');
  }
  main.focus();
  main.scrollIntoView({ block: 'start' });
}

function App() {
  const { t } = useTranslation();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const user = useAuthStore((state) => state.user);
  const hasHousehold = user?.householdId != null;
  // iOS shell: honor the system text size (Dynamic Type). No-op elsewhere.
  useNativeTextSize();
  // iPhone app with App Store purchases on: keep the server current with
  // StoreKit (ADR 0041). No-op elsewhere.
  useAppStoreTransactionSync(isAuthenticated && hasHousehold);
  // Inside the shells, being signed in ends the intro's story for this
  // install and lets the next sign-out show its last page (ADR 0035).
  useEffect(() => {
    if (isAuthenticated && isNativeApp()) noteSignedIn();
  }, [isAuthenticated]);
  // App-store age assurance: ask for the age range once per launch, in the
  // iPhone app only (services/nativeAgeRange.ts; the website resolves at once).
  useEffect(() => {
    void loadAgeSignal();
  }, []);

  return (
    <>
      {/* The skip link must point to a target that exists on every page,
          including unauthenticated routes that don't render the Layout. We
          keep the fragment target on the Suspense wrapper as a loading-state
          fallback; activation moves focus to the rendered main landmark. */}
      <a href="#main-content" className="skip-link" onClick={focusPrimaryContent}>
        {t('common.skipToMain')}
      </a>
      <Toaster />
      <RouteAnnouncer />
      <RouteErrorBoundary>
        <Suspense fallback={<RouteFallback />}>
          <div id="main-content" tabIndex={-1}>
            <Routes>
              {/* Public routes */}
              {/* `/` is where household creation and invite acceptance both
                  land, so it is the one place that can route a brand-new
                  household into the first run without either of those flows
                  knowing it exists. HomeRedirect is imported eagerly (it is a
                  few lines and does no I/O) so this hop stays instant. */}
              {/* Inside the iOS/Android shells a signed-out `/` is the sign-in
                  screen, never the marketing page. The landing page is a
                  website: it renders the live plan catalog with prices
                  (PricingGrid), plan buttons and trial terms, which App
                  Review reads as a purchase path outside In-App Purchase
                  (Guideline 3.1.1), and a first screen that is the website
                  is the "repackaged website" signal Guideline 4.2 rejects.
                  Registration stays one tap away on the sign-in screen. */}
              <Route
                path="/"
                element={
                  isAuthenticated ? (
                    <HomeRedirect />
                  ) : isNativeApp() ? (
                    <Navigate to="/login" replace />
                  ) : (
                    <LandingPage />
                  )
                }
              />
              <Route
                path="/login"
                element={
                  isAuthenticated ? (
                    <Navigate to="/dashboard" replace />
                  ) : (
                    <AgeGate>
                      <LoginPage />
                    </AgeGate>
                  )
                }
              />
              <Route
                path="/register"
                element={
                  isAuthenticated ? (
                    <Navigate to="/dashboard" replace />
                  ) : (
                    <AgeGate holdWhilePending>
                      <RegisterPage />
                    </AgeGate>
                  )
                }
              />
              <Route path="/confirm-email" element={<ConfirmEmailPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route
                path="/join/:inviteCode"
                element={
                  <AgeGate holdWhilePending>
                    <JoinHouseholdPage />
                  </AgeGate>
                }
              />
              {/* Public cutting-share landing page — works logged-out (the
                  preview endpoint has no auth, like invite validation). */}
              <Route path="/shared/:code" element={<SharedPlantPage />} />
              <Route path="/blog" element={<BlogIndex />} />
              <Route path="/care" element={<CareIndex />} />
              <Route path="/care/:slug" element={<CareGuidePage />} />
              <Route path="/pet-safe" element={<PetSafePage />} />
              {/* One page per plant with a cited verdict in the curated pet-toxicity
                  table. Served at the edge by prefix, not by route-map entry (see
                  frontend/scripts/build-spa-router.mjs). */}
              <Route path="/pet-safe/:slug" element={<PetSafePlantPage />} />
              {/* Public, no-account plant-sitting page — works logged-out (the
                  sitter endpoints have no auth; the token is the credential). */}
              <Route path="/sit/:token" element={<SitPage />} />
              {/* The printable handoff brief for the same token (ADR 0015). */}
              <Route path="/sit/:token/brief" element={<SitBriefPage />} />
              {/* Public, no-account household wall display. Long-lived token,
                  no navigation off this page by design — see
                  backend/src/services/kioskService.ts for the threat model. */}
              <Route path="/kiosk/:token" element={<KioskPage />} />
              {/* Plant-tag scan page (ADR 0016): public by design — the
                  256-bit token in the path is the only credential, and the
                  person holding the phone has no account. */}
              <Route path="/tag/:token" element={<ScanTagPage />} />
              {/* Token-scoped caretaker page. Public like /sit — the 256-bit
                  token is the only credential and there is no account. */}
              <Route path="/caretaker/:token" element={<CaretakerPage />} />
              <Route path="/blog/:slug" element={<BlogPost />} />
              <Route path="/changelog" element={<ChangelogPage />} />
              <Route path="/legal/privacy" element={<PrivacyPage />} />
              <Route path="/account-deletion" element={<AccountDeletionPage />} />
              <Route path="/support" element={<SupportPage />} />
              <Route path="/legal/terms" element={<TermsPage />} />
              <Route path="/status" element={<StatusPage />} />
              {/* Help is PUBLIC on purpose. Behind ProtectedRoute it was
                  unreachable to the two people most likely to need it — someone
                  deciding whether to sign up, and someone locked out of their
                  account — and no search engine could index a single answer. */}
              <Route path="/help" element={<HelpPage />} />
              <Route path="/help/:topicId" element={<HelpTopicPage />} />
              <Route path="/pricing" element={<PricingPage />} />
              {/* Public gift-subscription landing page (ADR 0028): a giver
                  buying this for someone else's household has no reason to
                  have signed up for their own first, so this must be
                  reachable and readable with no login wall — the checkout
                  mutation itself still requires a signed-in buyer. */}
              <Route path="/gift" element={<GiftLandingPage />} />

              {/* Protected routes */}
              <Route
                element={
                  <AgeGate>
                    <ProtectedRoute />
                  </AgeGate>
                }
              >
                <Route
                  path="/onboarding"
                  element={
                    // `?mode=add` lets users create an additional household
                    // from the switcher without bouncing them off this route.
                    <OnboardingGate hasHousehold={hasHousehold} />
                  }
                />
                <Route path="/welcome" element={<WelcomeFlow />} />
                <Route path="/account" element={<AccountPage />} />
                {/* The plant passport (#676) is a print document, so it sits
                    OUTSIDE the Layout: no sidebar, header or banner reaches
                    the paper. It still needs a household, like the Layout
                    routes below. */}
                <Route
                  path="/plants/:plantId/passport"
                  element={
                    hasHousehold ? <PlantPassportPage /> : <Navigate to="/onboarding" replace />
                  }
                />

                <Route element={hasHousehold ? <Layout /> : <Navigate to="/onboarding" replace />}>
                  <Route path="/dashboard" element={<DashboardPage />} />
                  <Route path="/plants" element={<PlantsPage />} />
                  <Route path="/plants/new" element={<AddPlantPage />} />
                  <Route path="/plants/import" element={<ImportPlantsPage />} />
                  <Route path="/plants/:plantId" element={<PlantDetailPage />} />
                  <Route path="/tasks" element={<TasksPage />} />
                  <Route path="/tags" element={<PlantTagsPage />} />
                  <Route path="/today" element={<CrossHomeTodayPage />} />
                  <Route path="/chat" element={<ChatPage />} />
                  <Route path="/household" element={<HouseholdPage />} />
                  <Route path="/away-recap" element={<AwayRecapPage />} />
                  <Route path="/household/caretaker-report" element={<CaretakerReportPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/settings/billing" element={<SettingsPage />} />
                  <Route path="/analytics" element={<AnalyticsPage />} />
                </Route>
              </Route>

              <Route path="*" element={<NotFoundPage />} />
            </Routes>
            {/* Inside the Suspense boundary on purpose: it commits with the
                first rendered route, not with the loading fallback. */}
            <NativeLaunchReady />
          </div>
        </Suspense>
      </RouteErrorBoundary>
      {/* After the routed content, so its effect reads the new page's title. */}
      <GoogleAnalyticsPageViews />
      <AppBannerGuard />
      {/* iOS app only: keeps the native tab and navigation bars in step with
          the route. Nothing on the website. */}
      <NativeFrame />
    </>
  );
}

export default App;
