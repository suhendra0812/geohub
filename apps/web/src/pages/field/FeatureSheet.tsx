import { Copy, Navigation, Pencil } from 'lucide-react'
import { LayerSymbol } from '../../components/LayerLegend'
import { PopupBody } from '../../components/FeaturePopup'
import type { DatasetMeta } from '../../field/db'
import { describeGeometry } from '../../lib/geometryEdit'
import { layerFeatures, layerFields, layerPopup, renderTemplate } from '../../lib/layerView'
import type { LayerItem } from '../../types/map'
import { tx } from '../../i18n'
import { RelatedSection } from './FeatureForm'
import { FieldSheet } from './FieldSheet'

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
    <FieldSheet
      title={<strong>{tx('{n} fitur di sini', '{n} features here', { n: hits.length })}</strong>}
      onClose={onClose}
    >
      <div className="field-picks">
        {hits.map((h) => {
          const layer = layers.find((l) => l.id === h.layerId)
          if (!layer) return null
          return (
            <button key={h.layerId + h.fid} className="field-pick" onClick={() => onPick(h)}>
              <LayerSymbol layer={layer} />
              <span className="grow">
                {hitTitle(layer, h.fid)}
                <small className="muted">{layer.name}</small>
              </span>
            </button>
          )
        })}
      </div>
    </FieldSheet>
  )
}

/** A feature with the pop-up content of the map, its related records, and what can be done with it. */
export function FeatureSheet({
  hit,
  layer,
  dataset,
  canEdit,
  onEdit,
  onCopy,
  onCover,
  onClose
}: {
  hit: Hit
  layer: LayerItem
  dataset?: DatasetMeta
  canEdit: boolean
  onEdit: () => void
  onCopy: () => void
  onCover: (box: DOMRect) => void
  onClose: () => void
}) {
  const vf = layerFeatures(layer).all[hit.fid]
  if (!vf) return null
  const measured = vf.feature.geometry && describeGeometry(vf.feature.geometry)
  return (
    <FieldSheet
      title={<span className="muted">{layer.name}</span>}
      onClose={onClose}
      onCover={onCover}
      footer={
        <>
          <a
            className="field-btn ghost"
            href={`https://www.google.com/maps/dir/?api=1&destination=${hit.coordinates[1]},${hit.coordinates[0]}`}
            target="_blank"
            rel="noreferrer"
          >
            <Navigation size={16} strokeWidth={1.75} /> {tx('Rute', 'Directions')}
          </a>
          {canEdit && (
            <>
              <button className="field-btn ghost" onClick={onCopy}>
                <Copy size={16} strokeWidth={1.75} /> {tx('Salin', 'Copy')}
              </button>
              <button className="field-btn" onClick={onEdit}>
                <Pencil size={16} strokeWidth={1.75} /> {tx('Ubah', 'Edit')}
              </button>
            </>
          )}
        </>
      }
    >
      <PopupBody layer={layer} props={vf.props} coordinates={hit.coordinates} />
      {measured && (
        <div className="field-geometry">
          <div className="field-geometry-value">
            <span>{measured.label}</span>
            <strong>{measured.value}</strong>
          </div>
        </div>
      )}
      {hit.featureId &&
        (dataset?.relations ?? []).map((r) => (
          <RelatedSection
            key={r.id + hit.featureId}
            relation={r}
            parentId={hit.featureId!}
            readOnly={!canEdit}
          />
        ))}
    </FieldSheet>
  )
}
