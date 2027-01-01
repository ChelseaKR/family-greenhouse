import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicRoutePaths } from '../../../scripts/public-routes.mjs';
import { declaredRoutePaths, sampleUrlFor } from '../../../scripts/app-routes.mjs';
import { isAppPromotionPage } from '@/config/appPromotion';

/** The module as it reads with the launch switch at `id`. */
async function withStoreId(id: string | null) {
  vi.resetModules();
  vi.doMock('@/config/site', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/config/site')>()),
    WEB_APP_STORE_ID: id,
  }));
  return import('@/config/appPromotion');
}

afterEach(() => {
  vi.doUnmock('@/config/site');
  vi.resetModules();
});

const PUBLISHED = publicRoutePaths() as string[];

describe('pages that may point to the iPhone app', () => {
  it('is every published page except /gift, which shows gift codes', () => {
    expect(PUBLISHED.length).toBeGreaterThan(20);
    expect(PUBLISHED.filter((path) => !isAppPromotionPage(path))).toEqual(['/gift']);
  });

  it('is no other route the app declares, tokenized ones included', () => {
    const published = new Set(PUBLISHED);
    const contentRoutes = ['/blog/:slug', '/care/:slug', '/pet-safe/:slug', '/help/:topicId'];
    const others = (declaredRoutePaths() as string[]).filter(
      (path) => !published.has(path) && !contentRoutes.includes(path)
    );
    expect(others).toEqual(
      expect.arrayContaining([
        '/sit/:token',
        '/sit/:token/brief',
        '/join/:inviteCode',
        '/kiosk/:token',
        '/tag/:token',
        '/caretaker/:token',
        '/shared/:code',
        '/dashboard',
      ])
    );
    expect(others.filter((path) => isAppPromotionPage(sampleUrlFor(path)))).toEqual([]);
  });
});

describe('the App Store banner tag and link', () => {
  it('are off everywhere while the id is unset', async () => {
    const { appBannerTag, appStoreLinkFor } = await withStoreId(null);
    for (const path of PUBLISHED) {
      expect(appBannerTag(path)).toBe('');
      expect(appStoreLinkFor(path)).toBeNull();
    }
  });

  it('carry the app id and nothing else once it is set', async () => {
    const { appBannerTag, appStoreLinkFor } = await withStoreId('6812185914');
    expect(appBannerTag('/care/monstera')).toBe(
      '<meta name="apple-itunes-app" content="app-id=6812185914" />'
    );
    expect(appStoreLinkFor('/')).toBe('https://apps.apple.com/app/id6812185914');
    for (const path of ['/gift', '/sit/abc', '/join/abc', '/kiosk/abc', '/tag/abc']) {
      expect(appBannerTag(path), path).toBe('');
      expect(appStoreLinkFor(path), path).toBeNull();
    }
  });
});
