import { Layers, List, LocateFixed, Minus, Plus } from 'lucide-react'
import { tx } from '../../i18n'

/** The buttons on the map, in one stack within reach of the thumb. */
export function MapControls({
  bearing,
  follow,
  hasFix,
  capturing,
  onNorth,
  onZoom,
  onLegend,
  onLayers,
  onLocate,
  onAdd
}: {
  bearing: number
  follow: boolean
  hasFix: boolean
  /** While a shape is being placed only GPS is left. */
  capturing: boolean
  onNorth: () => void
  onZoom: (by: 1 | -1) => void
  onLegend: () => void
  onLayers: () => void
  onLocate: () => void
  /** Absent when no layer can be edited. */
  onAdd?: () => void
}) {
  const button = (label: string, icon: React.ReactNode, onClick: () => void, extra = '') => (
    <button
      type="button"
      className={`field-round ${extra}`}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      {icon}
    </button>
  )
  return (
    <div className="field-stack">
      {!capturing && (
        <>
          <div className="field-zoom">
            {button(tx('Perbesar peta', 'Zoom in'), <Plus size={20} strokeWidth={1.75} />, () =>
              onZoom(1)
            )}
            {button(tx('Perkecil peta', 'Zoom out'), <Minus size={20} strokeWidth={1.75} />, () =>
              onZoom(-1)
            )}
          </div>
          {button(
            tx('Kompas: hadapkan ke utara', 'Compass: face north'),
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              style={{ transform: `rotate(${-bearing}deg)` }}
              aria-hidden
            >
              <path d="M12 2 8 12h8z" fill="var(--danger)" />
              <path d="M12 22 8 12h8z" fill="var(--text-3)" />
            </svg>,
            onNorth
          )}
          {button(tx('Legenda', 'Legend'), <List size={22} strokeWidth={1.75} />, onLegend)}
          {button(
            tx('Daftar layer', 'Layer list'),
            <Layers size={22} strokeWidth={1.75} />,
            onLayers
          )}
        </>
      )}
      {button(
        tx('Posisi GPS', 'GPS position'),
        <LocateFixed size={22} strokeWidth={1.75} />,
        onLocate,
        follow ? 'on' : hasFix ? '' : 'idle'
      )}
      {!capturing &&
        onAdd &&
        button(
          tx('Tambah fitur', 'Add feature'),
          <Plus size={30} strokeWidth={2.25} />,
          onAdd,
          'primary'
        )}
    </div>
  )
}
