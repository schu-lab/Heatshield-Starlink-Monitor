<div align="center">

# 🛰️ Heatshield

**A read-only, local-first desktop monitor for Starlink Mini.**

Polls your dish on the LAN every five seconds, records every sample to SQLite forever,
opens and closes alert events automatically, and surfaces recurring heat behavior in a
daily-aligned thermal ribbon.

![Heatshield dashboard](docs/images/dashboard.png)

</div>

---

## Contents

- [What it does](#what-it-does)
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

- **Live telemetry console** — health cards, plus throughput, latency, drop, and power charts, refreshed every 5 seconds.
- **Thermal ribbon** — aligns multi-day data by hour so a recurring afternoon throttle pattern stands out at a glance.
- **Insights view** — a live 123×123 SNR obstruction sky map, dish hardware and firmware, alignment, GPS readiness (not location), connected routers, obstruction statistics, and the dish's own outage log.
- **Forever history** — every sample is written to a local SQLite database and retained indefinitely.
- **Automatic alerts** — unreachable dish, thermal throttle/shutdown, high latency, high drop rate, obstruction, and non-connected states.
- **Local export** — CSV of any time range, or a formatted PDF health report generated entirely on your machine.

Heatshield is **read-only**: it never reboots, stows, or reconfigures the dish, and never talks to any Starlink cloud or account service. It also never inserts synthetic data — charts and history contain only samples collected from your dish.

## Screenshots

| Thermal ribbon | Insights & sky map |
| --- | --- |
| ![Thermal ribbon](docs/images/thermal-ribbon.png) | ![Insights sky map](docs/images/insights-skymap.png) |

| Telemetry viewer | PDF health report |
| --- | --- |
| ![Telemetry viewer](docs/images/telemetry-viewer.png) | ![PDF report](docs/images/pdf-report.png) |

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
npm run build   # type-check + compile main and renderer
npm run dist    # build, then package an installer into dist/
```

`npm run dist` produces an NSIS installer on Windows. The `dist/` and `release-*/` folders are git-ignored.

## Configuration

Open **Settings** in the app to change any of the collector defaults:

| Setting | Default | Notes |
| --- | --- | --- |
| Host | `192.168.100.1` | The dish's LAN address. |
| gRPC port | `9200` | Local Starlink gRPC endpoint. |
| Poll interval | `5s` | How often status/history are sampled and written. |

The collector reconnects automatically and never performs reboot, stow, GPS, account, or cloud operations. Alert thresholds (latency, drop rate, obstruction, etc.) are also configurable in Settings.

## Using Heatshield

**Collector controls** — **Stop** in the top bar pauses polling and SQLite writes immediately; the current dashboard stays visible. **Start** reconnects and resumes at the configured interval. Relaunching the app always resumes collection.

**Telemetry viewer** — Browse every recorded sample or filter to 6h / 24h / 3d / 7d. The viewer is paginated; selecting a row reveals its normalized flags, thermal state, optional temperature value, and the complete original gRPC payload.

**Export CSV** — Writes every sample in the selected range, including `thermal_flags_json` and the preserved `raw_json`.

**PDF Report** — Exports a local Starlink health report for the selected range: report metadata, executive summary, overall health score, severity counts, alert findings, timestamps, observed durations, telemetry health metrics, current-sample evidence, and an event timeline. Generated locally from your SQLite database — nothing is uploaded.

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

Critical events ring the console bell and raise one desktop notification when opened. Optional close notifications can be enabled in Settings.

## Where your data lives

The database is `heatshield.db` inside Electron's per-user app-data directory. Its exact path is always shown in the app footer:

| OS | Typical path |
| --- | --- |
| Windows | `%APPDATA%\heatshield\heatshield.db` |
| macOS | `~/Library/Application Support/heatshield/heatshield.db` |
| Linux | `~/.config/heatshield/heatshield.db` |

WAL mode protects continuous writes, and samples are retained indefinitely. Your GPS location is **not** stored as location data — see [Known limitations](#known-limitations).

## Troubleshooting

**Live collection** uses `@grpc/grpc-js` plus server reflection to discover `SpaceX.API.Device.Device` at runtime, then issues read-only `get_status` and `get_history` requests. No Python, generated protos, or external `grpcurl` are required. The tradeoff: live collection depends on the dish firmware exposing the reflection service.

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
npm test          # run the unit/integration suite once
npm run test:watch  # watch mode
npm run test:db     # database suite under Electron's Node runtime
```

## Known limitations

- **Schema drift.** Starlink's local schema changes with firmware. Reflection plus raw-field preservation makes changes survivable, but a renamed metric may appear only in Raw Flags / `raw_json` until its normalization alias is added.
- **Temperature.** Most dish firmware does not expose an internal temperature. Heatshield shows it only if a recognizable field exists; otherwise it says *"Temperature not exposed."*
- **Power** comes from `get_history` and may be absent or zero on unsupported hardware.
- **No satellite identity.** Starlink does not expose the serving satellite; a satellite view would be inference, not a direct reading.
- **Scope.** Router-triggered speed tests and active network diagnostics are outside Heatshield's read-only scope.
- **Rendering.** Charts downsample long ranges for display, while the ribbon and CSV use all stored samples.

## Credits & license

The gRPC field mapping and alert names were informed by [sparky8512/starlink-grpc-tools](https://github.com/sparky8512/starlink-grpc-tools).

Licensed under the [MIT License](package.json).
