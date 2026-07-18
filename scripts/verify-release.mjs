import { createHash } from 'node:crypto'
import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { readReleaseIdentity } from './release-identity.mjs'

const platformByNode = { win32: 'windows', darwin: 'macos', linux: 'linux' }
const requiredPackages = {
  windows: ['.exe', '.zip'],
  macos: ['.dmg', '.zip'],
  linux: ['.AppImage', '.tar.gz']
}
const args = process.argv.slice(2)
const positionalPlatform = args[0] && !args[0].startsWith('--') ? args[0] : null
const platform = valueOf('--platform') ?? positionalPlatform ?? process.env.RELEASE_PLATFORM ?? platformByNode[process.platform]
if (!platform || !Object.hasOwn(requiredPackages, platform)) {
  throw new Error(`Unsupported release platform: ${platform ?? process.platform}`)
}

const releaseRoot = resolve(valueOf('--release-root') ?? join(process.cwd(), 'release'))
const identity = await readReleaseIdentity()
const { channel, tag, version } = identity
const releaseDirectory = join(releaseRoot, version, platform)
if (!(await stat(releaseDirectory).catch(() => null))?.isDirectory()) {
  throw new Error(`Release directory does not exist: ${releaseDirectory}`)
}

const files = (await readdir(releaseDirectory, { withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => entry.name)
  .sort()
for (const suffix of requiredPackages[platform]) {
  if (!files.some((name) => name.includes(`-${version}-${platform}-`) && name.endsWith(suffix))) {
    throw new Error(`Missing required ${version} ${platform} ${suffix} package in ${releaseDirectory}`)
  }
}

const manifestName = `SHA256SUMS-${version}-${platform}.txt`
if (!files.includes(manifestName)) throw new Error(`Missing checksum manifest: ${manifestName}`)
const checksumLines = (await readFile(join(releaseDirectory, manifestName), 'utf8'))
  .split(/\r?\n/)
  .filter(Boolean)
const checksummed = new Set()
for (const line of checksumLines) {
  const match = /^([0-9a-f]{64}) {2}(.+)$/i.exec(line)
  if (!match) throw new Error(`Malformed checksum line: ${line}`)
  const [, expected, name] = match
  if (name !== basename(name)) throw new Error(`Unsafe checksum path: ${name}`)
  const path = join(releaseDirectory, name)
  if (!(await stat(path).catch(() => null))?.isFile()) throw new Error(`Checksummed file is missing: ${name}`)
  const actual = createHash('sha256').update(await readFile(path)).digest('hex')
  if (actual !== expected.toLowerCase()) throw new Error(`SHA-256 mismatch: ${name}`)
  checksummed.add(name)
}

for (const name of files.filter((file) => file !== manifestName)) {
  if (!checksummed.has(name)) throw new Error(`Release artifact is not covered by the checksum manifest: ${name}`)
}

const sbomName = `heatshield-${version}-sbom-${platform}.cdx.json`
if (!files.includes(sbomName)) throw new Error(`Missing CycloneDX SBOM in ${releaseDirectory}: ${sbomName}`)
const sbom = JSON.parse(await readFile(join(releaseDirectory, sbomName), 'utf8'))
if (sbom.bomFormat !== 'CycloneDX' || !sbom.specVersion || !Array.isArray(sbom.components)) {
  throw new Error(`Invalid CycloneDX SBOM: ${sbomName}`)
}

const releaseManifestName = `heatshield-${version}-release-${platform}.json`
if (!files.includes(releaseManifestName)) {
  throw new Error(`Missing release manifest in ${releaseDirectory}: ${releaseManifestName}`)
}
const releaseManifest = JSON.parse(await readFile(join(releaseDirectory, releaseManifestName), 'utf8'))
if (
  releaseManifest.version !== version ||
  releaseManifest.tag !== tag ||
  releaseManifest.channel !== channel ||
  releaseManifest.platform !== platform
) {
  throw new Error(`Release manifest identity does not match package.json: ${releaseManifestName}`)
}

console.log(
  `Verified ${version} (${channel}) for ${platform}: ${files.length} files, ${checksummed.size} checksums, ${sbom.components.length} SBOM components`
)

function valueOf(flag) {
  const index = args.indexOf(flag)
  if (index === -1) return null
  const value = args[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`)
  return value
}
