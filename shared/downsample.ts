import type { StoredSample } from './types'

// The metrics the dashboard charts draw. Each bucket keeps the sample holding
// the maximum of every one of these so short spikes survive downsampling.
const CHART_METRICS = ['down_mbps', 'up_mbps', 'latency_ms', 'drop_rate', 'power_watts'] as const

type ChartMetric = (typeof CHART_METRICS)[number]

// Epoch-anchored time buckets replace the old fixed-stride downsampler. The
// stride was phased from the first row of the query window, so every refresh
// (window slid by one sample) picked a different subset: one-sample spikes
// blinked in and out and the y-axis rescaled with them. Buckets anchored to
// absolute time select the same rows from refresh to refresh, and each bucket
// keeps the per-metric maximum sample — plus the bucket's first sample as the
// baseline and its first unreachable sample so outages still break the line —
// so spikes are always drawn at full height.
export function downsampleForDashboard(
  samples: StoredSample[],
  bucketMs: number,
  maxPoints = 900
): StoredSample[] {
  if (samples.length <= maxPoints || bucketMs <= 0) return samples
  const result: StoredSample[] = []
  let bucket = Number.NaN
  let first: StoredSample | null = null
  let firstUnreachable: StoredSample | null = null
  let maxima: Partial<Record<ChartMetric, StoredSample>> = {}

  const flush = (): void => {
    if (!first) return
    const chosen = new Map<number, StoredSample>()
    chosen.set(first.id, first)
    if (firstUnreachable) chosen.set(firstUnreachable.id, firstUnreachable)
    for (const key of CHART_METRICS) {
      const sample = maxima[key]
      if (sample) chosen.set(sample.id, sample)
    }
    result.push(
      ...[...chosen.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.id - b.id)
    )
  }

  for (const sample of samples) {
    const sampleBucket = Math.floor(Date.parse(sample.timestamp) / bucketMs)
    if (sampleBucket !== bucket) {
      flush()
      bucket = sampleBucket
      first = null
      firstUnreachable = null
      maxima = {}
    }
    if (!first) first = sample
    if (!firstUnreachable && !sample.reachable) firstUnreachable = sample
    for (const key of CHART_METRICS) {
      const value = sample[key]
      if (value === null) continue
      const currentMax = maxima[key]
      if (!currentMax || (currentMax[key] ?? Number.NEGATIVE_INFINITY) < value) maxima[key] = sample
    }
  }
  flush()
  return result
}
