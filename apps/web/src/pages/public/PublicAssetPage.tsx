import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, FileQuestion, LogIn } from 'lucide-react'
import { fetchAsset } from '../../services/api'
import type { PortalAsset } from '../../types/portal'
import { useAuth } from '../../auth'
import { useLanguage, tx } from '../../i18n'
import { PublicLayout } from '../../layouts/PublicLayout'
import { AssetTypeIcon, EmptyState, timeAgo, assetFacet } from '../../components/ui'
import '../../styles/asset-details.css'

const AssetPreviewMap = lazy(() => import('../../components/asset/AssetPreviewMap'))

/** A public item, read-only. Opening it for real (Map Studio, downloads, editing) needs an account. */
export function PublicAssetPage() {
  const { id = '' } = useParams()
  const { user, loading } = useAuth()
  const { t, lang } = useLanguage()
  const [asset, setAsset] = useState<PortalAsset | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    if (loading) return
    setMissing(false)
    fetchAsset(id)
      .then(setAsset)
      .catch(() => setMissing(true))
  }, [id, loading, user?.id])

  const here = `/p/${id}`
  const back = (
    <Link className="link-btn" to="/">
      <ArrowLeft size={14} strokeWidth={1.75} /> {tx('Konten publik', 'Public content')}
    </Link>
  )

  if (missing)
    return (
      <PublicLayout next={here}>
        <div className="page">
          {back}
          <EmptyState
            icon={FileQuestion}
            title={tx('Konten tidak tersedia', 'Content unavailable')}
          >
            <span className="gh-muted">
              {tx(
                'Konten ini tidak ditemukan atau tidak publik. Masuk untuk melihat yang dibagikan kepada Anda.',
                'This item was not found or is not public. Sign in to see what is shared with you.'
              )}
            </span>
          </EmptyState>
        </div>
      </PublicLayout>
    )
  if (!asset)
    return (
      <PublicLayout next={here}>
        <div className="app-loading">{tx('Memuat…', 'Loading…')}</div>
      </PublicLayout>
    )

  const hosted = asset.type === 'dataset'
  const showMap = hosted || !!asset.extent
  return (
    <PublicLayout next={here}>
      <div className="page">
        {back}
        <div className="page-header" style={{ marginTop: 'var(--space-3)' }}>
          <div>
            <h1 className="page-title">{asset.title}</h1>
            <p className="page-subtitle">
              {t('typeLabel.' + assetFacet(asset))} · {asset.owner} ·{' '}
              {timeAgo(asset.modified, lang)}
            </p>
          </div>
          {!user && (
            <Link
              className="gh-btn"
              to={`/login?next=${encodeURIComponent(`/catalogue/item/${asset.id}`)}`}
            >
              <LogIn size={15} strokeWidth={1.75} /> {tx('Masuk untuk membuka', 'Sign in to open')}
            </Link>
          )}
        </div>
        {showMap ? (
          <section className="ad-card ad-preview">
            <Suspense fallback={<div className="ad-map ad-map-wait" />}>
              <AssetPreviewMap asset={asset} hosted={hosted} />
            </Suspense>
          </section>
        ) : (
          <section className="ad-card ad-preview">
            <div className={`ad-placeholder t-${asset.type}`}>
              <AssetTypeIcon type={assetFacet(asset)} size={40} />
            </div>
          </section>
        )}
        {asset.description && (
          <p style={{ marginTop: 'var(--space-3)', whiteSpace: 'pre-wrap' }}>{asset.description}</p>
        )}
        {asset.tags.length > 0 && (
          <p className="gh-muted small">
            {asset.tags.map((g) => (
              <code key={g} className="gh-code" style={{ marginRight: 6 }}>
                {g}
              </code>
            ))}
          </p>
        )}
        {asset.featureCount != null && (
          <p className="gh-muted small">
            {tx('Jumlah fitur', 'Features')}: {asset.featureCount.toLocaleString()}
          </p>
        )}
      </div>
    </PublicLayout>
  )
}
