import { describe, expect, it } from 'vitest'
import { samplesToCsv } from '../shared/csv'
import type { Sample } from '../shared/types'

describe('CSV export', () => {
  it('includes raw JSON and escapes quotes, commas, and line breaks', () => {
    const sample: Sample = {
      id: 7,
      timestamp: '2026-01-01T00:00:00.000Z',
      reachable: true,
      dish_state: 'CONNECTED',
      uptime_seconds: 1,
      down_mbps: 2,
      up_mbps: 3,
      latency_ms: 4,
      drop_rate: 0,
      obstruction_pct: 0,
      power_watts: 5,
      thermal_state: 0,
      thermal_flags: {},
      flags: {},
      raw: { note: 'dish, said "hello"\nnext' }
    }
    const csv = samplesToCsv([sample])
    expect(csv.split('\r\n')[0]).toContain('raw_json')
    expect(csv).toContain('""note"":""dish, said')
    expect(csv).toContain('\\nnext')
  })

  it('prefixes spreadsheet formula-looking cells', () => {
    const sample: Sample = {
      id: 8,
      timestamp: '2026-01-01T00:00:00.000Z',
      reachable: true,
      dish_state: '=CONNECTED',
      uptime_seconds: 1,
      down_mbps: 2,
      up_mbps: 3,
      latency_ms: 4,
      drop_rate: 0,
      obstruction_pct: 0,
      power_watts: 5,
      thermal_state: 0,
      thermal_flags: {},
      flags: {},
      raw: {}
    }
    const row = samplesToCsv([sample]).split('\r\n')[1]

    expect(row).toContain(",'=CONNECTED,")
  })
})
