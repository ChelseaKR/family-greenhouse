#!/usr/bin/env node
/**
 * Build gate: the URLs we ADVERTISE and the URLs we actually RENDER must be the
 * same set, nothing behind auth may be rendered, and every page that ships must
 * carry real, non-empty SEO metadata.
 *
 * This is the check that keeps the fix from quietly rotting. `public-routes.mjs`
 * is a shared source, so the two lists start equal — but a route can still fail
 * to render, a stale directory can survive in dist/, someone can add a URL to
 * sitemap.xml by hand, or a page can render markup with an empty <title>. Each
 * of those looks fine in a diff and is invisible until organic traffic doesn't
 * arrive. So the gate compares what is on disk, not what the source says.
 *
 * Run standalone with `npm run seo:check` (after a build); `prerender.mjs` also
 * calls it directly so every build is covered, not only CI.
 *
 * Failure output names the exact route and the exact reason — see the assert
 * messages below.
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { FRONTEND_ROOT, SITE } from './public-routes.mjs';

const DIST = join(FRONTEND_ROOT, 'dist');
const SITEMAP = join(FRONTEND_ROOT, 'public', 'sitemap.xml');
const ROBOTS = join(FRONTEND_ROOT, 'public', 'robots.txt');

/** Every <loc> in the generated sitemap, as root-relative paths. */
function sitemapPaths() {
  const xml = readFileSync(SITEMAP, 'utf8');
  const paths = [];
  const re = /<loc>([^<]+)<\/loc>/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const loc = m[1];
    if (!loc.startsWith(SITE)) {
      throw new Error(`sitemap.xml lists ${loc}, which is not on ${SITE}`);
    }
    paths.push(loc.slice(SITE.length) || '/');
  }
  return paths;
}

/** Every prerendered page in dist/, as the route path it answers for. */
function prerenderedPaths() {
  const found = [];

  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        // Hashed build output, never a route.
        if (entry.name === 'assets' || entry.name === 'brand') continue;
        walk(full);
      } else if (entry.name === 'index.html') {
        const rel = relative(DIST, full).split(sep).slice(0, -1).join('/');
        found.push(rel === '' ? '/' : `/${rel}`);
      }
    }
  };

  walk(DIST);
  return found;
}

/** `Disallow:` prefixes from robots.txt — the auth boundary, read from source. */
function disallowedPrefixes() {
  return readFileSync(ROBOTS, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.toLowerCase().startsWith('disallow:'))
    .map((line) => line.slice('disallow:'.length).trim())
    .filter(Boolean);
}

/** Pull one attribute out of a tag matched by `pattern`. */
function attr(html, pattern) {
  const match = html.match(pattern);
  return match ? match[1] : null;
}

function checkPageMetadata(routePath, html, failures) {
  const where = `${routePath}`;

  const title = attr(html, /<title>([^<]*)<\/title>/);
  if (!title || !title.trim()) failures.push(`${where}: empty or missing <title>`);

  const description = attr(html, /<meta name="description" content="([^"]*)"/);
  if (!description || !description.trim()) {
    failures.push(`${where}: empty or missing meta description`);
  }

  // The defect this gate was written for: a <link rel="canonical"> with no href
  // (or an empty one) tells a crawler the page canonicalizes to nothing.
  const canonicalTag = html.match(/<link rel="canonical"([^>]*)>/);
  if (!canonicalTag) {
    failures.push(`${where}: no <link rel="canonical">`);
  } else {
    const href = attr(html, /<link rel="canonical" href="([^"]*)"/);
    if (!href || !href.trim()) failures.push(`${where}: empty <link rel="canonical">`);
    else if (href !== `${SITE}${routePath}`) {
      // A route may legitimately canonicalize elsewhere, but it must be
      // absolute and on our origin — never a relative or cross-origin value.
      if (!href.startsWith(SITE)) failures.push(`${where}: canonical ${href} is off-site`);
    }
  }

  for (const [label, pattern] of [
    ['og:title', /<meta property="og:title" content="([^"]*)"/],
    ['og:description', /<meta property="og:description" content="([^"]*)"/],
    ['og:url', /<meta property="og:url" content="([^"]*)"/],
    ['og:image', /<meta property="og:image" content="([^"]*)"/],
  ]) {
    const value = attr(html, pattern);
    if (!value || !value.trim()) failures.push(`${where}: empty or missing ${label}`);
  }

  // Build scaffolding must never ship.
  if (html.includes('<!--head:start-->') || html.includes('<!--head:end-->')) {
    failures.push(`${where}: head markers leaked into the shipped HTML`);
  }
  if (html.includes('__API_ORIGIN__')) {
    failures.push(`${where}: unsubstituted __API_ORIGIN__ placeholder`);
  }

  // React hoists <link>/<meta> to <head>; if one is still sitting inside #root
  // the client's first render won't match and React discards the whole
  // prerendered tree — the page would look right to a crawler but hydrate as if
  // nothing had been prerendered at all. entry-server.tsx moves them out.
  const rootTag = html.match(/<div id="root"[^>]*>([\s\S]*?)<\/div>\s*<noscript>/);
  if (rootTag && /<(?:link|meta)\b/.test(rootTag[1])) {
    failures.push(
      `${where}: a hoistable <link>/<meta> is inside #root — React will hoist it to <head> on the client and hydration will mismatch`
    );
  }

  // The prerender exists so a crawler sees CONTENT, not a shell. If the only
  // text in #root is the noscript notice, the render silently produced nothing.
  const root = html.match(/<div id="root"[^>]*>([\s\S]*?)<\/div>\s*<noscript>/);
  const bodyText = root
    ? root[1]
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    : '';
  if (bodyText.length < 200) {
    failures.push(
      `${where}: only ${bodyText.length} characters of visible text rendered — the page is still effectively a shell`
    );
  }

  // A deployed build resolves VITE_API_URL to the real API; if it still points
  // at localhost, the preconnect and CSP would ship a dead origin. Only gate
  // when the variable is actually set, so plain `npm run build` stays green.
  if (process.env.VITE_API_URL && html.includes('localhost')) {
    failures.push(`${where}: localhost reference in a build that set VITE_API_URL`);
  }
}

/**
 * `dist/404.html`, the not-found document (issue #719). The distribution's
 * `404 -> 404` error response serves it for EVERY miss in the frontend bucket —
 * an unpublished `/care/<slug>`, and also a missing `/assets/` chunk, because a
 * distribution's error response cannot be scoped to a prefix. Each assertion
 * below is a property the edge relies on and nothing downstream can repair:
 *
 *   - it exists, or the error response has nothing to serve;
 *   - it carries NO `og:site_name`. That tag is the literal
 *     `aws_route53_health_check.site` matches, and the post-deploy smoke
 *     (`synthetic-page-check.mjs --missing-asset-404`) FAILS — rolling the
 *     release back — if a missing chunk's body contains it. Catching it here
 *     turns a production rollback into a red build;
 *   - no canonical, no `data-prerendered` stamp: it answers for arbitrary
 *     URLs, so it must not claim one, and main.tsx must not hydrate it;
 *   - `noindex`, and the not-found page actually rendered into #root.
 *
 * Exported with `dist` injectable so the unit test can hand it a fixture.
 */
export function notFoundDocumentFailures(dist = DIST) {
  const file = join(dist, '404.html');
  if (!existsSync(file)) {
    return [
      "dist/404.html is missing — CloudFront's 404 error response points at it, so every miss would fall back to S3's XML error document.",
    ];
  }

  const html = readFileSync(file, 'utf8');
  const failures = [];
  if (/property=["']og:site_name["']/.test(html)) {
    failures.push(
      '404.html carries og:site_name — the string the Route 53 site health check matches. The same document answers for a missing /assets/ chunk, so the release smoke would fail and roll production back. Serialize its head with notFoundHeadToTags().'
    );
  }
  if (/<link rel="canonical"/.test(html)) {
    failures.push('404.html carries a <link rel="canonical">, but it answers for arbitrary URLs.');
  }
  if (/data-prerendered=/.test(html)) {
    failures.push(
      '404.html is stamped with data-prerendered, so main.tsx could hydrate it against a URL it was not rendered for.'
    );
  }
  if (!/<meta name="robots" content="noindex/.test(html)) {
    failures.push('404.html is not noindex.');
  }
  // The page's own <h1> inside #root: an empty or spinner-only render has none.
  const root = html.match(/<div id="root"[^>]*>([\s\S]*?)<\/div>\s*<noscript>/);
  if (!root || !/<h1\b/.test(root[1])) {
    failures.push('404.html has no rendered page in #root — the not-found render came back empty.');
  }
  if (html.includes('<!--head:start-->') || html.includes('<!--head:end-->')) {
    failures.push('404.html: head markers leaked into the shipped HTML');
  }
  return failures;
}

/**
 * Apple's Smart App Banner tag (src/config/appPromotion.ts), checked on the
 * built files. `pages` maps a route path, or a file name for the two documents
 * that answer for arbitrary URLs (tokenized ones included), to its HTML.
 *
 *   - Never in app-shell.html, 404.html or /gift, which shows gift codes.
 *   - Never in a store build, whose HTML goes inside the iOS and Android apps.
 *   - Only ever an app id: an `app-argument` would hand a page address to the app.
 *   - On every other public page or on none, so the launch cannot half-happen.
 */
export function appBannerFailures(pages, { storeBuild = false } = {}) {
  const NEVER = new Set(['app-shell.html', '404.html', '/gift']);
  const failures = [];
  const withTag = [];
  const without = [];
  for (const [where, html] of Object.entries(pages)) {
    const tags = html.match(/<meta\b[^>]*apple-itunes-app[^>]*>/gi) ?? [];
    if (tags.length > 0 && (storeBuild || NEVER.has(where))) {
      failures.push(
        `${where}: carries the apple-itunes-app tag${storeBuild ? ' in a store build' : ''}, where it must never appear.`
      );
      continue;
    }
    if (NEVER.has(where)) continue;
    (tags.length > 0 ? withTag : without).push(where);
    if (tags.length > 1) failures.push(`${where}: ${tags.length} apple-itunes-app tags.`);
    for (const tag of tags) {
      if (!/^<meta name="apple-itunes-app" content="app-id=\d+" \/>$/.test(tag)) {
        failures.push(`${where}: apple-itunes-app must carry an app id and nothing else: ${tag}`);
      }
    }
  }
  if (withTag.length > 0 && without.length > 0) {
    failures.push(`apple-itunes-app is missing from public pages: ${without.join(', ')}`);
  }
  return failures;
}

export function checkPrerenderCoverage() {
  const failures = [];

  if (!existsSync(DIST)) throw new Error('dist/ does not exist — run `npm run build` first.');
  if (!existsSync(join(DIST, 'app-shell.html'))) {
    failures.push(
      "dist/app-shell.html is missing — CloudFront's error response and the service worker navigation fallback both point at it."
    );
  }

  const advertised = sitemapPaths();
  const rendered = prerenderedPaths();
  const advertisedSet = new Set(advertised);
  const renderedSet = new Set(rendered);

  // Divergence, both directions.
  for (const path of advertised) {
    if (!renderedSet.has(path)) {
      failures.push(
        `${path}: advertised in sitemap.xml but NOT prerendered — a crawler would be sent to an empty shell.`
      );
    }
  }
  for (const path of rendered) {
    if (!advertisedSet.has(path)) {
      failures.push(
        `${path}: prerendered but NOT in sitemap.xml — either add it to STATIC_ROUTES in public-routes.mjs or stop rendering it.`
      );
    }
  }

  // The auth boundary, re-derived from robots.txt rather than restated here.
  const disallowed = disallowedPrefixes();
  for (const path of rendered) {
    const hit = disallowed.find((prefix) => path === prefix || path.startsWith(prefix));
    if (hit) {
      failures.push(
        `${path}: prerendered even though robots.txt disallows "${hit}". Routes behind auth must never be rendered to static HTML.`
      );
    }
  }

  // Per-page metadata + real content.
  const pages = {};
  for (const path of rendered) {
    const file =
      path === '/'
        ? join(DIST, 'index.html')
        : join(DIST, ...path.split('/').filter(Boolean), 'index.html');
    pages[path] = readFileSync(file, 'utf8');
    checkPageMetadata(path, pages[path], failures);
  }

  // The shell answers for arbitrary URLs, so it must NOT claim a canonical.
  const shell = readFileSync(join(DIST, 'app-shell.html'), 'utf8');
  if (/<link rel="canonical"/.test(shell)) {
    failures.push(
      'app-shell.html carries a <link rel="canonical">. It is served for every non-prerendered path, so a canonical there would point /dashboard, /login and every unknown URL at one page.'
    );
  }
  if (shell.includes('<!--head:start-->')) {
    failures.push('app-shell.html: head markers leaked into the shipped HTML');
  }

  failures.push(...notFoundDocumentFailures(DIST));

  pages['app-shell.html'] = shell;
  const notFound = join(DIST, '404.html');
  if (existsSync(notFound)) pages['404.html'] = readFileSync(notFound, 'utf8');
  failures.push(
    ...appBannerFailures(pages, { storeBuild: process.env.MOBILE_STORE_BUILD === 'true' })
  );

  if (failures.length > 0) {
    const message = [
      `Prerender coverage check FAILED (${failures.length} problem${failures.length === 1 ? '' : 's'}):`,
      ...failures.map((f) => `  ✗ ${f}`),
    ].join('\n');
    throw new Error(message);
  }

  console.log(
    `prerender coverage: ${rendered.length} routes match sitemap.xml exactly; metadata and auth boundary OK`
  );
}

// Allow `node scripts/check-prerender-coverage.mjs` as a standalone gate.
if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    checkPrerenderCoverage();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
