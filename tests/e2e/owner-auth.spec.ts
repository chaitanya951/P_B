import { expect, test } from '@playwright/test';
import { credentials, headers, origin, storageUrl } from './helpers';

type Mail = { ID: string; Subject: string; To: { Address: string }[] };

test('owner verifies email and resets password through delivered links', async ({ page, playwright }) => {
  const email = 'printbridge-auth-' + crypto.randomUUID() + '@example.com';
  const mailbox = await playwright.request.newContext({ baseURL: process.env.PRINTBRIDGE_TEST_MAILPIT_URL || new URL(storageUrl).origin.replace(/:\d+$/, ':' + (Number(new URL(storageUrl).port) + 3)) });
  await page.goto('/owner/register');
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await page.getByLabel('Your name').fill('Mailpit Owner');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: false }).fill(credentials);
  await page.getByRole('button', { name: 'Create account', exact: true }).click({ timeout: 35_000 });
  await expect(page.getByRole('status')).toHaveText('Check your inbox to verify your email.');
  const login = () => page.request.post('/api/auth', {
    headers, data: { action: 'login', email, password: credentials }
  });
  expect((await login()).status()).toBe(401);

  async function link(subject: string) {
    let id = '';
    await expect.poll(async () => {
      const response = await mailbox.get('/api/v1/search?query=' + encodeURIComponent('to:' + email));
      const { messages } = await response.json() as { messages: Mail[] };
      id = messages?.find((mail) => mail.Subject === subject && mail.To.some((person) => person.Address === email))?.ID || '';
      return id;
    }, { timeout: 15_000 }).not.toEqual('');
    const mail = await (await mailbox.get('/api/v1/message/' + id)).json() as { HTML: string };
    const target = mail.HTML.match(/href="([^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
    expect(target).toBeTruthy();
    expect(new URL(target!).pathname).toBe('/auth/callback');
    return target!;
  }

  await page.goto(await link('Verify your PrintBridge email'));
  expect(new URL(page.url()).origin).toBe(origin);
  await expect(page.getByRole('heading', { name: 'Shop Dashboard' })).toBeVisible();
  const logout = await page.request.post('/api/auth', { headers, data: { action: 'logout' } });
  expect(logout.ok()).toBeTruthy();
  const forgot = await page.request.post('/api/auth', { headers, data: { action: 'forgot', email } });
  expect(forgot.ok(), await forgot.text()).toBeTruthy();
  await page.goto(await link('Reset your PrintBridge password'));
  await expect(page.getByRole('heading', { name: 'Set a new password' })).toBeVisible();
  const updated = 'BridgeNewPassword123';
  await page.getByLabel('Password', { exact: false }).fill(updated);
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page).toHaveURL(/\/owner\/login$/);
  expect((await login()).status()).toBe(401);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(updated);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click({ timeout: 35_000 });
  await expect(page.getByRole('heading', { name: 'Shop Dashboard' })).toBeVisible();
  await mailbox.dispose();
});

