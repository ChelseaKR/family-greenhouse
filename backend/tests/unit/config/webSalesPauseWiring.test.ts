/**
 * The website-sales pause: the switch itself, and how it reaches the Lambdas.
 *
 * ONE SOURCE: `webSalesPaused` in commercial-status.json. The website imports
 * it at build time. Terraform reads the same file and sets `WEB_SALES_PAUSED`
 * to "1" or "0" on the three functions that act on it: `billing` (refuses new
 * Checkouts, publishes the catalog), `plants` (the identification-pack offer on
 * the 402) and `checkoutRecovery` (the abandoned-checkout email). A fourth,
 * `households`, asks the same question before it carries a member's upgrade
 * request; it has never been given `PAYMENTS_ENABLED` either, so in a deployed
 * environment it refuses in every state, paused or not.
 *
 * The backend reads the environment variable rather than the JSON so that the
 * suites exercising the Stripe mechanics still run while the pause is on. The
 * price of that is a wiring step, and this file is the check on it: a function
 * that is given `PAYMENTS_ENABLED` and not `WEB_SALES_PAUSED` would go on
 * selling through a pause.
 *
 * Each negative control asserts its sabotage changed the text before asserting
 * the check notices, so a replacement that matched nothing cannot read as a pass.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appStoreBillingEnabled } from '../../../src/config/appStore.js';
import {
  assertPaymentActivityAllowed,
  assertWebSalesAllowed,
  isPaymentActivityDisabledError,
  paymentsAreAvailable,
  webSalesAreAvailable,
  webSalesArePaused,
} from '../../../src/config/commercialStatus.js';

const root = new URL('../../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

/** Whole-line comments out: they name PAYMENTS_ENABLED too, and may hold a stray brace. */
const withoutComments = (source: string) => source.replace(/^[ \t]*#.*$/gm, '');

const apiModule = withoutComments(read('infrastructure/modules/api/main.tf'));
const apiVariables = read('infrastructure/modules/api/variables.tf');
const rootModule = read('infrastructure/main.tf');
const statusSource = read('commercial-status.json');
const websiteConfig = read('frontend/src/config/commercialStatus.ts');

/** The value every function is given: exactly the strings the backend compares. */
const AS_ENV = 'WEB_SALES_PAUSED = var.web_sales_paused ? "1" : "0"';
const collapse = (text: string) => text.replace(/[ \t]+/g, ' ');

/** The `{ ... }` body that contains the character at `index`, braces included. */
function enclosingBlock(source: string, index: number): string {
  let depth = 0;
  let start = -1;
  for (let i = index; i >= 0; i -= 1) {
    if (source[i] === '}') depth += 1;
    else if (source[i] === '{') {
      if (depth === 0) {
        start = i;
        break;
      }
      depth -= 1;
    }
  }
  if (start < 0) return '';
  depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  return '';
}

/** A named `name = { ... }` map in the module's locals. */
function namedBlock(source: string, name: string): string {
  const at = source.search(new RegExp(`^\\s*${name}\\s*=\\s*\\{`, 'm'));
  if (at < 0) return '';
  return enclosingBlock(source, source.indexOf('{', at) + 1);
}

/** Anywhere in the code, so a one-line `{ PAYMENTS_ENABLED = ... }` counts too. */
const PAYMENTS_ASSIGNED = /\bPAYMENTS_ENABLED\s*=/g;

/** Every map that hands a function the payments switch also hands it the pause. */
function blocksMissingThePause(source: string): string[] {
  return [...source.matchAll(PAYMENTS_ASSIGNED)]
    .map((match) => enclosingBlock(source, match.index))
    .filter((block) => !collapse(block).includes(AS_ENV));
}

const variableBlock = (source: string, name: string): string => {
  const start = source.indexOf(`variable "${name}" {`);
  if (start < 0) return '';
  return source.slice(start, source.indexOf('\n}\n', start) + 3);
};

/** A bool with no default: a root module that forgets it fails at plan time. */
const requiredBool = (source: string): boolean => {
  const block = variableBlock(source, 'web_sales_paused');
  return /type\s+=\s+bool/.test(block) && !/default\s+=/.test(block);
};

/** To the end of the line: nothing may be computed from the value on its way through. */
const ROOT_READS_THE_STATUS_FILE =
  /web_sales_paused\s*=\s*jsondecode\(file\("\$\{path\.module\}\/\.\.\/commercial-status\.json"\)\)\.webSalesPaused[ \t]*$/m;

const recoveryGetsThePause = (source: string): boolean =>
  /checkoutRecovery\s*=\s*merge\(local\.email_environment,\s*\{\s*WEB_SALES_PAUSED\s*=\s*var\.web_sales_paused \? "1" : "0"\s*\}\)/.test(
    source
  );

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the switch: WEB_SALES_PAUSED is compared to the exact string 1', () => {
  it('pauses for "1"', () => {
    vi.stubEnv('WEB_SALES_PAUSED', '1');
    expect(webSalesArePaused()).toBe(true);
  });

  it.each(['', '0', 'true', 'TRUE', 'yes', '01', ' 1', '1 ', '\n1', '2'])(
    'does not pause for %j',
    (value) => {
      vi.stubEnv('WEB_SALES_PAUSED', value);
      expect(webSalesArePaused()).toBe(false);
    }
  );

  it('does not pause when the variable is absent, as in local development and these suites', () => {
    vi.stubEnv('WEB_SALES_PAUSED', '1');
    expect(webSalesArePaused()).toBe(true);
    vi.unstubAllEnvs();
    delete process.env.WEB_SALES_PAUSED;
    expect(webSalesArePaused()).toBe(false);
  });

  it('website sales need payments on AND the pause off', () => {
    const cases: [payments: string, paused: string, sells: boolean][] = [
      ['1', '0', true],
      ['1', '1', false],
      ['0', '0', false],
      ['0', '1', false],
    ];
    for (const [payments, paused, sells] of cases) {
      vi.stubEnv('PAYMENTS_ENABLED', payments);
      vi.stubEnv('WEB_SALES_PAUSED', paused);
      expect(webSalesAreAvailable(), `${payments}/${paused}`).toBe(sells);
    }
  });

  it('the pause leaves the broader payments switch alone, which the portal and Apple purchases read', () => {
    vi.stubEnv('PAYMENTS_ENABLED', '1');
    vi.stubEnv('WEB_SALES_PAUSED', '1');
    expect(paymentsAreAvailable()).toBe(true);
    expect(() => assertPaymentActivityAllowed()).not.toThrow();

    let refusal: unknown;
    try {
      assertWebSalesAllowed();
    } catch (error) {
      refusal = error;
    }
    // The error the handlers already map to 503 "Payments are currently paused."
    expect(isPaymentActivityDisabledError(refusal)).toBe(true);

    // Negative control: with the pause off the same call does not throw.
    vi.stubEnv('WEB_SALES_PAUSED', '0');
    expect(() => assertWebSalesAllowed()).not.toThrow();
  });
});

describe('Apple In-App Purchase does not read the pause', () => {
  it('stays enabled while website sales are paused', () => {
    vi.stubEnv('PAYMENTS_ENABLED', '1');
    vi.stubEnv('APP_STORE_BILLING_ENABLED', '1');
    vi.stubEnv('WEB_SALES_PAUSED', '1');
    expect(appStoreBillingEnabled()).toBe(true);

    // Negative control: it does follow the broader payments switch.
    vi.stubEnv('PAYMENTS_ENABLED', '0');
    expect(appStoreBillingEnabled()).toBe(false);
  });

  it('none of the App Store route code names the web-sales switch', () => {
    const sources = [
      'backend/src/config/appStore.ts',
      'backend/src/handlers/billing/appStore.ts',
      'backend/src/services/appStoreBilling.ts',
    ].map(read);
    for (const source of sources) {
      expect(source.length).toBeGreaterThan(200);
      expect(source).not.toMatch(/webSales|WEB_SALES_PAUSED|assertWebSalesAllowed/);
    }
    // Negative control: the same pattern does find the switch where it is used.
    expect(read('backend/src/services/billing.ts')).toMatch(/assertWebSalesAllowed/);
  });
});

describe('one source: commercial-status.json', () => {
  it('holds webSalesPaused as a JSON boolean', () => {
    const status = JSON.parse(statusSource) as { webSalesPaused: unknown };
    expect(typeof status.webSalesPaused).toBe('boolean');
  });

  it('the Terraform root reads that file, which exists where the path points', () => {
    expect(rootModule).toMatch(ROOT_READS_THE_STATUS_FILE);
    // `${path.module}/..` from infrastructure/ is the repository root.
    expect(existsSync(new URL('commercial-status.json', root))).toBe(true);
    expect(rootModule.match(/web_sales_paused\s*=/g)).toHaveLength(1);
  });

  it('the website ships the same key, as the boolean the check script insists on', () => {
    expect(websiteConfig).toContain("from '../../../commercial-status.json'");
    expect(websiteConfig).toMatch(/\bwebSalesPaused as WEB_SALES_PAUSED\b/);
  });

  it('the api module requires the value: a bool with no default', () => {
    expect(requiredBool(apiVariables)).toBe(true);
  });
});

describe('the code that asks the switch', () => {
  const sources = readdirSync(new URL('backend/src/', root), { recursive: true })
    .map(String)
    .filter((path) => path.endsWith('.ts') && path !== 'config/commercialStatus.ts')
    .sort()
    .map((path) => ({ path, source: read(`backend/src/${path}`) }));
  const naming = (pattern: RegExp) =>
    sources.filter(({ source }) => pattern.test(source)).map(({ path }) => path);

  it('is this list: a new file here needs a function that is given WEB_SALES_PAUSED', () => {
    expect(naming(/\b(webSalesArePaused|webSalesAreAvailable|assertWebSalesAllowed)\(\)/)).toEqual([
      'handlers/billing/handler.ts',
      'handlers/households/upgradeRequests.ts',
      'handlers/plants/identify.ts',
      'local-server.ts',
      'services/billing.ts',
      'services/checkoutRecoveryEmails.ts',
      'services/giftSubscriptions.ts',
      'services/identifyTopUp.ts',
    ]);
  });

  it('every file that opens a Stripe Checkout asserts that the website may sell', () => {
    const sellers = naming(/\bcheckout\.sessions\.create\(/);
    expect(sellers).toEqual([
      'services/billing.ts',
      'services/giftSubscriptions.ts',
      'services/identifyTopUp.ts',
    ]);
    const guarded = naming(/^ *assertWebSalesAllowed\(\);$/m);
    expect(sellers.filter((path) => !guarded.includes(path))).toEqual([]);
  });
});

describe('the pause reaches the three functions that act on it', () => {
  it('billing: the Stripe environment carries it', () => {
    expect(collapse(namedBlock(apiModule, 'stripe_environment'))).toContain(AS_ENV);
    expect(apiModule).toMatch(/billing\s*=\s*merge\(local\.stripe_environment,/);
  });

  it('plants: the identification-pack offer environment carries it', () => {
    expect(collapse(namedBlock(apiModule, 'identify_top_up_offer_environment'))).toContain(AS_ENV);
    expect(apiModule).toMatch(
      /plants\s*=\s*merge\([^)]*local\.identify_top_up_offer_environment[^)]*\)/
    );
  });

  it('checkoutRecovery: merged onto its email environment', () => {
    expect(recoveryGetsThePause(apiModule)).toBe(true);
  });

  it('is written the same way in all three, as the two strings the backend compares', () => {
    expect(collapse(apiModule).split(AS_ENV)).toHaveLength(4);
    expect(apiModule.match(/WEB_SALES_PAUSED\s*=/g)).toHaveLength(3);
  });

  it('every map that sets PAYMENTS_ENABLED also sets WEB_SALES_PAUSED', () => {
    // Two today: the billing function's and the plants function's.
    expect([...apiModule.matchAll(PAYMENTS_ASSIGNED)]).toHaveLength(2);
    expect(blocksMissingThePause(apiModule)).toEqual([]);
  });
});

describe('the checks notice a regression (negative controls)', () => {
  const dropFrom = (blockName: string): string => {
    const block = namedBlock(apiModule, blockName);
    const without = block.replace(/\n[ \t]*WEB_SALES_PAUSED[^\n]*/, '');
    expect(without).not.toBe(block);
    const sabotaged = apiModule.replace(block, without);
    expect(sabotaged).not.toBe(apiModule);
    return sabotaged;
  };

  it('a billing environment that loses the line is caught', () => {
    const sabotaged = dropFrom('stripe_environment');
    expect(collapse(namedBlock(sabotaged, 'stripe_environment'))).not.toContain(AS_ENV);
    expect(blocksMissingThePause(sabotaged)).toHaveLength(1);
  });

  it('a plants environment that loses the line is caught', () => {
    const sabotaged = dropFrom('identify_top_up_offer_environment');
    expect(collapse(namedBlock(sabotaged, 'identify_top_up_offer_environment'))).not.toContain(
      AS_ENV
    );
    expect(blocksMissingThePause(sabotaged)).toHaveLength(1);
  });

  it('a new function given PAYMENTS_ENABLED without the pause is caught', () => {
    const sabotaged = apiModule.replace(
      '    households = merge(local.notification_environment, local.channel_webhook_environment)',
      '    households = merge(local.notification_environment, { PAYMENTS_ENABLED = var.payments_enabled })'
    );
    expect(sabotaged).not.toBe(apiModule);
    expect([...sabotaged.matchAll(PAYMENTS_ASSIGNED)]).toHaveLength(3);
    const missing = blocksMissingThePause(sabotaged);
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain('PAYMENTS_ENABLED = var.payments_enabled');
  });

  it('a recovery function that loses the pause is caught', () => {
    const sabotaged = apiModule.replace(
      /checkoutRecovery\s*=\s*merge\(local\.email_environment,\s*\{[^}]*\}\)/,
      'checkoutRecovery = local.email_environment'
    );
    expect(sabotaged).not.toBe(apiModule);
    expect(recoveryGetsThePause(sabotaged)).toBe(false);
  });

  it('a value written as a bare boolean, which the backend would never read as "1", is caught', () => {
    const sabotaged = apiModule.replace(
      /WEB_SALES_PAUSED(\s*)= var\.web_sales_paused \? "1" : "0"/,
      'WEB_SALES_PAUSED$1= var.web_sales_paused'
    );
    expect(sabotaged).not.toBe(apiModule);
    expect(blocksMissingThePause(sabotaged)).toHaveLength(1);
  });

  it('a root module that stops reading the status file is caught', () => {
    const sabotaged = rootModule.replace(ROOT_READS_THE_STATUS_FILE, 'web_sales_paused = false');
    expect(sabotaged).not.toBe(rootModule);
    expect(sabotaged).not.toMatch(ROOT_READS_THE_STATUS_FILE);

    // Still reading it, but no longer passing on what it says.
    const inverted = rootModule.replace(ROOT_READS_THE_STATUS_FILE, '$& == false');
    expect(inverted).not.toBe(rootModule);
    expect(inverted).not.toMatch(ROOT_READS_THE_STATUS_FILE);
  });

  it('a variable given a default, so a root that forgot it would sell, is caught', () => {
    const sabotaged = apiVariables.replace(
      /(variable "web_sales_paused" \{[\s\S]*?type\s+=\s+bool)/,
      '$1\n  default     = false'
    );
    expect(sabotaged).not.toBe(apiVariables);
    expect(requiredBool(sabotaged)).toBe(false);
  });
});
