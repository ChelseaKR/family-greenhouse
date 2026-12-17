import { expect, request as playwrightRequest, Page } from '@playwright/test';

/**
 * Shared e2e helpers.
 *
 * Two problems these solve:
 *
 * 1. **Shared-state collisions.** The local backend boots one in-memory DB
 *    that every project (chromium, firefox, webkit, both mobile devices)
 *    shares for the whole run. Specs that mutate the well-known seed
 *    account (test@example.com) race each other across projects — e.g.
 *    completing the seeded water task in one project breaks another
 *    project's "task is due today" assertion. `provisionAccount` gives a
 *    spec its own directly provisioned local-only user + household (+ optional
 *    plant and water task) so mutations stay isolated without repeating the
 *    email-confirmation flow in every unrelated spec.
 *
 * 2. **Mobile navigation.** On mobile viewports the sidebar nav links sit
 *    behind the "Open sidebar" hamburger, so a bare
 *    `getByRole('link').click()` times out. `navigateTo` opens the drawer
 *    when needed and, after navigating, waits for the drawer's self-close
 *    (NavLink onNavigate) to finish before returning.
 */

const API_URL = 'http://localhost:4000';

export interface ProvisionedAccount {
  email: string;
  password: string;
  name: string;
  householdId: string;
  spaceId?: string;
  plantId?: string;
  taskId?: string;
}

let provisionCounter = 0;

export async function provisionAccount(opts: {
  /** Goes into the unique email so failures are attributable to a spec. */
  emailPrefix: string;
  /** Display name; defaults to the seed account's "Test User". */
  name?: string;
  householdName?: string;
  /**
   * Seed the new household's plan. Checkout is a 503 in the local server (it
   * mirrors production's commercial hold), so a spec that needs a paid
   * entitlement — a Greenhouse `limits.homes` of unlimited, say — asks the
   * `__test__` fixture route for it. Omitted, the household keeps the no-card
   * Garden trial every new household starts (ADR 0027); pass `seedling` for
   * the free tier.
   */
  plan?: 'seedling' | 'garden' | 'greenhouse';
  space?: {
    name: string;
    environment: 'inside' | 'outside';
    rainExposure?: 'exposed' | 'sheltered';
    lightLevel?: 'low' | 'medium' | 'bright';
    petAccess?: boolean;
  };
  plant?: {
    name: string;
    species?: string;
    location?: string;
    /** The household's long-form private note. */
    notes?: string;
    /** The short house rule, which is the only care text a public link shows. */
    careRule?: string;
  };
  /** Requires `plant`. `nextDue` defaults to "now" (today bucket). */
  waterTask?: { frequency?: number; nextDue?: string };
}): Promise<ProvisionedAccount> {
  const unique = `${Date.now()}-${process.pid}-${provisionCounter++}-${Math.floor(
    Math.random() * 1e6
  )}`;
  const email = `${opts.emailPrefix}-${unique}@example.com`;
  const password = 'Password1234';
  const name = opts.name ?? 'Test User';

  const api = await playwrightRequest.newContext();
  try {
    let res = await api.post(`${API_URL}/__test__/accounts`, { data: { email, password, name } });
    expect(res.status(), 'local test provisioning should succeed').toBe(201);

    res = await api.post(`${API_URL}/auth/login`, { data: { email, password } });
    expect(res.ok(), 'login should succeed').toBeTruthy();
    const { idToken } = (await res.json()) as { idToken: string };
    const headers = { Authorization: `Bearer ${idToken}` };

    res = await api.post(`${API_URL}/households`, {
      headers,
      data: { name: opts.householdName ?? 'Test Household' },
    });
    expect(res.status(), 'household creation should succeed').toBe(201);
    const household = (await res.json()) as { id: string };

    const account: ProvisionedAccount = {
      email,
      password,
      name,
      householdId: household.id,
    };

    // Any requested plan is seeded, Seedling included. A household created
    // above starts the no-card Garden trial (ADR 0027), and seeding a plan ends
    // it, so a spec that asks for Seedling gets Seedling.
    if (opts.plan) {
      res = await api.post(`${API_URL}/__test__/households/${household.id}/plan`, {
        headers,
        data: { planId: opts.plan },
      });
      expect(res.status(), 'local test plan seeding should succeed').toBe(200);
    }

    if (opts.space) {
      res = await api.post(`${API_URL}/spaces`, { headers, data: opts.space });
      expect(res.status(), 'space creation should succeed').toBe(201);
      account.spaceId = ((await res.json()) as { id: string }).id;
    }

    if (opts.plant) {
      res = await api.post(`${API_URL}/plants`, {
        headers,
        data: { ...opts.plant, ...(account.spaceId ? { spaceId: account.spaceId } : {}) },
      });
      expect(res.status(), 'plant creation should succeed').toBe(201);
      const plant = (await res.json()) as { id: string };
      account.plantId = plant.id;

      if (opts.waterTask) {
        res = await api.post(`${API_URL}/tasks`, {
          headers,
          data: {
            plantId: plant.id,
            type: 'water',
            frequency: opts.waterTask.frequency ?? 7,
            ...(opts.waterTask.nextDue ? { nextDue: opts.waterTask.nextDue } : {}),
          },
        });
        expect(res.status(), 'task creation should succeed').toBe(201);
        account.taskId = ((await res.json()) as { id: string }).id;
      }
    }

    return account;
  } finally {
    await api.dispose();
  }
}

/** Log in through the UI form (avoids the zustand-persist goto race). */
export async function uiLogin(page: Page, email = 'test@example.com', password = 'password123') {
  await page.goto('/login');
  const emailField = page.getByLabel(/email/i);
  await emailField.waitFor({ state: 'visible', timeout: 15000 });
  await emailField.fill(email);
  await page.getByLabel(/password/i).fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });
}

/**
 * Click a sidebar nav link, opening/closing the mobile drawer when the
 * viewport requires it, and wait for the URL to change. Mobile navigation
 * closes the drawer through `Layout`'s link handler; waiting for that exit
 * avoids racing the closing transition and clicking a now-offscreen control.
 */
export async function navigateTo(page: Page, linkName: RegExp, urlPattern: RegExp) {
  const hamburger = page.getByRole('button', { name: /open sidebar/i });
  const visibleHamburger = hamburger.filter({ visible: true });
  const visibleLink = page.getByRole('link', { name: linkName }).filter({ visible: true });
  // Wait for the app shell to be interactive before deciding which layout
  // we're in: on desktop the sidebar link is visible, on mobile only the
  // hamburger is. Checking `hamburger.isVisible()` immediately races the
  // lazy-loaded shell and can misdetect mobile as desktop.
  await expect(visibleHamburger.or(visibleLink).first()).toBeVisible({ timeout: 15000 });
  const isMobile = await hamburger.isVisible();
  if (isMobile) {
    await hamburger.click();
  }
  await visibleLink.first().click();
  await expect(page).toHaveURL(urlPattern, { timeout: 15000 });
  if (isMobile) {
    // The drawer closes itself on nav (NavLink onNavigate). Under
    // react-router 7 the navigation commits inside React.startTransition,
    // so the close runs to completion and a manual dismiss click races
    // the Dialog unmount ("element was detached from the DOM"); wait for
    // the leave transition to finish instead.
    await page.getByRole('button', { name: /close sidebar/i }).waitFor({ state: 'hidden' });
  }
}

/**
 * Runs one of the plant page's actions (Edit, Remove, Passport, Share
 * cutting…). On a phone and in the iOS app they live in the page's "…" menu;
 * on desktop they are buttons (Passport is a link). `name` should match both
 * spellings, e.g. /^remove/i for "Remove" and "Remove…".
 */
export async function choosePlantAction(page: Page, name: RegExp) {
  // The Plants list has a "…" menu with this same name. Clicking a plant
  // changes the URL before the plant page's chunk has loaded, and until it
  // has, the list is still on screen: its menu would open and then go away
  // with the list. Wait for the list (its "Plants" heading) to be gone first.
  await page
    .getByRole('heading', { level: 1, name: 'Plants', exact: true })
    .waitFor({ state: 'detached', timeout: 15000 });
  const more = page.getByLabel('More plant actions', { exact: true });
  const direct = page.getByRole('button', { name }).or(page.getByRole('link', { name }));
  // Whichever form this layout has: decide only once one of them is visible
  // (both render with the page, but not necessarily in the same frame).
  const deadline = Date.now() + 15000;
  for (;;) {
    if (await more.isVisible()) {
      await more.click();
      await page.locator('details[open]').getByRole('button', { name }).click();
      return;
    }
    const shown = direct.filter({ visible: true }).first();
    if (await shown.isVisible()) {
      await shown.click();
      return;
    }
    if (Date.now() > deadline) throw new Error(`No plant action matching ${String(name)}`);
    await page.waitForTimeout(200);
  }
}

/**
 * Shows the past plants. The desktop list has an "Active / Past plants"
 * switch; the phone list keeps it in its "…" menu.
 */
export async function openPastPlants(page: Page) {
  const more = page.getByLabel('More plant actions', { exact: true });
  const toggle = page.getByRole('button', { name: /^past plants$/i });
  await more
    .or(toggle.filter({ visible: true }))
    .first()
    .waitFor({ timeout: 15000 });
  if (await more.isVisible()) {
    await more.click();
    await page
      .locator('details[open]')
      .getByRole('button', { name: /^past plants$/i })
      .click();
    return;
  }
  await toggle.filter({ visible: true }).first().click();
}

/**
 * Picks a photo on the plant page: the visible "Upload photo" field on
 * desktop, or the page's file input when the photo actions are in the "…"
 * menu (a phone width).
 */
export async function pickPlantPagePhoto(
  page: Page,
  file: Parameters<ReturnType<Page['locator']>['setInputFiles']>[0]
) {
  const labelled = page.getByLabel(/upload photo/i);
  if (await labelled.isVisible().catch(() => false)) {
    await labelled.setInputFiles(file);
    return;
  }
  await page.locator('input[type="file"]').first().setInputFiles(file);
}

/**
 * Fire a native-shell event at the page, the way a tap on the native bars
 * does, through the pretend shell a spec installs as `window.__frame`.
 *
 * It waits for a listener first. The web registers its listeners from code
 * that is its own chunk (`NativeFrameBridge`, loaded lazily by `NativeFrame`),
 * so right after a sign-in or a `page.reload()` there is a moment when the
 * page is drawn and nothing is listening yet. Dispatching into that moment
 * calls no one and reports no error: the test carries on and fails later, on
 * a URL that never changed. That is how `native-settings.spec.ts` went red on
 * unrelated changes; holding the bridge chunk back for four seconds after the
 * reload reproduces it every time.
 *
 * So a missing listener is an error here, after a wait, never a silent no-op.
 */
export async function fireNativeEvent(page: Page, eventName: string, data: unknown): Promise<void> {
  await page.waitForFunction(
    (name) => {
      const frame = (window as unknown as { __frame?: { listeners?: Record<string, unknown[]> } })
        .__frame;
      return (frame?.listeners?.[name]?.length ?? 0) > 0;
    },
    eventName,
    { timeout: 15000 }
  );
  await page.evaluate(
    ([name, payload]) => {
      const frame = (
        window as unknown as {
          __frame: { listeners: Record<string, Array<(d: unknown) => void>> };
        }
      ).__frame;
      for (const listener of frame.listeners[name]) listener(payload);
    },
    [eventName, data] as const
  );
}
