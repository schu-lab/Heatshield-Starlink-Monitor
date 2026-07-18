import { defineConfig } from '@playwright/test'

// Hosted Windows runners cold-start Electron and its native SQLite module far
// slower than a developer machine, and the suite is serial: a first-window
// wait that overruns in beforeAll takes every test down with it. Give CI more
// headroom and a retry rather than failing a release on runner weather.
const onCi = Boolean(process.env.CI)

export default defineConfig({
  testDir: './tests/e2e',
  // Generated artifacts live under one ignored folder instead of scattering
  // build caches and result directories across the project root.
  outputDir: '.cache/test-results',
  timeout: onCi ? 90_000 : 30_000,
  expect: { timeout: onCi ? 15_000 : 5_000 },
  fullyParallel: false,
  workers: 1,
  retries: onCi ? 2 : 0,
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure'
  }
})
