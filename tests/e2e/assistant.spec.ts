import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { newEmail, register } from './helpers';

// A pretended microphone that plays a real voice, so that speaking is tested from the browser to the words.
test.use({ launchOptions: { executablePath: process.env.CHROME_PATH, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${resolve('tests/files/speech.wav')}`] } });
test.describe.configure({ mode: 'serial' });
let page: Page;
const email = newEmail('nila');
const sql = (q: string) => execFileSync('psql', [process.env.DATABASE_URL!, '-qAtc', q]).toString().trim();
const box = () => page.getByLabel('Write or speak', { exact: true });
const say = async (text: string) => { await box().fill(text); await box().press('Enter'); };
const day = (n: number) => new Date(Date.now() + n * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ permissions: ['microphone'], locale: 'en-US', timezoneId: 'Asia/Colombo' });
  await register(page, 'Nila', email);
  sql('UPDATE credit_wallets SET plan_balance = 0, balance = 500000');
  sql(`UPDATE users SET platform_role = 'ADMIN' WHERE email = '${email}'`);
});
test.afterAll(() => page.close());

test('speak, and let the assistant add a task and remember something', async () => {
  await page.getByRole('link', { name: 'Personal Assistant' }).click();
  await expect(page.getByRole('heading', { name: 'Hello, Nila' })).toBeVisible();
  await page.getByRole('button', { name: 'Speak', exact: true }).click();
  await expect(page.getByRole('timer')).toHaveText(/0:0[4-6]/);
  await page.getByRole('button', { name: 'Stop and use what I said' }).click();
  await expect(box()).toHaveValue(/fellow Americans/, { timeout: 15_000 });

  await say(`<<add_task {"title":"Order tea cups","due":"${day(0)}","priority":"HIGH"}>><<remember {"kind":"PREFERENCE","fact":"Likes short answers"}>>`);
  const card = page.getByRole('alert').filter({ hasText: 'May I do this?' });
  await expect(card).toContainText('Remember this about you?');
  await expect(card).toContainText('Likes short answers');
  await expect(box()).toHaveAttribute('placeholder', 'Answer the question above first');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText(/credits, \d+ s/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read aloud' })).toBeVisible();

  await page.getByRole('button', { name: 'Keep a note of this conversation' }).click();
  const note = page.getByRole('dialog');
  await expect(note.getByLabel('Your assistant will remember this')).not.toHaveValue('');
  await note.getByLabel('Your assistant will remember this').fill('We talked about tea cups.');
  await note.getByRole('button', { name: 'Remember this' }).click();
  await expect(note).toBeHidden();
});

test('speak in the chat as well', async () => {
  await page.goto('/chat');
  const message = page.getByRole('textbox', { name: 'Message', exact: true });
  await message.fill('Translate this:');
  await page.getByRole('button', { name: 'Speak', exact: true }).click();
  await expect(page.getByRole('timer')).toHaveText(/0:0[4-6]/);
  await page.getByRole('button', { name: 'Stop and use what I said' }).click();
  await expect(message).toHaveValue(/^Translate this: .*fellow Americans/, { timeout: 15_000 });
  await expect(message).toBeFocused();
  await page.goto('/assistant');
});

test('see, change and forget what is remembered', async () => {
  await page.getByRole('link', { name: 'Memory', exact: true }).click();
  await expect(page.getByText('We talked about tea cups.')).toBeVisible();
  await page.getByRole('button', { name: 'Change: Likes short answers' }).click();
  await page.getByLabel('What should your assistant remember?').fill('Likes very short answers');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Likes very short answers')).toBeVisible();
  await page.getByRole('button', { name: 'Forget: We talked about tea cups.' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Forget' }).click();
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await expect(page.getByText('We talked about tea cups.')).toBeHidden();
  await page.reload();
  await expect(page.getByText('Likes very short answers')).toBeVisible();
});

test('plan the day with tasks and reminders', async () => {
  test.setTimeout(110_000); // the clock looks once a minute
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await expect(page.getByText('Order tea cups')).toBeVisible();
  await page.getByLabel('What needs doing?').fill('Pay the rent');
  await page.getByLabel('Due on').fill(day(3));
  await page.getByRole('button', { name: 'Add task' }).click();
  await expect(page.getByRole('heading', { name: 'Later' })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Finished: Order tea cups' }).click();
  await expect(page.getByText('Order tea cups')).toBeHidden();
  await page.getByRole('button', { name: 'Show finished' }).click();
  await expect(page.getByText('Order tea cups')).toBeVisible();
  await page.getByRole('button', { name: 'Show open' }).click();

  await page.getByRole('button', { name: 'Reminder', exact: true }).click();
  await page.getByLabel('Remind me of').fill('Call the landlord');
  await page.getByLabel('When').fill(`${day(1)}T10:30`);
  await page.getByLabel('Repeat').selectOption('WEEKLY');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /10:30.*Call the landlord.*Every week/ })).toBeVisible();
  // It rings: the next look at the clock finds it due.
  sql(`UPDATE reminders SET remind_at = now() - interval '1 minute' WHERE text = 'Call the landlord'`);
  await expect(async () => { expect(sql(`SELECT count(*) FROM notifications WHERE type = 'assistant.reminder'`)).toBe('1'); }).toPass({ timeout: 70_000 });
  await page.getByRole('button', { name: /^Notifications/ }).click();
  await expect(page.getByText('Reminder: Call the landlord')).toBeVisible();
  await page.keyboard.press('Escape');
});

test('connect a calendar and a mailbox, and approve what goes out', async () => {
  await page.getByRole('navigation', { name: 'Personal Assistant' }).getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'Set up Google' }).first().click();
  await page.getByLabel('Client ID').fill('1-a.apps.googleusercontent.com');
  await page.getByLabel('Client secret').fill('google-secret-123');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('link', { name: 'Microsoft' }).click();
  await page.getByLabel('Application (client) ID').fill('nonsense');
  await page.getByLabel('Client secret (value)').fill('microsoft-secret-1');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('This looks like')).toBeVisible();
  await page.getByLabel('Application (client) ID').fill('11111111-2222-3333-4444-555555555555');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('A secret is saved')).toBeVisible();

  await page.goto('/assistant/settings');
  await page.getByRole('button', { name: 'Connect Google Calendar' }).click();
  await expect(page.getByText('shop@gmail.com')).toBeVisible();
  await page.getByRole('button', { name: 'Connect Gmail' }).click();
  await expect(page.getByText('shop@gmail.com')).toHaveCount(2);
  await page.getByRole('button', { name: 'Add a calendar link' }).click();
  await page.getByLabel('Your name for it').fill('School');
  await page.getByLabel('Address', { exact: true }).fill('http://localhost:4555/calendar.ics');
  await page.getByRole('dialog').getByRole('button', { name: 'Add a calendar link' }).click();
  await expect(page.getByText('Read only, from localhost:4555')).toBeVisible();

  await page.getByRole('link', { name: 'Talk' }).click();
  await say(`<<create_event {"title":"Dentist","starts":"${day(2)}T15:00","location":"Trincomalee"}>>`);
  const card = page.getByRole('alert').filter({ hasText: 'May I do this?' });
  await expect(card).toContainText(`${day(2)} 15:00 – 16:00`);
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card).toBeHidden();
  await expect(page.getByText(/credits, \d+ s/)).toBeVisible();
  await say('<<search_mail {}>><<send_mail {"to":"kumar@stores.lk","subject":"Re: Delivery","body":"Friday is fine.","answers":"m1"}>>');
  await expect(card).toContainText('Send this mail in your name?');
  await expect(card).toContainText('kumar@stores.lk');
  await card.getByRole('button', { name: 'Decline' }).click();
  await expect(page.getByText('Declined')).toBeVisible();

  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await page.getByRole('button', { name: /15:00.*Dentist/ }).click();
  await page.getByLabel('Starts').fill(`${day(2)}T16:00`);
  await page.getByLabel('Ends').fill(`${day(2)}T17:00`);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /16:00.*Dentist.*16:00–17:00/ })).toBeVisible();
});

test('schedule a task and read its result', async () => {
  await page.getByRole('link', { name: 'Scheduled tasks' }).click();
  await page.getByRole('button', { name: /^My day/ }).click();
  await page.getByLabel('Time').fill('06:45');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Every day at 06:45')).toBeVisible();
  await page.getByRole('button', { name: 'Do it now' }).click();
  const result = page.locator('a[href*="thread="]');
  await expect(result).toContainText('credits', { timeout: 15_000 });
  await result.click();
  await expect(page.getByText('You said:')).toBeVisible();
  await page.getByRole('link', { name: 'Scheduled tasks' }).click();
  await page.getByRole('switch', { name: 'My day switched on' }).click();
  await expect(page.getByText('Switched off')).toBeVisible();
});

test('give it a document to read', async () => {
  await page.getByRole('link', { name: 'Talk' }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'lease.txt', mimeType: 'text/plain', buffer: Buffer.from('The lease ends on 30 June 2027.') });
  await expect(page.getByRole('button', { name: /Remove.*lease\.txt/ })).toBeVisible();
  await say('<<read_document {"document":"lease.txt"}>>');
  await expect(page.getByText(/The lease ends on 30 June 2027/).last()).toBeVisible();
});

for (const width of [375, 1280]) {
  test(`every assistant page fits at ${width} pixels in all languages`, async () => {
    await page.setViewportSize({ width, height: 800 });
    for (const locale of ['en', 'ta', 'si']) {
      await page.context().addCookies([{ name: 'locale', value: locale, url: page.url() }]);
      for (const path of ['/assistant', '/assistant/plan', '/assistant/routines', '/assistant/memory', '/assistant/settings', '/admin/microsoft', '/admin/ai']) {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} in ${locale}`).toBeLessThanOrEqual(0);
      }
    }
    await page.context().addCookies([{ name: 'locale', value: 'en', url: page.url() }]);
  });
}
