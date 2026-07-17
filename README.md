<div align="center">

# 🛰️ Heatshield

**A read-only, local-first desktop monitor for Starlink Mini.**

Polls your dish on the LAN every five seconds, records every sample to a local SQLite
database, opens and closes alert events automatically, and surfaces recurring heat
behavior in a daily-aligned thermal ribbon. Attributes offline time to heat versus
everything else, and models when direct sun will land on the dish face.

![The Heatshield dashboard during a real thermal shutdown: health score 0, throttle and shutdown markers across every chart, and the thermal ribbon turning orange then red](docs/images/dashboard.png)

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

- **Live telemetry console** — health cards, plus throughput, latency, drop, and power charts, refreshed every 5 seconds.
- **Thermal ribbon** — aligns multi-day data by hour so a recurring afternoon throttle pattern stands out at a glance. Buckets with no samples are labeled *Not collecting*, so app-off time can't be mistaken for an outage.
- **Downtime attribution** — offline time in the selected range, merged into outage chains and split into **thermal versus other causes**, with heat-throttled time counted separately.
- **Sun & heat risk** — a clear-sky solar model computes today's direct-sun window on the dish face (from its reported boresight) and raises a risk chip when direct sun coincides with recurring heat history.
- **Insights view** — a live 123×123 SNR obstruction sky map, dish hardware and firmware, alignment, GPS readiness (not location), connected routers, obstruction statistics, and the dish's own outage log.
- **Local history** — every sample is written to a local SQLite database and kept for 30 days by default (configurable up to 10 years). An optional login item starts collection with Windows/macOS, minimized to the tray.
- **Automatic alerts** — unreachable dish, thermal throttle/shutdown, high latency, high drop rate, obstruction, and non-connected states.
- **Local export** — CSV of any time range, or a formatted PDF health report generated entirely on your machine.

Heatshield is **read-only**: it never reboots, stows, or reconfigures the dish, and never talks to any Starlink cloud or account service. It also never inserts synthetic data — charts and history contain only samples collected from your dish.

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
| ![Telemetry viewer with a thermal shutdown sample expanded to show its flags and raw gRPC payload](docs/images/telemetry-viewer.png) | ![Exported health report scoring the window 24 out of 100 with critical thermal findings](docs/images/pdf-report.png) |

Selecting any sample reveals its normalized flags and the untouched gRPC payload it came from, and the exported report turns the same window into findings with real start times and durations.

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
| Retention | `30 days` | Samples, closed events, and speed tests older than this are deleted while the collector runs. Range 1–3650. |
| Launch at login | off | Registers a Windows/macOS login item that starts Heatshield minimized to the tray. Packaged builds only; re-synced on every launch. |

The collector reconnects automatically and never performs reboot, stow, GPS, account, or cloud operations. Alert thresholds (latency, drop rate, obstruction, etc.) are also configurable in Settings, as are manual coordinates — they position the satellite sky view and the sun & heat risk model, and on newer Mini firmware (which no longer exposes dish GPS) they are the only position source.

## Using Heatshield

**Collector controls** — **Stop** in the top bar pauses polling and SQLite writes immediately; the current dashboard stays visible. **Start** reconnects and resumes at the configured interval. Relaunching the app always resumes collection.

**Downtime panel** — the headline for the selected range: total offline time, split **thermal vs. other causes**, plus heat-throttled time (net of outages) and the worst day on 3d/7d. Overlapping or touching `thermal_shutdown` and `dish_unreachable` events merge into one outage chain, and a chain counts as thermal when any part of it was a confirmed thermal shutdown — the same inference the collector makes when a dish drops off the network while overheating.

**Sun & heat risk** — computes the live solar position against the dish face (NOAA solar equations; boresight from telemetry, face-up model as fallback) and today's direct-sun window, then cross-references thermal events from the last 14 days. The chip reads **HIGH** when direct sun is on the face now — or lands within the hour — and heat events are recurring; **WATCH** for direct sun without that history. It needs a position: manual coordinates in Settings for most units, since newer Starlink firmware no longer exposes dish GPS on many Minis (where it is exposed, the live fix is used automatically).

**Telemetry viewer** — Browse every recorded sample or filter to 6h / 24h / 3d / 7d. The viewer is paginated; selecting a row reveals its normalized flags, thermal state, optional temperature value, and the complete original gRPC payload.

**Export CSV** — Writes every sample in the selected range, including `thermal_flags_json` and the preserved `raw_json`.

**PDF Report** — Exports a local Starlink health report for the selected range: report metadata, executive summary, overall health score, severity counts, downtime attribution, alert findings, timestamps, observed durations, telemetry health metrics, current-sample evidence, and an event timeline. Generated locally from your SQLite database — nothing is uploaded.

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

WAL mode protects continuous writes.

**Retention.** While the collector runs, Heatshield periodically deletes samples, closed events, and speed tests older than the retention window — **30 days by default**. Samples still referenced by an open alert are kept regardless. Raise **Retention (days)** in Settings (up to 3650) before old data matters to you, or copy `heatshield.db` elsewhere to keep a permanent record.

Your GPS location is **not** stored as location data — see [Known limitations](#known-limitations).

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
- **Dish GPS.** Newer Starlink firmware has removed the local-GPS permission on many Mini units, so `get_location` returns PermissionDenied and the Dish GPS card reads *Locked* — that is the expected state, not a fault. Heatshield keeps polling quietly (units that still expose GPS work automatically) and uses manual coordinates everywhere else.
- **Sun model.** The direct-sun window is clear-sky solar geometry — no weather, cloud cover, or ambient temperature input. It stays inactive until a position is set (manual coordinates on most units — see Dish GPS above), and falls back to a face-up panel model when the dish doesn't report a boresight.
- **Scope.** Router-triggered speed tests and active network diagnostics are outside Heatshield's read-only scope.
- **Rendering.** Charts downsample long ranges for display, while the ribbon and CSV use all stored samples.

## Credits & license

The gRPC field mapping and alert names were informed by [sparky8512/starlink-grpc-tools](https://github.com/sparky8512/starlink-grpc-tools).

Licensed under the [MIT License](LICENSE).
