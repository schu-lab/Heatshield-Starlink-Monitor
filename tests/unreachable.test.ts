import { describe, expect, it } from 'vitest'
import { unreachableSample } from '../shared/normalization'
import type { Sample } from '../shared/types'

describe('unreachable dish behavior', () => {
  it('returns a loggable sample instead of throwing', () => {
    const result = unreachableSample(new Error('connection refused'), null, new Date('2026-01-01T00:00:00Z'))
    expect(result).toMatchObject({
      reachable: false,
      dish_state: 'UNREACHABLE',
      thermal_state: 0,
      raw: { error: 'connection refused' }
    })
  })

  it('marks lost context as critical after a bad thermal state', () => {
    const previous = { thermal_state: 2 } as Sample
    const result = unreachableSample('timeout', previous)
    expect(result.thermal_state).toBe(3)
    expect(result.thermal_flags).toEqual({ thermal_context_lost: true })
  })
})
