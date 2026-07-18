# Changelog

Notable user-facing and operational changes are recorded here. Heatshield uses
[Semantic Versioning](https://semver.org/).

## [0.1.4] — 2026-07-17

### Added

- Health-aware current-session states with definitions and technical next steps.
- Notification center, incident forensics, expandable charts, and detailed
  thermal-ribbon tooltips.
- Named field sessions with telemetry aggregates and scoped PDF reports.
- Database backup/restore, redacted diagnostic bundles, rotating logs, and a
  token-protected localhost telemetry API.
- Cross-platform CI, Electron E2E/accessibility coverage, production-scale
  database tests, hardened packaging, SBOMs, and release checksums.
- Versioned `release/<version>/<platform>` staging for installers, standalone
  packages, release manifests, SBOMs, and checksums.

### Changed

- Updated the top bar, live timestamp, compact operator actions, and system
  status presentation for faster scanning.
- Made the dashboard and PDF report share the same health-scoring model.
- Updated README screenshots, privacy disclosures, retention behavior, and
  release instructions for the current product.

### Security and reliability

- Enabled Electron sandboxing, context isolation, restrictive navigation/CSP,
  validated IPC inputs, Electron fuse hardening, and ASAR integrity checks.
- Added transactional database migrations, startup integrity checks, safe
  restore rollback, retention safeguards, and packaged-runtime smoke tests.

## [0.1.3]

- Previous MVP baseline.
