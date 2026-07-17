import type { EventRecord } from './types'

// Downtime attribution over persisted alert events: how long the link was
// actually offline in a window, and how much of that was heat.
//
// Offline means an open thermal_shutdown or dish_unreachable event. Overlapping
// or touching outage intervals merge into one outage chain, and a chain counts
// as thermal when any part of it was a confirmed thermal shutdown — the same
// inference unreachableSample() makes when a dish drops off the network while
// thermally degraded (it usually kept overheating in the sun, not lost its
// cable, and the two events share a boundary sample by construction).
// Throttled time is reported net of offline time so the two never double-count.

const OFFLINE_TYPES = new Set(['thermal_shutdown', 'dish_unreachable'])

export interface DowntimeSummary {
  windowSeconds: number
  offlineSeconds: number
  thermalOfflineSeconds: number
  otherOfflineSeconds: number
  // thermal_throttle time excluding any offline overlap.
  throttledSeconds: number
  // Merged outage chains, not raw events.
  outageCount: number
  longestOutageSeconds: number
  // Local calendar day with the most offline time, null when nothing was offline.
  worstDay: { day: string; offlineSeconds: number } | null
}

type EventWindow = Pick<EventRecord, 'type' | 'started_at' | 'ended_at'>

interface Interval {
  startMs: number
  endMs: number
  thermal: boolean
}

export function summarizeDowntime(
  events: EventWindow[],
  windowStartMs: number,
  windowEndMs: number
): DowntimeSummary {
  const offline = mergeIntervals(
    clipIntervals(
      events.filter((event) => OFFLINE_TYPES.has(event.type)),
      windowStartMs,
      windowEndMs
    )
  )
  const throttle = mergeIntervals(
    clipIntervals(
      events.filter((event) => event.type === 'thermal_throttle'),
      windowStartMs,
      windowEndMs
    )
  )

  const offlineSeconds = totalSeconds(offline)
  const thermalOfflineSeconds = totalSeconds(offline.filter((interval) => interval.thermal))
  return {
    windowSeconds: Math.max(0, (windowEndMs - windowStartMs) / 1000),
    offlineSeconds,
    thermalOfflineSeconds,
    otherOfflineSeconds: offlineSeconds - thermalOfflineSeconds,
    throttledSeconds: totalSeconds(subtractIntervals(throttle, offline)),
    outageCount: offline.length,
    longestOutageSeconds: offline.reduce((longest, interval) => Math.max(longest, seconds(interval)), 0),
    worstDay: worstLocalDay(offline)
  }
}

function clipIntervals(events: EventWindow[], windowStartMs: number, windowEndMs: number): Interval[] {
  const intervals: Interval[] = []
  for (const event of events) {
    const startedMs = Date.parse(event.started_at)
    // An event still open at report time extends to the window end.
    const endedMs = event.ended_at ? Date.parse(event.ended_at) : windowEndMs
    if (!Number.isFinite(startedMs) || !Number.isFinite(endedMs)) continue
    const startMs = Math.max(startedMs, windowStartMs)
    const endMs = Math.min(endedMs, windowEndMs)
    if (endMs <= startMs) continue
    intervals.push({ startMs, endMs, thermal: event.type === 'thermal_shutdown' })
  }
  return intervals
}

// Merge overlapping or touching intervals. Touching matters: a shutdown event
// closes on the exact sample that opens the unreachable streak, so the chain
// shares a boundary timestamp rather than overlapping.
function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = [...intervals].sort((left, right) => left.startMs - right.startMs)
  const merged: Interval[] = []
  for (const interval of sorted) {
    const last = merged.at(-1)
    if (last && interval.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, interval.endMs)
      last.thermal = last.thermal || interval.thermal
    } else {
      merged.push({ ...interval })
    }
  }
  return merged
}

// Portions of `intervals` not covered by `covers`. Both inputs must already be
// merged (sorted, non-overlapping).
function subtractIntervals(intervals: Interval[], covers: Interval[]): Interval[] {
  const result: Interval[] = []
  for (const interval of intervals) {
    let cursor = interval.startMs
    for (const cover of covers) {
      if (cover.endMs <= cursor) continue
      if (cover.startMs >= interval.endMs) break
      if (cover.startMs > cursor) result.push({ ...interval, startMs: cursor, endMs: cover.startMs })
      cursor = Math.max(cursor, cover.endMs)
      if (cursor >= interval.endMs) break
    }
    if (cursor < interval.endMs) result.push({ ...interval, startMs: cursor })
  }
  return result
}

function worstLocalDay(offline: Interval[]): DowntimeSummary['worstDay'] {
  const byDay = new Map<string, number>()
  for (const interval of offline) {
    // Split at local midnights so a multi-day outage charges each day it spans.
    let cursor = interval.startMs
    while (cursor < interval.endMs) {
      const dayEnd = nextLocalMidnight(cursor)
      const sliceEnd = Math.min(dayEnd, interval.endMs)
      const day = localDayKey(cursor)
      byDay.set(day, (byDay.get(day) ?? 0) + (sliceEnd - cursor) / 1000)
      cursor = sliceEnd
    }
  }
  let worst: DowntimeSummary['worstDay'] = null
  for (const [day, offlineSeconds] of byDay) {
    if (!worst || offlineSeconds > worst.offlineSeconds) worst = { day, offlineSeconds }
  }
  return worst
}

function localDayKey(ms: number): string {
  const date = new Date(ms)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function nextLocalMidnight(ms: number): number {
  const date = new Date(ms)
  date.setHours(24, 0, 0, 0)
  return date.getTime()
}

function seconds(interval: Interval): number {
  return (interval.endMs - interval.startMs) / 1000
}

function totalSeconds(intervals: Interval[]): number {
  return intervals.reduce((sum, interval) => sum + seconds(interval), 0)
}
