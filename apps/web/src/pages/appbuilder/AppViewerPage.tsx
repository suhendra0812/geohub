import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, LogIn, PencilRuler } from 'lucide-react'
import { fetchAsset } from '../../services/api'
import type { PortalAsset } from '../../types/portal'
import { useAuth } from '../../auth'
import { ThemeCycleButton } from '../../theme'
import { AppCanvas } from '../../appbuilder/Canvas'
import { AppDataProvider } from '../../appbuilder/data'
import { AppConfigCtx } from '../../appbuilder/controls'
import type { AppConfig } from '../../appbuilder/types'
import { AppView, normalizeConfig } from '../../appbuilder/AppView'
import '../../styles/appbuilder.css'
import { tx } from '../../i18n'

/** Published app. Public apps open without signing in (data still obeys dataset access). */
export function AppViewerPage() {
  const { id = '' } = useParams()
  const { user, loading } = useAuth()
  const [asset, setAsset] = useState<PortalAsset | null>(null)
  const [app, setApp] = useState<AppConfig | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (loading) return
    setError(null)
    fetchAsset(id)
      .then((a) => {
        if (a.type !== 'app')
          throw new Error(tx('Aset ini bukan aplikasi', 'This asset is not an app'))
        setAsset(a)
        setApp(normalizeConfig(a.config, a.title))
        document.title = `${a.title} · ${document.documentElement.dataset.appName || 'GeoHub'}`
      })
      .catch((e) => setError((e as Error).message))
    return () => {
      document.title = document.documentElement.dataset.appName || 'GeoHub'
    }
  }, [id, loading, user?.id])

  if (error)
    return (
      <div className="app-loading">
        <div className="panel" style={{ maxWidth: 440 }}>
          <div className="panel-head">{tx('Aplikasi tidak tersedia', 'App unavailable')}</div>
          <p className="gh-muted" style={{ marginBottom: 16 }}>
            {user
              ? tx(
                  'Aplikasi tidak ditemukan atau tidak dibagikan kepada Anda.',
                  'App not found or not shared with you.'
                )
              : tx(
                  'Aplikasi ini mungkin privat. Masuk untuk melihatnya.',
                  'This app may be private. Sign in to view it.'
                )}
          </p>
          {user ? (
            <Link className="gh-btn ghost" to="/apps/app-builder">
              {tx('Kembali', 'Back')}
            </Link>
          ) : (
            <Link className="gh-btn" to={`/login?next=${encodeURIComponent(`/apps/view/${id}`)}`}>
              <LogIn size={15} strokeWidth={1.75} /> {tx('Masuk', 'Sign in')}
            </Link>
          )}
        </div>
      </div>
    )
  if (!app || !asset)
    return <div className="app-loading">{tx('Memuat aplikasi…', 'Loading app…')}</div>

  const canEdit = asset.permission === 'edit' || asset.permission === 'manage'
  const actions = (
    <div className="ab-app-actions-bar">
      {user && (
        <Link
          className="ui-icon-btn"
          to="/apps/app-builder"
          title={tx('Kembali ke portal', 'Back to portal')}
        >
          <ArrowLeft size={16} strokeWidth={1.75} />
        </Link>
      )}
      {canEdit && (
        <Link className="gh-btn ghost small" to={`/apps/app-builder/${asset.id}/edit`}>
          <PencilRuler size={14} strokeWidth={1.75} /> {tx('Edit', tx('Edit', 'Edit'))}
        </Link>
      )}
      {!user && (
        <Link
          className="gh-btn ghost small"
          to={`/login?next=${encodeURIComponent(`/apps/view/${id}`)}`}
        >
          <LogIn size={14} strokeWidth={1.75} /> {tx('Masuk', 'Sign in')}
        </Link>
      )}
      <ThemeCycleButton />
    </div>
  )

  return (
    <AppConfigCtx.Provider value={app}>
      <AppDataProvider>
        <div className="ab-viewer">
          <AppView app={app} actions={actions}>
            <AppCanvas app={app} mode="view" />
          </AppView>
        </div>
      </AppDataProvider>
    </AppConfigCtx.Provider>
  )
}
