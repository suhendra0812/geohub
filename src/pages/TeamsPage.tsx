import React, { useState } from 'react';
import { MOCK_TEAMS } from '../services/mockData';
import { PortalTeam } from '../types/portal';
import { useLanguage } from '../i18n';

export function TeamsPage() {
  const { t } = useLanguage();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'joined' | 'public'>('all');

  const filteredTeams = MOCK_TEAMS.filter(t => {
    const matchSearch = t.name.toLowerCase().includes(search.toLowerCase()) ||
      t.description.toLowerCase().includes(search.toLowerCase()) ||
      t.tags.some(tag => tag.toLowerCase().includes(search.toLowerCase()));
    const matchFilter = filter === 'all' || (filter === 'joined' && t.joined) || (filter === 'public' && t.access === 'public');
    return matchSearch && matchFilter;
  });

  return (
    <div className="page-teams">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('title.teams')}</h1>
          <p className="page-subtitle">{t('teams.subtitle')}</p>
        </div>
        <button className="btn-primary">＋ {t('teams.create')}</button>
      </div>

      {/* Filter Tabs */}
      <div className="ws-tabs">
        {[
          { id: 'all', label: t('teams.tab.all'), icon: '👥' },
          { id: 'joined', label: t('teams.tab.joined'), icon: '✅' },
          { id: 'public', label: t('teams.tab.public'), icon: '🌐' },
        ].map(tab => (
          <button
            key={tab.id}
            className={`ws-tab ${filter === tab.id ? 'ws-tab--active' : ''}`}
            onClick={() => setFilter(tab.id as 'all' | 'joined' | 'public')}
          >
            <span>{tab.icon}</span> {tab.label}
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="ws-toolbar">
        <div className="ws-search-wrap">
          <svg className="ws-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            className="ws-search"
            placeholder={t('teams.searchPlaceholder')}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <p className="ws-count" style={{ margin: 0 }}>{t('teams.count', { n: filteredTeams.length })}</p>
      </div>

      {/* Teams Grid */}
      <div className="teams-grid">
        {filteredTeams.map(team => (
          <TeamCard key={team.id} team={team} />
        ))}
      </div>

      {filteredTeams.length === 0 && (
        <div className="ws-empty">
          <div className="ws-empty-icon">🔍</div>
          <p>{t('teams.empty')}</p>
          <button className="btn-secondary" onClick={() => { setSearch(''); setFilter('all'); }}>{t('teams.reset')}</button>
        </div>
      )}

      <div className="mockup-notice">
        <span>🛠️</span>
        <span>{t('teams.mockup')}</span>
      </div>
    </div>
  );
}

function TeamCard({ team }: { team: PortalTeam }) {
  const { t } = useLanguage();
  const [joined, setJoined] = useState(team.joined);

  const accessConfig: Record<string, { icon: string; cls: string }> = {
    private: { icon: '🔒', cls: 'access--private' },
    org: { icon: '🏢', cls: 'access--org' },
    public: { icon: '🌐', cls: 'access--public' },
  };
  const acc = accessConfig[team.access];

  return (
    <div className={`team-card ${joined ? 'team-card--joined' : ''}`}>
      <div className="team-card-header">
        <div className="team-card-avatar">
          {team.name.charAt(0).toUpperCase()}
        </div>
        <div className="team-card-access">
          <span className={`asset-badge ${acc.cls}`}>{acc.icon} {t('access.' + team.access)}</span>
          {joined && <span className="team-joined-badge">✅ {t('teams.joinedBadge')}</span>}
        </div>
      </div>
      <div className="team-card-body">
        <h3 className="team-card-name">{team.name}</h3>
        <p className="team-card-desc">{team.description}</p>
        <div className="team-card-tags">
          {team.tags.map(tag => <span key={tag} className="asset-tag">#{tag}</span>)}
        </div>
      </div>
      <div className="team-card-stats">
        <div className="team-stat">
          <span className="team-stat-value">{team.memberCount}</span>
          <span className="team-stat-label">{t('teams.member')}</span>
        </div>
        <div className="team-stat-divider" />
        <div className="team-stat">
          <span className="team-stat-value">{team.assetCount}</span>
          <span className="team-stat-label">{t('teams.asset')}</span>
        </div>
      </div>
      <div className="team-card-actions">
        <button className="btn-secondary btn--sm">{t('teams.detail')}</button>
        {joined ? (
          <button className="btn-danger btn--sm" onClick={() => setJoined(false)}>{t('teams.leave')}</button>
        ) : (
          <button className="btn-primary btn--sm" onClick={() => setJoined(true)}>
            {team.access === 'private' ? `📩 ${t('teams.requestJoin')}` : `＋ ${t('teams.join')}`}
          </button>
        )}
      </div>
    </div>
  );
}
