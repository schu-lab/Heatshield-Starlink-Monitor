import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { readReleaseIdentity } from './release-identity.mjs'

const dist = process.argv[2] ?? join(process.cwd(), 'dist')
const platformByNode = { win32: 'windows', darwin: 'macos', linux: 'linux' }
const platformLabel = process.argv[3] ?? process.env.RELEASE_PLATFORM ?? platformByNode[process.platform] ?? ''
if (!['windows', 'macos', 'linux'].includes(platformLabel)) {
  throw new Error(`Unsupported release platform: ${platformLabel || process.platform}`)
}
const identity = await readReleaseIdentity()
const { channel, packageName, productName, tag, version } = identity
const npmCliCandidates = [
  process.env.npm_execpath,
  join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  resolve(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
].filter((candidate) => candidate && existsSync(candidate))
const npmCli = npmCliCandidates[0]
if (!npmCli) throw new Error('Could not locate npm CLI to generate the release SBOM')
const sbom = spawnSync(process.execPath, [npmCli, 'sbom', '--omit=dev', '--sbom-format', 'cyclonedx'], {
  encoding: 'utf8',
  maxBuffer: 20 * 1024 * 1024
})
if (sbom.status !== 0) throw new Error(sbom.error?.message || sbom.stderr || 'npm sbom failed')
const sbomName = `heatshield-${version}-sbom-${platformLabel}.cdx.json`
await writeFile(join(dist, sbomName), sbom.stdout, 'utf8')

const extensions = ['.exe', '.dmg', '.AppImage', '.zip', '.tar.gz', '.blockmap', '.yml', '.json']
const distributables = (await readdir(dist, { withFileTypes: true }))
  .filter(
    (entry) =>
      entry.isFile() &&
      !entry.name.startsWith('builder-') &&
      extensions.some((extension) => entry.name.endsWith(extension))
  )
  .map((entry) => entry.name)
  .sort()

const releaseManifestName = `heatshield-${version}-release-${platformLabel}.json`
await writeFile(
  join(dist, releaseManifestName),
  `${JSON.stringify(
    {
      schemaVersion: 1,
      packageName,
      productName,
      version,
      tag,
      channel,
      platform: platformLabel,
      generatedAt: new Date().toISOString(),
      artifacts: distributables
    },
    null,
    2
  )}\n`,
  'utf8'
)

const files = [...distributables, releaseManifestName].sort()

const checksums = await Promise.all(
  files.map(async (name) => `${createHash('sha256').update(await readFile(join(dist, name))).digest('hex')}  ${name}`)
)
await writeFile(join(dist, `SHA256SUMS-${version}-${platformLabel}.txt`), `${checksums.join('\n')}\n`, 'utf8')
