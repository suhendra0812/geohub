import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Eye, Globe2 } from 'lucide-react'
import { searchAssets } from '../../services/api'
import type { AssetType, PortalAsset } from '../../types/portal'
import { useLanguage, tx } from '../../i18n'
import { useBranding } from '../../branding'
import { brandingAsset } from '../../services/api/branding'
import { PublicLayout } from '../../layouts/PublicLayout'
import { HomeHero } from '../../components/HomeHero'
import { HomeFooter } from '../../components/HomeFooter'
import { AssetTypeIcon, EmptyState, SearchInput, timeAgo, assetFacet } from '../../components/ui'

const PAGE = 24
/** What a visitor can meet: sources of data (`datasource`) stay internal. */
const TYPES: AssetType[] = ['map', 'app', 'dataset', 'raster', 'service', 'tile', 'file']

/** The page at `/` for someone who is not signed in: the public content, with Sign in at the top right. */
export function PublicHomePage() {
  const navigate = useNavigate()
  const { t, lang } = useLanguage()
  const { branding, appName } = useBranding()
  const [q, setQ] = useState('')
  const [type, setType] = useState<AssetType | ''>('')
  const [items, setItems] = useState<PortalAsset[]>([])
  const [total, setTotal] = useState(0)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [more, setMore] = useState(false)

  // A signed-out request only ever sees public items; the server decides, not this page.
  const load = useCallback(
    async (offset: number) => {
      setMore(offset > 0)
      try {
        const r = await searchAssets({
          q: q.trim(),
          type: type || undefined,
          limit: PAGE,
          offset,
          sort: q.trim() ? undefined : 'created'
        })
        setItems((prev) => (offset ? [...prev, ...r.items] : r.items))
        setTotal(r.total)
        setState('ready')
      } catch {
        setState('error')
      } finally {
        setMore(false)
      }
    },
    [q, type]
  )

  useEffect(() => {
    const id = setTimeout(() => void load(0), q ? 250 : 0)
    return () => clearTimeout(id)
  }, [load, q])

  const open = (a: PortalAsset) => navigate(a.type === 'app' ? `/apps/view/${a.id}` : `/p/${a.id}`)
  const heroTitle = branding.hero_title.trim()

  return (
    <PublicLayout>
      <div className="page">
        <HomeHero
          eyebrow={tx('Konten publik', 'Public content')}
          title={heroTitle || appName}
          subtitle={branding.hero_subtitle.trim() || t('hero.subtitle')}
          imageUrl={brandingAsset(branding.hero_image_url)}
        />

        <section className="section">
          <div className="section-head">
            <h2>{tx('Jelajahi', 'Explore')}</h2>
          </div>
          <div className="toolbar">
            <SearchInput
              value={q}
              onChange={setQ}
              placeholder={tx('Cari konten publik…', 'Search public content…')}
            />
            <select
              className="select"
              value={type}
              onChange={(e) => setType(e.target.value as AssetType | '')}
              aria-label={tx('Jenis', 'Type')}
            >
              <option value="">{tx('Semua jenis', 'All types')}</option>
              {TYPES.map((k) => (
                <option key={k} value={k}>
                  {t('typeLabel.' + k)}
                </option>
              ))}
            </select>
          </div>

          {state === 'loading' && <div className="gh-muted">{tx('Memuat…', 'Loading…')}</div>}
          {state === 'error' && (
            <div className="gh-alert err">
              {tx(
                'Konten tidak dapat dimuat. Coba lagi nanti.',
                'The content could not be loaded. Try again later.'
              )}
            </div>
          )}
          {state === 'ready' && items.length === 0 && (
            <EmptyState
              icon={Globe2}
              title={
                q || type
                  ? tx('Tidak ada hasil', 'No results')
                  : tx('Belum ada konten publik', 'No public content yet')
              }
            >
              <span className="gh-muted">
                {tx(
                  'Masuk untuk melihat konten organisasi Anda.',
                  'Sign in to see your organization’s content.'
                )}
              </span>
            </EmptyState>
          )}
          {items.length > 0 && (
            <>
              <div className="asset-grid">
                {items.map((a) => (
                  <button key={a.id} className="asset-tile" onClick={() => open(a)}>
                    <div className="asset-tile-top">
                      <span className="ui-icon-box">
                        <AssetTypeIcon type={assetFacet(a)} />
                      </span>
                      <span className="asset-tile-type">{t('typeLabel.' + assetFacet(a))}</span>
                    </div>
                    <div className="asset-tile-title">{a.title}</div>
                    <div className="asset-tile-desc">
                      {a.description || t('typeLabel.' + assetFacet(a))}
                    </div>
                    <div className="asset-tile-meta">
                      <span className="meta-dim">
                        <Eye size={13} strokeWidth={1.75} /> {a.viewCount}
                      </span>
                      <span className="meta-dim">{timeAgo(a.modified, lang)}</span>
                    </div>
                  </button>
                ))}
              </div>
              {items.length < total && (
                <div style={{ textAlign: 'center', marginTop: 'var(--space-4)' }}>
                  <button
                    className="gh-btn ghost"
                    disabled={more}
                    onClick={() => void load(items.length)}
                  >
                    {tx('Muat lebih banyak', 'Load more')}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
      <HomeFooter />
    </PublicLayout>
  )
}
