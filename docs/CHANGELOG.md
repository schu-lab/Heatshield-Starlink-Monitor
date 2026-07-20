# Changelog

Notable user-facing and operational changes are recorded here. Heatshield uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.5] — 2026-07-19

### Added

- Raspberry Pi touchscreen kiosk mode: `--kiosk` fullscreen launch, a compact
  1024x600 operator layout, touch-sized controls, native finger scrolling with
  mouse drag scrolling, a Zulu clock, and a confirm-to-quit control.
- 14-day and 30-day dashboard, telemetry, and API ranges, aggregated inside
  SQLite so long windows stay responsive on Raspberry Pi hardware.
- Steam Deck kiosk support: the compact operator layout now covers the
  1280x800 panel, with AppImage build and desktop-launcher notes in the README.
  Electron 39 follows the active Linux display session automatically, including
  the Wayland default in SteamOS 3.8 and the optional X11 session.

### Changed

- CSV export streams to disk and PDF reports read normalized columns only, so a
  30-day export no longer materializes every stored payload in memory.
- Generated caches and test artifacts are written to `.cache/`, and
  `CHANGELOG.md`, `ROADMAP.md`, and `SECURITY.md` moved to `docs/`.
- The default application menu is removed on Windows and Linux, where it is
  drawn inside the window and cost a row of an 800px kiosk panel. macOS keeps
  its menu, which lives in the system bar and carries the standard Quit and
  clipboard accelerators.
- Desktop windows keep a taller minimum height so resizing one never silently
  turns on the compact kiosk layout.

### Fixed

- Thermal flags no longer disappear from 14d/30d ribbon buckets that also
  contain nominal samples.
- A single failed poll no longer marks an entire multi-hour chart bucket
  unreachable and discards its telemetry.
- Leaving fullscreen on a display the size of the kiosk window no longer pushes
  the footer, including Quit and the export controls, off-screen.
- The fullscreen control now exits window-manager fullscreen, not only kiosk
  mode.
- Resizing a desktop window below the compact breakpoint no longer disables
  text selection or hides the live status line and database path.
- Heatshield now reports why it could not start. A database that failed its
  integrity check previously left the process running with no window and no
  message, and the restore command that would recover it lives behind the
  window the failure denied.
- The 7-day dashboard range no longer re-reads and re-folds every sample in its
  window on each five-second refresh. It sat just below the SQL aggregation
  threshold and held 17.6% of a CPU core indefinitely on a Steam Deck, against
  3.5% for the longer 30-day range.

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
