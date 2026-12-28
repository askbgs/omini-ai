import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { newEmail, register } from './helpers';

// Runs after chat.spec.ts, which connects the stand-in for OpenRouter.
test('an administrator sees why the AI is not answering, and sets up email', async ({ page }) => {
  const email = newEmail('boss');
  await register(page, 'Boss', email);
  execFileSync('node', ['packages/database/dist/grant-admin-cli.js', email]);
  execFileSync('psql', [process.env.DATABASE_URL!, '-qc', `UPDATE credit_wallets SET plan_balance = 0, balance = 500000 WHERE organization_id IN (SELECT organization_id FROM organization_members m JOIN users u ON u.id = m.user_id WHERE u.email = '${email}')`]);

  await page.goto('/chat');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('hello [poor]');
  await page.keyboard.press('Enter');
  await expect(page.getByText('The OpenRouter balance is too low for this model.')).toBeVisible();
  await page.goto('/admin/ai');
  await expect(page.getByRole('heading', { name: 'OpenRouter balance is too low' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add credit at OpenRouter' })).toHaveAttribute('href', 'https://openrouter.ai/credits');
  await page.getByRole('button', { name: /^Notifications/ }).click();
  await expect(page.getByText(/could not answer\. Add credit/)).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('link', { name: 'Email', exact: true }).click();
  await expect(page.getByText('Email is off')).toBeVisible();
  const send = page.getByRole('button', { name: 'Send test and save' });
  await page.getByLabel('Resend key').fill('re_wrong_key');
  await page.getByLabel('Sender address').fill('hello@omniai.lk');
  await send.click();
  await expect(page.getByText('Resend did not accept this key.')).toBeVisible();
  await page.getByLabel('Resend key').fill('re_working_key_4321');
  await page.getByLabel('Sender address').fill('onboarding@resend.dev');
  await send.click();
  await expect(page.getByText('Test mode')).toBeVisible();
  await expect(page.getByText('Key …4321 is saved and encrypted.')).toBeVisible();
  await page.getByLabel('Sender address').fill('hello@omniai.lk');
  await send.click();
  await expect(page.getByText('Email is on')).toBeVisible();

  await page.getByRole('button', { name: 'Remove settings' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove settings' }).click();
  await expect(page.getByText('Email is off')).toBeVisible();
});
