import { describe, expect, it } from 'vitest'
import { isAggregatedRange, isMultiDayRange, isRangeKey, isViewerRangeKey, RANGE_KEYS } from '../shared/types'

describe('range guards', () => {
  it('accepts only dashboard range keys', () => {
    expect(['6h', '24h', '3d', '7d', '14d', '30d'].every(isRangeKey)).toBe(true)
    expect(isRangeKey('all')).toBe(false)
    expect(isRangeKey('nonsense')).toBe(false)
    expect(isRangeKey(null)).toBe(false)
  })

  it('accepts all viewer range keys', () => {
    expect(['6h', '24h', '3d', '7d', '14d', '30d', 'all'].every(isViewerRangeKey)).toBe(true)
    expect(isViewerRangeKey('nonsense')).toBe(false)
    expect(isViewerRangeKey(24)).toBe(false)
  })
})

describe('range semantics', () => {
  // Derived from the window length rather than the key's spelling, so a new
  // key cannot silently miss the aggregated path or the daily ribbon.
  it('aggregates only the ranges too large to materialize per refresh', () => {
    expect(RANGE_KEYS.filter(isAggregatedRange)).toEqual(['14d', '30d'])
  })

  it('treats day-length ranges as multi-day', () => {
    expect(RANGE_KEYS.filter(isMultiDayRange)).toEqual(['3d', '7d', '14d', '30d'])
    expect(isMultiDayRange('6h')).toBe(false)
    expect(isMultiDayRange('24h')).toBe(false)
  })
})
