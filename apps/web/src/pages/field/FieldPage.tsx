// GeoHub Field — offline-first data collection on deployed maps (installable PWA).
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, Download, Library, Map as MapIcon, RefreshCw } from 'lucide-react'
import 'maplibre-gl/dist/maplibre-gl.css'

import { ThemeCycleButton } from '../../theme'
import { Logo } from '../../components/ui'
import { useAuth } from '../../auth'
import { useBranding } from '../../branding'
import { db, type ConflictRecord, type DatasetMeta, type DeploymentMeta } from '../../field/db'
import { downloadDeployment, legacyDatasets } from '../../field/deployments'
import { isGone, startAutoSync, subscribe, syncAll, type SyncState } from '../../field/sync'
import { tx } from '../../i18n'
import { FieldMap } from './FieldMap'
import { IssuesTab } from './IssuesTab'
import { MapsTab, datasetTitles, fmtTime } from './MapsTab'

type Tab = 'maps' | 'map' | 'issues'

export function FieldPage() {
  const { id: activeId } = useParams()
  const navigate = useNavigate()
  const { user, offline } = useAuth()
  const { appName } = useBranding()
  const [tab, setTab] = useState<Tab>(activeId ? 'map' : 'maps')
  const [sync, setSync] = useState<SyncState | null>(null)
  const [online, setOnline] = useState(navigator.onLine)
  const [deployments, setDeployments] = useState<DeploymentMeta[] | null>(null)
  const [legacy, setLegacy] = useState<DatasetMeta[]>([])
  const [titles, setTitles] = useState<Map<string, string>>(new Map())
  const [issues, setIssues] = useState<ConflictRecord[]>([])
  const [busy, setBusy] = useState<{ id: string; done: number; total: number } | null>(null)
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null)

  const reload = useCallback(async () => {
    try {
      const list = await db.all<DeploymentMeta>('deployments')
      setLegacy(await legacyDatasets())
      setTitles(await datasetTitles())
      setIssues(await db.all<ConflictRecord>('conflicts'))
      setDeployments(list.sort((a, b) => a.title.localeCompare(b.title)))
    } catch (e) {
      setMsg({ text: (e as Error).message, err: true })
    }
  }, [])

  useEffect(() => {
    startAutoSync()
    const unsub = subscribe((s) => {
      setSync(s)
      if (!s.running) void reload()
    })
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      unsub()
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [reload])
  useEffect(() => {
    if (activeId) setTab('map')
  }, [activeId])

  const download = async (id: string) => {
    setBusy({ id, done: 0, total: 0 })
    setMsg(null)
    // Ask the browser not to clear this site's data when the device runs low on space.
    void navigator.storage?.persist?.().catch(() => false)
    try {
      const d = await downloadDeployment(id, (done, total) => setBusy({ id, done, total }))
      const states = Object.values(d.datasets)
      const missing = states.filter((s) => s !== 'ready').length
      setMsg({
        text: missing
          ? tx(
              '“{t}” diunduh, tetapi {n} layer tidak bisa dipakai offline. Lihat daftar layer di peta.',
              '“{t}” downloaded, but {n} layers cannot be used offline. See the layer list on the map.',
              { t: d.title, n: missing }
            )
          : tx('“{t}” siap dipakai offline.', '“{t}” is ready for offline use.', { t: d.title })
      })
    } catch (e) {
      setMsg({
        text: isGone(e)
          ? tx(
              'Peta ini belum dibagikan ke Anda, atau sudah dihapus. Hubungi pengelolanya.',
              'This map is not shared with you, or it was deleted. Contact its manager.'
            )
          : tx('Gagal mengunduh: {m}', 'Download failed: {m}', { m: (e as Error).message }),
        err: true
      })
    } finally {
      setBusy(null)
      await reload()
    }
  }

  const active = deployments?.find((d) => d.id === activeId)
  return (
    <div className="field-root">
      <header className="field-header">
        <Link to="/" className="field-brand">
          <Logo compact />
          <span className="field-brand-name">
            {appName} <span>Field</span>
          </span>
        </Link>
        <div className="field-status">
          <span
            className={`field-dot ${online ? 'on' : 'off'}`}
            title={online ? 'Online' : 'Offline'}
          />
          <span>{online ? 'Online' : 'Offline'}</span>
          {!!sync?.pending && (
            <span className="ui-badge warning">
              {sync.pending} {tx('antre', 'queued')}
            </span>
          )}
          <button
            className="field-btn small"
            disabled={!online || sync?.running}
            onClick={() => void syncAll()}
          >
            <RefreshCw size={14} strokeWidth={1.75} className={sync?.running ? 'spin' : ''} />{' '}
            {sync?.running ? tx('Sinkron…', 'Syncing…') : tx('Sinkron', 'Sync')}
          </button>
          <ThemeCycleButton className="field-btn small ghost icon" />
        </div>
      </header>

      {offline && (
        <div className="field-note">
          {tx(
            'Masuk dari cache. Login ulang saat online untuk sinkron.',
            'Signed in from cache. Sign in again when online to sync.'
          )}
        </div>
      )}
      {sync?.error && (
        <div className="field-note err">
          {tx('Sinkron gagal', 'Sync failed')}: {sync.error}
        </div>
      )}
      {msg && (
        <div className={`field-note ${msg.err ? 'err' : ''}`} onClick={() => setMsg(null)}>
          {msg.text}
        </div>
      )}

      <main className="field-main">
        {tab === 'maps' && (
          <MapsTab
            deployments={deployments ?? []}
            legacy={legacy}
            online={online}
            busy={busy}
            footer={`${tx('Masuk sebagai', 'Signed in as')} ${user?.name} · ${tx('terakhir sinkron', 'last sync')} ${fmtTime(sync?.lastSync ?? null)}`}
            onOpen={(id) => {
              navigate(`/field/${id}`)
              setTab('map')
            }}
            onDownload={(id) => void download(id)}
            onChanged={reload}
            onMessage={(text) => setMsg({ text })}
          />
        )}

        {tab === 'map' &&
          deployments &&
          (active && active.status !== 'partial' ? (
            <FieldMap
              key={active.id}
              deployment={active}
              onChanged={() => void reload()}
              onMessage={(text) => setMsg({ text })}
            />
          ) : activeId ? (
            <div className="field-empty">
              <Download size={28} strokeWidth={1.75} />
              <span>
                {active
                  ? tx('Unduhan “{t}” belum selesai.', 'The download of “{t}” is not finished.', {
                      t: active.title
                    })
                  : tx(
                      'Peta ini belum ada di perangkat. Unduh dulu agar bisa dipakai offline.',
                      'This map is not on this device yet. Download it to use it offline.'
                    )}
              </span>
              <button
                className="field-btn"
                disabled={!online || !!busy}
                onClick={() => void download(activeId)}
              >
                {busy?.id === activeId
                  ? `${tx('Mengunduh', 'Downloading')} ${busy.done + 1}/${Math.max(busy.total, 1)}`
                  : online
                    ? tx('Unduh', 'Download')
                    : tx('Butuh koneksi', 'Needs a connection')}
              </button>
            </div>
          ) : (
            <div className="field-empty">
              <Library size={28} strokeWidth={1.75} />
              <span>{tx('Pilih peta dari tab Daftar.', 'Choose a map from the List tab.')}</span>
            </div>
          ))}

        {tab === 'issues' && (
          <IssuesTab issues={issues} titleOf={(x) => titles.get(x)} onChanged={reload} />
        )}
      </main>

      <nav className="field-tabs">
        <button className={tab === 'maps' ? 'active' : ''} onClick={() => setTab('maps')}>
          <Library size={20} strokeWidth={1.75} />
          <span>{tx('Daftar', 'List')}</span>
        </button>
        <button className={tab === 'map' ? 'active' : ''} onClick={() => setTab('map')}>
          <MapIcon size={20} strokeWidth={1.75} />
          <span>{tx('Peta', 'Map')}</span>
        </button>
        <button className={tab === 'issues' ? 'active' : ''} onClick={() => setTab('issues')}>
          <AlertTriangle size={20} strokeWidth={1.75} />
          <span>
            {tx('Masalah', 'Issues')}
            {issues.length ? ` (${issues.length})` : ''}
          </span>
        </button>
      </nav>
    </div>
  )
}
