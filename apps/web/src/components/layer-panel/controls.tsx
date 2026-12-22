import React, { useRef } from 'react'
import type { FieldInfo, FieldType } from '../../lib/layerView'
import { tx } from '../../i18n'

export function Section({
  title,
  children,
  aside
}: {
  title?: string
  children: React.ReactNode
  aside?: React.ReactNode
}) {
  return (
    <section className="lp-section">
      {(title || aside) && (
        <div className="lp-section-head">
          {title && <h4>{title}</h4>}
          {aside}
        </div>
      )}
      {children}
    </section>
  )
}

export function Row({
  label,
  children,
  hint
}: {
  label: string
  children: React.ReactNode
  hint?: string
}) {
  return (
    <label className="lp-row">
      <span className="lp-row-label">{label}</span>
      <div className="lp-row-ctrl">{children}</div>
      {hint && <span className="lp-hint">{hint}</span>}
    </label>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <label className="lp-toggle">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="lp-switch" aria-hidden />
      <span>{label}</span>
    </label>
  )
}

export function Seg<T extends string>({
  value,
  options,
  onChange
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="lp-seg" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? 'on' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function ColorInput({
  value,
  onChange,
  title
}: {
  value: string
  onChange: (v: string) => void
  title?: string
}) {
  return (
    <span className="lp-color" title={title ?? value}>
      <input
        type="color"
        value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#888888'}
        onChange={(e) => onChange(e.target.value)}
      />
    </span>
  )
}

export function Range({
  value,
  min,
  max,
  step,
  onChange,
  unit
}: {
  value: number
  min: number
  max: number
  step: number
  onChange: (v: number) => void
  unit?: string
}) {
  return (
    <div className="lp-range">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="lp-range-val">
        {Number.isInteger(step) ? value : value.toFixed(step < 0.1 ? 2 : 1)}
        {unit}
      </span>
    </div>
  )
}

export const TYPE_LABEL: Record<FieldType, string> = {
  get number() {
    return tx('Angka', 'Number')
  },
  get string() {
    return tx('Teks', 'Text')
  },
  get date() {
    return tx('Tanggal', 'Date')
  },
  get boolean() {
    return tx('Ya/Tidak', 'Yes/No')
  }
}

export function TypeBadge({ type, computed }: { type: FieldType; computed?: boolean }) {
  return (
    <span
      className={`lp-type t-${type}`}
      title={computed ? tx('Kolom hasil ekspresi', 'Expression field') : TYPE_LABEL[type]}
    >
      {computed
        ? 'ƒx'
        : type === 'number'
          ? '123'
          : type === 'date'
            ? tx('tgl', 'date')
            : type === 'boolean'
              ? tx('y/t', 'y/n')
              : 'abc'}
    </span>
  )
}

export function FieldSelect({
  fields,
  value,
  onChange,
  types,
  placeholder = '— pilih field —',
  allowEmpty = true
}: {
  fields: FieldInfo[]
  value: string | undefined
  onChange: (v: string) => void
  types?: FieldType[]
  placeholder?: string
  allowEmpty?: boolean
}) {
  const list = types ? fields.filter((f) => types.includes(f.type)) : fields
  return (
    <select className="lp-input" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {allowEmpty && <option value="">{placeholder}</option>}
      {list.map((f) => (
        <option key={f.name} value={f.name}>
          {f.alias}
          {f.alias !== f.name ? ` (${f.name})` : ''}
          {f.computed ? ' · ƒx' : ''}
        </option>
      ))}
    </select>
  )
}

/** Text area / input with an "insert field" picker that writes {field} at the cursor. */
export function TemplateInput({
  value,
  onChange,
  fields,
  multiline,
  placeholder,
  rows = 4,
  wrap = (n: string) => `{${n}}`
}: {
  value: string
  onChange: (v: string) => void
  fields: FieldInfo[]
  multiline?: boolean
  placeholder?: string
  rows?: number
  wrap?: (name: string) => string
}) {
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null)
  const insert = (name: string) => {
    if (!name) return
    const el = ref.current
    const token = wrap(name)
    if (!el) return onChange(value + token)
    const s = el.selectionStart ?? value.length
    const e = el.selectionEnd ?? value.length
    const next = value.slice(0, s) + token + value.slice(e)
    onChange(next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(s + token.length, s + token.length)
    })
  }
  return (
    <div className="lp-template">
      {multiline ? (
        <textarea
          ref={ref}
          className="lp-input lp-textarea"
          rows={rows}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
        />
      ) : (
        <input
          ref={ref}
          className="lp-input"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
        />
      )}
      <select
        className="lp-insert"
        value=""
        onChange={(e) => insert(e.target.value)}
        title="Sisipkan field"
      >
        <option value="">+ field</option>
        {fields.map((f) => (
          <option key={f.name} value={f.name}>
            {f.alias}
          </option>
        ))}
      </select>
    </div>
  )
}

export const uid = () => Math.random().toString(36).slice(2, 9)
