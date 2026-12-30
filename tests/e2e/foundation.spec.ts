import { expect, test } from '@playwright/test';
import { codeFrom, confirm, linkFrom, newEmail, PASSWORD, register } from './helpers';

test('sign up, confirm email, receive credits, log out and back in', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));

  await page.goto('/');
  await page.getByRole('link', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/login/);
  const email = newEmail('nila');
  await register(page, 'Nila', email);
  await expect(page.getByText('500 credits')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Notifications, 1 unread' })).toBeVisible();

  await page.getByRole('link', { name: 'Usage & Billing' }).click();
  await expect(page.getByRole('cell', { name: '+500' })).toBeVisible();
  await page.getByRole('link', { name: 'Plans and credits' }).click();
  await expect(page.getByText('Price not set')).toHaveCount(3);

  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('wrong password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Email or password is wrong.')).toBeVisible();
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, Nila' })).toBeVisible();
  expect(problems.filter((p) => !p.includes('401'))).toEqual([]); // the wrong password above
});

test('nobody gets in without the code from the email', async ({ page }) => {
  const email = newEmail('gate'), title = page.getByRole('heading', { name: 'Confirm your email' });
  await page.goto('/register');
  await expect(page.getByText('By creating an account you accept the terms')).toBeVisible();
  await page.getByLabel('Your name').fill('Gate'); await page.getByLabel('Email').fill(email); await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(title).toBeVisible();
  await page.goto('/chat');
  await expect(title).toBeVisible();
  await expect(page).toHaveURL(/verify-email\?next=%2Fchat/);
  await expect(page.getByRole('button', { name: /New code in \d+ s/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByLabel('Email').fill(email); await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(title).toBeVisible(); // also after logging in again
  await page.getByRole('button', { name: 'Confirm and continue' }).click();
  await expect(page.getByText('Enter the six digits from the email.')).toBeVisible();
  const code = await codeFrom(email);
  await page.getByLabel('Code from the email').fill(code === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Confirm and continue' }).click();
  await expect(page.getByText('This code is not right.')).toBeVisible();
  await page.getByLabel('Code from the email').fill(code);
  await page.getByRole('button', { name: 'Confirm and continue' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, Gate' })).toBeVisible();
  await page.goto('/verify-email');
  await expect(page.getByRole('heading', { name: 'Welcome, Gate' })).toBeVisible();
});

test('terms, privacy and refunds are open to everybody, in three languages', async ({ page }) => {
  await page.goto('/login');
  for (const [link, title, ta] of [['Terms and conditions', 'Terms and Conditions', 'விதிமுறைகள்'], ['Privacy policy', 'Privacy Policy', 'தனியுரிமைக் கொள்கை'], ['Refund policy', 'Refund Policy', 'பணம் திருப்பும் கொள்கை']] as const) {
    await page.getByRole('navigation', { name: 'Legal' }).getByRole('link', { name: link }).click();
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    expect(await page.locator('article').innerText()).not.toMatch(/[{}]/);
    await page.context().addCookies([{ name: 'locale', value: 'ta', url: page.url() }]);
    await page.reload();
    await expect(page.getByRole('heading', { level: 2, name: ta })).toBeVisible();
    await page.context().addCookies([{ name: 'locale', value: 'en', url: page.url() }]);
    await page.reload();
  }
});

test('deletes the account, after a look at what goes with it', async ({ page }) => {
  const email = newEmail('bye');
  await register(page, 'Bye', email);
  await page.goto('/settings/security');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  const box = page.getByRole('dialog');
  await expect(box.getByText('These workspaces are deleted')).toBeVisible();
  await expect(box.getByText('Bye', { exact: true })).toBeVisible();
  await box.getByRole('button', { name: 'Delete for good' }).click();
  await expect(box.getByText('Fill this in.')).toBeVisible();
  await box.getByLabel('Password', { exact: true }).fill('not my password');
  await box.getByRole('button', { name: 'Delete for good' }).click();
  await expect(box.getByRole('alert')).toBeVisible();
  await box.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await box.getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByText('Your account is deleted.')).toBeVisible();
  await page.getByLabel('Email').fill(email); await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Email or password is wrong.')).toBeVisible();
});

test('reset a forgotten password', async ({ page }) => {
  const email = newEmail('reset');
  await register(page, 'Reset', email);
  await page.goto('about:blank'); // an open page would go to the login by itself at the same moment
  await page.context().clearCookies();
  await page.goto('/forgot-password');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send link' }).click();
  await page.goto(await linkFrom(email, 'reset'));
  await page.getByLabel('New password', { exact: true }).fill('a brand new password');
  await page.getByRole('button', { name: 'Save password' }).click();
  await page.getByRole('link', { name: 'Log in' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('a brand new password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, Reset' })).toBeVisible();
});

test('invite a teammate who signs up from the link, then change and remove them', async ({ page, browser }) => {
  const [owner, guest] = [newEmail('owner'), newEmail('guest')];
  await register(page, 'Owner', owner);
  await page.goto('/settings/workspace');
  const name = page.getByLabel('Workspace name');
  await expect(async () => { // the form fills itself in just after it appears
    await name.fill('Trinco Traders');
    await expect(name).toHaveValue('Trinco Traders', { timeout: 200 });
  }).toPass();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Workspace: Trinco Traders' })).toBeVisible();

  await page.getByRole('link', { name: 'Members' }).click();
  await page.getByLabel('Email').fill(guest);
  await page.getByRole('button', { name: 'Create invitation' }).click();
  await expect(page.getByText(`Invitation sent to ${guest}`)).toBeVisible();

  const other = await browser.newContext({ locale: 'en-US' });
  const theirs = await other.newPage();
  await theirs.goto(await linkFrom(guest, 'invite'));
  await expect(theirs.getByRole('heading', { name: 'Join Trinco Traders' })).toBeVisible();
  await theirs.getByRole('link', { name: 'Create account' }).click();
  await theirs.getByLabel('Your name').fill('Guest');
  await expect(theirs.getByLabel('Email')).toHaveValue(guest);
  await theirs.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await theirs.getByRole('button', { name: 'Create account' }).click();
  await confirm(theirs, guest); // and then back to the invitation
  await theirs.getByRole('button', { name: 'Join workspace' }).click();
  await expect(theirs.getByRole('button', { name: 'Workspace: Trinco Traders' })).toBeVisible();

  await page.reload();
  await page.getByLabel('Role for Guest').selectOption('VIEWER');
  await expect(page.getByText('Saved')).toBeVisible();
  await theirs.goto('/billing');
  await expect(theirs.getByText('Your role cannot see billing.')).toBeVisible();

  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByLabel('Role for Guest')).toHaveCount(0);
  await theirs.goto('/');
  await expect(theirs.getByRole('button', { name: 'Workspace: Guest' })).toBeVisible(); // back to their own
  await other.close();
});

test('the interface switches to Tamil and Sinhala, and the choice follows the account', async ({ page }) => {
  const email = newEmail('kavi');
  await register(page, 'Kavi', email);
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'தமிழ்' }).click();
  await expect(page.getByRole('heading', { name: 'வருக, Kavi' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ta');
  await page.getByRole('button', { name: 'கணக்குப் பட்டி' }).click();
  await page.getByRole('menuitem', { name: 'සිංහල' }).click();
  await expect(page.getByRole('heading', { name: 'සාදරයෙන් පිළිගනිමු, Kavi' })).toBeVisible();

  await page.goto('about:blank'); // an open page would go to the login by itself at the same moment
  await page.context().clearCookies(); // a new device, opening in English
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'සාදරයෙන් පිළිගනිමු, Kavi' })).toBeVisible();
});

for (const [name, width] of [['phone', 360], ['tablet', 820], ['laptop', 1280]] as const) {
  test(`no sideways scrolling on a ${name}, in any language`, async ({ page }) => {
    test.slow(); // many pages
    await page.setViewportSize({ width, height: 800 });
    await register(page, 'Wide', newEmail(`w${width}`));
    for (const locale of ['en', 'ta', 'si']) {
      await page.context().addCookies([{ name: 'locale', value: locale, url: page.url() }]);
      for (const path of ['/', '/billing', '/settings/members', '/settings/security', '/assistant', '/assistant/plan', '/assistant/settings', '/terms', '/home', '/pricing', '/admin/google', '/nope']) {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(extra, `${path} in ${locale}`).toBeLessThanOrEqual(0);
      }
    }
  });
}

test('on a slow connection, early typing is kept and a password never reaches the address bar', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route(/\.js(\?|$)/, async (route) => { await held; await route.continue(); });
  await page.goto('/login', { waitUntil: 'commit' });
  await page.getByLabel('Email').fill('early@example.com');
  await page.getByLabel('Password', { exact: true }).fill('typed too early');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  expect(page.url()).not.toContain('early');
  release();
  await expect(page.getByRole('button', { name: 'Log in' })).toBeEnabled();
  await expect(page.getByLabel('Email')).toHaveValue('early@example.com');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Email or password is wrong.')).toBeVisible(); // it was really sent
});
