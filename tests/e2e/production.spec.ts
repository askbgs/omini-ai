import { execFileSync } from 'node:child_process';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { newEmail, register } from './helpers';

const sql = (q: string) => execFileSync('psql', [process.env.DATABASE_URL!, '-qAtc', q]).toString().trim();
let page: Page;
test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  const email = newEmail('watcher');
  await register(page, 'Kavi Watcher', email);
  sql(`UPDATE users SET platform_role = 'ADMIN', email_verified_at = now() WHERE email = '${email}'`);
});

test('an error in a browser reaches the administrators, cleaned, and can be marked as solved', async () => {
  await page.goto('/chat');
  await page.waitForLoadState('networkidle'); // the page has to be awake
  const told = page.waitForResponse((r) => r.url().endsWith('/client-errors') && r.status() === 204);
  await page.evaluate(() => { setTimeout(() => { throw new TypeError('The order of nila@example.lk has no total'); }, 0); });
  await told;
  await page.waitForTimeout(5500); // written every five seconds
  await page.goto('/admin/errors');
  const row = page.getByRole('listitem').filter({ hasText: 'The order of [email] has no total' });
  await expect(row).toBeVisible();
  await row.locator('summary').click();
  await expect(row.getByText('/chat', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Mark as solved' }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Solved' }).click();
  await expect(row).toBeVisible();
});

test('health: figures, trouble in words, and the last backup', async () => {
  await page.goto('/admin/health');
  await expect(page.getByText('Everything works.')).toBeVisible();
  await expect(page.getByText(/tables, .* MB, encrypted and read back\./)).toBeVisible({ timeout: 20_000 });
  sql(`INSERT INTO incidents (what, detail) VALUES ('queues', '{"names":"email, media","count":2}')`);
  await page.reload();
  await expect(page.getByText('Background work stands still: Emails, Images and videos')).toBeVisible();
  await page.goto('/admin');
  await expect(page.getByRole('link', { name: /Trouble that OmniAI noticed/ })).toBeVisible();
  sql('DELETE FROM incidents');
});

test('strangers get no answer to made-up calls, and a watch from outside gets a plain one', async ({ request }) => {
  expect((await request.post('/login', { headers: { 'next-action': '8a067981' }, data: 'x' })).status()).toBe(404);
  const res = await request.get('/api/v1/status');
  expect([res.status(), await res.json()]).toEqual([200, { status: 'ok' }]);
});

const PAGES = ['/', '/chat', '/agents', '/images', '/videos', '/creations', '/whatsapp', '/workflows', '/assistant', '/assistant/plan', '/knowledge', '/integrations', '/billing', '/billing/plans', '/settings', '/settings/security', '/settings/members', '/settings/roles', '/settings/activity', '/help',
  '/admin', '/admin/health', '/admin/errors', '/admin/users', '/admin/workspaces', '/admin/support', '/admin/billing', '/admin/payments', '/admin/usage', '/admin/jobs', '/admin/audit', '/admin/system', '/admin/ai', '/admin/gateways', '/admin/email', '/admin/google', '/admin/microsoft'];
for (const theme of ['dark', 'light']) test(`every page can be used with a screen reader and read by weak eyes (${theme})`, async ({ browser }) => {
  test.setTimeout(240_000);
  const found: string[] = [], check = async (p: Page, path: string) => {
    await p.goto(path);
    await p.getByRole('heading', { level: 1 }).first().waitFor();
    await p.waitForLoadState('networkidle');
    const { violations } = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    // The bars of a chart are narrow, but every figure is in the table under it as well (WCAG 2.5.8 allows that).
    for (const v of violations.map((x) => (x.id === 'target-size' ? { ...x, nodes: x.nodes.filter((n) => !/<button[^>]*aria-label="[^"]*: [^"]*"[^>]*items-end/.test(n.html)) } : x)).filter((x) => x.nodes.length)) found.push(`${path}: ${v.id} (${v.impact}) ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${n.any[0]?.message ?? ''}`).join(' | ')}`);
  };
  await page.context().addCookies([{ name: 'theme', value: theme, url: 'http://localhost:3000' }]);
  for (const path of PAGES) await check(page, path);
  const stranger = await (await browser.newContext()).newPage();
  await stranger.context().addCookies([{ name: 'theme', value: theme, url: 'http://localhost:3000' }]);
  for (const path of ['/', '/ta', '/si', '/pricing', '/login', '/register', '/forgot-password']) await check(stranger, path);
  expect(found).toEqual([]);
});
