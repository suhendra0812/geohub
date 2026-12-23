import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Pencil,
  ExternalLink,
  Plus,
  Trash2
} from 'lucide-react'
import type {
  ExpressionField,
  FieldFormat,
  FieldFormatKind,
  FieldSetting,
  LayerItem
} from '../../types/map'
import {
  formatValue,
  layerFeatures,
  layerFields,
  usesSeparator,
  type FieldInfo
} from '../../lib/layerView'
import {
  FN_GROUPS,
  FUNCS,
  GEOMETRY_VARIABLES,
  compileExpression,
  validateExpression
} from '../../lib/layerExpr'
import { Row, Section, TemplateInput, Toggle, TypeBadge, TYPE_LABEL } from './controls'
import { tx } from '../../i18n'
import { fieldEditBlocked } from '../../lib/fieldLayers'
import { confirmDialog } from '../dialogs'

/* ------------------------------------------------------------------ */
/* Fields                                                              */
/* ------------------------------------------------------------------ */

const FORMATS: { value: FieldFormatKind; label: string; for: FieldInfo['type'][] }[] = [
  {
    value: 'auto',
    get label() {
      return tx('Otomatis', 'Automatic')
    },
    for: ['number', 'string', 'date', 'boolean']
  },
  {
    value: 'number',
    get label() {
      return tx('Angka', 'Number')
    },
    for: ['number']
  },
  {
    value: 'percent',
    get label() {
      return tx('Persen (×100)', 'Percent (×100)')
    },
    for: ['number']
  },
  {
    value: 'currency',
    get label() {
      return tx('Rupiah', 'Rupiah')
    },
    for: ['number']
  },
  {
    value: 'date',
    get label() {
      return tx('Tanggal', 'Date')
    },
    for: ['date', 'string', 'number']
  },
  {
    value: 'datetime',
    get label() {
      return tx('Tanggal & jam', 'Date & time')
    },
    for: ['date', 'string', 'number']
  },
  {
    value: 'text',
    get label() {
      return tx('Teks apa adanya', 'Plain text')
    },
    for: ['number', 'string', 'date', 'boolean']
  }
]

export function FieldsTab({
  layer,
  onChange
}: {
  layer: LayerItem
  onChange: (p: Partial<LayerItem>) => void
}) {
  const fields = layerFields(layer)
  const [open, setOpen] = useState<string | null>(null)
  const sample = layerFeatures(layer).shown.find(Boolean)

  const write = (list: FieldInfo[], patch?: { name: string; p: Partial<FieldSetting> }) => {
    const prev = new Map((layer.fields ?? []).map((f) => [f.name, f]))
    const next: FieldSetting[] = list.map((f) => {
      const base: FieldSetting = prev.get(f.name) ?? { name: f.name }
      return patch && patch.name === f.name ? { ...base, ...patch.p } : base
    })
    onChange({ fields: next })
  }
  const setField = (name: string, p: Partial<FieldSetting>) => write(fields, { name, p })
  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= fields.length) return
    const list = [...fields]
    ;[list[i], list[j]] = [list[j], list[i]]
    write(list)
  }

  if (!layer.data)
    return (
      <div className="lp-empty">
        {tx('Layer ini tidak punya atribut.', 'This layer has no attributes.')}
      </div>
    )
  if (!fields.length)
    return (
      <div className="lp-empty">
        {tx('Layer belum punya kolom.', 'This layer has no fields yet.')}
      </div>
    )

  return (
    <>
      <p className="lp-hint block">
        {tx(
          'Alias, urutan, format, dan visibilitas berlaku untuk pop-up, label, dan tabel atribut. Nama kolom asli tidak berubah.',
          "Alias, order, format and visibility apply to pop-ups, labels and the attribute table. Original field names don't change."
        )}
      </p>
      <div className="lp-fields">
        {fields.map((f, i) => {
          const set = (layer.fields ?? []).find((x) => x.name === f.name)
          const fmt: FieldFormat = set?.format ?? { kind: 'auto' }
          const expanded = open === f.name
          const setFmt = (p: Partial<FieldFormat>) => setField(f.name, { format: { ...fmt, ...p } })
          const numeric =
            ['number', 'percent', 'currency'].includes(fmt.kind) ||
            (fmt.kind === 'auto' && f.type === 'number')
          return (
            <div
              key={f.name}
              className={`lp-field ${f.visible ? '' : 'off'} ${expanded ? 'open' : ''}`}
            >
              <div className="lp-field-head">
                <button
                  type="button"
                  className="lp-icon"
                  onClick={() => setOpen(expanded ? null : f.name)}
                  aria-label={tx('Atur format', 'Set format')}
                >
                  {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                <TypeBadge type={f.type} computed={f.computed} />
                <div className="lp-field-names" onClick={() => setOpen(expanded ? null : f.name)}>
                  <strong>{f.alias}</strong>
                  {f.alias !== f.name && <code>{f.name}</code>}
                </div>
                <button
                  type="button"
                  className="lp-icon"
                  onClick={() => setField(f.name, { visible: !f.visible })}
                  title={f.visible ? tx('Sembunyikan', 'Hide') : tx('Tampilkan', 'Show')}
                >
                  {f.visible ? (
                    <Eye size={14} strokeWidth={1.75} />
                  ) : (
                    <EyeOff size={14} strokeWidth={1.75} />
                  )}
                </button>
                <button
                  type="button"
                  className="lp-icon"
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  aria-label={tx('Naik', 'Up')}
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  type="button"
                  className="lp-icon"
                  onClick={() => move(i, 1)}
                  disabled={i === fields.length - 1}
                  aria-label={tx('Turun', 'Down')}
                >
                  <ArrowDown size={13} />
                </button>
              </div>
              {expanded && (
                <div className="lp-field-body">
                  <Row label={tx('Nama tampilan (alias)', 'Display name (alias)')}>
                    <input
                      className="lp-input"
                      value={set?.alias ?? ''}
                      placeholder={f.alias}
                      onChange={(e) => setField(f.name, { alias: e.target.value || undefined })}
                    />
                  </Row>
                  <Row label={tx('Tipe', 'Type')}>
                    <span className="lp-static">
                      {TYPE_LABEL[f.type]}
                      {f.dataType ? ` · ${f.dataType}` : ''}
                      {f.computed ? ' · ekspresi' : ''}
                    </span>
                  </Row>
                  <Row label={tx('Format', 'Format')}>
                    <select
                      className="lp-input"
                      value={fmt.kind}
                      onChange={(e) => setFmt({ kind: e.target.value as FieldFormatKind })}
                    >
                      {FORMATS.filter((o) => o.for.includes(f.type)).map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </Row>
                  {numeric && (
                    <>
                      <Row label={tx('Desimal', 'Decimals')}>
                        <select
                          className="lp-input"
                          value={fmt.decimals ?? ''}
                          onChange={(e) =>
                            setFmt({
                              decimals: e.target.value === '' ? undefined : Number(e.target.value)
                            })
                          }
                        >
                          <option value="">{tx('Otomatis', 'Automatic')}</option>
                          {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </Row>
                      <Toggle
                        checked={usesSeparator(sample?.props[f.name], { ...f, format: fmt })}
                        onChange={(separator) => setFmt({ separator })}
                        label={tx('Pemisah ribuan', 'Thousands separator')}
                      />
                    </>
                  )}
                  <div className="lp-two">
                    <Row label={tx('Awalan', 'Prefix')}>
                      <input
                        className="lp-input"
                        value={fmt.prefix ?? ''}
                        onChange={(e) => setFmt({ prefix: e.target.value || undefined })}
                      />
                    </Row>
                    <Row label={tx('Akhiran', 'Suffix')}>
                      <input
                        className="lp-input"
                        value={fmt.suffix ?? ''}
                        placeholder={f.type === 'number' ? ' bar' : ''}
                        onChange={(e) => setFmt({ suffix: e.target.value || undefined })}
                      />
                    </Row>
                  </div>
                  {sample && (
                    <div className="lp-sample">
                      {tx('Contoh:', 'Example:')}{' '}
                      <strong>{formatValue(sample.props[f.name], { ...f, format: fmt })}</strong>
                      <span className="lp-muted">
                        {' '}
                        ({tx('asli', 'original')}: {String(sample.props[f.name] ?? '—')})
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Expressions (calculated fields)                                     */
/* ------------------------------------------------------------------ */

const slug = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, '_$1')
    .slice(0, 40)

const BLANK: ExpressionField = { name: '', alias: '', expression: '', type: 'number' }

function ExpressionEditor({
  layer,
  initial,
  onSave,
  onCancel
}: {
  layer: LayerItem
  initial: ExpressionField
  onSave: (e: ExpressionField) => void
  onCancel: () => void
}) {
  const [e, setE] = useState<ExpressionField>(initial)
  const editing = !!initial.name
  const fields = layerFields(layer).filter((f) => f.name !== initial.name)
  const names = fields.map((f) => f.name)
  const error = validateExpression(e.expression, names)
  const nameErr = !e.name
    ? tx('Nama kolom wajib diisi', 'Field name is required')
    : !editing && names.includes(e.name)
      ? tx('Nama kolom sudah dipakai', 'Field name is already used')
      : null
  const [grp, setGrp] = useState<string>('math')

  const preview = useMemo(() => {
    if (error) return []
    try {
      const fn = compileExpression(e.expression)
      return layerFeatures(layer)
        .all.slice(0, 5)
        .map((vf) => fn({ props: vf.props, geometry: vf.feature.geometry }))
    } catch {
      return []
    }
  }, [e.expression, error, layer])

  const insertFn = (name: string) => {
    const doc = FUNCS[name].doc
    setE({
      ...e,
      expression:
        e.expression +
        (e.expression && !/[\s(,]$/.test(e.expression) ? ' ' : '') +
        doc.replace(/\s—.*$/, '')
    })
  }

  return (
    <div className="lp-expr-editor">
      <div className="lp-two">
        <Row label={tx('Nama kolom', 'Field name')}>
          <input
            className="lp-input"
            value={e.name}
            disabled={editing}
            placeholder="luas_ha"
            onChange={(ev) => setE({ ...e, name: slug(ev.target.value) })}
          />
        </Row>
        <Row label={tx('Tipe hasil', 'Result type')}>
          <select
            className="lp-input"
            value={e.type}
            onChange={(ev) => setE({ ...e, type: ev.target.value as ExpressionField['type'] })}
          >
            <option value="number">{tx('Angka', 'Number')}</option>
            <option value="string">{tx('Teks', 'Text')}</option>
            <option value="boolean">{tx('Ya/Tidak', 'Yes/No')}</option>
          </select>
        </Row>
      </div>
      <Row label={tx('Alias', 'Alias')}>
        <input
          className="lp-input"
          value={e.alias}
          placeholder={tx('Luas (ha)', 'Area (ha)')}
          onChange={(ev) => setE({ ...e, alias: ev.target.value })}
        />
      </Row>
      <Row label={tx('Ekspresi', 'Expression')}>
        <TemplateInput
          multiline
          rows={4}
          value={e.expression}
          onChange={(expression) => setE({ ...e, expression })}
          fields={fields}
          wrap={(n) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : `$feature["${n}"]`)}
          placeholder="ROUND($area / 10000, 2)"
        />
      </Row>
      <div className="lp-fn">
        <div className="lp-fn-tabs">
          {FN_GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              className={grp === g.id ? 'on' : ''}
              onClick={() => setGrp(g.id)}
            >
              {g.label}
            </button>
          ))}
        </div>
        <div className="lp-fn-list">
          {grp === 'geometry'
            ? GEOMETRY_VARIABLES.map((v) => (
                <button
                  key={v.name}
                  type="button"
                  title={v.doc}
                  onClick={() => setE({ ...e, expression: e.expression + v.name })}
                >
                  {v.name}
                </button>
              ))
            : Object.entries(FUNCS)
                .filter(([, f]) => f.group === grp)
                .map(([n, f]) => (
                  <button key={n} type="button" title={f.doc} onClick={() => insertFn(n)}>
                    {n.toUpperCase()}
                  </button>
                ))}
        </div>
      </div>
      {e.expression && error && <div className="lp-error">{error}</div>}
      {!error && preview.length > 0 && (
        <div className="lp-sample">
          {tx('Hasil 5 fitur pertama:', 'Result for the first 5 features:')}{' '}
          {preview.map((v, i) => (
            <code key={i}>{v === null ? 'null' : String(v)}</code>
          ))}
        </div>
      )}
      <div className="lp-actions">
        <button type="button" className="lp-btn ghost" onClick={onCancel}>
          {tx('Batal', 'Cancel')}
        </button>
        <button
          type="button"
          className="lp-btn"
          disabled={!!error || !!nameErr}
          title={nameErr ?? error ?? ''}
          onClick={() => onSave({ ...e, alias: e.alias || e.name })}
        >
          {editing ? tx('Simpan', 'Save') : tx('Tambahkan kolom', 'Add field')}
        </button>
      </div>
      {nameErr && e.expression && <div className="lp-hint block">{nameErr}</div>}
    </div>
  )
}

export function ExpressionTab({
  layer,
  onChange
}: {
  layer: LayerItem
  onChange: (p: Partial<LayerItem>) => void
}) {
  const list = layer.expressions ?? []
  const [edit, setEdit] = useState<ExpressionField | null>(null)

  if (!layer.data)
    return (
      <div className="lp-empty">
        {tx(
          'Ekspresi hanya tersedia untuk layer vektor.',
          'Expressions are only available for vector layers.'
        )}
      </div>
    )

  const save = (e: ExpressionField) => {
    const exists = list.some((x) => x.name === e.name)
    onChange({ expressions: exists ? list.map((x) => (x.name === e.name ? e : x)) : [...list, e] })
    setEdit(null)
  }
  const remove = async (name: string) => {
    const ok = await confirmDialog({
      title: tx('Hapus kolom ekspresi “{n}”?', 'Delete expression field “{n}”?', { n: name }),
      message: tx(
        'Simbol, label, atau filter yang memakainya akan kosong.',
        'Symbols, labels or filters that use it will be empty.'
      ),
      confirmLabel: tx('Hapus', 'Delete'),
      danger: true
    })
    if (!ok) return
    onChange({ expressions: list.filter((x) => x.name !== name) })
  }

  return (
    <>
      <p className="lp-hint block">
        {tx(
          'Kolom ekspresi dihitung di peta untuk setiap fitur dan bisa dipakai di filter, simbol, pop-up, label, dan tabel. Data sumber tidak berubah.',
          'Expression fields are calculated on the map for each feature and can be used in filters, symbols, pop-ups, labels and the table. Source data is not changed.'
        )}
      </p>
      {edit ? (
        <ExpressionEditor
          layer={layer}
          initial={edit}
          onSave={save}
          onCancel={() => setEdit(null)}
        />
      ) : (
        <>
          <div className="lp-exprs">
            {list.map((e) => (
              <div key={e.name} className="lp-expr">
                <div className="lp-expr-head">
                  <TypeBadge type={e.type} computed />
                  <strong>{e.alias || e.name}</strong>
                  <code>{e.name}</code>
                  <span className="push" />
                  <button
                    type="button"
                    className="lp-icon"
                    onClick={() => setEdit(e)}
                    title={tx('Ubah', 'Edit')}
                  >
                    <Pencil size={13} strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    className="lp-icon danger"
                    onClick={() => void remove(e.name)}
                    title={tx('Hapus', 'Delete')}
                  >
                    <Trash2 size={13} strokeWidth={1.75} />
                  </button>
                </div>
                <pre>{e.expression}</pre>
              </div>
            ))}
            {!list.length && (
              <p className="lp-muted">
                {tx('Belum ada kolom ekspresi.', 'No expression fields yet.')}
              </p>
            )}
          </div>
          <button type="button" className="lp-btn ghost" onClick={() => setEdit(BLANK)}>
            <Plus size={14} strokeWidth={1.75} />{' '}
            {tx('Tambah kolom ekspresi', 'Add expression field')}
          </button>
          <Section title={tx('Contoh', 'Examples')}>
            <ul className="lp-examples">
              <li>
                <code>ROUND($area / 10000, 2)</code> {tx('luas dalam hektare', 'area in hectares')}
              </li>
              <li>
                <code>{"IIF(tekanan_bar >= 4, 'Baik', 'Rendah')"}</code>
              </li>
              <li>
                <code>{"CONCAT(UPPER(nama), ' – ', kecamatan)"}</code>
              </li>
              <li>
                <code>{"DATEDIFF(NOW(), tanggal_inspeksi, 'days')"}</code>
              </li>
            </ul>
          </Section>
        </>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Source                                                              */
/* ------------------------------------------------------------------ */

function sourceKind(layer: LayerItem): string {
  const service = layer.ogc?.serviceType ?? layer.serviceType
  if (service === 'WMTS' || service === 'XYZ' || service === 'TMS')
    return tx('Layanan Tile', 'Tile Service')
  if (service === 'WMS' || service === 'WFS') return tx('Layanan Eksternal', 'External Service')
  if (layer.itemType === 'raster') return 'Raster'
  if (layer.isLive) return tx('Feed langsung', 'Live feed')
  if (layer.id.startsWith('user-draw-')) return tx('Digambar di peta', 'Drawn on the map')
  return 'Dataset'
}

/** Where a layer comes from: its name, its type and a link to the asset's details page. */
export function SourceTab({
  layer,
  onChange
}: {
  layer: LayerItem
  onChange: (patch: Partial<LayerItem>) => void
}) {
  return (
    <>
      <dl className="lp-dl">
        <div>
          <dt>{tx('Nama layer', 'Layer name')}</dt>
          <dd>{layer.name}</dd>
        </div>
        <div>
          <dt>{tx('Jenis layer', 'Layer type')}</dt>
          <dd>{sourceKind(layer)}</dd>
        </div>
        {layer.assetId && (
          <div>
            <dt>{tx('Aset', 'Asset')}</dt>
            <dd>
              <a
                href={`/catalogue/item/${layer.assetId}`}
                target="_blank"
                rel="noreferrer"
                className="lp-link"
              >
                {tx('Buka detail aset', 'Open asset details')}{' '}
                <ExternalLink size={12} strokeWidth={1.75} />
              </a>
            </dd>
          </div>
        )}
      </dl>
      <FieldEditToggle key={layer.id} layer={layer} onChange={onChange} />
    </>
  )
}

/** Whether officers may edit this layer in GeoHub Field, or the reason they cannot. */
function FieldEditToggle({
  layer,
  onChange
}: {
  layer: LayerItem
  onChange: (patch: Partial<LayerItem>) => void
}) {
  // undefined = still checking
  const [blocked, setBlocked] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    void fieldEditBlocked(layer).then((r) => alive && setBlocked(r))
    return () => {
      alive = false
    }
    // Keyed by layer id: the source of a layer does not change while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <Section title="GeoHub Field">
      <Toggle
        checked={!!layer.fieldEditable && !blocked}
        disabled={blocked !== null}
        onChange={(v) => onChange({ fieldEditable: v || undefined })}
        label={tx('Bisa diedit di Field', 'Editable in Field')}
      />
      <span className="lp-hint block">
        {blocked ??
          tx(
            'Petugas tetap membutuhkan izin edit pada datasetnya.',
            'Officers still need edit permission on the dataset.'
          )}
      </span>
    </Section>
  )
}
