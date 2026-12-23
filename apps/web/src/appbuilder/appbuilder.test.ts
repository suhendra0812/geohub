import { describe, expect, it } from 'vitest'
import { PALETTES } from './palette'
import { movePhone, phoneOrder } from './phoneOrder'
import type { GridLayout } from './types'
import css from '../styles/tokens.css?raw'

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

describe('series colors', () => {
  const [light, dark] = [...css.matchAll(/--surface:\s*(#[0-9a-f]{6})/g)].map((m) => m[1])
  it.each([
    ['light', light],
    ['dark', dark]
  ] as const)('stand out from the %s surface', (theme, surface) => {
    for (const c of PALETTES[theme]) expect(contrast(c, surface), c).toBeGreaterThanOrEqual(3)
  })
})

describe('order of the phone layout', () => {
  const sm: GridLayout = [
    { i: 'b', x: 0, y: 2, w: 4, h: 5 },
    { i: 'a', x: 0, y: 0, w: 4, h: 2 },
    { i: 'c', x: 0, y: 7, w: 4, h: 1 }
  ]
  it('goes from top to bottom', () => expect(phoneOrder(sm)).toEqual(['a', 'b', 'c']))
  it('is none when widgets stand side by side', () =>
    expect(phoneOrder([...sm, { i: 'd', x: 2, y: 8, w: 2, h: 1 }])).toBeNull())
  it('moves a widget and keeps the heights', () => {
    const moved = movePhone(sm, 'b', -1)
    expect(moved.map((l) => [l.i, l.y, l.h])).toEqual([
      ['b', 0, 5],
      ['a', 5, 2],
      ['c', 7, 1]
    ])
  })
  it('does nothing past the ends', () => {
    expect(movePhone(sm, 'a', -1)).toBe(sm)
    expect(movePhone(sm, 'c', 1)).toBe(sm)
  })
})
