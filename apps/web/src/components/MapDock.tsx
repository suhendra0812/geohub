import React from 'react'
import { Layers, SlidersHorizontal } from 'lucide-react'
import { tx } from '../i18n'

/**
 * Mobile only: the two panel buttons at the bottom centre of the map. Each one
 * opens its panel (or closes it again); the app keeps only one panel open.
 */
export const MapDock: React.FC<{
  layerCount: number
  layersOpen: boolean
  propertiesOpen: boolean
  canOpenProperties: boolean
  onToggleLayers: () => void
  onToggleProperties: () => void
}> = ({
  layerCount,
  layersOpen,
  propertiesOpen,
  canOpenProperties,
  onToggleLayers,
  onToggleProperties
}) => (
  <div className="map-dock">
    <button
      type="button"
      className={`map-dock-btn ${layersOpen ? 'on' : ''}`}
      onClick={onToggleLayers}
      aria-pressed={layersOpen}
      title={tx('Panel layer', 'Layer panel')}
      aria-label={tx('Panel layer', 'Layer panel')}
    >
      <Layers size={22} strokeWidth={1.75} />
      <span className="map-dock-badge">{layerCount}</span>
    </button>
    <button
      type="button"
      className={`map-dock-btn ${propertiesOpen ? 'on' : ''}`}
      onClick={onToggleProperties}
      disabled={!canOpenProperties}
      aria-pressed={propertiesOpen}
      title={tx('Panel properti', 'Properties panel')}
      aria-label={tx('Panel properti', 'Properties panel')}
    >
      <SlidersHorizontal size={22} strokeWidth={1.75} />
    </button>
  </div>
)
