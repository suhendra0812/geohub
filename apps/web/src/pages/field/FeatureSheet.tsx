import { Pencil, X } from 'lucide-react'
import { PopupBody } from '../../components/FeaturePopup'
import type { DatasetMeta } from '../../field/db'
import { layerFeatures, layerFields, layerPopup, renderTemplate } from '../../lib/layerView'
import type { LayerItem } from '../../types/map'
import { tx } from '../../i18n'
import { RelatedSection } from './FeatureForm'

export interface Hit {
  layerId: string
  /** Index into the layer's features. */
  fid: number
  /** Feature id, for hosted datasets: indexes move when data changes. */
  featureId?: string
  coordinates: [number, number]
}

/** The pop-up title of a feature, as configured in Map Studio. */
export function hitTitle(layer: LayerItem, fid: number): string {
  const vf = layerFeatures(layer).all[fid]
  if (!vf) return layer.name
  return renderTemplate(layerPopup(layer).title, vf.props, layerFields(layer)).trim() || layer.name
}

/** Several features under the finger: choose one. */
export function PickSheet({
  hits,
  layers,
  onPick,
  onClose
}: {
  hits: Hit[]
  layers: LayerItem[]
  onPick: (h: Hit) => void
  onClose: () => void
}) {
  return (
    <div className="field-sheet">
      <div className="field-sheet-head">
        <strong>{tx('{n} fitur di sini', '{n} features here', { n: hits.length })}</strong>
        <button
          className="field-btn ghost small icon"
          onClick={onClose}
          title={tx('Tutup', 'Close')}
        >
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>
      <div className="field-form field-picks">
        {hits.map((h) => {
          const layer = layers.find((l) => l.id === h.layerId)
          if (!layer) return null
          return (
            <button key={h.layerId + h.fid} className="field-related-row" onClick={() => onPick(h)}>
              <span>{hitTitle(layer, h.fid)}</span>
              <span className="muted small">{layer.name}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** A feature with the pop-up content of the map, its related records, and Edit when allowed. */
export function FeatureSheet({
  hit,
  layer,
  dataset,
  canEdit,
  onEdit,
  onClose
}: {
  hit: Hit
  layer: LayerItem
  dataset?: DatasetMeta
  canEdit: boolean
  onEdit: () => void
  onClose: () => void
}) {
  const vf = layerFeatures(layer).all[hit.fid]
  if (!vf) return null
  return (
    <div className="field-sheet">
      <div className="field-sheet-head">
        <span className="muted small">{layer.name}</span>
        <button
          className="field-btn ghost small icon"
          onClick={onClose}
          title={tx('Tutup', 'Close')}
        >
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>
      <div className="field-form">
        <PopupBody layer={layer} props={vf.props} coordinates={hit.coordinates} />
        {hit.featureId &&
          (dataset?.relations ?? []).map((r) => (
            <RelatedSection
              key={r.id + hit.featureId}
              relation={r}
              parentId={hit.featureId!}
              readOnly={!canEdit}
            />
          ))}
      </div>
      {canEdit && (
        <div className="field-sheet-foot">
          <button className="field-btn" onClick={onEdit}>
            <Pencil size={15} strokeWidth={1.75} /> Edit
          </button>
        </div>
      )}
    </div>
  )
}
