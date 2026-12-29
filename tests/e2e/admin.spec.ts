import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { codeAt } from '../../apps/api/src/modules/auth/totp';
import { newEmail, PASSWORD, register } from './helpers';

const sql = (q: string) => execFileSync('psql', [process.env.DATABASE_URL!, '-qAtc', q]).toString().trim();
test.describe.configure({ mode: 'serial' });
let boss: Page, customer: Page, bossMail: string, mail: string, secret = '', codes: string[] = [];

/** Like a phone. Each code works once, so the last one used is forgotten first instead of waiting half a minute. */
const code = () => { sql(`UPDATE users SET totp_last_step = 0 WHERE email = '${bossMail}'`); return codeAt(secret, Math.floor(Date.now() / 30_000)); };
const login = async (p: Page, email: string) => { await p.goto('/login'); await p.getByLabel('Email').fill(email); await p.getByLabel('Password', { exact: true }).fill(PASSWORD); await p.getByRole('button', { name: 'Log in' }).click(); };

test.beforeAll(async ({ browser }) => {
  boss = await (await browser.newContext()).newPage(); customer = await (await browser.newContext()).newPage();
  bossMail = newEmail('boss'); mail = newEmail('nila');
  await register(boss, 'Kavi Boss', bossMail);
  await register(customer, 'Nila Rajan', mail);
  sql(`UPDATE users SET platform_role = 'ADMIN', email_verified_at = now() WHERE email = '${bossMail}'; UPDATE users SET email_verified_at = now() WHERE email = '${mail}'`);
});
test.afterAll(() => { sql("DELETE FROM system_settings WHERE key = 'platform'; UPDATE plans SET custom_roles = false WHERE key = 'FREE'"); execFileSync('sleep', ['6']); });

test('two-step login: scan, codes, log in with the app or a recovery code', async () => {
  await boss.goto('/settings/security');
  await boss.getByRole('button', { name: 'Turn on' }).click();
  const box = boss.getByRole('dialog');
  await box.getByLabel('Password', { exact: true }).fill('not my password');
  await box.getByRole('button', { name: 'Next' }).click();
  await expect(box.getByText('This password is wrong.')).toBeVisible();
  await box.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await box.getByRole('button', { name: 'Next' }).click();
  await expect(box.getByRole('img', { name: /QR code/ })).toBeVisible();
  expect(await box.getByRole('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await box.getByText('I cannot scan it').click();
  secret = (await box.locator('details p').innerText()).replaceAll(' ', '').toLowerCase();
  await box.getByLabel('Code').fill('000000');
  await box.getByRole('button', { name: 'Turn on' }).click();
  await expect(box.getByText('This code does not work.').first()).toBeVisible();
  await box.getByLabel('Code').fill(code());
  await box.getByRole('button', { name: 'Turn on' }).click();
  await expect(box.getByRole('listitem')).toHaveCount(10);
  codes = await box.getByRole('listitem').allInnerTexts();
  const file = boss.waitForEvent('download');
  await box.getByRole('button', { name: 'Download' }).click();
  expect(readFileSync(await (await file).path(), 'utf8')).toContain(codes[9]!);
  await box.getByRole('button', { name: 'I have kept them' }).click();
  await expect(boss.getByText('10 recovery codes left.')).toBeVisible();
  await expect(boss.getByText('Kavi Boss turned on two-step login')).toBeVisible();

  await boss.goto('about:blank'); // an open page would go to the login by itself at the same moment
  await boss.context().clearCookies();
  await login(boss, bossMail);
  await expect(boss.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  await boss.getByLabel('Code').fill('111111');
  await boss.getByRole('button', { name: 'Log in' }).click();
  await expect(boss.getByRole('alert').first()).toContainText('This code does not work.');
  await boss.getByLabel('Code').fill(code());
  await boss.getByRole('button', { name: 'Log in' }).click();
  await expect(boss.getByRole('heading', { name: /Welcome/ })).toBeVisible();

  await boss.goto('about:blank'); // an open page would go to the login by itself at the same moment
  await boss.context().clearCookies();
  await login(boss, bossMail);
  await boss.getByLabel('Code').fill(codes[0]!);
  await boss.getByRole('button', { name: 'Log in' }).click();
  await expect(boss.getByRole('heading', { name: /Welcome/ })).toBeVisible();
  await boss.goto('/settings/security');
  await expect(boss.getByText('9 recovery codes left.')).toBeVisible();
});

test('the administration has its own menu, and customers find no page there', async () => {
  await boss.goto('/');
  await boss.getByRole('button', { name: 'Account menu' }).click();
  await boss.getByRole('menuitem', { name: 'Administration' }).click();
  await expect(boss.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(boss.getByRole('link', { name: 'Prices of the plans' })).toBeVisible();
  for (const [link, title] of [['Users', 'Users'], ['Workspaces', 'Workspaces'], ['Support', 'Support'], ['Plans and prices', 'Plans'], ['Payments', 'Payments'], ['AI usage and cost', 'AI usage and cost'], ['Background work', 'Background work'], ['Activity', 'Activity'], ['General', 'General'], ['AI and models', ''], ['Payment services', ''], ['Email', ''], ['Google', ''], ['Microsoft', '']]) {
    await boss.getByRole('navigation').getByRole('link', { name: link, exact: true }).click();
    await expect(boss.getByRole('navigation').getByRole('link', { name: link, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(boss.getByRole('heading', { level: 1, ...(title && { name: title }) })).toBeVisible();
  }
  await boss.getByRole('link', { name: 'Back to my workspace' }).click();
  await expect(boss.getByRole('link', { name: 'AI Chat', exact: true }).first()).toBeVisible();
  for (const path of ['', '/users', '/workspaces', '/support', '/usage', '/jobs', '/audit', '/system', '/ai', '/email', '/google', '/microsoft', '/billing', '/payments', '/gateways']) {
    await customer.goto(`/admin${path}`);
    await expect(customer.getByText('There is no page here')).toBeVisible();
  }
});

test('support staff read and answer, but cannot change anything', async () => {
  sql(`UPDATE users SET platform_role = 'SUPPORT' WHERE email = '${mail}'`);
  await customer.goto('/admin');
  const menu = customer.getByRole('navigation');
  await expect(menu.getByRole('link', { name: 'Users' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'General' })).toHaveCount(0);
  await customer.goto('/admin/system');
  await expect(customer.getByText('There is no page here')).toBeVisible();
  await customer.goto('/admin/users');
  await customer.getByRole('button', { name: new RegExp(bossMail) }).click();
  await expect(customer.getByRole('dialog').getByText('Latest activity')).toBeVisible();
  await expect(customer.getByRole('dialog').getByRole('button', { name: 'Suspend' })).toHaveCount(0);
  sql(`UPDATE users SET platform_role = 'USER' WHERE email = '${mail}'`);
});

test('a question goes to the support and the answer comes back', async () => {
  await customer.goto('/');
  await customer.getByRole('button', { name: 'Account menu' }).click();
  await customer.getByRole('menuitem', { name: 'Help' }).click();
  await customer.getByLabel('Subject').fill('My invoice');
  await customer.getByLabel('Your question').fill('Where do I find it?\nThank you');
  await customer.getByRole('button', { name: 'Send' }).click();
  await expect(customer.getByText('Waiting for us')).toBeVisible();

  await boss.goto('/admin');
  await boss.getByRole('link', { name: /Questions to answer/ }).click();
  await boss.getByRole('button', { name: /My invoice/ }).click();
  await boss.getByLabel('Your message').fill('Under Usage & Billing.');
  await boss.getByRole('button', { name: 'Send' }).click();
  await expect(boss.getByRole('listitem').filter({ hasText: 'Under Usage & Billing.' })).toBeVisible();

  await customer.goto('/');
  await customer.getByRole('button', { name: /Notifications/ }).click();
  await expect(customer.getByText('We answered your question “My invoice”.')).toBeVisible();
  await customer.getByRole('menuitem', { name: 'Open' }).click();
  await expect(customer.getByText('Under Usage & Billing.')).toBeVisible();
  await expect(customer.getByText('Kavi Boss')).toHaveCount(0); // customers see OmniAI, not the person
  await customer.getByRole('button', { name: 'This is solved' }).click();
  await expect(customer.getByText('This question is closed.')).toBeVisible();
});

test('own roles: made, given with an invitation, and only with the plan', async () => {
  await customer.goto('/settings/roles');
  await expect(customer.getByText('Your plan has the built-in roles.')).toBeVisible();
  await expect(customer.getByRole('button', { name: 'New role' })).toHaveCount(0);
  await boss.goto('/admin/billing');
  await boss.getByRole('button', { name: 'Edit: Free' }).click();
  await boss.getByRole('dialog').getByLabel('Own roles').check();
  await boss.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(boss.getByRole('dialog')).toBeHidden();

  await customer.reload();
  await customer.getByRole('button', { name: 'New role' }).click();
  const box = customer.getByRole('dialog');
  await box.getByLabel('Name of the role').fill('Sales team');
  await box.getByLabel('Set up WhatsApp').check();
  await expect(box.getByLabel('Answer WhatsApp conversations')).toBeChecked(); // comes with it
  await box.getByRole('button', { name: 'Save' }).click();
  await expect(box).toBeHidden();
  await customer.getByText('Sales team').click();
  await expect(customer.getByText('Set up WhatsApp').locator('visible=true')).toBeVisible();
  await customer.goto('/settings/members');
  await customer.getByLabel('Email').fill(newEmail('ravi'));
  await customer.getByRole('combobox', { name: /^Role(?! for)/ }).selectOption({ label: 'Sales team' });
  await customer.getByRole('button', { name: 'Create invitation' }).click();
  await expect(customer.getByText(/^Sales team, Expires/)).toBeVisible();
  await customer.goto('/settings/roles');
  await customer.getByText('Sales team').click();
  await customer.getByRole('button', { name: 'Change role' }).click();
  await box.getByRole('button', { name: 'Delete role' }).click();
  await expect(box.getByText('Someone still has this role')).toBeVisible();
});

test('the activity log: filters and a file for spreadsheets', async () => {
  await customer.goto('/settings/activity');
  await expect(customer.getByText('Nila Rajan made the role Sales team')).toBeVisible();
  await customer.getByLabel('Area').selectOption({ label: 'Workspace' });
  await expect(customer.getByText('Nila Rajan made the role Sales team')).toHaveCount(0);
  await expect(customer.getByText('Nila Rajan created this workspace')).toBeVisible();
  const file = customer.waitForEvent('download');
  await customer.getByRole('button', { name: 'Download as CSV' }).click();
  expect(readFileSync(await (await file).path(), 'utf8')).toContain('org.created');
  await boss.goto('/admin/audit');
  await boss.getByRole('searchbox', { name: 'Name, email or workspace' }).fill('Nila');
  await boss.keyboard.press('Enter');
  await expect(boss.getByText('Nila Rajan made the role Sales team')).toBeVisible();
});

test('switches: a part goes away, a line appears, and the door closes', async ({ browser }) => {
  await boss.goto('/admin/system');
  await boss.getByLabel('Video Studio').selectOption({ label: 'Switched off' });
  await boss.getByLabel('Workflows').selectOption({ label: 'For chosen workspaces' });
  await boss.getByLabel('Add a workspace: name or email').fill(bossMail);
  await boss.getByRole('button', { name: new RegExp(bossMail) }).click();
  await boss.getByLabel('Anyone can create an account').uncheck();
  await boss.getByLabel('English').fill('Maintenance tonight at 10 pm.');
  await boss.getByLabel('Show the announcement').check();
  await boss.getByRole('button', { name: 'Save' }).click();
  await expect(boss.getByText('Maintenance tonight at 10 pm.')).toBeVisible();
  await expect(boss.getByRole('button', { name: /^Take out/ })).toBeVisible();
  await customer.waitForTimeout(5500); // the switches are read again every five seconds

  await customer.goto('/');
  await expect(customer.getByRole('navigation').getByRole('link', { name: 'Video Studio' })).toHaveCount(0);
  await expect(customer.getByRole('navigation').getByRole('link', { name: 'Workflows' })).toHaveCount(0);
  await customer.goto('/videos');
  await expect(customer.getByText('This part is switched off at the moment')).toBeVisible();
  const line = customer.getByRole('status').filter({ hasText: 'Maintenance tonight' });
  await line.getByRole('button', { name: 'Close' }).click();
  await customer.reload();
  await expect(customer.getByText('This part is switched off at the moment')).toBeVisible();
  await expect(line).toHaveCount(0);
  await boss.goto('/workflows');
  await expect(boss.getByText('This part is switched off at the moment')).toHaveCount(0);
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto('/register');
  await expect(stranger.getByRole('heading', { name: 'New accounts need an invitation' })).toBeVisible();
  sql("DELETE FROM system_settings WHERE key = 'platform'");
});

test('suspending a workspace and a person, and letting them back in', async () => {
  await customer.waitForTimeout(5500);
  await boss.goto(`/admin/workspaces`);
  await boss.getByRole('searchbox').fill(mail);
  await boss.keyboard.press('Enter');
  await boss.getByRole('button', { name: new RegExp(mail) }).click();
  const box = boss.getByRole('dialog');
  await box.getByRole('button', { name: 'Suspend workspace' }).click();
  await box.getByLabel('Reason for suspending').fill('Sends spam');
  await box.getByRole('button', { name: 'Suspend workspace' }).click();
  await expect(box.getByText('Sends spam')).toBeVisible();
  await customer.goto('/chat');
  await expect(customer.getByRole('heading', { name: /is suspended/ })).toBeVisible();
  await expect(customer.getByText('Sends spam')).toHaveCount(0); // the reason is for the staff
  await customer.getByRole('link', { name: 'Write to us' }).click();
  await expect(customer.getByRole('heading', { name: 'Help' })).toBeVisible();
  await box.getByRole('button', { name: 'Open workspace again' }).click();
  await expect(box.getByRole('button', { name: 'Suspend workspace' })).toBeVisible();
  await customer.goto('/chat');
  await expect(customer.getByRole('heading', { name: /is suspended/ })).toHaveCount(0);

  await boss.goto('/admin/users');
  await boss.getByRole('searchbox').fill(mail);
  await boss.keyboard.press('Enter');
  await boss.getByRole('button', { name: new RegExp(mail) }).click();
  await box.getByRole('button', { name: 'Suspend', exact: true }).click();
  await box.getByLabel('Reason').fill('Stolen account');
  await box.getByRole('button', { name: 'Suspend', exact: true }).click();
  await expect(box.getByText('Reason: Stolen account')).toBeVisible();
  await customer.goto('/chat');
  await expect(customer).toHaveURL(/login/);
  await login(customer, mail);
  await expect(customer.getByText('This account is suspended.')).toBeVisible();
  await box.getByRole('button', { name: 'Let in again' }).click();
  await expect(box.getByRole('button', { name: 'Suspend', exact: true })).toBeVisible();
  await login(customer, mail);
  await expect(customer.getByRole('heading', { name: /Welcome/ })).toBeVisible();
});

test('every new page fits a phone, in all languages', async () => {
  test.setTimeout(120_000);
  await boss.setViewportSize({ width: 375, height: 800 });
  for (const locale of ['en', 'ta', 'si']) {
    await boss.context().addCookies([{ name: 'locale', value: locale, url: 'http://localhost:3000' }]);
    for (const path of ['/admin', '/admin/users', '/admin/workspaces', '/admin/support', '/admin/usage', '/admin/jobs', '/admin/audit', '/admin/system', '/settings/security', '/settings/roles', '/settings/activity', '/help']) {
      await boss.goto(path);
      await expect(boss.getByRole('heading', { level: 1 })).toBeVisible();
      await boss.waitForLoadState('networkidle');
      expect(await boss.evaluate(() => document.documentElement.scrollWidth), `${locale} ${path}`).toBeLessThanOrEqual(375);
    }
  }
});
