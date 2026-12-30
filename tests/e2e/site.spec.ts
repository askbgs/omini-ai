import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { newEmail, PASSWORD, register } from './helpers';

test.describe.configure({ mode: 'serial' });
const sql = (q: string) => execFileSync('psql', [process.env.DATABASE_URL!, '-qAtc', q]).toString().trim();
const meta = (page: Page, name: string) => page.locator(`head meta[property="${name}"], head meta[name="${name}"]`).last().getAttribute('content');
const problems: string[] = [];
test.beforeEach(({ page }) => {
  problems.length = 0;
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
});

test('visitors see what OmniAI does, in their language', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'One platform. Every AI.' })).toBeVisible();
  await expect(page.getByText('500 free credits every month.')).toBeVisible();
  await expect(page.getByRole('img', { name: /WhatsApp inbox/ })).toBeVisible();
  await page.getByRole('button', { name: 'Let routine work run by itself' }).click();
  await expect(page.getByRole('img', { name: /A workflow with joined steps/ })).toBeVisible();
  await expect(page.getByRole('img', { name: /WhatsApp inbox/ })).toBeHidden();
  await page.getByText('Do I need a card to begin?').click();
  await expect(page.getByText('You only need an email address.')).toBeVisible();

  await page.getByRole('banner').getByRole('link', { name: 'தமிழ்' }).click();
  await expect(page).toHaveURL(/\/ta$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ta');
  await page.getByRole('banner').getByRole('link', { name: 'இலவசமாகத் தொடங்கு' }).click();
  await expect(page.getByRole('heading', { name: 'உங்கள் கணக்கை உருவாக்குங்கள்' }).or(page.getByRole('heading', { level: 1 }))).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ta'); // the choice goes along
  await page.goto('/');
  await page.getByRole('banner').getByRole('link', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(problems).toEqual([]);
});

test('search engines and link previews get what they need, and nothing private', async ({ page, request }) => {
  for (const [path, lang, title] of [['/', 'en', /every AI/], ['/ta', 'ta', /எல்லா AI/], ['/si', 'si', /සියලු AI/], ['/pricing', 'en', /Prices/], ['/ta/pricing', 'ta', /விலைகள்/]] as const) {
    await page.context().clearCookies(); // the language of the last page would stay
    await page.goto(path);
    await expect(page).toHaveTitle(title);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    expect(await page.locator('link[rel=canonical]').getAttribute('href')).toBe(`http://localhost:3000${path === '/' ? '' : path}`);
    expect(await page.locator('link[rel=alternate][hreflang]').count()).toBe(4);
    expect(await meta(page, 'robots')).toBe('index, follow');
    const picture = await request.get((await meta(page, 'og:image'))!);
    expect(picture.headers()['content-type']).toBe('image/png');
    expect((await picture.body()).length).toBeLessThan(300_000); // WhatsApp shows no bigger ones
  }
  await page.context().clearCookies();
  await page.goto('/login');
  expect(await meta(page, 'robots')).toBe('noindex');
  expect(await meta(page, 'og:image')).toContain('/_next/static/media/en.');
  expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap: http://localhost:3000/sitemap.xml');
  expect(await (await request.get('/google0c44968263478c4a.html')).text()).toBe('google-site-verification: google0c44968263478c4a.html');
  const map = await (await request.get('/sitemap.xml')).text();
  for (const p of ['/', '/ta', '/si/pricing', '/privacy']) expect(map).toContain(`<loc>http://localhost:3000${p}</loc>`);
  // Nobody outside can choose the language or the page through our own header.
  expect(await (await request.get('/login', { headers: { 'x-locale': 'si', 'x-site': '/home' } })).text()).toContain('<html lang="en"');
});

test('prices, before and after they are set', async ({ page }) => {
  await page.goto('/pricing');
  await expect(page.getByText('Price follows soon')).toHaveCount(3);
  await expect(page.getByText('Paid plans cannot be bought in this currency yet.')).toBeVisible();
  sql("UPDATE plans SET price_lkr_cents = 249000, price_usd_cents = 900 WHERE key = 'STARTER'");
  await page.reload();
  await expect(page.getByRole('button', { name: 'Rupees' })).toBeVisible();
  await page.getByRole('button', { name: 'US dollars' }).click();
  await expect(page.getByText(/\$\s?9\b/)).toBeVisible();
  await page.getByRole('button', { name: 'Rupees' }).click();
  await expect(page.getByText(/2,490/)).toBeVisible();
  // A price is no promise that paying works already.
  await expect(page.getByRole('link', { name: 'Choose Starter' })).toHaveCount(0);
  sql("UPDATE plans SET price_lkr_cents = NULL, price_usd_cents = NULL WHERE key = 'STARTER'");
  expect(problems).toEqual([]);
});

test('sign in with Google: switched on by an administrator, used without a password', async ({ page, browser }) => {
  const guest = async () => (await browser.newContext()).newPage();
  let g = await guest();
  await g.goto('/login');
  await expect(g.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(g.getByRole('link', { name: 'Continue with Google' })).toHaveCount(0);

  const email = newEmail('boss');
  await register(page, 'Boss', email);
  sql(`UPDATE users SET platform_role = 'ADMIN' WHERE email = '${email}'`);
  await page.goto('/admin/google');
  await expect(page.getByText('Save the keys above first.')).toBeVisible();
  await expect(page.getByText('http://localhost:3000/api/v1/auth/google/callback')).toBeVisible();
  await page.getByLabel('Client ID').fill('1-a.apps.googleusercontent.com'); await page.getByLabel('Client secret').fill('google-secret-123');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByText('People can sign in with Google')).toBeVisible();

  await g.goto('/register?next=/settings/security');
  await g.getByRole('link', { name: 'Continue with Google' }).click();
  await expect(g).toHaveURL(/\/settings\/security$/);
  await g.getByRole('button', { name: 'Delete my account' }).click();
  await expect(g.getByRole('dialog').getByText('You sign in with Google and have no password here.')).toBeVisible();
  await g.getByRole('dialog').getByLabel('New password').fill(PASSWORD);
  await g.getByRole('dialog').getByRole('button', { name: 'Set a password' }).click();
  await expect(g.getByRole('dialog').getByLabel('Password', { exact: true })).toBeVisible();
  await g.goto('/');
  await expect(g.getByRole('heading', { name: 'Welcome, Nimal Perera' })).toBeVisible();

  // The same Google account again, in another browser. Then with a code on top.
  g = await guest();
  await g.goto('/login');
  await g.getByRole('link', { name: 'Continue with Google' }).click();
  await expect(g.getByRole('heading', { name: 'Welcome, Nimal Perera' })).toBeVisible();
  sql("UPDATE users SET totp_enabled_at = now(), totp_secret = 'x' WHERE email = 'nimal@gmail.com'");
  g = await guest();
  await g.goto('/login');
  await g.getByRole('link', { name: 'Continue with Google' }).click();
  await expect(g.locator('input[autocomplete=one-time-code]')).toBeVisible();
  expect(new URL(g.url()).hash).toBe('');
  await g.goto('/login?problem=GOOGLE_PASSWORD');
  await expect(g.getByText('There is already an account with this address.')).toBeVisible();
  await g.goto('/login?problem=%3Cscript%3E');
  await expect(g.getByText('Signing in with Google did not work.')).toBeVisible();
});
