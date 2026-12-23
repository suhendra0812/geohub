import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Copy, Table2, X, ZoomIn } from 'lucide-react'
import type { LayerItem } from '../types/map'
import {
  formatValue,
  layerFeatures,
  layerFields,
  layerPopup,
  renderTemplate
} from '../lib/layerView'
import { Markdown } from './Markdown'
import { tx } from '../i18n'

export interface PopupHit {
  layerId: string
  /** index into layer.data.features */
  fid: number
  coordinates?: [number, number]
}

/** Pop-up content for one feature, following the layer's pop-up settings. */
export function PopupBody({
  layer,
  props,
  coordinates
}: {
  layer: LayerItem
  props: Record<string, unknown>
  coordinates?: [number, number]
}) {
  const popup = layerPopup(layer)
  const fields = layerFields(layer)
  const title = renderTemplate(popup.title, props, fields).trim()
  const list = popup.fields
    ? popup.fields
        .map((n) => fields.find((f) => f.name === n))
        .filter((f): f is NonNullable<typeof f> => !!f)
    : fields.filter((f) => f.visible)
  return (
    <>
      <div className="fp-title">{title || layer.name}</div>
      {popup.mode !== 'fields' && popup.text.trim() && (
        <div className="fp-text">
          <Markdown text={renderTemplate(popup.text, props, fields)} breaks />
        </div>
      )}
      {popup.mode !== 'text' && (
        <table className="fp-table">
          <tbody>
            {list.map((f) => (
              <tr key={f.name}>
                <th>{f.alias}</th>
                <td>{formatValue(props[f.name], f)}</td>
              </tr>
            ))}
            {!list.length && (
              <tr>
                <td className="fp-muted">
                  {tx('Tidak ada kolom yang ditampilkan.', 'No fields are displayed.')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      {popup.showCoords && coordinates && (
        <div className="fp-coords">
          {coordinates[1].toFixed(6)}, {coordinates[0].toFixed(6)}
        </div>
      )}
    </>
  )
}

export function FeaturePopup({
  hits,
  layers,
  onClose,
  onActive,
  onZoom,
  onOpenTable
}: {
  hits: PopupHit[]
  layers: LayerItem[]
  onClose: () => void
  onActive: (hit: PopupHit | null) => void
  onZoom: (feature: GeoJSON.Feature) => void
  onOpenTable: (layerId: string) => void
}) {
  const [i, setI] = useState(0)
  useEffect(() => setI(0), [hits])
  const hit = hits[Math.min(i, hits.length - 1)]
  useEffect(() => {
    onActive(hit ?? null)
  }, [hit, onActive])
  if (!hit) return null
  const layer = layers.find((l) => l.id === hit.layerId)
  const vf = layer ? layerFeatures(layer).all[hit.fid] : undefined
  if (!layer || !vf) return null

  const copy = () => {
    void navigator.clipboard?.writeText(JSON.stringify(vf.props, null, 2))
  }

  return (
    <div
      className="fp-card fp-floating"
      role="dialog"
      aria-label={tx('Pop-up fitur', 'Feature pop-up')}
    >
      <div className="fp-head">
        <span className="fp-layer" title={layer.name}>
          {layer.name}
        </span>
        {hits.length > 1 && (
          <span className="fp-nav">
            <button
              className="lp-icon"
              onClick={() => setI((i - 1 + hits.length) % hits.length)}
              aria-label={tx('Sebelumnya', 'Previous')}
            >
              <ChevronLeft size={15} />
            </button>
            {i + 1} / {hits.length}
            <button
              className="lp-icon"
              onClick={() => setI((i + 1) % hits.length)}
              aria-label={tx('Berikutnya', 'Next')}
            >
              <ChevronRight size={15} />
            </button>
          </span>
        )}
        <button className="lp-icon" onClick={onClose} aria-label={tx('Tutup', 'Close')}>
          <X size={15} />
        </button>
      </div>
      <div className="fp-body">
        <PopupBody layer={layer} props={vf.props} coordinates={hit.coordinates} />
      </div>
      <div className="fp-foot">
        <button className="lp-btn ghost small" onClick={() => onZoom(vf.feature)}>
          <ZoomIn size={14} strokeWidth={1.75} /> {tx('Zoom ke', 'Zoom to')}
        </button>
        <button className="lp-btn ghost small" onClick={() => onOpenTable(layer.id)}>
          <Table2 size={14} strokeWidth={1.75} /> {tx('Tabel', 'Table')}
        </button>
        <button
          className="lp-icon"
          onClick={copy}
          title={tx('Salin atribut (JSON)', 'Copy attributes (JSON)')}
        >
          <Copy size={14} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  )
}
