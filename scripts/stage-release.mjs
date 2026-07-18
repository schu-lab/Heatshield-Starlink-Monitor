import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import { readReleaseIdentity } from './release-identity.mjs'

const PLATFORM_BY_NODE = { win32: 'windows', darwin: 'macos', linux: 'linux' }
const REQUIRED_PACKAGES = {
  windows: ['.exe', '.zip'],
  macos: ['.dmg', '.zip'],
  linux: ['.AppImage', '.tar.gz']
}
const ARTIFACT_SUFFIXES = [
  '.exe',
  '.dmg',
  '.AppImage',
  '.zip',
  '.tar.gz',
  '.blockmap',
  '.yml',
  '.yaml',
  '.json',
  '.txt'
]

const args = process.argv.slice(2)
const positionalPlatform = args[0] && !args[0].startsWith('--') ? args[0] : null
const platform = valueOf('--platform') ?? positionalPlatform ?? process.env.RELEASE_PLATFORM ?? PLATFORM_BY_NODE[process.platform]
if (!platform || !Object.hasOwn(REQUIRED_PACKAGES, platform)) {
  throw new Error(`Unsupported release platform: ${platform ?? process.platform}`)
}

const input = resolve(valueOf('--input') ?? join(process.cwd(), 'dist'))
const releaseRoot = resolve(valueOf('--release-root') ?? join(process.cwd(), 'release'))
const { version } = await readReleaseIdentity()
const output = resolve(releaseRoot, version, platform)
const outputRelative = relative(releaseRoot, output)
if (!outputRelative || outputRelative.startsWith('..') || isAbsolute(outputRelative)) {
  throw new Error(`Refusing to stage outside the release folder: ${output}`)
}
if (!(await stat(input).catch(() => null))?.isDirectory()) {
  throw new Error(`Release input directory does not exist: ${input}`)
}

const entries = await readdir(input, { withFileTypes: true })
const artifacts = entries
  .filter(
    (entry) =>
      entry.isFile() &&
      !entry.name.startsWith('builder-') &&
      ARTIFACT_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))
  )
  .map((entry) => entry.name)
  .sort()

for (const suffix of REQUIRED_PACKAGES[platform]) {
  if (!artifacts.some((name) => name.includes(`-${version}-${platform}-`) && name.endsWith(suffix))) {
    throw new Error(`Missing required ${version} ${platform} ${suffix} package in ${input}`)
  }
}
const checksumName = `SHA256SUMS-${version}-${platform}.txt`
if (!artifacts.includes(checksumName)) {
  throw new Error(`Missing SHA-256 checksum manifest in ${input}: ${checksumName}`)
}
const sbomName = `heatshield-${version}-sbom-${platform}.cdx.json`
if (!artifacts.includes(sbomName)) {
  throw new Error(`Missing CycloneDX SBOM in ${input}: ${sbomName}`)
}
const releaseManifestName = `heatshield-${version}-release-${platform}.json`
if (!artifacts.includes(releaseManifestName)) {
  throw new Error(`Missing release manifest in ${input}: ${releaseManifestName}`)
}

await rm(output, { recursive: true, force: true })
await mkdir(output, { recursive: true })
await Promise.all(artifacts.map((name) => copyFile(join(input, name), join(output, name))))

if (args.includes('--clean-input')) {
  const defaultInput = resolve(process.cwd(), 'dist')
  if (input !== defaultInput || basename(input).toLowerCase() !== 'dist') {
    throw new Error(`Refusing to clean a non-default input directory: ${input}`)
  }
  await rm(input, { recursive: true, force: true })
}

console.log(`Staged ${artifacts.length} ${platform} release artifacts in ${output}`)

function valueOf(flag) {
  const index = args.indexOf(flag)
  if (index === -1) return null
  const value = args[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`)
  return value
}
