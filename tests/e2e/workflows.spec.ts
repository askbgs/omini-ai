import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { newEmail, register } from './helpers';

test.describe.configure({ mode: 'serial' });
let page: Page;
const email = newEmail('flows');
const sql = (q: string) => execFileSync('psql', [process.env.DATABASE_URL!, '-qAtc', q]).toString().trim();
const outside = async () => (await (await fetch('http://localhost:4555/outside')).json()) as { google: { rows: unknown[][] }; telegram: { sent: { text: string }[] } };
const canvas = () => page.locator('.react-flow');
const box = (name: string | RegExp) => canvas().locator('.react-flow__node').filter({ hasText: name });
const panel = () => page.locator('aside').filter({ has: page.getByRole('button', { name: 'Close settings' }) });
const fit = async () => { await page.locator('.react-flow__controls-fitview').click(); await page.waitForTimeout(400); };
const saved = () => expect(page.getByRole('status').filter({ hasText: /^(On|Off|Draft)/ })).toContainText(/Saved|not published/);

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await register(page, 'Harbour Shop', email);
  sql('UPDATE credit_wallets SET plan_balance = 0, balance = 500000');
  sql(`UPDATE users SET platform_role = 'ADMIN' WHERE email = '${email}'`);
});
test.afterAll(() => page.close());

test('build a workflow from nothing, find out what is missing, test it and publish it', async () => {
  await page.getByRole('link', { name: 'Workflows' }).click();
  await page.getByRole('button', { name: /^Empty workflow/ }).click();
  await page.getByRole('button', { name: 'Choose the start' }).click();
  await page.getByRole('button', { name: /^By hand/ }).click();
  await panel().getByRole('button', { name: 'Add a question' }).click();
  await panel().getByLabel('Question').fill('Customer');
  await canvas().getByRole('button', { name: 'Add a step after By hand' }).click();
  await page.getByLabel('Find a step').fill('write');
  await page.getByRole('dialog').getByRole('button', { name: /^Write text/ }).click();
  await panel().getByLabel('What should be written?').fill('Greet ');
  await panel().getByRole('button', { name: 'Insert data' }).first().click();
  await page.getByRole('menuitem', { name: 'Customer' }).click();
  await expect(panel().getByLabel('What should be written?')).toHaveValue('Greet {{trigger.customer}}');
  await canvas().getByRole('button', { name: 'Add a step after Write text' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Notify the team/ }).click();
  await saved();

  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Still missing' })).toContainText('Notify the team');
  await expect(panel()).toContainText('Text: Fill this in.');
  await panel().getByRole('button', { name: 'Insert data' }).click();
  await page.getByRole('menuitem', { name: 'Text' }).click();

  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await page.getByRole('dialog').getByLabel(/Customer/).fill('Kumar');
  await page.getByRole('dialog').getByRole('button', { name: 'Test', exact: true }).click();
  const run = page.getByRole('region', { name: 'Test run' });
  await expect(run.getByText('Done').first()).toBeVisible({ timeout: 15_000 });
  await run.getByText('Show data').last().click();
  await expect(run).toContainText('Written: Greet Kumar');
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Published. The workflow is on.')).toBeVisible();
  await page.getByRole('button', { name: /Notifications/ }).click();
  await expect(page.getByRole('menu')).toContainText('My workflow: Written: Greet Kumar');
  await page.keyboard.press('Escape');
});

test('undo, remove, copy, reload, save as a file and open it again', async () => {
  await fit();
  await box('Write text').click();
  await panel().getByText('Name and errors').click();
  await panel().getByLabel('Your own name for this step').fill('Greeting');
  await expect(box('Greeting')).toBeVisible();
  await panel().getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(canvas().locator('.react-flow__node')).toHaveCount(2);
  await expect(canvas().locator('.react-flow__edge')).toHaveCount(1); // the chain closes again
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(box('Greeting')).toBeVisible();
  await expect(canvas().locator('.react-flow__edge')).toHaveCount(2);
  await fit();
  await box('Greeting').click();
  await panel().getByRole('button', { name: 'Copy' }).click();
  await expect(box('Greeting')).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo' }).click();
  await saved();
  await page.reload();
  await expect(box('Greeting')).toHaveCount(1);
  await expect(page.getByRole('status').filter({ hasText: 'Changes not published' })).toBeVisible();
  await page.getByRole('button', { name: 'More actions' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Save as file' }).click()]);
  const file = await readFile((await download.path())!);
  await page.getByRole('link', { name: 'Back to all workflows' }).click();
  await page.getByRole('button', { name: 'New workflow' }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(page.getByText('This file does not contain a workflow.')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({ name: 'flow.json', mimeType: 'application/json', buffer: file });
  await expect(box('Greeting')).toBeVisible();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/workflows$/);
  await expect(page.getByRole('link', { name: 'My workflow' })).toHaveCount(1); // the copy is gone, the first one stays
});

test('dragging a step in, drawing a line and moving a box', async () => {
  await page.getByRole('link', { name: 'My workflow' }).click();
  await box('By hand').waitFor();
  await fit();
  const before = await box('Notify the team').boundingBox();
  await page.mouse.move(before!.x + 100, before!.y + 25); await page.mouse.down(); await page.mouse.move(before!.x + 160, before!.y + 145, { steps: 8 }); await page.mouse.up();
  await expect(async () => expect((await box('Notify the team').boundingBox())!.y - before!.y).toBeGreaterThan(60)).toPass();
  await page.getByRole('button', { name: 'Add step' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Wait/ }).click();
  await panel().getByRole('button', { name: 'Close settings' }).click();
  await fit();
  // Its line is drawn by hand after the ready-made one is taken away.
  await canvas().locator('.react-flow__edge').last().click({ force: true });
  await page.getByRole('button', { name: 'Remove line' }).click();
  await expect(canvas().locator('.react-flow__edge')).toHaveCount(2);
  const from = await box('Notify the team').locator('.source').boundingBox(), to = await box('Wait').locator('.target').boundingBox();
  await page.mouse.move(from!.x + 7, from!.y + 7); await page.mouse.down(); await page.mouse.move(to!.x + 7, to!.y + 7, { steps: 10 }); await page.mouse.up();
  await expect(canvas().locator('.react-flow__edge')).toHaveCount(3);
  await saved();
});

test('connect Telegram and Google, then a form writes into a sheet', async () => {
  await page.goto('/integrations');
  await page.getByRole('button', { name: 'Connect Telegram' }).click();
  await page.getByLabel('Bot token').fill(`99999:${'x'.repeat(30)}`);
  await page.getByRole('dialog').getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('does not accept this key');
  await page.getByLabel('Bot token').fill(`12345678:${'s'.repeat(35)}`);
  await page.getByRole('dialog').getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByText('@shop_alerts_bot')).toBeVisible();
  await page.getByRole('link', { name: 'Set up Google' }).click();
  await page.getByLabel('Client ID').fill('1-a.apps.googleusercontent.com');
  await page.getByLabel('Client secret').fill('google-secret-123');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('A secret is saved')).toBeVisible();
  await page.goto('/integrations');
  await page.getByRole('button', { name: 'Connect Google' }).click();
  await page.getByRole('button', { name: 'Continue to Google' }).click();
  await expect(page.getByText('shop@gmail.com')).toBeVisible();
  await expect(page.getByText('Allowed: Google Sheets, Google Drive, Gmail')).toBeVisible();

  await page.goto('/workflows');
  await page.getByRole('button', { name: 'New workflow' }).click();
  await page.getByRole('button', { name: /^Orders into Google Sheets/ }).click();
  await box('Google Sheets').click();
  await panel().getByLabel('Connection').selectOption({ label: 'Google (shop@gmail.com)' });
  await panel().getByLabel('Link to the spreadsheet').fill('https://docs.google.com/spreadsheets/d/sheet_0123456789abcdefghij/edit');
  await panel().getByRole('button', { name: 'Remove row 1' }).click(); // the sheet has no column for the date
  await box('Send Telegram').click();
  await panel().getByLabel('Connection').selectOption({ label: 'Shop alerts (@shop_alerts_bot)' });
  await panel().getByLabel('Chat', { exact: true }).selectOption({ label: 'Shop team' });
  await page.getByRole('button', { name: 'Fit view' }).click(); // the first step may have left the picture
  await box(/^Form/).click();
  const address = (await panel().getByText(/\/f\/[\w-]{43}$/).textContent())!;
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Published. The workflow is on.')).toBeVisible();

  const customer = await page.context().browser()!.newContext({ locale: 'en-US', viewport: { width: 375, height: 750 } }), form = await customer.newPage();
  await form.goto(address);
  await form.getByRole('button', { name: 'Send' }).click();
  await expect(form.getByText('Fill this in.')).toHaveCount(3);
  await form.getByLabel('Name').fill('Fathima');
  await form.getByLabel('Phone').fill('077 123 4567');
  await form.getByLabel('Order').fill('=2+2 boxes');
  await form.getByRole('button', { name: 'Send' }).click();
  await expect(form.getByRole('heading', { name: 'Thank you. We will call you soon.' })).toBeVisible();
  await expect(async () => expect((await outside()).telegram.sent.at(-1)?.text).toBe('New order from Fathima: =2+2 boxes')).toPass({ timeout: 15_000 });
  expect((await outside()).google.rows.at(-1)).toEqual(['Fathima', '077 123 4567', '=2+2 boxes', '']);
  await form.goto('/f/' + 'x'.repeat(43));
  await expect(form.getByRole('heading', { name: 'This form is not available any more.' })).toBeVisible();
  await customer.close();
});

test('a person decides, and a failed run goes on from where it stopped', async () => {
  await page.goto('/workflows');
  await page.getByRole('button', { name: 'New workflow' }).click();
  await page.getByRole('button', { name: /^Answer with approval/ }).click();
  await box('Send email').click();
  await expect(panel().getByLabel('Send through')).toHaveValue('');
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  const ask = page.getByRole('dialog');
  await ask.getByLabel('Name').fill('Kumar');
  await ask.getByLabel('Email').fill('kumar@example.lk');
  await ask.getByLabel('Question').fill('Do you deliver?');
  await ask.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Test run' }).getByRole('button', { name: 'Approve' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: /Notifications/ }).click();
  await page.getByRole('menuitem', { name: 'Open' }).first().click();
  const run = page.getByRole('dialog');
  await expect(run).toContainText('Send this answer to Kumar (kumar@example.lk)');
  await run.getByRole('button', { name: 'Approve' }).click();
  await expect(run.getByRole('alert')).toContainText('only goes to members of this workspace'); // no Gmail chosen
  await run.getByRole('button', { name: 'Go on from the failed step' }).click();
  await expect(run.getByRole('alert')).toContainText('only goes to members');
  await run.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Failed', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Answer with approval' })).toHaveCount(1);
});

test('the workflow pages fit a phone, a tablet and a laptop in every language', async () => {
  test.setTimeout(150_000);
  const id = sql(`SELECT id FROM workflows WHERE name = 'Orders into Google Sheets'`), run = sql(`SELECT id FROM workflow_runs WHERE workflow_id = '${id}' LIMIT 1`), token = sql(`SELECT public_token FROM workflows WHERE id = '${id}'`);
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const locale of ['en', 'ta', 'si']) {
      await page.context().addCookies([{ name: 'locale', value: locale, url: page.url() }]);
      for (const path of ['/workflows', `/workflows/${id}`, '/workflows/runs', `/workflows/runs?run=${run}`, '/integrations', '/admin/google', `/f/${token}`]) {
        await page.goto(path);
        await page.locator('main').first().waitFor();
        await page.waitForTimeout(400);
        if (path.endsWith(id)) { await canvas().locator('.react-flow__node').first().click({ force: true }); await page.waitForTimeout(200); }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} at ${width} in ${locale}`).toBeLessThanOrEqual(0);
        expect(await page.evaluate(() => [...document.querySelectorAll('main *')].some((e) => /\b(wf|int|errors)\.[a-z]/i.test(e.childNodes[0]?.nodeType === 3 ? e.childNodes[0].textContent! : ''))), `untranslated text on ${path} in ${locale}`).toBe(false);
      }
    }
  }
});
