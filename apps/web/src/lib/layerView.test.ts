import { describe, expect, it } from 'vitest'
import { formatValue } from './layerView'

const field = (name: string, alias = name) => ({
  name,
  alias,
  type: 'number' as const,
  format: { kind: 'auto' as const }
})
const digits = (s: string) => s.replace(/\D/g, '') === s

describe('formatValue', () => {
  it.each([
    ['tahun', 'Tahun'],
    ['thn_pasang', 'Pemasangan'],
    ['tahunPasang', ''],
    ['x', 'Tahun pasang'],
    ['install_year', '']
  ])('writes the year in %s / %s without a separator', (name, alias) => {
    expect(formatValue(2019, field(name, alias))).toBe('2019')
    expect(formatValue('2019', field(name, alias))).toBe('2019')
  })
  it('keeps the separator for other numbers', () => {
    expect(digits(formatValue(2019, field('daya_watt')))).toBe(false)
    expect(digits(formatValue(12500, field('tahun')))).toBe(false)
    expect(digits(formatValue(2019, field('setahunan')))).toBe(false)
  })
  it('follows the setting of the layer', () => {
    const set = { ...field('tahun'), format: { kind: 'auto' as const, separator: true } }
    expect(digits(formatValue(2019, set))).toBe(false)
  })
})
