import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  Eye,
  FolderOpen,
  Globe2,
  Layers,
  Map as MapIcon,
  Plus,
  Star,
  Users,
  UserRound
} from 'lucide-react'
import {
  fetchActivity,
  fetchMembers,
  fetchTeams,
  PORTAL_APPS,
  searchAssets
} from '../../services/api'
import type { ActivityItem, OrgMember, PortalAsset, PortalTeam } from '../../types/portal'
import { can } from '../../types/portal'
import { useLanguage, tx } from '../../i18n'
import { useAuth } from '../../auth'
import { useBranding } from '../../branding'
import { brandingAsset } from '../../services/api/branding'
import { HomeHero } from '../../components/HomeHero'
import { AppThumb, appThumbKind, type ThumbKind } from '../../components/AppThumb'
import { assetRoute } from '../../lib/assetRoute'
import { HomeFooter } from '../../components/HomeFooter'
import {
  AccessBadge,
  AssetTypeIcon,
  Avatar,
  EmptyState,
  StatCard,
  timeAgo,
  assetFacet
} from '../../components/ui'

type AppScope = 'all' | 'mine' | 'favorites'
const APP_ART: Record<string, ThumbKind> = {
  'map-studio': 'map',
  field: 'field',
  'app-builder': 'builder'
}

export function HomePage() {
  const navigate = useNavigate()
  const { t, lang } = useLanguage()
  const { user } = useAuth()
  const { branding } = useBranding()
  const [assets, setAssets] = useState<PortalAsset[]>([])
  const [total, setTotal] = useState<number | null>(null)
  const [publicCount, setPublicCount] = useState<number | null>(null)
  const [activity, setActivity] = useState<ActivityItem[]>([])
  const [teams, setTeams] = useState<PortalTeam[]>([])
  const [members, setMembers] = useState<OrgMember[]>([])
  const [apps, setApps] = useState<PortalAsset[]>([])
  const [appScope, setAppScope] = useState<AppScope>('all')

  useEffect(() => {
    searchAssets({ limit: 6 })
      .then((r) => {
        setAssets(r.items)
        setTotal(r.total)
      })
      .catch(() => {})
    searchAssets({ type: 'app', limit: 24 })
      .then((r) => setApps(r.items))
      .catch(() => {})
    fetchActivity()
      .then(setActivity)
      .catch(() => {})
    fetchTeams()
      .then(setTeams)
      .catch(() => {})
    fetchMembers()
      .then(setMembers)
      .catch(() => {})
    // Public count via the same search endpoint (server-side filtered).
    searchAssets({ limit: 200 })
      .then((r) => setPublicCount(r.items.filter((a) => a.access === 'public').length))
      .catch(() => {})
  }, [])

  const open = (a: PortalAsset) => navigate(assetRoute(a))
  const shownApps = apps.filter(
    (a) => appScope === 'all' || (appScope === 'mine' ? a.ownerId === user?.id : a.favorited)
  )

  const hour = new Date().getHours()
  const greet =
    hour < 11
      ? tx('Selamat pagi', 'Good morning')
      : hour < 15
        ? tx('Selamat siang', 'Good afternoon')
        : hour < 19
          ? tx('Selamat sore', 'Good afternoon')
          : tx('Selamat malam', 'Good evening')
  const firstName = user?.name?.split(' ')[0] ?? ''
  const heroTitle = branding.hero_title.trim()

  return (
    <div className="page">
      <HomeHero
        eyebrow={heroTitle ? `${greet}, ${firstName}` : user?.organization}
        title={heroTitle || `${greet}, ${firstName}`}
        subtitle={branding.hero_subtitle.trim() || t('hero.subtitle')}
        imageUrl={brandingAsset(branding.hero_image_url)}
        actions={
          <>
            <button className="gh-btn large" onClick={() => navigate('/apps/map-studio')}>
              <MapIcon size={16} strokeWidth={1.75} /> {t('hero.openMapStudio')}
            </button>
            <button className="gh-btn ghost large" onClick={() => navigate('/catalogue')}>
              <FolderOpen size={16} strokeWidth={1.75} /> {t('hero.manageCatalogue')}
            </button>
          </>
        }
      />

      <section className="stat-grid">
        <StatCard
          icon={Layers}
          label={t('stat.totalAssets')}
          value={total ?? '—'}
          hint={tx('dapat Anda akses', 'you can access')}
        />
        <StatCard
          icon={Globe2}
          tone="info"
          label={t('stat.publicAssets')}
          value={publicCount ?? '—'}
          hint={tx('terbuka untuk publik', 'open to the public')}
        />
        <StatCard
          icon={Users}
          tone="warning"
          label={t('stat.activeTeams')}
          value={teams.length}
          hint={tx('{n} Anda ikuti', '{n} joined', { n: teams.filter((x) => x.joined).length })}
        />
        <StatCard
          icon={UserRound}
          label={t('stat.members')}
          value={members.length}
          hint={tx('anggota organisasi', 'organization members')}
        />
      </section>

      <section className="section">
        <div className="section-head">
          <h2>{tx('Galeri Aplikasi', 'App gallery')}</h2>
          <div className="seg pill" role="group" aria-label={tx('Tampilkan aplikasi', 'Show apps')}>
            {(
              [
                ['all', tx('Semua', 'All')],
                ['mine', tx('Buatan saya', 'Mine')],
                ['favorites', tx('Favorit', 'Favorites')]
              ] as [AppScope, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                className={appScope === id ? 'active' : ''}
                aria-pressed={appScope === id}
                onClick={() => setAppScope(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <button className="link-btn push" onClick={() => navigate('/catalogue?type=app')}>
            {tx('Kelola aplikasi', 'Manage apps')} <ArrowRight size={14} strokeWidth={1.75} />
          </button>
        </div>
        <div className="app-gallery">
          {appScope === 'all' &&
            PORTAL_APPS.map((app) => (
              <button key={app.id} className="app-tile" onClick={() => navigate(app.route)}>
                <AppThumb kind={APP_ART[app.id] ?? 'dashboard'} />
                <span className="app-tile-body">
                  <span className="app-tile-name">{app.name}</span>
                  <span className="app-tile-desc">{t('apps.desc.' + app.id)}</span>
                  <span className="app-tile-foot">
                    Platform
                    <span className="app-tile-open">
                      {tx('Buka', 'Open')} <ArrowRight size={14} strokeWidth={2} />
                    </span>
                  </span>
                </span>
              </button>
            ))}
          {shownApps.map((a) => (
            <button key={a.id} className="app-tile" onClick={() => open(a)}>
              <AppThumb kind={appThumbKind(a.config)} />
              <span className="app-tile-body">
                <span className="app-tile-name">{a.title}</span>
                <span className="app-tile-desc">
                  {a.description || t('typeLabel.' + assetFacet(a))}
                </span>
                <span className="app-tile-foot">
                  {a.owner} · {timeAgo(a.modified, lang)}
                  <span className="app-tile-open">
                    {tx('Buka', 'Open')} <ArrowRight size={14} strokeWidth={2} />
                  </span>
                </span>
              </span>
            </button>
          ))}
          {can(user, 'content:create') && (
            <button
              className="app-tile app-tile--new"
              onClick={() => navigate('/apps/app-builder')}
            >
              <span className="app-new-plus">
                <Plus size={22} strokeWidth={2} />
              </span>
              <span className="app-tile-name">{tx('Buat aplikasi baru', 'Create a new app')}</span>
              <span className="app-tile-desc">
                {tx(
                  'Rakit dashboard, peta, atau editor data dari widget tanpa menulis kode.',
                  'Build a dashboard, map or data editor from widgets, without code.'
                )}
              </span>
            </button>
          )}
        </div>
        {appScope !== 'all' && shownApps.length === 0 && (
          <p className="gh-muted app-gallery-empty">
            {appScope === 'mine'
              ? tx('Anda belum membuat aplikasi.', 'You have not created an app yet.')
              : tx('Belum ada aplikasi favorit.', 'No favorite apps yet.')}
          </p>
        )}
      </section>

      <div className="home-grid">
        <div className="home-main">
          <section className="section">
            <div className="section-head">
              <h2>{t('home.recentAssets')}</h2>
              <button className="link-btn" onClick={() => navigate('/catalogue')}>
                {t('home.seeAll')} <ArrowRight size={14} strokeWidth={1.75} />
              </button>
            </div>
            {assets.length === 0 ? (
              <EmptyState icon={Layers} title={tx('Belum ada aset', 'No items yet')}>
                {can(user, 'content:create') && (
                  <button
                    className="gh-btn"
                    onClick={() => navigate('/catalogue/asset/add-vector')}
                  >
                    <Plus size={16} strokeWidth={1.75} /> {tx('Buat dataset', 'Create dataset')}
                  </button>
                )}
              </EmptyState>
            ) : (
              <div className="asset-grid">
                {assets.map((a) => (
                  <button key={a.id} className="asset-tile" onClick={() => open(a)}>
                    <div className="asset-tile-top">
                      <span className="ui-icon-box">
                        <AssetTypeIcon type={assetFacet(a)} />
                      </span>
                      {a.favorited && (
                        <Star size={14} strokeWidth={1.75} className="asset-tile-star" />
                      )}
                    </div>
                    <div className="asset-tile-title">{a.title}</div>
                    <div className="asset-tile-desc">
                      {a.description || t('typeLabel.' + assetFacet(a))}
                    </div>
                    <div className="asset-tile-meta">
                      <AccessBadge access={a.access} label={t('access.' + a.access)} />
                      <span className="meta-dim">
                        <Eye size={13} strokeWidth={1.75} /> {a.viewCount}
                      </span>
                      <span className="meta-dim">{timeAgo(a.modified, lang)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="home-aside">
          <section className="panel">
            <div className="panel-head">{t('home.recentActivity')}</div>
            {activity.length === 0 && (
              <div className="panel-empty">{tx('Belum ada aktivitas.', 'No activity yet.')}</div>
            )}
            <ul className="activity">
              {activity.slice(0, 10).map((item) => (
                <li key={item.id}>
                  <Avatar name={item.user} size={28} />
                  <div>
                    <div className="activity-text">
                      <b>{item.user}</b> {t('activity.' + item.action)}{' '}
                      <span className="activity-target">{item.target}</span>
                    </div>
                    <div className="activity-time">{timeAgo(item.timestamp, lang)}</div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
      <HomeFooter />
    </div>
  )
}
