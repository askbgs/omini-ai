import { expect, type Page } from '@playwright/test';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const OUTBOX = process.env.EMAIL_OUTBOX_DIR ?? '.outbox';
export const PASSWORD = 'correct horse battery';
export const newEmail = (who: string) => `${who}.${Date.now()}@example.lk`;

/** Waits for the worker to deliver, then returns the link inside the email. */
export async function linkFrom(to: string, kind: 'reset' | 'invite') {
  let link = '';
  await expect(async () => {
    for (const file of (await readdir(OUTBOX)).filter((f) => f.startsWith(kind))) {
      const mail = JSON.parse(await readFile(join(OUTBOX, file), 'utf8')) as { to: string; text: string };
      if (mail.to === to) link = /https?:\/\/\S+/.exec(mail.text)![0];
    }
    expect(link).not.toBe('');
  }).toPass({ timeout: 10_000 });
  return link;
}

/** The six digits from the newest code sent to this address. */
export async function codeFrom(to: string, not = '') {
  let code = '';
  await expect(async () => {
    let newest = 0;
    for (const file of (await readdir(OUTBOX)).filter((f) => f.startsWith('verify'))) {
      const path = join(OUTBOX, file), mail = JSON.parse(await readFile(path, 'utf8')) as { to: string; subject: string }, { mtimeMs } = await stat(path);
      if (mail.to === to && mtimeMs > newest) { newest = mtimeMs; code = /^\d{6}/.exec(mail.subject)![0]; }
    }
    expect(code).not.toBe('');
    expect(code).not.toBe(not);
  }).toPass({ timeout: 10_000 });
  return code;
}
export async function confirm(page: Page, email: string) {
  await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
  await page.getByLabel('Code from the email').fill(await codeFrom(email));
  await page.getByRole('button', { name: 'Confirm and continue' }).click();
}

export async function register(page: Page, name: string, email: string) {
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await confirm(page, email);
  await expect(page.getByRole('heading', { name: `Welcome, ${name}` })).toBeVisible();
}
