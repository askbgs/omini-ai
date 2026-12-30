import { defineConfig } from '@playwright/test';

// Needs the full stack running with EMAIL_TRANSPORT=file (see docs/DEVELOPMENT.md).
export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/setup.ts',
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    locale: 'en-US',
    trace: 'retain-on-failure',
    // In visitors.spec.ts a made-up website loads our chat from localhost, which Chrome forbids for real ones.
    launchOptions: { executablePath: process.env.CHROME_PATH, args: ['--disable-features=LocalNetworkAccessChecks'] },
  },
});
