import { describe, expect, it } from 'vitest'
import { buildYAxis, fitViewBox } from '../shared/chartAxis'

describe('fitViewBox (hover hit-testing transform)', () => {
  it('is identity-like when the element matches the viewBox ratio', () => {
    const view = fitViewBox(1120, 340, 560, 170)
    expect(view.scale).toBe(2)
    expect(view.offsetX).toBe(0)
    expect(view.offsetY).toBe(0)
  })

  it('centers the drawing with side bands on wide, height-capped panels', () => {
    // 940px panel capped at 190px tall for a 560x170 viewBox: the drawing is
    // scaled by 190/170 and centered — the regression that skewed hover.
    const view = fitViewBox(940, 190, 560, 170)
    expect(view.scale).toBeCloseTo(190 / 170, 6)
    expect(view.offsetY).toBe(0)
    expect(view.offsetX).toBeCloseTo((940 - 560 * (190 / 170)) / 2, 6)
    // A pointer at the drawing's right edge maps back to viewBox x=560.
    const pointerX = view.offsetX + 560 * view.scale
    expect((pointerX - view.offsetX) / view.scale).toBeCloseTo(560, 6)
    // And the element's horizontal center maps to the viewBox center.
    expect((470 - view.offsetX) / view.scale).toBeCloseTo(280, 6)
  })

  it('adds vertical bands when height is the loose axis', () => {
    const view = fitViewBox(560, 300, 560, 170)
    expect(view.scale).toBe(1)
    expect(view.offsetX).toBe(0)
    expect(view.offsetY).toBe(65)
  })
})

describe('metric chart axis scaling', () => {
  it('keeps percentage axes stable with fixed major increments', () => {
    expect(buildYAxis([0, 2, 18], { minMax: 100, tickStep: 25 })).toEqual({
      max: 100,
      ticks: [100, 75, 50, 25, 0]
    })
  })

  it('expands stepped axes only when values exceed the minimum top value', () => {
    expect(buildYAxis([112], { minMax: 100, tickStep: 25 })).toEqual({
      max: 125,
      ticks: [125, 100, 75, 50, 25, 0]
    })
  })

  it('chooses larger major increments for throughput as the scale grows', () => {
    const options = { minMax: 100, tickSteps: [25, 50, 75, 100], targetIntervals: 4 }

    expect(buildYAxis([74], options)).toEqual({
      max: 100,
      ticks: [100, 75, 50, 25, 0]
    })
    expect(buildYAxis([126], options)).toEqual({
      max: 200,
      ticks: [200, 150, 100, 50, 0]
    })
    expect(buildYAxis([275], options)).toEqual({
      max: 300,
      ticks: [300, 225, 150, 75, 0]
    })
    expect(buildYAxis([425], options)).toEqual({
      max: 500,
      ticks: [500, 400, 300, 200, 100, 0]
    })
  })
})
