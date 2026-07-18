import { describe, expect, it } from 'vitest'
import { cooldownSeconds, incidentWindow, summarizeRecovery } from '../shared/incidents'

const T0 = Date.parse('2026-07-06T00:00:00.000Z')
const MIN = 60_000

function shutdown(startMinutes: number, durationSeconds: number | null): {
  type: string
  started_at: string
  ended_at: string | null
  duration_seconds: number | null
} {
  const startMs = T0 + startMinutes * MIN
  return {
    type: 'thermal_shutdown',
    started_at: new Date(startMs).toISOString(),
    ended_at: durationSeconds === null ? null : new Date(startMs + durationSeconds * 1000).toISOString(),
    duration_seconds: durationSeconds
  }
}

describe('summarizeRecovery', () => {
  const windowEnd = T0 + 24 * 60 * MIN

  it('reports median, mean, and longest cooldown over closed shutdowns', () => {
    const summary = summarizeRecovery(
      [shutdown(10, 600), shutdown(120, 1200), shutdown(300, 1800)],
      T0,
      windowEnd
    )
    expect(summary.shutdownCount).toBe(3)
    expect(summary.medianCooldownSeconds).toBe(1200)
    expect(summary.meanCooldownSeconds).toBe(1200)
    expect(summary.longestCooldownSeconds).toBe(1800)
    expect(summary.openShutdown).toBe(false)
  })

  it('averages the two middle values for an even count', () => {
    const summary = summarizeRecovery([shutdown(10, 600), shutdown(120, 1200)], T0, windowEnd)
    expect(summary.medianCooldownSeconds).toBe(900)
  })

  it('counts an open shutdown but excludes it from cooldown stats', () => {
    const summary = summarizeRecovery([shutdown(10, 1200), shutdown(120, null)], T0, windowEnd)
    expect(summary.shutdownCount).toBe(2)
    expect(summary.openShutdown).toBe(true)
    expect(summary.medianCooldownSeconds).toBe(1200)
    expect(summary.longestCooldownSeconds).toBe(1200)
  })

  it('ignores non-shutdown events and shutdowns outside the window', () => {
    const summary = summarizeRecovery(
      [
        { type: 'thermal_throttle', started_at: new Date(T0 + 10 * MIN).toISOString(), ended_at: new Date(T0 + 20 * MIN).toISOString(), duration_seconds: 600 },
        shutdown(-120, 900), // started before the window
        shutdown(30, 600)
      ],
      T0,
      windowEnd
    )
    expect(summary.shutdownCount).toBe(1)
    expect(summary.medianCooldownSeconds).toBe(600)
  })

  it('tracks the most recent shutdown onset', () => {
    const summary = summarizeRecovery([shutdown(300, 600), shutdown(60, 600)], T0, windowEnd)
    expect(summary.mostRecentShutdownAt).toBe(new Date(T0 + 300 * MIN).toISOString())
  })

  it('returns nulls when there are no shutdowns', () => {
    const summary = summarizeRecovery([], T0, windowEnd)
    expect(summary.shutdownCount).toBe(0)
    expect(summary.medianCooldownSeconds).toBeNull()
    expect(summary.meanCooldownSeconds).toBeNull()
    expect(summary.longestCooldownSeconds).toBeNull()
    expect(summary.mostRecentShutdownAt).toBeNull()
  })

  it('derives cooldown from timestamps when duration is missing', () => {
    const summary = summarizeRecovery(
      [{ type: 'thermal_shutdown', started_at: new Date(T0).toISOString(), ended_at: new Date(T0 + 15 * MIN).toISOString(), duration_seconds: null }],
      T0,
      windowEnd
    )
    expect(summary.medianCooldownSeconds).toBe(900)
  })
})

describe('cooldownSeconds', () => {
  it('prefers the stored duration', () => {
    expect(cooldownSeconds({ started_at: new Date(T0).toISOString(), ended_at: new Date(T0 + MIN).toISOString(), duration_seconds: 42 })).toBe(42)
  })

  it('is null for an open event', () => {
    expect(cooldownSeconds({ started_at: new Date(T0).toISOString(), ended_at: null, duration_seconds: null })).toBeNull()
  })
})

describe('incidentWindow', () => {
  const now = T0 + 24 * 60 * MIN

  it('pads before onset and after recovery', () => {
    const event = { started_at: new Date(T0 + 120 * MIN).toISOString(), ended_at: new Date(T0 + 150 * MIN).toISOString() }
    const window = incidentWindow(event, 30, now)
    expect(window.startMs).toBe(T0 + 90 * MIN)
    expect(window.endMs).toBe(T0 + 180 * MIN)
  })

  it('extends an open event to padded now, clamped to now', () => {
    const event = { started_at: new Date(now - 10 * MIN).toISOString(), ended_at: null }
    const window = incidentWindow(event, 30, now)
    expect(window.startMs).toBe(now - 40 * MIN)
    expect(window.endMs).toBe(now)
  })
})
