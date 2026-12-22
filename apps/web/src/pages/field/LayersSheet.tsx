import { X } from 'lucide-react'
import { LayerLegend, LayerSymbol } from '../../components/LayerLegend'
import type { LayerItem } from '../../types/map'
import { tx } from '../../i18n'
import type { LayerState } from './useFieldLayers'

const NOTE: Record<Exclude<LayerState, 'ok'>, () => string> = {
  'online-only': () => tx('Hanya tampil saat online', 'Shown only when online'),
  pending: () => tx('Belum diunduh', 'Not downloaded yet'),
  'no-access': () => tx('Anda tidak punya akses ke datanya', 'You have no access to its data'),
  'too-large': () => tx('Terlalu besar untuk offline', 'Too large for offline')
}

/** Legend and visibility of the layers. Visibility is kept on this device, not in the map. */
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
    <div className="field-sheet">
      <div className="field-sheet-head">
        <strong>{tx('Layer', 'Layers')}</strong>
        <button
          className="field-btn ghost small icon"
          onClick={onClose}
          title={tx('Tutup', 'Close')}
        >
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>
      <div className="field-form">
        {layers.map((l) => {
          const s = state(l)
          return (
            <div key={l.id} className="field-layer">
              <label className="check">
                <span className="field-layer-name">
                  <LayerSymbol layer={l} /> {l.name}
                </span>
                <input
                  type="checkbox"
                  checked={l.visible}
                  onChange={(e) => onToggle(l.id, e.target.checked)}
                />
              </label>
              <div className="muted small">
                {s !== 'ok'
                  ? NOTE[s]()
                  : canEdit(l)
                    ? tx('Bisa diedit', 'Editable')
                    : tx('Hanya-baca', 'Read-only')}
              </div>
              {l.visible && <LayerLegend layer={l} compact />}
            </div>
          )
        })}
      </div>
    </div>
  )
}
