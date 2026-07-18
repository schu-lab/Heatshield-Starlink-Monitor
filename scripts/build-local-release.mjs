import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const platformByNode = { win32: 'windows', darwin: 'macos', linux: 'linux' }
const platform = platformByNode[process.platform]
if (!platform) throw new Error(`Unsupported release platform: ${process.platform}`)

const require = createRequire(import.meta.url)
const electronBuilder = require.resolve('electron-builder/cli.js')
const npmCliCandidates = [
  process.env.npm_execpath,
  join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  resolve(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
].filter((candidate) => candidate && existsSync(candidate))
const npmCli = npmCliCandidates[0]
if (!npmCli) throw new Error('Could not locate npm CLI for the release build')

const output = await mkdtemp(join(tmpdir(), 'heatshield-release-build-'))
try {
  run('application build', process.execPath, [npmCli, 'run', 'build'])
  run('native packaging', process.execPath, [
    electronBuilder,
    '--publish',
    'never',
    `--config.directories.output=${output}`
  ])
  run('release metadata', process.execPath, [resolve('scripts/create-release-metadata.mjs'), output, platform])
  run('release staging', process.execPath, [
    resolve('scripts/stage-release.mjs'),
    '--platform',
    platform,
    '--input',
    output
  ])
  run('release verification', process.execPath, [resolve('scripts/verify-release.mjs'), '--platform', platform])
} finally {
  await removeWithRetry(output)
}

function run(label, executable, args) {
  const result = spawnSync(executable, args, { cwd: process.cwd(), env: process.env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${label} failed with exit code ${result.status ?? 'unknown'}`)
}

async function removeWithRetry(path) {
  let lastError
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await rm(path, { recursive: true, force: true })
      return
    } catch (error) {
      lastError = error
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 125 * (attempt + 1)))
    }
  }
  throw lastError
}
