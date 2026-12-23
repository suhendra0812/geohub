import { useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { FieldDataType } from '../../services/api'
import { useLanguage, tx } from '../../i18n'
import { FIELD_TYPES, fieldNameProblem, fieldTypeLabel } from '../../lib/schemaFields'
import { Pager, usePages } from '../ui'
import { PreviewPanel, type Step } from './StepForm'

export interface NewField {
  name: string
  alias: string
  dataType: FieldDataType
  nullable: boolean
}

const EMPTY: NewField = { name: '', alias: '', dataType: 'text', nullable: true }

/** The fields of a new dataset and the one being filled in. */
export function useFieldBuilder() {
  const [fields, setFields] = useState<NewField[]>([])
  const [draft, setDraft] = useState<NewField>(EMPTY)
  return { fields, setFields, draft, setDraft }
}
type Builder = ReturnType<typeof useFieldBuilder>

/** One form to add a field, and under it the fields added so far. */
export function FieldBuilder({ builder }: { builder: Builder }) {
  const { t } = useLanguage()
  const { fields, setFields, draft, setDraft } = builder
  const pages = usePages(fields)
  const nameRef = useRef<HTMLInputElement>(null)
  const set = (patch: Partial<NewField>) => setDraft((d) => ({ ...d, ...patch }))
  const problem = fieldNameProblem(
    draft.name,
    fields.map((f) => f.name)
  )
  const hint =
    problem === 'format'
      ? tx(
          'Gunakan huruf, angka, dan _ (tidak diawali angka)',
          'Use letters, digits and _ (not starting with a digit)'
        )
      : problem === 'taken'
        ? tx('Nama sudah dipakai', 'Name already used')
        : null

  const add = () => {
    if (problem) return nameRef.current?.focus()
    setFields((cur) => [...cur, { ...draft, name: draft.name.trim(), alias: draft.alias.trim() }])
    pages.pager.onPage(Math.floor(fields.length / pages.pager.size)) // the page the new one is on
    setDraft(EMPTY)
    nameRef.current?.focus()
  }

  return (
    <>
      <div
        className="fb-form"
        onKeyDown={(e) => {
          // Enter in a text field adds the field instead of going to the next step.
          if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
          e.preventDefault()
          add()
        }}
      >
        <div className="ds-row">
          <label>
            <span>{t('addAsset.schemaColName')} *</span>
            <input
              ref={nameRef}
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
              placeholder={t('addAsset.schemaNamePlaceholder')}
              aria-invalid={!!hint}
              aria-describedby={hint ? 'fb-hint' : undefined}
            />
          </label>
          <label>
            <span>{t('addAsset.schemaColAlias')}</span>
            <input
              value={draft.alias}
              onChange={(e) => set({ alias: e.target.value })}
              placeholder={t('addAsset.schemaAliasPlaceholder')}
            />
          </label>
          <label>
            <span>{t('addAsset.schemaColType')}</span>
            <select
              value={draft.dataType}
              onChange={(e) => set({ dataType: e.target.value as FieldDataType })}
            >
              {FIELD_TYPES.map((dt) => (
                <option key={dt} value={dt}>
                  {fieldTypeLabel(dt)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {hint && (
          <p className="fb-hint" id="fb-hint">
            {hint}
          </p>
        )}
        <div className="fb-foot">
          <label className="gh-check">
            <input
              type="checkbox"
              checked={!draft.nullable}
              onChange={(e) => set({ nullable: !e.target.checked })}
            />{' '}
            {tx('Wajib diisi', 'Required')}
          </label>
          <button type="button" className="gh-btn ghost" disabled={!!problem} onClick={add}>
            <Plus size={15} strokeWidth={1.75} /> {tx('Tambah', 'Add')}
          </button>
        </div>
      </div>

      <PreviewPanel title={tx('Kolom dataset ({n})', 'Dataset fields ({n})', { n: fields.length })}>
        {fields.length === 0 ? (
          <p className="gh-muted small">
            {tx(
              'Belum ada kolom. Isi formulir di atas lalu tekan Tambah, atau lanjut dan tambahkan nanti.',
              'No fields yet. Fill in the form above and press Add, or go on and add them later.'
            )}
          </p>
        ) : (
          <>
            <FieldRows
              fields={pages.shown}
              onRemove={(name) => setFields((cur) => cur.filter((f) => f.name !== name))}
            />
            <Pager {...pages.pager} />
          </>
        )}
      </PreviewPanel>
    </>
  )
}

const SAMPLE: Record<FieldDataType, string> = {
  text: 'abc',
  integer: '123',
  decimal: '1.5',
  boolean: '0/1',
  date: 'd/m'
}

function FieldRows({
  fields,
  onRemove
}: {
  fields: NewField[]
  onRemove?: (name: string) => void
}) {
  return (
    <ul className="fb-rows">
      {fields.map((f) => (
        <li key={f.name}>
          <span className="fb-type" aria-hidden>
            {SAMPLE[f.dataType]}
          </span>
          <span className="fb-name">
            <strong>{f.alias || f.name}</strong>
            <span>
              {f.alias && <code>{f.name}</code>} {fieldTypeLabel(f.dataType)}
            </span>
          </span>
          {!f.nullable && <span className="ui-badge">{tx('Wajib', 'Required')}</span>}
          {onRemove && (
            <button
              type="button"
              className="ui-icon-btn sm"
              onClick={() => onRemove(f.name)}
              title={tx('Hapus kolom {n}', 'Remove field {n}', { n: f.name })}
              aria-label={tx('Hapus kolom {n}', 'Remove field {n}', { n: f.name })}
            >
              <Trash2 size={15} strokeWidth={1.75} />
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

function FieldsReview({ fields }: { fields: NewField[] }) {
  const pages = usePages(fields)
  if (!fields.length)
    return (
      <p className="gh-muted small">
        {tx('Belum ada; bisa ditambahkan nanti.', 'None yet; they can be added later.')}
      </p>
    )
  return (
    <>
      <FieldRows fields={pages.shown} />
      <Pager {...pages.pager} />
    </>
  )
}

/** The step "Fields" of a new dataset or table. */
export function fieldsStep(builder: Builder): Step {
  const pending = builder.draft.name.trim() || builder.draft.alias.trim()
  return {
    id: 'fields',
    title: tx('Kolom', 'Fields'),
    body: <FieldBuilder builder={builder} />,
    // Else what is typed but not added would be lost without a word.
    missing: pending
      ? [
          tx(
            'tekan Tambah untuk “{n}”, atau kosongkan isiannya',
            'press Add for “{n}”, or clear it',
            {
              n: pending
            }
          )
        ]
      : [],
    review: <FieldsReview fields={builder.fields} />
  }
}
