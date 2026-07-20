<div align="center">

# Heatshield

**A local-first health, thermal, and connectivity monitor for Starlink Mini.**

Heatshield polls a dish on the local network, records telemetry to SQLite, detects
incidents, and makes recurring heat or connectivity problems easy to see.

<img src="docs/images/heatshield-hardware-platforms.jpg" width="520" alt="Heatshield running on a Steam Deck and a Raspberry Pi touchscreen tablet">

*The same local-first dashboard running on a Steam Deck and a 10.1-inch Raspberry
Pi touchscreen tablet.*

</div>

## Contents

- [Highlights](#highlights)
- [Why Heatshield exists](#why-heatshield-exists)
- [Quick start](#quick-start)
- [Raspberry Pi touchscreen kiosk](#raspberry-pi-touchscreen-kiosk)
- [Steam Deck kiosk](#steam-deck-kiosk)
- [Using Heatshield](#using-heatshield)
- [Configuration](#configuration)
- [Data, privacy, and backups](#data-privacy-and-backups)
- [Build and test](#build-and-test)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)

## Highlights

- **Live dashboard** - health score, link state, throughput, latency, drop rate,
  obstruction, and power, refreshed every five seconds.
- **Thermal monitoring** - identifies throttling and shutdowns, attributes downtime,
  and aligns multiple days in a thermal ribbon so repeating patterns stand out.
- **Local history** - stores samples, events, sessions, and successful speed tests in
  SQLite. Dashboard and telemetry ranges cover 6h, 24h, 3d, 7d, 14d, and 30d.
- **Incident review** - the notification center opens persisted alerts and links each
  event to the telemetry before, during, and after it.
- **Operator tools** - CSV export, local PDF reports, Cloudflare speed tests,
  ping/traceroute/DNS diagnostics, and an optional token-protected localhost API.
- **Dish insights** - obstruction map, hardware and firmware details, alignment, GPS
  readiness, outage history, and an inferred sky view built from public TLE data.
- **Touchscreen kiosk** - a compact operator interface for small touch panels,
  tested at 1024x600 on a Raspberry Pi display and 1280x800 on a Steam Deck, with
  native touch scrolling, mouse drag scrolling, hidden scrollbars, large controls,
  fullscreen handling, a guarded Quit button, and a Zulu clock.

Heatshield is read-only toward the dish. It requests local status, history,
obstruction, location, and diagnostic data; it never reboots, stows, or reconfigures
the terminal and does not use a Starlink account or cloud API.

## Why Heatshield exists

The Starlink app can report that a Mini is offline and overheated, but it does not
show when the problem began, how the link behaved on the way down, how long recovery
took, or whether the same pattern happened on previous days.

| Starlink's status | The same dish through a thermal camera |
| --- | --- |
| ![Starlink app showing a Mini offline and overheated](docs/images/Starlink-Mini-Overheat-Status.jpg) | ![Thermal camera showing the same Starlink Mini at 58.2 degrees Celsius](docs/images/Thermal-Starlink-Mini.jpg) |

Heatshield turns that moment into a timeline. In this recorded incident, orange
markers show thermal throttling before red shutdown markers appear; throughput then
falls to zero and drop rate reaches 100% until the dish recovers.

![Telemetry charts from a recorded thermal incident with throttle and shutdown markers](docs/images/overheat-markers.png)

The dashboard keeps the link's health, live telemetry, downtime, and thermal state
in one operator view, so a problem can be understood without correlating separate
tools or cloud histories.

![Heatshield desktop dashboard showing health, telemetry charts, downtime, and the thermal ribbon](docs/images/dashboard.png)

When the same condition returns, the thermal ribbon aligns days by time of day. A
recurring heat window becomes visible at a glance instead of disappearing into a
long list of samples.

![Thermal ribbon aligning several days to reveal a repeating heat pattern](docs/images/thermal-ribbon.png)

## Quick start

### Requirements

- Windows, macOS, or Linux
- Node.js 20 or newer
- A network route to the dish at `192.168.100.1`

### Run from source

```bash
git clone https://github.com/schu-lab/Heatshield-Starlink-Monitor.git
cd Heatshield-Starlink-Monitor
npm ci
npm run dev
```

`npm ci` also prepares the native SQLite dependency for Electron. The application
still opens when the dish is unavailable; live samples begin when the local gRPC
endpoint becomes reachable.

## Raspberry Pi touchscreen kiosk

The kiosk layout is tested on a Raspberry Pi 4 Model B running 64-bit Debian 13
(trixie) with a Wayland session and a ROADOM 10.1-inch IPS display at 1024x600. Other
wide, short touch displays use the same responsive layout.

| Raspberry Pi touchscreen tablet | Full 1024x600 operator view |
| --- | --- |
| ![Heatshield dashboard on a Raspberry Pi touchscreen tablet](docs/images/raspberry-pi-tablet.jpg) | ![Heatshield 1024x600 Raspberry Pi kiosk interface](docs/images/raspberry-pi-kiosk.png) |
| Raspberry Pi 4 and ROADOM display in a tablet enclosure. | The compact interface with 30-day telemetry selected. |

### Install and launch

Install Node.js 20 or newer and Git, then clone and build the application:

```bash
mkdir -p ~/Applications
git clone https://github.com/schu-lab/Heatshield-Starlink-Monitor.git ~/Applications/Heatshield
cd ~/Applications/Heatshield
npm ci
npm run build
./node_modules/.bin/electron . --kiosk
```

Electron 39 automatically selects Wayland when `XDG_SESSION_TYPE=wayland`, so an
explicit display-backend flag is not required. `--kiosk` starts fullscreen at
1024x600 and enables the compact operator layout.

### Add a desktop launcher

Create `~/Desktop/Heatshield.desktop` with the following content. Replace
`YOUR_USER` with the Raspberry Pi login name, then mark the file executable.

```ini
[Desktop Entry]
Type=Application
Version=1.0
Name=Heatshield
Comment=Fullscreen Starlink Mini touchscreen monitor
Exec=/home/YOUR_USER/Applications/Heatshield/node_modules/.bin/electron /home/YOUR_USER/Applications/Heatshield --kiosk
Icon=/home/YOUR_USER/Applications/Heatshield/resources/icon.png
Terminal=false
Categories=Network;Utility;
StartupNotify=true
```

```bash
chmod +x ~/Desktop/Heatshield.desktop
```

To collect in the background after login, place a second launcher in
`~/.config/autostart/` and replace `--kiosk` with `--hidden`. Opening the desktop
kiosk shortcut later hands its fullscreen request to that running collector instead
of starting a second copy.

### Touch controls

- Swipe naturally in the status column or main dashboard; each region scrolls
  independently with momentum.
- Click and drag also scrolls, which is useful when testing without touching the
  display. Dragging does not select dashboard text.
- Scrollbars stay hidden to preserve the appliance-style interface.
- Tap the diagonal-arrows button to leave or re-enter fullscreen.
- Tap **Quit** twice to close Heatshield. The confirmation prevents an accidental
  touch from stopping collection.
- The top bar keeps the application version and UTC time visible in
  `YYYY-MM-DD HH:MM:SSZ` format.

## Steam Deck kiosk

Heatshield also runs as a kiosk on a Steam Deck in Desktop Mode. The 1280x800
panel gets the same compact operator layout as the Raspberry Pi touchscreen:
finger scrolling with momentum, hidden scrollbars, large controls, the Zulu
clock, and the guarded Quit button.

| Steam Deck operator view | Touch interaction |
| --- | --- |
| ![Heatshield dashboard running on a Steam Deck](docs/images/steam-deck.jpg) | ![Heatshield launched from the Steam Deck desktop and scrolled by touch](docs/images/steam-deck-kiosk.gif) |
| Heatshield at the panel's logical 1280x800 resolution. | Launching from Desktop Mode and scrolling the dashboard by touch. |

### Install and launch

SteamOS has a read-only root filesystem and does not provide Heatshield's build
toolchain as supported system packages. Build a Linux AppImage on another x64
machine and copy it under the Deck user's home directory, which survives SteamOS
updates:

```bash
npm ci
npm run build
npx electron-builder --linux AppImage
ssh deck@YOUR_DECK 'mkdir -p ~/Applications'
scp dist/Heatshield-*-linux-x86_64.AppImage deck@YOUR_DECK:~/Applications/Heatshield.AppImage
ssh deck@YOUR_DECK chmod +x ~/Applications/Heatshield.AppImage
```

Building the AppImage compiles `better-sqlite3` against Electron, so the build
machine needs a C++ toolchain (`build-essential` on Debian or Ubuntu).

The AppImage is x64, matching the Deck. It will not run on a 64-bit Raspberry
Pi, which is `aarch64` - build that one from source as above so the native SQLite
module is compiled for its own architecture.

### Add a desktop launcher

Create `~/Desktop/Heatshield.desktop` on the Deck with the following content,
then mark it executable. SteamOS 3.8 uses Wayland by default, while X11 remains
selectable in the developer settings. Electron 39 detects either session, so the
launcher deliberately passes no `--ozone-platform` flag.

```ini
[Desktop Entry]
Type=Application
Version=1.0
Name=Heatshield
Comment=Fullscreen Starlink Mini touchscreen monitor
Exec=/home/deck/Applications/Heatshield.AppImage --kiosk
Icon=/home/deck/Applications/heatshield.png
Terminal=false
Categories=Network;Utility;
StartupNotify=true
```

```bash
chmod +x ~/Desktop/Heatshield.desktop
```

Tapping the launcher while Heatshield is already running does not start a
second copy; it restores the existing window and re-asserts fullscreen, which
is the way back if the window is ever minimized or lost.

### Notes

- The Deck reaches a dish on the same network without a static route.
- The panel is physically mounted rotated: it reports `800x1280` and the
  compositor presents `1280x800`. The compact layout follows the logical
  1280x800 size.
- SteamOS suspends aggressively, and collection stops while the Deck sleeps. Wake
  the device before diagnosing an unavailable dashboard or SSH session; depending
  on network state, a sleeping Deck may still answer ping.

## Using Heatshield

### Dashboard and history

Choose 6h, 24h, 3d, 7d, 14d, or 30d above the charts. The 14d and 30d ranges are
aggregated inside SQLite - both the charts and the thermal ribbon - so the dashboard
stays responsive once the database holds hundreds of thousands of samples. CSV export
and PDF reports always read the stored samples. Expand any chart for a larger view.

6h and 24h are recomputed on every five-second poll. Ranges of 3d and longer are
reused for up to a minute, because one chart point on those ranges already spans
nine minutes or more and recomputing it every poll cost real battery on handheld
hardware. The live status column, health score, and alerts are never cached.

The current-session banner follows live health and explains whether the system is
healthy, degraded, unreachable, or in a thermal state. Select the Health Score card
for its itemized deductions.

Every plotted point remains inspectable in the recorded telemetry archive. Select a
sample to compare its normalized measurements, detected flags, and stored gRPC
payload without leaving the application.

![Recorded telemetry browser with a selected sample, flags, and stored payload](docs/images/telemetry-viewer.png)

### Alerts and incidents

The bell opens recent persisted events and tracks unread or flagged items. Select an
event to review its duration, related alerts, and surrounding telemetry. Read and
flag state affects only the interface; it never changes the recorded incident.

Default alert conditions are:

| Condition | Trigger |
| --- | --- |
| Unreachable dish | 2 consecutive failed polls |
| Thermal throttle or shutdown | On detection |
| High latency | Above 150 ms for 3 samples |
| High drop rate | Above 2% for 3 samples |
| Obstruction | Above 1% |
| Non-connected dish state | 2 samples |
| Native Starlink alert | On detection; severity follows the reported condition |

### Sessions, reports, and diagnostics

- Start a named session to label a field-test window and export a session PDF later.
- Export CSV for every stored sample in the selected range.
- Generate a local PDF health report with downtime, findings, metrics, and a timeline.
- Run the Cloudflare speed test or host-side ping, traceroute, and DNS diagnostics on
  demand. These tools generate network traffic; the normal collector is passive.
- Open Dish Insights for obstruction, hardware, alignment, GPS, outage, and inferred
  satellite-sky information.

Dish Insights combines the obstruction sky map with alignment, GPS readiness,
hardware details, connected routers, and the dish's boot sequence.

![Dish Insights showing the obstruction sky map, alignment, GPS readiness, and hardware details](docs/images/insights-skymap.png)

PDF reports turn the same local evidence into a portable health summary with a score,
findings, durations, metrics, and timeline for field notes or support escalation.

<p align="center">
  <img src="docs/images/pdf-report.png" width="560" alt="Exported Starlink health PDF report with score and finding summary">
</p>

## Configuration

Settings changes take effect without editing files:

| Setting | Default | Notes |
| --- | --- | --- |
| Dish host | `192.168.100.1` | Local dish address |
| gRPC port | `9200` | Local Starlink gRPC endpoint |
| Poll interval | `5s` | Collection and database-write interval |
| Latency alert | `150 ms` | Opens after 3 consecutive high samples |
| Drop-rate alert | `2%` | Opens after 3 consecutive high samples |
| Obstruction alert | `1%` | Opens on the first high sample |
| Retention | `30 days` | Configurable from 1 to 3650 days |
| Manual coordinates | Unset | Fallback for the inferred satellite overlay |
| Alert-close notifications | Off | Optional desktop notification after recovery |
| Local HTTP API | Off, port `8787` | Token-protected, read-only, and localhost-only |

## Data, privacy, and backups

Heatshield stores its database in Electron's per-user application-data directory.
The exact path is shown in the footer.

| OS | Typical database path |
| --- | --- |
| Windows | `%APPDATA%\heatshield\heatshield.db` |
| macOS | `~/Library/Application Support/heatshield/heatshield.db` |
| Linux / Raspberry Pi | `~/.config/heatshield/heatshield.db` |

- Telemetry, events, sessions, speed-test results, and settings stay local.
- SQLite WAL mode protects continuous writes.
- The default retention window is 30 days. Samples referenced by surviving alerts
  are retained.
- **Back up database** creates a consistent snapshot while collection continues.
- **Restore database** validates the selected file, creates a safety backup, restores
  it, and restarts Heatshield.
- Use the in-app backup command instead of copying a live database and WAL by hand.
- Heatshield checks the database on startup. If it cannot be opened - corruption or
  a truncated write after power loss - Heatshield reports the reason and the file
  path instead of starting, and offers to open the containing folder. Restore a
  backup over that file, or move it aside to start from an empty database; moving
  it aside keeps the unreadable copy for recovery.

The optional sky view may download public Starlink TLE data from CelesTrak. Speed
tests communicate with Cloudflare only when started by the operator. Heatshield does
not upload telemetry or reports.

## Build and test

```bash
npm run build        # type-check and compile
npm run check        # lint, types, coverage, and database tests
npm run test:e2e     # build and exercise the Electron interface
npm run test:scale   # benchmark a 518,400-sample / 30-day database
npm run pack         # create an unpacked release for smoke testing
npm run release:local
```

Pull requests run `npm run check` and `npm run build` on Linux. Launching the
packaged application is left to the release workflow, which runs the end-to-end
suite, packaging, and packaged smoke tests on Windows, macOS, and Linux before
anything ships. Run `npm run test:e2e` locally when changing the renderer, the
main process, or IPC.

Local packaging targets the current operating system. Tagged CI builds Windows,
macOS, and Linux artifacts. See [release/README.md](release/README.md) for the release
layout, signing variables, manifests, and verification process.

## Troubleshooting

### No live data

Confirm the Raspberry Pi or computer is on a network that can route to
`192.168.100.1`. Third-party routers may require a static route.

```bash
npm run probe
```

If `grpcurl` is installed, the equivalent direct checks are:

```bash
grpcurl -plaintext -d '{"get_status":{}}' 192.168.100.1:9200 SpaceX.API.Device.Device/Handle
grpcurl -plaintext -d '{"get_history":{}}' 192.168.100.1:9200 SpaceX.API.Device.Device/Handle
```

### Kiosk does not fill the screen

Use `--kiosk`, but normally leave the display backend unset: Electron 39 selects
Wayland when `XDG_SESSION_TYPE=wayland` and X11 otherwise. Current SteamOS uses
Wayland by default, with X11 still available as an optional session. If automatic
detection is wrong, confirm the session with `echo $XDG_SESSION_TYPE`, then force
`--ozone-platform=wayland` or `--ozone-platform=x11` to match it. The fullscreen
toggle in the top-right corner can restore kiosk mode if it was exited manually.

On a display whose resolution exactly matches the kiosk window (1024x600), leaving
fullscreen gives the window back its 1024x600 size, which no longer fits once the
desktop panel and title bar are added. The footer - Quit, the database path, and the
export buttons - then sits below the visible area. Tap the fullscreen toggle in the
top bar to return to kiosk mode and bring the footer back.

### Touch scrolling feels wrong

Use the native touchscreen path instead of browser-style pointer emulation. On the
tested Pi this means a Wayland session; Electron 39 selects it automatically. The
sidebar and main dashboard deliberately scroll as separate regions.

## Known limitations

- Starlink's local schema can change with firmware. Heatshield uses server reflection,
  but renamed fields may require a normalization update.
- Most dish firmware does not expose an internal temperature; Heatshield shows it
  only when a recognizable value is available.
- Newer firmware may deny local GPS access. Manual coordinates can still support the
  inferred sky view.
- Starlink does not expose the serving satellite. Any likely-serving label is an
  inference from public orbital data, not terminal-reported identity.
- Sessions label time windows but do not exempt samples from retention. Export an old
  session or back up the database before its telemetry ages out.
- Charts downsample or aggregate long ranges for rendering performance.

More application captures and the screenshot privacy checklist are in
[docs/images/](docs/images/README.md).

## Credits and license

The gRPC field mapping and alert names were informed by
[sparky8512/starlink-grpc-tools](https://github.com/sparky8512/starlink-grpc-tools).

Heatshield is licensed under the [MIT License](LICENSE).
