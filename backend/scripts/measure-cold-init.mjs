#!/usr/bin/env node
/**
 * Measure what a Lambda cold start pays before the handler runs: the size of
 * each built bundle in dist/ and the time a fresh Node process takes to
 * import it (module evaluation, top-level SDK client construction, etc.).
 *
 * Usage: npm run build && node scripts/measure-cold-init.mjs [--runs 7] [--json]
 *          [--sentry] [--source-maps] [--dist dir] [name ...]
 *
 * Each bundle is imported in its own child process, `runs` times, and the
 * median is reported. Network is never touched: importing a bundle only
 * evaluates module scope. The numbers are a laptop proxy for the init phase
 * of a cold start, useful for before/after comparison on the same machine,
 * not an absolute prediction of Lambda's init duration.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
let runs = 7;
let json = false;
let distArg = 'dist';
const only = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--runs') runs = Number(args[++i]);
  else if (args[i] === '--json') json = true;
  else if (args[i] === '--dist') distArg = args[++i];
  else if (!args[i].startsWith('--')) only.push(args[i]);
}

const distDir = resolve(process.cwd(), distArg);
const bundles = readdirSync(distDir)
  .filter((f) => f.endsWith('.js'))
  .map((f) => f.replace(/\.js$/, ''))
  .filter((n) => only.length === 0 || only.includes(n))
  .sort();

// Placeholder configuration so module-scope requireEnv() calls succeed. No
// value here points at a real resource; nothing is called during import.
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  NODE_ENV: 'production',
  AWS_REGION: 'us-east-1',
  AWS_ACCESS_KEY_ID: 'measure-only',
  AWS_SECRET_ACCESS_KEY: 'measure-only',
  AWS_XRAY_CONTEXT_MISSING: 'IGNORE_ERROR',
  AWS_XRAY_SDK_ENABLED: 'false',
};
// Every variable the handlers read at module scope, with inert values.
for (const name of [
  'TABLE_NAME',
  'COGNITO_USER_POOL_ID',
  'COGNITO_CLIENT_ID',
  'IMAGES_BUCKET',
  'EMAIL_REPLY_BUCKET',
  'SES_FROM_EMAIL',
  'SES_REPLY_TO',
  'SES_CONFIGURATION_SET',
  'CHANNEL_WEBHOOK_KMS_KEY_ID',
  'STAGE',
  'GIT_SHA',
])
  env[name] = `measure-${name.toLowerCase().replace(/_/g, '-')}`;
env.ALLOWED_ORIGIN = 'https://measure.invalid';
env.FRONTEND_URL = 'https://measure.invalid';
env.ASSETS_BASE_URL = 'https://measure.invalid';
env.PUBLIC_API_URL = 'https://api.measure.invalid/production';
env.WEB_PUSH_VAPID_SUBJECT = 'mailto:measure@measure.invalid';
// --sentry: also run the first-invocation Sentry init that production pays
// (SENTRY_DSN is set there; utils/sentry.ts initializes on the first call).
// The DSN points at a reserved .invalid host; init does not send anything.
const withSentry = args.includes('--sentry');
if (withSentry) env.SENTRY_DSN = 'https://0123456789abcdef@measure.invalid/1';
// --source-maps: production sets NODE_OPTIONS=--enable-source-maps.
const nodeFlags = args.includes('--source-maps') ? ['--enable-source-maps'] : [];

const probe = (file) => `
const t = performance.now();
const c = process.cpuUsage();
import(${JSON.stringify(file)}).then(
  async (m) => {
    // A warmer ping takes the router's first-invocation path (Sentry init
    // when SENTRY_DSN is set) without reaching any route or the network.
    // Only API routers know the ping; event-driven handlers are left alone.
    if (${withSentry} && Array.isArray(m.handler && m.handler.routes)) {
      await m.handler({ warmer: true }, {});
    }
    const u = process.cpuUsage(c);
    process.stdout.write('\\n__measure__' + JSON.stringify({ wall: performance.now() - t, cpu: (u.user + u.system) / 1000 }));
    process.exit(0);
  },
  (e) => { process.stderr.write(String(e && e.message)); process.exit(1); },
);`;

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

const rows = [];
for (const name of bundles) {
  const file = join(distDir, `${name}.js`);
  const bytes = statSync(file).size;
  const gzip = gzipSync(readFileSync(file)).length;
  const walls = [];
  const cpus = [];
  let error;
  for (let r = 0; r < runs; r++) {
    const res = spawnSync(
      process.execPath,
      [...nodeFlags, '--input-type=module', '-e', probe(file)],
      {
        env,
        encoding: 'utf8',
      }
    );
    if (res.status !== 0) {
      error = (res.stderr || '').trim().split('\n')[0];
      break;
    }
    const line = res.stdout.split('\n').find((l) => l.startsWith('__measure__'));
    const out = JSON.parse(line.slice('__measure__'.length));
    walls.push(out.wall);
    cpus.push(out.cpu);
  }
  rows.push({
    name,
    bytes,
    gzip,
    initCpuMs: error ? null : Math.round(median(cpus)),
    initWallMs: error ? null : Math.round(median(walls)),
    error,
  });
}

if (json) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  // CPU time is the steadier number on a busy machine; wall time is what a
  // caller waits for. Both are medians over `runs` fresh processes.
  console.log(`bundle                 bytes      gzip   cpu ms  wall ms  (median of ${runs})`);
  for (const r of rows) {
    console.log(
      `${r.name.padEnd(18)} ${String(r.bytes).padStart(9)} ${String(r.gzip).padStart(9)}  ${
        r.initCpuMs === null
          ? `ERROR ${r.error}`
          : `${String(r.initCpuMs).padStart(7)} ${String(r.initWallMs).padStart(8)}`
      }`
    );
  }
}
