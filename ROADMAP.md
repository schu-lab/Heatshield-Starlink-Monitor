# Heatshield Roadmap — "Nexus Telemetry class" upgrade

Target: bring Heatshield toward the feature set and polish shown in the Nexus
Telemetry demo (https://nexustelemetry.com/), adapted to Heatshield's
local-first, Starlink Mini focus.

Phases are ordered by impact-per-effort and by dependency: earlier phases
unlock data that later phases visualize.

---

## Phase 1 — Real dish GPS + location truth (small)

Fixes the "weather says Oceanside while I'm at Fort Irwin" problem.

- [x] Add `get_location` to the collector's discovered request fields
      (`electron/main/collector.ts`), alongside `get_status` / `get_history` /
      `get_obstruction_map`.
- [x] Poll it at a slow cadence (every 5 min) and keep the last fix in the
      monitor (`latitude`, `longitude`, `altitudeMeters`, `source`).
      *(Persisting per-sample coordinates deferred to Phase 6 route tracking.)*
- [x] Wire real coordinates into `resolveLocation()` in
      `electron/main/weather.ts` so priority is:
      explicit settings coords → **live dish GPS** → geocoded settings text.
- [x] Graceful degradation: `get_location` returns PermissionDenied unless the
      user enables *Starlink app → Settings → Advanced → Debug data → "Allow
      access on local network"*. Detect that error and surface the hint in the
      Weather panel + Settings.
- [x] Show location source + coordinates in the UI (Weather panel footer shows
      live dish GPS coords/altitude or the unlock hint). *(Dedicated Location
      card with mini-map deferred to Phase 2 polish.)*

## Phase 2 — Dish insights: verdicts, boot timeline, alignment drift (small–medium)

Mostly presentation over data we already fetch.

- [x] Obstruction headline verdict: big "0.0% — Excellent — No drops expected"
      style summary in `DishInsightsViewer` (thresholds over
      `obstruction.fractionPct` / `timeObstructedPct`).
- [x] Boot sequence timeline: `initialization_duration_seconds` from
      `get_status` rendered as RF Ready → GPS Valid → … → Stable Connection
      chips with an "online in Xs" badge.
- [x] Alignment card: boresight az/el with drift vs. desired boresight,
      tilt angle, uncertainty, attitude state.
- [x] SNR / signal-quality stats (mean/min/max computed from the obstruction
      map grid) in the metrics panel.
- [x] Sky-plot cosmetics: N/E/S/W compass labels, ring/zenith labels.

## Note — local weather feature removed (2026-07-06)

The Open-Meteo weather panel was removed at the user's request (wrong data
from a stale 0,0 coordinate override eroded trust; dish GPS was still locked).
Dish GPS location itself stays (sidebar "Dish GPS" card, `shared/location.ts`,
monitor polling) — Phases 5/6 depend on it. If weather returns, rebuild it on
top of the dish GPS location source only.

## Phase 3 — Built-in speed test with gauges (medium)

The demo's most "shareable" screen.

- [x] New Speed Test modal: two SVG gauges (download/upload) with animated
      needles, red peak markers, progress bar, results row
      (down / up / latency+jitter / server), "Run Again".
- [x] Engine v1: HTTP test against Cloudflare (`speed.cloudflare.com`),
      measured from this device. Chunked transfers in a time budget —
      single large requests get 403'd by their WAF.
- [ ] Engine v2 (optional): trigger the dish/router built-in speed test via
      gRPC where available and compare "via router" vs "from this device".
- [x] Log results to SQLite (`speed_tests`, covered by retention purge);
      history shows as hoverable markers on the Throughput chart.

## Phase 4 — Diagnostics tab (medium) — DONE

- [x] Ping tool: ICMP (or TCP fallback) to any host **from this device**, and
      via the dish's gRPC `ping_host` where exposed — show both raw outputs
      side by side like Nexus ("FROM THIS DEVICE" / "VIA STARLINK ROUTER").
- [x] Traceroute + DNS lookup panels (child_process in main, streamed to UI).
- [x] Latency waterfall: Terminal → PoP → Internet segment bars per poll
      (dish latency from `get_status`, PoP/Internet from pings to the PoP
      gateway and a public anchor).
- [x] ~~Radio temperature trend chart~~ N/A on this hardware: 0 of ~17,800
      recorded samples ever carried a temperature field (verified 2026-07-07).
      Sidebar shows "Temperature not exposed"; revisit if firmware adds it.

## Phase 5 — Satellite sky view (large, the wow feature)

- [x] Fetch Starlink TLEs from CelesTrak (group=starlink, cached locally in
      userData, refresh ~every 6 h; TLE age + source shown under the sky map).
      Note: CelesTrak 403s rapid re-downloads — SkyService backs off 5 min
      between failed attempts and serves the stale cache meanwhile.
- [x] Propagate with satellite.js (~7 ms for the full ~10.7k constellation);
      az/el/range above the horizon. Observer position: live dish GPS →
      manual coordinates in Settings (added as fallback while GPS is
      permission-locked) → hint in the UI when neither is set.
- [x] v1: live satellites overlaid on the polar sky plot (5 s refresh while
      Insights is open); likely serving satellite highlighted (highest
      elevation ≥ 25°). *(Correlating serving pick with latency/drop blips
      deferred to the handoff-marker work below.)*
- [ ] Handoff markers: Starlink reschedules on 15 s boundaries — mark latency
      chart with satellite-change ticks (Nexus's "Sat Changes" triangles).
- [ ] v2 (stretch): 2D world map (MapLibre GL + free raster tiles or bundled
      Natural Earth imagery) with constellation dots, terminal→satellite line,
      orbital-shell color coding. A 3D globe is explicitly out of scope until
      the 2D view proves out.

## Phase 6 — Sessions, routes, and reports (medium–large)

- [x] "Session" concept over the existing continuous log: named start/stop
      recording, live duration timer (topbar REC chip + Sessions modal),
      session history table. One active session at a time; starting a new one
      closes the previous.
- [x] Session summary: avg/peak stats per session (download, upload, latency,
      drop rate, power, reachability, GPS point count) computed in SQL over
      the session's sample window.
- [x] Scope the PDF export to a session (per-row export in the Sessions
      modal; report window generalized from fixed ranges to arbitrary
      start/end). *(Kept the existing report template — it already leads with
      executive-summary stat cards.)*
- [ ] GPS route tracking: per-sample lat/lon columns + logging from dish GPS
      are DONE (2026-07-07); route *rendering* deferred until dish GPS is
      unlocked — a static manual coordinate draws no route.

## Phase 7 — Always-on polish (small–medium, anytime)

- [ ] Boot splash: logo + terminal-style connection log
      ("Connecting to terminal at 192.168.100.1:9200… gRPC stream active…").
- [ ] Tray/menu-bar quick popover: health ring, down/up sparklines, power with
      est. kWh/day, obstruction summary (reuse StatusSidebar data).
- [ ] Visual pass: monospace digits for metrics, uppercase micro-labels,
      panel slide-in transitions, peak badges on metric cards
      (e.g. "▲ 222.05 Mbps").
- [ ] Notifications for threshold events (alerts.ts already computes events).

## Phase 8 — Explainability & trust (small–medium)

Requested 2026-07-08: the dashboard states facts but doesn't explain them.

- [x] Status card details: clicking a Live Status card (Reachability, Dish
      state, Latency, Drop rate, Power, Obstruction, Thermal state, Uptime,
      Uplink, Dish GPS) opens a plain-language explainer: what the metric
      means, where it comes from (which gRPC field), what good/bad looks
      like, and the current alert threshold if one applies. Content in
      `src/lib/explainers.ts`; alert facts render live from
      `shared/alertRules.ts` (the same table the alert engine runs).
- [x] Health score breakdown: clicking the Health Score card shows each
      penalty with its point cost. Scoring lives in `shared/score.ts`:
      `computeLiveHealthScore` (sidebar — current sample + open alerts only,
      so the score recovers the moment a condition clears; per user feedback
      2026-07-08 a windowed sidebar score was rejected) and
      `computeHealthScore` (windowed, used by the PDF report). Both are
      itemized; live conditions are evaluated by `evaluateAlertConditions`,
      the same function the alert engine runs.
- [x] Same explainer treatment for chart alert lines (click "ALERT 150" →
      severity, trigger condition, hysteresis, backdating — from
      `shared/alertRules.ts`, consumed by `electron/main/alerts.ts`).

## Leftovers from earlier phases

- Phase 5: latency-chart handoff markers (15 s reschedule ticks); 2D map v2.
- Phase 6: route rendering (needs dish GPS unlock or moving manual coords).
- Phase 3: optional dish/router built-in speed test engine v2.

## Deliberately deprioritized

- Game-server latency lab (Fortnite/CS tables) — high effort, niche unless
  the audience skews gamers.
- Connected-devices/router-LAN inventory — router API surface varies too much.
- 3D globe — only after Phase 5 v2 proves demand.
