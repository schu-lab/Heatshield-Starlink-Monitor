import type { EventRecord } from './types'

// Incident analytics over persisted alert events: how long the dish typically
// takes to recover from a thermal shutdown, and the focused time window around
// a single event for the forensics view.
//
// Cooldown is the recovery time of a thermal_shutdown event — onset to the
// sample where the shutdown condition cleared, which the event's stored
// duration already captures. Only shutdowns that *started* inside the window
// count, and only closed ones contribute to the cooldown statistics (an open
// shutdown has no recovery time yet).

const SHUTDOWN_TYPE = 'thermal_shutdown'

export interface RecoverySummary {
  windowSeconds: number
  // Shutdowns that started in the window, whether or not they have recovered.
  shutdownCount: number
  // A shutdown that started in the window and is still open (no cooldown yet).
  openShutdown: boolean
  medianCooldownSeconds: number | null
  meanCooldownSeconds: number | null
  longestCooldownSeconds: number | null
  mostRecentShutdownAt: string | null
}

type EventWindow = Pick<EventRecord, 'type' | 'started_at' | 'ended_at' | 'duration_seconds'>

export function summarizeRecovery(
  events: EventWindow[],
  windowStartMs: number,
  windowEndMs: number
): RecoverySummary {
  const shutdowns = events.filter((event) => {
    if (event.type !== SHUTDOWN_TYPE) return false
    const startedMs = Date.parse(event.started_at)
    return Number.isFinite(startedMs) && startedMs >= windowStartMs && startedMs <= windowEndMs
  })

  const cooldowns = shutdowns
    .filter((event) => event.ended_at !== null)
    .map((event) => cooldownSeconds(event))
    .filter((seconds): seconds is number => seconds !== null)
    .sort((left, right) => left - right)

  const mostRecent = shutdowns.reduce<string | null>((latest, event) => {
    if (latest === null || Date.parse(event.started_at) > Date.parse(latest)) return event.started_at
    return latest
  }, null)

  return {
    windowSeconds: Math.max(0, (windowEndMs - windowStartMs) / 1000),
    shutdownCount: shutdowns.length,
    openShutdown: shutdowns.some((event) => event.ended_at === null),
    medianCooldownSeconds: median(cooldowns),
    meanCooldownSeconds: cooldowns.length ? cooldowns.reduce((sum, value) => sum + value, 0) / cooldowns.length : null,
    longestCooldownSeconds: cooldowns.length ? cooldowns[cooldowns.length - 1] : null,
    mostRecentShutdownAt: mostRecent
  }
}

// The focused window around one event: a lead-up before onset and a tail past
// recovery (or past now, for an event still open), so the forensics charts show
// both the descent into the incident and the climb back out.
export function incidentWindow(
  event: Pick<EventRecord, 'started_at' | 'ended_at'>,
  paddingMinutes = 30,
  now = Date.now()
): { startMs: number; endMs: number } {
  const startedMs = Date.parse(event.started_at)
  const endedMs = event.ended_at ? Date.parse(event.ended_at) : now
  const pad = paddingMinutes * 60_000
  return {
    startMs: startedMs - pad,
    endMs: Math.min(now, Math.max(startedMs, endedMs) + pad)
  }
}

// Cooldown for one shutdown: its stored duration when present, else derived
// from the timestamps. Null while the event is still open.
export function cooldownSeconds(event: Pick<EventRecord, 'started_at' | 'ended_at' | 'duration_seconds'>): number | null {
  if (event.ended_at === null) return null
  if (event.duration_seconds !== null && Number.isFinite(event.duration_seconds)) return Math.max(0, event.duration_seconds)
  const seconds = (Date.parse(event.ended_at) - Date.parse(event.started_at)) / 1000
  return Number.isFinite(seconds) ? Math.max(0, seconds) : null
}

function median(sorted: number[]): number | null {
  if (sorted.length === 0) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}
