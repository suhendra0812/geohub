import { useEffect, useState } from 'react'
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
import {
  AssetTypeIcon,
  EmptyState,
  Pager,
  SearchInput,
  timeAgo,
  assetFacet,
  usePaging
} from '../../components/ui'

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
  const paging = usePaging(q + '\n' + type)
  const { page, size } = paging

  // A signed-out request only ever sees public items; the server decides, not this page.
  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const r = await searchAssets({
          q: q.trim(),
          facet: type || undefined,
          limit: size,
          offset: page * size,
          sort: q.trim() ? undefined : 'created'
        })
        if (!active) return
        setItems(r.items)
        setTotal(r.total)
        setState('ready')
      } catch {
        if (active) setState('error')
      }
    }
    const id = setTimeout(() => void load(), q ? 250 : 0)
    return () => {
      active = false
      clearTimeout(id)
    }
  }, [q, type, page, size])

  const open = (a: PortalAsset) => navigate(a.type === 'app' ? `/apps/view/${a.id}` : `/p/${a.id}`)
  const heroTitle = branding.hero_title.trim()

  return (
    <PublicLayout>
      <div className="page">
        <HomeHero
          eyebrow={tx('Aset publik', 'Public assets')}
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
              placeholder={tx('Cari aset publik…', 'Search public assets…')}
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
                'Aset tidak dapat dimuat. Coba lagi nanti.',
                'The assets could not be loaded. Try again later.'
              )}
            </div>
          )}
          {state === 'ready' && items.length === 0 && (
            <EmptyState
              icon={Globe2}
              title={
                q || type
                  ? tx('Tidak ada hasil', 'No results')
                  : tx('Belum ada aset publik', 'No public assets yet')
              }
            >
              <span className="gh-muted">
                {tx(
                  'Masuk untuk melihat aset organisasi Anda.',
                  'Sign in to see your organization’s assets.'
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
                      <AssetTypeIcon box type={assetFacet(a)} />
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
              <Pager {...paging} total={total} />
            </>
          )}
        </section>
      </div>
      <HomeFooter />
    </PublicLayout>
  )
}
