import type { EventRecord, Settings, StoredSample } from './types'

export type AlertType =
  | 'dish_unreachable'
  | 'thermal_throttle'
  | 'thermal_shutdown'
  | 'high_latency'
  | 'high_drop_rate'
  | 'obstruction'
  | 'dish_state'

export const NATIVE_ALERT_PREFIX = 'starlink_alert_'

interface NativeAlertDefinition {
  title: string
  severity: EventRecord['severity']
}

export interface NativeAlertInfo {
  type: string
  name: string
  title: string
  severity: EventRecord['severity']
  known: boolean
}

const KNOWN_NATIVE_ALERTS: Record<string, NativeAlertDefinition> = {
  motors_stuck: { title: 'Actuator motor stuck', severity: 'high' },
  tilt_motor_stuck: { title: 'Tilt motor stuck', severity: 'high' },
  low_motor_current: { title: 'Low motor current', severity: 'high' },
  mast_not_near_vertical: { title: 'Mast not near vertical', severity: 'warning' },
  unable_to_align: { title: 'Unable to align', severity: 'high' },
  slow_ethernet_speeds: { title: 'Slow Ethernet speed', severity: 'warning' },
  slow_ethernet_speeds_100: { title: 'Ethernet limited to 100 Mbps', severity: 'warning' },
  upsu_router_port_slow: { title: 'Router port slow', severity: 'warning' },
  power_disconnect_detected: { title: 'Power disconnect detected', severity: 'critical' },
  dish_water_detected: { title: 'Dish water detected', severity: 'high' },
  router_water_detected: { title: 'Router water detected', severity: 'high' },
  unexpected_location: { title: 'Unexpected location', severity: 'high' },
  install_pending: { title: 'Install pending', severity: 'warning' },
  roaming: { title: 'Roaming', severity: 'warning' },
  is_heating: { title: 'Dish heating', severity: 'warning' },
  is_power_save_idle: { title: 'Power save idle', severity: 'warning' },
  lower_signal_than_predicted: { title: 'Lower signal than predicted', severity: 'warning' },
  obstruction_map_reset: { title: 'Obstruction map reset', severity: 'warning' }
}

const NATIVE_ALERTS_HANDLED_BY_CORE_RULES = new Set([
  'power_supply_thermal_throttle',
  'thermal_throttle',
  'thermal_shutdown',
  'overheat_shutdown'
])

// One alert rule as the engine actually runs it. The alert engine
// (electron/main/alerts.ts) evaluates `active` per sample itself, but takes
// severity, hysteresis, and the event message from here — and the UI
// explainers read the same record — so the copy shown to the user is the
// behavior that fires, by construction.
export interface AlertRule {
  type: AlertType
  title: string
  severity: EventRecord['severity']
  // Consecutive failing samples required before the event opens. The event is
  // backdated to the first failing sample; it closes on the first sample
  // where the condition is no longer true (no hysteresis on close).
  required: number
  // Plain-language trigger condition with live thresholds filled in.
  trigger: (settings: Settings) => string
  // What makes the alert close again.
  clears: string
  // Event message persisted when the alert opens (must stay stable: it is
  // stored in the events table and shown in reports).
  message: (settings: Settings, sample: StoredSample) => string
  // The Settings field that drives the trigger, when one applies.
  threshold?: (settings: Settings) => { value: number; unit: string; settingLabel: string }
}

// Order matters: the engine evaluates rules in this order every poll.
export const ALERT_TYPES: AlertType[] = [
  'dish_unreachable',
  'thermal_throttle',
  'thermal_shutdown',
  'high_latency',
  'high_drop_rate',
  'obstruction',
  'dish_state'
]

// Evaluates every rule's trigger condition against one sample. The alert
// engine uses this to decide what is failing each poll, and the live health
// score uses it to explain what is affecting the link right now — same
// function, so they cannot disagree.
export function evaluateAlertConditions(sample: StoredSample, settings: Settings): Record<AlertType, boolean> {
  const connected = ['CONNECTED', 'ONLINE'].includes(sample.dish_state.toUpperCase())
  const throttle =
    sample.thermal_state === 2 ||
    Object.entries(sample.thermal_flags).some(
      ([key, value]) => activeFlagValue(value) && /thermal.?throttle/i.test(`${key}.${String(value)}`)
    )
  const shutdownByFlag = Object.entries(sample.thermal_flags).some(
    ([key, value]) => activeFlagValue(value) && /thermal.?shutdown|overheat.?shutdown/i.test(`${key}.${String(value)}`)
  )
  const shutdown = (sample.reachable && sample.thermal_state === 3) || shutdownByFlag
  return {
    dish_unreachable: !sample.reachable,
    thermal_throttle: throttle,
    thermal_shutdown: shutdown,
    high_latency: sample.latency_ms !== null && sample.latency_ms > settings.latencyThresholdMs,
    high_drop_rate: sample.drop_rate !== null && sample.drop_rate > settings.dropRateThresholdPct,
    obstruction: sample.obstruction_pct !== null && sample.obstruction_pct > settings.obstructionThresholdPct,
    dish_state: sample.reachable && !connected
  }
}

export function evaluateNativeAlertConditions(sample: StoredSample): Array<{
  type: string
  severity: EventRecord['severity']
  message: string
}> {
  const names = new Set<string>()
  for (const [path, value] of Object.entries(sample.flags)) {
    const name = nativeAlertName(path, value)
    if (name && !NATIVE_ALERTS_HANDLED_BY_CORE_RULES.has(name)) names.add(name)
  }
  return [...names].sort().map((name) => {
    const definition = KNOWN_NATIVE_ALERTS[name] ?? { title: humanizeAlertName(name), severity: 'warning' as const }
    return {
      type: nativeAlertType(name),
      severity: definition.severity,
      message: `Starlink alert active: ${definition.title}`
    }
  })
}

export function isNativeAlertType(type: string): boolean {
  return type.startsWith(NATIVE_ALERT_PREFIX)
}

export function titleForNativeAlertType(type: string): string {
  return nativeAlertInfoForType(type).title
}

export function nativeAlertInfoForType(type: string): NativeAlertInfo {
  const name = type.startsWith(NATIVE_ALERT_PREFIX) ? type.slice(NATIVE_ALERT_PREFIX.length) : normalizeAlertName(type) ?? type
  const definition = KNOWN_NATIVE_ALERTS[name]
  return {
    type: type.startsWith(NATIVE_ALERT_PREFIX) ? type : nativeAlertType(name),
    name,
    title: definition?.title ?? humanizeAlertName(name),
    severity: definition?.severity ?? 'warning',
    known: definition !== undefined
  }
}

function activeFlagValue(value: unknown): boolean {
  return (
    value === true ||
    value === 1 ||
    (typeof value === 'string' && /^(true|active|warning|critical|thermal.?shutdown|thermal.?throttle)$/i.test(value))
  )
}

function nativeAlertType(name: string): string {
  return `${NATIVE_ALERT_PREFIX}${name}`
}

function nativeAlertName(path: string, value: unknown): string | null {
  if (typeof value === 'boolean' || typeof value === 'number') {
    if (!activeFlagValue(value)) return null
    return alertNameFromPath(path)
  }

  if (typeof value !== 'string') return null
  if (isInactiveAlertString(value)) return null
  const fromValue = alertNameFromEnum(value)
  if (fromValue) return fromValue
  if (pathHasAlertContainer(path) && activeFlagValue(value)) return alertNameFromPath(path)
  return null
}

function alertNameFromPath(path: string): string | null {
  if (!pathHasAlertContainer(path)) return null
  return normalizeAlertName(path.split('.').at(-1) ?? path)
}

function alertNameFromEnum(value: string): string | null {
  const normalized = normalizeAlertName(value)
  if (!normalized) return null
  if (!/^(?:dish_)?alert_/.test(normalized) && !KNOWN_NATIVE_ALERTS[normalized]) return null
  return normalizeAlertName(normalized.replace(/^(?:dish_)?alert_/, ''))
}

function pathHasAlertContainer(path: string): boolean {
  return /(^|\.)(alerts?|dishAlerts?|dish_alerts?)(\.|\[|$)/i.test(path) || /(^|\.|\[)alert[A-Z_]/.test(path)
}

function normalizeAlertName(value: string): string | null {
  const normalized = value
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-z0-9]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()
    .replace(/^(?:dish_)?alerts?_/, '')
  if (!normalized || ['alert', 'alerts', 'none', 'unknown', 'no_alert', 'no_alerts'].includes(normalized)) return null
  return normalized
}

function isInactiveAlertString(value: string): boolean {
  return /^(?:false|inactive|none|no[_ -]?alerts?|ok|nominal|unknown)$/i.test(value.trim())
}

function humanizeAlertName(name: string): string {
  return name.replaceAll('_', ' ').replace(/\b\w/g, (character) => character.toUpperCase())
}

export const ALERT_RULES: Record<AlertType, AlertRule> = {
  dish_unreachable: {
    type: 'dish_unreachable',
    title: 'Dish unreachable',
    severity: 'critical',
    required: 2,
    trigger: (settings) =>
      `A telemetry poll to the dish at ${settings.dishHost}:${settings.grpcPort} fails or times out (7 s deadline).`,
    clears: 'Closes on the first successful poll.',
    message: () => 'Dish unreachable for two consecutive polls'
  },
  thermal_throttle: {
    type: 'thermal_throttle',
    title: 'Thermal throttling',
    severity: 'high',
    required: 1,
    trigger: () => 'The dish sets a live status flag matching "thermal throttle".',
    clears: 'Closes on the first sample without the flag.',
    message: () => 'Thermal throttling is active'
  },
  thermal_shutdown: {
    type: 'thermal_shutdown',
    title: 'Thermal shutdown',
    severity: 'critical',
    required: 1,
    trigger: () =>
      'The dish sets a thermal/overheat shutdown flag, or its derived thermal state reads Shutdown while the dish is still reachable.',
    clears: 'Closes on the first sample without a shutdown condition.',
    message: () => 'Thermal shutdown detected'
  },
  high_latency: {
    type: 'high_latency',
    title: 'High latency',
    severity: 'warning',
    required: 3,
    trigger: (settings) => `POP ping latency exceeds ${settings.latencyThresholdMs} ms.`,
    clears: 'Closes on the first sample at or below the threshold (or with no latency reading).',
    message: (settings) => `Latency exceeded ${settings.latencyThresholdMs} ms for three samples`,
    threshold: (settings) => ({
      value: settings.latencyThresholdMs,
      unit: 'ms',
      settingLabel: 'Latency threshold'
    })
  },
  high_drop_rate: {
    type: 'high_drop_rate',
    title: 'High drop rate',
    severity: 'high',
    required: 3,
    trigger: (settings) => `POP ping drop rate exceeds ${settings.dropRateThresholdPct}%.`,
    clears: 'Closes on the first sample at or below the threshold (or with no drop-rate reading).',
    message: (settings) => `Drop rate exceeded ${settings.dropRateThresholdPct}% for three samples`,
    threshold: (settings) => ({
      value: settings.dropRateThresholdPct,
      unit: '%',
      settingLabel: 'Drop rate threshold'
    })
  },
  obstruction: {
    type: 'obstruction',
    title: 'Obstruction',
    severity: 'warning',
    required: 1,
    trigger: (settings) => `The obstructed fraction of the sky view exceeds ${settings.obstructionThresholdPct}%.`,
    clears: 'Closes on the first sample at or below the threshold.',
    message: (settings) => `Obstruction exceeded ${settings.obstructionThresholdPct}%`,
    threshold: (settings) => ({
      value: settings.obstructionThresholdPct,
      unit: '%',
      settingLabel: 'Obstruction threshold'
    })
  },
  dish_state: {
    type: 'dish_state',
    title: 'Dish state',
    severity: 'high',
    required: 2,
    trigger: () => 'The dish is reachable but reports a state other than CONNECTED or ONLINE (e.g. BOOTING, SEARCHING, STOWED).',
    clears: 'Closes on the first sample back in CONNECTED/ONLINE (or once the dish is unreachable, when the unreachable alert takes over).',
    message: (_settings, sample) => `Dish state is ${sample.dish_state}`
  }
}
