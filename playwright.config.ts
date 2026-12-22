import { defineConfig } from '@playwright/test'
import { loadEnv } from 'vite'

// Drives the production build in an installed Chrome against the local
// Supabase stack. `npm run db:start` and `npm run db:env` come first.
Object.assign(process.env, loadEnv('test', '.', ''))

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  workers: 5,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    // A missing button should fail in seconds, not at the end of the test.
    actionTimeout: 8_000,
    navigationTimeout: 15_000,
    channel: process.env.E2E_CHANNEL ?? 'chrome',
    locale: 'en-GB',
    timezoneId: 'Asia/Kolkata',
    permissions: ['clipboard-read', 'clipboard-write'],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node scripts/copy-assets.mjs && npx vite build --mode test --outDir node_modules/.e2e --emptyOutDir && node tests/e2e/server.mjs',
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 90_000,
  },
})
