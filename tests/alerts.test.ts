import { describe, expect, it } from 'vitest'
import { AlertEngine, type AlertPersistence } from '../electron/main/alerts'
import { DEFAULT_SETTINGS, type EventRecord, type StoredSample } from '../shared/types'

class MemoryEvents implements AlertPersistence {
  events: EventRecord[] = []

  openEvents(): EventRecord[] {
    return this.events.filter((event) => event.ended_at === null)
  }

  openEvent(
    type: string,
    severity: EventRecord['severity'],
    startedAt: string,
    message: string,
    openedSampleId: number
  ): EventRecord {
    const event: EventRecord = {
      id: this.events.length + 1,
      type,
      severity,
      started_at: startedAt,
      ended_at: null,
      duration_seconds: null,
      message,
      opened_sample_id: openedSampleId,
      closed_sample_id: null
    }
    this.events.push(event)
    return event
  }

  closeEvent(id: number, endedAt: string, closedSampleId: number): EventRecord {
    const event = this.events.find((candidate) => candidate.id === id)!
    event.ended_at = endedAt
    event.closed_sample_id = closedSampleId
    event.duration_seconds = (Date.parse(endedAt) - Date.parse(event.started_at)) / 1000
    return event
  }
}

describe('alert lifecycle', () => {
  it('opens unreachable after two polls and closes once connectivity returns', () => {
    const store = new MemoryEvents()
    const engine = new AlertEngine(store)
    const first = sample(1, false, '2026-01-01T00:00:00.000Z')
    const second = sample(2, false, '2026-01-01T00:00:05.000Z')
    const recovered = sample(3, true, '2026-01-01T00:00:10.000Z')

    expect(engine.process(first, DEFAULT_SETTINGS)).toEqual([])
    expect(engine.process(second, DEFAULT_SETTINGS)[0]).toMatchObject({
      kind: 'opened',
      event: { type: 'dish_unreachable', started_at: first.timestamp, opened_sample_id: 1 }
    })
    expect(engine.process(recovered, DEFAULT_SETTINGS)[0]).toMatchObject({
      kind: 'closed',
      event: { ended_at: recovered.timestamp, closed_sample_id: 3, duration_seconds: 10 }
    })
  })

  it('requires three consecutive high-latency samples', () => {
    const store = new MemoryEvents()
    const engine = new AlertEngine(store)
    for (let index = 1; index <= 2; index += 1) {
      const current = { ...sample(index, true, `2026-01-01T00:00:0${index}.000Z`), latency_ms: 151 }
      expect(engine.process(current, DEFAULT_SETTINGS).some((item) => item.event.type === 'high_latency')).toBe(false)
    }
    const transition = engine.process(
      { ...sample(3, true, '2026-01-01T00:00:03.000Z'), latency_ms: 151 },
      DEFAULT_SETTINGS
    )
    expect(transition.some((item) => item.event.type === 'high_latency' && item.kind === 'opened')).toBe(true)
  })

  it('opens thermal throttling when firmware reports throttle as an enum value', () => {
    const store = new MemoryEvents()
    const engine = new AlertEngine(store)
    const transition = engine.process(
      {
        ...sample(1, true, '2026-01-01T00:00:00.000Z'),
        thermal_state: 2,
        thermal_flags: { 'status.dishGetStatus.outage.cause': 'THERMAL_THROTTLE' }
      },
      DEFAULT_SETTINGS
    )

    expect(transition).toContainEqual({
      kind: 'opened',
      event: expect.objectContaining({
        type: 'thermal_throttle',
        severity: 'high',
        started_at: '2026-01-01T00:00:00.000Z'
      })
    })
  })

  it('opens and closes native Starlink dish alerts', () => {
    const store = new MemoryEvents()
    const engine = new AlertEngine(store)
    const opened = engine.process(
      {
        ...sample(1, true, '2026-01-01T00:00:00.000Z'),
        flags: { 'status.dishGetStatus.alerts.motorsStuck': true }
      },
      DEFAULT_SETTINGS
    )
    const closed = engine.process(sample(2, true, '2026-01-01T00:00:05.000Z'), DEFAULT_SETTINGS)

    expect(opened).toContainEqual({
      kind: 'opened',
      event: expect.objectContaining({
        type: 'starlink_alert_motors_stuck',
        severity: 'high',
        message: 'Starlink alert active: Actuator motor stuck'
      })
    })
    expect(closed).toContainEqual({
      kind: 'closed',
      event: expect.objectContaining({
        type: 'starlink_alert_motors_stuck',
        ended_at: '2026-01-01T00:00:05.000Z'
      })
    })
  })

  it('opens unknown future native Starlink alerts as warnings', () => {
    const store = new MemoryEvents()
    const engine = new AlertEngine(store)
    const transition = engine.process(
      {
        ...sample(1, true, '2026-01-01T00:00:00.000Z'),
        flags: { 'status.dishGetStatus.alerts.someFutureAlert': true }
      },
      DEFAULT_SETTINGS
    )

    expect(transition).toContainEqual({
      kind: 'opened',
      event: expect.objectContaining({
        type: 'starlink_alert_some_future_alert',
        severity: 'warning',
        message: 'Starlink alert active: Some Future Alert'
      })
    })
  })

  it('closes a persisted thermal shutdown on the first healthy live sample', () => {
    const store = new MemoryEvents()
    store.openEvent(
      'thermal_shutdown',
      'critical',
      '2026-01-01T00:00:00.000Z',
      'Thermal shutdown detected',
      1
    )
    const engine = new AlertEngine(store)
    const recovered = sample(2, true, '2026-01-01T00:05:00.000Z')

    expect(engine.process(recovered, DEFAULT_SETTINGS)).toContainEqual({
      kind: 'closed',
      event: expect.objectContaining({
        type: 'thermal_shutdown',
        ended_at: recovered.timestamp,
        closed_sample_id: 2
      })
    })
  })
})

function sample(id: number, reachable: boolean, timestamp: string): StoredSample {
  return {
    id,
    timestamp,
    reachable,
    dish_state: reachable ? 'CONNECTED' : 'UNREACHABLE',
    uptime_seconds: reachable ? 100 : null,
    down_mbps: null,
    up_mbps: null,
    latency_ms: null,
    drop_rate: null,
    obstruction_pct: null,
    power_watts: null,
    thermal_state: 0,
    thermal_flags: {},
    flags: {},
    raw: {}
  }
}
