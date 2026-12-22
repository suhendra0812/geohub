import { LayerLegend, LayerSymbol } from '../../components/LayerLegend'
import type { LayerItem } from '../../types/map'
import { tx } from '../../i18n'
import { FieldSheet } from './FieldSheet'
import type { LayerState } from './useFieldLayers'

const NOTE: Record<Exclude<LayerState, 'ok'>, () => string> = {
  'online-only': () => tx('Hanya tampil saat online', 'Shown only when online'),
  pending: () => tx('Belum diunduh', 'Not downloaded yet'),
  'no-access': () => tx('Anda tidak punya akses ke datanya', 'You have no access to its data'),
  'too-large': () => tx('Terlalu besar untuk offline', 'Too large for offline')
}

/** Visibility of the layers. It is kept on this device, not in the map. */
export function LayersSheet({
  layers,
  state,
  canEdit,
  onToggle,
  onClose
}: {
  layers: LayerItem[]
  state: (l: LayerItem) => LayerState
  canEdit: (l: LayerItem) => boolean
  onToggle: (layerId: string, visible: boolean) => void
  onClose: () => void
}) {
  return (
    <FieldSheet title={<strong>{tx('Daftar layer', 'Layer list')}</strong>} onClose={onClose}>
      {layers.map((l) => {
        const s = state(l)
        return (
          <label key={l.id} className="check field-layer">
            <LayerSymbol layer={l} />
            <span className="grow">
              {l.name}
              <small className="muted">
                {s !== 'ok'
                  ? NOTE[s]()
                  : canEdit(l)
                    ? tx('Bisa diedit', 'Editable')
                    : tx('Hanya-baca', 'Read-only')}
              </small>
            </span>
            <input
              type="checkbox"
              className="field-switch"
              checked={l.visible}
              onChange={(e) => onToggle(l.id, e.target.checked)}
            />
          </label>
        )
      })}
    </FieldSheet>
  )
}

/** What the symbols on the map mean, for the layers that are shown. */
export function LegendSheet({ layers, onClose }: { layers: LayerItem[]; onClose: () => void }) {
  const shown = layers.filter((l) => l.visible)
  return (
    <FieldSheet title={<strong>{tx('Legenda', 'Legend')}</strong>} onClose={onClose}>
      {shown.length === 0 && (
        <p className="muted">{tx('Tidak ada layer yang tampil.', 'No layers are shown.')}</p>
      )}
      {shown.map((l) => (
        <div key={l.id} className="field-legend">
          <div className="field-legend-name">
            <LayerSymbol layer={l} /> {l.name}
          </div>
          <LayerLegend layer={l} compact />
        </div>
      ))}
    </FieldSheet>
  )
}
