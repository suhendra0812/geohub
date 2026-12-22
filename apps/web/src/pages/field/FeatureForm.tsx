// The attribute form of a feature, with its attachments and related records.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PenLine, Plus } from 'lucide-react'
import {
  db,
  type CachedFeature,
  type DatasetMeta,
  type FieldField,
  type FieldRelation
} from '../../field/db'
import { attach, deleteFeature, saveFeature, syncAll } from '../../field/sync'
import { describeGeometry } from '../../lib/geometryEdit'
import { tx } from '../../i18n'
import { confirmDialog } from '../../components/dialogs'
import type { Step } from './useReshape'

export type Draft = {
  id: string | null
  geometry: GeoJSON.Geometry | null
  props: Record<string, unknown>
  /** The row being edited, as it was when the form opened. */
  seen?: CachedFeature
}

export const draftOf = (row: CachedFeature): Draft => ({
  id: row.id,
  geometry: row.feature.geometry ?? null,
  props: { ...(row.feature.properties ?? {}) },
  seen: row
})

function inputType(f: FieldField) {
  switch (f.dataType) {
    case 'integer':
    case 'decimal':
      return 'number'
    case 'date':
      return 'date'
    case 'boolean':
      return 'checkbox'
    default:
      return 'text'
  }
}

export function FeatureForm({
  dataset,
  features,
  draft,
  shape,
  hidden,
  onReshape,
  onClose,
  onSaved
}: {
  dataset: DatasetMeta
  features: CachedFeature[]
  draft: Draft
  /** The shape to save, as last edited on the map. A table record has none. */
  shape?: Step | null
  /** Out of sight while the shape is edited; what was typed stays. */
  hidden?: boolean
  onReshape?: () => void
  onClose: () => void
  /** The feature that was saved, or null after a deletion. */
  onSaved: (id: string | null) => void
}) {
  // New features start with the schema's default values.
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    draft.id
      ? draft.props
      : {
          ...Object.fromEntries(
            (dataset.schema ?? [])
              .filter((f) => f.defaultValue !== undefined && f.defaultValue !== null)
              .map((f) => [f.name, f.defaultValue])
          ),
          ...draft.props
        }
  )
  const [photos, setPhotos] = useState<File[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // The state only disables the buttons after a render; a double tap can be faster.
  const busy = useRef(false)
  const setBusy = (on: boolean) => {
    busy.current = on
    setSaving(on)
  }
  // What an attempt that failed halfway already stored: trying again must not store it twice.
  const storedId = useRef<string | null>(null)
  const attached = useRef(new Set<File>())

  // Schema from the dataset definition; otherwise infer from cached rows.
  const fields: FieldField[] = useMemo(() => {
    let list: FieldField[] = dataset.schema?.length
      ? dataset.schema
      : Array.from(new Set(features.flatMap((f) => Object.keys(f.feature.properties ?? {})))).map(
          (name) => ({ name })
        )
    list = list.filter((f) => !f.name.startsWith('_') && !f.relation)
    // Hidden fields (field-level policy) are not editable.
    if (dataset.fields) list = list.filter((f) => dataset.fields!.includes(f.name))
    return list
  }, [dataset, features])

  const set = (k: string, v: unknown) => setValues((p) => ({ ...p, [k]: v }))

  const save = async () => {
    if (busy.current) return
    const missing = fields.filter(
      (f) => f.nullable === false && (values[f.name] === undefined || values[f.name] === '')
    )
    if (missing.length)
      return setError(
        tx('Wajib diisi: {f}', 'Required: {f}', {
          f: missing.map((m) => m.alias || m.name).join(', ')
        })
      )
    const outOfRange = fields.filter((f) => {
      if (f.domain?.type !== 'range') return false
      const v = values[f.name]
      if (v === undefined || v === null || v === '') return false
      const n = Number(v)
      return (
        (f.domain.min != null && n < f.domain.min) || (f.domain.max != null && n > f.domain.max)
      )
    })
    if (outOfRange.length)
      return setError(
        tx('Di luar rentang: {f}', 'Out of range: {f}', {
          f: outOfRange.map((m) => m.alias || m.name).join(', ')
        })
      )
    const props: Record<string, unknown> = {}
    for (const f of fields) {
      const v = values[f.name]
      if (v === undefined) continue
      props[f.name] =
        (f.dataType === 'integer' || f.dataType === 'decimal') && v !== '' ? Number(v) : v
    }
    for (const [k, v] of Object.entries(values)) if (k.startsWith('_gps')) props[k] = v
    // Relation keys are filled by the parent form (hidden); sent only when creating.
    if (!draft.id)
      for (const f of dataset.schema ?? [])
        if (f.relation && values[f.name] != null) props[f.name] = values[f.name]
    // How the position was taken: a point moved by hand no longer has a GPS accuracy.
    if (shape?.geometry.type === 'Point' && shape.accuracy !== undefined)
      if (shape.accuracy !== null || values._gps_accuracy_m != null)
        props._gps_accuracy_m = shape.accuracy
    if (!draft.id) props._collected_at = new Date().toISOString()
    // Only what changed: the other values may have been changed by someone else meanwhile.
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
    const changed = draft.id
      ? Object.fromEntries(Object.entries(props).filter(([k, v]) => !same(v, draft.props[k])))
      : props
    const geometry = shape?.geometry ?? draft.geometry
    const reshaped = !same(geometry, draft.geometry)
    setBusy(true)
    setError(null)
    try {
      const known = draft.id ?? storedId.current
      const id =
        draft.id && !reshaped && !Object.keys(changed).length
          ? draft.id
          : await saveFeature(
              dataset.id,
              known,
              draft.id && !reshaped ? null : geometry,
              changed,
              draft.seen
            )
      storedId.current = id
      for (const p of photos) {
        if (attached.current.has(p)) continue
        await attach(dataset.id, id, p, p.name || `foto-${Date.now()}.jpg`)
        attached.current.add(p)
      }
      onSaved(id)
    } catch (e) {
      setError(tx('Gagal menyimpan: {m}', 'Could not save: {m}', { m: (e as Error).message }))
      setBusy(false)
    }
  }

  const remove = async () => {
    if (
      busy.current ||
      !draft.id ||
      !(await confirmDialog({
        title: tx('Hapus fitur ini?', 'Delete this feature?'),
        confirmLabel: tx('Hapus', 'Delete'),
        danger: true
      }))
    )
      return
    setBusy(true)
    try {
      await deleteFeature(dataset.id, draft.id, draft.seen)
      onSaved(null)
    } catch (e) {
      setError(tx('Gagal menghapus: {m}', 'Could not delete: {m}', { m: (e as Error).message }))
      setBusy(false)
    }
  }

  const measured = shape && describeGeometry(shape.geometry)

  return (
    <div className="field-sheet" hidden={hidden}>
      <div className="field-sheet-head">
        <strong>
          {draft.id ? tx('Ubah fitur', 'Edit feature') : tx('Fitur baru', 'New feature')}
          <span className="muted small"> · {dataset.title}</span>
        </strong>
        <button className="field-btn ghost small" onClick={onClose}>
          {tx('Tutup', 'Close')}
        </button>
      </div>
      <div className="field-form">
        {measured && (
          <div className="field-geometry">
            <div>
              <span>{measured.label}</span>
              <strong>{measured.value}</strong>
            </div>
            {dataset.canWrite && onReshape && (
              <button className="field-btn ghost small" disabled={saving} onClick={onReshape}>
                <PenLine size={14} strokeWidth={1.75} /> {tx('Ubah geometri', 'Edit geometry')}
              </button>
            )}
          </div>
        )}
        {fields.length === 0 && (
          <p className="muted small">
            {tx('Dataset tanpa skema atribut.', 'Dataset has no attribute schema.')}
          </p>
        )}
        {fields.map((f) => {
          const t = inputType(f)
          return (
            <label key={f.name} className={t === 'checkbox' ? 'check' : ''}>
              <span>
                {f.alias || f.name}
                {f.nullable === false && ' *'}
              </span>
              {f.domain?.type === 'coded' ? (
                <select
                  disabled={!dataset.canWrite}
                  value={
                    values[f.name] === undefined || values[f.name] === null
                      ? ''
                      : String(values[f.name])
                  }
                  onChange={(e) => {
                    const hit =
                      f.domain?.type === 'coded'
                        ? f.domain.values.find((v) => String(v.code) === e.target.value)
                        : undefined
                    set(f.name, hit ? hit.code : e.target.value === '' ? null : e.target.value)
                  }}
                >
                  <option value="">{tx('— pilih —', '— choose —')}</option>
                  {f.domain.values.map((v) => (
                    <option key={String(v.code)} value={String(v.code)}>
                      {v.label || String(v.code)}
                    </option>
                  ))}
                </select>
              ) : t === 'checkbox' ? (
                <input
                  type="checkbox"
                  disabled={!dataset.canWrite}
                  checked={Boolean(values[f.name])}
                  onChange={(e) => set(f.name, e.target.checked)}
                />
              ) : (
                <input
                  type={t}
                  step={f.dataType === 'decimal' ? 'any' : undefined}
                  min={f.domain?.type === 'range' ? (f.domain.min ?? undefined) : undefined}
                  max={f.domain?.type === 'range' ? (f.domain.max ?? undefined) : undefined}
                  disabled={!dataset.canWrite}
                  value={
                    values[f.name] === undefined || values[f.name] === null
                      ? ''
                      : String(values[f.name])
                  }
                  onChange={(e) => set(f.name, e.target.value)}
                />
              )}
              {f.description && <small className="muted small">{f.description}</small>}
            </label>
          )
        })}
        {dataset.canWrite && (
          <label>
            <span>{tx('Foto / lampiran', 'Photo / attachment')}</span>
            <input
              type="file"
              accept="image/*,audio/*,application/pdf"
              capture="environment"
              multiple
              onChange={(e) => setPhotos(Array.from(e.target.files ?? []))}
            />
            {photos.length > 0 && (
              <span className="muted small">{photos.length} file akan diunggah saat sinkron</span>
            )}
          </label>
        )}
        {error && <div className="field-note err">{error}</div>}
        {(dataset.relations ?? []).map((r) =>
          draft.id ? (
            <RelatedSection key={r.id} relation={r} parentId={draft.id} />
          ) : (
            <p key={r.id} className="muted small">
              {tx(
                'Simpan fitur ini dulu untuk menambah {n}.',
                'Save this feature first to add {n}.',
                { n: r.name }
              )}
            </p>
          )
        )}
      </div>
      {dataset.canWrite && (
        <div className="field-sheet-foot">
          {draft.id && (
            <button className="field-btn danger" disabled={saving} onClick={() => void remove()}>
              {tx('Hapus', 'Delete')}
            </button>
          )}
          <button className="field-btn" disabled={saving} onClick={() => void save()}>
            {tx('Simpan', 'Save')}
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- related records (child tables)

/** "Inspeksi (3)": the parent's latest child records and "+ new", all offline. */
export function RelatedSection({
  relation,
  parentId,
  readOnly
}: {
  relation: FieldRelation
  parentId: string
  /** The layer is not editable in Field, so its related records are not either. */
  readOnly?: boolean
}) {
  const [child, setChild] = useState<DatasetMeta | null>(null)
  const [rows, setRows] = useState<CachedFeature[]>([])
  const [open, setOpen] = useState<Draft | null>(null)
  const load = useCallback(async () => {
    const meta = await db.get<DatasetMeta>('datasets', relation.childId)
    setChild(meta ? { ...meta, canWrite: meta.canWrite && !meta.imported && !readOnly } : null)
    const all = await db.byIndex<CachedFeature>('features', 'assetId', relation.childId)
    const mine = all.filter((f) => f.feature.properties?.[relation.childKey] === parentId)
    const at = (f: CachedFeature) => String(f.feature.properties?._collected_at ?? '')
    setRows(mine.sort((a, b) => at(b).localeCompare(at(a))))
  }, [relation.childId, relation.childKey, parentId, readOnly])
  useEffect(() => void load(), [load])
  if (!child) return null
  const shown = (child.schema ?? [])
    .filter((f) => !f.relation && !f.name.startsWith('_'))
    .slice(0, 2)
  return (
    <div className="field-related">
      <div className="field-related-head">
        <strong>
          {relation.name} ({rows.length})
        </strong>
        {child.canWrite && (
          <button
            className="field-btn small"
            onClick={() =>
              setOpen({ id: null, geometry: null, props: { [relation.childKey]: parentId } })
            }
          >
            <Plus size={14} strokeWidth={1.75} /> {relation.name} {tx('baru', 'new')}
          </button>
        )}
      </div>
      {rows.slice(0, 5).map((f) => (
        <button key={f.id} className="field-related-row" onClick={() => setOpen(draftOf(f))}>
          {shown.map((s) => String(f.feature.properties?.[s.name] ?? '—')).join(' · ') ||
            f.id.slice(0, 8)}
          {f.dirty && <span className="ui-badge warning">{tx('belum sinkron', 'not synced')}</span>}
        </button>
      ))}
      {open && (
        <FeatureForm
          dataset={child}
          features={rows}
          draft={open}
          onClose={() => setOpen(null)}
          onSaved={async () => {
            setOpen(null)
            await load()
            void syncAll()
          }}
        />
      )}
    </div>
  )
}
