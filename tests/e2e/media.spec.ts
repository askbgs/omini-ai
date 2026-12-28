import { expect, test, type Cookie, type Page } from '@playwright/test';
// @ts-expect-error plain JavaScript, shared with the API tests
import { picture } from '../fake-media.mjs';
import { execFileSync } from 'node:child_process';
import { newEmail, register } from './helpers';

// Runs after chat.spec.ts, which connects the stand-in for OpenRouter. One account for all tests, because sign-ups are rate limited.
const email = newEmail('studio');
let cookies: Cookie[] = [];
const signIn = async (page: Page, balance: number) => {
  if (cookies.length) await page.context().addCookies(cookies);
  else { await register(page, 'Studio', email); cookies = await page.context().cookies(); }
  execFileSync('psql', [process.env.DATABASE_URL!, '-qc', `UPDATE credit_wallets SET plan_balance = 0, balance = ${balance * 1000} WHERE organization_id IN (SELECT organization_id FROM organization_members m JOIN users u ON u.id = m.user_id WHERE u.email = '${email}')`]);
  await page.goto('/');
};

const png = (name: string, seed = 1) => ({ name, mimeType: 'image/png', buffer: picture(seed, 200, 200) as Buffer });
const problems: string[] = [];
test.beforeEach(({ page }) => { problems.length = 0; page.on('console', (m) => { if (m.type() === 'error' && /Content Security|hydrat/i.test(m.text())) problems.push(m.text()); }); });
test.afterEach(() => { expect(problems).toEqual([]); });

const credits = async (page: Page) => { await page.reload(); return Number((await page.getByRole('link', { name: /credits$/ }).innerText()).replace(/[^\d.]/g, '')); };
const loaded = (page: Page) => expect.poll(() => page.locator('main img').evaluateAll((all) => all.length > 0 && all.every((i) => (i as HTMLImageElement).naturalWidth > 0))).toBe(true);

test('image studio: price first, then pictures, editing and the library', async ({ page }) => {
  await signIn(page, 1000);
  await page.goto('/images');
  const start = page.getByRole('button', { name: /^Make image/ });
  await expect(start).toBeDisabled();
  await page.getByLabel('Description').fill('tea');
  await page.getByRole('button', { name: 'Improve description' }).click();
  await expect(page.getByLabel('Description')).toHaveValue(/milk tea/);
  await expect(page.getByText('36 credits ($0.036)')).toBeVisible();
  await page.getByText('2', { exact: true }).click();
  await expect(page.getByText('72 credits ($0.072)')).toBeVisible();
  await page.getByText('16:9').click();
  await start.click();
  await expect(page.getByText(/48 credits \(\$0\.048\)/)).toBeVisible({ timeout: 20_000 });
  await loaded(page);
  expect(await credits(page)).toBeGreaterThan(940);

  // Open one large, name it, put it in a folder, then edit it.
  await page.getByRole('button', { name: /^Open / }).first().click();
  const viewer = page.getByRole('dialog');
  await expect(viewer.getByRole('link', { name: 'Download' })).toHaveAttribute('href', /response-content-disposition=attachment/);
  const download = page.waitForEvent('download');
  await viewer.getByRole('link', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.png$/);
  await viewer.getByLabel('Name').fill('Tea poster');
  await viewer.getByLabel('Name').press('Enter');
  await expect(page.getByLabel('Open Tea poster')).toBeAttached();
  await viewer.getByRole('link', { name: 'Change this picture' }).click();
  await expect(page.getByLabel('What do you want to do?')).toHaveValue('EDIT');
  await expect(page.getByRole('button', { name: /^Remove picture Tea poster/ })).toBeVisible();
  await page.getByLabel('Description').fill('Make the sky green');
  await start.click();
  await expect(page.getByText('Make the sky green').nth(1)).toBeVisible();
  await expect(page.getByText(/24 credits/)).toBeVisible({ timeout: 20_000 });

  await page.getByRole('link', { name: 'My Creations' }).click();
  await expect(page.getByRole('button', { name: /^Open / })).toHaveCount(3);
  await loaded(page);
  await page.getByRole('button', { name: 'Favourite: Tea poster' }).click();
  await page.getByRole('button', { name: 'Favourites' }).click();
  await expect(page.getByRole('button', { name: /^Open / })).toHaveCount(1);
  await page.getByRole('button', { name: 'New folder' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Tea shop');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Nothing here.')).toBeVisible();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByLabel('Search names and descriptions').fill('green');
  await expect(page.getByRole('button', { name: /^Open / })).toHaveCount(1);
  await page.getByRole('button', { name: /^Open / }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Nothing here.')).toBeVisible();
});

test('image studio: a failure says so and costs nothing; bad files are refused', async ({ page }) => {
  await signIn(page, 500);
  const before = await credits(page);
  await page.goto('/images');
  await page.getByLabel('Description').fill('[refused] something');
  await page.getByRole('button', { name: /^Make image/ }).click();
  await expect(page.getByText('You were not charged.')).toBeVisible({ timeout: 20_000 });
  expect(await credits(page)).toBe(before);
  await page.getByRole('button', { name: 'Add: Reference pictures' }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'evil.png', mimeType: 'image/png', buffer: Buffer.from('<svg onload="alert(1)"/>') });
  await expect(page.getByText(/not a picture OmniAI can read/)).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(png('mine.png'));
  await expect(page.getByRole('button', { name: 'Remove picture mine.png' })).toBeVisible();
});

test('video studio: nothing is shown before it is ready, and a notification follows', async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, 1000);
  await page.goto('/videos');
  await page.getByLabel('Description').fill('Boats leave the harbour');
  const start = page.getByRole('button', { name: /^Make video/ });
  await expect(page.getByText('144 credits ($0.144)')).toBeVisible();
  const length = page.getByRole('slider', { name: 'Length' });
  await length.press('ArrowRight');
  await expect(length).toHaveAttribute('aria-valuetext', '6 s');
  await expect(page.getByText('216 credits ($0.216)')).toBeVisible();
  await length.press('Home');
  await expect(page.getByText('144 credits ($0.144)')).toBeVisible();
  await page.getByText('With sound').click();
  await expect(page.getByText('240 credits ($0.240)')).toBeVisible();
  await page.getByText('With sound').click();
  await start.click();
  await expect(page.getByText(/The video is being made/)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('main video')).toHaveCount(0);
  await expect(page.locator('main video')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => page.locator('main video').evaluate((v) => (v as HTMLVideoElement).duration)).toBeCloseTo(4, 0);
  await page.reload();
  await page.getByRole('button', { name: /Notifications/ }).click();
  await expect(page.getByText('Your video is ready: Boats leave the harbour')).toBeVisible();
});

test('storyboard: the AI plans, the person edits, and a scene is filmed with a character', async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, 1000);
  await page.goto('/videos/characters');
  await page.getByRole('button', { name: 'New character' }).click();
  await page.getByRole('button', { name: 'Add: Picture' }).click();
  await page.locator('input[type=file]').setInputFiles(png('nila.png', 3));
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Nila');
  await page.getByLabel('What do they look like?').fill('red scarf');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('red scarf')).toBeVisible();

  await page.getByRole('link', { name: 'Storyboards' }).click();
  await page.getByLabel('What is the story?').fill('A morning at the harbour');
  await page.getByText('3', { exact: true }).click();
  await page.getByRole('button', { name: 'Plan the scenes' }).click();
  await expect(page.getByLabel(/^Description of scene/)).toHaveCount(3, { timeout: 20_000 });
  await page.getByRole('button', { name: 'Nila' }).first().click();
  await page.getByLabel('Title of scene 1').fill('First light');
  await page.getByRole('button', { name: 'Move scene 1 down' }).click();
  await expect(page.getByLabel('Title of scene 2')).toHaveValue('First light');
  await page.getByRole('button', { name: /^Film this scene/ }).nth(1).click();
  await expect(page.getByText(/The video is being made/)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('main video')).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await expect(page.getByLabel('Title of scene 2')).toHaveValue('First light');
  await expect(page.locator('main li').nth(1).locator('video')).toBeVisible();
});

test('the studios fit a phone, a tablet and a laptop in every language', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, 1000);
  await page.goto('/videos/storyboards');
  await page.getByLabel('What is the story?').fill('A tea shop');
  await page.getByRole('button', { name: 'Plan the scenes' }).click();
  await expect(page.getByLabel('Title of scene 1')).toBeVisible({ timeout: 20_000 });
  const board = new URL(page.url()).pathname;
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const locale of ['en', 'ta', 'si']) {
      await page.context().addCookies([{ name: 'locale', value: locale, url: page.url() }]);
      for (const path of ['/images', '/images?op=ENLARGE', '/videos', '/videos/characters', board, '/library']) {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} at ${width} in ${locale}`).toBeLessThanOrEqual(0);
      }
    }
  }
});
