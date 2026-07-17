// How an SVG with preserveAspectRatio "meet" actually places its viewBox
// inside the element: uniformly scaled and centered, with dead bands on the
// clamped axis. Pointer math must go through this transform — assuming the
// drawing spans the element skews hover hit-testing on wide panels.
export function fitViewBox(
  rectWidth: number,
  rectHeight: number,
  viewWidth: number,
  viewHeight: number
): { scale: number; offsetX: number; offsetY: number } {
  const scale = Math.min(rectWidth / viewWidth, rectHeight / viewHeight)
  return {
    scale,
    offsetX: (rectWidth - viewWidth * scale) / 2,
    offsetY: (rectHeight - viewHeight * scale) / 2
  }
}

export interface YAxisOptions {
  minMax?: number
  tickStep?: number
  tickSteps?: number[]
  targetIntervals?: number
}

export function buildYAxis(values: number[], options: YAxisOptions = {}): { max: number; ticks: number[] } {
  const finiteValues = values.filter((value) => Number.isFinite(value))
  const observedMax = Math.max(1, ...finiteValues)
  const targetMax = Math.max(observedMax, options.minMax ?? 0)

  if (options.tickSteps?.length) {
    const steps = options.tickSteps.filter((step) => Number.isFinite(step) && step > 0).sort((a, b) => a - b)
    if (steps.length) {
      const targetIntervals = Math.max(1, Math.round(options.targetIntervals ?? 4))
      const step = steps.find((candidate) => targetMax <= candidate * targetIntervals) ?? steps[steps.length - 1]
      const preferredMax = step * targetIntervals
      const max = targetMax <= preferredMax ? preferredMax : Math.ceil(targetMax / step) * step
      return buildSteppedTicks(max, step)
    }
  }

  if (options.tickStep !== undefined) {
    const step = Number.isFinite(options.tickStep) && options.tickStep > 0 ? options.tickStep : 1
    const maxTarget = Math.max(targetMax, step)
    const max = Math.ceil(maxTarget / step) * step
    return buildSteppedTicks(max, step)
  }

  const max = observedMax * 1.08
  return { max, ticks: [max, max / 2, 0] }
}

function buildSteppedTicks(max: number, step: number): { max: number; ticks: number[] } {
  const tickCount = Math.round(max / step)
  return {
    max: normalizeTick(max),
    ticks: Array.from({ length: tickCount + 1 }, (_, index) => normalizeTick((tickCount - index) * step))
  }
}

function normalizeTick(value: number): number {
  return Number(value.toFixed(10))
}
