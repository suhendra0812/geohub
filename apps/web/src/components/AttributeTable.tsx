import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  Download,
  Filter,
  Pencil,
  Trash2,
  X,
  ZoomIn
} from 'lucide-react'
import { LayerItem } from '../types/map'
import {
  filterActive,
  formatValue,
  layerFeatures,
  layerFields,
  type ViewFeature
} from '../lib/layerView'
import { getLocale, tx } from '../i18n'
import { confirmDialog } from './dialogs'

function isLayerEditable(layer: LayerItem | undefined): boolean {
  return (
    !!layer &&
    layer.itemType === 'vector' &&
    !layer.isLive &&
    !!layer.data &&
    Array.isArray(layer.data.features)
  )
}

interface AttributeTableProps {
  layer: LayerItem
  height: number
  onResize: (h: number) => void
  /** Only the header is shown. */
  collapsed?: boolean
  onCollapse?: (collapsed: boolean) => void
  selectedFid: number | null
  onSelectFeature: (fid: number) => void
  onZoomToFeature: (feature: GeoJSON.Feature) => void
  onUpdateFeature: (layerId: string, index: number, feature: GeoJSON.Feature) => void
  onDeleteFeature: (layerId: string, index: number) => void
  onOpenFilter: () => void
  onClose: () => void
}

interface EditorState {
  index: number
  values: Record<string, unknown>
}

const PAGE_SIZES = [25, 50, 100]

/** Attribute table at the bottom of the map for one layer (opened from the layer list). */
export const AttributeTable: React.FC<AttributeTableProps> = ({
  layer,
  height,
  onResize,
  collapsed,
  onCollapse,
  selectedFid,
  onSelectFeature,
  onZoomToFeature,
  onUpdateFeature,
  onDeleteFeature,
  onOpenFilter,
  onClose
}) => {
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<{ col: string; asc: boolean } | null>(null)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [onlyFiltered, setOnlyFiltered] = useState(true)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const dragRef = useRef<{ y: number; h: number } | null>(null)

  const fields = layerFields(layer)
  const columns = fields.filter((f) => f.visible)
  const { all, shown } = layerFeatures(layer)
  const hasFilter = filterActive(layer.filter)
  const base = hasFilter && onlyFiltered ? shown : all
  const canEdit = isLayerEditable(layer)
  const schema = layer.schema ?? []

  useEffect(() => {
    setPage(1)
    setEditor(null)
    setSort(null)
    setSearch('')
  }, [layer.id])

  const rows = useMemo(() => {
    let list: ViewFeature[] = base
    const q = search.trim().toLowerCase()
    if (q)
      list = list.filter((vf) =>
        columns.some(
          (c) =>
            String(vf.props[c.name] ?? '')
              .toLowerCase()
              .includes(q) || formatValue(vf.props[c.name], c).toLowerCase().includes(q)
        )
      )
    if (sort) {
      const type = fields.find((f) => f.name === sort.col)?.type
      list = [...list].sort((a, b) => {
        const va = a.props[sort.col]
        const vb = b.props[sort.col]
        const ea = va === null || va === undefined || va === ''
        const eb = vb === null || vb === undefined || vb === ''
        if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1
        const d =
          type === 'number'
            ? Number(va) - Number(vb)
            : String(va).localeCompare(String(vb), getLocale(), { numeric: true })
        return sort.asc ? d : -d
      })
    }
    return list
  }, [base, search, sort, columns, fields])

  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  useEffect(() => {
    if (page > pages) setPage(pages)
  }, [page, pages])
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize)

  // Jump to the page of a feature selected on the map.
  useEffect(() => {
    if (selectedFid === null) return
    const idx = rows.findIndex((r) => r.index === selectedFid)
    if (idx >= 0) setPage(Math.floor(idx / pageSize) + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFid])

  const toggleSort = (col: string) =>
    setSort((s) => (s?.col === col ? (s.asc ? { col, asc: false } : null) : { col, asc: true }))

  const exportCsv = () => {
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`
    const header = columns.map((c) => esc(c.alias)).join(',')
    const body = rows.map((r) =>
      columns
        .map((c) =>
          esc(
            r.props[c.name] === null || r.props[c.name] === undefined ? '' : String(r.props[c.name])
          )
        )
        .join(',')
    )
    const blob = new Blob(['﻿' + [header, ...body].join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${layer.name.replace(/\s+/g, '_')}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  // Editable = source fields only (calculated fields are derived).
  const editable = fields.filter((f) => !f.computed)
  const openEdit = (vf: ViewFeature) => {
    const values: Record<string, unknown> = {}
    editable.forEach((f) => (values[f.name] = vf.feature.properties?.[f.name] ?? ''))
    setEditor({ index: vf.index, values })
  }
  const saveEdit = () => {
    if (!editor) return
    const current = layer.data?.features[editor.index]
    if (!current) return setEditor(null)
    const props: Record<string, unknown> = {}
    editable.forEach((f) => {
      const raw = editor.values[f.name]
      const s = schema.find((x) => x.name === f.name)
      if (typeof raw !== 'string') return void (props[f.name] = raw)
      const t = raw.trim()
      if (t === '')
        return void (props[f.name] = s?.nullable === false && f.type === 'number' ? 0 : null)
      if (f.type === 'number')
        props[f.name] =
          s?.dataType === 'integer' ? parseInt(t, 10) : parseFloat(t.replace(',', '.'))
      else if (f.type === 'boolean') props[f.name] = /^(true|1|ya|y)$/i.test(t)
      else props[f.name] = t
    })
    onUpdateFeature(layer.id, editor.index, {
      ...current,
      properties: { ...current.properties, ...props }
    })
    setEditor(null)
  }
  const remove = async (vf: ViewFeature) => {
    const label = String(vf.props[columns[0]?.name] ?? tx('fitur ini', 'this feature'))
    const ok = await confirmDialog({
      title: tx('Hapus “{f}”?', 'Delete “{f}”?', { f: label }),
      message: tx('Fitur dihapus dari layer {l}.', 'The feature is removed from layer {l}.', {
        l: layer.name
      }),
      confirmLabel: tx('Hapus', 'Delete'),
      danger: true
    })
    if (ok) onDeleteFeature(layer.id, vf.index)
  }

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault()
    dragRef.current = { y: e.clientY, h: height }
    const move = (ev: PointerEvent) => {
      if (!dragRef.current) return
      const max = Math.floor(window.innerHeight * 0.75)
      onResize(Math.min(max, Math.max(160, dragRef.current.h + (dragRef.current.y - ev.clientY))))
    }
    const up = () => {
      dragRef.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <section
      className={`at-dock ${collapsed ? 'collapsed' : ''}`}
      style={{ height: collapsed ? undefined : height }}
      aria-label={tx('Tabel atribut {l}', 'Attribute table {l}', { l: layer.name })}
    >
      {!collapsed && (
        <div
          className="at-grip"
          onPointerDown={startResize}
          title={tx('Seret untuk mengubah tinggi', 'Drag to resize')}
        />
      )}
      <header className="at-head">
        <div className="at-title">
          <strong>{layer.name}</strong>
          <span className="at-count">
            {tx('{n} dari {t} fitur', '{n} of {t} features', {
              n: rows.length.toLocaleString(getLocale()),
              t: all.length.toLocaleString(getLocale())
            })}
          </span>
        </div>
        <div className="at-tools">
          {hasFilter && (
            <label
              className="at-chk"
              title={tx(
                'Hanya fitur yang lolos filter layer',
                'Only features that pass the layer filter'
              )}
            >
              <input
                type="checkbox"
                checked={onlyFiltered}
                onChange={(e) => setOnlyFiltered(e.target.checked)}
              />
              {tx('Sesuai filter', 'Filtered only')}
            </label>
          )}
          <button
            className={`lp-icon ${hasFilter ? 'on' : ''}`}
            onClick={onOpenFilter}
            title={tx('Atur filter layer', 'Set layer filter')}
          >
            <Filter size={15} strokeWidth={1.75} />
          </button>
          <input
            className="lp-input at-search"
            placeholder={tx('Cari…', 'Search…')}
            value={search}
            onChange={(e) => (setSearch(e.target.value), setPage(1))}
          />
          <button
            className="lp-icon"
            onClick={exportCsv}
            title={tx('Ekspor CSV (hasil saat ini)', 'Export CSV (current results)')}
          >
            <Download size={15} strokeWidth={1.75} />
          </button>
          {onCollapse && (
            <button
              className="lp-icon"
              onClick={() => onCollapse(!collapsed)}
              aria-expanded={!collapsed}
              title={
                collapsed ? tx('Buka tabel', 'Expand table') : tx('Ciutkan tabel', 'Collapse table')
              }
              aria-label={
                collapsed ? tx('Buka tabel', 'Expand table') : tx('Ciutkan tabel', 'Collapse table')
              }
            >
              {collapsed ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
          )}
          <button
            className="lp-icon"
            onClick={onClose}
            aria-label={tx('Tutup tabel', 'Close table')}
          >
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="at-scroll">
        {!columns.length ? (
          <div className="at-empty">
            {tx(
              'Layer ini tidak punya atribut yang ditampilkan.',
              'This layer has no displayed attributes.'
            )}
          </div>
        ) : (
          <table className="at-table">
            <thead>
              <tr>
                <th className="at-act" />
                {columns.map((c) => (
                  <th
                    key={c.name}
                    onClick={() => toggleSort(c.name)}
                    className={c.type === 'number' ? 'num' : ''}
                    title={c.alias !== c.name ? c.name : undefined}
                  >
                    <span>
                      {c.alias}
                      {c.computed && <em> ƒx</em>}
                    </span>
                    {sort?.col === c.name ? (
                      sort.asc ? (
                        <ChevronUp size={12} />
                      ) : (
                        <ChevronDown size={12} />
                      )
                    ) : (
                      <ChevronsUpDown size={12} className="dim" />
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((vf) => (
                <tr
                  key={vf.index}
                  className={selectedFid === vf.index ? 'sel' : ''}
                  onClick={() => onSelectFeature(vf.index)}
                >
                  <td className="at-act" onClick={(e) => e.stopPropagation()}>
                    <button
                      className="lp-icon"
                      onClick={() => onZoomToFeature(vf.feature)}
                      title={tx('Zoom ke fitur', 'Zoom to feature')}
                    >
                      <ZoomIn size={14} strokeWidth={1.75} />
                    </button>
                    {canEdit && (
                      <>
                        <button
                          className="lp-icon"
                          onClick={() => openEdit(vf)}
                          title={tx('Ubah atribut', 'Edit attributes')}
                        >
                          <Pencil size={13} strokeWidth={1.75} />
                        </button>
                        <button
                          className="lp-icon danger"
                          onClick={() => void remove(vf)}
                          title={tx('Hapus fitur', 'Delete feature')}
                        >
                          <Trash2 size={13} strokeWidth={1.75} />
                        </button>
                      </>
                    )}
                  </td>
                  {columns.map((c) => {
                    const s = formatValue(vf.props[c.name], c)
                    return (
                      <td key={c.name} className={c.type === 'number' ? 'num' : ''} title={s}>
                        {s}
                      </td>
                    )
                  })}
                </tr>
              ))}
              {!pageRows.length && (
                <tr>
                  <td colSpan={columns.length + 1} className="at-empty">
                    {tx('Tidak ada fitur yang cocok.', 'No matching features.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      <footer className="at-foot">
        <select
          className="lp-input at-size"
          value={pageSize}
          onChange={(e) => (setPageSize(Number(e.target.value)), setPage(1))}
          aria-label={tx('Baris per halaman', 'Rows per page')}
        >
          {PAGE_SIZES.map((n) => (
            <option key={n} value={n}>
              {tx('{n} / halaman', '{n} / page', { n })}
            </option>
          ))}
        </select>
        <span className="push" />
        <button
          className="lp-btn ghost small"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
        >
          {tx('Sebelumnya', 'Previous')}
        </button>
        <span className="at-page">
          {page} / {pages}
        </span>
        <button
          className="lp-btn ghost small"
          disabled={page >= pages}
          onClick={() => setPage(page + 1)}
        >
          {tx('Berikutnya', 'Next')}
        </button>
      </footer>

      {editor && (
        <div className="attr-editor-overlay" onClick={() => setEditor(null)}>
          <div className="attr-editor-modal" onClick={(e) => e.stopPropagation()}>
            <div className="attr-editor-header">
              <h4>{tx('Ubah atribut', 'Edit attributes')}</h4>
              <button
                className="lp-icon"
                onClick={() => setEditor(null)}
                aria-label={tx('Tutup', 'Close')}
              >
                <X size={16} />
              </button>
            </div>
            <div className="attr-editor-body">
              {editable.map((f) => (
                <label className="attr-editor-row" key={f.name}>
                  <span className="attr-editor-label">{f.alias}</span>
                  <input
                    type={
                      f.type === 'number'
                        ? 'number'
                        : f.type === 'date' &&
                            /^\d{4}-\d{2}-\d{2}$/.test(String(editor.values[f.name] ?? ''))
                          ? 'date'
                          : 'text'
                    }
                    step="any"
                    value={String(editor.values[f.name] ?? '')}
                    placeholder={f.type === 'boolean' ? 'true / false' : ''}
                    onChange={(e) =>
                      setEditor((p) =>
                        p ? { ...p, values: { ...p.values, [f.name]: e.target.value } } : p
                      )
                    }
                  />
                </label>
              ))}
            </div>
            <div className="attr-editor-footer">
              <button className="attr-editor-btn cancel" onClick={() => setEditor(null)}>
                {tx('Batal', 'Cancel')}
              </button>
              <button className="attr-editor-btn save" onClick={saveEdit}>
                {tx('Simpan', 'Save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
