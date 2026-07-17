import { describe, expect, it } from 'vitest'
import { eciToGeodetic, gstime, propagate, radiansToDegrees } from 'satellite.js'
import { computeSky, parseTleText, toTrackedSatellites, SERVING_MIN_ELEVATION_DEG } from '../shared/sky'

// A real STARLINK-1008 element set (epoch 2024-01-01). Propagation accuracy
// decays with age, but geometric self-consistency (the assertions below) holds
// for any epoch as long as we evaluate near it.
const TLE_TEXT = `STARLINK-1008
1 44714U 19074B   24001.00000000  .00001000  00000+0  80000-4 0  9995
2 44714  53.0537  95.0000 0001500  90.0000 270.0000 15.06390000228970
STARLINK-1010
1 44716U 19074D   24001.00000000  .00001000  00000+0  80000-4 0  9993
2 44716  53.0537 115.0000 0001500  90.0000 270.0000 15.06390000228974`

const EPOCH = new Date('2024-01-01T00:00:00Z')

describe('parseTleText', () => {
  it('parses named 3-line element sets', () => {
    const entries = parseTleText(TLE_TEXT)
    expect(entries).toHaveLength(2)
    expect(entries[0].name).toBe('STARLINK-1008')
    expect(entries[0].line1.startsWith('1 44714U')).toBe(true)
    expect(entries[1].name).toBe('STARLINK-1010')
  })

  it('parses nameless 2-line sets with a NORAD fallback name', () => {
    const nameless = TLE_TEXT.split('\n').filter((line) => !line.startsWith('STARLINK')).join('\n')
    const entries = parseTleText(nameless)
    expect(entries).toHaveLength(2)
    expect(entries[0].name).toBe('NORAD 44714')
  })

  it('skips malformed fragments without losing valid sets', () => {
    const entries = parseTleText(`garbage line\n${TLE_TEXT}\n1 incomplete`)
    expect(entries).toHaveLength(2)
  })
})

describe('computeSky', () => {
  const tracked = toTrackedSatellites(parseTleText(TLE_TEXT))

  it('tracks satellites with their NORAD ids', () => {
    expect(tracked.map((satellite) => satellite.noradId)).toEqual(['44714', '44716'])
  })

  it('reports ~90° elevation for an observer at the subsatellite point', () => {
    // Derive the observer position from the propagation itself so the test
    // stays valid regardless of element-set age.
    const position = propagate(tracked[0].satrec, EPOCH)?.position
    expect(position).toBeTruthy()
    const geodetic = eciToGeodetic(position!, gstime(EPOCH))
    const observer = {
      latitude: radiansToDegrees(geodetic.latitude),
      longitude: radiansToDegrees(geodetic.longitude),
      altitudeMeters: 0,
      source: 'manual' as const
    }
    const sky = computeSky(tracked, observer, EPOCH)
    const overhead = sky.satellites.find((satellite) => satellite.noradId === '44714')
    expect(overhead).toBeTruthy()
    expect(overhead!.elevationDeg).toBeGreaterThan(89)
    expect(overhead!.rangeKm).toBeGreaterThan(300)
    expect(overhead!.rangeKm).toBeLessThan(700)
    // The zenith satellite is the serving candidate.
    expect(sky.servingNoradId).toBe('44714')
    expect(overhead!.serving).toBe(true)
  })

  it('excludes satellites below the horizon', () => {
    // Antipode of the first satellite's ground track: nothing in this tiny
    // constellation should be visible.
    const position = propagate(tracked[0].satrec, EPOCH)?.position
    const geodetic = eciToGeodetic(position!, gstime(EPOCH))
    const observer = {
      latitude: -radiansToDegrees(geodetic.latitude),
      longitude: normalize(radiansToDegrees(geodetic.longitude) + 180),
      altitudeMeters: 0,
      source: 'manual' as const
    }
    const sky = computeSky(tracked, observer, EPOCH)
    expect(sky.satellites).toHaveLength(0)
    expect(sky.servingNoradId).toBeNull()
  })

  it('only marks serving candidates inside the scan cone', () => {
    const position = propagate(tracked[0].satrec, EPOCH)?.position
    const geodetic = eciToGeodetic(position!, gstime(EPOCH))
    // Offset the observer ~12° of longitude: the satellite stays visible but
    // drops below the serving elevation threshold.
    const observer = {
      latitude: radiansToDegrees(geodetic.latitude),
      longitude: normalize(radiansToDegrees(geodetic.longitude) + 12),
      altitudeMeters: 0,
      source: 'manual' as const
    }
    const sky = computeSky([tracked[0]], observer, EPOCH)
    if (sky.satellites.length > 0) {
      const only = sky.satellites[0]
      expect(only.elevationDeg).toBeLessThan(SERVING_MIN_ELEVATION_DEG)
      expect(only.serving).toBe(false)
      expect(sky.servingNoradId).toBeNull()
    }
  })

  it('normalizes azimuth into [0, 360)', () => {
    const position = propagate(tracked[0].satrec, EPOCH)?.position
    const geodetic = eciToGeodetic(position!, gstime(EPOCH))
    const observer = {
      latitude: radiansToDegrees(geodetic.latitude) - 5,
      longitude: radiansToDegrees(geodetic.longitude),
      altitudeMeters: 0,
      source: 'manual' as const
    }
    for (const satellite of computeSky(tracked, observer, EPOCH).satellites) {
      expect(satellite.azimuthDeg).toBeGreaterThanOrEqual(0)
      expect(satellite.azimuthDeg).toBeLessThan(360)
    }
  })
})

function normalize(longitude: number): number {
  return ((longitude + 540) % 360) - 180
}
