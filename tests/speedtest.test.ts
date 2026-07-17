import { describe, expect, it } from 'vitest'
import { computeMbps, summarizeLatency, windowedMbps } from '../shared/speedtest'

describe('speed test math', () => {
  it('converts bytes over time into megabits per second', () => {
    expect(computeMbps(1_000_000, 1_000)).toBe(8)
    expect(computeMbps(12_500_000, 1_000)).toBe(100)
    expect(computeMbps(0, 1_000)).toBeNull()
    expect(computeMbps(1_000, 0)).toBeNull()
  })

  it('summarizes latency as best sample plus mean successive jitter', () => {
    expect(summarizeLatency([30, 34, 28, 31])).toEqual({
      latencyMs: 28,
      jitterMs: (4 + 6 + 3) / 3
    })
    expect(summarizeLatency([42])).toEqual({ latencyMs: 42, jitterMs: null })
    expect(summarizeLatency([])).toEqual({ latencyMs: null, jitterMs: null })
  })

  it('computes throughput over the sliding tail window only', () => {
    const samples = [
      { atMs: 0, totalBytes: 0 },
      { atMs: 1_000, totalBytes: 1_000_000 },
      { atMs: 2_000, totalBytes: 2_000_000 },
      { atMs: 3_000, totalBytes: 15_500_000 }
    ]
    // Window (>=1.5s back from t=3000) starts at t=1000: 14.5MB over 2s = 58 Mbps.
    expect(windowedMbps(samples)).toBeCloseTo(58, 5)
    expect(windowedMbps([{ atMs: 0, totalBytes: 0 }])).toBeNull()
  })
})
