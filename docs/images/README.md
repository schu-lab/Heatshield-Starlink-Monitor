# README images

## Photographs

| Filename | What it is |
| --- | --- |
| `Starlink-Mini-Overheat-Status.jpg` | The official Starlink app reporting the Mini as *Offline · Overheated* — the entire diagnosis it offers. |
| `Thermal-Starlink-Mini.jpg` | A thermal camera image of the same dish, panel face at 58.2 °C. |
| `heatshield-hardware-platforms.jpg` | Heatshield running on a Steam Deck and the Raspberry Pi touchscreen tablet. |
| `raspberry-pi-tablet.jpg` | The Raspberry Pi 4 and ROADOM 10.1-inch touchscreen in its tablet enclosure. |
| `steam-deck.jpg` | Heatshield running at the Steam Deck panel's logical 1280x800 resolution. |

## App screenshots

All of these are captured from a real dish and a real SQLite database. Each is
embedded in the main [`README.md`](../../README.md) as part of the product story.

| Filename | What to capture |
| --- | --- |
| `raspberry-pi-kiosk.png` | The live 1024x600 Raspberry Pi touchscreen kiosk with the Zulu clock, version badge, touch controls, and 30-day telemetry selected. |
| `steam-deck-kiosk.gif` | A recording of the Steam Deck kiosk: tapping the desktop launcher, then scrolling the dashboard by touch. |
| `dashboard.png` | The desktop telemetry console with its health-aware current-session bar, charts, downtime, and thermal ribbon. |
| `overheat-markers.png` | The four-chart grid during a thermal event, showing the orange throttle and red shutdown markers. |
| `thermal-ribbon.png` | The daily-aligned thermal ribbon (3d or 7d range) showing a recurring pattern (the signature view). |
| `insights-skymap.png` | The **Insights** view with the SNR obstruction sky map and dish hardware/firmware panel. Needs a live dish. |
| `telemetry-viewer.png` | The **Telemetry** viewer with a row selected to show normalized flags and the stored, history-trimmed gRPC payload snapshot. |
| `pdf-report.png` | A page of an exported **PDF Report** (health score + findings). |

Tips for clean captures:

- Run the app against a live dish so charts and cards contain real data.
- Use the app's own window (no desktop clutter); crop to the window.
- Desktop captures should be roughly 1400–1800 px wide. Keep the Raspberry Pi kiosk capture at its native 1024x600 resolution.
- Strip EXIF and other camera metadata from hardware photographs before committing
  them. Review the full-resolution display text even when it is unreadable at
  README scale.

## Before committing a screenshot

Heatshield can store coordinates. When `get_location` is permitted, its latest
fix is written to subsequent sample rows; manual coordinates and the local API
token are stored in Settings. A few things can leak in screenshots and exports:

- **Dish GPS card.** The status sidebar shows live coordinates whenever a fix
  is available. Crop or blur that card.
- **Manual coordinates.** Settings shows any you have set.
- **Local API token.** Settings reveals the bearer token after the API starts.
- **Router hardware IDs.** `Router-…` strings appear in the Insights router
  list, in the telemetry viewer's flags and payload panes, and in exported
  reports. Redact them.
- **Database path.** The footer shows your real user profile path.

The current screenshots have router IDs replaced with `Router-REDACTED` where
visible and the footer path normalized to
`C:\Users\you\AppData\Roaming\heatshield\heatshield.db`. Nothing else in them is
altered — the telemetry, timestamps, markers, findings and health scores are
exactly what the app rendered from recorded samples.

`steam-deck-kiosk.gif` needed no redaction. It is a handheld recording of the
Deck rather than a screen capture, and at its 640x360 source resolution no
on-screen text survives — the sidebar, flags panel and footer are unreadable
even upscaled. Check any replacement recording the same way before committing
it: a screen capture, or a sharper camera, would carry all of the fields above.
