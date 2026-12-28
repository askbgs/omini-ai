import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { newEmail, register } from './helpers';

// Runs after chat.spec.ts, which connects the stand-in for OpenRouter.
const signIn = async (page: Page, name: string) => {
  const email = newEmail(name.toLowerCase());
  await register(page, name, email);
  execFileSync('psql', [process.env.DATABASE_URL!, '-qc', `UPDATE credit_wallets SET plan_balance = 0, balance = 500000 WHERE organization_id IN (SELECT organization_id FROM organization_members m JOIN users u ON u.id = m.user_id WHERE u.email = '${email}')`]);
};
const task = (page: Page) => page.getByRole('textbox', { name: 'What should it do?' });
const ask = async (page: Page, text: string) => { await task(page).fill(text); await task(page).press('Enter'); };

test('knowledge: add a file, find a passage, and let an agent answer from it with a source', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await signIn(page, 'Reader');
  await page.getByRole('link', { name: 'Knowledge Base' }).click();
  await page.getByRole('button', { name: 'New knowledge base' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Shop rules');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Shop rules' })).toBeVisible();
  await page.locator('input[type=file]').setInputFiles([
    { name: 'returns.txt', mimeType: 'text/plain', buffer: Buffer.from('Returns are accepted within 14 days with a receipt.') },
    { name: 'விலை.csv', mimeType: 'text/csv', buffer: Buffer.from('பொருள்,விலை\nஅரிசி,250') },
    { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a00', 'hex') },
  ]);
  await expect(page.getByText('photo.png: This file type is not supported.')).toBeVisible();
  await expect(page.getByText(/1 passage, /)).toHaveCount(2, { timeout: 15_000 });
  await page.getByLabel('Web page address').fill('not an address');
  await page.getByRole('button', { name: 'Add page' }).click();
  await expect(page.getByText('Enter a web address, like example.lk/about.')).toBeVisible();
  await page.getByLabel('What would someone ask?').fill('returns receipt');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'returns.txt' }).filter({ hasText: '% match' })).toBeVisible();

  await page.goto('/agents');
  await page.getByRole('link', { name: /^Customer support/ }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Customer support');
  await expect(page.getByText('This template works best with your own documents.')).toBeVisible();
  await page.getByLabel(/^Shop rules/).check();
  await page.getByRole('button', { name: 'Create agent' }).click();
  await expect(page.getByRole('heading', { name: 'Customer support', level: 2 })).toBeVisible();
  await ask(page, 'Can I return it? <<search_knowledge {"query":"returns receipt"}>>');
  await expect(page.getByText('Searched your documents')).toBeVisible();
  const answer = page.getByRole('article', { name: 'Customer support' });
  await expect(answer.getByText('Based on [1]')).toBeVisible();
  await expect(answer.getByRole('listitem').filter({ hasText: 'returns.txt (' })).toBeVisible();
  await page.reload(); // the conversation is saved, and its address leads back to it
  await expect(answer.getByText('Based on [1]')).toBeVisible();
  await page.getByRole('button', { name: /^Searched your documents/ }).click();
  await expect(page.getByText('Returns are accepted within 14 days').first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('agents: approve and decline an action, history, versions, sharing and deleting', async ({ page }) => {
  await signIn(page, 'Maker');
  await page.goto('/agents/new');
  await page.getByRole('button', { name: 'Create agent' }).click();
  await expect(page.getByText('Fill this in.')).toHaveCount(2); // name and instructions
  await page.getByLabel('Name', { exact: true }).fill('Order bot');
  await page.getByLabel('Instructions').fill('Place orders.');
  await page.getByLabel(/^Call an API/).check();
  await page.getByLabel('Allowed servers').fill('localhost');
  await page.getByRole('button', { name: 'Create agent' }).click();
  await expect(page.getByText('Enter server names only, like api.example.lk.')).toBeVisible();
  await page.getByLabel('Allowed servers').fill('shop.lk, api.shop.lk');
  await page.getByRole('button', { name: 'Create agent' }).click();
  await expect(page.getByRole('heading', { name: 'Order bot', level: 2 })).toBeVisible();

  const order = '<<call_api {"method":"POST","url":"http://localhost:4555/shop-api/orders","json":"{\\"qty\\":2}"}>>';
  await ask(page, `Order two ${order}`);
  const question = page.getByRole('alert').filter({ hasText: 'The agent needs your approval' });
  await expect(question.getByText('{"qty":2}')).toBeVisible();
  await expect(page.getByPlaceholder('Answer the question above first')).toBeVisible();
  await page.reload(); // the question survives a reload
  await question.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText(/Based on \[1\]: Status 201/)).toBeVisible();
  await expect(question).toHaveCount(0);

  await page.getByRole('button', { name: 'New conversation' }).click();
  await ask(page, `Again ${order}`);
  await question.getByRole('button', { name: 'Decline' }).click();
  await expect(page.getByText('Declined', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Your conversations' }).click();
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(2);
  await page.getByRole('dialog').getByText(/^Order two/).click();
  await expect(page.getByText(/Status 201/)).toBeVisible();

  await page.getByRole('link', { name: 'Edit agent' }).click();
  await page.getByLabel('Instructions').fill('Place orders politely.');
  await page.getByLabel(/^Share with the workspace/).check();
  await page.getByRole('button', { name: 'Save agent' }).click();
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Versions' }).click();
  await expect(page.getByText('Version 2')).toBeVisible();
  await page.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('link', { name: 'Edit agent' }).click();
  await expect(page.getByLabel('Instructions')).toHaveValue('Place orders.');
  await page.goto('/agents');
  await page.getByRole('link', { name: /^Order bot/ }).click();
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Delete agent' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete agent' }).click();
  await expect(page.getByRole('heading', { name: 'AI Agents' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Order bot/ })).toHaveCount(0);
});

test('agents: stop a long run', async ({ page }) => {
  await signIn(page, 'Stopper');
  await page.goto('/agents/new?template=tutor');
  await page.getByRole('button', { name: 'Create agent' }).click();
  await ask(page, '[slowly] [forever] <<calculate {"expression":"1+1"}>>');
  await expect(page.getByText('Calculated').first()).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByText('Stopped. Finished steps were charged.')).toBeVisible();
  await expect(task(page)).toBeEnabled();
});

test('the new pages fit a phone, a tablet and a laptop in every language', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, 'Fits');
  await page.goto('/knowledge');
  await page.getByRole('button', { name: 'New knowledge base' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Prices');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page).toHaveURL(/knowledge\/[0-9a-f-]{36}/);
  const base = page.url();
  await page.goto('/agents/new?template=sales');
  await page.getByRole('button', { name: 'Create agent' }).click();
  await expect(page).toHaveURL(/agents\/[0-9a-f-]{36}/);
  const agent = page.url();
  for (const locale of ['en', 'ta', 'si']) {
    await page.context().addCookies([{ name: 'locale', value: locale, url: page.url() }]);
    for (const url of ['/knowledge', base, '/agents', '/agents/new?template=sales', agent, `${agent}/edit`]) {
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      for (const width of [360, 820, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        const out = await page.locator('main').evaluate((main) => [...main.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.right > innerWidth + 1; }).map((e) => `${e.tagName} ${e.textContent?.slice(0, 40)}`));
        expect(out, `${locale} ${width} ${url}`).toEqual([]);
      }
    }
  }
});
