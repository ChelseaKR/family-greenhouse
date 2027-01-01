#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, relative } from 'node:path';

import {
  APP_LINKS_HOST,
  committedAssetLinks,
  readManifestBlock,
  signingCertificateState,
} from '../frontend/scripts/asset-links.mjs';

const root = resolve(import.meta.dirname, '..');
const production = process.argv.includes('--production');
const synced = process.argv.includes('--synced');
const errors = [];
const warnings = [];

function fail(message) {
  errors.push(message);
}

function warn(message) {
  warnings.push(message);
}

function read(path) {
  return readFileSync(resolve(root, path), 'utf8');
}

function json(path) {
  return JSON.parse(read(path));
}

function match(text, pattern, label) {
  const result = text.match(pattern);
  if (!result) {
    fail(`Could not read ${label}`);
    return '';
  }
  return result[1];
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) fail(`${label}: expected ${expected}, got ${actual || '(empty)'}`);
}

function assertLength(value, maximum, label) {
  if (!value) fail(`${label} is empty`);
  if (value.length > maximum) fail(`${label} exceeds ${maximum} characters (${value.length})`);
}

function assertHttps(value, label) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') fail(`${label} must use HTTPS`);
  } catch {
    fail(`${label} is not a valid URL`);
  }
}

function pngInfo(path) {
  const data = readFileSync(path);
  if (data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error(`${path} is not a PNG`);
  }
  const colorType = data[25];
  return {
    width: data.readUInt32BE(16),
    height: data.readUInt32BE(20),
    hasAlpha: colorType === 4 || colorType === 6 || data.includes(Buffer.from('tRNS')),
  };
}

function assertPng(path, width, height, { opaque = false } = {}) {
  const absolute = resolve(root, path);
  if (!existsSync(absolute)) {
    fail(`Missing generated store asset: ${path}`);
    return;
  }
  try {
    const info = pngInfo(absolute);
    if (info.width !== width || info.height !== height) {
      fail(`${path}: expected ${width}×${height}, got ${info.width}×${info.height}`);
    }
    if (opaque && info.hasAlpha) fail(`${path} must not contain an alpha channel`);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

function listFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory)) {
    const path = resolve(directory, entry);
    if (statSync(path).isDirectory()) files.push(...listFiles(path));
    else files.push(path);
  }
  return files.sort();
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function validateSyncedCopy(source, destination, label) {
  if (!existsSync(source)) {
    fail(`Missing frontend build at ${relative(root, source)}`);
    return;
  }
  if (!existsSync(destination)) {
    fail(`Missing ${label} web bundle; run npx cap sync`);
    return;
  }
  for (const sourceFile of listFiles(source)) {
    const relativePath = relative(source, sourceFile);
    const destinationFile = resolve(destination, relativePath);
    if (!existsSync(destinationFile)) {
      fail(`${label} bundle is missing ${relativePath}`);
      continue;
    }
    if (sha256(sourceFile) !== sha256(destinationFile)) {
      fail(`${label} bundle is stale at ${relativePath}`);
    }
  }
}

const packages = {
  root: json('package.json'),
  frontend: json('frontend/package.json'),
  backend: json('backend/package.json'),
};
const version = packages.root.version;
assertEqual(packages.frontend.version, version, 'frontend package version');
assertEqual(packages.backend.version, version, 'backend package version');

const semver = version.match(/^(\d+)\.(\d+)\.(\d+)$/);
if (!semver) fail(`Root version must be release SemVer, got ${version}`);
const expectedBuildNumber = semver
  ? Number(semver[1]) * 10_000 + Number(semver[2]) * 100 + Number(semver[3])
  : 0;
if (semver && (Number(semver[2]) > 99 || Number(semver[3]) > 99)) {
  fail('Native build-number mapping requires minor and patch versions below 100');
}

const capacitor = read('frontend/capacitor.config.ts');
const appId = match(capacitor, /appId:\s*['"]([^'"]+)['"]/, 'Capacitor appId');
const appName = match(capacitor, /appName:\s*['"]([^'"]+)['"]/, 'Capacitor appName');

// docs/mobile.md's "Native capabilities" table is what App Review notes get
// written from, and it drifted into claiming capabilities the binary does not
// have: the Guideline 4.2 section pitched "camera photo capture + the offline
// app shell" to a reviewer when there is no @capacitor/camera and no runtime
// caching on iOS (#469). A doc overstating the app to a store reviewer is its
// own risk, so the table is derived from the dependency list rather than
// maintained by hand: adding or dropping a plugin fails this check until the
// doc moves with it.
//
// The second half — that each plugin is linked by BOTH native projects — is
// what makes the table mean "the shells can do this" rather than "an npm
// package is installed". `cap sync` regenerates those two files; a plugin
// added to package.json and never synced is in neither.
const CAPACITOR_PLATFORM_PACKAGES = ['@capacitor/core', '@capacitor/ios', '@capacitor/android'];
// A Capacitor plugin is any dependency whose own package.json carries a
// `capacitor` block (the CLI finds plugins the same way), so third-party
// plugins such as @aparajita/capacitor-secure-storage (ADR 0034) are held to
// the same table and the same link checks as the @capacitor/* ones. The
// `@capacitor/` prefix is the fallback for a dependency whose package.json
// cannot be read here.
function isCapacitorPlugin(name) {
  if (CAPACITOR_PLATFORM_PACKAGES.includes(name)) return false;
  for (const dir of ['frontend/node_modules', 'node_modules']) {
    const manifest = resolve(root, dir, name, 'package.json');
    if (!existsSync(manifest)) continue;
    try {
      return Boolean(JSON.parse(readFileSync(manifest, 'utf8')).capacitor);
    } catch {
      break;
    }
  }
  return name.startsWith('@capacitor/');
}
const installedPlugins = Object.keys(packages.frontend.dependencies ?? {})
  .filter(isCapacitorPlugin)
  .sort();

const mobileDoc = read('docs/mobile.md');
const pluginTable = mobileDoc.match(
  /<!--\s*capacitor-plugins:start\s*-->([\s\S]*?)<!--\s*capacitor-plugins:end\s*-->/
);
if (!pluginTable) {
  fail('docs/mobile.md is missing the capacitor-plugins table markers');
} else {
  // The first column of each row names the package; the second column's
  // backticks name files and events, which are not plugins.
  const documented = [...pluginTable[1].matchAll(/^\|\s*`((?:@[a-z0-9-]+\/)?[a-z0-9-]+)`\s*\|/gm)]
    .map((row) => row[1])
    .sort();
  const undocumented = installedPlugins.filter((name) => !documented.includes(name));
  const overclaimed = documented.filter((name) => !installedPlugins.includes(name));
  for (const name of undocumented) {
    fail(`docs/mobile.md "Native capabilities" does not list installed plugin ${name}`);
  }
  for (const name of overclaimed) {
    fail(`docs/mobile.md "Native capabilities" claims ${name}, which is not installed`);
  }
}

const androidPluginLinks = read('frontend/android/capacitor.settings.gradle');
const iosPluginLinks = read('frontend/ios/App/CapApp-SPM/Package.swift');
for (const name of installedPlugins) {
  if (!androidPluginLinks.includes(`${name}/android`)) {
    fail(`Android project does not link ${name}; run npx cap sync`);
  }
  if (!iosPluginLinks.includes(`node_modules/${name}`)) {
    fail(`iOS project does not link ${name}; run npx cap sync`);
  }
}

// The plugins that live in the iOS app target instead of npm (Print,
// NativeChrome, NativeIntro): each Swift class that declares a `jsName` must
// be registered by MainViewController, built by the Xcode project, and named
// in docs/mobile.md's app-target table, and the table may name no other. An
// unregistered plugin is the failure the web cannot see: the bridge never
// lists it, so its feature silently falls back (ADR 0035).
const iosAppDir = 'frontend/ios/App/App';
const mainViewController = read(`${iosAppDir}/MainViewController.swift`);
const appXcodeProject = read('frontend/ios/App/App.xcodeproj/project.pbxproj');
const appTargetPlugins = readdirSync(resolve(root, iosAppDir))
  .filter((file) => file.endsWith('.swift'))
  .flatMap((file) => {
    const source = read(`${iosAppDir}/${file}`);
    const jsName = source.match(/\bjsName\s*=\s*"([A-Za-z0-9]+)"/);
    const className = source.match(/@objc\((\w+)\)\s*public class/);
    return jsName && className ? [{ file, jsName: jsName[1], className: className[1] }] : [];
  });
// The Android app's own plugins (NativeChrome, and the rest as they land):
// each Kotlin class annotated `@CapacitorPlugin(name = "…")` must be
// registered by MainActivity.kt before the bridge loads, and named in the
// same table. The web asks for each one's PluginHeaders entry before driving
// it, so an unregistered one silently keeps the web's version.
const androidAppDir = 'frontend/android/app/src/main/java/net/familygreenhouse/app';
const mainActivity = read(`${androidAppDir}/MainActivity.kt`);
const androidAppPlugins = readdirSync(resolve(root, androidAppDir), { recursive: true })
  .filter((file) => String(file).endsWith('.kt'))
  .flatMap((file) => {
    const source = read(`${androidAppDir}/${file}`);
    const jsName = source.match(/@CapacitorPlugin\(\s*name\s*=\s*"([A-Za-z0-9]+)"/);
    const className = source.match(/@CapacitorPlugin\([^)]*\)\s*class\s+(\w+)/);
    return jsName && className
      ? [{ file: String(file), jsName: jsName[1], className: className[1] }]
      : [];
  });
const appPluginTable = mobileDoc.match(
  /<!--\s*app-target-plugins:start\s*-->([\s\S]*?)<!--\s*app-target-plugins:end\s*-->/
);
if (!appPluginTable) {
  fail('docs/mobile.md is missing the app-target-plugins table markers');
} else {
  const documented = [...appPluginTable[1].matchAll(/^\|\s*`([A-Za-z0-9]+)`\s*\|/gm)]
    .map((row) => row[1])
    .sort();
  for (const plugin of appTargetPlugins) {
    if (!documented.includes(plugin.jsName)) {
      fail(
        `docs/mobile.md app-target plugin table does not list ${plugin.jsName} (${plugin.file})`
      );
    }
    if (!mainViewController.includes(`${plugin.className}()`)) {
      fail(`MainViewController.swift does not register ${plugin.className} (${plugin.file})`);
    }
    if (!appXcodeProject.includes(`/* ${plugin.file} in Sources */,`)) {
      fail(`the Xcode project does not build ${plugin.file}`);
    }
  }
  for (const plugin of androidAppPlugins) {
    if (!documented.includes(plugin.jsName)) {
      fail(
        `docs/mobile.md app-target plugin table does not list ${plugin.jsName} (${plugin.file})`
      );
    }
    if (!mainActivity.includes(`registerPlugin(${plugin.className}::class.java)`)) {
      fail(`MainActivity.kt does not register ${plugin.className} (${plugin.file})`);
    }
  }
  for (const name of documented) {
    if (
      !appTargetPlugins.some((plugin) => plugin.jsName === name) &&
      !androidAppPlugins.some((plugin) => plugin.jsName === name)
    ) {
      fail(
        `docs/mobile.md app-target plugin table claims ${name}, which no Swift or Kotlin file declares`
      );
    }
  }
}

// Photos (docs/mobile.md, "Photos"). iOS terminates the app the moment the
// camera or a photo picker opens without its purpose string, and both the
// @capacitor/camera screens and the WebView file inputs open them. Android is
// the other way round: the Photo Picker and the camera intent need no
// permission at all, and DECLARING one changes that — a declared CAMERA makes
// the camera intent demand a runtime grant, and a storage or media permission
// is the broad library access the Play policy asks apps to justify. So none
// may appear in the app's manifest.
const infoPlist = read('frontend/ios/App/App/Info.plist');
for (const key of ['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription']) {
  const purpose = infoPlist.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`));
  if (!purpose || !purpose[1].trim()) {
    fail(
      `frontend/ios/App/App/Info.plist has no ${key}; iOS terminates the app when the camera ` +
        'or the photo picker opens without it'
    );
  }
}
const androidManifestSource = read('frontend/android/app/src/main/AndroidManifest.xml');
for (const permission of [
  'CAMERA',
  'READ_EXTERNAL_STORAGE',
  'WRITE_EXTERNAL_STORAGE',
  'MANAGE_EXTERNAL_STORAGE',
  'READ_MEDIA_IMAGES',
  'READ_MEDIA_VIDEO',
  'READ_MEDIA_VISUAL_USER_SELECTED',
]) {
  if (androidManifestSource.includes(`"android.permission.${permission}"`)) {
    fail(
      `AndroidManifest.xml declares android.permission.${permission}. Plant photos use the ` +
        'Android Photo Picker and the camera intent, which need no permission; declaring one ' +
        'adds a prompt (CAMERA) or broad library access the app does not use'
    );
  }
}

const androidBuild = read('frontend/android/app/build.gradle');
assertEqual(
  match(androidBuild, /applicationId\s+['"]([^'"]+)['"]/, 'Android applicationId'),
  appId,
  'Android applicationId'
);
assertEqual(
  match(androidBuild, /versionName\s+['"]([^'"]+)['"]/, 'Android versionName'),
  version,
  'Android versionName'
);
assertEqual(
  Number(match(androidBuild, /versionCode\s+(\d+)/, 'Android versionCode')),
  expectedBuildNumber,
  'Android versionCode'
);

const androidVariables = read('frontend/android/variables.gradle');
const minSdk = Number(match(androidVariables, /minSdkVersion\s*=\s*(\d+)/, 'Android minSdk'));
const compileSdk = Number(
  match(androidVariables, /compileSdkVersion\s*=\s*(\d+)/, 'Android compileSdk')
);
const targetSdk = Number(
  match(androidVariables, /targetSdkVersion\s*=\s*(\d+)/, 'Android targetSdk')
);
if (minSdk < 24) fail(`Android minSdk unexpectedly dropped below Capacitor's baseline: ${minSdk}`);
if (compileSdk < 35) fail(`Android compileSdk must meet the Play API requirement: ${compileSdk}`);
if (targetSdk < 35) fail(`Android targetSdk must meet the Play API requirement: ${targetSdk}`);

const xcodeProject = read('frontend/ios/App/App.xcodeproj/project.pbxproj');
const iosIdentifiers = [...xcodeProject.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g)].map(
  (item) => item[1]
);
for (const identifier of new Set(iosIdentifiers)) assertEqual(identifier, appId, 'iOS bundle ID');
const iosVersions = [...xcodeProject.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map(
  (item) => item[1]
);
for (const iosVersion of new Set(iosVersions)) assertEqual(iosVersion, version, 'iOS version');
const iosBuilds = [...xcodeProject.matchAll(/CURRENT_PROJECT_VERSION = (\d+);/g)].map((item) =>
  Number(item[1])
);
for (const build of new Set(iosBuilds)) assertEqual(build, expectedBuildNumber, 'iOS build number');
// iPhone only until a new ADR brings iPad back (ADR 0043). Every build
// configuration of the app target must say so; Xcode's default for a new or
// regenerated project is "1,2".
const iosDeviceFamilies = [
  ...xcodeProject.matchAll(/TARGETED_DEVICE_FAMILY = ("?)([^;"]+)\1;/g),
].map((item) => item[2]);
if (iosDeviceFamilies.length === 0) fail('iOS project sets no TARGETED_DEVICE_FAMILY');
for (const family of new Set(iosDeviceFamilies)) {
  assertEqual(family, '1', 'iOS TARGETED_DEVICE_FAMILY (iPhone only, ADR 0043)');
}

const privacyManifest = read('frontend/ios/App/App/PrivacyInfo.xcprivacy');
for (const dataType of [
  'Name',
  'EmailAddress',
  'PhoneNumber',
  'PhotosorVideos',
  'OtherUserContent',
  'UserID',
  // The push token (docs/native-push-setup.md): collected only when the person
  // turns notifications on, used only to deliver them.
  'DeviceID',
  'CoarseLocation',
  // Product analytics (docs/analytics.md): funnel events keyed to the account
  // id, and the first-party Web Vitals rail. Linked to the user for the
  // former, not for the latter; neither is "tracking" in Apple's sense — no
  // third-party data linking, no ad measurement, no data broker — so the
  // manifest keeps NSPrivacyTracking false and needs no ATT prompt.
  'ProductInteraction',
  'PerformanceData',
  // The first-party error rail (frontendTelemetry.ts): sanitized error
  // summaries keyed to a random session id, sent from the shells too. Not
  // linked, not tracking, App Functionality.
  'CrashData',
  // App Store subscriptions (ADR 0041): the server keeps each household's
  // App Store transaction state to grant its plan. Linked, App Functionality.
  'PurchaseHistory',
]) {
  if (!privacyManifest.includes(`NSPrivacyCollectedDataType${dataType}`)) {
    fail(`iOS privacy manifest is missing collected data type ${dataType}`);
  }
}
if (!/<key>NSPrivacyTracking<\/key>\s*<false\/>/.test(privacyManifest)) {
  fail(
    'iOS privacy manifest must declare NSPrivacyTracking false: nothing here links user data ' +
      'with third-party data for advertising, and declaring tracking would require an ATT prompt'
  );
}
// IONCameraLib (linked by @capacitor/camera) reads file creation dates and its
// own manifest is not bundled into the app (its Package.swift does not list it
// as a resource), so the app's manifest has to declare FileTimestamp for it, or
// App Store Connect rejects the upload with ITMS-91053.
if (
  packages.frontend.dependencies?.['@capacitor/camera'] &&
  !/NSPrivacyAccessedAPICategoryFileTimestamp<\/string>[\s\S]*?C617\.1/.test(privacyManifest)
) {
  fail(
    'iOS privacy manifest must declare NSPrivacyAccessedAPICategoryFileTimestamp (C617.1, 3B52.1) ' +
      'while @capacitor/camera is installed: IONCameraLib reads file creation dates and its own ' +
      'manifest is not bundled'
  );
}
if (/NSPrivacyAccessedAPITypes<\/key>\s*<array\s*\/>/.test(privacyManifest)) {
  fail(
    'iOS privacy manifest must omit NSPrivacyAccessedAPITypes instead of declaring an empty array'
  );
}

const metadata = json('store-assets/metadata/en-US.json');
assertEqual(metadata.shared.appName, appName, 'Shared store app name');

// The store listing name and the native display name are DIFFERENT fields with
// different jobs, so they are checked for a shared prefix rather than equality.
// `appName` is the home-screen label, where short wins (iOS truncates it at
// roughly 12 characters). The store title is the single most heavily indexed
// field in both stores' search, and "Family Greenhouse" alone contains no term
// anyone searches for — the descriptor after the brand is what makes the app
// findable at all. Requiring the brand as a prefix keeps the two in step (a
// rename still has to be reflected in the listing) without forcing the listing
// to throw away the ~13 indexed characters the brand does not use.
function assertBrandPrefix(value, label) {
  if (!value.startsWith(appName)) {
    fail(`${label}: expected it to start with the Capacitor appName "${appName}", got "${value}"`);
  }
}
assertBrandPrefix(metadata.googlePlay.title, 'Google Play title');
assertBrandPrefix(metadata.appStore.name, 'App Store name');
assertLength(metadata.googlePlay.title, 30, 'Google Play title');
assertLength(metadata.googlePlay.shortDescription, 80, 'Google Play short description');
assertLength(metadata.googlePlay.fullDescription, 4000, 'Google Play full description');
assertLength(metadata.googlePlay.releaseNotes, 500, 'Google Play release notes');
assertLength(metadata.appStore.name, 30, 'App Store name');
assertLength(metadata.appStore.subtitle, 30, 'App Store subtitle');
assertLength(metadata.appStore.promotionalText, 170, 'App Store promotional text');
assertLength(metadata.appStore.description, 4000, 'App Store description');
assertLength(metadata.appStore.keywords, 100, 'App Store keywords');
assertLength(metadata.appStore.releaseNotes, 4000, 'App Store release notes');
for (const [key, value] of Object.entries(metadata.shared.urls)) assertHttps(value, `URL ${key}`);

assertPng('store-assets/google-play/app-icon-512.png', 512, 512);
assertPng('store-assets/google-play/feature-graphic-1024x500.png', 1024, 500, {
  opaque: true,
});
assertPng('store-assets/app-store/app-icon-1024.png', 1024, 1024, { opaque: true });
// The iPhone frames come from the iOS app itself (`npm run
// store:screenshots:ios`, frontend/scripts/store-shots/shots.mjs); the iPad
// and Play frames from the website (`npm run store:screenshots`).
for (const name of [
  '01-plants',
  '02-home',
  '03-plant-detail',
  '04-plant-care',
  '05-tasks',
  '06-household',
  '07-sitter',
  '08-notifications',
]) {
  assertPng(`store-assets/app-store/iphone-6.9/${name}.png`, 1320, 2868);
}
for (const name of ['01-dashboard', '02-plants', '03-plant-detail', '04-tasks']) {
  assertPng(`store-assets/app-store/ipad-13/${name}.png`, 2064, 2752);
  assertPng(`store-assets/google-play/phone/${name}.png`, 1080, 2400);
}

const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);
const privateFile =
  /(?:^|\/)(?:google-services\.json|GoogleService-Info\.plist|AuthKey_[^/]+\.p8|[^/]+\.(?:jks|keystore|p12|mobileprovision))$/i;
for (const path of tracked.filter((candidate) => privateFile.test(candidate))) {
  fail(`Private signing/service material must not be tracked: ${path}`);
}

for (const ignoredPath of [
  'frontend/.env.mobile.production',
  'frontend/android/app/release-upload.jks',
  'frontend/android/app/google-services.json',
  'frontend/ios/App/AuthKey_EXAMPLE.p8',
  'frontend/ios/App/release.mobileprovision',
]) {
  try {
    execFileSync('git', ['check-ignore', '-q', '--no-index', ignoredPath], { cwd: root });
  } catch {
    fail(`Sensitive local path is not gitignored: ${ignoredPath}`);
  }
}

// --- Checks that need no signing material, no populated .env and no `cap
// --- sync` output, so they run in every mode and therefore in CI (#470).

// `--production` asserts VITE_CHAT_STREAM_URL is unset and VITE_BETA_MODE is
// false, but it reads process.env and only ever runs from
// build-mobile-release.sh on a maintainer's laptop. Those assertions are the
// reason the flag exists, and CI never reached them; worse, running them in
// CI as-is would pass vacuously, because an unset variable in a checkout with
// no .env looks exactly like the correct answer.
//
// The file that actually decides both values is committed. Every release
// environment is copied from .env.mobile.production.example (see
// docs/mobile.md's build flow), so a stream URL enabled in the template
// propagates into store builds — which is precisely the failure the
// production check exists to stop. Assert the template instead: a real check,
// on a real file, with no secrets, on every PR.
const envExamplePath = 'frontend/.env.mobile.production.example';
const envExample = read(envExamplePath);
const templateValues = new Map();
for (const line of envExample.split('\n')) {
  const entry = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
  if (entry) templateValues.set(entry[1], entry[2].trim());
}
if (templateValues.has('VITE_CHAT_STREAM_URL')) {
  fail(
    `${envExamplePath} sets VITE_CHAT_STREAM_URL; native chat would select the SSE path ` +
      'CapacitorHttp cannot read. Keep it commented out.'
  );
}
if (templateValues.get('VITE_BETA_MODE') !== 'false') {
  fail(`${envExamplePath} must set VITE_BETA_MODE=false for public store builds`);
}
// Google Analytics 4 is website-only (docs/analytics.md, "Google Analytics
// 4"): the App Privacy answers do not cover it. googleAnalytics.ts already
// refuses to load inside the shells; a native bundle without the ID cannot
// load it even if that check ever broke.
if (templateValues.has('VITE_GA_MEASUREMENT_ID')) {
  fail(
    `${envExamplePath} sets VITE_GA_MEASUREMENT_ID; Google Analytics is website-only and ` +
      'must never be built into a store binary. Remove it.'
  );
}
if (templateValues.has('VITE_API_URL')) {
  assertHttps(templateValues.get('VITE_API_URL'), `${envExamplePath} VITE_API_URL`);
}
// Native push is off until the owner setup in docs/native-push-setup.md is
// done. The template is what every release env is copied from, so it has to
// say so explicitly, for both switches: a template that turned Android on
// would ship an Android build that tries to register with no
// google-services.json in it.
if (templateValues.get('VITE_NATIVE_PUSH_ENABLED') !== 'false') {
  fail(
    `${envExamplePath} must set VITE_NATIVE_PUSH_ENABLED=false; native push is turned on per ` +
      'build, in the local .env.mobile.production, once docs/native-push-setup.md is done'
  );
}
if (templateValues.get('VITE_NATIVE_PUSH_ANDROID_ENABLED') !== 'false') {
  fail(
    `${envExamplePath} must set VITE_NATIVE_PUSH_ANDROID_ENABLED=false; Android push is turned ` +
      'on per build, in the local .env.mobile.production, once the Firebase steps in ' +
      'docs/native-push-setup.md are done'
  );
}
// Apple In-App Purchase (ADR 0041) is turned on per build, like push: the
// template every release env is copied from keeps it off, so a build sells
// through the App Store only when someone set it deliberately.
if (templateValues.get('VITE_APP_STORE_PURCHASES') !== 'false') {
  fail(
    `${envExamplePath} must set VITE_APP_STORE_PURCHASES=false; App Store purchases are ` +
      'turned on per build, in the local .env.mobile.production, once the App Store Connect ' +
      'products and the server switch are in place (docs/mobile.md, "In-App Purchase")'
  );
}
// "Identify from photo" in the iPhone app is off per build too: production has
// no Plant.id key, and a button that can only answer "unavailable" is a dead
// end in App Review (services/plantIdentificationAvailability.ts).
if (templateValues.get('VITE_IOS_PLANT_IDENTIFICATION') !== 'false') {
  fail(
    `${envExamplePath} must set VITE_IOS_PLANT_IDENTIFICATION=false; identification in the ` +
      'iPhone app is turned on per build, in the local .env.mobile.production, once production ' +
      'has a Plant.id key'
  );
}

// "Native push UI must remain hidden for this release" used to be a warn()
// string, and warn() never touches the exit code (#469, #470) — a requirement
// stated in a message that no code implemented. Implement it.
//
// Reachability, not intent, is the testable property: registerNativePush() is
// currently exported and called by nothing but its own unit test, so the UI is
// hidden as a consequence of there being no call site. The day someone adds
// one, both platforms' push material becomes mandatory.
//
// The two halves are checked in different modes on purpose. The iOS
// entitlements file is not a secret and belongs in the repo — docs/mobile.md
// still makes "enable the Push Notifications capability in Xcode" a manual
// step that must be redone on every fresh clone, and without an
// aps-environment entitlement PushNotifications.register() fails at runtime —
// so it is required as soon as a call site exists, in any mode. Android's
// google-services.json genuinely cannot live in a checkout (it is gitignored
// as service material), so it is required only in --production.
const nativePushEntryPoint = 'frontend/src/services/nativePush.ts';
const pushCallSites = execFileSync(
  'git',
  ['grep', '-l', '-E', 'registerNativePush\\s*\\(', '--', 'frontend/src'],
  { cwd: root, encoding: 'utf8' }
)
  .split('\n')
  .filter(Boolean)
  .filter((path) => path !== nativePushEntryPoint);
const nativePushHasCallSite = pushCallSites.length > 0;
// A call site is not enough on its own any more: registerNativePush() is
// behind VITE_NATIVE_PUSH_ENABLED (frontend/src/services/nativePush.ts), which
// is false in the committed template. The iOS entitlement is committed, so it
// is required whenever a call site exists; the Android credential only when a
// production build actually turns push on FOR ANDROID.
//
// iOS first (docs/native-push-setup.md §5): one web bundle goes into both
// shells, and VITE_NATIVE_PUSH_ENABLED alone turns push on for iOS only. On
// Android, nativePush.ts also requires VITE_NATIVE_PUSH_ANDROID_ENABLED=true
// before it loads the plugin or calls register(), so an Android shell built
// from an iOS-only push bundle never registers, and google-services.json is
// not needed for it. The bundle carries that answer, which is why the check
// keys on the variable the bundle reads and not on whether Gradle happens
// to run (Gradle builds without the file either way, and warns only at info
// level).
const nativePushBuildEnabled = process.env.VITE_NATIVE_PUSH_ENABLED === 'true';
const nativePushAndroidBuildEnabled =
  nativePushBuildEnabled && process.env.VITE_NATIVE_PUSH_ANDROID_ENABLED === 'true';
const nativePushIsReachable = nativePushHasCallSite && (!production || nativePushBuildEnabled);
const nativePushReachableOnAndroid =
  nativePushHasCallSite && (!production || nativePushAndroidBuildEnabled);
if (
  production &&
  !nativePushBuildEnabled &&
  process.env.VITE_NATIVE_PUSH_ANDROID_ENABLED === 'true'
) {
  fail(
    'VITE_NATIVE_PUSH_ANDROID_ENABLED=true has no effect while VITE_NATIVE_PUSH_ENABLED is not ' +
      'true; set both, or neither, so the build says what it does'
  );
}

if (nativePushIsReachable) {
  const entitlements = ['frontend/ios/App/App/App.entitlements'].filter((path) =>
    existsSync(resolve(root, path))
  );
  const declaresApsEnvironment = entitlements.some((path) =>
    read(path).includes('aps-environment')
  );
  if (!declaresApsEnvironment) {
    fail(
      `Native push is reachable from ${pushCallSites.join(', ')} but no committed iOS ` +
        'entitlements file declares aps-environment; PushNotifications.register() fails at ' +
        'runtime without it'
    );
  }
  if (!xcodeProject.includes('CODE_SIGN_ENTITLEMENTS')) {
    fail(
      'Native push is reachable but the Xcode project sets no CODE_SIGN_ENTITLEMENTS, so the ' +
        'entitlements file is not applied to the App target'
    );
  }
}

// App-store age assurance: NativeAgeRangePlugin.swift asks Apple's Declared
// Age Range for the person's age range. Without the entitlement the request
// fails at runtime and every person reads as "no signal", silently. So while
// the plugin is in the app, the entitlement, the plugin's registration and
// the shared AgeAssurance package must all be there too.
const ageRangePlugin = 'frontend/ios/App/App/NativeAgeRangePlugin.swift';
if (existsSync(resolve(root, ageRangePlugin))) {
  const appEntitlements = 'frontend/ios/App/App/App.entitlements';
  const entitlementsText = existsSync(resolve(root, appEntitlements)) ? read(appEntitlements) : '';
  if (!/<key>com\.apple\.developer\.declared-age-range<\/key>\s*<true\/>/.test(entitlementsText)) {
    fail(
      `${ageRangePlugin} exists but ${appEntitlements} does not set ` +
        'com.apple.developer.declared-age-range to true; the age-range request fails without it'
    );
  }
  if (!read('frontend/ios/App/App/MainViewController.swift').includes('NativeAgeRangePlugin()')) {
    fail('NativeAgeRangePlugin is not registered in MainViewController.swift');
  }
  if (!xcodeProject.includes('NativeAgeRangePlugin.swift in Sources')) {
    fail("NativeAgeRangePlugin.swift is not in the App target's Sources build phase");
  }
  if (
    !xcodeProject.includes('XCLocalSwiftPackageReference "AgeAssurance"') ||
    !existsSync(resolve(root, 'frontend/ios/AgeAssurance/Package.swift'))
  ) {
    fail(
      'The App target does not link the vendored AgeAssurance package (frontend/ios/AgeAssurance)'
    );
  }
}

if (production) {
  const requiredEnvironment = [
    'VITE_API_URL',
    'VITE_COGNITO_USER_POOL_ID',
    'VITE_COGNITO_CLIENT_ID',
    'VITE_COGNITO_REGION',
  ];
  for (const key of requiredEnvironment) {
    const value = process.env[key] ?? '';
    if (!value) fail(`Missing production build variable ${key}`);
    if (/(?:localhost|127\.0\.0\.1|example|<|>)/i.test(value)) {
      fail(`${key} contains a development or placeholder value`);
    }
  }
  if (process.env.VITE_API_URL) assertHttps(process.env.VITE_API_URL, 'VITE_API_URL');
  // CapacitorHttp supports ordinary requests but not the incrementally
  // readable browser stream the SSE client requires. Shipping a stream URL
  // makes native chat select that unsupported path and fail before falling
  // back. Keep store binaries on the tested synchronous endpoint until a
  // native streaming transport exists.
  if (process.env.VITE_CHAT_STREAM_URL) {
    fail('VITE_CHAT_STREAM_URL must be unset for native store builds');
  }
  if (process.env.VITE_GA_MEASUREMENT_ID) {
    fail(
      'VITE_GA_MEASUREMENT_ID must be unset for native store builds (Google Analytics is web-only)'
    );
  }
  if (String(process.env.VITE_BETA_MODE).toLowerCase() !== 'false') {
    fail('VITE_BETA_MODE must be false for public store builds');
  }
  const signingKeys = [
    'ANDROID_UPLOAD_KEYSTORE',
    'ANDROID_UPLOAD_KEYSTORE_PASSWORD',
    'ANDROID_UPLOAD_KEY_ALIAS',
    'ANDROID_UPLOAD_KEY_PASSWORD',
  ];
  const configuredSigningKeys = signingKeys.filter((key) => Boolean(process.env[key]));
  if (configuredSigningKeys.length > 0 && configuredSigningKeys.length < signingKeys.length) {
    fail(`Android signing is partially configured; set all of ${signingKeys.join(', ')}`);
  }

  const googleServicesPath = resolve(root, 'frontend/android/app/google-services.json');
  if (existsSync(googleServicesPath)) {
    try {
      const googleServices = JSON.parse(readFileSync(googleServicesPath, 'utf8'));
      const packageNames = (googleServices.client ?? [])
        .map((client) => client?.client_info?.android_client_info?.package_name)
        .filter(Boolean);
      if (!packageNames.includes(appId)) {
        fail(`google-services.json does not contain Android package ${appId}`);
      }
    } catch (error) {
      fail(`Could not validate google-services.json: ${String(error)}`);
    }
  } else if (nativePushReachableOnAndroid) {
    fail(
      'VITE_NATIVE_PUSH_ANDROID_ENABLED=true but frontend/android/app/google-services.json is ' +
        'absent; the Android build could not register for push. Add the file (docs/native-push-' +
        'setup.md §1) or leave the Android switch false for an iOS-only push build'
    );
  }
}

if (synced) {
  const dist = resolve(root, 'frontend/dist');
  validateSyncedCopy(dist, resolve(root, 'frontend/android/app/src/main/assets/public'), 'Android');
  validateSyncedCopy(dist, resolve(root, 'frontend/ios/App/App/public'), 'iOS');

  const sourceMaps = existsSync(dist)
    ? listFiles(dist).filter((path) => path.endsWith('.map'))
    : [];
  if (sourceMaps.length)
    fail(`Production mobile bundle contains source maps: ${sourceMaps.length}`);

  // Apple's Smart App Banner tag is for the website only.
  const bannerPages = existsSync(dist)
    ? listFiles(dist).filter(
        (path) => path.endsWith('.html') && readFileSync(path, 'utf8').includes('apple-itunes-app')
      )
    : [];
  if (bannerPages.length)
    fail(`Production mobile bundle carries the App Store banner tag: ${bannerPages.length} pages`);

  if (existsSync(dist) && process.env.VITE_API_URL) {
    const builtText = listFiles(dist)
      .filter((path) => /\.(?:js|html)$/.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    if (!builtText.includes(process.env.VITE_API_URL)) {
      fail('Built frontend does not contain VITE_API_URL; production variables were not embedded');
    }
  }
}

// Android App Links (#469 §2). The intent-filter is generated and gated by
// `npm run aasa:check`; what is checked HERE is the release-time half: that a
// store build which declares `autoVerify` is not shipped ahead of the file
// Android verifies it against.
//
// Pending fingerprints are deliberately NOT fatal in --production. Play creates
// the app signing key when the first bundle is uploaded (Play Console Help,
// "Use Play App Signing"), so the app-signing fingerprint cannot exist before
// that first upload, and refusing the build would deadlock it. The cost of a
// bundle with pending fingerprints is the status quo, not a regression: on
// Android 12+ its links open the browser exactly as they do with no
// intent-filter, older releases offer a chooser, and Android verifies again on
// every update. So it is printed, not refused. Once the fingerprints are real,
// the LIVE file must match the committed one before a store build is made —
// verification happens at install, and a build that reaches devices before
// the file does records a failure.
const appLinks = readManifestBlock(read('frontend/android/app/src/main/AndroidManifest.xml'));
const appLinksDeclared = /android:autoVerify="true"/.test(appLinks.block);
const certificates = signingCertificateState();
if (appLinksDeclared && certificates.state === 'invalid') {
  fail(`Android App Links signing certificates are invalid: ${certificates.problems.join('; ')}`);
} else if (appLinksDeclared && certificates.state === 'pending') {
  const message =
    'Android App Links: the manifest declares autoVerify but the Play signing-certificate ' +
    'fingerprints in frontend/scripts/asset-links.mjs are still placeholders, so Android ' +
    'links keep opening the browser. Expected only until the first Play upload creates the ' +
    'app signing key; see docs/mobile.md, "Android App Links".';
  if (production) console.log(`NOTE: ${message}`);
  else warn(message);
} else if (appLinksDeclared && certificates.state === 'ready' && production) {
  const url = `https://${APP_LINKS_HOST}/.well-known/assetlinks.json`;
  try {
    const response = await fetch(url, { redirect: 'manual' });
    const contentType = response.headers.get('content-type') ?? '';
    if (response.status !== 200) {
      fail(`${url} answered ${response.status}; deploy the web app before building for Play`);
    } else if (!contentType.startsWith('application/json')) {
      fail(`${url} is served as ${contentType || 'no content type'}, not application/json`);
    } else if (
      JSON.stringify(await response.json()) !== JSON.stringify(JSON.parse(committedAssetLinks()))
    ) {
      fail(
        `${url} is not the committed frontend/public/.well-known/assetlinks.json; deploy the ` +
          'web app (the file is live-cached for at most 300s) before building for Play'
      );
    }
  } catch (error) {
    fail(`Could not fetch ${url} to confirm App Links will verify: ${String(error)}`);
  }
}

if (!production && !existsSync(resolve(root, 'frontend/android/app/google-services.json'))) {
  warn('Android push credentials are intentionally local and are not present in this checkout');
}

for (const message of warnings) console.warn(`WARN: ${message}`);

// A validator whose production mode has non-fatal findings is a validator you
// have to read the output of, which is the failure mode this script exists to
// remove (#470). Warnings are for the CI/day-to-day modes, where "signing
// material is intentionally absent" is information rather than a defect. A
// store build is the last moment anything is checked at all, so at that point
// there is no such thing as a finding worth printing and not acting on.
if (production && warnings.length) {
  errors.push(...warnings.map((message) => `${message} (warnings are fatal in --production)`));
}

if (errors.length) {
  console.error(`Store release validation failed:\n- ${errors.join('\n- ')}`);
  process.exit(1);
}

console.log(
  `Store release validation passed for ${appName} ${version} (${expectedBuildNumber}), ${appId}.`
);
