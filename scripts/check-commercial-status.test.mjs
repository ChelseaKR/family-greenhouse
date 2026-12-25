import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  END,
  PROHIBITED_WHILE_OPEN,
  PROHIBITED_WHILE_WEB_SALES_PAUSED,
  START,
  assertPatternsStillMatch,
  findProhibited,
  formatEffectiveDate,
  normalizeProse,
  proseOutsideBanner,
  renderBanner,
} from './check-commercial-status.mjs';

const OPEN = {
  commercialHoldActive: false,
  webSalesPaused: false,
  publicRegistrationAvailable: true,
  effectiveDate: '2026-09-01',
  publicMessage: 'Free account registration is open. Paid plans are available on the web.',
};

const HELD = { ...OPEN, commercialHoldActive: true, effectiveDate: '2026-07-14' };

/** The hold stays lifted; the website alone sells nothing new. */
const WEB_PAUSED = {
  ...OPEN,
  webSalesPaused: true,
  publicMessage: 'New paid plans are not sold on the website right now. Existing plans continue.',
};

/** The README as it stood on origin/main when #688 was filed, banner only. */
const README_BEFORE_688 = [
  '# Family Greenhouse',
  '',
  '> **Paid activity hold — July 14, 2026; free registration reopened July 19, 2026.**',
  '> Family Greenhouse accepts free accounts for one home with up to 3 people and 20 plants.',
  '> It is not currently accepting payments, offering paid plans, or generating',
  '> revenue. Pricing and billing material is retained as historical product-design',
  '> documentation.',
  '',
  '- **Plan architecture**: caps are enforced server-side; the historical Stripe',
  '  implementation remains in source, but payment creation is fail-closed during',
  '  the commercial hold',
  '',
].join('\n');

test('the date is formatted without Date or a locale, so a zone cannot move it', () => {
  assert.equal(formatEffectiveDate('2026-09-01'), 'September 1, 2026');
  assert.equal(formatEffectiveDate('2026-12-31'), 'December 31, 2026');
  // `new Date('2026-09-01').toLocaleDateString()` renders August 31 anywhere
  // west of Greenwich. This is the assertion that would catch a rewrite to it.
  assert.equal(formatEffectiveDate('2026-01-01'), 'January 1, 2026');
});

test('a malformed effectiveDate is refused rather than rendered', () => {
  for (const bad of ['', null, undefined, '2026-9-1', 'September 1, 2026', '2026-13-01']) {
    assert.throws(() => formatEffectiveDate(bad), /effectiveDate/);
  }
});

test('the banner carries the owner’s own publicMessage verbatim', () => {
  const banner = renderBanner(OPEN);
  assert.ok(banner.includes(OPEN.publicMessage));
  assert.ok(banner.startsWith(START));
  assert.ok(banner.endsWith(END));
});

test('the heading says a hold is on only when the JSON says so', () => {
  assert.match(renderBanner(HELD), /paid activity is on hold, effective July 14, 2026/i);
  assert.doesNotMatch(renderBanner(OPEN), /on hold/i);
});

test('a non-boolean hold flag is refused, so a typo cannot read as "open"', () => {
  assert.throws(() => renderBanner({ ...OPEN, commercialHoldActive: 'false' }), /boolean/);
  assert.throws(() => renderBanner({ ...OPEN, publicMessage: '  ' }), /publicMessage/);
});

test('a website-sales pause is headlined without a date', () => {
  const heading = renderBanner(WEB_PAUSED)
    .split('\n')
    .find((line) => line.startsWith('> **'));
  assert.equal(heading, '> **Commercial status — new website sales are paused.**');
  // `effectiveDate` is the day the hold was lifted. Printed beside the pause it
  // would date the pause to a day sales were open.
  assert.doesNotMatch(heading, /effective|September|\d{4}/);
  assert.ok(renderBanner(WEB_PAUSED).includes(WEB_PAUSED.publicMessage));

  // Negative control: the same status with the pause off is dated, so the
  // assertion above is about the flag and not about a banner that never dates.
  const reopened = { ...WEB_PAUSED, webSalesPaused: false, publicMessage: OPEN.publicMessage };
  assert.notDeepEqual(reopened, WEB_PAUSED);
  assert.match(renderBanner(reopened), /effective September 1, 2026/);
  assert.doesNotMatch(renderBanner(reopened), /website sales are paused/);
});

test('a hold outranks the pause in the heading, and a bad date is refused in every state', () => {
  assert.match(renderBanner({ ...HELD, webSalesPaused: true }), /paid activity is on hold/);
  assert.throws(() => renderBanner({ ...WEB_PAUSED, effectiveDate: 'soon' }), /effectiveDate/);
});

test('a missing or non-boolean webSalesPaused is refused', () => {
  // Terraform reads the same key with `jsondecode(...).webSalesPaused`, where a
  // missing key is a plan-time error. It is caught here first.
  assert.throws(
    () => renderBanner({ ...OPEN, webSalesPaused: undefined }),
    /webSalesPaused must be a boolean/
  );
  assert.throws(() => renderBanner({ ...OPEN, webSalesPaused: 'true' }), /webSalesPaused/);
  assert.throws(() => renderBanner({ ...OPEN, webSalesPaused: 1 }), /webSalesPaused/);
});

test('a missing or non-boolean publicRegistrationAvailable is refused', () => {
  // The website ships the value untested, so the string "false" would open it.
  for (const publicRegistrationAvailable of [undefined, 'false', 1]) {
    assert.throws(
      () => renderBanner({ ...OPEN, publicRegistrationAvailable }),
      /publicRegistrationAvailable must be a boolean/
    );
  }
  assert.doesNotThrow(() => renderBanner({ ...OPEN, publicRegistrationAvailable: false }));
});

test('a flag flipped without its message is refused, in both directions', () => {
  // Each of these used to render a banner whose heading and text disagree.
  assert.throws(
    () => renderBanner({ ...WEB_PAUSED, webSalesPaused: false }),
    /webSalesPaused is false, but publicMessage still says/
  );
  assert.throws(
    () => renderBanner({ ...OPEN, webSalesPaused: true }),
    /webSalesPaused is true, but publicMessage does not say/
  );
  // Negative controls: the two consistent states, and a hold with its own words.
  assert.doesNotThrow(() => renderBanner(OPEN));
  assert.doesNotThrow(() => renderBanner(WEB_PAUSED));
  assert.doesNotThrow(() => renderBanner({ ...HELD, webSalesPaused: true }));
});

test('while website sales are paused, prose may not say plans are sold on the web', () => {
  const line = '**Live app (free accounts; paid plans on the web):** familygreenhouse.net';
  assert.deepEqual(
    findProhibited(line, WEB_PAUSED).map((entry) => entry.why),
    ['says paid plans are sold on the website']
  );
  assert.match(findProhibited(line, WEB_PAUSED)[0].because, /webSalesPaused is true/);
  // Wrapped across a blockquote line, as README prose is.
  const wrapped = '> Paid plans are available on the\n> web; a household admin buys them.';
  assert.equal(findProhibited(wrapped, WEB_PAUSED).length, 1);
  // Negative control: the same sentences are true, and allowed, while sales are open.
  assert.deepEqual(findProhibited(line, OPEN), []);
  assert.deepEqual(findProhibited(wrapped, OPEN), []);
  // The pause does not excuse the older claims either.
  assert.ok(findProhibited(README_BEFORE_688, WEB_PAUSED).length >= 4);
});

test('every prohibited pattern still matches its own sample', () => {
  assert.doesNotThrow(() => assertPatternsStillMatch());
  // ...and the floor itself can fail, which is what makes the line above mean
  // anything.
  assert.throws(() => assertPatternsStillMatch([]), /empty/);
  assert.throws(
    () => assertPatternsStillMatch([{ pattern: /never/, sample: 'nothing here', why: 'x' }]),
    /no longer match/
  );
});

test('a phrase split across a blockquote line break is still found', () => {
  // The live sentence wrapped as "or generating\n> revenue", so `\s+` alone
  // matched nothing: the newline is whitespace and the `>` is not. Missing
  // this is what the first version of the check did.
  const wrapped = '> It is not currently accepting payments, or generating\n> revenue.';
  assert.doesNotMatch(wrapped, /or\s+generating\s+revenue/i);
  assert.match(normalizeProse(wrapped), /or\s+generating\s+revenue/i);
});

test('the README as it stood when #688 was filed fails every rule it should', () => {
  const found = findProhibited(README_BEFORE_688, OPEN);
  const reasons = found.map((entry) => entry.why).sort();
  assert.deepEqual(reasons, [
    'describes a hold that is not in force',
    'headlines a hold that has been lifted',
    'says the product does not take payments',
    'says the product earns nothing',
  ]);
});

test('the same prose is allowed while the hold is genuinely on', () => {
  assert.deepEqual(findProhibited(README_BEFORE_688, HELD), []);
});

test('prose inside the generated block is not searched, prose outside it is', () => {
  const inside = [START, '> not currently accepting payments', END, '', 'Ordinary prose.'].join(
    '\n'
  );
  assert.deepEqual(findProhibited(inside, OPEN), []);

  const outside = [START, '> anything', END, '', '> not currently accepting payments'].join('\n');
  assert.equal(findProhibited(outside, OPEN).length, 1);
});

test('a README with no markers is searched whole rather than throwing', () => {
  // Returning the whole file matters: if this threw, the missing markers would
  // hide the sentences, and a `--write` would insert a correct banner above
  // prose still asserting the opposite.
  assert.equal(proseOutsideBanner(README_BEFORE_688), README_BEFORE_688);
  assert.ok(findProhibited(README_BEFORE_688, OPEN).length > 0);
});

test('the committed README matches the committed JSON', () => {
  // The end-to-end assertion. `npm run commercial:check` is the gate; this
  // keeps the same fact inside `npm run test:checks`, so a broken banner is
  // caught by either.
  const status = JSON.parse(readFileSync('commercial-status.json', 'utf8'));
  const readme = readFileSync('README.md', 'utf8');
  const start = readme.indexOf(START);
  const end = readme.indexOf(END);
  assert.ok(start !== -1 && end > start, 'README.md has no commercial-status block');
  assert.equal(readme.slice(start, end + END.length), renderBanner(status));
  assert.deepEqual(findProhibited(readme, status), []);
});

test('the prohibited list is a denylist and says so', () => {
  // Not an assertion about behaviour: a reminder in executable form that this
  // list only finds phrasings someone already wrote down, and that the derived
  // banner is the structural guard.
  assert.ok(PROHIBITED_WHILE_OPEN.length > 0);
  assert.ok(PROHIBITED_WHILE_WEB_SALES_PAUSED.length > 0);
  for (const entry of [...PROHIBITED_WHILE_OPEN, ...PROHIBITED_WHILE_WEB_SALES_PAUSED]) {
    assert.equal(typeof entry.why, 'string');
    assert.ok(entry.why.length > 0, 'every entry states what it means for a reader');
  }
});
