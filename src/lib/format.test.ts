import { describe, expect, it } from 'vitest'
import { formatClock, formatDateTime } from './format'

describe('UTC timestamp formatting', () => {
  it('uses a stable Zulu timestamp independent of the host locale', () => {
    expect(formatDateTime('2026-07-17T18:05:34.987Z')).toBe('2026-07-17 18:05:34Z')
    expect(formatDateTime('2026-07-17T11:05:34-07:00')).toBe('2026-07-17 18:05:34Z')
  })

  it('uses the same full UTC timestamp in the updated label', () => {
    expect(formatClock('2026-01-02T03:04:05Z')).toBe('2026-01-02 03:04:05Z')
  })

  it('handles invalid timestamps without throwing', () => {
    expect(formatDateTime('not-a-date')).toBe('—')
  })
})
