import { describe, expect, it } from 'vitest'
import css from './accents.css?raw'
import tokens from './tokens.css?raw'
import { ACCENTS } from '../lib/accents'

type Vars = Record<string, string>
const varsOf = (body: string): Vars =>
  Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))

/** The variables of the light and the dark rule of an accent. */
function rules(name: string): { light: Vars; dark: Vars } {
  const found = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)]
    .filter((m) => m[1].includes(`[data-accent='${name}']`))
    .map((m) => ({ dark: m[1].includes("data-theme='dark'"), vars: varsOf(m[2]) }))
  return {
    light: found.find((x) => !x.dark)!.vars,
    dark: found.find((x) => x.dark)!.vars
  }
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const luminance = (c: number[]) => {
  const [r, g, b] = c.map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
/** A color as it looks on a background: the soft one is see-through in the dark theme. */
const on = (color: string, under: number[]) => {
  const m = color.match(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/)
  if (!m) return rgb(color)
  return under.map((u, i) => u + (Number(m[i + 1]) - u) * Number(m[4]))
}

const surfaces = [...tokens.matchAll(/--surface:\s*(#[0-9a-f]{6})/g)].map((m) => rgb(m[1]))

describe.each(ACCENTS.map((a) => a.id))('accent %s', (id) => {
  const both = rules(id)
  it.each(['light', 'dark'] as const)('is readable in the %s theme', (theme) => {
    const v = both[theme]
    const surface = surfaces[theme === 'light' ? 0 : 1]
    expect(contrast(rgb(v.accent), rgb(v['accent-fg']))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(rgb(v['accent-hover']), rgb(v['accent-fg']))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(rgb(v.accent), surface)).toBeGreaterThanOrEqual(4.5)
    expect(
      contrast(rgb(v['accent-soft-text']), on(v['accent-soft'], surface))
    ).toBeGreaterThanOrEqual(4.5)
  })
})
