import type { PingSummary } from './types'

// Hostnames/IPs only — first char alphanumeric so user input can never be
// smuggled into ping/tracert as a flag (e.g. "-f"), no spaces or shell chars.
const HOST_PATTERN = /^[a-z0-9][a-z0-9.\-:]{0,252}$/i

export function validateHost(host: string): string | null {
  const trimmed = host.trim()
  if (!trimmed) return 'Enter a hostname or IP address.'
  if (!HOST_PATTERN.test(trimmed)) {
    return 'Host may only contain letters, digits, dots, dashes, and colons, and must not start with a dash.'
  }
  return null
}

// Best-effort parse of per-reply times ("time=23ms", "time<1ms", "64 bytes …
// time=23.4 ms"). Locale-dependent summary lines are ignored on purpose.
export function parsePingOutput(output: string, sent: number): PingSummary | null {
  const times: number[] = []
  const pattern = /time\s*[=<]\s*(\d+(?:\.\d+)?)\s*ms/gi
  for (const match of output.matchAll(pattern)) {
    times.push(Number(match[1]))
  }
  if (!times.length) return null
  return {
    sent,
    received: times.length,
    lossPct: sent > 0 ? Math.max(0, ((sent - times.length) / sent) * 100) : null,
    minMs: Math.min(...times),
    avgMs: times.reduce((sum, value) => sum + value, 0) / times.length,
    maxMs: Math.max(...times)
  }
}

// Segment view of the path: device → dish (LAN), dish → PoP (reported by the
// dish), PoP → internet (inferred remainder of a device → internet probe).
export function waterfallSegments(measurements: {
  lanMs: number | null
  popMs: number | null
  internetMs: number | null
}): { popToInternetMs: number | null } {
  const { lanMs, popMs, internetMs } = measurements
  if (lanMs === null || popMs === null || internetMs === null) return { popToInternetMs: null }
  return { popToInternetMs: Math.max(0, internetMs - popMs - lanMs) }
}
