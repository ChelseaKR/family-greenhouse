import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { APP_BANNER_META_NAME, isAppPromotionPage } from '@/config/appPromotion';
import { isNativeApp } from '@/lib/platform';

/**
 * Takes the Smart App Banner tag out of <head> when the visitor moves from the
 * prerendered page that shipped it to a private or tokenized one, and always
 * inside the native apps. It never adds the tag: only the prerender does.
 * Renders nothing.
 */
export function AppBannerGuard(): null {
  const { pathname } = useLocation();
  useEffect(() => {
    if (isAppPromotionPage(pathname) && !isNativeApp()) return;
    document.querySelector(`meta[name="${APP_BANNER_META_NAME}"]`)?.remove();
  }, [pathname]);
  return null;
}
