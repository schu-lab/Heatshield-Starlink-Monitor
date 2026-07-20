# Release artifacts

This is Heatshield's single staging area for distributable builds. Generated
packages are ignored by Git; this guide is the only tracked file in the folder.

```text
release/
└── <version>/             # exact package.json version, e.g. 0.1.5
    ├── windows/           # NSIS installer (.exe) + standalone archive (.zip)
    ├── macos/             # installer (.dmg) + standalone app archive (.zip)
    └── linux/             # standalone AppImage + portable archive (.tar.gz)
```

Each platform folder also contains a versioned release manifest, CycloneDX
SBOM, SHA-256 checksum file, and any updater metadata emitted by
electron-builder. The version in `package.json` controls every folder and
filename; the tag must match it with a `v` prefix.

Use a normal SemVer value such as `0.1.5` for a stable release. Use a value such
as `0.1.5-rc.1` for a release candidate. The latter is staged under
`release/0.1.5-rc.1/`, recorded as `release-candidate` in its manifest, expects
tag `v0.1.5-rc.1`, and is published by CI as a GitHub prerelease.

Run `npm run release:local` to rebuild the folder for the current operating
system; the command verifies package presence, the SBOM, and every checksum
before it succeeds. Run `npm run release:verify` to recheck an existing folder.
A Windows machine cannot produce the signed/notarized macOS package;
the tagged GitHub Actions release workflow builds each platform natively and
assembles all three folders before publishing the release assets.

Do not commit the generated installers or archives. GitHub Releases is the
distribution source; this folder is a local/CI staging layout.
