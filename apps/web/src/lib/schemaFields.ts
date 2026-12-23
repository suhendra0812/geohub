import type { FieldDataType } from '../services/api'
import { tx } from '../i18n'

export const FIELD_TYPES: FieldDataType[] = ['text', 'integer', 'decimal', 'boolean', 'date']

export const fieldTypeLabel = (t: FieldDataType) =>
  ({
    text: tx('Teks', 'Text'),
    integer: tx('Bilangan bulat', 'Integer'),
    decimal: tx('Desimal', 'Decimal'),
    boolean: tx('Ya/Tidak', 'Yes/No'),
    date: tx('Tanggal', 'Date')
  })[t]

export const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

/** Why a name cannot be added to these fields, or null. */
export function fieldNameProblem(
  name: string,
  taken: string[]
): 'empty' | 'format' | 'taken' | null {
  const n = name.trim()
  if (!n) return 'empty'
  if (!FIELD_NAME.test(n)) return 'format'
  return taken.some((t) => t.toLowerCase() === n.toLowerCase()) ? 'taken' : null
}
