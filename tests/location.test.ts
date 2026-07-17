import { describe, expect, it } from 'vitest'
import { parseDishLocation } from '../shared/location'

describe('parseDishLocation', () => {
  it('parses a get_location response into a dish location', () => {
    expect(
      parseDishLocation(
        {
          apiVersion: '17',
          getLocation: {
            lla: { lat: 40.7128, lon: -74.006, alt: 10.4 },
            source: 'GPS'
          }
        },
        new Date('2026-07-06T18:00:00.000Z')
      )
    ).toEqual({
      latitude: 40.7128,
      longitude: -74.006,
      altitudeMeters: 10.4,
      source: 'GPS',
      updatedAt: '2026-07-06T18:00:00.000Z'
    })
  })

  it('returns null for a location response without coordinates', () => {
    expect(parseDishLocation({ getLocation: {} })).toBeNull()
    expect(parseDishLocation(undefined)).toBeNull()
  })

  it('does not confuse latency fields for coordinates', () => {
    expect(parseDishLocation({ status: { popPingLatencyMs: 24 } })).toBeNull()
  })
})
