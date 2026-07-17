import { describe, expect, it } from 'vitest'
import { summarizeDowntime } from '../shared/downtime'

const T0 = Date.parse('2026-07-06T00:00:00.000Z')
const HOUR = 3_600_000

function event(type: string, startMs: number, endMs: number | null): {
  type: string
  started_at: string
  ended_at: string | null
} {
  return {
    type,
    started_at: new Date(startMs).toISOString(),
    ended_at: endMs === null ? null : new Date(endMs).toISOString()
  }
}

describe('summarizeDowntime', () => {
  it('attributes a plain shutdown event to thermal offline time', () => {
    const summary = summarizeDowntime(
      [event('thermal_shutdown', T0 + HOUR, T0 + 2 * HOUR)],
      T0,
      T0 + 24 * HOUR
    )
    expect(summary.offlineSeconds).toBe(3600)
    expect(summary.thermalOfflineSeconds).toBe(3600)
    expect(summary.otherOfflineSeconds).toBe(0)
    expect(summary.outageCount).toBe(1)
    expect(summary.longestOutageSeconds).toBe(3600)
  })

  it('attributes an unreachable chain touching a shutdown to thermal', () => {
    // The real overheat shape: shutdown closes on the exact sample that starts
    // the unreachable streak, so the intervals touch rather than overlap.
    const summary = summarizeDowntime(
      [
        event('thermal_shutdown', T0, T0 + HOUR),
        event('dish_unreachable', T0 + HOUR, T0 + 3 * HOUR)
      ],
      T0,
      T0 + 24 * HOUR
    )
    expect(summary.outageCount).toBe(1)
    expect(summary.offlineSeconds).toBe(3 * 3600)
    expect(summary.thermalOfflineSeconds).toBe(3 * 3600)
    expect(summary.otherOfflineSeconds).toBe(0)
  })

  it('keeps an isolated unreachable outage attributed to other causes', () => {
    const summary = summarizeDowntime(
      [
        event('thermal_shutdown', T0, T0 + HOUR),
        // A separate outage later the same day with a real gap between them.
        event('dish_unreachable', T0 + 5 * HOUR, T0 + 6 * HOUR)
      ],
      T0,
      T0 + 24 * HOUR
    )
    expect(summary.outageCount).toBe(2)
    expect(summary.thermalOfflineSeconds).toBe(3600)
    expect(summary.otherOfflineSeconds).toBe(3600)
  })

  it('clips events to the window and extends open events to the window end', () => {
    const summary = summarizeDowntime(
      [
        // Started before the window: only the in-window half counts.
        event('dish_unreachable', T0 - HOUR, T0 + HOUR),
        // Still open: runs to the window end.
        event('thermal_shutdown', T0 + 23 * HOUR, null)
      ],
      T0,
      T0 + 24 * HOUR
    )
    expect(summary.offlineSeconds).toBe(2 * 3600)
    expect(summary.thermalOfflineSeconds).toBe(3600)
    expect(summary.otherOfflineSeconds).toBe(3600)
  })

  it('ignores events entirely outside the window', () => {
    const summary = summarizeDowntime(
      [event('thermal_shutdown', T0 - 2 * HOUR, T0 - HOUR)],
      T0,
      T0 + 24 * HOUR
    )
    expect(summary.offlineSeconds).toBe(0)
    expect(summary.outageCount).toBe(0)
    expect(summary.worstDay).toBeNull()
  })

  it('reports throttled time net of offline overlap', () => {
    // Throttling from hour 0 to 3; shutdown covers hour 1 to 2. Only the two
    // uncovered hours count as throttled.
    const summary = summarizeDowntime(
      [
        event('thermal_throttle', T0, T0 + 3 * HOUR),
        event('thermal_shutdown', T0 + HOUR, T0 + 2 * HOUR)
      ],
      T0,
      T0 + 24 * HOUR
    )
    expect(summary.throttledSeconds).toBe(2 * 3600)
    expect(summary.offlineSeconds).toBe(3600)
  })

  it('merges overlapping outage events into one chain', () => {
    const summary = summarizeDowntime(
      [
        event('dish_unreachable', T0, T0 + 2 * HOUR),
        event('thermal_shutdown', T0 + HOUR, T0 + 90 * 60_000)
      ],
      T0,
      T0 + 24 * HOUR
    )
    expect(summary.outageCount).toBe(1)
    expect(summary.offlineSeconds).toBe(2 * 3600)
    expect(summary.thermalOfflineSeconds).toBe(2 * 3600)
  })

  it('finds the worst local day across a multi-day window', () => {
    // Local-time construction keeps the expectation stable in any timezone.
    const day1 = new Date(2026, 6, 6, 10, 0, 0).getTime()
    const day2 = new Date(2026, 6, 7, 10, 0, 0).getTime()
    const windowStart = new Date(2026, 6, 6, 0, 0, 0).getTime()
    const summary = summarizeDowntime(
      [
        event('thermal_shutdown', day1, day1 + HOUR),
        event('thermal_shutdown', day2, day2 + 3 * HOUR)
      ],
      windowStart,
      windowStart + 72 * HOUR
    )
    expect(summary.worstDay).toEqual({ day: '2026-07-07', offlineSeconds: 3 * 3600 })
  })

  it('splits an outage spanning local midnight across both days', () => {
    const start = new Date(2026, 6, 6, 23, 0, 0).getTime()
    const windowStart = new Date(2026, 6, 6, 0, 0, 0).getTime()
    const summary = summarizeDowntime(
      [event('thermal_shutdown', start, start + 3 * HOUR)],
      windowStart,
      windowStart + 48 * HOUR
    )
    expect(summary.worstDay).toEqual({ day: '2026-07-07', offlineSeconds: 2 * 3600 })
    expect(summary.offlineSeconds).toBe(3 * 3600)
  })

  it('returns an all-zero summary when there are no events', () => {
    const summary = summarizeDowntime([], T0, T0 + 24 * HOUR)
    expect(summary).toEqual({
      windowSeconds: 24 * 3600,
      offlineSeconds: 0,
      thermalOfflineSeconds: 0,
      otherOfflineSeconds: 0,
      throttledSeconds: 0,
      outageCount: 0,
      longestOutageSeconds: 0,
      worstDay: null
    })
  })
})
