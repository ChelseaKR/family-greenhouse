// CloudFront Function (viewer-request) for the Family Greenhouse distribution.
//
// WHY THIS EXISTS
//
// The frontend bucket is private and served through Origin Access Control, so
// CloudFront talks to the S3 REST API, not the S3 website endpoint. The REST
// API has no directory index: a request for `/pricing` asks for an object
// literally keyed `pricing`, which does not exist. `default_root_object` does
// NOT fill that gap — it only rewrites the bare `/`. Without this function the
// prerendered marketing pages would be built, uploaded, and never served.
//
// This function now decides the WHOLE routing question, in four kinds:
//
//   0. A page that moved (MOVED below). Answered here with one 301 to its new
//      path, the only response this function writes itself.
//   1. `/assets/...`  content-addressed build output. Left alone, always. The
//      name contains the hash of the bytes, so the object either exists or it
//      genuinely does not, and "does not" must reach the viewer as a 404.
//   1b. `/.well-known/...` well-known URIs (RFC 8615). Left alone for the same
//      reason, plus one of its own: `apple-app-site-association` is
//      extensionless, so rule (3) would rewrite it to the shell and Apple
//      would never see the file the deploy uploaded.
//   2. A prerendered public page (PRERENDERED below). Mapped onto its object:
//      `/pricing` -> `/pricing/index.html`.
//   2b. One segment under a PREFIXED namespace (blog, care, help, pet-safe),
//      mapped the same way unlisted: `/care/monstera` ->
//      `/care/monstera/index.html`; an unpublished slug has no object, so 404.
//   3. An extensionless path the APP routes (APP_EXACT / APP_PATTERNS below).
//      Rewritten to `/app-shell.html` BY NAME — the object always exists, so
//      the request is a hit rather than an error.
//   4. An extensionless path that is neither. Left alone, so S3 answers 404
//      and the viewer gets it, with /404.html as the body (main.tf).
//
// Anything with a dot in its last segment is a file request and is left alone.
//
// WHY (4) EXISTS (issue #719): (3) used to take every extensionless path, so
// every url answered 200. (3) and (4) split on App.tsx's routes, so a url that
// now 404s already rendered "Nothing growing here". See app-routes.mjs.
//
// PRERENDERED is generated from frontend/scripts/public-routes.mjs — the same
// list the sitemap and the prerenderer read. APP_EXACT and APP_PATTERNS are
// generated from src/App.tsx. Regenerate both with
// `npm run spa-router --workspace frontend`; `spa-router:check` fails the gate
// if either drifts. `/` is in no list because it is handled directly.
//
// Covered by frontend/scripts/spa-router.test.mjs — edit both together. The
// test also holds this file under 9,000 bytes (CloudFront's limit is 10,240).
// A new post or guide costs nothing here; only a new static page grows it.

// --- generated from public-routes.mjs: do not edit by hand -------------------
var PRERENDERED = {
  '/pricing': 1,
  '/gift': 1,
  '/blog': 1,
  '/care': 1,
  '/help': 1,
  '/pet-safe': 1,
  '/changelog': 1,
  '/status': 1,
  '/legal/privacy': 1,
  '/legal/terms': 1,
  '/support': 1,
  '/account-deletion': 1,
};
var PREFIXED = '/pet-safe/ /blog/ /care/ /help/';
// --- end generated -----------------------------------------------------------

// --- generated from src/config/redirects.json: do not edit by hand -----------
var MOVED = {
  '/blog/do-yellow-leaves-mean-overwatering': '/blog/signs-of-overwatering-and-how-to-fix-it',
  '/blog/why-are-my-plant-leaves-turning-yellow': '/blog/signs-of-overwatering-and-how-to-fix-it',
};
// --- end generated redirects -------------------------------------------------

// --- generated from App.tsx: do not edit by hand -----------------------------
var APP_EXACT =
  '/account /analytics /away-recap /chat /confirm-email /dashboard /forgot-password /household /household/caretaker-report /login /onboarding /plants /plants/import /plants/new /register /reset-password /settings /settings/billing /tags /tasks /today /welcome';
var APP_PATTERNS =
  '/caretaker/* /join/* /kiosk/* /plants/* /plants/*/passport /shared/* /sit/* /sit/*/brief /tag/*';
// --- end generated App.tsx ---------------------------------------------------

// Space-delimited strings, not object literals: half the bytes, under a hard
// 10 KB ceiling. `*` matches exactly one NON-EMPTY segment, as React Router's
// `:param` does, so segment count + literal equality is exact.
function isAppRoute(path) {
  if ((' ' + APP_EXACT + ' ').indexOf(' ' + path + ' ') !== -1) return true;

  var segments = path.split('/');
  var patterns = APP_PATTERNS.split(' ');
  for (var i = 0; i < patterns.length; i++) {
    var parts = patterns[i].split('/');
    if (parts.length !== segments.length) continue;
    var matched = true;
    for (var j = 1; j < parts.length; j++) {
      if (segments[j] === '' || (parts[j] !== '*' && parts[j] !== segments[j])) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

function handler(event) {
  var request = event.request;
  var uri = request.uri;

  // `www.` never reaches this function: its own distribution 301s it (#797).

  // (1) Content-addressed build output. Never a route, never rewritten: a
  // request for a chunk that is not there has to be a miss, not the shell.
  if (uri === '/assets' || uri.indexOf('/assets/') === 0) {
    return request;
  }

  // (1b) Well-known URIs (RFC 8615) are files, never routes, so a missing one
  // is a 404. Why: build-spa-router.mjs, "Why /.well-known passes through".
  if (uri === '/.well-known' || uri.indexOf('/.well-known/') === 0) {
    return request;
  }

  // Normalise one trailing slash away so `/care/monstera/` and
  // `/care/monstera` resolve to the same object.
  var path = uri.length > 1 && uri.charAt(uri.length - 1) === '/' ? uri.slice(0, -1) : uri;

  // (0) Why a 301 and not a rewrite: build-spa-router.mjs movedPages().
  var moved = MOVED[path.toLowerCase()];
  if (typeof moved === 'string') {
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: { location: { value: moved } },
    };
  }

  if (path === '/') {
    // The prerendered homepage.
    request.uri = '/index.html';
    return request;
  }

  // (2) A prerendered public page.
  if (PRERENDERED[path] === 1) {
    request.uri = path + '/index.html';
    return request;
  }

  // (2b) No object, S3's 404. Why: build-spa-router.mjs prefixServedRoutes().
  var cut = path.lastIndexOf('/') + 1;
  var ns = path.slice(0, cut).toLowerCase();
  if (cut < path.length && path.indexOf('.', cut) < 0 && PREFIXED.split(' ').indexOf(ns) >= 0) {
    request.uri = path.toLowerCase() + '/index.html';
    return request;
  }

  // The extension test looks only at the LAST path segment, so a directory
  // with a dot in its name can't accidentally suppress the rewrite.
  var lastSegment = path.slice(path.lastIndexOf('/') + 1);
  if (lastSegment.indexOf('.') === -1) {
    // React Router matches case-insensitively (<Route caseSensitive> defaults
    // to false), so the ROUTE question is asked of the lower-cased path.
    // PRERENDERED above stays case-sensitive: `/Pricing` reaching the shell to
    // be client-rendered is what already shipped. Every generated key is
    // lower-case (asserted in spa-router.test.mjs), so this is a superset of
    // that lookup, not a second disagreeing answer.
    var lower = path.toLowerCase();

    // (3) A path this app routes: the authenticated app, a token page, or a
    // public page reached with different capitalisation. The shell by name.
    if (PRERENDERED[lower] === 1 || isAppRoute(lower)) {
      request.uri = '/app-shell.html';
      return request;
    }

    // (4) Extensionless and matched by nothing. Leaving the URI alone asks S3
    // for an object that is not there; the frontend bucket grants
    // `s3:ListBucket`, so that is a 404, and the distribution's 404 rule keeps
    // the status and serves /404.html as the body.
    return request;
  }

  // A file request: robots.txt, favicon.ico, sitemap.xml, a brand image. It
  // exists or it does not, and "does not" is a 404.
  return request;
}
