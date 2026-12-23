// The selected asset beside the catalogue list: a look at it before opening it.
import { lazy, Suspense } from 'react'
import { ArrowRight, Info, Share2, X } from 'lucide-react'
import type { PortalAsset } from '../../types/portal'
import { useLanguage, tx } from '../../i18n'
import { AccessBadge, AssetTypeIcon, assetFacet, formatBytes, timeAgo } from '../ui'
import { previewKind } from '../../lib/assetPreview'

const AssetPreviewMap = lazy(() => import('../asset/AssetPreviewMap'))
const SHOWN_LAYERS = 5

export function AssetDrawer({
  asset: a,
  onOpen,
  onDetails,
  onShare,
  onClose
}: {
  asset: PortalAsset
  onOpen: () => void
  onDetails: () => void
  /** Absent when the user may not manage sharing. */
  onShare?: () => void
  onClose: () => void
}) {
  const { t, lang } = useLanguage()
  const num = (n: number) => n.toLocaleString(lang === 'id' ? 'id-ID' : 'en-US')
  const layers =
    a.type === 'map' && Array.isArray(a.config?.layers)
      ? (a.config.layers as { id?: string; name?: string }[])
      : null
  const facts = [
    layers && { n: num(layers.length), label: 'Layer' },
    a.featureCount != null && { n: num(a.featureCount), label: tx('Fitur', 'Features') },
    a.sizeBytes ? { n: formatBytes(a.sizeBytes), label: tx('Ukuran', 'Size') } : null,
    { n: num(a.viewCount), label: tx('Dilihat', 'Views') }
  ].filter((x): x is { n: string; label: string } => !!x)
  const opensApp = a.type === 'map' || a.type === 'app' || a.type === 'field'

  return (
    <aside
      className="ws-drawer"
      aria-label={tx('Ringkasan {t}', 'Summary of {t}', { t: a.title })}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div className="ws-drawer-body">
        <div className="ws-drawer-top">
          <span className="ui-badge">
            <AssetTypeIcon type={assetFacet(a)} size={12} />
            {t('typeLabel.' + assetFacet(a))}
          </span>
          <AccessBadge access={a.access} label={t('access.' + a.access)} />
          <button
            className="ui-icon-btn sm push"
            onClick={onClose}
            aria-label={tx('Tutup ringkasan', 'Close summary')}
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>
        <h2>{a.title}</h2>
        <p className="ws-drawer-meta">
          {a.owner} · {tx('Diperbarui', 'Updated')} {timeAgo(a.modified, lang)}
        </p>
        {previewKind(a) && (
          <div className="ws-drawer-map">
            <Suspense fallback={null}>
              <AssetPreviewMap key={a.id} asset={a} />
            </Suspense>
          </div>
        )}
        <dl className="ws-facts">
          {facts.map((f) => (
            <div key={f.label}>
              <dd>{f.n}</dd>
              <dt>{f.label}</dt>
            </div>
          ))}
        </dl>
        {a.description && <p className="ws-drawer-desc">{a.description}</p>}
        {a.tags.length > 0 && (
          <div className="tag-row">
            {a.tags.map((tag) => (
              <span key={tag} className="tag">
                {tag}
              </span>
            ))}
          </div>
        )}
        {layers && layers.length > 0 && (
          <>
            <h3>{tx('Layer peta', 'Map layers')}</h3>
            <ul className="ws-drawer-layers">
              {layers.slice(0, SHOWN_LAYERS).map((l, i) => (
                <li key={l.id ?? i}>{l.name}</li>
              ))}
              {layers.length > SHOWN_LAYERS && (
                <li className="more">
                  {tx('+{n} layer lainnya', '+{n} more layers', {
                    n: layers.length - SHOWN_LAYERS
                  })}
                </li>
              )}
            </ul>
          </>
        )}
      </div>
      <div className="ws-drawer-actions">
        <button className="gh-btn large block" onClick={onOpen}>
          {a.type === 'map'
            ? tx('Buka di Map Studio', 'Open in Map Studio')
            : a.type === 'field'
              ? tx('Buka di GeoHub Field', 'Open in GeoHub Field')
              : a.type === 'app'
                ? tx('Buka aplikasi', 'Open app')
                : tx('Buka detail aset', 'Open asset details')}{' '}
          <ArrowRight size={16} strokeWidth={2} />
        </button>
        {(opensApp || onShare) && (
          <div className="ws-drawer-more">
            {opensApp && (
              <button className="gh-btn ghost" onClick={onDetails}>
                <Info size={15} strokeWidth={1.75} /> {tx('Detail aset', 'Asset details')}
              </button>
            )}
            {onShare && (
              <button className="gh-btn ghost" onClick={onShare}>
                <Share2 size={15} strokeWidth={1.75} /> {tx('Bagikan', 'Share')}
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
