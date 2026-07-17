// Runs the database test suite under Electron's Node runtime, because
// better-sqlite3 is compiled against Electron's ABI (postinstall runs
// electron-builder install-app-deps) and cannot load in the system Node.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const electron = require('electron')

const result = spawnSync(electron, ['node_modules/vitest/vitest.mjs', 'run', 'tests/database.test.ts'], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
})
process.exit(result.status ?? 1)
