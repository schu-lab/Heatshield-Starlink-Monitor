import type { AlertType } from '../../shared/alertRules'

export type MetricId =
  | 'reachability'
  | 'dish_state'
  | 'latency'
  | 'drop_rate'
  | 'power'
  | 'obstruction'
  | 'thermal'
  | 'uptime'
  | 'uplink'
  | 'dish_gps'

// Plain-language card explainers. Every claim here must describe what the
// code actually does: field names match shared/normalization.ts, poll
// behavior matches electron/main/collector.ts and monitor.ts, and alert facts
// are rendered live from shared/alertRules.ts (not repeated here).
export interface MetricExplainer {
  id: MetricId
  title: string
  what: string
  // Where the number comes from: a code-styled field/request name plus a
  // plain-language note on how Heatshield reads it.
  sourceField: string | null
  sourceNote: string
  good: string
  bad: string
  // Not every metric has a failure state. Where the second card describes
  // expected behavior rather than a fault - a dish that reports its GPS as
  // locked, which current firmware does by design - it reads as a neutral
  // notice instead of a red problem.
  badTone?: 'bad' | 'notice'
  alertTypes: AlertType[]
  footnote?: string
}

export const METRIC_EXPLAINERS: Record<MetricId, MetricExplainer> = {
  reachability: {
    id: 'reachability',
    title: 'Reachability',
    what: 'Whether the most recent telemetry poll got an answer from the dish. Heatshield calls the dish’s gRPC service on your local network at every poll; if the call fails or times out (7 s deadline), the whole sample is recorded as Unreachable.',
    sourceField: null,
    sourceNote:
      'Not a dish-reported field — Heatshield derives it from whether its own get_status gRPC call succeeded. All other metrics in that sample are blank when it fails.',
    good: '“Reachable” continuously. Brief gaps during dish reboots or firmware updates are normal.',
    bad: '“Unreachable” means this computer could not talk to the dish: power loss, cabling/Wi-Fi problems between you and the Starlink router, a rebooting dish — or the wrong dish address in Settings.',
    alertTypes: ['dish_unreachable']
  },
  dish_state: {
    id: 'dish_state',
    title: 'Dish state',
    what: 'The operating state the dish reports for itself, e.g. CONNECTED, BOOTING, SEARCHING, STOWED.',
    sourceField: 'dishGetStatus.state',
    sourceNote:
      'From the get_status response; if no state field is present, Heatshield falls back to the outage cause field. NO_OUTAGE and UNKNOWN are shown as CONNECTED. UNREACHABLE is Heatshield’s own label for failed polls.',
    good: 'CONNECTED or ONLINE — the dish has a satellite link and is passing traffic.',
    bad: 'Anything else: BOOTING/SEARCHING while acquiring satellites, STOWED if the dish is folded, THERMAL_SHUTDOWN when overheated, or an outage cause while the link is down.',
    alertTypes: ['dish_state']
  },
  latency: {
    id: 'latency',
    title: 'Latency',
    what: 'Round-trip time from the dish to its Starlink ground station (Point of Presence). This is the satellite hop only — it does not include your LAN or the path beyond the POP, so real-world ping to a game server will read higher.',
    sourceField: 'pop_ping_latency_ms',
    sourceNote: 'From the get_status response; if missing there, the newest entry of the get_history ring buffer.',
    good: 'Starlink Mini typically sits around 25–60 ms to the POP. Short spikes during satellite handoffs are normal.',
    bad: 'Sustained values above your alert threshold suggest congestion, obstruction, or a degraded satellite view.',
    alertTypes: ['high_latency']
  },
  drop_rate: {
    id: 'drop_rate',
    title: 'Drop rate',
    what: 'The fraction of the dish’s own pings to its ground station that got no reply — packet loss on the satellite link, shown as a percentage.',
    sourceField: 'pop_ping_drop_rate',
    sourceNote:
      'From the get_status response (fallback: newest get_history entry). The dish reports a 0–1 fraction; Heatshield multiplies it by 100.',
    good: 'At or near 0%. Momentary blips during satellite handoffs are normal.',
    bad: 'Sustained loss above a few percent makes calls and gaming stutter; common causes are obstructions and bad weather.',
    alertTypes: ['high_drop_rate']
  },
  power: {
    id: 'power',
    title: 'Power',
    what: 'Electrical power the dish is drawing right now, in watts.',
    sourceField: 'power_in',
    sourceNote:
      'The newest entry of the get_history ring buffer (aligned by the buffer’s sample counter). It is not present in get_status, so it can lag one poll behind.',
    good: 'A Starlink Mini typically draws roughly 15–40 W, varying with traffic. Useful for sizing batteries in the field.',
    bad: 'No alert watches this value. A blank reading just means the history call failed; unusually high sustained draw is worth comparing against thermal state.',
    alertTypes: []
  },
  obstruction: {
    id: 'obstruction',
    title: 'Obstruction',
    what: 'How much of the dish’s sky view is blocked by trees, buildings, terrain, or anything else, as the dish itself estimates it.',
    sourceField: 'obstructionStats.fraction_obstructed',
    sourceNote:
      'From the get_status response. The dish reports a 0–1 fraction; Heatshield multiplies it by 100. The Insights sky map shows where the blockage is.',
    good: '0% — clear sky. Anything under ~1% rarely causes noticeable drops.',
    bad: 'Rising obstruction means interrupted satellite tracking: brief outages, latency spikes, and drop-rate spikes that repeat at the same sky positions.',
    alertTypes: ['obstruction']
  },
  thermal: {
    id: 'thermal',
    title: 'Thermal state',
    what: 'Heatshield’s summary of the dish’s heat protection: Nominal, Warning, Throttled, or Shutdown.',
    sourceField: null,
    sourceNote:
      'Derived, not a single dish field: Heatshield scans the live status flags for thermal-related names. A shutdown-type flag reads as Shutdown; a throttle-type flag as Throttled; any other active thermal/temperature flag as Warning. If the dish goes unreachable while already Throttled or Shutdown, Heatshield keeps showing Shutdown (“thermal context lost”) rather than pretending it recovered.',
    good: 'Nominal — no thermal protection flags are active.',
    bad: 'Throttled means the dish is deliberately slowing itself to shed heat; Shutdown means it stopped transmitting. Shade, airflow, or repositioning off hot surfaces are the usual fixes.',
    alertTypes: ['thermal_throttle', 'thermal_shutdown'],
    footnote:
      'This dish’s firmware does not expose a numeric temperature (0 of ~17,800 recorded samples ever carried one — verified 2026-07-07), so state is inferred from flags only.'
  },
  uptime: {
    id: 'uptime',
    title: 'Uptime',
    what: 'How long the dish has been running since it last booted.',
    sourceField: 'device_state.uptime_s',
    sourceNote: 'From the get_status response, in seconds.',
    good: 'Steadily increasing. Long uptimes are fine.',
    bad: 'Resets to zero mean the dish rebooted: power interruptions, firmware updates (often overnight), or crashes. No alert watches this value — reboots show up as unreachable alerts instead.',
    alertTypes: []
  },
  uplink: {
    id: 'uplink',
    title: 'Uplink',
    what: 'Upload traffic actually flowing through the dish at the moment of the poll — a usage reading, not a speed test. Near-zero just means nothing was uploading.',
    sourceField: 'uplink_throughput_bps',
    sourceNote:
      'From the get_status response (fallback: newest get_history entry), converted from bits per second to Mbps. For measured capacity, use the Speed test button.',
    good: 'Whatever your current usage is — during a sustained upload the Mini usually lands somewhere in the 5–25 Mbps range depending on cell load.',
    bad: 'No alert watches this value. Consistently tiny readings during a real upload point at link problems visible in latency and drop rate.',
    alertTypes: []
  },
  dish_gps: {
    id: 'dish_gps',
    title: 'Dish GPS',
    what: 'The dish’s own GPS fix — latitude, longitude, and altitude. It feeds the satellite sky view’s observer position and per-sample route logging.',
    sourceField: 'get_location',
    sourceNote:
      'A separate gRPC request, polled every 5 minutes (not every sample). Newer Starlink firmware has removed the local-GPS permission on many Mini units, so this request returns PermissionDenied and Heatshield shows “Locked” — that is the expected state, not a fault. Older firmware could unlock it under Debug data (“Allow access on local network”).',
    good: 'Live coordinates with a recent update — the sky view can pick the serving satellite from your true position.',
    bad: '“Locked” is normal on current Mini firmware and is expected to stay that way on newer hardware: set manual coordinates in Settings and the sky view uses those instead. “Pending” means no successful location poll yet.',
    badTone: 'notice',
    alertTypes: []
  }
}
