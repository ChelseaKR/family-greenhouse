import { afterEach, describe, expect, it } from 'vitest';
import i18n, { ensureLanguageCatalog } from '@/i18n';
import { celsiusToFahrenheit, formatTemperature, roundCelsius } from '@/utils/temperature';
import en from '@/i18n/locales/en/translation.json';

describe('celsiusToFahrenheit', () => {
  it('converts whole degrees', () => {
    expect(celsiusToFahrenheit(0)).toBe(32);
    expect(celsiusToFahrenheit(100)).toBe(212);
    expect(celsiusToFahrenheit(-40)).toBe(-40);
    expect(celsiusToFahrenheit(5)).toBe(41);
    expect(celsiusToFahrenheit(32)).toBe(90);
    expect(celsiusToFahrenheit(-1)).toBe(30);
  });

  // The °F figure is converted from the °C figure the reader sees, so the two
  // numbers printed side by side always agree. 33.6°C shows as 34°C, and 34°C
  // is 93°F (converting the raw 33.6 would print 92°F next to "34°C").
  it('converts from the displayed whole-degree Celsius', () => {
    expect(celsiusToFahrenheit(33.6)).toBe(93);
    expect(celsiusToFahrenheit(-0.6)).toBe(30);
  });
});

describe('roundCelsius', () => {
  it('never prints negative zero', () => {
    expect(Object.is(roundCelsius(-0.4), 0)).toBe(true);
  });
});

describe('formatTemperature', () => {
  it('leads with °F and keeps °C in parentheses in English', () => {
    expect(formatTemperature(-1, 'en')).toBe('30°F (-1°C)');
    expect(formatTemperature(4, 'en-US')).toBe('39°F (4°C)');
    expect(formatTemperature(33.6)).toBe('93°F (34°C)');
  });

  it('keeps the Celsius-only reading in every other language', () => {
    expect(formatTemperature(-1, 'es')).toBe('-1°C');
    expect(formatTemperature(33.6, 'es-MX')).toBe('34°C');
  });
});

describe('the i18next `temperature` formatter', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('formats the English Move Day lines with °F first', () => {
    expect(i18n.t('moveDay.signalWinter', { low: -1, line: 5 })).toBe(
      'Tonight’s low is 30°F (-1°C) — under the 41°F (5°C) frost line.'
    );
    expect(i18n.t('moveDay.signalSummer', { temp: 34, line: 32 })).toBe(
      'It’s 93°F (34°C) today — over the 90°F (32°C) heat line.'
    );
  });

  it('leaves the Spanish Move Day lines in Celsius', async () => {
    await ensureLanguageCatalog('es');
    await i18n.changeLanguage('es');
    expect(i18n.t('moveDay.signalWinter', { low: -1, line: 5 })).toBe(
      'Esta noche la mínima será de -1°C, por debajo del umbral de helada de 5°C.'
    );
  });

  // No English string a reader sees prints a bare Celsius figure: every °C in
  // the catalog sits inside parentheses after a °F, or goes through the
  // formatter.
  it('leaves no Celsius-first temperature in the English catalog', () => {
    const offenders: string[] = [];
    const walk = (node: unknown, path: string) => {
      if (typeof node === 'string') {
        const bare = node.replace(/\d+°F \(-?\d+°C\)/g, '');
        if (/°C/.test(bare)) offenders.push(`${path}: ${node}`);
      } else if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) walk(v, path ? `${path}.${k}` : k);
      }
    };
    walk(en, '');
    expect(offenders).toEqual([]);
  });
});
