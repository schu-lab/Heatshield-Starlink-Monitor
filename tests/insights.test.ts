import { describe, expect, it } from 'vitest'
import { extractDishInsights, parseObstructionMap } from '../shared/insights'
import type { StoredSample } from '../shared/types'

describe('dish insights', () => {
  it('extracts device, obstruction, router, and outage details', () => {
    const sample = {
      raw: {
        status: {
          dishGetStatus: {
            deviceInfo: {
              id: 'ut-1',
              hardwareVersion: 'mini1_prod2',
              softwareVersion: '2026.06',
              countryCode: 'US',
              bootcount: 7
            },
            connectedRouters: ['router-1'],
            downstreamRouters: {
              'router-1': { role: 'CONTROLLER', lastSeen: '1767225600000000000' }
            },
            obstructionStats: {
              fractionObstructed: 0.0125,
              validS: 900,
              timeObstructed: 0.002
            },
            alignmentStats: { boresightAzimuthDeg: 177, boresightElevationDeg: 58 },
            gpsStats: { gpsValid: true, gpsSats: 21, pntFilterConvergenceState: 'FILTER_CONVERGED' },
            initializationDurationSeconds: {
              rfReady: 27,
              gpsValid: 29,
              attitudeInitialization: 31,
              stableConnection: 88,
              firstPopPing: 87,
              burstDetected: 0
            }
          }
        },
        history: {
          dishGetHistory: {
            eventLog: {
              events: [
                {
                  severity: 'EVENT_SEVERITY_WARNING',
                  reason: 'EVENT_REASON_OUTAGE_NO_DOWNLINK',
                  startTimestampNs: '1767225600000000000',
                  durationNs: '5000000000'
                }
              ]
            }
          }
        }
      }
    } as StoredSample

    const result = extractDishInsights(sample)
    expect(result.identity).toMatchObject({ hardwareVersion: 'mini1_prod2', bootCount: 7 })
    expect(result.obstruction.fractionPct).toBe(1.25)
    expect(result.gps).toMatchObject({ valid: true, satellites: 21 })
    expect(result.routers[0]).toMatchObject({ id: 'router-1', role: 'CONTROLLER' })
    expect(result.outages[0]).toMatchObject({
      reason: 'EVENT_REASON_OUTAGE_NO_DOWNLINK',
      durationSeconds: 5
    })
    // Sorted by seconds; zero/unreported milestones are omitted.
    expect(result.bootTimings.map(({ label, seconds }) => `${label}:${seconds}`)).toEqual([
      'RF ready:27',
      'GPS valid:29',
      'Attitude initialization:31',
      'First PoP ping:87',
      'Stable connection:88'
    ])
  })

  it('parses a valid obstruction SNR grid', () => {
    expect(
      parseObstructionMap({
        dishGetObstructionMap: {
          snr: [-1, 0.2, 0.8, 1],
          numRows: 2,
          numCols: 2,
          minElevationDeg: 10,
          mapReferenceFrame: 'FRAME_UT'
        }
      })
    ).toEqual({
      snr: [-1, 0.2, 0.8, 1],
      numRows: 2,
      numCols: 2,
      minElevationDeg: 10,
      maxThetaDeg: null,
      referenceFrame: 'FRAME_UT'
    })
  })
})
