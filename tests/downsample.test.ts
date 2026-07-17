import { describe, expect, it } from 'vitest'
import { downsampleForDashboard } from '../shared/downsample'
import { RANGE_MS } from '../shared/types'
import type { StoredSample } from '../shared/types'

const START = Date.parse('2026-07-06T00:00:00Z')
const POLL_MS = 5_000
const BUCKET_MS = RANGE_MS['24h'] / 450

function makeSample(id: number, overrides: Partial<StoredSample> = {}): StoredSample {
  return {
    id,
    timestamp: new Date(START + id * POLL_MS).toISOString(),
    reachable: true,
    dish_state: 'CONNECTED',
    uptime_seconds: 100,
    down_mbps: 5,
    up_mbps: 1,
    latency_ms: 30,
    drop_rate: 0,
    obstruction_pct: 0,
    power_watts: 25,
    temperature_celsius: null,
    thermal_state: 0,
    thermal_flags: {},
    flags: {},
    raw: null,
    ...overrides
  }
}

// A day of 5 s samples with a single one-sample latency spike in the middle.
function makeDay(spikeId: number): StoredSample[] {
  const total = (24 * 3600) / 5
  return Array.from({ length: total }, (_, id) =>
    id === spikeId ? makeSample(id, { latency_ms: 400 }) : makeSample(id)
  )
}

describe('downsampleForDashboard', () => {
  it('returns small inputs untouched', () => {
    const samples = Array.from({ length: 100 }, (_, id) => makeSample(id))
    expect(downsampleForDashboard(samples, BUCKET_MS)).toBe(samples)
  })

  it('always keeps a one-sample spike', () => {
    const spikeId = 9000
    const result = downsampleForDashboard(makeDay(spikeId), BUCKET_MS)
    expect(result.length).toBeLessThan(3000)
    expect(result.some((sample) => sample.id === spikeId)).toBe(true)
    expect(Math.max(...result.map((sample) => sample.latency_ms ?? 0))).toBe(400)
  })

  it('keeps the spike no matter how the query window slides', () => {
    const spikeId = 9000
    const day = makeDay(spikeId)
    // Slide the window one sample at a time across a full bucket's width, the
    // way each 5 s dashboard refresh does. The stride downsampler this
    // replaced picked a different subset at each offset, blinking the spike
    // in and out; bucketed selection must retain it at every offset.
    const bucketSamples = Math.ceil(BUCKET_MS / POLL_MS)
    for (let offset = 0; offset < bucketSamples; offset += 7) {
      const result = downsampleForDashboard(day.slice(offset), BUCKET_MS)
      expect(result.some((sample) => sample.id === spikeId)).toBe(true)
    }
  })

  it('selects identical rows for the overlapping part of consecutive windows', () => {
    const day = makeDay(9000)
    const a = downsampleForDashboard(day, BUCKET_MS)
    const b = downsampleForDashboard(day.slice(1), BUCKET_MS)
    // Ignore the first (partial) bucket of each result; past it, both windows
    // must pick exactly the same rows so charts do not jitter between refreshes.
    const firstFullBucket = Math.ceil(BUCKET_MS / POLL_MS) + 1
    const idsA = a.filter((sample) => sample.id >= firstFullBucket).map((sample) => sample.id)
    const idsB = b.filter((sample) => sample.id >= firstFullBucket).map((sample) => sample.id)
    expect(idsA).toEqual(idsB)
  })

  it('keeps an unreachable sample so outages still break the line', () => {
    const day = makeDay(9000)
    day[5000] = makeSample(5000, {
      reachable: false,
      dish_state: 'UNREACHABLE',
      down_mbps: null,
      up_mbps: null,
      latency_ms: null,
      drop_rate: null,
      power_watts: null
    })
    const result = downsampleForDashboard(day, BUCKET_MS)
    expect(result.some((sample) => sample.id === 5000 && !sample.reachable)).toBe(true)
  })

  it('emits samples in timestamp order', () => {
    const result = downsampleForDashboard(makeDay(9000), BUCKET_MS)
    for (let index = 1; index < result.length; index += 1) {
      expect(result[index].timestamp >= result[index - 1].timestamp).toBe(true)
    }
  })
})
