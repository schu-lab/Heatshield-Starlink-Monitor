import { RANGE_BUCKET_MS, RANGE_MS, type RangeKey, type RibbonBucket, type Sample, type ThermalState } from './types'

export function aggregateRibbon(
  samples: Sample[],
  range: RangeKey,
  endTime = Date.now()
): RibbonBucket[] {
  const bucketMs = RANGE_BUCKET_MS[range]
  const startTime = endTime - RANGE_MS[range]
  const count = Math.ceil(RANGE_MS[range] / bucketMs)
  const buckets: RibbonBucket[] = Array.from({ length: count }, (_, index) => ({
    start: new Date(startTime + index * bucketMs).toISOString(),
    end: new Date(Math.min(endTime, startTime + (index + 1) * bucketMs)).toISOString(),
    thermalState: -1,
    sampleCount: 0,
    maxLatency: null,
    maxDropRate: null,
    maxObstruction: null,
    flags: []
  }))

  for (const sample of samples) {
    const timestamp = Date.parse(sample.timestamp)
    const index = Math.floor((timestamp - startTime) / bucketMs)
    if (index < 0 || index >= buckets.length) continue
    const bucket = buckets[index]
    bucket.sampleCount += 1
    bucket.thermalState = Math.max(bucket.thermalState, sample.thermal_state) as ThermalState
    bucket.maxLatency = maxNullable(bucket.maxLatency, sample.latency_ms)
    bucket.maxDropRate = maxNullable(bucket.maxDropRate, sample.drop_rate)
    bucket.maxObstruction = maxNullable(bucket.maxObstruction, sample.obstruction_pct)
    const seen = Object.entries(sample.thermal_flags)
      .filter(([, value]) => Boolean(value))
      .map(([key]) => key.split('.').at(-1) ?? key)
    bucket.flags = [...new Set([...bucket.flags, ...seen])]
  }

  return buckets
}

function maxNullable(current: number | null, value: number | null): number | null {
  if (value === null) return current
  return current === null ? value : Math.max(current, value)
}
