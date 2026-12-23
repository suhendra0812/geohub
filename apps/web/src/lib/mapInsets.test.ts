import { describe, expect, it } from 'vitest'
import { fitPadding, mapInsets, NO_INSETS } from './mapInsets'

describe('mapInsets', () => {
  it('is nothing when every panel is closed', () => {
    expect(
      mapInsets({ layersOpen: false, barOpen: false, settingsOpen: false, table: null })
    ).toEqual(NO_INSETS)
  })
  it('leaves the bar when its panel is closed', () => {
    const i = mapInsets({ layersOpen: false, barOpen: true, settingsOpen: false, table: null })
    expect(i).toEqual({ top: 0, left: 0, right: 84, bottom: 0 })
  })
  it('adds each open panel', () => {
    const i = mapInsets({ layersOpen: true, barOpen: true, settingsOpen: true, table: 300 })
    expect(i).toEqual({ top: 0, left: 332, right: 424, bottom: 312 })
  })
})

describe('fitPadding', () => {
  it('keeps the padding when there is room', () => {
    expect(fitPadding(80, 1440, 840, NO_INSETS)).toBe(80)
  })
  it('shrinks it so the extent still fits between the panels', () => {
    const i = mapInsets({ layersOpen: true, barOpen: true, settingsOpen: true, table: 600 })
    const pad = fitPadding(80, 1280, 740, i)
    expect(pad).toBeGreaterThan(0)
    expect(pad * 2).toBeLessThan(740 - i.bottom)
  })
  it('is never negative', () => {
    expect(fitPadding(80, 300, 300, { top: 0, left: 332, right: 84, bottom: 0 })).toBe(0)
  })
})
