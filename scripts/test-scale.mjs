import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const electron = require('electron')
const result = spawnSync(electron, ['node_modules/vitest/vitest.mjs', 'run', 'tests/database-scale.test.ts'], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', HEATSHIELD_SCALE_TEST: '1' }
})
process.exit(result.status ?? 1)
