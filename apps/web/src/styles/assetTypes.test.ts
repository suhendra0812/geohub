import { describe, expect, it } from 'vitest'
import tokens from './tokens.css?raw'
import { ASSET_ICONS } from '../components/ui'

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const linear = (c: number[]) =>
  c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
const luminance = (c: number[]) => {
  const [r, g, b] = linear(c)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
/** Oklab, where a distance is roughly the difference people see. */
const lab = (c: number[]) => {
  const [r, g, b] = linear(c)
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b)
  const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b)
  const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b)
  return [
    0.2105 * l + 0.7936 * m - 0.0041 * s,
    1.978 * l - 2.4286 * m + 0.4506 * s,
    0.0259 * l + 0.7828 * m - 0.8087 * s
  ]
}

/** Values of a token: the light one, then the dark one. */
const values = (name: string) =>
  [...tokens.matchAll(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'g'))].map((m) => rgb(m[1]))
const surfaces = values('surface')

describe.each([
  ['light', 0],
  ['dark', 1]
] as const)('asset type colours, %s theme', (_, theme) => {
  const types = Object.keys(ASSET_ICONS).map((id) => ({ id, color: values('type-' + id)[theme] }))

  it.each(types)('$id is visible on its tinted square', ({ color }) => {
    const box = surfaces[theme].map((v, i) => v + (color[i] - v) * 0.12)
    expect(contrast(color, box)).toBeGreaterThanOrEqual(3)
  })

  it('can be told apart', () => {
    types.forEach((a, i) =>
      types.slice(i + 1).forEach((b) => {
        const [p, q] = [lab(a.color), lab(b.color)]
        const distance = Math.hypot(...p.map((v, k) => v - q[k]))
        expect(distance, `${a.id} and ${b.id}`).toBeGreaterThan(0.09)
      })
    )
  })
})
