export function computeMbps(bytes: number, elapsedMs: number): number | null {
  if (!Number.isFinite(bytes) || !Number.isFinite(elapsedMs) || bytes <= 0 || elapsedMs <= 0) return null
  return (bytes * 8) / (elapsedMs / 1000) / 1_000_000
}

// Latency is the best (minimum) round trip; jitter is the mean absolute
// difference between successive samples (RFC 3550 style, simplified).
export function summarizeLatency(samples: number[]): { latencyMs: number | null; jitterMs: number | null } {
  const valid = samples.filter((value) => Number.isFinite(value) && value >= 0)
  if (!valid.length) return { latencyMs: null, jitterMs: null }
  const latencyMs = Math.min(...valid)
  if (valid.length < 2) return { latencyMs, jitterMs: null }
  let sum = 0
  for (let index = 1; index < valid.length; index += 1) {
    sum += Math.abs(valid[index] - valid[index - 1])
  }
  return { latencyMs, jitterMs: sum / (valid.length - 1) }
}

// Throughput over a sliding tail window, so the gauge needle tracks the
// current rate rather than the whole-transfer average.
export function windowedMbps(
  samples: Array<{ atMs: number; totalBytes: number }>,
  windowMs = 1_500
): number | null {
  if (samples.length < 2) return null
  const last = samples[samples.length - 1]
  let first = samples[0]
  for (let index = samples.length - 2; index >= 0; index -= 1) {
    first = samples[index]
    if (last.atMs - samples[index].atMs >= windowMs) break
  }
  return computeMbps(last.totalBytes - first.totalBytes, last.atMs - first.atMs)
}
