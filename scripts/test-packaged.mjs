import { constants } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

const root = process.argv[2] ?? join(process.cwd(), 'dist')
const executable = await findExecutable(root)
if (!executable) throw new Error(`Could not find a packaged Heatshield executable under ${root}`)

const userData = await mkdtemp(join(tmpdir(), 'heatshield-packaged-smoke-'))
const marker = join(userData, 'smoke-result.json')
let childOutput = ''
const child = spawn(executable, [`--user-data-dir=${userData}`], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...process.env,
    ELECTRON_ENABLE_LOGGING: '1',
    HEATSHIELD_E2E: '1',
    HEATSHIELD_SMOKE_MARKER: marker
  }
})
for (const stream of [child.stdout, child.stderr]) {
  stream.on('data', (chunk) => {
    childOutput = `${childOutput}${chunk}`.slice(-16_000)
  })
}
try {
  const result = await waitForMarker(marker, child, 60_000)
  if (result.title !== 'Heatshield') throw new Error(`Unexpected packaged window title: ${result.title}`)
  if (result.schemaVersion !== 3) throw new Error(`Unexpected packaged schema version: ${result.schemaVersion}`)
} catch (error) {
  if (childOutput.trim()) console.error(`Packaged application output:\n${childOutput.trim()}`)
  throw error
} finally {
  await stopChild(child)
  await removeWithRetry(userData)
}

async function stopChild(process) {
  if (process.exitCode !== null) return
  const exited = once(process, 'exit')
  process.kill()
  if (process.exitCode === null) await Promise.race([exited, delay(5_000)])
}

async function removeWithRetry(path) {
  let lastError
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await rm(path, { recursive: true, force: true })
      return
    } catch (error) {
      lastError = error
      await delay(125 * (attempt + 1))
    }
  }
  throw lastError
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function waitForMarker(path, process, timeoutMs) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      return JSON.parse(await readFile(path, 'utf8'))
    } catch {
      if (process.exitCode !== null) throw new Error(`Packaged Heatshield exited before smoke test completed (${process.exitCode})`)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
  throw new Error('Timed out waiting for packaged Heatshield smoke test')
}

async function findExecutable(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      const nested = await findExecutable(path)
      if (nested) return nested
      continue
    }
    const name = basename(path).toLowerCase()
    const candidate =
      (process.platform === 'win32' && name === 'heatshield.exe') ||
      (process.platform === 'darwin' && name === 'heatshield' && path.includes('.app')) ||
      (process.platform === 'linux' && name === 'heatshield' && path.includes('unpacked'))
    if (!candidate) continue
    try {
      await access(path, constants.X_OK)
      return path
    } catch {
      // Continue searching for the executable rather than an identically named resource.
    }
  }
  return null
}
