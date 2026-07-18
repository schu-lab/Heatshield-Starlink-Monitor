import type { Sample } from './types'

const HEADERS = [
  'id',
  'timestamp',
  'reachable',
  'dish_state',
  'uptime_seconds',
  'down_mbps',
  'up_mbps',
  'latency_ms',
  'drop_rate',
  'obstruction_pct',
  'power_watts',
  'thermal_state',
  'thermal_flags_json',
  'raw_json'
] as const

const SPREADSHEET_FORMULA_PREFIX = /^(?:[ \t\r\n]*[=+\-@]|[\t\r\n])/

function escapeCsv(value: unknown): string {
  let stringValue = value === null || value === undefined ? '' : String(value)
  if (SPREADSHEET_FORMULA_PREFIX.test(stringValue)) stringValue = `'${stringValue}`
  if (/[",\r\n]/.test(stringValue)) return `"${stringValue.replaceAll('"', '""')}"`
  return stringValue
}

export const CSV_HEADER_LINE = `${HEADERS.join(',')}\r\n`

// Exposed per row so a long export can be streamed to disk: a month of
// samples carries their stored payloads and will not fit in one string.
export function sampleToCsvLine(sample: Sample): string {
  const values: unknown[] = [
    sample.id,
    sample.timestamp,
    sample.reachable,
    sample.dish_state,
    sample.uptime_seconds,
    sample.down_mbps,
    sample.up_mbps,
    sample.latency_ms,
    sample.drop_rate,
    sample.obstruction_pct,
    sample.power_watts,
    sample.thermal_state,
    JSON.stringify(sample.thermal_flags),
    JSON.stringify(sample.raw)
  ]
  return `${values.map(escapeCsv).join(',')}\r\n`
}

export function samplesToCsv(samples: Sample[]): string {
  return CSV_HEADER_LINE + samples.map(sampleToCsvLine).join('')
}
