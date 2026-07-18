import { describe, expect, it } from 'vitest'
import { isRangeKey, isViewerRangeKey } from '../shared/types'

describe('range guards', () => {
  it('accepts only dashboard range keys', () => {
    expect(['6h', '24h', '3d', '7d'].every(isRangeKey)).toBe(true)
    expect(isRangeKey('all')).toBe(false)
    expect(isRangeKey('nonsense')).toBe(false)
    expect(isRangeKey(null)).toBe(false)
  })

  it('accepts all viewer range keys', () => {
    expect(['6h', '24h', '3d', '7d', 'all'].every(isViewerRangeKey)).toBe(true)
    expect(isViewerRangeKey('nonsense')).toBe(false)
    expect(isViewerRangeKey(24)).toBe(false)
  })
})
