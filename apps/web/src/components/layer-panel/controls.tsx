import React, { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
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
  hint,
  group
}: {
  label: string
  children: React.ReactNode
  hint?: string
  /** For more than one control: a <label> can only name one. */
  group?: boolean
}) {
  const Tag = group ? 'div' : 'label'
  return (
    <Tag className="lp-row" {...(group ? { role: 'group', 'aria-label': label } : {})}>
      <span className="lp-row-label">{label}</span>
      <div className="lp-row-ctrl">{children}</div>
      {hint && <span className="lp-hint">{hint}</span>}
    </Tag>
  )
}

export interface PaletteOption {
  id: string
  name: string
  /** CSS background that shows the colors, see stepsBackground and rampBackground. */
  background: string
}

/** Separate colors side by side. */
export const stepsBackground = (colors: string[]) =>
  `linear-gradient(90deg, ${colors
    .map((c, i) => `${c} ${(i / colors.length) * 100}% ${((i + 1) / colors.length) * 100}%`)
    .join(', ')})`

/** Colors that run into each other. */
export const rampBackground = (colors: string[]) => `linear-gradient(90deg, ${colors.join(', ')})`

/**
 * A select whose options show their colors. The options are radio buttons, so the arrow keys try
 * each one on the map; a click, Enter or Escape closes the list.
 */
export function PalettePicker({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: string
  options: PaletteOption[]
  onChange: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const name = useId()
  const current = options.find((o) => o.id === value) ?? options[0]

  useEffect(() => {
    if (!open) return
    const list = box.current?.querySelector<HTMLElement>('.lp-pal-list')
    list?.scrollIntoView({ block: 'nearest' })
    list?.querySelector<HTMLInputElement>('input:checked')?.focus()
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [open])

  const close = () => {
    setOpen(false)
    button.current?.focus()
  }

  return (
    <div className="lp-pal" ref={box}>
      <button
        ref={button}
        type="button"
        className="lp-input lp-pal-btn"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`${label}: ${current.name}`}
      >
        <span className="lp-pal-name">{current.name}</span>
        <span className="lp-pal-bar" style={{ background: current.background }} aria-hidden />
        <ChevronDown size={14} strokeWidth={1.75} />
      </button>
      {open && (
        <div
          className="lp-pal-list"
          role="radiogroup"
          aria-label={label}
          onKeyDown={(e) => {
            if (e.key === 'Tab') setOpen(false)
            if (e.key !== 'Enter' && e.key !== 'Escape') return
            e.preventDefault()
            e.stopPropagation()
            close()
          }}
        >
          {options.map((o) => (
            <label key={o.id} className="lp-pal-opt">
              <input
                type="radio"
                name={name}
                checked={o.id === current.id}
                onChange={() => onChange(o.id)}
                // The arrow keys click too, but without a pointer (detail 0).
                onClick={(e) => e.detail > 0 && close()}
              />
              <span className="lp-pal-name">{o.name}</span>
              <span className="lp-pal-bar" style={{ background: o.background }} aria-hidden />
            </label>
          ))}
        </div>
      )}
    </div>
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
  placeholder = tx('— pilih kolom —', '— choose a field —'),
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
        title={tx('Sisipkan kolom', 'Insert a field')}
      >
        <option value="">{tx('+ kolom', '+ field')}</option>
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
