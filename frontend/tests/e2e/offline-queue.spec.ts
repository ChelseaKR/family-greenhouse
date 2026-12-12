import {
  test,
  expect,
  request as playwrightRequest,
  BrowserContext,
  Page,
  Locator,
} from '@playwright/test';
import { provisionAccount, uiLogin, navigateTo, ProvisionedAccount } from './helpers';

/**
 * Completing tasks with no connection (#666).
 *
 * The browser context goes offline (navigator.onLine false, the `offline`
 * event fires, every request fails), the member marks tasks done, and the
 * app keeps them on the device as "Waiting to sync" instead of failing or
 * pretending they were saved. Back online, they are sent in order, applied
 * once each, and announced. A completion that another device beat to it is
 * shown as not applied, with who and when.
 *
 * Each test provisions its own account (the mock server's DB is shared
 * across browser projects).
 */

const API_URL = 'http://localhost:4000';

async function apiSession(account: ProvisionedAccount) {
  const api = await playwrightRequest.newContext();
  const res = await api.post(`${API_URL}/auth/login`, {
    data: { email: account.email, password: account.password },
  });
  expect(res.ok()).toBeTruthy();
  const { idToken } = (await res.json()) as { idToken: string };
  return { api, headers: { Authorization: `Bearer ${idToken}` } };
}

async function provisionWithTwoTasks(prefix: string) {
  const account = await provisionAccount({
    emailPrefix: prefix,
    plant: { name: 'Calathea', species: 'Calathea orbifolia', location: 'Hall' },
    waterTask: { frequency: 7 },
  });
  const { api, headers } = await apiSession(account);
  const res = await api.post(`${API_URL}/tasks`, {
    headers,
    data: {
      plantId: account.plantId,
      type: 'fertilize',
      frequency: 30,
      // Due now, so it is in Today next to the water task on every layout.
      nextDue: new Date().toISOString(),
    },
  });
  expect(res.status()).toBe(201);
  const fertilizeTaskId = ((await res.json()) as { id: string }).id;
  await api.dispose();
  return { account, fertilizeTaskId };
}

function taskRow(page: Page, care: RegExp): Locator {
  return page
    .locator('li', { has: page.getByRole('link', { name: /calathea/i }) })
    .filter({ hasText: care });
}

/**
 * Take the connection away, but only once the Tasks page has finished
 * arriving.
 *
 * `navigateTo` returns when the URL is /tasks, which is before the page's code
 * has downloaded: the route is a lazy chunk, and it pulls in more chunks as it
 * renders. Going offline in that gap fails those downloads, the route's error
 * boundary replaces the page with "We couldn't load this page", and the row
 * this test is about to click is gone for good ("element was detached from
 * the DOM", then a 30-second timeout). That is how this spec went red on
 * changes that never touched it: it depended on whether the chunks won a race
 * with `setOffline`.
 *
 * The feature under test is completing a task on a page that is already
 * open, so the page is given time to be open: its row is on screen and the
 * network has gone quiet.
 */
async function goOfflineOnceLoaded(page: Page, context: BrowserContext, care: RegExp) {
  await expect(taskRow(page, care)).toBeVisible({ timeout: 15000 });
  await page.waitForLoadState('networkidle');
  await context.setOffline(true);
}

async function markDoneOffline(page: Page, care: RegExp) {
  const row = taskRow(page, care);
  await expect(row).toBeVisible();
  // Desktop rows have a Done button; the phone list's check circle is named
  // for the care and the plant ("Water Calathea").
  await row
    .getByRole('button', { name: /done|^(water|fertilize) calathea$/i })
    .first()
    .click();
}

async function completionsOnServer(account: ProvisionedAccount) {
  const { api, headers } = await apiSession(account);
  const res = await api.get(`${API_URL}/plants/${account.plantId}`, { headers });
  expect(res.ok()).toBeTruthy();
  const plant = (await res.json()) as {
    recentCompletions: Array<{ taskId: string; completedAt: string; completedByName: string }>;
  };
  await api.dispose();
  return plant.recentCompletions;
}

test.describe('Offline task completions', () => {
  test('two completions made offline sync once each, in order, when back online', async ({
    page,
    context,
  }) => {
    const { account, fertilizeTaskId } = await provisionWithTwoTasks('offline-queue');
    await uiLogin(page, account.email, account.password);
    await navigateTo(page, /^tasks$/i, /\/tasks$/);
    await expect(taskRow(page, /fertilize/i)).toBeVisible({ timeout: 15000 });

    await goOfflineOnceLoaded(page, context, /water/i);
    await markDoneOffline(page, /water/i);
    await markDoneOffline(page, /fertilize/i);

    // After the 5-second Undo window each one is saved on the device, and
    // says so: never shown as applied while the household has not got it.
    const queue = page.getByTestId('offline-queue');
    await expect(queue.getByRole('heading', { name: 'Saved on this device' })).toBeVisible({
      timeout: 15000,
    });
    const items = queue.getByTestId('offline-queue-item');
    await expect(items).toHaveCount(2, { timeout: 15000 });
    await expect(items.nth(0)).toContainText(/water/i);
    await expect(items.nth(1)).toContainText(/fertilize/i);
    await expect(items.filter({ hasText: 'Waiting to sync' })).toHaveCount(2);
    expect(await completionsOnServer(account)).toHaveLength(0);

    await context.setOffline(false);

    await expect(page.getByTestId('offline-queue-announcement')).toHaveText(
      '2 saved completions synced.',
      { timeout: 15000 }
    );
    await expect(queue).toHaveCount(0);

    const completions = await completionsOnServer(account);
    expect(completions.map((c) => c.taskId).sort()).toEqual(
      [account.taskId!, fertilizeTaskId].sort()
    );
    const water = completions.find((c) => c.taskId === account.taskId)!;
    const fertilize = completions.find((c) => c.taskId === fertilizeTaskId)!;
    expect(water.completedAt <= fertilize.completedAt).toBe(true);

    // Coming back to the foreground re-runs the sync; nothing is left to send
    // and nothing is applied again.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(1000);
    expect(await completionsOnServer(account)).toHaveLength(2);
  });

  test('a completion another device beat to it is shown as not applied', async ({
    page,
    context,
  }) => {
    const account = await provisionAccount({
      emailPrefix: 'offline-queue-conflict',
      plant: { name: 'Calathea', species: 'Calathea orbifolia', location: 'Hall' },
      waterTask: { frequency: 7 },
    });
    await uiLogin(page, account.email, account.password);
    await navigateTo(page, /^tasks$/i, /\/tasks$/);

    await goOfflineOnceLoaded(page, context, /water/i);
    await markDoneOffline(page, /water/i);
    const item = page.getByTestId('offline-queue-item');
    await expect(item).toContainText('Waiting to sync', { timeout: 15000 });

    // Meanwhile the same occurrence is completed from another device.
    const { api, headers } = await apiSession(account);
    const current = await api.get(`${API_URL}/tasks/${account.taskId}`, { headers });
    const { nextDue } = (await current.json()) as { nextDue: string };
    const other = await api.post(`${API_URL}/tasks/${account.taskId}/complete`, {
      headers,
      data: { expectedNextDue: nextDue },
    });
    expect(other.ok()).toBeTruthy();
    await api.dispose();

    await context.setOffline(false);

    await expect(item).toHaveAttribute('data-state', 'conflict', { timeout: 15000 });
    await expect(item).toContainText(/Not applied: you already logged it/);
    await expect(page.getByTestId('offline-queue-announcement')).toContainText(
      '1 saved completion was not applied.'
    );
    // One completion on the server, not two.
    expect(await completionsOnServer(account)).toHaveLength(1);

    await item.getByRole('button', { name: /^dismiss/i }).click();
    await expect(page.getByTestId('offline-queue')).toHaveCount(0);
  });
});
