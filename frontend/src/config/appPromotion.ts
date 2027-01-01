import { WEB_APP_STORE_ID } from './site';

/**
 * Where the website may point a visitor to the iPhone app, and the tag that
 * does it. Everything here is off while `WEB_APP_STORE_ID` (config/site.ts) is
 * null.
 *
 * An allowlist, so a new private or tokenized route is left out unless someone
 * adds it here. `/gift` is the one published page missing on purpose: it shows
 * a purchased gift code after checkout. tests/unit/config/appPromotion.test.ts
 * compares this with the published route list and with App.tsx.
 */
const PROMOTED_PAGES = new Set([
  '/',
  '/pricing',
  '/blog',
  '/care',
  '/help',
  '/pet-safe',
  '/changelog',
  '/status',
  '/legal/privacy',
  '/legal/terms',
  '/support',
  '/account-deletion',
]);
const PROMOTED_CHILD_PAGE = /^\/(?:blog|care|help|pet-safe)\/[a-z0-9-]+$/;

/** The meta tag's name, which Safari on iPhone reads to draw the banner. */
export const APP_BANNER_META_NAME = 'apple-itunes-app';

/** Whether `pathname` is a public page that may point to the iPhone app. */
export function isAppPromotionPage(pathname: string): boolean {
  return PROMOTED_PAGES.has(pathname) || PROMOTED_CHILD_PAGE.test(pathname);
}

/** The app's App Store page for a link on `pathname`, or null for no link. */
export function appStoreLinkFor(pathname: string): string | null {
  return WEB_APP_STORE_ID && isAppPromotionPage(pathname)
    ? `https://apps.apple.com/app/id${WEB_APP_STORE_ID}`
    : null;
}

/**
 * The Smart App Banner tag for the prerendered page at `pathname`, or '' for
 * none. It never carries an `app-argument`: that is a URL handed to the app,
 * and a page address can hold a token.
 */
export function appBannerTag(pathname: string): string {
  return WEB_APP_STORE_ID && isAppPromotionPage(pathname)
    ? `<meta name="${APP_BANNER_META_NAME}" content="app-id=${WEB_APP_STORE_ID}" />`
    : '';
}
