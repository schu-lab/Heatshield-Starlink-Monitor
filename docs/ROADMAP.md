# Heatshield roadmap

Heatshield 0.1.5 is an MVP release candidate. The core product is implemented:
local gRPC collection, SQLite history, live health scoring, thermal and outage
analysis, incident forensics, sessions, diagnostics, exports, a tray workflow,
and hardened cross-platform packaging.

This file tracks remaining product work only. Completed implementation history
belongs in Git rather than an ever-growing checklist.

## Release gate

- [ ] Run the full Windows, macOS, and Linux CI matrix on the release branch.
- [ ] Confirm packaged-runtime smoke tests on all three platforms.
- [ ] Configure Windows signing and macOS signing/notarization secrets.
- [ ] Tag `v0.1.5` only after the release workflow is green.

## Next product priorities

### Satellite handoff correlation

- Detect likely serving-satellite changes from the inferred TLE sky model.
- Mark candidate handoffs on latency and drop-rate charts.
- Keep the UI explicit that satellite identity is inferred, not reported by the
  terminal.

### Route visualization

- Render per-sample GPS points for moving field sessions when dish GPS is
  available.
- Avoid drawing a route from a static manual-coordinate fallback.
- Add privacy-aware route export only after redaction and retention behavior are
  defined.

### Optional router-side benchmark

- Investigate the firmware-dependent Starlink router speed-test RPC.
- If reliable, compare router-side results with Heatshield's existing
  computer-to-Cloudflare benchmark.
- Preserve the read-only collector boundary and degrade cleanly when the RPC is
  unavailable.

## Deliberately out of scope

- Starlink account or cloud API integration.
- Dish reboot, stow, configuration, or other mutating commands.
- LAN-exposed telemetry API; the current API remains localhost-only.
- Weather forecasting until a trustworthy, privacy-conscious use case exists.
- A 3D globe before the simpler handoff and route views prove useful.
