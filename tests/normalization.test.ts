import { describe, expect, it } from 'vitest'
import { deriveThermalState, flattenFlags, normalizeTelemetry } from '../shared/normalization'

describe('telemetry normalization', () => {
  it('flattens every boolean plus alert and enum state fields', () => {
    const flags = flattenFlags({
      dish: {
        alerts: { thermalThrottle: true, motorsStuck: false },
        state: 'CONNECTED',
        nested: [{ currentlyObstructed: false }]
      },
      ignoredNumericMetric: 42
    })
    expect(flags).toEqual({
      'dish.alerts.thermalThrottle': true,
      'dish.alerts.motorsStuck': false,
      'dish.state': 'CONNECTED',
      'dish.nested[0].currentlyObstructed': false
    })
  })

  it('derives thermal severity in shutdown, throttle, warning order', () => {
    expect(deriveThermalState({ thermal_shutdown: true, thermal_throttle: true })).toBe(3)
    expect(deriveThermalState({ power_supply_thermal_throttle: true })).toBe(2)
    expect(deriveThermalState({ temp_warning: true })).toBe(1)
    expect(deriveThermalState({ state: 'THERMAL_SHUTDOWN' })).toBe(3)
    expect(deriveThermalState({ thermal_shutdown: false })).toBe(0)
  })

  it('normalizes Starlink status and history units', () => {
    const sample = normalizeTelemetry(
      {
        dish_get_status: {
          device_state: 'CONNECTED',
          uptime_s: 123,
          downlink_throughput_bps: 42_000_000,
          uplink_throughput_bps: 5_500_000,
          pop_ping_latency_ms: 38,
          pop_ping_drop_rate: 0.02,
          obstruction_stats: { fraction_obstructed: 0.015 },
          alerts: { thermal_throttle: false }
        }
      },
      { dish_get_history: { power_in: [35, 41] } },
      new Date('2026-01-01T00:00:00.000Z')
    )
    expect(sample).toMatchObject({
      timestamp: '2026-01-01T00:00:00.000Z',
      reachable: true,
      dish_state: 'CONNECTED',
      uptime_seconds: 123,
      down_mbps: 42,
      up_mbps: 5.5,
      latency_ms: 38,
      drop_rate: 2,
      obstruction_pct: 1.5,
      power_watts: 41,
      thermal_state: 0
    })
  })

  it('reads the newest sample from the history ring buffer', () => {
    const sample = normalizeTelemetry(
      { dishGetStatus: {} },
      {
        dishGetHistory: {
          current: 5,
          popPingDropRate: [0.1, 0.02, 0.9],
          powerIn: [30, 41, 99]
        }
      }
    )
    expect(sample.drop_rate).toBe(2)
    expect(sample.power_watts).toBe(41)
  })

  it('does not treat a retained thermal outage in history as a live shutdown', () => {
    const sample = normalizeTelemetry(
      {
        dishGetStatus: {
          state: 'CONNECTED',
          alerts: { thermalThrottle: false }
        }
      },
      {
        dishGetHistory: {
          outages: [{ cause: 'THERMAL_SHUTDOWN' }],
          eventLog: {
            events: [{ reason: 'EVENT_REASON_OUTAGE_THERMAL_SHUTDOWN' }]
          }
        }
      }
    )

    expect(sample.thermal_state).toBe(0)
    expect(sample.thermal_flags).toEqual({
      'status.dishGetStatus.alerts.thermalThrottle': false
    })
    expect(sample.flags).toMatchObject({
      'history.dishGetHistory.outages[0].cause': 'THERMAL_SHUTDOWN',
      'history.dishGetHistory.eventLog.events[0].reason': 'EVENT_REASON_OUTAGE_THERMAL_SHUTDOWN'
    })
  })

  it('still detects a thermal shutdown reported by current status', () => {
    const sample = normalizeTelemetry(
      {
        dishGetStatus: {
          outage: { cause: 'THERMAL_SHUTDOWN' }
        }
      },
      {}
    )

    expect(sample.thermal_state).toBe(3)
    expect(sample.thermal_flags).toEqual({
      'status.dishGetStatus.outage.cause': 'THERMAL_SHUTDOWN'
    })
  })
})
