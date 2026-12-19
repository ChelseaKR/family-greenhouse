import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { PublicShell } from '@/components/PublicShell';
import { planBandFor } from '@/features/landing/planBand';
import i18n, { ensureLanguageCatalog } from '@/i18n';

/**
 * Every string value under `path` in one locale's catalog, joined with blank
 * lines. The landing page and the pricing hero keep their copy in the
 * catalogs (#467), so a claim about that copy is checked there — in both
 * locales, because a Spanish sentence can overpromise just as well as an
 * English one. Throws on a missing subtree rather than returning '', which
 * every "must not say X" check below would read as a pass.
 */
function catalogCopy(locale: 'en' | 'es', path: string): string {
  const root = JSON.parse(
    readFileSync(
      resolve(process.cwd(), '..', `frontend/src/i18n/locales/${locale}/translation.json`),
      'utf8'
    )
  ) as Record<string, unknown>;
  const node = path
    .split('.')
    .reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], root);
  if (node === undefined) throw new Error(`${locale}/translation.json has no \`${path}\``);
  const strings: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === 'string') strings.push(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(node);
  return strings.join('\n\n');
}

/**
 * `text` with every `<!-- ... -->` removed; an unterminated comment runs to the
 * end, as it does in a browser. Scanned with indexOf rather than a regex
 * replace, which CodeQL reads as incomplete HTML sanitization
 * (js/incomplete-multi-character-sanitization) even in a test.
 */
function withoutHtmlComments(text: string): string {
  let kept = '';
  let index = 0;
  for (;;) {
    const open = text.indexOf('<!--', index);
    if (open === -1) return kept + text.slice(index);
    kept += text.slice(index, open);
    const close = text.indexOf('-->', open + 4);
    if (close === -1) return kept;
    index = close + 3;
  }
}

describe('free registration with paid activity on hold', () => {
  it('links the shared public shell to free registration', () => {
    render(
      <MemoryRouter>
        <PublicShell>Public content</PublicShell>
      </MemoryRouter>
    );

    expect(screen.getByRole('link', { name: /sign up free/i })).toHaveAttribute(
      'href',
      '/register'
    );
  });

  it('keeps paid acquisition controls out of public signup surfaces', () => {
    const repositoryRoot = resolve(process.cwd(), '..');
    const relativePaths = [
      'frontend/src/features/auth/RegisterPage.tsx',
      'frontend/src/features/landing/LandingPage.tsx',
      'frontend/src/features/pricing/PricingGrid.tsx',
      'frontend/src/features/pricing/PricingPage.tsx',
      'frontend/index.html',
      'frontend/vite.config.ts',
    ];
    const forbidden = [
      /\$\s*\d/,
      /start free trial/i,
      /subscribe now/i,
      /checkout session/i,
      /upgrade to (?:garden|greenhouse)/i,
    ];

    for (const relativePath of relativePaths) {
      const source = readFileSync(resolve(repositoryRoot, relativePath), 'utf8');
      for (const pattern of forbidden) {
        expect(source, `${relativePath} contains ${pattern}`).not.toMatch(pattern);
      }
    }

    // The landing page and pricing hero copy moved into the catalogs (#467);
    // reading only the .tsx files above would now check nothing.
    const forbiddenInSpanish = [/prueba gratis/i, /suscr[íi]bete (?:ya|ahora)/i, /\$\s*\d/];
    for (const path of ['landing', 'pricingPage']) {
      const english = catalogCopy('en', path);
      const spanish = catalogCopy('es', path);
      for (const pattern of forbidden) {
        expect(english, `en ${path}.* contains ${pattern}`).not.toMatch(pattern);
      }
      for (const pattern of forbiddenInSpanish) {
        expect(spanish, `es ${path}.* contains ${pattern}`).not.toMatch(pattern);
      }
    }
  });

  it('keeps every public registration CTA behind the shared kill switch', () => {
    const repositoryRoot = resolve(process.cwd(), '..');
    const acquisitionSurfaces = [
      'frontend/src/features/auth/LoginPage.tsx',
      'frontend/src/features/blog/BlogPost.tsx',
      'frontend/src/features/care/CareGuidePage.tsx',
      'frontend/src/features/care/CareIndex.tsx',
      'frontend/src/features/household/JoinHouseholdPage.tsx',
      'frontend/src/features/landing/LandingPage.tsx',
      'frontend/src/features/petsafe/PetSafePage.tsx',
      'frontend/src/features/plants/SharedPlantPage.tsx',
      'frontend/src/features/pricing/PricingPage.tsx',
    ];

    for (const relativePath of acquisitionSurfaces) {
      const source = readFileSync(resolve(repositoryRoot, relativePath), 'utf8');
      expect(source, `${relativePath} must use the registration kill switch`).toContain(
        'PUBLIC_REGISTRATION_AVAILABLE'
      );
    }
  });

  it('names only the reminder channels production can deliver', () => {
    // #607. SMS is built and fail-closed: production leaves
    // `sms_notifications_enabled` empty, so `smsAvailable()` in
    // backend/src/handlers/notifications/handler.ts is false for every real
    // user — the toggle renders disabled, phone verification is hidden, and a
    // request that enables it anyway is rejected. The landing page sold
    // "Browser, email, or text" regardless, which a visitor could only
    // discover was untrue after signing up. A channel may be marketed once
    // the flag that delivers it is on, and this reads that flag rather than
    // trusting the copy.
    const repositoryRoot = resolve(process.cwd(), '..');
    const productionVars = readFileSync(
      resolve(repositoryRoot, 'infrastructure/environments/production/terraform.tfvars'),
      'utf8'
    );
    const smsDelivers = /^\s*sms_notifications_enabled\s*=\s*"1"/m.test(productionVars);

    // The landing copy lives in the catalogs (#467), so it is read there, in
    // both locales. The component source keeps only comments explaining why
    // SMS is absent, and those must not read as the claim they prevent.
    const namesSms = {
      en: /\bSMS\b|\bor text\b|\btext message/i,
      es: /\bSMS\b|mensajes? de texto|\bpor texto\b/i,
    } as const;
    // The predicates have to catch the sentences they exist for.
    expect(namesSms.en.test('Browser, email, or text.')).toBe(true);
    expect(namesSms.es.test('En el navegador, por correo o por mensaje de texto.')).toBe(true);

    for (const locale of ['en', 'es'] as const) {
      expect(
        smsDelivers || !namesSms[locale].test(catalogCopy(locale, 'landing')),
        `${locale} landing.* offers a text/SMS reminder channel that production does not deliver`
      ).toBe(true);
    }
  });

  it('keeps the readme and the headline it lends out to the channels production delivers', () => {
    // #661's rule, applied to the repository's own front page. After the
    // landing page stopped selling SMS, README.md still said reminders reach
    // people "across browser, email, and SMS" and listed "SMS (SNS)" under
    // "What works today" — the first thing anyone evaluating the code reads —
    // and the same headline was copied into CITATION.cff's abstract and the
    // root package.json description. A channel is named as working once
    // production's flag delivers it, and this reads that flag, not the copy.
    const repositoryRoot = resolve(process.cwd(), '..');
    const productionVars = readFileSync(
      resolve(repositoryRoot, 'infrastructure/environments/production/terraform.tfvars'),
      'utf8'
    );
    const smsDelivers = /^\s*sms_notifications_enabled\s*=\s*"1"/m.test(productionVars);
    const namesSms = (copy: string) => /\bSMS\b|\bor text\b|\btext[- ]messag/i.test(copy);

    // The predicate has to catch the sentence this test was written against;
    // a pattern that no longer matches it would pass every file below.
    expect(namesSms('reminders that find the right person across browser, email, and SMS')).toBe(
      true
    );

    // Stripped before matching, as #661 strips comment lines:
    // - HTML comments. The README records why SMS is absent inside one, and
    //   that note must not read as the claim it is there to prevent.
    // - Docs-index entries ("- [`docs/notifications.md`](...) — ..."). They
    //   describe what a document covers, and notifications.md does document
    //   the SMS channel, including that it is switched off.
    const readme = withoutHtmlComments(readFileSync(resolve(repositoryRoot, 'README.md'), 'utf8'))
      .split('\n')
      .filter((line) => !/^\s*-\s*\[`docs\//.test(line))
      .join('\n');
    // Both claim sites must survive the stripping, or this checks nothing.
    expect(readme).toMatch(/reminders that find the right person/);
    expect(readme).toMatch(/\*\*Notifications\*\*:/);

    const citation = readFileSync(resolve(repositoryRoot, 'CITATION.cff'), 'utf8').replace(
      /^\s*#.*$/gm,
      ''
    );
    const { description } = JSON.parse(
      readFileSync(resolve(repositoryRoot, 'package.json'), 'utf8')
    ) as { description: string };

    for (const [source, copy] of [
      ['README.md', readme],
      ['CITATION.cff', citation],
      ['package.json description', description],
    ] as const) {
      expect(
        smsDelivers || !namesSms(copy),
        `${source} names a text/SMS reminder channel that production does not deliver`
      ).toBe(true);
    }
  });

  it('does not promise quiet hours for a channel the reminder run never defers', () => {
    // Same surface, same rule, one clause over from the SMS fix above, and it
    // survived that PR: the band read "Pick the channel, set quiet hours, and
    // both get respected" while naming the browser channel first.
    //
    // The reminder run defers a channel during quiet hours by routing its
    // `push(...)` through `inDnd ? dndDeferred : eligible`. Email and SMS have
    // always been routed that way. 'browser' — one preference covering both
    // web push and the native shells' device push — used to be pushed
    // unconditionally, and this band had to name the exception. Since the
    // owner decision on #343 (2026-09-17) push is deferred like the loud
    // channels, so the caveat is no longer required; if push is ever exempted
    // again, this test demands it back.
    //
    // So this reads the eligibility function rather than trusting either copy.
    const repositoryRoot = resolve(process.cwd(), '..');
    const reminders = readFileSync(
      resolve(repositoryRoot, 'backend/src/services/reminders.ts'),
      'utf8'
    );

    const start = reminders.indexOf('async function eligibleReminderChannels');
    expect(
      start,
      'eligibleReminderChannels() not found in backend/src/services/reminders.ts — this reader has stopped matching, which is not the same as push being deferred'
    ).toBeGreaterThan(-1);
    // The closing brace on its own line. Not `indexOf('\n}')`, which stops at
    // the `}>` closing the return type three lines into the signature and
    // hands back a slice with no body in it — a reader that finds nothing,
    // which is the failure this whole test is written around.
    const end = reminders.slice(start).search(/\n\}\s*\n/);
    expect(end, 'could not find the end of eligibleReminderChannels()').toBeGreaterThan(-1);
    const eligibility = reminders.slice(start, start + end).split('\n');

    const deferredDuringQuietHours = (channel: string) => {
      const line = eligibility.find((l) => l.includes(`push('${channel}')`));
      expect(
        line,
        `eligibleReminderChannels() no longer plans the '${channel}' channel`
      ).toBeDefined();
      return /dndDeferred/.test(line as string);
    };

    // Floors. A reader that stopped recognising the DND fork would report every
    // channel as undeferred, which is the answer that makes the copy check
    // demand a caveat — i.e. it would look like it was working. These two are
    // the known-deferred channels, so they fail loudly instead.
    expect(
      deferredDuringQuietHours('email'),
      'email is no longer DND-deferred in eligibleReminderChannels()'
    ).toBe(true);
    expect(
      deferredDuringQuietHours('sms'),
      'sms is no longer DND-deferred in eligibleReminderChannels()'
    ).toBe(true);

    const pushWaitsForQuietHours = deferredDuringQuietHours('browser');

    // The band copy lives in the catalogs (#467) — read there, per sentence
    // block, in both locales. Spanish says "horas de silencio" for quiet hours
    // (the term the in-app settings use) and "No molestar" for the OS mode.
    const rules = {
      en: { quietHours: /quiet hours/i, doNotDisturb: /do not disturb/i },
      es: { quietHours: /horas de silencio/i, doNotDisturb: /no molestar/i },
    } as const;
    for (const locale of ['en', 'es'] as const) {
      const quietHoursCopy = catalogCopy(locale, 'landing')
        .split('\n\n')
        .filter((copy) => rules[locale].quietHours.test(copy));
      // Deleting the sentence must not be a way to pass: a check satisfied by
      // removing its own subject is a check that quietly stopped checking
      // (scripts/check-doc-figures.mjs makes the same argument).
      expect(
        quietHoursCopy.length,
        `no ${locale} landing.* copy mentions quiet hours — either the claim was deleted or this reader stopped matching; both need a person`
      ).toBeGreaterThan(0);

      if (!pushWaitsForQuietHours) {
        for (const copy of quietHoursCopy) {
          expect(
            copy,
            `${locale} landing copy promises quiet hours without naming the channel they do not cover: "${copy}"`
          ).toMatch(rules[locale].doNotDisturb);
        }
      }
    }
  });

  it('advertises free registration in crawler and PWA metadata', () => {
    const repositoryRoot = resolve(process.cwd(), '..');
    for (const relativePath of ['frontend/index.html', 'frontend/vite.config.ts']) {
      const source = readFileSync(resolve(repositoryRoot, relativePath), 'utf8');
      expect(source, `${relativePath} needs free-account copy`).toMatch(/free accounts?/i);
      expect(source, `${relativePath} must not claim registration is paused`).not.toMatch(
        /registration[^.]{0,40}paused/i
      );
    }
  });

  it('states the authoritative free tier limits on acquisition and help surfaces', () => {
    const repositoryRoot = resolve(process.cwd(), '..');
    // The landing page and the pricing hero keep their copy in the catalogs
    // (#467), in both locales; the component files hold none of it.
    for (const path of ['landing', 'pricingPage']) {
      const english = catalogCopy('en', path);
      // 8 plants since the 2026-10-23 cut (ADR 0040); no member cap since
      // ADR 0050, so a member figure anywhere here is a retired promise.
      expect(english, `en ${path}.* must state the 8-plant cap`).toMatch(/\b8 plants/i);
      expect(english, `en ${path}.* must say everyone in the home is included`).toMatch(
        /everyone in it/i
      );
      expect(english, `en ${path}.* must not state the retired caps`).not.toMatch(
        /\b20 plants|\b[23] (?:household )?members|\b[23] people/i
      );
      expect(english, `en ${path}.* must state the one-home cap`).toMatch(/one home/i);

      const spanish = catalogCopy('es', path);
      expect(spanish, `es ${path}.* must state the 8-plant cap`).toMatch(/\b8 plantas/i);
      expect(spanish, `es ${path}.* must say everyone in the home is included`).toMatch(
        /todas las personas que vivan en él/i
      );
      expect(spanish, `es ${path}.* must not state the retired caps`).not.toMatch(
        /\b20 plantas|\b[23] (?:miembros|personas)/i
      );
      expect(spanish, `es ${path}.* must state the one-home cap`).toMatch(/un hogar/i);
    }

    for (const relativePath of [
      // The help answers live in helpContent.tsx; HelpPage.tsx is now only the
      // browse/filter shell around them.
      'frontend/src/features/help/helpContent.tsx',
      'frontend/src/i18n/locales/en/translation.json',
    ]) {
      const source = readFileSync(resolve(repositoryRoot, relativePath), 'utf8');
      // The free tier is one home, everyone in it and eight plants (ADR 0040
      // for the plants, ADR 0050 for the people). Every acquisition surface
      // says so.
      expect(source, `${relativePath} must state the 8-plant cap`).toMatch(/\b8 plants/i);
      expect(source, `${relativePath} must say everyone in the home is included`).toMatch(
        /everyone in it/i
      );
      expect(source, `${relativePath} must state the one-home cap`).toMatch(/one home/i);
    }
  });

  it('keeps the English status copy identical to, and consistent with, repository status', () => {
    const repositoryRoot = resolve(process.cwd(), '..');
    const status = JSON.parse(
      readFileSync(resolve(repositoryRoot, 'commercial-status.json'), 'utf8')
    ) as {
      publicMessage: string;
      publicRegistrationAvailable: boolean;
      commercialHoldActive: boolean;
    };
    const english = JSON.parse(
      readFileSync(resolve(repositoryRoot, 'frontend/src/i18n/locales/en/translation.json'), 'utf8')
    ) as { commercialHold: { message: string; headline: string; unavailableMessage: string } };

    expect(status.publicRegistrationAvailable).toBe(true);
    // The repository's public statement and the copy the app renders for it
    // must never drift apart.
    expect(english.commercialHold.message).toBe(status.publicMessage);

    if (status.commercialHoldActive) {
      // Guards a specific way this pairing can go wrong: re-activating the
      // hold without rewriting publicMessage would pair the "paid plans are
      // paused" headline with a message saying they are available. Worse than
      // showing no notice at all.
      expect(status.publicMessage).toMatch(/unavailable|paused|remain|not currently/i);
    } else {
      // With no hold in force, the fallback notice carries its own copy and
      // must not cite a hold that no longer exists.
      expect(english.commercialHold.unavailableMessage).toBeTruthy();
      // Word-bounded: an unbounded /hold/ also matches "household", which
      // legitimately appears in this copy.
      expect(english.commercialHold.unavailableMessage).not.toMatch(/\b(?:hold|paused)\b/i);
    }
  });

  it('describes retained paid-plan entitlements without promising them to free accounts', () => {
    const repositoryRoot = resolve(process.cwd(), '..');
    const apiKeys = readFileSync(
      resolve(repositoryRoot, 'frontend/src/features/settings/ApiKeysSettings.tsx'),
      'utf8'
    );
    // The pricing copy now lives in the translation catalogs rather than in
    // JSX, so the claim is checked where it is actually authored. Both locales
    // are checked: a mistranslation that promised paid entitlements to free
    // accounts would be just as wrong in Spanish.
    const pricingCopy = ['en', 'es'].map((locale) =>
      readFileSync(
        resolve(repositoryRoot, `frontend/src/i18n/locales/${locale}/translation.json`),
        'utf8'
      )
    );

    // The API keys description moved to the catalogs as well, so it is read
    // there; the component must not have grown a second copy of the claim.
    // It names the plans that include keys (ADR 0052) and so promises none to
    // a free account. It used to say availability depended on "the
    // household's existing API-key entitlement; paid plan changes are paused",
    // which was written for the commercial hold and outlived it.
    expect(pricingCopy[0]).toMatch(/Read-only keys come with Garden and Greenhouse/);
    expect(pricingCopy[1]).toMatch(/Las claves de solo lectura vienen con Garden y Greenhouse/);
    expect(apiKeys).not.toMatch(/entitlement/i);
    for (const copy of pricingCopy) expect(copy).not.toMatch(/free-account entitlement/i);
    expect(pricingCopy[0]).toMatch(/current plan limits/i);
    for (const copy of pricingCopy) {
      expect(copy).not.toMatch(/current free-account limits/i);
      expect(copy).not.toMatch(/l[íi]mites de la cuenta gratuita actual/i);
    }
  });
});

describe('landing plans band tracks BOTH commercial gates', () => {
  /**
   * Regression guard. The band used to branch on the registration kill switch
   * alone, so when the commercial hold lifted it kept telling every visitor
   * "paid plans are paused" directly above a PricingGrid that was rendering
   * real, purchasable amounts. A pause announcement over a selling catalog
   * costs a sale on the highest-traffic surface there is, and it is a lie in
   * whichever direction the reader believes it.
   */
  // Deliberately narrow: it targets a pause claim about *paid* activity, not
  // the word "paused" anywhere. Registration and paid plans are independent
  // gates, and "new account registration is paused" is the correct thing to
  // say in the hold-lifted / registration-closed state.
  const PAID_PAUSE_LANGUAGE =
    /(?:paid plans?|purchases?|plan changes)[^.]{0,60}(?:paused|unavailable)/i;
  // The same claim in the Spanish catalog's words: "los planes de pago … en
  // pausa / sin estar disponibles". The band renders in the visitor's language
  // (#467), so a pause over a selling catalog would be just as wrong in either.
  const PAID_PAUSE_LANGUAGE_ES =
    /(?:planes? de pago|compras?|cambios? de plan)[^.]{0,60}(?:en pausa|disponibles?)/i;

  const locales = [
    ['en', PAID_PAUSE_LANGUAGE],
    ['es', PAID_PAUSE_LANGUAGE_ES],
  ] as const;

  beforeAll(async () => {
    await ensureLanguageCatalog('es');
  });

  it('reads the Spanish catalog, not the English fallback', () => {
    // Without the es bundle every Spanish assertion below would be run against
    // English copy and pass for the wrong reason.
    expect(i18n.getFixedT('es')('landing.plans.held.title')).not.toBe(
      i18n.getFixedT('en')('landing.plans.held.title')
    );
  });

  it('announces the pause only while the hold is actually active', () => {
    for (const [locale, pause] of locales) {
      for (const registrationOpen of [true, false]) {
        const held = planBandFor(true, registrationOpen, i18n.getFixedT(locale));
        expect(
          `${held.title} ${held.description}`,
          `${locale}: hold active / registration ${registrationOpen} must state the pause`
        ).toMatch(pause);
      }
    }
  });

  it('never claims paid plans are paused once the hold is lifted', () => {
    for (const [locale, pause] of locales) {
      for (const registrationOpen of [true, false]) {
        const open = planBandFor(false, registrationOpen, i18n.getFixedT(locale));
        expect(
          `${open.title} ${open.description} ${open.footerNote} ${open.footerLink}`,
          `${locale}: hold lifted / registration ${registrationOpen} must not announce a pause`
        ).not.toMatch(pause);
      }
    }
  });

  it('publishes no amount in band copy — prices belong to the API-backed grid', () => {
    for (const [locale] of locales) {
      for (const holdActive of [true, false]) {
        for (const registrationOpen of [true, false]) {
          const band = planBandFor(holdActive, registrationOpen, i18n.getFixedT(locale));
          expect(Object.values(band).join(' ')).not.toMatch(/\$\s*\d/);
        }
      }
    }
  });
});
