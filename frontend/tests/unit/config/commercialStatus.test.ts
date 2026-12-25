import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The real module, evaluated in each state commercial-status.json can be in.
 *
 * Every other test of a pause supplies its own `PAID_PLANS_PAUSED_ON_WEB`, and
 * tests/setup.ts holds the file's `webSalesPaused` at false for the whole
 * suite. So nothing else would notice if the derived constant lost one of its
 * two reasons and the paused website went back to its selling copy.
 */
async function statusWhen(commercialHoldActive: boolean, webSalesPaused: boolean) {
  const json = {
    commercialHoldActive,
    webSalesPaused,
    publicRegistrationAvailable: true,
    effectiveDate: '2026-09-01',
    publicMessage: 'Not shipped to browsers.',
  };
  vi.resetModules();
  vi.doMock('../../../../commercial-status.json', () => ({ ...json, default: json }));
  return import('@/config/commercialStatus');
}

describe('the website’s sales constants', () => {
  afterEach(() => {
    vi.doUnmock('../../../../commercial-status.json');
    vi.resetModules();
  });

  it.each([
    { hold: false, paused: false, plansPaused: false },
    { hold: false, paused: true, plansPaused: true },
    { hold: true, paused: false, plansPaused: true },
    { hold: true, paused: true, plansPaused: true },
  ])(
    'with the hold $hold and the web pause $paused, paid plans are paused on the web: $plansPaused',
    async ({ hold, paused, plansPaused }) => {
      const status = await statusWhen(hold, paused);
      expect(status.COMMERCIAL_HOLD_ACTIVE).toBe(hold);
      expect(status.WEB_SALES_PAUSED).toBe(paused);
      expect(status.PAID_PLANS_PAUSED_ON_WEB).toBe(plansPaused);
    }
  );
});
