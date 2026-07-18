const platform = process.argv[2] ?? process.env.RELEASE_PLATFORM
if (!['windows', 'macos', 'linux'].includes(platform)) {
  throw new Error(`Unsupported release platform: ${platform ?? 'missing'}`)
}

const required = {
  windows: ['CSC_LINK', 'CSC_KEY_PASSWORD'],
  macos: [
    'CSC_LINK',
    'CSC_KEY_PASSWORD',
    'APPLE_ID',
    'APPLE_APP_SPECIFIC_PASSWORD',
    'APPLE_TEAM_ID'
  ],
  linux: []
}[platform]
const missing = required.filter((name) => !process.env[name]?.trim())
if (missing.length > 0) {
  throw new Error(`Missing ${platform} release signing configuration: ${missing.join(', ')}`)
}

console.log(required.length > 0 ? `${platform} release signing configuration is present` : 'Linux release needs no signing secrets')
