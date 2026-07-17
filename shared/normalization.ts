import type { FlagValue, Sample, ThermalState } from './types'

type JsonRecord = Record<string, unknown>

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const pathMatches = (path: string, words: string[]): boolean => {
  const normalized = path.toLowerCase()
  return words.some((word) => normalized.includes(word))
}

export function flattenFlags(raw: unknown): Record<string, FlagValue> {
  const result: Record<string, FlagValue> = {}

  const visit = (value: unknown, path: string): void => {
    if (typeof value === 'boolean') {
      result[path] = value
      return
    }
    if (
      (typeof value === 'string' || typeof value === 'number') &&
      (pathMatches(path, ['alert', 'thermal', 'temp', 'overheat', 'throttle', 'outage', 'cause', 'state']) ||
        (typeof value === 'string' && /^[A-Z][A-Z0-9_]+$/.test(value)))
    ) {
      result[path] = value
      return
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`))
      return
    }
    if (isRecord(value)) {
      Object.entries(value).forEach(([key, item]) => visit(item, path ? `${path}.${key}` : key))
    }
  }

  visit(raw, '')
  return result
}

// Status-derived flags describe live dish state. History-derived ones are
// retained events (the dish's outage log grows with uptime — flattened, they
// bloated stored samples to 60+ KB), so persistence and IPC keep status only.
export function liveFlagsOf(flags: Record<string, FlagValue>): Record<string, FlagValue> {
  return Object.fromEntries(
    Object.entries(flags).filter(([key]) => key === 'status' || key.startsWith('status.'))
  )
}

export function deriveThermalState(flags: Record<string, FlagValue>): ThermalState {
  const truthy = Object.entries(flags).filter(
    ([, value]) =>
      value === true ||
      value === 1 ||
      (typeof value === 'string' && /^(true|active|warning|critical|thermal.?shutdown|thermal.?throttle)$/i.test(value))
  )
  if (truthy.some(([key, value]) => /thermal.?shutdown|overheat.?shutdown/i.test(`${key}.${String(value)}`))) return 3
  if (
    truthy.some(([key, value]) =>
      /thermal.?throttle|power.?supply.?thermal.?throttle/i.test(`${key}.${String(value)}`)
    )
  )
    return 2
  if (truthy.some(([key]) => /thermal|temp|overheat|throttle/i.test(key))) return 1
  return 0
}

function entriesDeep(value: unknown, path = ''): Array<[string, unknown]> {
  if (Array.isArray(value)) {
    return [[path, value], ...value.flatMap((item, index) => entriesDeep(item, `${path}[${index}]`))]
  }
  if (isRecord(value)) {
    return Object.entries(value).flatMap(([key, item]) => entriesDeep(item, path ? `${path}.${key}` : key))
  }
  return [[path, value]]
}

function pick(raw: unknown, patterns: RegExp[]): unknown {
  const entries = entriesDeep(raw)
  for (const pattern of patterns) {
    const found = entries.find(([path]) => pattern.test(path))
    if (found && found[1] !== undefined && found[1] !== null) return found[1]
  }
  return null
}

function numberValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}

function lastNumber(value: unknown): number | null {
  if (Array.isArray(value)) {
    for (let i = value.length - 1; i >= 0; i -= 1) {
      const parsed = numberValue(value[i])
      if (parsed !== null) return parsed
    }
  }
  return numberValue(value)
}

function lastByKey(raw: unknown, patterns: RegExp[]): number | null {
  return lastNumber(pick(raw, patterns))
}

// Public path-pattern number lookup for consumers outside normalization
// (e.g. shared/sun.ts pulling boresight angles out of a stored raw payload).
export function pickNumberByPath(raw: unknown, patterns: RegExp[]): number | null {
  return lastByKey(raw, patterns)
}

function asText(value: unknown, fallback: string): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback
}

export function normalizeTelemetry(statusResponse: unknown, historyResponse: unknown, now = new Date()): Sample {
  const raw = { status: statusResponse, history: historyResponse }
  const flags = flattenFlags(raw)
  const liveFlags = liveFlagsOf(flags)
  const thermalState = deriveThermalState(liveFlags)
  const reportedState = pick(statusResponse, [
    /dish_get_status\.state$/i,
    /dishGetStatus\.state$/i,
    /\.outage\.cause$/i
  ])
  const stateText = asText(reportedState, 'CONNECTED').toUpperCase()
  const state = stateText === 'NO_OUTAGE' || stateText === 'UNKNOWN' ? 'CONNECTED' : stateText
  const drop =
    lastByKey(statusResponse, [/pop_ping_drop_rate$/i, /popPingDropRate$/i]) ??
    latestHistoryNumber(historyResponse, [/pop_ping_drop_rate$/i, /popPingDropRate$/i])
  const obstruction = lastByKey(statusResponse, [/fraction_obstructed$/i, /fractionObstructed$/i])
  const thermalFlags = Object.fromEntries(
    Object.entries(liveFlags).filter(([key, value]) =>
      /thermal|temp|overheat|throttle|heating/i.test(`${key}.${String(value)}`)
    )
  )

  return {
    timestamp: now.toISOString(),
    reachable: true,
    dish_state: state,
    uptime_seconds: lastByKey(statusResponse, [/uptime_s$/i, /uptimeS$/i, /\.uptime$/i]),
    down_mbps: divide(
      lastByKey(statusResponse, [/downlink_throughput_bps$/i, /downlinkThroughputBps$/i]) ??
        latestHistoryNumber(historyResponse, [/downlink_throughput_bps$/i, /downlinkThroughputBps$/i]),
      1_000_000
    ),
    up_mbps: divide(
      lastByKey(statusResponse, [/uplink_throughput_bps$/i, /uplinkThroughputBps$/i]) ??
        latestHistoryNumber(historyResponse, [/uplink_throughput_bps$/i, /uplinkThroughputBps$/i]),
      1_000_000
    ),
    latency_ms:
      lastByKey(statusResponse, [/pop_ping_latency_ms$/i, /popPingLatencyMs$/i]) ??
      latestHistoryNumber(historyResponse, [/pop_ping_latency_ms$/i, /popPingLatencyMs$/i]),
    drop_rate: drop === null ? null : drop <= 1 ? drop * 100 : drop,
    obstruction_pct: obstruction === null ? null : obstruction <= 1 ? obstruction * 100 : obstruction,
    power_watts: latestHistoryNumber(historyResponse, [/power_in$/i, /powerIn$/i, /power_w$/i, /powerW$/i]),
    temperature_celsius: lastByKey(raw, [/temperature_c$/i, /temperatureC$/i, /temp_c$/i, /tempC$/i]),
    thermal_state: thermalState,
    thermal_flags: thermalFlags,
    flags,
    raw
  }
}

function divide(value: number | null, divisor: number): number | null {
  return value === null ? null : value / divisor
}

function latestHistoryNumber(history: unknown, patterns: RegExp[]): number | null {
  const value = pick(history, patterns)
  if (!Array.isArray(value) || value.length === 0) return lastNumber(value)
  const current = numberValue(pick(history, [/\.current$/i, /^current$/i]))
  if (current === null || current <= 0) return lastNumber(value)
  const index = ((Math.floor(current) - 1) % value.length + value.length) % value.length
  return numberValue(value[index])
}

export function unreachableSample(reason: unknown, previous?: Sample | null, now = new Date()): Sample {
  const wasThermallyBad = previous !== null && previous !== undefined && previous.thermal_state >= 2
  return {
    timestamp: now.toISOString(),
    reachable: false,
    dish_state: 'UNREACHABLE',
    uptime_seconds: null,
    down_mbps: null,
    up_mbps: null,
    latency_ms: null,
    drop_rate: null,
    obstruction_pct: null,
    power_watts: null,
    temperature_celsius: null,
    thermal_state: wasThermallyBad ? 3 : 0,
    thermal_flags: wasThermallyBad ? { thermal_context_lost: true } : {},
    flags: { reachable: false },
    raw: {
      error: reason instanceof Error ? reason.message : String(reason),
      previous_thermal_state: previous?.thermal_state ?? null
    }
  }
}
