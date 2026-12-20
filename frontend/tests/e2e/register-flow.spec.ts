import { test, expect } from '@playwright/test';

/** Full free-account registration and email-confirmation flow. */
test.describe('Register flow', () => {
  test('register → confirm → signed in → land on onboarding', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => consoleErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    const email = `new-user-${Date.now()}@example.com`;
    const password = 'Password1234';

    await page.goto('/register');
    await page.getByLabel(/full name/i).fill('Test Newcomer');
    await page.getByLabel(/email/i).fill(email);
    // One password field: the form no longer asks for it twice.
    await page.locator('input[autocomplete="new-password"]').fill(password);
    await page.getByRole('button', { name: /create account/i }).click();

    await expect(page).toHaveURL(/\/confirm-email/);
    await expect(page.getByText(email)).toBeVisible();

    await page.getByLabel(/confirmation code/i).fill('123456');
    await page.getByRole('button', { name: /confirm email/i }).click();

    // Same tab, code accepted: signed in with the password typed at sign-up,
    // with no second sign-in screen (features/auth/signUpHandoff.ts).
    await expect(page).toHaveURL(/\/onboarding/);
    expect(consoleErrors).toEqual([]);
  });

  test('a code entered after a reload still asks for the password once', async ({ page }) => {
    const email = `reloaded-${Date.now()}@example.com`;
    const password = 'Password1234';

    await page.goto('/register');
    await page.getByLabel(/full name/i).fill('Reloaded Newcomer');
    await page.getByLabel(/email/i).fill(email);
    await page.locator('input[autocomplete="new-password"]').fill(password);
    await page.getByRole('button', { name: /create account/i }).click();
    await expect(page).toHaveURL(/\/confirm-email/);

    // A reload drops the in-memory hold; the pending email survives it.
    await page.reload();
    await expect(page.getByText(email)).toBeVisible();
    await page.getByLabel(/confirmation code/i).fill('123456');
    await page.getByRole('button', { name: /confirm email/i }).click();

    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText(/email confirmed/i)).toBeVisible();
    await expect(page.getByLabel(/email address/i)).toHaveValue(email);

    await page.getByLabel(/password/i).fill(password);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/onboarding/);
  });

  test('wrong confirmation code shows an error and stays on confirm', async ({ page }) => {
    const email = `bad-code-${Date.now()}@example.com`;
    const password = 'Password1234';

    await page.goto('/register');
    await page.getByLabel(/full name/i).fill('Bad Code User');
    await page.getByLabel(/email/i).fill(email);
    // One password field: the form no longer asks for it twice.
    await page.locator('input[autocomplete="new-password"]').fill(password);
    await page.getByRole('button', { name: /create account/i }).click();

    await expect(page).toHaveURL(/\/confirm-email/);
    await page.getByLabel(/confirmation code/i).fill('000000');
    await page.getByRole('button', { name: /confirm email/i }).click();

    await expect(page.getByRole('alert')).toContainText(/invalid confirmation code/i);
    await expect(page).toHaveURL(/\/confirm-email/);
  });

  test('confirm-email without pending state offers confirmation recovery', async ({ page }) => {
    await page.goto('/confirm-email');

    await expect(page.getByRole('heading', { name: /continue email confirmation/i })).toBeVisible();
    await expect(page.getByLabel(/email address/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /send confirmation code/i })).toBeEnabled();
  });
});
