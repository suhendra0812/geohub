import { describe, expect, it } from 'vitest'
import { computeScaleBar, scaleDenominator } from './scaleBar'

describe('computeScaleBar', () => {
  it('is as long as its label says', () => {
    // MapLibre at zoom 13.5 near Cikarang: 6.72 m per pixel.
    const bar = computeScaleBar(-6.3, 13.5)
    expect(bar.label).toBe('500 m')
    expect(bar.width * 6.72).toBeCloseTo(500, -1)
  })
  it('is never longer than asked for', () => {
    for (let z = 2; z < 20; z += 0.3) expect(computeScaleBar(-6.3, z).width).toBeLessThanOrEqual(90)
  })
})

describe('scaleDenominator', () => {
  it('is halved by one zoom level, up to rounding', () => {
    const a = scaleDenominator(0, 10)
    const b = scaleDenominator(0, 11)
    expect(a / b).toBeCloseTo(2, 0)
  })
  it('is rounded to two digits', () => {
    expect(scaleDenominator(-6.3, 14) % 100).toBe(0)
  })
})
