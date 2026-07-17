import { describe, expect, it } from 'vitest'
import { parsePingOutput, validateHost, waterfallSegments } from '../shared/diagnostics'

describe('diagnostics helpers', () => {
  it('accepts hostnames and IPs, rejects flag injection and shell characters', () => {
    expect(validateHost('8.8.8.8')).toBeNull()
    expect(validateHost('example.com')).toBeNull()
    expect(validateHost('2606:4700:4700::1111')).toBeNull()
    expect(validateHost('')).not.toBeNull()
    expect(validateHost('-f')).not.toBeNull()
    expect(validateHost('host name')).not.toBeNull()
    expect(validateHost('host;rm')).not.toBeNull()
    expect(validateHost('a'.repeat(300))).not.toBeNull()
  })

  it('parses per-reply times from Windows-style ping output', () => {
    const output = [
      'Pinging 8.8.8.8 with 32 bytes of data:',
      'Reply from 8.8.8.8: bytes=32 time=31ms TTL=116',
      'Reply from 8.8.8.8: bytes=32 time=45ms TTL=116',
      'Reply from 8.8.8.8: bytes=32 time<1ms TTL=116',
      'Request timed out.'
    ].join('\n')
    const summary = parsePingOutput(output, 4)
    expect(summary).toMatchObject({ sent: 4, received: 3, minMs: 1, maxMs: 45 })
    expect(summary?.lossPct).toBeCloseTo(25)
  })

  it('returns null when no reply times are present', () => {
    expect(parsePingOutput('Request timed out.\nRequest timed out.', 2)).toBeNull()
  })

  it('computes the PoP-to-internet remainder and clamps negatives', () => {
    expect(waterfallSegments({ lanMs: 2, popMs: 40, internetMs: 61 })).toEqual({ popToInternetMs: 19 })
    expect(waterfallSegments({ lanMs: 5, popMs: 70, internetMs: 60 })).toEqual({ popToInternetMs: 0 })
    expect(waterfallSegments({ lanMs: null, popMs: 40, internetMs: 61 })).toEqual({ popToInternetMs: null })
  })
})
