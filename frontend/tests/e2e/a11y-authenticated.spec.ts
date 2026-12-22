import { choosePlantAction } from './helpers';
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * Authenticated route a11y. Logs in via the local-server's seed account
 * (test@example.com / password123 — see backend/src/local-server.ts) and
 * then scans every interior route with axe.
 *
 * The seed user has one plant ("Monstera") with one task already, so the
 * detail/tasks pages have something to render.
 *
 * If this suite ever runs against a non-local backend, the seed user won't
 * exist and the tests will fail at login. That's correct behavior — these
 * tests are for the local CI loop.
 */
// Enforce the documented conformance bar: WCAG 2.2 AA. We do NOT assert AAA
// here — docs/accessibility.md is explicit that full Level-AAA is *not*
// claimed (e.g. 1.4.6 Contrast Enhanced 7:1 isn't met on the richer interior
// UI). Asserting AAA in CI was testing a promise we don't make, which kept
// this suite permanently red; AAA is pursued manually where feasible.
const ENFORCED_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoA11yViolations(page: import('@playwright/test').Page, label: string) {
  // Let finite UI transitions finish before sampling colors. Infinite
  // animations (e.g. spinners) are excluded; their `finished` never settles.
  await page.evaluate(async () => {
    const finite = (a: Animation) => {
      const timing = a.effect?.getComputedTiming();
      return !!timing && timing.endTime !== Infinity;
    };
    const deadline = Date.now() + 3000;
    let calmFrames = 0;
    while (Date.now() < deadline && calmFrames < 2) {
      const running = document
        .getAnimations()
        .filter((a) => a.playState === 'running' && finite(a));
      if (running.length === 0) {
        calmFrames += 1;
      } else {
        calmFrames = 0;
        // Never wait on `Animation.finished`: Chromium settles it only in a
        // frame, and a transition on an item of a <details> menu that closed
        // before its first frame (the plant page's "…" menu, on the way to
        // a dialog) never gets one, so the promise stays pending for good
        // while the page is idle (#955, #883). Ask for a frame instead, which
        // makes Chromium produce one, and read the states again.
        await new Promise<void>((resolve) => {
          const fallback = setTimeout(resolve, 100);
          requestAnimationFrame(() => {
            clearTimeout(fallback);
            resolve();
          });
        });
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  });
  const results = await new AxeBuilder({ page }).withTags(ENFORCED_TAGS).analyze();
  if (results.violations.length > 0) {
    console.log(`\n=== ${label} ===`);
    for (const v of results.violations) {
      console.log(`  [${v.impact}] ${v.id}: ${v.help}`);
      for (const node of v.nodes.slice(0, 3)) {
        console.log(`    target: ${node.target.join(', ')}`);
      }
    }
  }
  expect(results.violations).toEqual([]);
}

test.describe('A11y — authenticated routes', () => {
  // Login once per worker; reuse the storage state.
  test.use({ storageState: undefined });

  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    // Wait for the form to be interactive before typing — the login route is
    // lazy-loaded, so the fields aren't there on first paint.
    const email = page.getByLabel(/email/i);
    await email.waitFor({ state: 'visible', timeout: 15000 });
    await email.fill('test@example.com');
    await page.getByLabel(/password/i).fill('password123');
    await page.getByRole('button', { name: /sign in/i }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 15000 });
  });

  test('dashboard', async ({ page }) => {
    await page.waitForLoadState('networkidle');
    await expectNoA11yViolations(page, 'dashboard');
  });

  test('plants list', async ({ page }) => {
    await page.goto('/plants');
    await page.waitForLoadState('networkidle');
    await expectNoA11yViolations(page, 'plants');
  });

  test('plant detail', async ({ page }) => {
    await page.goto('/plants');
    await page.waitForLoadState('networkidle');
    const monstera = page.getByRole('link', { name: /Monstera/i }).first();
    await monstera.waitFor({ state: 'visible', timeout: 15000 });
    await monstera.click();
    await page.waitForLoadState('networkidle');
    await expectNoA11yViolations(page, 'plant-detail');
  });

  // The plant passport (#676) is a print document: axe on screen, then the
  // same page under print media, where every control must be gone and the
  // sheet itself still there. jsdom has no print media, so this is the only
  // place the `print:hidden` panel is observed actually hiding.
  test('plant passport, on screen and in print', async ({ page }) => {
    await page.goto('/plants');
    await page.waitForLoadState('networkidle');
    const monstera = page.getByRole('link', { name: /Monstera/i }).first();
    await monstera.waitFor({ state: 'visible', timeout: 15000 });
    await monstera.click();
    await choosePlantAction(page, /^passport$/i);
    await page.waitForURL(/\/plants\/[^/]+\/passport$/, { timeout: 15000 });
    const print = page.getByRole('button', { name: 'Print passport' });
    await expect(print).toBeEnabled({ timeout: 15000 });
    await page.waitForLoadState('networkidle');
    await expectNoA11yViolations(page, 'plant-passport');

    // On screen first, so the hidden checks below cannot pass on elements
    // that were never there: `toBeHidden` is also true for a missing node.
    const controls = page.getByTestId('passport-controls');
    const back = page.getByRole('link', { name: /^Back to / });
    await expect(controls).toBeVisible();
    await expect(back).toBeVisible();

    await page.emulateMedia({ media: 'print' });
    await expect(page.getByTestId('plant-passport')).toBeVisible();
    await expect(controls).toBeHidden();
    await expect(print).toBeHidden();
    await expect(back).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
  });

  test('tasks', async ({ page }) => {
    await page.goto('/tasks');
    await page.waitForLoadState('networkidle');
    await expectNoA11yViolations(page, 'tasks');
  });

  // The command palette is mounted on every signed-in page and was opened by
  // no test, so axe never saw it (docs/accessibility.md, known gaps). With
  // results showing, the highlighted row's secondary text was white at 75%
  // opacity on the brand green: 4.3:1.
  test('command palette, with results and a highlighted row', async ({ page }) => {
    // The shortcut works only once the signed-in page has mounted. Sign-in
    // changes the URL without a page load, so 'networkidle' returns at once.
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('link', { name: 'Dashboard' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    const search = page.getByRole('combobox');
    await expect(search).toBeFocused();
    // Empty, it shows a hint with an Esc key cap, which was gray-500 on
    // parchment: 4.2:1.
    await expectNoA11yViolations(page, 'command-palette-empty');
    await search.fill('monstera');
    await expect(page.getByRole('option').first()).toBeVisible({ timeout: 15000 });
    await page.keyboard.press('ArrowDown');
    await expectNoA11yViolations(page, 'command-palette');
  });

  test('household', async ({ page }) => {
    await page.goto('/household');
    await page.waitForLoadState('networkidle');
    await expectNoA11yViolations(page, 'household');
  });

  test('settings → preferences', async ({ page }) => {
    await page.goto('/settings');
    await page.waitForLoadState('networkidle');
    await expectNoA11yViolations(page, 'settings-preferences');
  });

  for (const section of ['notifications', 'api-keys', 'account', 'security'] as const) {
    test(`settings → ${section}`, async ({ page }) => {
      await page.goto(`/settings?section=${section}`);
      await page.waitForLoadState('networkidle');
      await expectNoA11yViolations(page, `settings-${section}`);
    });
  }

  test('settings → billing deep link', async ({ page }) => {
    await page.goto('/settings/billing');
    await page.waitForLoadState('networkidle');
    await expectNoA11yViolations(page, 'settings-billing');
  });

  test('analytics', async ({ page }) => {
    await page.goto('/analytics');
    await page.waitForLoadState('networkidle');
    await expectNoA11yViolations(page, 'analytics');
  });

  test('help', async ({ page }) => {
    await page.goto('/help');
    await page.waitForLoadState('networkidle');
    await expectNoA11yViolations(page, 'help');
  });

  test('chat', async ({ page }) => {
    await page.goto('/chat');
    await page.waitForLoadState('networkidle');
    await expectNoA11yViolations(page, 'chat');
  });

  // Routes this spec could always have reached — it is already signed in —
  // and never did (#448). `/plants/new` is the longest form in the app and
  // the primary create flow; `/welcome` and `/account` are both first-run
  // surfaces. responsive-ux.spec.ts visits some of these at 320px for reflow
  // and target size, but never ran axe over them.
  const ROUTES = [
    ['add plant', '/plants/new'],
    ['import plants', '/plants/import'],
    ['welcome', '/welcome'],
    ['account', '/account'],
    ['plant tags', '/tags'],
    ['today across homes', '/today'],
  ] as const;

  for (const [label, path] of ROUTES) {
    test(label, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await expectNoA11yViolations(page, label);
    });
  }
});
