import { describe, expect, it } from 'vitest'
import { buildHealthReportData, renderHealthReportHtml } from '../shared/report'
import { DEFAULT_SETTINGS, type EventRecord, type StoredSample } from '../shared/types'

describe('health report generation', () => {
  it('computes finding counts, open findings, and range-overlap durations', () => {
    const generatedAt = new Date('2026-07-06T12:00:00.000Z')
    const report = buildHealthReportData({
      windowLabel: '6h',
      windowStartMs: generatedAt.getTime() - 6 * 60 * 60 * 1000,
      generatedAt,
      samples: [
        sample(1, '2026-07-06T06:30:00.000Z', true, 25),
        sample(2, '2026-07-06T07:00:00.000Z', false, null),
        sample(3, '2026-07-06T11:55:00.000Z', true, 40)
      ],
      events: [
        eventRecord({
          id: 1,
          type: 'dish_unreachable',
          severity: 'critical',
          started_at: '2026-07-06T05:50:00.000Z',
          ended_at: '2026-07-06T06:10:00.000Z'
        }),
        eventRecord({
          id: 2,
          type: 'obstruction',
          severity: 'warning',
          started_at: '2026-07-06T11:00:00.000Z',
          ended_at: null
        })
      ],
      settings: DEFAULT_SETTINGS,
      current: sample(3, '2026-07-06T11:55:00.000Z', true, 40)
    })

    expect(report.stats.severityCounts).toEqual({ critical: 1, high: 0, warning: 1 })
    expect(report.stats.openEventCount).toBe(1)
    expect(report.stats.eventDurationSeconds.dish_unreachable).toBe(600)
    expect(report.stats.eventDurationSeconds.obstruction).toBe(3600)
    expect(report.status).toBe('Critical')
  })

  it('renders report sections and escaped finding evidence', () => {
    const current = sample(1, '2026-07-06T11:55:00.000Z', true, 35, {
      status: {
        dishGetStatus: {
          deviceInfo: {
            hardwareVersion: 'mini_prod2',
            softwareVersion: '2026.06.24.mr81570',
            countryCode: 'US',
            bootcount: 194
          },
          obstructionStats: {
            fractionObstructed: 0.075,
            validS: 43_260,
            timeObstructed: 0.00119,
            patchesValid: 5439
          },
          alignmentStats: {
            boresightAzimuthDeg: -49,
            boresightElevationDeg: 88.9,
            desiredBoresightAzimuthDeg: -32.9,
            desiredBoresightElevationDeg: 25.7,
            tiltAngleDeg: 2.2,
            attitudeUncertaintyDeg: 0.92,
            attitudeEstimationState: 'FILTER_CONVERGED'
          },
          gpsStats: { gpsValid: true, gpsSats: 17, pntFilterConvergenceState: 'FILTER_CONVERGED' },
          connectedRouters: ['router-1'],
          downstreamRouters: { 'router-1': { role: 'CONTROLLER' } },
          initializationDurationSeconds: { rfReady: 24, stableConnection: 59 }
        }
      }
    })
    const report = buildHealthReportData({
      windowLabel: '24h',
      windowStartMs: Date.parse('2026-07-05T12:00:00.000Z'),
      generatedAt: new Date('2026-07-06T12:00:00.000Z'),
      samples: [current],
      events: [
        eventRecord({
          id: 1,
          type: 'thermal_shutdown',
          severity: 'critical',
          started_at: '2026-07-06T11:00:00.000Z',
          ended_at: '2026-07-06T11:30:00.000Z',
          message: 'Thermal <shutdown> detected'
        })
      ],
      settings: DEFAULT_SETTINGS,
      current,
      obstructionMap: {
        snr: [1, 0.7, 0.4, 0.1],
        numRows: 2,
        numCols: 2,
        minElevationDeg: 25,
        maxThetaDeg: 65,
        referenceFrame: 'FRAME_UT'
      }
    })

    const html = renderHealthReportHtml(report)
    expect(html).toContain('Starlink Health Report')
    expect(html).toContain('Finding summary')
    expect(html).toContain('Telemetry health metrics')
    expect(html).toContain('Event timeline')
    expect(html).toContain('Thermal &lt;shutdown&gt; detected')
    expect(html).toContain('<span>Time window</span><b>24h</b>')
    expect(html).toContain(`<span><i>Start</i><strong>${localDateTime('2026-07-05T12:00:00.000Z')}</strong></span>`)
    expect(html).toContain(`<span><i>End</i><strong>${localDateTime('2026-07-06T12:00:00.000Z')}</strong></span>`)
    expect(html).toContain(localDateTime('2026-07-06T11:00:00.000Z'))
    expect(html).toContain('Time share of the report window by link state')
    expect(html).toContain('<i>Thermal shutdown</i>')
    expect(html).toContain('Dish insights')
    expect(html).toContain('mini_prod2')
    expect(html).toContain('Position lock ready')
    expect(html).toContain('Connected Starlink routers')
    expect(html).toContain('Boot sequence')
    expect(html).toContain('Reduced obstruction SNR map')
  })
})

// Mirrors the report's human-readable timestamp format so assertions hold in
// any timezone the test host runs in.
function localDateTime(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date(iso))
}

function sample(id: number, timestamp: string, reachable: boolean, latencyMs: number | null, raw: unknown = {}): StoredSample {
  return {
    id,
    timestamp,
    reachable,
    dish_state: reachable ? 'CONNECTED' : 'UNREACHABLE',
    uptime_seconds: reachable ? 1200 : null,
    down_mbps: reachable ? 120 : null,
    up_mbps: reachable ? 12 : null,
    latency_ms: latencyMs,
    drop_rate: reachable ? 0.1 : null,
    obstruction_pct: reachable ? 0.2 : null,
    power_watts: reachable ? 38 : null,
    thermal_state: 0,
    thermal_flags: {},
    flags: {},
    raw
  }
}

function eventRecord(overrides: Partial<EventRecord> & Pick<EventRecord, 'id' | 'type' | 'severity' | 'started_at' | 'ended_at'>): EventRecord {
  return {
    message: 'Alert event',
    opened_sample_id: 1,
    closed_sample_id: overrides.ended_at ? 2 : null,
    duration_seconds: overrides.ended_at
      ? (Date.parse(overrides.ended_at) - Date.parse(overrides.started_at)) / 1000
      : null,
    ...overrides
  }
}
