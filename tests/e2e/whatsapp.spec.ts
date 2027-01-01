import { expect, test, type Cookie, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
// @ts-expect-error plain JavaScript, shared with the API tests
import { picture } from '../fake-media.mjs';
import { newEmail, register } from './helpers';

// Runs last and needs what chat.spec.ts set up. One account for all tests, because sign-ups are rate limited.
test.describe.configure({ mode: 'serial' });
const FAKE = process.env.FAKE_URL ?? 'http://localhost:4555';
const email = newEmail('shop');
let cookies: Cookie[] = [];
const problems: string[] = [];
/** A customer writes, through the same signed webhook that Meta uses. */
const customer = async (from: string, text: string, more: object = {}) => { expect((await fetch(`${FAKE}/customer`, { method: 'POST', body: JSON.stringify({ from, text, ...more }) })).status).toBe(200); };
const got = async (to: string) => ((await (await fetch(`${FAKE}/customer`)).json()) as { to: string; text?: { body: string }; type: string }[]).filter((m) => m.to === to).map((m) => m.text?.body ?? m.type);
const inbox = (page: Page) => page.getByRole('region', { name: 'Inbox' });
const thread = (page: Page, name: string) => page.getByRole('region', { name });

test.beforeEach(async ({ page }) => {
  problems.length = 0;
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && /Content Security|hydrat/i.test(m.text())) problems.push(m.text()); });
  if (cookies.length) await page.context().addCookies(cookies);
  else {
    await register(page, 'Trinco Tea Shop', email);
    cookies = await page.context().cookies();
    execFileSync('psql', [process.env.DATABASE_URL!, '-qc', `UPDATE credit_wallets SET plan_balance = 0, balance = 500000 WHERE organization_id IN (SELECT organization_id FROM organization_members m JOIN users u ON u.id = m.user_id WHERE u.email = '${email}')`]);
  }
});
test.afterEach(() => { expect(problems).toEqual([]); });

test('connect a number and let a shared agent answer', async ({ page }) => {
  await page.goto('/agents/new?template=support');
  await page.getByLabel('Name', { exact: true }).fill('Nila');
  await page.getByLabel(/Share with the workspace/).check();
  await page.getByRole('button', { name: 'Create agent' }).click();
  await expect(page.getByRole('textbox', { name: 'What should it do?' })).toBeVisible();

  await page.goto('/whatsapp');
  await page.getByRole('link', { name: 'Connect WhatsApp' }).click();
  await expect(page.getByRole('heading', { name: 'What to do at Meta first' })).toBeVisible();
  await page.getByLabel('Access token').fill('EAAG-wrong-token-000000000');
  await page.getByLabel('App secret').fill('too short');
  await page.getByRole('button', { name: 'Connect WhatsApp' }).click();
  await expect(page.getByText('The app secret has 32 letters and digits.')).toBeVisible();
  await page.getByLabel('App secret').fill('a'.repeat(32));
  await page.getByRole('button', { name: 'Connect WhatsApp' }).click();
  await expect(page.getByText('Meta does not accept this access token.')).toBeVisible();
  await page.getByLabel('Access token').fill('EAAG-good-token-000000000');
  await page.getByRole('button', { name: 'Connect WhatsApp' }).click();
  await expect(page.getByText('WhatsApp is connected')).toBeVisible();
  await expect(page.getByText('+94 77 123 4567, good quality at Meta')).toBeVisible();

  await page.getByLabel('Who answers?').selectOption({ label: 'Nila' });
  await page.getByLabel('Welcome message').fill('Welcome to Trinco Tea Shop!');
  await page.getByRole('checkbox', { name: /We have opening hours/ }).check();
  await page.getByLabel('Monday, closes').fill('08:00');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Closing must be after opening.')).toBeVisible();
  await page.getByLabel('Monday, closes').fill('18:00');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Who answers?')).toHaveValue(/.{36}/);
  await expect(page.getByLabel('Monday, closes')).toHaveValue('18:00');
});

test('the inbox: assistant, take over, files, hand back, close', async ({ page }) => {
  test.setTimeout(90_000);
  const kumar = '94771110001';
  await page.goto('/whatsapp');
  await customer(kumar, 'Do you have green tea?');
  await inbox(page).getByRole('button', { name: /^Kumar/ }).click({ timeout: 15_000 });
  const chat = thread(page, 'Kumar');
  await expect(chat.getByText('Welcome to Trinco Tea Shop!')).toBeVisible({ timeout: 15_000 });
  await expect(chat.locator('strong', { hasText: 'Thank you!' })).toBeVisible({ timeout: 15_000 });
  await expect(chat.getByText('The assistant is answering.')).toBeVisible();

  await customer(kumar, 'I want a [person] please');
  await expect(chat.getByText('I am passing you to a colleague')).toBeVisible({ timeout: 15_000 });
  await expect(chat.getByText('A person is answering.')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Needs a person', exact: true }).click();
  await expect(inbox(page).getByRole('button', { name: /^Kumar/ })).toBeVisible();
  await chat.getByLabel('Write a message').fill('Hello, this is *Ravi*.');
  await chat.getByLabel('Write a message').press('Enter');
  await expect(chat.locator('strong', { hasText: 'Ravi' })).toBeVisible();
  await expect(chat.getByLabel('Write a message')).toHaveValue('');
  await expect(inbox(page).getByRole('button', { name: /^Kumar/ })).toHaveCount(0, { timeout: 10_000 }); // nobody is waited for any more
  await page.getByRole('button', { name: 'Open', exact: true }).click();

  await page.locator('input[type=file]').setInputFiles({ name: 'menu.png', mimeType: 'image/png', buffer: picture(5, 200, 200) as Buffer });
  await chat.getByPlaceholder('Add a caption').fill('Our menu');
  await chat.getByRole('button', { name: 'Send' }).click();
  await expect(chat.getByText('Our menu')).toBeVisible();
  await expect.poll(() => chat.locator('img').last().evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await customer(kumar, '', { text: undefined, message: { type: 'image', image: { id: 'media-1', mime_type: 'image/png', caption: 'like this one' } } });
  await expect(chat.getByText('like this one')).toBeVisible({ timeout: 10_000 });
  expect((await got(kumar)).slice(-2)).toEqual(['Hello, this is *Ravi*.', 'image']);

  await chat.getByRole('button', { name: 'Hand back to the assistant' }).click();
  await expect(chat.getByText('The assistant is answering.')).toBeVisible();
  await customer(kumar, 'thanks, one more question');
  await expect(chat.getByText('You asked: thanks, one more question')).toBeVisible({ timeout: 15_000 });
  await customer(kumar, '', { text: undefined, message: { type: 'audio', audio: { id: 'voice-1', mime_type: 'audio/ogg; codecs=opus' } } });
  await expect(chat.getByText('Written down automatically. Some words may be wrong.')).toBeVisible({ timeout: 20_000 });
  await expect(chat.getByText(/^And so my fellow Americans/)).toBeVisible();
  await expect(chat.locator('audio')).toBeVisible();
  await expect(chat.getByText(/You asked: .*fellow Americans/)).toBeVisible({ timeout: 15_000 });
  await chat.getByRole('button', { name: 'Close' }).click();
  await expect(inbox(page).getByRole('button', { name: /^Kumar/ })).toHaveCount(0);
});

test('contacts, permission, templates and figures', async ({ page }) => {
  await page.goto('/whatsapp/contacts');
  await page.getByRole('button', { name: 'New contact' }).click();
  await page.getByLabel('WhatsApp number').fill('077 222 0002');
  await page.getByLabel('Name', { exact: true }).fill('Fathima');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Write to Fathima' }).click();
  await page.getByLabel('Blank 1').fill('Fathima');
  await page.getByLabel('Blank 2').fill('A-17');
  await expect(page.getByText('Hello Fathima, your order A-17 is ready to collect.')).toBeVisible();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Record first how this person agreed to get messages.')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: /^Fathima/ }).click();
  await page.getByRole('button', { name: 'Record permission' }).click();
  await page.getByLabel('How did they agree?').fill('Order form');
  await page.getByRole('button', { name: 'They agreed' }).click();
  await expect(page.getByText('Agreed to messages')).toBeVisible();
  await page.getByLabel('Tags').fill('vip, Uppuveli');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('+94772220002, Uppuveli, vip').or(page.getByText('+94772220002, vip, Uppuveli')).first()).toBeAttached();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Write to Fathima' }).click();
  await page.getByLabel('Blank 1').fill('Fathima');
  await page.getByLabel('Blank 2').fill('A-17');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await inbox(page).getByRole('button', { name: /^Fathima/ }).click();
  await expect(thread(page, 'Fathima').getByText('your order A-17 is ready')).toBeVisible();
  await expect(thread(page, 'Fathima').getByText(/more than 24 hours ago/)).toBeVisible(); // she has not written yet
  expect(await got('94772220002')).toEqual(['template']);

  await page.getByRole('link', { name: 'Templates' }).click();
  await expect(page.getByText('photo_offer')).toBeVisible();
  await page.getByRole('button', { name: 'New template' }).click();
  await page.getByLabel('Template name').fill('delivery_today');
  await page.getByLabel('Text', { exact: true }).fill('Dear {{1}}, we deliver today.');
  await page.getByRole('button', { name: 'Send to Meta for checking' }).click();
  await expect(page.getByText('Fill this in.')).toBeVisible();
  await page.getByLabel('Example for blank 1').fill('Nila');
  await page.getByRole('button', { name: 'Send to Meta for checking' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'delivery_today' }).getByText('Being checked')).toBeVisible();

  await page.getByRole('link', { name: 'Figures' }).click();
  await page.getByText('Show as a table').click();
  await expect(page.getByRole('row').nth(1)).toContainText(/5\d+$/); // four written messages and one spoken
  await expect(page.getByText('By the assistant')).toBeVisible();
});

test('the WhatsApp pages fit a phone, a tablet and a laptop in every language', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/whatsapp');
  await inbox(page).getByRole('button', { name: /^Fathima/ }).click();
  await expect(page).toHaveURL(/c=/);
  const chat = new URL(page.url()).pathname + new URL(page.url()).search;
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const locale of ['en', 'ta', 'si']) {
      await page.context().addCookies([{ name: 'locale', value: locale, url: page.url() }]);
      for (const path of ['/whatsapp', chat, '/whatsapp/contacts', '/whatsapp/templates', '/whatsapp/analytics', '/whatsapp/setup']) {
        await page.goto(path);
        await page.locator('main nav').waitFor();
        await page.waitForTimeout(350);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} at ${width} in ${locale}`).toBeLessThanOrEqual(0);
      }
    }
  }
});

test('disconnect', async ({ page }) => {
  await page.goto('/whatsapp/setup');
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByRole('heading', { name: 'What to do at Meta first' })).toBeVisible();
  expect((await fetch(`${FAKE}/customer`, { method: 'POST', body: JSON.stringify({ from: '94771110001', text: 'x' }) }).then((r) => r.status).catch(() => 0))).not.toBe(200);
});
