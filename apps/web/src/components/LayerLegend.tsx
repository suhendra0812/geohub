import type { LayerItem } from '../types/map'
import { legendOf } from '../lib/layerView'
import { tx } from '../i18n'

/** Swatch matching the layer geometry: square (polygon), line, or circle (point). */
export function Swatch({ layer, color, size }: { layer: LayerItem; color: string; size?: number }) {
  const g = layer.geometryType
  if (g.includes('Point')) {
    const d = Math.max(6, Math.min(22, (size ?? layer.style.circleRadius ?? 6) * 1.2))
    return (
      <span className="lg-swatch">
        <span
          className="lg-dot"
          style={{
            width: d,
            height: d,
            background: color,
            borderColor: layer.style.circleStrokeColor || '#fff'
          }}
        />
      </span>
    )
  }
  if (g.includes('Line')) {
    return (
      <span className="lg-swatch">
        <span
          className="lg-line"
          style={{
            background: color,
            height: Math.max(2, Math.min(10, size ?? layer.style.strokeWidth ?? 3))
          }}
        />
      </span>
    )
  }
  return (
    <span className="lg-swatch">
      <span
        className="lg-fill"
        style={{ background: color, borderColor: layer.style.strokeColor }}
      />
    </span>
  )
}

export function LayerLegend({ layer, compact }: { layer: LayerItem; compact?: boolean }) {
  if (layer.itemType === 'raster') return null
  const lg = legendOf(layer)
  const single = !lg.gradient && lg.entries.length === 1 && !lg.title
  if (single && compact) return null
  const max = compact ? 8 : 40
  return (
    <div className={`lg ${compact ? 'lg-compact' : ''}`}>
      {lg.title && <div className="lg-title">{lg.title}</div>}
      {lg.gradient && (
        <div className="lg-gradient">
          <span
            className="lg-bar"
            style={{ background: `linear-gradient(90deg, ${lg.gradient.from}, ${lg.gradient.to})` }}
          />
          <span className="lg-ends">
            <span>{lg.gradient.min}</span>
            <span>{lg.gradient.max}</span>
          </span>
        </div>
      )}
      {lg.entries.slice(0, max).map((e, i) => (
        <div className="lg-row" key={i}>
          <Swatch layer={layer} color={e.color} size={e.size} />
          <span className="lg-label">{e.label}</span>
        </div>
      ))}
      {lg.entries.length > max && (
        <div className="lg-more">
          +{lg.entries.length - max} {tx('kelas lainnya', 'more classes')}
        </div>
      )}
    </div>
  )
}

/** Symbol shown next to the layer name (first class colour for thematic layers). */
export function LayerSymbol({ layer }: { layer: LayerItem }) {
  if (layer.itemType === 'raster')
    return (
      <span className="lg-swatch">
        <span className="lg-fill lg-raster" />
      </span>
    )
  const lg = legendOf(layer)
  const color = lg.gradient ? lg.gradient.to : (lg.entries[0]?.color ?? '#888')
  return <Swatch layer={layer} color={color} />
}
