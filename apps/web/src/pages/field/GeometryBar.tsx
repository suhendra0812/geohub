import { MapPin, PenLine, Trash2, Undo2 } from 'lucide-react'
import { describeGeometry } from '../../lib/geometryEdit'
import { tx } from '../../i18n'
import type { Reshape } from './useReshape'

/** Coordinates, length or area of the feature in the form, and the buttons that place its points. */
export function GeometryBar({
  shape,
  disabled,
  onPlace,
  onStart
}: {
  shape: Reshape
  disabled: boolean
  /** Puts a point where the pin is. */
  onPlace: (how: 'add' | 'move') => void
  /** Makes the points of an existing feature movable. */
  onStart: () => void
}) {
  const g = shape.step?.geometry
  const measured = g && describeGeometry(g)
  if (!measured) return null
  const single = g.type === 'Point'
  return (
    <div className="field-geometry">
      <div className="field-geometry-value">
        <span>{measured.label}</span>
        <strong>{measured.value}</strong>
      </div>
      {shape.live && (
        <div className="field-geometry-icons">
          {shape.canUndo && (
            <button
              className="field-icon outlined"
              disabled={disabled}
              onClick={shape.undo}
              title={tx('Urungkan', 'Undo')}
              aria-label={tx('Urungkan', 'Undo')}
            >
              <Undo2 size={18} strokeWidth={1.75} />
            </button>
          )}
          {shape.canRemove && (
            <button
              className="field-icon outlined"
              disabled={disabled}
              onClick={shape.remove}
              title={tx('Hapus titik ini', 'Remove this point')}
              aria-label={tx('Hapus titik ini', 'Remove this point')}
            >
              <Trash2 size={18} strokeWidth={1.75} />
            </button>
          )}
        </div>
      )}
      {!shape.live ? (
        <button className="field-btn ghost" disabled={disabled} onClick={onStart}>
          <PenLine size={16} strokeWidth={1.75} /> {tx('Ubah geometri', 'Edit geometry')}
        </button>
      ) : (
        <div className="field-geometry-tools">
          {shape.canMove && (
            <button
              className={`field-btn ${single ? '' : 'ghost'}`}
              disabled={disabled}
              onClick={() => onPlace('move')}
            >
              {single ? tx('Pindahkan ke pin', 'Move to pin') : tx('Pindahkan', 'Move')}
            </button>
          )}
          {shape.canAdd && (
            <button className="field-btn" disabled={disabled} onClick={() => onPlace('add')}>
              <MapPin size={16} strokeWidth={1.75} /> {tx('Tambah titik', 'Add point')}
            </button>
          )}
        </div>
      )}
      {shape.live && (
        <p className="muted small">
          {shape.canAdd || shape.canMove
            ? tx(
                'Geser peta agar pin tepat di lokasinya, atau geser titiknya langsung.',
                'Move the map until the pin is on the spot, or drag a point.'
              )
            : tx(
                'Ketuk atau geser sebuah titik. Titik putih menambah titik baru.',
                'Tap or drag a point. A white point adds a new one.'
              )}
        </p>
      )}
    </div>
  )
}
