import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

export async function readReleaseIdentity(projectRoot = process.cwd()) {
  const manifestPath = join(resolve(projectRoot), 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const version = manifest.version
  if (typeof version !== 'string' || !SEMVER_PATTERN.test(version)) {
    throw new Error(`package.json contains an invalid SemVer version: ${String(version)}`)
  }

  const prerelease = version.match(/-([^+]+)/)?.[1] ?? null
  const channel = prerelease
    ? prerelease.split('.').some((identifier) => identifier.toLowerCase() === 'rc')
      ? 'release-candidate'
      : 'prerelease'
    : 'stable'

  return {
    packageName: manifest.name,
    productName: manifest.build?.productName ?? manifest.name,
    version,
    tag: `v${version}`,
    channel
  }
}
