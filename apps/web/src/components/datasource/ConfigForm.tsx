import type { DsConfigField } from '../../services/api'
import { getLang, tx } from '../../i18n'

export type ConfigValues = Record<string, unknown>

/** Fields whose `showIf` condition holds for the current values. */
export function visibleFields(schema: DsConfigField[], values: ConfigValues): DsConfigField[] {
  return schema.filter(
    (f) =>
      !f.showIf ||
      Object.entries(f.showIf).every(([k, allowed]) =>
        allowed.includes(String(values[k] ?? defaultOf(schema, k) ?? ''))
      )
  )
}

function defaultOf(schema: DsConfigField[], name: string): unknown {
  return schema.find((f) => f.name === name)?.default
}

/** Initial values: the schema defaults, then the stored settings. */
export function initialValues(schema: DsConfigField[], settings: ConfigValues = {}): ConfigValues {
  const v: ConfigValues = {}
  for (const f of schema) if (!f.secret && f.default !== undefined) v[f.name] = f.default
  return { ...v, ...settings }
}

/** Label of a setting in the language of the app. */
export const fieldLabel = (f: DsConfigField) => (getLang() === 'en' ? f.labelEn : f.labelId)

/** A setting as text, empty when it has none. Never give it a secret. */
export function fieldText(f: DsConfigField, values: ConfigValues): string {
  const v = values[f.name] ?? f.default
  if (f.kind === 'boolean') return v ? tx('Ya', 'Yes') : tx('Tidak', 'No')
  if (v === undefined || v === null || v === '') return ''
  return f.options?.find(([o]) => o === String(v))?.[1] ?? String(v)
}

/** Splits form values into settings (stored in config) and secrets (sealed apart). */
export function splitValues(
  schema: DsConfigField[],
  values: ConfigValues
): { settings: ConfigValues; secrets: Record<string, string> } {
  const shown = new Set(visibleFields(schema, values).map((f) => f.name))
  const settings: ConfigValues = {}
  const secrets: Record<string, string> = {}
  for (const f of schema) {
    const v = values[f.name]
    if (v === undefined || v === '' || !shown.has(f.name)) continue
    if (f.secret) secrets[f.name] = String(v)
    else settings[f.name] = f.kind === 'number' ? Number(v) : v
  }
  return { settings, secrets }
}

/**
 * Form rendered from a data source kind's `config_schema`. Secret fields are
 * never prefilled: a stored secret shows "Tersimpan" and an empty input keeps it.
 */
export function ConfigForm({
  schema,
  values,
  onChange,
  secretsSet = [],
  disabled = false
}: {
  schema: DsConfigField[]
  values: ConfigValues
  onChange: (v: ConfigValues) => void
  secretsSet?: string[]
  disabled?: boolean
}) {
  const set = (name: string, v: unknown) => onChange({ ...values, [name]: v })
  return (
    <div className="ds-form">
      {visibleFields(schema, values).map((f) => {
        const label = fieldLabel(f) + (f.required ? ' *' : '')
        const stored = f.secret && secretsSet.includes(f.name)
        const v = values[f.name]
        let input
        if (f.kind === 'select') {
          input = (
            <select
              value={String(v ?? f.default ?? '')}
              disabled={disabled}
              onChange={(e) => set(f.name, e.target.value)}
            >
              {(f.options ?? []).map(([val, lab]) => (
                <option key={val} value={val}>
                  {lab}
                </option>
              ))}
            </select>
          )
        } else if (f.kind === 'boolean') {
          input = (
            <input
              type="checkbox"
              checked={Boolean(v ?? f.default)}
              disabled={disabled}
              onChange={(e) => set(f.name, e.target.checked)}
            />
          )
        } else if (f.kind === 'textarea') {
          input = (
            <textarea
              rows={3}
              value={String(v ?? '')}
              disabled={disabled}
              onChange={(e) => set(f.name, e.target.value)}
            />
          )
        } else {
          input = (
            <input
              type={
                f.secret && f.kind !== 'text'
                  ? 'password'
                  : f.kind === 'number'
                    ? 'number'
                    : f.kind === 'url'
                      ? 'url'
                      : 'text'
              }
              autoComplete={f.secret ? 'new-password' : 'off'}
              value={String(v ?? '')}
              disabled={disabled}
              placeholder={
                stored
                  ? tx('Tersimpan — kosongkan untuk tetap memakai', 'Stored — leave empty to keep')
                  : ''
              }
              onChange={(e) => set(f.name, e.target.value)}
            />
          )
        }
        return (
          <label key={f.name} className={f.kind === 'boolean' ? 'ds-check' : undefined}>
            <span>
              {label}
              {stored && <em className="ds-stored">{tx('tersimpan', 'stored')}</em>}
            </span>
            {input}
            {f.helpId && <small className="gh-muted">{f.helpId}</small>}
          </label>
        )
      })}
    </div>
  )
}
