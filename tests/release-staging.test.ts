import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const version = JSON.parse(readFileSync(resolve('package.json'), 'utf8')).version as string
const packageNames = {
  windows: [`Heatshield-${version}-windows-x64.exe`, `Heatshield-${version}-windows-x64.zip`],
  macos: [`Heatshield-${version}-macos-x64.dmg`, `Heatshield-${version}-macos-x64.zip`],
  linux: [`Heatshield-${version}-linux-x64.AppImage`, `Heatshield-${version}-linux-x64.tar.gz`]
} as const

describe.each([
  ['0.1.4', 'stable'],
  ['0.1.4-rc.1', 'release-candidate'],
  ['0.1.4-beta.1', 'prerelease']
])('release identity: %s', (candidateVersion, expectedChannel) => {
  it(`classifies the version as ${expectedChannel}`, () => {
    const root = mkdtempSync(join(tmpdir(), 'heatshield-release-identity-test-'))
    try {
      writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({ name: 'heatshield', version: candidateVersion, build: { productName: 'Heatshield' } })
      )
      const moduleUrl = pathToFileURL(resolve('scripts/release-identity.mjs')).href
      const source = `import { readReleaseIdentity } from ${JSON.stringify(moduleUrl)}; console.log(JSON.stringify(await readReleaseIdentity(process.argv[1])))`
      const result = spawnSync(process.execPath, ['--input-type=module', '--eval', source, root], {
        encoding: 'utf8'
      })
      expect(result.status, result.stderr).toBe(0)
      expect(JSON.parse(result.stdout)).toMatchObject({
        version: candidateVersion,
        tag: `v${candidateVersion}`,
        channel: expectedChannel
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe.each(Object.keys(packageNames) as Array<keyof typeof packageNames>)('release staging: %s', (platform) => {
  it('stages and verifies the native package contract', () => {
    const fixture = makeFixture(platform)
    try {
      expect(run('scripts/stage-release.mjs', ['--platform', platform, '--input', fixture.input, '--release-root', fixture.releaseRoot]).status).toBe(0)
      expect(run('scripts/verify-release.mjs', ['--platform', platform, '--release-root', fixture.releaseRoot]).status).toBe(0)
      expect(readdirSync(join(fixture.releaseRoot, version, platform)).sort()).toEqual(fixture.files.sort())
    } finally {
      rmSync(fixture.root, { recursive: true, force: true })
    }
  })
})

it('rejects a release artifact changed after checksums were generated', () => {
  const fixture = makeFixture('windows')
  try {
    expect(run('scripts/stage-release.mjs', ['--platform', 'windows', '--input', fixture.input, '--release-root', fixture.releaseRoot]).status).toBe(0)
    writeFileSync(join(fixture.releaseRoot, version, 'windows', packageNames.windows[1]), 'tampered')
    expect(run('scripts/verify-release.mjs', ['--platform', 'windows', '--release-root', fixture.releaseRoot]).status).not.toBe(0)
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
})

function makeFixture(platform: keyof typeof packageNames): {
  root: string
  input: string
  releaseRoot: string
  files: string[]
} {
  const root = mkdtempSync(join(tmpdir(), 'heatshield-release-test-'))
  const input = join(root, 'input')
  const releaseRoot = join(root, 'release')
  mkdirSync(input)
  const files = [
    ...packageNames[platform],
    `heatshield-${version}-sbom-${platform}.cdx.json`,
    `heatshield-${version}-release-${platform}.json`,
    `SHA256SUMS-${version}-${platform}.txt`
  ]
  for (const name of packageNames[platform]) writeFileSync(join(input, name), `${platform}:${name}`)
  writeFileSync(
    join(input, `heatshield-${version}-sbom-${platform}.cdx.json`),
    JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.5', components: [] })
  )
  writeFileSync(
    join(input, `heatshield-${version}-release-${platform}.json`),
    JSON.stringify({ version, tag: `v${version}`, channel: 'stable', platform })
  )
  const checksummed = files.filter((name) => !name.startsWith('SHA256SUMS-'))
  const checksums = checksummed.map((name) => {
    const hash = createHash('sha256').update(readFileSync(join(input, name))).digest('hex')
    return `${hash}  ${name}`
  })
  writeFileSync(join(input, `SHA256SUMS-${version}-${platform}.txt`), `${checksums.join('\n')}\n`)
  return { root, input, releaseRoot, files }
}

function run(script: string, args: string[]): ReturnType<typeof spawnSync> {
  return spawnSync(process.execPath, [resolve(script), ...args], { encoding: 'utf8' })
}
