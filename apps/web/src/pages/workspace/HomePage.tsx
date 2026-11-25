import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchAssets, fetchActivity, fetchMe, fetchTeams, fetchMembers, PORTAL_APPS } from '../../services/api';
import { UserProfile, PortalAsset, ActivityItem, PortalTeam, OrgMember } from '../../types/portal';
import { useLanguage } from '../../i18n';

function timeAgo(timestamp: string, t: (key: any, params?: Record<string, string | number>) => string): string {
  if (timestamp === '—') return '—';
  const diff = Date.now() - new Date(timestamp).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return t('home.time.minutes', { n: mins });
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return t('home.time.hours', { n: hrs });
  const days = Math.floor(hrs / 24);
  return t('home.time.days', { n: days });
}

const typeIcon: Record<string, string> = {
  map: '🗺️', layer: '📍', dataset: '📊', application: '⚡', document: '📄', tile: '🔲'
};

export function HomePage() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [assets, setAssets] = useState<PortalAsset[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [teams, setTeams] = useState<PortalTeam[]>([]);
  const [members, setMembers] = useState<OrgMember[]>([]);

  useEffect(() => {
    fetchMe().then(setUser).catch(() => setUser(null));
    fetchAssets().then(setAssets).catch(() => {});
    fetchActivity().then(setActivity).catch(() => {});
    fetchTeams().then(setTeams).catch(() => {});
    fetchMembers().then(setMembers).catch(() => {});
  }, []);

  const totalAssets = assets.length;
  const publicAssets = assets.filter(a => a.access === 'public').length;
  const activeTeams = teams.length;
  const totalMembers = members.length;

  const stats = [
    { label: t('stat.totalAssets'), value: String(totalAssets), icon: '📦', color: '#38bdf8', glow: 'rgba(56,189,248,0.35)' },
    { label: t('stat.publicAssets'), value: String(publicAssets), icon: '🌐', color: '#34d399', glow: 'rgba(52,211,153,0.35)' },
    { label: t('stat.activeTeams'), value: String(activeTeams), icon: '👥', color: '#a78bfa', glow: 'rgba(167,139,250,0.35)' },
    { label: t('stat.members'), value: String(totalMembers), icon: '👤', color: '#fbbf24', glow: 'rgba(251,191,36,0.35)' },
  ];

  const greetingName = user?.name ?? '';
  const recentAssets = assets.slice(0, 6);
  const activityFeed = activity;
  return (
    <div className="page-home">
      {/* ── Hero Section ── */}
      <section className="home-hero">
        <div className="home-hero-bg-decoration" aria-hidden="true" />
        <div className="home-hero-content">
          <div className="home-hero-eyebrow">
            <span className="home-hero-dot" /> {t('hero.eyebrow')}
          </div>
          <h1 className="home-hero-title">
            {t('hero.welcome', { name: greetingName })}
          </h1>
          <p className="home-hero-subtitle">
            {t('hero.subtitle')}
          </p>
          <div className="home-hero-actions">
            <button className="btn-primary btn-hero" onClick={() => navigate('/apps/map-studio')}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M1 6v16l7-3 8 3 7-3V3l-7 3-8-3-7 3z" />
                <path d="M8 3v16M16 6v16" />
              </svg>
              {t('hero.openMapStudio')}
            </button>
            <button className="btn-secondary btn-hero" onClick={() => navigate('/workspace')}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
                <line x1="12" y1="22.08" x2="12" y2="12" />
              </svg>
              {t('hero.manageWorkspace')}
            </button>
          </div>
        </div>
        <div className="home-hero-visual">
          <div className="home-hero-globe">🌏</div>
        </div>
      </section>

      {/* ── Stats Bar ── */}
      <section className="home-stats">
        {stats.map(s => (
          <div key={s.label} className="home-stat-card">
            <div className="home-stat-icon" style={{ color: s.color, background: s.glow }}>{s.icon}</div>
            <div className="home-stat-value" style={{ color: s.color }}>{s.value}</div>
            <div className="home-stat-label">{s.label}</div>
          </div>
        ))}
      </section>

      <div className="home-body">
        {/* ── Left Column ── */}
        <div className="home-col-main">
          {/* Recent Assets */}
          <section className="home-section">
            <div className="home-section-header">
              <h2 className="home-section-title">{t('home.recentAssets')}</h2>
              <button className="home-section-link" onClick={() => navigate('/workspace')}>
                {t('home.seeAll')}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
                </svg>
              </button>
            </div>
            <div className="home-asset-grid">
              {recentAssets.map(asset => (
                <div
                  key={asset.id}
                  className={`home-asset-card ${asset.type === 'map' ? 'home-asset-card--openable' : ''}`}
                  onClick={() => {
                    if (asset.type === 'map') {
                      navigate('/apps/map-studio?asset=' + asset.id);
                    }
                  }}
                  title={asset.type === 'map' ? t('workspace.open') : undefined}
                >
                  <div className="home-asset-thumb">
                    <span className="home-asset-thumb-glow" aria-hidden="true" />
                    <span className="home-asset-type-icon">{typeIcon[asset.type]}</span>
                    <span className={`home-asset-access access--${asset.access}`}>
                      {t('access.' + asset.access)}
                    </span>
                    {asset.favorited && <span className="home-asset-fav" title={t('hero.favorited')}>★</span>}
                  </div>
                  <div className="home-asset-info">
                    <h3 className="home-asset-title">{asset.title}</h3>
                    <p className="home-asset-desc">{asset.description}</p>
                    <div className="home-asset-meta">
                      <span className="home-asset-type-badge">{t('typeLabel.' + asset.type)}</span>
                      <span className="home-asset-views">👁 {asset.viewCount.toLocaleString()}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Featured Apps */}
          <section className="home-section">
            <div className="home-section-header">
              <h2 className="home-section-title">{t('home.featuredApps')}</h2>
            </div>
            <div className="home-apps-grid">
              {PORTAL_APPS.map(app => (
                <button
                  key={app.id}
                  className="home-app-card"
                  style={{ '--app-color': app.color } as React.CSSProperties}
                  onClick={() => navigate(app.route)}
                >
                  <div className="home-app-iconwrap" style={{ background: app.color + '22' }}>
                    <span className="home-app-icon" style={{ color: app.color }}>{app.icon}</span>
                  </div>
                  <div className="home-app-info">
                    <h3 className="home-app-name">{app.name}</h3>
                    <p className="home-app-desc">{t('apps.desc.' + app.id)}</p>
                  </div>
                  <span className="home-app-arrow">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
                    </svg>
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* ── Right Column: Activity Feed ── */}
        <aside className="home-col-aside">
          <section className="home-section">
            <div className="home-section-header">
              <h2 className="home-section-title">{t('home.recentActivity')}</h2>
            </div>
            <div className="home-activity-feed">
              {activityFeed.map(item => (
                <div key={item.id} className="home-activity-item">
                  <div className="home-activity-avatar">
                    {item.user.charAt(0).toUpperCase()}
                  </div>
                  <div className="home-activity-content">
                    <p className="home-activity-text">
                      <strong>{item.user}</strong> {t('activity.' + item.action)}{' '}
                      <span className="home-activity-target">{item.target}</span>
                    </p>
                    <span className="home-activity-time">{timeAgo(item.timestamp, t)}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Quick Nav */}
          <section className="home-section">
            <div className="home-section-header">
              <h2 className="home-section-title">{t('home.quickAccess')}</h2>
            </div>
            <div className="home-quick-nav">
              {[
                { icon: '📦', label: t('quick.workspace.label'), desc: t('quick.workspace.desc'), path: '/workspace', color: '#38bdf8' },
                { icon: '👥', label: t('quick.teams.label'), desc: t('quick.teams.desc'), path: '/teams', color: '#a78bfa' },
                { icon: '🏢', label: t('quick.organization.label'), desc: t('quick.organization.desc'), path: '/organization', color: '#34d399' },
              ].map(item => (
                <button key={item.path} className="home-quick-btn" onClick={() => navigate(item.path)}>
                  <span className="home-quick-icon" style={{ background: item.color + '22', color: item.color }}>{item.icon}</span>
                  <div>
                    <div className="home-quick-label">{item.label}</div>
                    <div className="home-quick-desc">{item.desc}</div>
                  </div>
                  <span className="home-quick-arrow">›</span>
                </button>
              ))}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
