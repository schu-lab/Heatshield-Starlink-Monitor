# README images

## Photographs

| Filename | What it is |
| --- | --- |
| `Starlink-Mini-Overheat-Status.jpg` | The official Starlink app reporting the Mini as *Offline · Overheated* — the entire diagnosis it offers. |
| `Thermal-Starlink-Mini.jpg` | A thermal camera image of the same dish, panel face at 58.2 °C. |

## App screenshots

All of these are captured from a real dish and a real SQLite database. Use these
exact filenames so the main [`README.md`](../../README.md) picks them up:

| Filename | What to capture |
| --- | --- |
| `dashboard.png` | The main telemetry console — health cards on the left, throughput/latency/drop/power charts in the center, thermal ribbon below. |
| `overheat-markers.png` | The four-chart grid during a thermal event, showing the orange throttle and red shutdown markers. |
| `thermal-ribbon.png` | The daily-aligned thermal ribbon (3d or 7d range) showing a recurring pattern (the signature view). |
| `insights-skymap.png` | The **Insights** view with the SNR obstruction sky map and dish hardware/firmware panel. Needs a live dish. |
| `telemetry-viewer.png` | The **Telemetry** viewer with a row selected to show normalized flags and raw gRPC payload. |
| `pdf-report.png` | A page of an exported **PDF Report** (health score + findings). |

Tips for clean captures:

- Run the app against a live dish so charts and cards contain real data.
- Use the app's own window (no desktop clutter); crop to the window.
- PNG, roughly 1400–1800 px wide keeps them sharp without bloating the repo.

## Before committing a screenshot

Heatshield does not store coordinates (the `latitude`/`longitude` columns are
unused on current firmware, and the raw payload carries only `gpsStats`
satellite counts), but a few things still leak:

- **Dish GPS card.** The status sidebar shows live coordinates whenever the
  collector is running. Stop the collector, or crop/blur that card.
- **Manual coordinates.** Settings shows any you have set.
- **Router hardware IDs.** `Router-…` strings appear in the Insights router
  list, in the telemetry viewer's flags and payload panes, and in exported
  reports. Redact them.
- **Database path.** The footer shows your real user profile path.

The current screenshots have router IDs replaced with `Router-REDACTED` and the
footer path normalized to `C:\Users\you\AppData\Roaming\heatshield\heatshield.db`.
Nothing else in them is altered — the telemetry, timestamps, markers, findings
and health scores are exactly what the app rendered from recorded samples.
