import { defineConfig } from '@playwright/test'

// Use a separate Compose project. Never register test users on the default port.
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:' + (process.env.E2E_PORT ?? '18080'),
    viewport: { width: 1366, height: 860 },
    screenshot: 'only-on-failure',
  },
})
