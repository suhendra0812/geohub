// Dataset schema editor (ArcGIS "Data → Fields" style): add, rename, retype,
// require, describe, set defaults and pick-lists/ranges, reorder and delete
// fields. Changes are staged locally and applied in one request; the API
// rewrites stored features and policies to match.
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Lock,
  Plus,
  RotateCcw,
  Trash2,
  X
} from 'lucide-react'
import {
  fetchSchema,
  saveSchema,
  type DatasetSchema,
  type FieldDataType,
  type FieldDomain,
  type SchemaField
} from '../services/api'
import { getLocale, tx } from '../i18n'
import { confirmDialog } from './dialogs'
import '../styles/schema.css'

const TYPES: FieldDataType[] = ['text', 'integer', 'decimal', 'boolean', 'date']
const typeLabel = (t: FieldDataType) =>
  ({
    text: tx('Teks', 'Text'),
    integer: tx('Bilangan bulat', 'Integer'),
    decimal: tx('Desimal', 'Decimal'),
    boolean: tx('Ya/Tidak', 'Yes/No'),
    date: tx('Tanggal', 'Date')
  })[t]

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

interface Row extends SchemaField {
  key: string
  /** Name in the stored data/schema before this edit (null = new field). */
  orig: string | null
  origType: FieldDataType | null
  deleted?: boolean
}

let seq = 0
const nextKey = () => `r${++seq}`

function inferType(types: Record<string, number> | undefined): FieldDataType {
  if (!types) return 'text'
  const keys = Object.keys(types)
  if (keys.length === 1 && keys[0] === 'number') return 'decimal'
  if (keys.length === 1 && keys[0] === 'boolean') return 'boolean'
  return 'text'
}

function toRows(s: DatasetSchema): Row[] {
  return s.fields.map((f) => {
    const dataType = TYPES.includes(f.dataType) ? f.dataType : 'text'
    return {
      ...f,
      dataType,
      alias: f.alias ?? '',
      nullable: f.nullable !== false,
      key: nextKey(),
      orig: f.name,
      origType: dataType
    }
  })
}

function sameField(a: SchemaField, b: SchemaField) {
  const norm = (f: SchemaField) =>
    JSON.stringify([
      f.name,
      f.alias || '',
      f.dataType,
      f.nullable !== false,
      f.description || '',
      f.defaultValue ?? null,
      f.domain ?? null
    ])
  return norm(a) === norm(b)
}

function DomainEditor({
  row,
  sample,
  onChange
}: {
  row: Row
  sample?: unknown[]
  onChange: (d: FieldDomain | undefined) => void
}) {
  const d = row.domain
  const numeric = row.dataType === 'integer' || row.dataType === 'decimal'
  const kind = d?.type ?? 'none'
  return (
    <div className="sc-domain">
      <div className="sc-seg" role="radiogroup">
        {(['none', 'coded', ...(numeric ? ['range'] : [])] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            className={kind === k ? 'on' : ''}
            onClick={() =>
              onChange(
                k === 'none'
                  ? undefined
                  : k === 'coded'
                    ? {
                        type: 'coded',
                        values: d?.type === 'coded' ? d.values : [{ code: '', label: '' }]
                      }
                    : { type: 'range', min: null, max: null }
              )
            }
          >
            {k === 'none'
              ? tx('Bebas', 'Any value')
              : k === 'coded'
                ? tx('Daftar pilihan', 'Pick-list')
                : tx('Rentang', 'Range')}
          </button>
        ))}
      </div>
      {d?.type === 'coded' && (
        <div className="sc-codes">
          <div className="sc-code head">
            <span>{tx('Kode (disimpan)', 'Code (stored)')}</span>
            <span>{tx('Label (ditampilkan)', 'Label (shown)')}</span>
            <span />
          </div>
          {d.values.map((v, i) => (
            <div className="sc-code" key={i}>
              <input
                className="input sm"
                value={String(v.code)}
                onChange={(e) =>
                  onChange({
                    type: 'coded',
                    values: d.values.map((x, j) =>
                      j === i
                        ? {
                            ...x,
                            code:
                              numeric &&
                              e.target.value !== '' &&
                              !Number.isNaN(Number(e.target.value))
                                ? Number(e.target.value)
                                : e.target.value
                          }
                        : x
                    )
                  })
                }
              />
              <input
                className="input sm"
                value={v.label}
                onChange={(e) =>
                  onChange({
                    type: 'coded',
                    values: d.values.map((x, j) => (j === i ? { ...x, label: e.target.value } : x))
                  })
                }
              />
              <button
                type="button"
                className="ui-icon-btn sm"
                aria-label={tx('Hapus pilihan', 'Remove option')}
                onClick={() =>
                  onChange({ type: 'coded', values: d.values.filter((_, j) => j !== i) })
                }
              >
                <X size={14} />
              </button>
            </div>
          ))}
          <div className="sc-code-actions">
            <button
              type="button"
              className="gh-btn ghost small"
              onClick={() =>
                onChange({ type: 'coded', values: [...d.values, { code: '', label: '' }] })
              }
            >
              <Plus size={14} strokeWidth={1.75} /> {tx('Tambah pilihan', 'Add option')}
            </button>
            {sample && sample.length > 0 && (
              <button
                type="button"
                className="gh-btn ghost small"
                title={tx(
                  'Isi dari nilai yang sudah ada di data',
                  'Fill from values already in the data'
                )}
                onClick={() => {
                  const have = new Set(
                    d.values.filter((v) => String(v.code).trim() !== '').map((v) => String(v.code))
                  )
                  const extra = sample
                    .filter(
                      (v): v is string | number | boolean =>
                        ['string', 'number', 'boolean'].includes(typeof v) && !have.has(String(v))
                    )
                    .map((v) => ({ code: v, label: String(v) }))
                  onChange({
                    type: 'coded',
                    values: [...d.values.filter((v) => String(v.code).trim() !== ''), ...extra]
                  })
                }}
              >
                {tx('Ambil dari data', 'Fill from data')}
              </button>
            )}
          </div>
        </div>
      )}
      {d?.type === 'range' && (
        <div className="sc-range">
          <label>
            <span>{tx('Minimum', 'Minimum')}</span>
            <input
              className="input sm"
              type="number"
              step="any"
              value={d.min ?? ''}
              onChange={(e) =>
                onChange({ ...d, min: e.target.value === '' ? null : Number(e.target.value) })
              }
            />
          </label>
          <label>
            <span>{tx('Maksimum', 'Maximum')}</span>
            <input
              className="input sm"
              type="number"
              step="any"
              value={d.max ?? ''}
              onChange={(e) =>
                onChange({ ...d, max: e.target.value === '' ? null : Number(e.target.value) })
              }
            />
          </label>
        </div>
      )}
    </div>
  )
}

export function SchemaEditor({ assetId, onSaved }: { assetId: string; onSaved?: () => void }) {
  const [schema, setSchema] = useState<DatasetSchema | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const s = await fetchSchema(assetId)
      setSchema(s)
      setRows(toRows(s))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [assetId])
  useEffect(() => {
    void load()
  }, [load])

  const set = (key: string, p: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)))
  const move = (i: number, d: -1 | 1) =>
    setRows((rs) => {
      const j = i + d
      if (j < 0 || j >= rs.length) return rs
      const n = [...rs]
      ;[n[i], n[j]] = [n[j], n[i]]
      return n
    })

  const addField = () => {
    const key = nextKey()
    setRows((rs) => [
      ...rs,
      { key, orig: null, origType: null, name: '', alias: '', dataType: 'text', nullable: true }
    ])
    setOpen(key)
  }
  const register = (names: string[]) => {
    setRows((rs) => [
      ...rs,
      ...names.map((n) => {
        const t = inferType(schema?.stats[n]?.types)
        return {
          key: nextKey(),
          orig: n,
          origType: null,
          name: n,
          alias: '',
          dataType: t,
          nullable: true
        } as Row
      })
    ])
  }

  const live = rows.filter((r) => !r.deleted)
  const registered = new Set(rows.map((r) => r.orig).filter(Boolean) as string[])
  const unregistered = (schema?.unregistered ?? []).filter((n) => !registered.has(n))

  // validation
  const problems = useMemo(() => {
    const out: Record<string, string> = {}
    const seen = new Map<string, string>()
    for (const r of live) {
      const lower = r.name.trim().toLowerCase()
      const changedName = r.orig === null || r.orig !== r.name
      if (!r.name.trim()) out[r.key] = tx('Nama wajib diisi', 'Name is required')
      else if (changedName && !NAME_RE.test(r.name))
        out[r.key] = tx(
          'Gunakan huruf, angka, dan _ (tidak diawali angka)',
          'Use letters, digits and _ (not starting with a digit)'
        )
      else if (seen.has(lower)) out[r.key] = tx('Nama sudah dipakai', 'Name already used')
      else if (
        r.domain?.type === 'coded' &&
        (!r.domain.values.length || r.domain.values.some((v) => String(v.code).trim() === ''))
      )
        out[r.key] = tx('Setiap pilihan butuh kode', 'Every option needs a code')
      else if (
        r.domain?.type === 'range' &&
        r.domain.min != null &&
        r.domain.max != null &&
        r.domain.min > r.domain.max
      )
        out[r.key] = tx('Minimum harus ≤ maksimum', 'Minimum must be ≤ maximum')
      seen.set(lower, r.key)
    }
    return out
  }, [live])

  const original = useMemo(() => (schema ? toRows(schema) : []), [schema])
  const renames = rows
    .filter((r) => !r.deleted && r.orig && r.orig !== r.name)
    .map((r) => ({ from: r.orig!, to: r.name.trim() }))
  const drops = rows.filter((r) => r.deleted && r.orig).map((r) => r.orig!)
  const retypes = live.filter((r) => r.origType && r.origType !== r.dataType)
  const dirty =
    drops.length > 0 ||
    renames.length > 0 ||
    live.length !== original.length ||
    live.some((r, i) => !original[i] || r.orig !== original[i].orig || !sameField(r, original[i]))

  const save = async () => {
    if (Object.keys(problems).length) {
      setOpen(Object.keys(problems)[0])
      return
    }
    const lines: string[] = []
    if (drops.length)
      lines.push(
        tx(
          'Hapus kolom (nilainya ikut terhapus): {f}',
          'Delete fields (their values are removed): {f}',
          { f: drops.join(', ') }
        )
      )
    if (renames.length)
      lines.push(
        tx('Ganti nama: {f}', 'Rename: {f}', {
          f: renames.map((r) => `${r.from} → ${r.to}`).join(', ')
        })
      )
    if (retypes.length)
      lines.push(
        tx('Ubah tipe (nilai dikonversi): {f}', 'Change type (values are converted): {f}', {
          f: retypes
            .map((r) => `${r.name}: ${typeLabel(r.origType!)} → ${typeLabel(r.dataType)}`)
            .join(', ')
        })
      )
    if (lines.length) {
      const ok = await confirmDialog({
        title: tx('Terapkan perubahan skema?', 'Apply schema changes?'),
        message:
          lines.join('\n') +
          '\n\n' +
          tx(
            'Data yang tersimpan ikut diubah. Peta, aplikasi, atau label yang memakai nama kolom lama perlu disesuaikan.',
            'Stored data is changed too. Maps, apps or labels that use the old field names need updating.'
          ),
        confirmLabel: tx('Terapkan', 'Apply'),
        danger: drops.length > 0
      })
      if (!ok) return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const fields: SchemaField[] = live.map(
        ({ name, alias, dataType, nullable, description, defaultValue, domain }) => {
          const f: SchemaField = {
            name: name.trim(),
            alias: alias?.trim() || '',
            dataType,
            nullable: nullable !== false
          }
          if (description?.trim()) f.description = description.trim()
          if (defaultValue !== undefined && defaultValue !== null && defaultValue !== '')
            f.defaultValue = defaultValue
          if (domain) f.domain = domain
          return f
        }
      )
      const s = await saveSchema(assetId, { fields, renames, drops })
      setSchema(s)
      setRows(toRows(s))
      setOpen(null)
      setNotice(tx('Skema disimpan.', 'Schema saved.'))
      onSaved?.()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!schema)
    return error ? (
      <div className="gh-alert err">{error}</div>
    ) : (
      <p className="gh-muted">{tx('Memuat skema…', 'Loading schema…')}</p>
    )

  const fmt = (n: number) => n.toLocaleString(getLocale())

  return (
    <div className="sc">
      <div className="sc-summary">
        <span>
          {tx('{n} fitur', '{n} features', { n: fmt(schema.feature_count) })}
          {schema.geometry_type ? ` · ${schema.geometry_type}` : ''} ·{' '}
          {tx('{n} kolom', '{n} fields', { n: live.length })}
        </span>
        <button className="gh-btn ghost small" onClick={addField}>
          <Plus size={14} strokeWidth={1.75} /> {tx('Tambah kolom', 'Add field')}
        </button>
      </div>

      {unregistered.length > 0 && (
        <div className="gh-alert sc-unreg">
          <AlertTriangle size={15} strokeWidth={1.75} />
          <span>
            {tx(
              '{n} properti ada di data tapi belum terdaftar di skema:',
              '{n} properties exist in the data but are not in the schema:',
              { n: unregistered.length }
            )}{' '}
            <code>{unregistered.join(', ')}</code>
          </span>
          <button className="gh-btn ghost small" onClick={() => register(unregistered)}>
            {tx('Daftarkan semua', 'Register all')}
          </button>
        </div>
      )}

      <div className="sc-table" role="table">
        <div className="sc-tr sc-th" role="row">
          <span />
          <span>{tx('Nama kolom', 'Field name')}</span>
          <span>{tx('Alias', 'Alias')}</span>
          <span>{tx('Tipe', 'Type')}</span>
          <span>{tx('Terisi', 'Filled')}</span>
          <span />
        </div>
        {rows.map((r, i) => {
          const st = r.orig ? schema.stats[r.orig] : undefined
          const expanded = open === r.key
          const locked = r.orig ? schema.filtered_by[r.orig] : undefined
          const err = problems[r.key]
          return (
            <div
              key={r.key}
              className={`sc-row ${r.deleted ? 'deleted' : ''} ${expanded ? 'open' : ''} ${err ? 'invalid' : ''}`}
            >
              <div className="sc-tr" role="row">
                <button
                  className="ui-icon-btn sm"
                  onClick={() => setOpen(expanded ? null : r.key)}
                  aria-label={tx('Detail kolom', 'Field details')}
                  disabled={r.deleted}
                >
                  {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </button>
                <span className="sc-name">
                  <code>{r.name || tx('(tanpa nama)', '(unnamed)')}</code>
                  {r.orig === null && <em className="sc-tag new">{tx('baru', 'new')}</em>}
                  {r.orig && r.orig !== r.name && (
                    <em className="sc-tag">{tx('dari {o}', 'was {o}', { o: r.orig })}</em>
                  )}
                  {r.nullable === false && (
                    <em className="sc-tag req">{tx('wajib', 'required')}</em>
                  )}
                  {r.domain && (
                    <em className="sc-tag">
                      {r.domain.type === 'coded'
                        ? tx('pilihan', 'pick-list')
                        : tx('rentang', 'range')}
                    </em>
                  )}
                </span>
                <span className="sc-alias">{r.alias || '—'}</span>
                <span>
                  {typeLabel(r.dataType)}
                  {r.origType && r.origType !== r.dataType && (
                    <em className="sc-tag warn">{tx('dikonversi', 'converted')}</em>
                  )}
                </span>
                <span
                  className="sc-fill"
                  title={
                    st ? tx('{d} nilai unik', '{d} distinct values', { d: st.distinct }) : undefined
                  }
                >
                  {st ? `${fmt(st.non_null)}/${fmt(schema.feature_count)}` : '—'}
                </span>
                <span className="sc-actions">
                  <button
                    className="ui-icon-btn sm"
                    onClick={() => move(i, -1)}
                    disabled={i === 0}
                    aria-label={tx('Naik', 'Up')}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    className="ui-icon-btn sm"
                    onClick={() => move(i, 1)}
                    disabled={i === rows.length - 1}
                    aria-label={tx('Turun', 'Down')}
                  >
                    <ArrowDown size={14} />
                  </button>
                  {r.deleted ? (
                    <button
                      className="ui-icon-btn sm"
                      onClick={() => set(r.key, { deleted: false })}
                      title={tx('Batalkan hapus', 'Undo delete')}
                    >
                      <RotateCcw size={14} />
                    </button>
                  ) : locked ? (
                    <span
                      className="ui-icon-btn sm sc-locked"
                      title={tx(
                        'Dipakai filter baris kebijakan: {p}',
                        'Used by the row filter of policy: {p}',
                        { p: locked.join(', ') }
                      )}
                    >
                      <Lock size={14} />
                    </span>
                  ) : (
                    <button
                      className="ui-icon-btn sm danger"
                      onClick={() =>
                        r.orig
                          ? set(r.key, { deleted: true })
                          : setRows((rs) => rs.filter((x) => x.key !== r.key))
                      }
                      title={tx('Hapus kolom', 'Delete field')}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </span>
              </div>
              {err && !r.deleted && <div className="sc-err">{err}</div>}
              {expanded && !r.deleted && (
                <div className="sc-edit">
                  <div className="sc-grid">
                    <label>
                      <span>{tx('Nama kolom', 'Field name')}</span>
                      <input
                        className="input"
                        value={r.name}
                        maxLength={64}
                        onChange={(e) => set(r.key, { name: e.target.value })}
                        spellCheck={false}
                      />
                      {r.orig && r.orig !== r.name && (
                        <small>
                          {tx('Data lama ikut diganti namanya.', 'Existing data is renamed too.')}
                        </small>
                      )}
                    </label>
                    <label>
                      <span>{tx('Alias (nama tampilan)', 'Alias (display name)')}</span>
                      <input
                        className="input"
                        value={r.alias ?? ''}
                        maxLength={120}
                        onChange={(e) => set(r.key, { alias: e.target.value })}
                      />
                    </label>
                    <label>
                      <span>{tx('Tipe data', 'Data type')}</span>
                      <select
                        className="input"
                        value={r.dataType}
                        onChange={(e) =>
                          set(r.key, {
                            dataType: e.target.value as FieldDataType,
                            domain:
                              r.domain?.type === 'range' &&
                              !['integer', 'decimal'].includes(e.target.value)
                                ? undefined
                                : r.domain
                          })
                        }
                      >
                        {TYPES.map((t) => (
                          <option key={t} value={t}>
                            {typeLabel(t)}
                          </option>
                        ))}
                      </select>
                      {r.origType && r.origType !== r.dataType && (
                        <small className="warn">
                          {tx(
                            'Nilai yang ada dikonversi; ditolak bila ada nilai yang tidak cocok.',
                            'Existing values are converted; refused if some values do not fit.'
                          )}
                        </small>
                      )}
                    </label>
                    <label>
                      <span>{tx('Nilai bawaan (fitur baru)', 'Default value (new features)')}</span>
                      {r.dataType === 'boolean' ? (
                        <select
                          className="input"
                          value={
                            r.defaultValue === true
                              ? 'true'
                              : r.defaultValue === false
                                ? 'false'
                                : ''
                          }
                          onChange={(e) =>
                            set(r.key, {
                              defaultValue: e.target.value === '' ? null : e.target.value === 'true'
                            })
                          }
                        >
                          <option value="">—</option>
                          <option value="true">{tx('Ya', 'Yes')}</option>
                          <option value="false">{tx('Tidak', 'No')}</option>
                        </select>
                      ) : (
                        <input
                          className="input"
                          type={
                            r.dataType === 'integer' || r.dataType === 'decimal'
                              ? 'number'
                              : r.dataType === 'date'
                                ? 'date'
                                : 'text'
                          }
                          step="any"
                          value={
                            r.defaultValue === null || r.defaultValue === undefined
                              ? ''
                              : String(r.defaultValue)
                          }
                          onChange={(e) =>
                            set(r.key, {
                              defaultValue:
                                e.target.value === ''
                                  ? null
                                  : r.dataType === 'integer' || r.dataType === 'decimal'
                                    ? Number(e.target.value)
                                    : e.target.value
                            })
                          }
                        />
                      )}
                    </label>
                  </div>
                  <label className="sc-full">
                    <span>{tx('Deskripsi', 'Description')}</span>
                    <textarea
                      className="input"
                      rows={2}
                      maxLength={1000}
                      value={r.description ?? ''}
                      onChange={(e) => set(r.key, { description: e.target.value })}
                    />
                  </label>
                  <label className="sc-check">
                    <input
                      type="checkbox"
                      checked={r.nullable === false}
                      onChange={(e) => set(r.key, { nullable: !e.target.checked })}
                    />
                    {tx('Wajib diisi', 'Required')}
                    <small>
                      {tx(
                        'Ditolak bila masih ada fitur yang kosong.',
                        'Refused while features still have no value.'
                      )}
                    </small>
                  </label>
                  <div className="sc-full">
                    <span className="sc-label">{tx('Nilai yang diizinkan', 'Allowed values')}</span>
                    <DomainEditor
                      row={r}
                      sample={st?.sample}
                      onChange={(domain) => set(r.key, { domain })}
                    />
                  </div>
                  {st && st.sample.length > 0 && (
                    <div className="sc-sample">
                      {tx('Contoh nilai:', 'Sample values:')}{' '}
                      {st.sample.slice(0, 5).map((v, k) => (
                        <code key={k}>{typeof v === 'string' ? v : JSON.stringify(v)}</code>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
        {!rows.length && (
          <p className="gh-muted sc-empty">
            {tx(
              'Belum ada kolom. Tambahkan kolom atau daftarkan properti dari data.',
              'No fields yet. Add a field or register properties from the data.'
            )}
          </p>
        )}
      </div>

      {error && <div className="gh-alert err">{error}</div>}
      {notice && <div className="gh-alert">{notice}</div>}

      <div className="dialog-actions">
        <button
          className="gh-btn ghost"
          disabled={!dirty || busy}
          onClick={() => (setRows(toRows(schema)), setOpen(null), setError(null))}
        >
          {tx('Batalkan perubahan', 'Discard changes')}
        </button>
        <button className="gh-btn" disabled={!dirty || busy} onClick={() => void save()}>
          {busy ? tx('Menyimpan…', 'Saving…') : tx('Simpan skema', 'Save schema')}
        </button>
      </div>
    </div>
  )
}
