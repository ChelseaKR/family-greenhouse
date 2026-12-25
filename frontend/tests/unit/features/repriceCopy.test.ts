/**
 * ADR 0042 copy guards: the prices every public surface states, in both
 * locales, are the catalog's; the identification sentence is the honest one;
 * and nothing anywhere claims identification is unlimited or part of Garden.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveTargetPlan } from '@/services/upgradeRequestService';

const ROOT = join(__dirname, '../../../..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const json = (p: string) => JSON.parse(read(p)) as Record<string, unknown>;

const plans = read('backend/src/models/plans.ts');
const MONTHLY = plans.match(/id: 'garden'[\s\S]*?monthlyPrice: ([\d.]+)/)![1];
const ANNUAL = plans.match(/id: 'garden'[\s\S]*?annualPrice: ([\d.]+)/)![1];

function walk(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') out.push(node);
  else if (node && typeof node === 'object') Object.values(node).forEach((v) => walk(v, out));
  return out;
}

describe('the repriced Garden plan, as the public copy states it', () => {
  it('is $2.99 a month or $24.99 a year in the catalog', () => {
    expect(MONTHLY).toBe('2.99');
    expect(ANNUAL).toBe('24.99');
  });

  it('is stated with the catalog prices in the help FAQ and llms.txt', () => {
    const help = read('frontend/src/features/help/helpContent.tsx').replace(/\s+/g, ' ');
    expect(help).toContain(`Garden is $${MONTHLY} a month or $${ANNUAL} a year`);
    // llms.txt is generated for the state commercial-status.json is in: while
    // website sales are paused it lists no price at all
    // (frontend/scripts/llms-txt.test.mjs holds it to that), and with sales
    // open it has to state this one.
    const { webSalesPaused } = json('commercial-status.json');
    expect(typeof webSalesPaused).toBe('boolean');
    if (webSalesPaused) {
      expect(read('frontend/public/llms.txt')).not.toMatch(/\$\d/);
    } else {
      expect(read('frontend/public/llms.txt')).toContain(
        `Garden is $${MONTHLY} a month or $${ANNUAL} a year`
      );
    }
    for (const stale of ['$4.99 a month', '$39.99']) {
      expect(read('frontend/public/llms.txt')).not.toContain(stale);
    }
  });

  it('puts the identification sentence in the FAQ, the pricing page and the Terms, in both locales', () => {
    const help = read('frontend/src/features/help/helpContent.tsx').replace(/\s+/g, ' ');
    expect(help).toContain(
      'Identification is sold as a 20-identification pack for $1.99; it is not included in Garden.'
    );
    const en = json('frontend/src/i18n/locales/en/translation.json') as {
      pricing: Record<string, string>;
    };
    const es = json('frontend/src/i18n/locales/es/translation.json') as {
      pricing: Record<string, string>;
    };
    expect(en.pricing.identificationNote).toContain('is not included in Garden');
    expect(es.pricing.identificationNote).toContain('no está incluida en Garden');
    // Same placeholders in both locales, so neither can drop the price.
    for (const l of [en, es]) {
      expect(l.pricing.identificationNote).toContain('{{price}}');
      expect(l.pricing.identificationNote).toContain('{{credits}}');
    }
    const enT = json('frontend/src/i18n/locales/en/legal.json') as any;
    const esT = json('frontend/src/i18n/locales/es/legal.json') as any;
    expect(enT.legal.terms.oneTimePurchases.packs).toContain(
      'Plant identification is not included in the Garden plan; when it is for sale, it is sold as a pack of 20 identifications'
    );
    expect(esT.legal.terms.oneTimePurchases.packs).toContain(
      'La identificación de plantas no está incluida en el plan Garden; cuando está a la venta, se vende como un paquete de 20 identificaciones'
    );
  });

  // The Terms are written by hand, so flipping `webSalesPaused` does not move
  // them. Without this, Checkout could reopen under Terms that still say
  // nothing new is sold, or close under Terms that still offer it.
  it('says in the Terms that new plans are not sold on the website exactly while they are not', () => {
    const { webSalesPaused } = json('commercial-status.json');
    expect(typeof webSalesPaused).toBe('boolean');
    const NOT_SOLD = {
      en: /not sold on our website/i,
      es: /no se venden planes de pago nuevos\b[^.;]* en nuestro sitio web/i,
    };
    // Each pattern still finds the sentence it looks for, or "absent" would
    // prove nothing once sales are open.
    expect('New paid plans are not sold on our website right now;').toMatch(NOT_SOLD.en);
    expect('no se venden planes de pago nuevos en nuestro sitio web;').toMatch(NOT_SOLD.es);
    for (const locale of ['en', 'es'] as const) {
      const terms = json(`frontend/src/i18n/locales/${locale}/legal.json`) as any;
      expect(
        NOT_SOLD[locale].test(terms.legal.terms.planStatus.body),
        `commercial-status.json has webSalesPaused: ${webSalesPaused}, and the ${locale} Terms ` +
          '(legal.terms.planStatus.body) say the opposite. docs/COMMERCIAL-STATUS.md has the ' +
          'wording for both states.'
      ).toBe(webSalesPaused);
    }
  });

  it('sends an upgrade ask for identifications to Greenhouse, never to Garden', () => {
    expect(resolveTargetPlan('identifications', 'seedling', [])).toBe('greenhouse');
    expect(resolveTargetPlan('identifications', 'garden', [])).toBe('greenhouse');
    expect(resolveTargetPlan('identifications', 'greenhouse', [])).toBeNull();
  });

  it('says the Garden identification refusal in both locales, with the same placeholders', () => {
    const en = json('frontend/src/i18n/locales/en/translation.json') as {
      identifyTopUp: Record<string, string>;
    };
    const es = json('frontend/src/i18n/locales/es/translation.json') as {
      identifyTopUp: Record<string, string>;
    };
    expect(en.identifyTopUp.notIncludedBody).toBe(
      'Identification is sold as a {{credits}}-identification pack for {{price}}; it is not included in {{plan}}.'
    );
    expect(es.identifyTopUp.notIncludedBody).toBe(
      'La identificación se vende como un paquete de {{credits}} identificaciones por {{price}}; no está incluida en {{plan}}.'
    );
    const placeholders = (text: string) => (text.match(/{{\w+}}/g) ?? []).sort();
    for (const key of [
      'notIncludedTitle',
      'notIncludedBody',
      'notIncludedBodyNoPack',
      'notIncludedNoPack',
      'notIncludedInApp',
      'notIncludedTerms',
      'notIncludedTermsNoDays',
    ]) {
      expect(en.identifyTopUp[key], key).toBeTruthy();
      expect(es.identifyTopUp[key], key).toBeTruthy();
      expect(es.identifyTopUp[key], key).not.toBe(en.identifyTopUp[key]);
      expect(placeholders(es.identifyTopUp[key]), key).toEqual(placeholders(en.identifyTopUp[key]));
    }
    // The in-app line is held to the store rule in both languages.
    for (const l of [en, es]) {
      expect(l.identifyTopUp.notIncludedInApp).not.toMatch(/credits|price|pack|paquete|\$/i);
    }
    // Neither promises an allowance to a plan that has none.
    for (const l of [en, es]) {
      for (const key of ['notIncludedBody', 'notIncludedTerms', 'notIncludedInApp']) {
        expect(l.identifyTopUp[key], key).not.toMatch(/allowance|cuota|resets|restablece/i);
      }
    }
    // A plan with an allowance still reads its reset, in the card too.
    expect(en.identifyTopUp.exhaustedNoPack).toContain('resets at the start of next month');
    expect(en.identifyTopUp.exhaustedBody).toContain('resets at the start of next month');
    expect(es.identifyTopUp.exhaustedNoPack).toContain('se restablece al empezar el mes que viene');
    expect(es.identifyTopUp.exhaustedBody).toContain('se restablece al empezar el mes que viene');
  });

  it('claims no unlimited or bundled Garden identification anywhere a person reads', () => {
    const surfaces = [
      read('frontend/src/features/help/helpContent.tsx'),
      read('frontend/public/llms.txt'),
      read('store-assets/metadata/en-US.json'),
      ...walk(json('frontend/src/i18n/locales/en/translation.json')),
      ...walk(json('frontend/src/i18n/locales/es/translation.json')),
      ...walk(json('frontend/src/i18n/locales/en/legal.json')),
      ...walk(json('frontend/src/i18n/locales/es/legal.json')),
    ].join('\n');
    expect(surfaces).not.toMatch(/unlimited (plant )?identif/i);
    expect(surfaces).not.toMatch(/identificaciones ilimitadas/i);
    expect(surfaces).not.toMatch(/more plant identifications each month/i);
    expect(surfaces).not.toMatch(/30 on Garden/);
  });

  it('keeps the price strings consistent across locales', () => {
    const enT = JSON.stringify(json('frontend/src/i18n/locales/en/legal.json'));
    const esT = JSON.stringify(json('frontend/src/i18n/locales/es/legal.json'));
    // The Terms name no stale Garden price and both say yearly Garden is sold.
    for (const t of [enT, esT]) {
      expect(t).not.toContain('$4.99');
      expect(t).not.toContain('$39.99');
    }
    expect(enT).toMatch(/monthly or yearly/);
    expect(esT).toMatch(/mensual o anual/);
  });

  it('never says there is no tracking', () => {
    const all = [
      read('frontend/src/features/help/helpContent.tsx'),
      read('frontend/public/llms.txt'),
      read('backend/src/services/trialLifecycleEmailCopy.ts'),
      read('docs/adr/0042-garden-repriced-to-2-99-with-identification-sold-only-by-the-pack.md'),
    ].join('\n');
    expect(all).not.toMatch(/no tracking/i);
  });
});

describe('yearly first (ADR 0042): the toggle, and the trial emails that no longer name a price', () => {
  const en = json('frontend/src/i18n/locales/en/translation.json') as {
    pricing: Record<string, string>;
  };
  const es = json('frontend/src/i18n/locales/es/translation.json') as {
    pricing: Record<string, string>;
  };

  it('has the cadence toggle strings and the derived saving hint in English and Spanish', () => {
    for (const key of [
      'billedMonthlyNote',
      'intervalLabel',
      'intervalMonthly',
      'intervalYearly',
      'perMonth',
      'perYear',
    ]) {
      expect(en.pricing[key], `en pricing.${key}`).toBeTruthy();
      expect(es.pricing[key], `es pricing.${key}`).toBeTruthy();
    }
    // The saving is derived from the amounts, never typed into the copy.
    expect(en.pricing.hintAnnualSaving).toContain('{{percent}}');
    expect(es.pricing.hintAnnualSaving).toContain('{{percent}}');
    expect(en.pricing.hintAnnualSaving).not.toMatch(/\d/);
    expect(es.pricing.hintAnnualSaving).not.toMatch(/\d/);
    expect(en.pricing.billedMonthlyNote).toBe('Billed monthly');
    expect(es.pricing.billedMonthlyNote).toBe('Se factura cada mes');
    expect(en.pricing.intervalYearly).toBe('Yearly');
    expect(es.pricing.intervalYearly).toBe('Anual');
  });

  // The trial emails named these prices, yearly first, until 2026-11-19. They
  // are now account notices and name no price at all (owner decision, ADR 0039
  // §7 as amended); trialLifecycleEmailCopy.test.ts pins the rendered emails.
  it('names no price in the trial emails, in either locale, and says nothing is unlimited', () => {
    const copy = read('backend/src/services/trialLifecycleEmailCopy.ts');
    expect(copy).not.toContain('pricesYearlyAndMonthly');
    expect(copy).not.toContain('PLANS.garden.annualPrice');
    expect(copy).not.toContain('PLANS.garden.monthlyPrice');
    expect(copy).not.toMatch(/style: 'currency'/);
    expect(copy).not.toMatch(/\$\d/);
    expect(copy).not.toMatch(/unlimited|ilimitad/i);
  });
});
