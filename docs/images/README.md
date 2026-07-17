# README screenshots

Drop end-user screenshots here, using these exact filenames so the main
[`README.md`](../../README.md) picks them up automatically:

| Filename | What to capture |
| --- | --- |
| `dashboard.png` | The main telemetry console — health cards on the left, throughput/latency/drop/power charts in the center, thermal ribbon below. |
| `thermal-ribbon.png` | A close-up of the daily-aligned thermal ribbon showing a recurring pattern (the signature view). |
| `insights-skymap.png` | The **Insights** view with the SNR obstruction sky map and dish hardware/firmware panel. |
| `telemetry-viewer.png` | The **Telemetry** viewer with a row expanded to show normalized flags and raw gRPC payload. |
| `pdf-report.png` | A page of an exported **PDF Report** (health score + findings). |

Tips for clean captures:

- Run the app against a live dish so charts and cards contain real data.
- Use the app's own window (no desktop clutter); crop to the window.
- PNG, roughly 1400–1800 px wide keeps them sharp without bloating the repo.
- **Check for your GPS location before committing.** The status sidebar shows
  the dish's live coordinates, so `dashboard.png` will capture them unless you
  crop or blur that card. Settings also shows any manual coordinates you set.
