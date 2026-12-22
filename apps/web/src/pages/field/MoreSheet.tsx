import { AlertTriangle, ChevronRight, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../auth'
import { syncAll, type SyncState } from '../../field/sync'
import { ThemeCycleButton } from '../../theme'
import { tx } from '../../i18n'
import { FieldSheet } from './FieldSheet'
import { fmtTime } from './MapsTab'

/** Sync, issues and settings, away from the map itself. */
export function MoreSheet({
  online,
  sync,
  issues,
  hand,
  onHand,
  onClose
}: {
  online: boolean
  sync: SyncState | null
  issues: number
  hand: 'left' | 'right'
  onHand: (hand: 'left' | 'right') => void
  onClose: () => void
}) {
  const { user } = useAuth()
  return (
    <FieldSheet title={<strong>{tx('Lainnya', 'More')}</strong>} onClose={onClose}>
      <button
        className="field-pick"
        disabled={!online || sync?.running}
        onClick={() => void syncAll()}
      >
        <RefreshCw size={18} strokeWidth={1.75} className={sync?.running ? 'spin' : ''} />
        <span className="grow">
          {sync?.running ? tx('Sinkron…', 'Syncing…') : tx('Sinkronkan sekarang', 'Sync now')}
          <small className="muted">
            {sync?.pending
              ? tx('{n} perubahan belum terkirim', '{n} changes not sent', { n: sync.pending })
              : `${tx('Terakhir', 'Last')}: ${fmtTime(sync?.lastSync ?? null)}`}
          </small>
        </span>
      </button>
      <Link className="field-pick" to="/field?view=issues">
        <AlertTriangle size={18} strokeWidth={1.75} />
        <span className="grow">{tx('Masalah sinkron', 'Sync issues')}</span>
        {issues > 0 && <span className="ui-badge warning">{issues}</span>}
        <ChevronRight size={16} strokeWidth={1.75} />
      </Link>
      <label className="check field-layer">
        <span className="grow">{tx('Tombol peta di kiri', 'Map buttons on the left')}</span>
        <input
          type="checkbox"
          className="field-switch"
          checked={hand === 'left'}
          onChange={(e) => onHand(e.target.checked ? 'left' : 'right')}
        />
      </label>
      <div className="field-layer check">
        <span className="grow">{tx('Tema terang atau gelap', 'Light or dark theme')}</span>
        <ThemeCycleButton className="field-icon outlined" />
      </div>
      <p className="muted small">
        {tx('Masuk sebagai', 'Signed in as')} {user?.name}
      </p>
    </FieldSheet>
  )
}
