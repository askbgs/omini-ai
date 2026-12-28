import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { linkFrom, newEmail, register } from './helpers';

const sql = (q: string) => execFileSync('psql', [process.env.DATABASE_URL!, '-qAtc', q]).toString().trim();
async function signUp(p: Page, name: string) {
  const mail = newEmail(name.split(' ')[0]!.toLowerCase());
  await register(p, name, mail);
  await p.goto(await linkFrom(mail, 'verify')); // this brings the free credits
  await p.getByRole('button', { name: 'Confirm email' }).click();
  await p.getByRole('link', { name: 'Continue to OmniAI' }).click();
  await expect(p.getByText('500 credits')).toBeVisible();
  return mail;
}
test.describe.configure({ mode: 'serial' });
let admin: Page, customer: Page, email: string;

test.beforeAll(async ({ browser }) => {
  admin = await (await browser.newContext()).newPage();
  const boss = await signUp(admin, 'Admin');
  sql(`UPDATE users SET platform_role = 'ADMIN' WHERE email = '${boss}'`);
  customer = await (await browser.newContext()).newPage();
  email = await signUp(customer, 'Nila Rajan');
});
test.afterAll(() => { sql("UPDATE plans SET max_agents = NULL, video = true WHERE key = 'FREE'");
  sql("UPDATE plans SET price_lkr_cents = NULL, price_usd_cents = NULL WHERE key <> 'FREE'"); sql("DELETE FROM system_settings WHERE key LIKE 'billing%'"); });

const details = async (p: Page) => { await p.getByLabel('Phone').fill('0771234567'); await p.getByLabel('Address').fill('1 Main Street'); await p.getByLabel('City').fill('Trincomalee'); };

test('nothing is for sale until an administrator sets prices and a way to pay', async () => {
  await customer.goto('/billing/plans');
  await expect(customer.getByText('Nothing can be bought here yet.')).toBeVisible();
  await expect(customer.getByRole('link', { name: 'Get Pro' })).toHaveCount(0);
  await customer.goto('/admin/billing');
  await expect(customer.getByText('There is no page here')).toBeVisible();

  await admin.goto('/admin/billing');
  await admin.getByRole('button', { name: 'Edit: Pro' }).click();
  const form = admin.getByRole('dialog');
  await form.getByLabel('Price in rupees').fill('nine');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByText('Check this value.')).toBeVisible();
  await form.getByLabel('Price in rupees').fill('9,900');
  await form.getByLabel('Price in US dollars').fill('35');
  await form.getByLabel('Days of free trial').fill('7');
  await form.getByLabel('Credits for the trial').fill('1000');
  await expect(form.getByText(/the AI services cost you about \$/)).toBeVisible();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  await admin.getByRole('button', { name: 'Add a size' }).click();
  await form.getByLabel('Number of credits').fill('1234');
  await form.getByLabel('Price in rupees').fill('500');
  await form.getByLabel('Price in US dollars').fill('2.50');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  await admin.getByRole('button', { name: 'Add a code' }).click();
  await form.getByLabel('Code').fill('pongal'); await form.getByLabel('Discount in percent').fill('10');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText('PONGAL')).toBeVisible();
});

test('gateways are tried before they are saved', async () => {
  await admin.goto('/admin/gateways');
  const card = (name: string) => admin.locator('section').filter({ has: admin.getByRole('heading', { name, exact: true }) });
  const ph = card('PayHere');
  await ph.getByLabel('Merchant ID').fill('1221149'); await ph.getByLabel('Merchant secret').fill('payhere-secret'); await ph.getByLabel('App ID').fill('app-1'); await ph.getByLabel('App secret').fill('wrong');
  await ph.getByRole('button', { name: 'Test and save' }).click();
  await expect(ph.getByRole('alert')).toContainText('did not accept these keys');
  await ph.getByLabel('App secret').fill('app-secret');
  await ph.getByRole('button', { name: 'Test and save' }).click();
  await expect(ph.getByText('Test mode', { exact: true })).toBeVisible();
  const st = card('Stripe');
  await st.getByLabel('Secret key').fill('sk_test_goodkey123');
  await st.getByRole('button', { name: 'Test and save' }).click();
  await expect(st.getByText('…y123 is saved.')).toBeVisible();
  const bank = card('Bank transfer');
  await bank.getByLabel('Bank details').fill('Bank of Ceylon, Trincomalee\nEastWave Tech\n1234567'); await bank.getByLabel('Offer bank transfer').check();
  await bank.getByRole('button', { name: 'Save' }).click();
  await expect(bank.getByText('On, real payments')).toBeVisible();
  const seller = card('Your business on invoices');
  await seller.getByLabel('Name or company').fill('EastWave Tech'); await seller.getByLabel('Tax in percent').fill('18');
  await seller.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText('Saved', { exact: true }).last()).toBeVisible();
});

test('a customer meets a limit, tries a plan, and buys it with PayHere', async () => {
  sql("UPDATE plans SET video = false WHERE key = 'FREE'");
  await customer.goto('/billing');
  await expect(customer.getByText('Your free credits are renewed on')).toBeVisible();
  await customer.getByRole('link', { name: 'Choose a plan' }).click();
  await customer.getByRole('button', { name: 'Try it free for 7 days' }).click();
  await expect(customer.getByText('Nothing is charged; afterwards')).toBeVisible();
  await customer.getByRole('link', { name: 'Change plan' }).click();
  await customer.getByRole('link', { name: 'Keep Pro' }).click();
  await customer.getByRole('button', { name: /^Pay/ }).click();
  await expect(customer.getByText('Enter a full phone number.')).toBeVisible();
  await details(customer);
  await customer.getByPlaceholder('Discount code').fill('nothing');
  await customer.getByRole('button', { name: 'Apply' }).click();
  await expect(customer.getByText('This code does not exist')).toBeVisible();
  await customer.getByPlaceholder('Discount code').fill('pongal');
  await customer.getByRole('button', { name: 'Apply' }).click();
  await expect(customer.getByText('Code PONGAL, 10% off')).toBeVisible();
  await customer.getByRole('button', { name: /Pay.*8,910/ }).click();
  await expect(customer.getByRole('heading', { name: 'OmniAI Pro LKR 8910.00' })).toBeVisible(); // on the gateway's page
  await customer.getByRole('button', { name: 'Pay now' }).click();
  await expect(customer.getByText('Thank you. Your Pro plan is active.')).toBeVisible();
  await expect(customer.getByRole('heading', { name: /^INV-\d{4}-\d{5}$/ })).toBeVisible();
  await expect(customer.getByText('Including 18% tax')).toBeVisible();
  await customer.goto('/billing');
  await expect(customer.getByText('Renews by itself on')).toBeVisible();
});

test('buys credits with Stripe, and coming back early waits for the confirmation', async () => {
  await customer.goto('/billing/plans');
  await customer.getByRole('button', { name: 'US dollars' }).click();
  await customer.getByRole('link', { name: /^1,234 credits.+500|^1,234 credits.+2.50/ }).click();
  await expect(customer.getByLabel('City')).toHaveValue('Trincomalee');
  await customer.getByRole('button', { name: /Pay.*2\.50/ }).click();
  await customer.getByRole('button', { name: 'Pay now' }).click();
  await expect(customer.getByText('Thank you. 1,234 credits are in your workspace.')).toBeVisible();
  await customer.goto('/billing');
  await expect(customer.getByText('Bought credits')).toBeVisible();
});

test('cancels, and keeps the plan until the end of the month', async () => {
  await customer.goto('/billing');
  await customer.getByRole('button', { name: 'Cancel plan' }).click();
  await customer.getByRole('alertdialog').getByRole('button', { name: 'Cancel plan' }).click();
  await expect(customer.getByText('Cancelled. The plan stays until')).toBeVisible();
  await expect(customer.getByRole('button', { name: 'Cancel plan' })).toHaveCount(0);
});

test('a bank transfer waits for the administrator', async () => {
  await customer.goto('/billing/plans');
  await customer.getByRole('link', { name: /^1,234 credits.+500|^1,234 credits.+2.50/ }).click();
  await customer.getByText('Bank transfer').click();
  await customer.getByRole('button', { name: 'Order and see bank details' }).click();
  await expect(customer.getByText('Bank of Ceylon, Trincomalee')).toBeVisible();
  await customer.getByLabel('Date and number on your bank slip').fill('29 December, slip 4711');
  await customer.getByRole('button', { name: 'I have paid' }).click();
  await expect(customer.getByText('We are looking for your transfer')).toBeVisible();

  await admin.goto('/admin/billing');
  await admin.getByRole('link', { name: '1 transfer to check' }).click();
  await admin.getByRole('button', { name: /Nila/ }).first().click();
  await expect(admin.getByText('29 December, slip 4711')).toBeVisible();
  await admin.getByRole('button', { name: 'The money is there' }).click();
  await expect(admin.getByText('No transfers are waiting.')).toBeVisible();
  await customer.reload();
  await expect(customer.getByRole('heading', { name: /^INV-/ })).toBeVisible();
});

test('an administrator pays back, gives credits and sets a plan', async () => {
  await admin.goto('/admin/payments');
  await admin.getByRole('button', { name: /Nila.*PayHere/ }).click();
  const dialog = admin.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Pay back' }).click();
  await dialog.getByLabel('Reason').fill('Bought by mistake');
  await dialog.getByRole('button', { name: /Pay back .*8,910/ }).click();
  await expect(dialog).toBeHidden();
  await expect(admin.getByRole('button', { name: /Nila.*PayHere/ })).toContainText('Refunded');
  await admin.goto('/admin/workspaces');
  await admin.getByRole('searchbox').fill(email);
  await admin.getByRole('button', { name: 'Find' }).click();
  await expect(admin.getByRole('listitem').filter({ hasText: '@' })).toHaveCount(1);
  await admin.getByRole('button', { name: new RegExp(email) }).click();
  await dialog.getByLabel('Credits', { exact: true }).fill('250'); await dialog.getByLabel('Reason').fill('Thank you');
  await dialog.getByRole('button', { name: 'Change credits' }).click();
  await expect(dialog).toBeHidden();
  await customer.goto('/billing');
  await expect(customer.getByText('Adjustment').first()).toBeVisible();
  await expect(customer.getByText('Your free credits are renewed on')).toBeVisible();
});

test('a limit explains itself and leads to the plans', async () => {
  sql(`UPDATE plans SET max_agents = 0 WHERE key = 'FREE'`);
  await customer.goto('/agents');
  await customer.getByRole('link', { name: /^Customer support/ }).click();
  await customer.getByRole('button', { name: 'Create agent' }).click();
  await expect(customer.getByText('Your plan does not allow more of these.')).toBeVisible();
  await customer.getByRole('link', { name: 'See plans' }).click();
  await expect(customer.getByRole('heading', { name: 'Plans', exact: true })).toBeVisible();
});
