# Security policy

## Supported versions

Security fixes are applied to the latest released `0.1.x` version. Pre-release
builds and older snapshots should be upgraded before troubleshooting.

## Reporting a vulnerability

Please use GitHub's private **Security → Report a vulnerability** flow for this
repository. Do not include API tokens, coordinates, hardware identifiers,
database contents, or diagnostic bundles in a public issue.

Include the Heatshield version, operating system, reproduction steps, and the
smallest redacted evidence needed to demonstrate impact. The project will
confirm receipt, assess affected versions, and coordinate disclosure after a
fix is available.

## Security boundaries

Heatshield's collector is read-only toward the Starlink terminal. The optional
HTTP API binds to localhost, requires a generated bearer token, and omits CORS
headers. Release packages are expected to pass the repository's signing,
checksum, SBOM, E2E, and packaged-runtime gates before publication.
