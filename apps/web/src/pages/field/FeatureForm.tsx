// The attribute form of a feature, with its attachments and related records.
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Plus, Trash2 } from 'lucide-react'
import {
  db,
  type CachedFeature,
  type DatasetMeta,
  type FieldField,
  type FieldRelation
} from '../../field/db'
import type { Draft, SavedForm } from '../../field/forms'
import { attach, deleteFeature, saveFeature, subscribe, syncAll } from '../../field/sync'
import { isComplete, pathsOf } from '../../lib/geometryEdit'
import { tx } from '../../i18n'
import { confirmDialog } from '../../components/dialogs'
import { FieldSheet } from './FieldSheet'
import { GeometryBar } from './GeometryBar'
import type { Reshape } from './useReshape'
import { FormPlace, useSavedForm } from './useSavedForm'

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
  resumed,
  record,
  relation,
  shape,
  onPlace,
  onStartShape,
  onCover,
  onClose,
  onSaved
}: {
  dataset: DatasetMeta
  features: CachedFeature[]
  draft: Draft
  /** What was entered before, in a form that was not saved. */
  resumed?: SavedForm
  /** What a record of a related table is called; it is not a feature on the map. */
  record?: string
  /** The relation and the parent of that record. */
  relation?: SavedForm['relation']
  /** The shape on the map. A table record has none. */
  shape?: Reshape
  onPlace?: (how: 'add' | 'move') => void
  onStartShape?: () => void
  onCover?: (box: DOMRect) => void
  onClose: () => void
  /** The feature that was saved, or null after a deletion. */
  onSaved: (id: string | null) => void
}) {
  // New features start with the schema's default values.
  const [initial] = useState<Record<string, unknown>>(() =>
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
  const [values, setValues] = useState(resumed?.values ?? initial)
  const [photos, setPhotos] = useState<File[]>(resumed?.photos ?? [])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // The state only disables the buttons after a render; a double tap can be faster.
  const busy = useRef(false)
  const setBusy = (on: boolean) => {
    busy.current = on
    setSaving(on)
  }
  // What an attempt that failed halfway already stored: trying again must not store it twice.
  const storedId = useRef<string | null>(resumed?.storedId ?? null)
  const attached = useRef(new Set<File>())
  const dirty =
    JSON.stringify(values) !== JSON.stringify(initial) || photos.length > 0 || !!shape?.canUndo
  const place = useContext(FormPlace)
  const form = useSavedForm(
    () =>
      place && dirty
        ? {
            deploymentId: place.deploymentId,
            layerId: place.layerId,
            relation,
            title: record ?? dataset.title,
            draft,
            values,
            photos: photos.filter((p) => !attached.current.has(p)),
            step: shape?.canUndo ? shape.step : undefined,
            storedId: storedId.current
          }
        : null,
    [values, photos, shape?.step],
    resumed
  )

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

  const set = (k: string, v: unknown) => {
    setValues((p) => ({ ...p, [k]: v }))
    setError(null)
  }

  const save = async () => {
    if (busy.current) return
    const step = shape?.step
    if (step && !isComplete(step.geometry))
      return setError(
        step.geometry.type === 'Point'
          ? tx('Lokasi belum diatur. Ketuk “Tambah titik”.', 'No location yet. Tap “Add point”.')
          : pathsOf(step.geometry)[0].kind === 'line'
            ? tx('Garis butuh minimal 2 titik.', 'A line needs at least 2 points.')
            : tx('Poligon butuh minimal 3 titik.', 'A polygon needs at least 3 points.')
      )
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
    if (step?.geometry.type === 'Point' && step.accuracy !== undefined)
      if (step.accuracy !== null || values._gps_accuracy_m != null)
        props._gps_accuracy_m = step.accuracy
    if (!draft.id) props._collected_at = new Date().toISOString()
    // Only what changed: the other values may have been changed by someone else meanwhile.
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
    const changed = draft.id
      ? Object.fromEntries(Object.entries(props).filter(([k, v]) => !same(v, draft.props[k])))
      : props
    const geometry = step?.geometry ?? draft.geometry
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
      await form.finish()
      onSaved(id)
    } catch (e) {
      setError(tx('Gagal menyimpan: {m}', 'Could not save: {m}', { m: (e as Error).message }))
      void form.keep()
      setBusy(false)
    }
  }

  const remove = async () => {
    if (
      busy.current ||
      !draft.id ||
      !(await confirmDialog({
        title: record
          ? tx('Hapus {n} ini?', 'Delete this {n}?', { n: record })
          : tx('Hapus fitur ini?', 'Delete this feature?'),
        confirmLabel: tx('Hapus', 'Delete'),
        danger: true
      }))
    )
      return
    setBusy(true)
    try {
      await deleteFeature(dataset.id, draft.id, draft.seen)
      await form.finish()
      onSaved(null)
    } catch (e) {
      setError(tx('Gagal menghapus: {m}', 'Could not delete: {m}', { m: (e as Error).message }))
      setBusy(false)
    }
  }

  // A complaint about the shape is out of date as soon as the shape changes.
  useEffect(() => setError(null), [shape?.step?.geometry])
  const close = async () => {
    if (busy.current) return
    if (
      dirty &&
      !(await confirmDialog({
        title: tx('Buang isian ini?', 'Discard this form?'),
        message: tx('Yang Anda isi belum disimpan.', 'What you entered is not saved.'),
        confirmLabel: tx('Buang', 'Discard'),
        danger: true
      }))
    )
      return
    await form.finish()
    onClose()
  }

  return (
    <FieldSheet
      fixed
      onClose={() => void close()}
      onCover={onCover}
      title={
        <>
          <strong>
            {record
              ? draft.id
                ? tx('Ubah {n}', 'Edit {n}', { n: record })
                : tx('{n} baru', 'New {n}', { n: record })
              : draft.id
                ? tx('Ubah fitur', 'Edit feature')
                : tx('Fitur baru', 'New feature')}
          </strong>
          <span className="muted small">{dataset.title}</span>
        </>
      }
      action={
        dataset.canWrite && (
          <button className="field-btn" disabled={saving} onClick={() => void save()}>
            {tx('Simpan', 'Save')}
          </button>
        )
      }
    >
      {error && <div className="field-note err">{error}</div>}
      {shape && onPlace && onStartShape && dataset.canWrite && (
        <GeometryBar shape={shape} disabled={saving} onPlace={onPlace} onStart={onStartShape} />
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
            <span className="muted small">
              {tx('{n} file akan diunggah saat sinkron', '{n} files will be uploaded on sync', {
                n: photos.length
              })}
            </span>
          )}
        </label>
      )}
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
      {dataset.canWrite && draft.id && (
        <button
          className="field-btn ghost field-delete"
          disabled={saving}
          onClick={() => void remove()}
        >
          <Trash2 size={16} strokeWidth={1.75} />{' '}
          {record
            ? tx('Hapus {n}', 'Delete {n}', { n: record })
            : tx('Hapus fitur', 'Delete feature')}
        </button>
      )}
    </FieldSheet>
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
  const [open, setOpen] = useState<{ draft: Draft; resumed?: SavedForm } | null>(null)
  const place = useContext(FormPlace)
  const again = place?.open
  const load = useCallback(async () => {
    const meta = await db.get<DatasetMeta>('datasets', relation.childId)
    setChild(meta ? { ...meta, canWrite: meta.canWrite && !meta.imported && !readOnly } : null)
    const all = await db.byIndex<CachedFeature>('features', 'assetId', relation.childId)
    const mine = all.filter((f) => f.feature.properties?.[relation.childKey] === parentId)
    const at = (f: CachedFeature) => String(f.feature.properties?._collected_at ?? '')
    setRows(mine.sort((a, b) => at(b).localeCompare(at(a))))
  }, [relation.childId, relation.childKey, parentId, readOnly])
  useEffect(() => void load(), [load])
  // A sync gives the records their server version and may bring in new ones.
  useEffect(() => subscribe((s) => void (s.running || load())), [load])
  // A form of this parent that was not saved: once, when the table is known.
  const ready = !!child
  useEffect(() => {
    if (ready && again?.relation?.id === relation.id && again.relation.parentId === parentId)
      setOpen({ draft: again.draft, resumed: again })
  }, [ready, again, relation.id, parentId])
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
              setOpen({
                draft: { id: null, geometry: null, props: { [relation.childKey]: parentId } }
              })
            }
          >
            <Plus size={14} strokeWidth={1.75} /> {relation.name} {tx('baru', 'new')}
          </button>
        )}
      </div>
      {rows.slice(0, 5).map((f) => (
        <button
          key={f.id}
          className="field-related-row"
          onClick={() => setOpen({ draft: draftOf(f) })}
        >
          {shown.map((s) => String(f.feature.properties?.[s.name] ?? '—')).join(' · ') ||
            f.id.slice(0, 8)}
          {f.dirty && <span className="ui-badge warning">{tx('belum sinkron', 'not synced')}</span>}
        </button>
      ))}
      {open &&
        createPortal(
          <FeatureForm
            dataset={child}
            features={rows}
            draft={open.draft}
            resumed={open.resumed}
            record={relation.name}
            relation={{ id: relation.id, parentId }}
            onClose={() => setOpen(null)}
            onSaved={async () => {
              setOpen(null)
              await load()
              void syncAll()
            }}
          />,
          // Over the whole map, not inside the parent's panel.
          document.querySelector('.field-collect') ?? document.body
        )}
    </div>
  )
}
