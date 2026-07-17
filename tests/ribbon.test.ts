import { describe, expect, it } from 'vitest'
import { aggregateRibbon } from '../shared/ribbon'
import type { Sample } from '../shared/types'

describe('thermal ribbon aggregation', () => {
  it('keeps the worst state and maxima in each bucket', () => {
    const end = Date.parse('2026-01-02T00:00:00.000Z')
    const samples = [
      sample('2026-01-01T23:51:00.000Z', 1, 30, 0.1),
      sample('2026-01-01T23:52:00.000Z', 2, 220, 3.2)
    ]
    const buckets = aggregateRibbon(samples, '6h', end)
    const populated = buckets.find((bucket) => bucket.sampleCount === 2)
    expect(populated).toMatchObject({
      thermalState: 2,
      sampleCount: 2,
      maxLatency: 220,
      maxDropRate: 3.2,
      flags: ['thermal_throttle']
    })
    expect(buckets).toHaveLength(72)
  })
})

function sample(timestamp: string, thermalState: 0 | 1 | 2 | 3, latency: number, drop: number): Sample {
  return {
    timestamp,
    reachable: true,
    dish_state: 'CONNECTED',
    uptime_seconds: 1,
    down_mbps: 1,
    up_mbps: 1,
    latency_ms: latency,
    drop_rate: drop,
    obstruction_pct: 0,
    power_watts: 35,
    thermal_state: thermalState,
    thermal_flags: thermalState === 2 ? { thermal_throttle: true } : {},
    flags: {},
    raw: {}
  }
}
