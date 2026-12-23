import { describe, expect, it } from 'vitest'
import { fieldNameProblem } from './schemaFields'

describe('fieldNameProblem', () => {
  it('accepts a plain name', () => expect(fieldNameProblem(' nama_lokasi ', ['id'])).toBeNull())
  it('wants a name', () => expect(fieldNameProblem('  ', [])).toBe('empty'))
  it('refuses spaces, a digit in front and 65 characters', () => {
    for (const n of ['nama lokasi', '1a', 'a'.repeat(65)])
      expect(fieldNameProblem(n, [])).toBe('format')
  })
  it('refuses a name that differs in case only', () =>
    expect(fieldNameProblem('NAMA', ['nama'])).toBe('taken'))
})
