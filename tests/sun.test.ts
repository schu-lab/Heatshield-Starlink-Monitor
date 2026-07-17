import { describe, expect, it } from 'vitest'
import { computeSunExposure, solarPosition, summarizeThermalPattern, sunLoad, extractDishOrientation } from '../shared/sun'

const LONDON = { latitude: 51.5074, longitude: -0.1278 }

describe('solarPosition', () => {
  it('matches the solstice noon elevation in London within tolerance', () => {
    // Solar noon at London on the June solstice: elevation ≈ 90 − (51.51 − 23.44).
    const position = solarPosition(new Date('2026-06-21T12:02:00Z'), LONDON.latitude, LONDON.longitude)
    expect(position.elevationDeg).toBeGreaterThan(61.2)
    expect(position.elevationDeg).toBeLessThan(62.6)
    expect(position.azimuthDeg).toBeGreaterThan(170)
    expect(position.azimuthDeg).toBeLessThan(190)
  })

  it('places the morning sun east of south and the evening sun west of it', () => {
    const morning = solarPosition(new Date('2026-06-21T08:00:00Z'), LONDON.latitude, LONDON.longitude)
    const evening = solarPosition(new Date('2026-06-21T16:00:00Z'), LONDON.latitude, LONDON.longitude)
    expect(morning.azimuthDeg).toBeGreaterThan(45)
    expect(morning.azimuthDeg).toBeLessThan(180)
    expect(evening.azimuthDeg).toBeGreaterThan(180)
    expect(evening.azimuthDeg).toBeLessThan(315)
  })

  it('brackets London solstice sunrise and sunset', () => {
    expect(solarPosition(new Date('2026-06-21T03:00:00Z'), LONDON.latitude, LONDON.longitude).elevationDeg).toBeLessThan(0)
    expect(solarPosition(new Date('2026-06-21T05:00:00Z'), LONDON.latitude, LONDON.longitude).elevationDeg).toBeGreaterThan(0)
    expect(solarPosition(new Date('2026-06-21T19:00:00Z'), LONDON.latitude, LONDON.longitude).elevationDeg).toBeGreaterThan(0)
    expect(solarPosition(new Date('2026-06-21T21:30:00Z'), LONDON.latitude, LONDON.longitude).elevationDeg).toBeLessThan(0)
  })

  it('puts the equinox sun nearly overhead at the equator at solar noon', () => {
    const position = solarPosition(new Date('2026-03-20T12:08:00Z'), 0, 0)
    expect(position.elevationDeg).toBeGreaterThan(87)
  })

  it('points the noon sun north in the southern hemisphere summer', () => {
    // Sydney, December solstice, near local solar noon.
    const position = solarPosition(new Date('2026-12-21T01:53:00Z'), -33.8688, 151.2093)
    expect(position.elevationDeg).toBeGreaterThan(78)
    const northDistance = Math.min(position.azimuthDeg, 360 - position.azimuthDeg)
    expect(northDistance).toBeLessThan(15)
  })
})

describe('sunLoad', () => {
  it('is zero when the sun is below the horizon', () => {
    expect(sunLoad({ elevationDeg: -5, azimuthDeg: 90 }, null)).toBe(0)
    expect(sunLoad({ elevationDeg: -5, azimuthDeg: 90 }, { azimuthDeg: 90, elevationDeg: 0 })).toBe(0)
  })

  it('peaks when the sun aligns with the boresight and vanishes at 90° off', () => {
    const orientation = { azimuthDeg: 180, elevationDeg: 45 }
    expect(sunLoad({ elevationDeg: 45, azimuthDeg: 180 }, orientation)).toBeCloseTo(1, 5)
    expect(sunLoad({ elevationDeg: 45, azimuthDeg: 0 }, orientation)).toBeCloseTo(0, 5)
  })

  it('uses the face-up model without orientation', () => {
    expect(sunLoad({ elevationDeg: 90, azimuthDeg: 0 }, null)).toBeCloseTo(1, 5)
    expect(sunLoad({ elevationDeg: 30, azimuthDeg: 0 }, null)).toBeCloseTo(0.5, 5)
  })
})

describe('extractDishOrientation', () => {
  it('finds boresight angles nested in a status payload', () => {
    const raw = {
      status: { dishGetStatus: { alignmentStats: { boresightAzimuthDeg: 182.4, boresightElevationDeg: 64.1 } } }
    }
    expect(extractDishOrientation(raw)).toEqual({ azimuthDeg: 182.4, elevationDeg: 64.1 })
  })

  it('returns null when either angle is missing', () => {
    expect(extractDishOrientation({ status: { alignmentStats: { boresightAzimuthDeg: 12 } } })).toBeNull()
    expect(extractDishOrientation(null)).toBeNull()
  })
})

describe('summarizeThermalPattern', () => {
  const now = new Date(2026, 6, 16, 18, 0, 0)

  function onsetAt(daysAgo: number, hours: number, minutes: number, type = 'thermal_throttle'): {
    type: string
    started_at: string
  } {
    const started = new Date(2026, 6, 16 - daysAgo, hours, minutes, 0)
    return { type, started_at: started.toISOString() }
  }

  it('counts distinct days and tracks the earliest onset per day', () => {
    const pattern = summarizeThermalPattern(
      [
        onsetAt(1, 13, 10),
        onsetAt(1, 15, 40), // same day, later — ignored for onset
        onsetAt(2, 13, 40, 'thermal_shutdown'),
        onsetAt(3, 12, 55),
        onsetAt(4, 9, 0, 'high_latency') // not thermal — ignored
      ],
      now
    )
    expect(pattern.daysWithThermal).toBe(3)
    expect(pattern.typicalOnset).toEqual({ earliestMinutes: 12 * 60 + 55, latestMinutes: 13 * 60 + 40 })
  })

  it('ignores events outside the lookback window', () => {
    const pattern = summarizeThermalPattern([onsetAt(20, 13, 0)], now, 14)
    expect(pattern.daysWithThermal).toBe(0)
    expect(pattern.typicalOnset).toBeNull()
  })
})

describe('computeSunExposure', () => {
  // Equinox local solar noon at (0, 0): sun essentially overhead, so the
  // face-up load is ~1 regardless of the machine timezone running the test.
  const equatorNoon = new Date('2026-03-20T12:08:00Z')
  const observer = { latitude: 0, longitude: 0, source: 'manual' as const }

  it('reports an error state without an observer', () => {
    const exposure = computeSunExposure({ now: equatorNoon, observer: null, orientation: null, thermalEvents: [] })
    expect(exposure.error).not.toBeNull()
    expect(exposure.riskLevel).toBe('none')
    expect(exposure.directSunWindow).toBeNull()
  })

  it('flags high risk in direct sun with a recurring thermal history', () => {
    const thermalEvents = [1, 2, 3].map((daysAgo) => ({
      type: 'thermal_throttle',
      started_at: new Date(equatorNoon.getTime() - daysAgo * 86_400_000).toISOString()
    }))
    const exposure = computeSunExposure({ now: equatorNoon, observer, orientation: null, thermalEvents })
    expect(exposure.inDirectSunNow).toBe(true)
    expect(exposure.sunUpNow).toBe(true)
    expect(exposure.riskLevel).toBe('high')
    expect(exposure.usingOrientation).toBe(false)
    expect(exposure.directSunWindow).not.toBeNull()
  })

  it('stays at watch in direct sun without thermal history', () => {
    const exposure = computeSunExposure({ now: equatorNoon, observer, orientation: null, thermalEvents: [] })
    expect(exposure.riskLevel).toBe('watch')
    expect(exposure.pattern.daysWithThermal).toBe(0)
  })

  it('reports no risk when the sun is down', () => {
    const midnight = new Date('2026-03-20T00:08:00Z')
    const exposure = computeSunExposure({ now: midnight, observer, orientation: null, thermalEvents: [] })
    expect(exposure.sunUpNow).toBe(false)
    expect(exposure.inDirectSunNow).toBe(false)
    expect(exposure.riskLevel).toBe('none')
  })

  it('never enters direct sun for a face pointed away from the sun path', () => {
    // At the equator on the equinox the sun tracks overhead through east-west;
    // a face aimed due south at the horizon never sees a strong load.
    const exposure = computeSunExposure({
      now: equatorNoon,
      observer,
      orientation: { azimuthDeg: 180, elevationDeg: 0 },
      thermalEvents: []
    })
    expect(exposure.inDirectSunNow).toBe(false)
    expect(exposure.usingOrientation).toBe(true)
  })
})
