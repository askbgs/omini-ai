import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { newEmail, register } from './helpers';

test.describe.configure({ mode: 'serial' });
const email = newEmail('tea'), SHOP = 'http://www.tea-shop.example';
const sql = (q: string) => execFileSync('psql', [process.env.DATABASE_URL!, '-qAtc', q]).toString().trim();
let page: Page, url = '', script = '';
const problems: string[] = [];
const watch = (p: Page) => { p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && /Content Security|hydrat|MISSING/i.test(m.text())) problems.push(m.text()); }); return p; };
/** A stranger with a browser of their own. */
const stranger = async (browser: Browser, options: Parameters<Browser['newContext']>[0] = {}) => watch(await (await browser.newContext(options)).newPage());
/** A website that has nothing to do with us, with the one line in it. */
const shop = async (p: Page, address = SHOP) => { await p.route(`${new URL(address).origin}/**`, (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Tea</title><body><h1>Tea shop</h1>${script}</body></html>` })); await p.goto(address); };
const clean = async (p: Page) => { await p.waitForTimeout(500); /* dialogs fade in */ const { violations } = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze(); expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(' ')} ${n.any[0]?.message ?? ''}`).join(' | ')}`)).toEqual([]); };

test.beforeAll(async ({ browser }) => {
  page = await stranger(browser);
  await register(page, 'Tea Shop', email);
  sql('UPDATE credit_wallets SET plan_balance = 0, balance = 500000');
});
test.afterAll(() => page.close());

test('open an agent to customers', async () => {
  await page.goto('/agents/new');
  await page.getByLabel('Name', { exact: true }).fill('Nila');
  await page.getByLabel('Instructions').fill('You sell tea in Trincomalee.');
  await page.getByRole('button', { name: 'Create agent' }).click();
  await page.getByRole('link', { name: 'Share with customers' }).click();
  await expect(page.getByText('For visitors all tools are off.')).toBeVisible();
  await expect(page.getByText('Your colleagues will see this agent too.')).toBeVisible();
  await page.getByRole('button', { name: 'Open to customers' }).click();
  await expect(page.getByRole('img', { name: 'QR code that opens the chat' })).toBeVisible();
  url = (await page.getByText(/^http:\/\/localhost:3000\/a\/[\w-]{16}$/).textContent())!;
  script = (await page.getByText(/^<script/).textContent())!;
  await page.getByLabel('First message').fill('Welcome to the tea shop!');
  await page.getByLabel('Questions to tap').fill('What does green tea cost?');
  await page.getByLabel('Credits a day, at most').fill('3');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Check this value.')).toBeVisible();
  await page.getByLabel('Credits a day, at most').fill('200');
  await page.getByLabel('Colour').fill('#0a5c36');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.frameLocator('iframe').getByText('Welcome to the tea shop!')).toBeVisible();
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save QR code' }).click();
  expect((await saving).suggestedFilename()).toBe('Nila QR.png');
  await clean(page);
});

test('a customer asks by link, comes back later, and leaves a number', async ({ browser }) => {
  const p = await stranger(browser);
  await p.goto(url);
  await expect(p).toHaveTitle('Nila, Tea Shop');
  await p.getByRole('button', { name: 'What does green tea cost?' }).click();
  await expect(p.getByRole('log').getByText('You asked: What does green tea cost?')).toBeVisible();
  await p.getByLabel('Write a message').fill('And black tea?');
  await p.keyboard.press('Enter');
  await expect(p.getByRole('log').getByText('You asked: And black tea?')).toBeVisible();
  await p.reload();
  await expect(p.getByRole('log').getByText('You asked: And black tea?')).toBeVisible();
  await p.getByLabel('Write a message').fill('[person] please');
  await p.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(p.getByRole('form', { name: 'Ask for a call back' })).toBeVisible();
  await clean(p);
  await p.getByLabel('Name').fill('Kumar'); await p.getByLabel('Phone or email').fill('soon');
  await p.getByRole('button', { name: 'Send my number' }).click();
  await expect(p.getByText('Enter a phone number or an email address.')).toBeVisible();
  await p.getByLabel('Phone or email').fill('077 123 4567');
  await p.getByRole('button', { name: 'Send my number' }).click();
  await expect(p.getByText('Thank you. Tea Shop has your number')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the shop sees the conversation and calls back', async () => {
  await page.goto('/agents');
  await expect(page.getByLabel('Customers can talk to it')).toBeVisible();
  await page.getByRole('link', { name: /Nila/ }).click();
  await page.getByRole('link', { name: 'Share with customers' }).click();
  await page.getByRole('button', { name: /^Conversations/ }).click();
  await page.getByRole('button', { name: 'Waiting for you', exact: true }).click();
  await page.getByRole('button', { name: /^Kumar/ }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: '077 123 4567' })).toHaveAttribute('href', 'tel:0771234567');
  await expect(page.getByRole('dialog').getByRole('listitem').filter({ hasText: 'Visitor And black tea?' })).toBeVisible();
  await clean(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Mark as done' }).click();
  await expect(page.getByText('Nobody is waiting.')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the chat on the website of the shop', async ({ browser }) => {
  const p = await stranger(browser);
  await shop(p);
  await expect(p.locator('iframe')).toHaveCount(0); // nothing is loaded before somebody asks for it
  await p.getByRole('button', { name: 'Chat with Nila' }).click();
  const chat = p.frameLocator('iframe');
  await chat.getByLabel('Write a message').fill('Hello from the shop');
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(chat.getByText('You asked: Hello from the shop')).toBeVisible();
  await chat.getByRole('button', { name: 'Close the chat' }).click();
  await expect(p.locator('iframe')).toBeHidden();
  await expect(p.getByRole('button', { name: 'Chat with Nila' })).toBeFocused();
  expect(sql("SELECT source FROM visitor_chats ORDER BY created_at DESC LIMIT 1")).toBe('www.tea-shop.example');
  // On a phone it fills the screen.
  const phone = await stranger(browser, { viewport: { width: 390, height: 700 }, isMobile: true, hasTouch: true });
  await shop(phone);
  await phone.getByRole('button', { name: 'Chat with Nila' }).click();
  await expect(phone.frameLocator('iframe').getByText('Welcome to the tea shop!')).toBeVisible();
  expect(await phone.locator('iframe').boundingBox()).toMatchObject({ x: 0, y: 0, width: 390 });
  expect(problems).toEqual([]);
});

test('only the named websites may show it, and nothing else of ours may be framed', async ({ browser, request }) => {
  const headers = async (path: string) => (await request.get(path)).headers();
  expect((await headers(url))['content-security-policy']).toContain('frame-ancestors *');
  expect((await headers(url))['x-frame-options']).toBeUndefined();
  for (const path of ['/login', '/home', '/agents']) { const h = await headers(path); expect(h['x-frame-options']).toBe('DENY'); expect(h['content-security-policy']).toContain("frame-ancestors 'none'"); }
  await page.goto('/agents'); await page.getByRole('link', { name: /Nila/ }).click(); await page.getByRole('link', { name: 'Share with customers' }).click();
  await page.getByLabel('Websites that may show the chat').fill('https://tea-shop.example/');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByLabel('Websites that may show the chat')).toHaveValue('tea-shop.example');
  await expect.poll(async () => (await headers(url))['content-security-policy']).toContain("frame-ancestors 'self' https://tea-shop.example https://*.tea-shop.example");
  const p = await stranger(browser);
  await shop(p, 'http://copycat.example/');
  await p.waitForTimeout(500);
  await expect(p.getByRole('button', { name: 'Chat with Nila' })).toHaveCount(0);
});

test('fits a phone in every language, and disappears when it is closed', async ({ browser }) => {
  for (const [locale, hello] of [['en', 'Write a message'], ['ta', 'செய்தி எழுதுங்கள்'], ['si', 'පණිවිඩයක් ලියන්න']] as const) {
    const p = await stranger(browser, { viewport: { width: 360, height: 640 }, locale });
    await p.goto(url);
    await expect(p.getByLabel(hello)).toBeVisible();
    expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.context().addCookies([{ name: 'locale', value: locale, url: 'http://localhost:3000' }]);
    await page.setViewportSize({ width: 360, height: 640 });
    await page.reload(); await page.getByRole('heading', { level: 1 }).waitFor(); await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
  await page.context().addCookies([{ name: 'locale', value: 'en', url: 'http://localhost:3000' }]);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.reload();
  await page.getByRole('button', { name: 'Stop sharing' }).click();
  await expect(page.getByText('Closed. Link and website chat do not work now.')).toBeVisible();
  const p = await stranger(browser);
  await p.goto(url);
  await expect(p.getByRole('heading', { name: 'This chat is not available' })).toBeVisible();
  expect(problems).toEqual([]);
});
