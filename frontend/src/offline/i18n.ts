/**
 * The offline queue's copy lives in its own i18next namespace, `offline`
 * (locales/<lng>/offline.json), registered here rather than in
 * `translation.json`. Its own namespace, not a merge into `translation`, so
 * registering it can never make `ensureLocaleCatalog` believe a locale's main
 * catalog is already loaded (it checks `hasResourceBundle(lng,
 * 'translation')`). English is registered on import; another language's
 * fragment is fetched when that language is in use, and until it lands the
 * English text shows (i18next falls back per key).
 *
 * scripts/check-i18n-catalogs.mjs gates `offline` exactly like the other
 * namespaces: key and placeholder parity, plural categories, and the
 * untranslated markers in es/offline.todo.json.
 */
import i18n from '@/i18n';
import en from '@/i18n/locales/en/offline.json';

export const OFFLINE_NS = 'offline';

const LOADERS: Readonly<Record<string, () => Promise<{ default: object }>>> = {
  es: () => import('@/i18n/locales/es/offline.json'),
};

function register(lng: string | undefined): void {
  const code = (lng ?? '').split('-')[0].toLowerCase();
  const load = LOADERS[code];
  if (!load || i18n.hasResourceBundle(code, OFFLINE_NS)) return;
  void load()
    .then(({ default: bundle }) => i18n.addResourceBundle(code, OFFLINE_NS, bundle, true, true))
    .catch(() => undefined);
}

if (!i18n.hasResourceBundle('en', OFFLINE_NS)) {
  i18n.addResourceBundle('en', OFFLINE_NS, en, true, true);
}
register(i18n.language);
i18n.on('languageChanged', register);
