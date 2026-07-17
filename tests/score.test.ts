import { describe, expect, it } from 'vitest'
import { ALERT_RULES, ALERT_TYPES } from '../shared/alertRules'
import { buildHealthReportData } from '../shared/report'
import {
  computeHealthScore,
  computeLiveHealthScore,
  emptySeverityCounts,
  eventOverlapsRange,
  type HealthScoreInput
} from '../shared/score'
import { DEFAULT_SETTINGS, type EventRecord, type StoredSample } from '../shared/types'

function cleanInput(overrides: Partial<HealthScoreInput> = {}): HealthScoreInput {
  return {
    sampleCount: 100,
    reachablePct: 100,
    maxLatencyMs: 40,
    maxDropRatePct: 0.2,
    maxObstructionPct: 0,
    severityCounts: emptySeverityCounts(),
    openSeverityCounts: emptySeverityCounts(),
    current: sample(1, '2026-07-07T10:00:00.000Z', true),
    ...overrides
  }
}

describe('computeHealthScore', () => {
  it('scores 100 with no penalties for a clean window', () => {
    const result = computeHealthScore(cleanInput())
    expect(result.score).toBe(100)
    expect(result.penalties).toEqual([])
  })

  it('scores 0 with a single explanatory penalty when there is no data', () => {
    const result = computeHealthScore(cleanInput({ sampleCount: 0 }))
    expect(result.score).toBe(0)
    expect(result.penalties).toHaveLength(1)
    expect(result.penalties[0].id).toBe('no_data')
  })

  it('itemizes penalties whose points always account for the score', () => {
    const result = computeHealthScore(
      cleanInput({
        reachablePct: 95,
        maxLatencyMs: 400,
        maxDropRatePct: 7,
        maxObstructionPct: 3,
        severityCounts: { critical: 1, high: 2, warning: 1 },
        openSeverityCounts: { critical: 0, high: 1, warning: 1 },
        current: { ...sample(1, '2026-07-07T10:00:00.000Z', true), thermal_state: 2 }
      })
    )
    const totalPoints = result.penalties.reduce((sum, penalty) => sum + penalty.points, 0)
    expect(result.score).toBe(Math.max(0, Math.min(100, Math.round(100 - totalPoints))))
    expect(result.penalties.map((penalty) => penalty.id)).toEqual([
      'open_high',
      'open_warning',
      'history',
      'reachability',
      'latency_excursion',
      'drop_excursion',
      'obstruction_excursion',
      'thermal_now'
    ])
    // 18 + 8 + (8+8+2=18) + 8 + 8 + 8 + 6 + 18 = 92 → score 8
    expect(result.score).toBe(8)
  })

  it('caps the history penalty at 24 and floors the score at 0', () => {
    const result = computeHealthScore(
      cleanInput({
        severityCounts: { critical: 10, high: 0, warning: 0 },
        openSeverityCounts: { critical: 4, high: 0, warning: 0 },
        current: { ...sample(1, '2026-07-07T10:00:00.000Z', false), thermal_state: 3 }
      })
    )
    const history = result.penalties.find((penalty) => penalty.id === 'history')
    expect(history?.points).toBe(24)
    expect(result.score).toBe(0)
  })

  it('matches the PDF report score exactly for the same window', () => {
    const generatedAt = new Date('2026-07-07T12:00:00.000Z')
    const rangeStartMs = generatedAt.getTime() - 6 * 60 * 60 * 1000
    const samples = [
      { ...sample(1, '2026-07-07T07:00:00.000Z', true), latency_ms: 40 },
      { ...sample(2, '2026-07-07T08:00:00.000Z', false), latency_ms: null, drop_rate: null, obstruction_pct: null },
      { ...sample(3, '2026-07-07T09:00:00.000Z', true), latency_ms: 310, drop_rate: 6, obstruction_pct: 2.5 },
      { ...sample(4, '2026-07-07T11:00:00.000Z', true), latency_ms: 55 }
    ]
    const events: EventRecord[] = [
      event(1, 'dish_unreachable', 'critical', '2026-07-07T07:59:00.000Z', '2026-07-07T08:05:00.000Z'),
      event(2, 'high_latency', 'warning', '2026-07-07T09:00:00.000Z', null),
      event(3, 'obstruction', 'warning', '2026-07-06T01:00:00.000Z', '2026-07-06T02:00:00.000Z') // outside window
    ]
    const current = samples[3]
    const report = buildHealthReportData({
      windowLabel: '6h',
      windowStartMs: rangeStartMs,
      generatedAt,
      samples,
      events,
      settings: DEFAULT_SETTINGS,
      current
    })

    // The same inputs fed straight into the shared formula (as the report's
    // computeStats derives them): counts exclude the out-of-window event.
    const reachable = samples.filter((item) => item.reachable).length
    const directScore = computeHealthScore({
      sampleCount: samples.length,
      reachablePct: (reachable / samples.length) * 100,
      maxLatencyMs: 310,
      maxDropRatePct: 6,
      maxObstructionPct: 2.5,
      severityCounts: { critical: 1, high: 0, warning: 1 },
      openSeverityCounts: { critical: 0, high: 0, warning: 1 },
      current
    })
    expect(directScore.score).toBe(report.score)
  })
})

describe('eventOverlapsRange', () => {
  const startMs = Date.parse('2026-07-07T06:00:00.000Z')
  const endMs = Date.parse('2026-07-07T12:00:00.000Z')

  it('drives the report finding filter with overlap semantics', () => {
    const before = event(1, 'obstruction', 'warning', '2026-07-07T01:00:00.000Z', '2026-07-07T02:00:00.000Z')
    const spanning = event(2, 'dish_unreachable', 'critical', '2026-07-07T05:00:00.000Z', '2026-07-07T07:00:00.000Z')
    expect(eventOverlapsRange(before, startMs, endMs)).toBe(false)
    expect(eventOverlapsRange(spanning, startMs, endMs)).toBe(true)
  })
})

describe('computeLiveHealthScore', () => {
  const now = '2026-07-08T10:00:00.000Z'

  it('scores 100 with no penalties when nothing is wrong right now', () => {
    const result = computeLiveHealthScore({ current: sample(1, now, true), settings: DEFAULT_SETTINGS, openEvents: [] })
    expect(result.score).toBe(100)
    expect(result.penalties).toEqual([])
  })

  it('scores 0 without a sample and 10 while unreachable', () => {
    expect(computeLiveHealthScore({ current: null, settings: DEFAULT_SETTINGS, openEvents: [] }).score).toBe(0)
    const unreachable = computeLiveHealthScore({
      current: sample(1, now, false),
      settings: DEFAULT_SETTINGS,
      openEvents: []
    })
    expect(unreachable.score).toBe(10)
    expect(unreachable.penalties.map((penalty) => penalty.id)).toEqual(['unreachable'])
  })

  it('penalizes active packet loss with the live value and threshold in the label', () => {
    const result = computeLiveHealthScore({
      current: { ...sample(1, now, true), drop_rate: 8.25 },
      settings: DEFAULT_SETTINGS,
      openEvents: []
    })
    expect(result.score).toBe(80)
    expect(result.penalties[0].id).toBe('high_drop_rate')
    expect(result.penalties[0].label).toBe('Dropping 8.3% of packets (threshold 2%)')
  })

  it('recovers immediately once a condition clears', () => {
    const degraded = computeLiveHealthScore({
      current: { ...sample(1, now, true), latency_ms: 623, drop_rate: 8 },
      settings: DEFAULT_SETTINGS,
      openEvents: []
    })
    expect(degraded.score).toBe(62) // 100 − 20 (drops) − 18 (latency)
    const recovered = computeLiveHealthScore({
      current: { ...sample(2, now, true), latency_ms: 35, drop_rate: 0 },
      settings: DEFAULT_SETTINGS,
      openEvents: []
    })
    expect(recovered.score).toBe(100)
  })

  it('weights thermal protection heavily', () => {
    const throttled = computeLiveHealthScore({
      current: { ...sample(1, now, true), thermal_state: 2, thermal_flags: { thermal_throttle: true } },
      settings: DEFAULT_SETTINGS,
      openEvents: []
    })
    expect(throttled.score).toBe(70)
    // Thermal shutdown means no connectivity at all — worse than any
    // degradation, pinned just below unreachable (10).
    const shutdown = computeLiveHealthScore({
      current: { ...sample(1, now, true), thermal_state: 3 },
      settings: DEFAULT_SETTINGS,
      openEvents: []
    })
    expect(shutdown.score).toBe(5)
    expect(shutdown.penalties[0].label).toBe('Thermal shutdown — no connectivity')
    const shutdownPlusDrops = computeLiveHealthScore({
      current: { ...sample(1, now, true), thermal_state: 3, drop_rate: 50 },
      settings: DEFAULT_SETTINGS,
      openEvents: []
    })
    expect(shutdownPlusDrops.score).toBe(0)
    const warning = computeLiveHealthScore({
      current: { ...sample(1, now, true), thermal_state: 1, thermal_flags: { some_temp_flag: true } },
      settings: DEFAULT_SETTINGS,
      openEvents: []
    })
    expect(warning.score).toBe(90)
  })

  it('counts an open alert once even when its condition is active on the sample', () => {
    const openObstruction = event(1, 'obstruction', 'warning', '2026-07-08T09:00:00.000Z', null)
    const active = computeLiveHealthScore({
      current: { ...sample(1, now, true), obstruction_pct: 3 },
      settings: DEFAULT_SETTINGS,
      openEvents: [openObstruction]
    })
    expect(active.score).toBe(90)
    expect(active.penalties).toHaveLength(1)
    expect(active.penalties[0].label).toBe('Obstruction 3.0% (threshold 1%)')
    // Alert still open but the sample no longer shows the condition: the
    // penalty stays (labeled as the open alert) until the engine closes it.
    const lingering = computeLiveHealthScore({
      current: sample(2, now, true),
      settings: DEFAULT_SETTINGS,
      openEvents: [openObstruction]
    })
    expect(lingering.score).toBe(90)
    expect(lingering.penalties[0].label).toBe('Obstruction alert still open')
  })

  it('penalizes open native Starlink alerts by severity', () => {
    const result = computeLiveHealthScore({
      current: sample(1, now, true),
      settings: DEFAULT_SETTINGS,
      openEvents: [event(1, 'starlink_alert_motors_stuck', 'high', '2026-07-08T09:00:00.000Z', null)]
    })

    expect(result.score).toBe(82)
    expect(result.penalties).toContainEqual({
      id: 'starlink_alert_motors_stuck',
      label: 'test event',
      detail: 'The dish reported this native Starlink alert in its live status flags. Clears when the flag disappears.',
      points: 18
    })
  })
})

describe('alert rules table', () => {
  it('keeps the engine-facing facts stable', () => {
    const table = ALERT_TYPES.map((type) => {
      const rule = ALERT_RULES[type]
      return [rule.type, rule.severity, rule.required]
    })
    expect(table).toEqual([
      ['dish_unreachable', 'critical', 2],
      ['thermal_throttle', 'high', 1],
      ['thermal_shutdown', 'critical', 1],
      ['high_latency', 'warning', 3],
      ['high_drop_rate', 'high', 3],
      ['obstruction', 'warning', 1],
      ['dish_state', 'high', 2]
    ])
  })

  it('keeps persisted event messages identical to the historical strings', () => {
    const current = sample(1, '2026-07-07T10:00:00.000Z', true)
    const messageOf = (type: (typeof ALERT_TYPES)[number]): string =>
      ALERT_RULES[type].message(DEFAULT_SETTINGS, { ...current, dish_state: 'SEARCHING' })
    expect(messageOf('dish_unreachable')).toBe('Dish unreachable for two consecutive polls')
    expect(messageOf('thermal_throttle')).toBe('Thermal throttling is active')
    expect(messageOf('thermal_shutdown')).toBe('Thermal shutdown detected')
    expect(messageOf('high_latency')).toBe('Latency exceeded 150 ms for three samples')
    expect(messageOf('high_drop_rate')).toBe('Drop rate exceeded 2% for three samples')
    expect(messageOf('obstruction')).toBe('Obstruction exceeded 1%')
    expect(messageOf('dish_state')).toBe('Dish state is SEARCHING')
  })

  it('exposes the settings threshold that drives each thresholded rule', () => {
    expect(ALERT_RULES.high_latency.threshold?.(DEFAULT_SETTINGS)).toMatchObject({ value: 150, unit: 'ms' })
    expect(ALERT_RULES.high_drop_rate.threshold?.(DEFAULT_SETTINGS)).toMatchObject({ value: 2, unit: '%' })
    expect(ALERT_RULES.obstruction.threshold?.(DEFAULT_SETTINGS)).toMatchObject({ value: 1, unit: '%' })
    expect(ALERT_RULES.dish_unreachable.threshold).toBeUndefined()
  })
})

function sample(id: number, timestamp: string, reachable: boolean): StoredSample {
  return {
    id,
    timestamp,
    reachable,
    dish_state: reachable ? 'CONNECTED' : 'UNREACHABLE',
    uptime_seconds: reachable ? 1200 : null,
    down_mbps: reachable ? 120 : null,
    up_mbps: reachable ? 12 : null,
    latency_ms: reachable ? 40 : null,
    drop_rate: reachable ? 0.1 : null,
    obstruction_pct: reachable ? 0 : null,
    power_watts: reachable ? 30 : null,
    thermal_state: 0,
    thermal_flags: {},
    flags: {},
    raw: {}
  }
}

function event(
  id: number,
  type: string,
  severity: EventRecord['severity'],
  startedAt: string,
  endedAt: string | null
): EventRecord {
  return {
    id,
    type,
    severity,
    started_at: startedAt,
    ended_at: endedAt,
    duration_seconds: endedAt ? (Date.parse(endedAt) - Date.parse(startedAt)) / 1000 : null,
    message: 'test event',
    opened_sample_id: 1,
    closed_sample_id: endedAt ? 2 : null
  }
}
