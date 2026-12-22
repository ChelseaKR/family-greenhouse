import { Link, useNavigate } from 'react-router';
import { AccountSettings } from './AccountSettings';
import { BrandMark } from '@/components/BrandMark';
import { PageHeader } from '@/components/PageHeader';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useTranslation } from 'react-i18next';
import { ChevronLeftIcon } from '@heroicons/react/24/outline';
import { NativeBar, NativeBarButton } from '@/components/NativeList';
import { hasNativeFrame } from '@/lib/platform';
import { useAuthStore } from '@/store/authStore';

/**
 * Account-only surface that does not require a household. A newly registered
 * user can therefore export or delete their account directly from onboarding,
 * satisfying the native-store requirement that deletion not be gated behind
 * completing app setup.
 */
export function AccountPage() {
  const { t } = useTranslation();
  useDocumentTitle(t('settings.tabs.account'));
  const navigate = useNavigate();
  // Before there is a household the apps show no bar, so nothing kept this
  // page clear of the clock or led back to setup. With one, the app's own
  // navigation bar does both.
  const hasHousehold = useAuthStore((state) => Boolean(state.user?.householdId));
  const ownBar = hasNativeFrame() && !hasHousehold;
  return (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-dew/60 bg-paper/95 native-frame:hidden!">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4 sm:px-6">
          <Link to="/" aria-label={t('publicShell.homeLabel', { tagline: t('brand.tagline') })}>
            <BrandMark variant="wordmark" size="sm" compactOnMobile />
          </Link>
          <Link
            to="/onboarding"
            className="text-sm font-medium text-primary-700 underline underline-offset-2"
          >
            {t('mobile.backToSetup')}
          </Link>
        </div>
      </header>
      {ownBar && (
        <NativeBar
          leading={
            <NativeBarButton onPress={() => navigate('/onboarding')}>
              <ChevronLeftIcon className="-ml-1.5 h-6 w-6" strokeWidth={2.25} aria-hidden="true" />
              {t('mobile.backToSetup')}
            </NativeBarButton>
          }
        />
      )}
      <main
        className={
          ownBar
            ? 'mx-auto max-w-3xl space-y-6 px-4 pb-8 pt-2'
            : 'mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6 sm:py-12'
        }
      >
        <PageHeader
          eyebrow={t('settings.page.eyebrow')}
          title={t('settings.account.pageTitle')}
          description={t('settings.page.accountDescription')}
        />
        <AccountSettings />
      </main>
    </div>
  );
}
