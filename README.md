<div align="center">

# 🛰️ Heatshield

**A read-only, local-first desktop monitor for Starlink Mini.**

Polls your dish on the LAN every five seconds, records every sample to a local SQLite
database, opens and closes alert events automatically, and surfaces recurring heat
behavior in a daily-aligned thermal ribbon. It attributes offline time to heat versus
everything else.

![Heatshield 0.1.4 showing live health, the health-aware current-session bar, telemetry charts, downtime attribution, and the thermal ribbon](docs/images/dashboard.png)

</div>

---

## Contents

- [What it does](#what-it-does)
- [What an overheat looks like](#what-an-overheat-looks-like)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Building a release](#building-a-release)
- [Configuration](#configuration)
- [Using Heatshield](#using-heatshield)
- [Alerts](#alerts)
- [Where your data lives](#where-your-data-lives)
- [Troubleshooting](#troubleshooting)
- [Testing](#testing)
- [Known limitations](#known-limitations)
- [Credits & license](#credits--license)

---

## What it does

- **Live telemetry console** — a live health score, health-aware current-session status, and throughput, latency, drop, and power charts refreshed every 5 seconds. Hover or focus the session bar for status definitions and technical next steps; expand any chart for a larger operator view.
- **Thermal ribbon** — aligns multi-day data by hour so a recurring afternoon throttle pattern stands out at a glance. Buckets with no samples are labeled *Not collecting*, and every cell exposes its UTC interval and worst state on hover or keyboard focus.
- **Downtime and recovery attribution** — merges related outages, separates **thermal versus other causes**, counts heat-throttled time separately, and summarizes how thermal shutdowns recover.
- **Events and incident forensics** — persists alert lifecycles, shows unread/flagged events in the notification center, and opens a focused telemetry window around any incident.
- **Dish insights** — a live firmware-provided SNR obstruction map, hardware/firmware, alignment, GPS readiness, connected routers, boot timing, dish outage history, and an inferred Starlink sky overlay from cached public TLE data.
- **Sessions and local history** — records every sample to SQLite, supports named field-test windows with aggregates and session PDF reports, and keeps history for 30 days by default (configurable up to 10 years). A Windows/macOS login item can start packaged builds minimized to the tray.
- **Operator tools** — a Cloudflare HTTP speed test, host-side ping/traceroute/DNS diagnostics, CSV/PDF export, database backup/restore, and an optional token-protected read-only API on localhost.
- **Automatic alerts** — unreachable dish, thermal throttle/shutdown, high latency, high drop rate, obstruction, non-connected states, and native alert flags reported by supported Starlink firmware.

Heatshield is **read-only toward the dish**: it queries status, history, obstruction, location, and diagnostic data but never reboots, stows, or reconfigures the terminal and never uses a Starlink account or cloud API. Charts and history contain only samples collected from your dish. The satellite overlay fetches public TLE data from CelesTrak, and the speed test and host diagnostics generate network traffic only when you open those tools.

## What an overheat looks like

When a Starlink Mini overheats, the official app tells you almost nothing: the dish is **Offline**, labelled *Overheated*, and that is the whole story. A thermal camera pointed at the same dish shows why — the panel face is sitting at **58.2 °C** in direct sun.

| The Starlink app's version | The same dish, thermal camera |
| --- | --- |
| ![Starlink app showing the Mini offline and overheated](docs/images/Starlink-Mini-Overheat-Status.jpg) | ![Thermal camera image of an overheating Starlink Mini](docs/images/Thermal-Starlink-Mini.jpg) |

Neither view tells you *when* it started, how long it lasted, whether it had happened before, or what the link was doing on the way down. That is the gap Heatshield fills.

The screenshots below are that same event, recorded on **6 July 2026** and read back out of the local SQLite database. Heatshield opened six `thermal_throttle` events and three `thermal_shutdown` events, and every chart carries a marker at each one — **orange for throttling, red for shutdown**:

![Throughput, latency, drop rate and power draw during a real thermal shutdown, annotated with throttle and shutdown markers](docs/images/overheat-markers.png)

Read left to right, that is the whole failure: throttle markers appear first while throughput is still limping along, then the shutdown markers land, downlink collapses to **0 Mbps**, and drop rate pins at **100%** until the dish cools off and recovers on its own.

## Screenshots

| Thermal ribbon | Insights & sky map |
| --- | --- |
| ![Thermal ribbon aligning three days by hour, with the 6 July throttle and shutdown buckets standing out](docs/images/thermal-ribbon.png) | ![Insights view with the live SNR obstruction sky map, dish hardware, alignment and GPS readiness](docs/images/insights-skymap.png) |

The ribbon is the view that earns its keep over time: rows are aligned by hour, so a heat problem that recurs every afternoon lines up into a vertical stripe instead of hiding in a week of scrolling.

| Telemetry viewer | PDF health report |
| --- | --- |
| ![Telemetry viewer with a thermal shutdown sample expanded to show its flags and stored gRPC payload snapshot](docs/images/telemetry-viewer.png) | ![Exported health report scoring the window 24 out of 100 with critical thermal findings](docs/images/pdf-report.png) |

Selecting any sample reveals its normalized flags and stored gRPC payload snapshot, and the exported report turns the same window into findings with real start times and durations. To keep long-running databases bounded, Heatshield trims repeating `get_history` ring-buffer arrays after their latest values have been normalized into telemetry columns.

> Screenshots not showing? They live in [`docs/images/`](docs/images/) — see that folder's README for the capture guide.

## Quick start

**Requirements**

- Windows, macOS, or Linux
- [Node.js](https://nodejs.org/) 20 or newer
- A network route to the dish at `192.168.100.1` (for live telemetry)

**Run it**

```powershell
npm install
npm run dev
```

That's it. `npm install` also rebuilds the native SQLite module for Electron (via `postinstall`). The app launches normally even when the dish is offline — you just won't see live samples until it can reach the dish.

## Building a release

```powershell
npm run build         # type-check + compile main and renderer
npm run pack          # create a fuse-hardened unpacked app for smoke testing
npm run release:local # package this OS into release/<version>/<platform>/
npm run release:verify # recheck this version's current-OS release folder
```

`release/` is the single human-facing staging area. A local build can package only its current operating system; the tagged CI workflow builds all three natively and assembles this layout:

| Folder | Installer | Standalone / portable |
| --- | --- | --- |
| `release/<version>/windows/` | NSIS `.exe` | `.zip` |
| `release/<version>/macos/` | `.dmg` | `.zip` app archive |
| `release/<version>/linux/` | — | `.AppImage` and `.tar.gz` |

The version in `package.json` is the single source of truth for the folder, installer and archive names, release manifest, SBOM, checksum manifest, expected Git tag, and GitHub release title. The current `0.1.4` Windows build therefore lands in `release/0.1.4/windows/`. Every platform folder includes those identity and integrity files plus applicable updater metadata. `npm run release:local` builds in an operating-system temporary directory and removes that intermediate output after staging succeeds, so the repository is left with only `release/<version>/<platform>/`. See [`release/README.md`](release/README.md) for the artifact contract.

Packaged builds disable Electron's run-as-Node, `NODE_OPTIONS`, and CLI inspector fuses; enforce ASAR-only loading and embedded ASAR integrity; and retain Chromium sandboxing and context isolation.

Pushing the exact tag for the package version (for example, `v0.1.4`) runs the cross-platform release workflow. Use a SemVer prerelease such as `0.1.4-rc.1` with tag `v0.1.4-rc.1` for a release candidate; CI automatically marks versions containing a prerelease suffix as GitHub prereleases. The workflow executes the complete quality gate, creates each native package, uploads a versioned combined `release/` artifact, and publishes the individual distributables with generated notes to GitHub Releases. Record user-facing changes in [`CHANGELOG.md`](CHANGELOG.md) before tagging. Configure these repository secrets to sign/notarize releases:

| Platform | Repository secrets |
| --- | --- |
| Windows | `WINDOWS_CSC_LINK`, `WINDOWS_CSC_KEY_PASSWORD` |
| macOS | `MACOS_CSC_LINK`, `MACOS_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` |

Unsigned local packages remain available without secrets. Generated contents under `release/`, along with `dist/` and `release-*/`, are git-ignored.

## Configuration

Open **Settings** in the app to change any of the collector defaults:

| Setting | Default | Notes |
| --- | --- | --- |
| Host | `192.168.100.1` | The dish's LAN address. |
| gRPC port | `9200` | Local Starlink gRPC endpoint. |
| Poll interval | `5s` | How often status/history are sampled and written. |
| Latency alert | `150 ms` | Opens after 3 consecutive samples above the threshold. |
| Drop-rate alert | `2%` | Opens after 3 consecutive samples above the threshold. |
| Obstruction alert | `1%` | Opens on the first sample above the threshold. |
| Retention | `30 days` | Samples, closed events, and successful speed tests older than this are deleted while the collector runs. Range 1–3650 days. |
| Manual coordinates | unset | Fallback observer position for the inferred satellite overlay when dish GPS is unavailable. |
| Alert-close notifications | off | Raises a desktop notification when an open alert clears. |
| Launch at login | off | Registers a Windows/macOS login item that starts Heatshield minimized to the tray. Packaged builds only; re-synced on every launch. |
| Local HTTP API | off, port `8787` | Serves token-protected read-only JSON on `127.0.0.1` only. A bearer token is generated on first enable. |

The collector reconnects automatically and issues only read-only dish requests: status, history, obstruction map, location, and diagnostic ping. Manual coordinates are used only when a live dish location is unavailable; if `get_location` succeeds, the dish fix takes precedence and is stored with subsequent samples.

## Using Heatshield

**Collector controls** — **Stop** in the top bar pauses polling and SQLite writes immediately; the current dashboard stays visible. **Start** reconnects and resumes at the configured interval. Relaunching the app always resumes collection.

**Current session and Health Score** — the headline follows current link health rather than repeating only the dish state. It can report `SYSTEM NOMINAL`, `SYSTEM HEALTHY`, `SYSTEM DEGRADED`, `SYSTEM ATTENTION`, `DISH UNREACHABLE`, thermal states, or an awaiting-sample state. Its color and wording follow the same live Health Score shown in the sidebar. Hover or keyboard-focus the bar to preview every status, its definition, and the first technical checks to try; click the Health Score card for the itemized deductions.

**Downtime panel** — the headline for the selected range: total offline time, split **thermal vs. other causes**, plus heat-throttled time (net of outages) and the worst day on 3d/7d. Overlapping or touching `thermal_shutdown` and `dish_unreachable` events merge into one outage chain, and a chain counts as thermal when any part of it was a confirmed thermal shutdown — the same inference the collector makes when a dish drops off the network while overheating.

**Telemetry viewer** — Browse every recorded sample or filter to 6h / 24h / 3d / 7d. The viewer is paginated; selecting a row reveals its normalized flags, thermal state, optional temperature value, and stored gRPC payload snapshot. Repeating `get_history` arrays are replaced with a trim marker after their latest values are normalized.

**Event center and incident forensics** — the bell opens recent persisted alerts and tracks unread and user-flagged items locally. Click an event (or a row in **Recent events**) to inspect the telemetry before, during, and after it, related events, duration, and expandable charts. Notification read/flag state is UI state; it does not alter the recorded alert.

**Sessions** — start a named recording window before a field test. Session history reports duration, sample count, reachability, throughput/latency/power aggregates, and the number of stored GPS fixes in that window. Finished sessions can be exported as a scoped PDF report. Sessions label windows in the continuous sample log; they do not duplicate or protect samples from retention.

**Speed test and diagnostics** — the speed test measures latency, jitter, download, and upload from this computer against Cloudflare and stores successful results as chart markers. Diagnostics runs validated host-side ping, traceroute, and DNS queries; its latency waterfall combines this computer's probes with latency reported by the dish. These tools originate traffic and are separate from the passive collector.

**Dish insights** — reads the obstruction map and firmware-exposed hardware, alignment, GPS readiness, router, boot, and outage details. When an observer position is available, Heatshield overlays predicted Starlink positions from cached CelesTrak TLEs and labels the nearest plausible satellite as *likely serving*; this is an inference, not terminal-reported satellite identity.

**Export CSV** — Writes every sample in the selected range, including `thermal_flags_json` and the stored, storage-trimmed payload as `raw_json`.

**PDF Report** — Exports a local Starlink health report for the selected range: report metadata, executive summary, overall health score, severity counts, downtime attribution, alert findings, timestamps, observed durations, telemetry health metrics, current-sample evidence, and an event timeline. Generated locally from your SQLite database — nothing is uploaded.

**Local HTTP API** — enable it in Settings to serve read-only JSON at `http://127.0.0.1:8787/api` (or your configured port). Send the generated token as `Authorization: Bearer <token>`. The API root lists the available `current`, `dashboard`, `samples`, `events`, `speedtests`, `sessions`, `sky`, and `status` endpoints; it binds only to localhost and sends no CORS header.

## Alerts

Heatshield persists event start, end, duration, severity, and opening/closing sample IDs for:

| Condition | Default trigger |
| --- | --- |
| Unreachable dish | 2 consecutive failed polls |
| Thermal throttle or shutdown | on detection |
| High latency | > 150 ms for 3 samples |
| High drop rate | > 2% for 3 samples |
| Obstruction | > 1% |
| Non-connected dish state | 2 samples |
| Native Starlink alert flag | on detection; severity depends on the reported condition |

High and critical events raise one desktop notification when opened; critical events also ring the console bell. Warnings remain in the in-app event center to avoid routine OS notification noise. Optional close notifications can be enabled in Settings.

## Where your data lives

The database is `heatshield.db` inside Electron's per-user app-data directory. Its exact path is always shown in the app footer:

| OS | Typical path |
| --- | --- |
| Windows | `%APPDATA%\heatshield\heatshield.db` |
| macOS | `~/Library/Application Support/heatshield/heatshield.db` |
| Linux | `~/.config/heatshield/heatshield.db` |

WAL mode protects continuous writes.

**Stored data.** The database contains normalized telemetry, compressed gRPC payload snapshots, alert events, successful speed-test results, session metadata, and Settings values (including manual coordinates and the local API token when configured). Repeating history arrays are trimmed before storage because their latest values already live in normalized columns. If the dish permits `get_location`, Heatshield polls it at most every five minutes and stores the latest latitude/longitude with subsequent samples so session GPS coverage can be counted. It does not request or store Starlink account credentials.

**Backup and restore.** Settings includes **Back up database**, which uses SQLite's online-backup API to produce a consistent single-file backup while collection continues. **Restore database** validates the selected file and its foreign keys, creates a timestamped safety backup of the current database, restores the selection, and restarts Heatshield. The schema uses numbered, transactional migrations and verifies database integrity at startup.

**Operational logs.** Heatshield writes bounded rotating logs through Electron's per-user log directory and captures uncaught main/renderer errors. The hidden debug console (`Ctrl+Shift+D`) can export a redacted JSON diagnostic bundle containing runtime versions, schema/database health, collector state, a current-sample snapshot, and the tail of the application log. Account paths, API tokens, manual coordinates, and known hardware identifiers are removed from exported bundles.

**Retention.** While the collector runs, Heatshield periodically deletes samples, closed events, and successful speed tests older than the retention window — **30 days by default**. Samples still referenced by a surviving alert are kept. Session names and time windows remain, but their underlying samples and aggregates can age out; export the session report or create an in-app database backup before that happens. Use **Back up database** rather than copying the live WAL database by hand.

The public Starlink TLE cache is stored beside the database as `tle-starlink.json`. Heatshield does not upload telemetry or reports. Opening **Dish insights** may refresh that cache from CelesTrak, and running **Speed test** exchanges test data with Cloudflare.

## Troubleshooting

**Live collection** uses `@grpc/grpc-js` plus server reflection to discover `SpaceX.API.Device.Device` at runtime, then issues read-only `get_status` and `get_history` requests. It polls `get_location` at most every five minutes and requests the obstruction map or dish-side diagnostic ping only when the corresponding UI needs it. No Python, generated protos, or external `grpcurl` are required. The tradeoff: live collection depends on the dish firmware exposing the reflection service and individual features depend on the relevant RPC remaining available.

If you see no live data, confirm the dish is reachable from the same LAN as the Starlink app. Third-party routers may need a static route for `192.168.100.1`.

Quick reachability checks:

```powershell
npm run probe   # dependency-free status probe using the app's own reflection path
```

Or, if [`grpcurl`](https://github.com/fullstorydev/grpcurl) is installed:

```powershell
grpcurl -plaintext -d '{"get_status":{}}' 192.168.100.1:9200 SpaceX.API.Device.Device/Handle
grpcurl -plaintext -d '{"get_history":{}}' 192.168.100.1:9200 SpaceX.API.Device.Device/Handle
```

## Testing

```powershell
npm run check         # lint, type-check, coverage-gated tests, and native database tests
npm test              # run the unit/integration suite once
npm run test:coverage # enforce shared-domain coverage thresholds
npm run test:watch    # watch mode
npm run test:db       # database suite under Electron's Node runtime
npm run test:e2e      # build and exercise the Electron UI, IPC, accessibility, CSV, and PDF
npm run test:packaged # smoke-test an existing release-unpacked/ build
npm run test:scale    # benchmark a realistic 518,400-sample / 30-day database
```

CI runs checks, Electron E2E tests, hardened packaging, and packaged-runtime smoke tests on Windows, macOS, and Linux. A scheduled weekly job executes the full production-scale database benchmark.

## Known limitations

- **Schema drift.** Starlink's local schema changes with firmware. Reflection plus storage of the trimmed payload snapshot makes many changes survivable, but a renamed status metric may appear only in Raw Flags / `raw_json` until its normalization alias is added. Repeating history arrays are deliberately not retained in full.
- **Temperature.** Most dish firmware does not expose an internal temperature. Heatshield shows it only if a recognizable field exists; otherwise it says *"Temperature not exposed."*
- **Power** comes from `get_history` and may be absent or zero on unsupported hardware.
- **Inferred satellite identity.** Starlink does not expose the serving satellite. The sky overlay uses public TLEs and marks the nearest plausible spacecraft as *likely serving*; it is not a direct terminal reading and degrades as the TLE cache ages.
- **Dish GPS.** Newer Starlink firmware has removed the local-GPS permission on many Mini units, so `get_location` returns PermissionDenied and the Dish GPS card reads *Locked* — that is the expected state, not a fault. Heatshield keeps polling quietly (units that still expose GPS work automatically) and uses manual coordinates for the satellite sky view.
- **Diagnostic scope.** Heatshield does not command the Starlink router's built-in speed test. Its Cloudflare benchmark, ping, traceroute, and DNS checks originate from the computer running Heatshield; dish-side ping is used only when the firmware exposes that read-only diagnostic request.
- **Session retention.** Sessions are time-window labels over the continuous sample store. Retention can remove their underlying telemetry, so old session aggregates may become empty even though the session name remains.
- **Rendering.** Charts downsample long ranges for display, while the ribbon and CSV use all stored samples.

## Credits & license

The gRPC field mapping and alert names were informed by [sparky8512/starlink-grpc-tools](https://github.com/sparky8512/starlink-grpc-tools).

Licensed under the [MIT License](LICENSE).
