import { describe, expect, it } from 'vitest'
import { scrubHome, scrubIdentifiers } from '../shared/redact'

describe('scrubIdentifiers', () => {
  it('redacts router hardware IDs in string values', () => {
    expect(scrubIdentifiers('Router-0100000000000000099CB99')).toBe('Router-<id>')
  })

  it('redacts router IDs inside flattened flag keys', () => {
    const flags = { 'status.dishGetStatus.downstreamRouters.Router-0100000000000000099CB99.role': 'CONTROLLER' }
    expect(scrubIdentifiers(flags)).toEqual({
      'status.dishGetStatus.downstreamRouters.Router-<id>.role': 'CONTROLLER'
    })
  })

  it('walks nested objects and arrays in a raw gRPC payload', () => {
    const raw = {
      status: {
        dishGetStatus: {
          connectedRouters: ['Router-0100000000000000099CB99', 'Router-02ABCDEF1234567890'],
          downstreamRouters: { 'Router-0100000000000000099CB99': { role: 'CONTROLLER' } }
        }
      }
    }
    expect(scrubIdentifiers(raw)).toEqual({
      status: {
        dishGetStatus: {
          connectedRouters: ['Router-<id>', 'Router-<id>'],
          downstreamRouters: { 'Router-<id>': { role: 'CONTROLLER' } }
        }
      }
    })
  })

  it('leaves unrelated values untouched', () => {
    const payload = { countryCode: 'US', uptimeS: 18631, gpsValid: true, nothing: null }
    expect(scrubIdentifiers(payload)).toEqual(payload)
  })

  it('does not mutate its input', () => {
    const raw = { connectedRouters: ['Router-0100000000000000099CB99'] }
    scrubIdentifiers(raw)
    expect(raw.connectedRouters[0]).toBe('Router-0100000000000000099CB99')
  })
})

describe('scrubHome', () => {
  it('replaces the Windows account name', () => {
    expect(scrubHome('C:\\Users\\alice\\AppData\\Roaming\\heatshield\\heatshield.db')).toBe(
      'C:\\Users\\<user>\\AppData\\Roaming\\heatshield\\heatshield.db'
    )
  })

  it('replaces POSIX home directories', () => {
    expect(scrubHome('/home/alice/.config/heatshield')).toBe('/home/<user>/.config/heatshield')
    expect(scrubHome('/Users/alice/Library/Application Support/heatshield')).toBe(
      '/Users/<user>/Library/Application Support/heatshield'
    )
  })
})
