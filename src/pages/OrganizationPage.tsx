import React, { useState } from 'react';
import { MOCK_MEMBERS, CURRENT_USER } from '../services/mockData';
import { useLanguage } from '../i18n';

type OrganizationTab = 'overview' | 'members' | 'access' | 'settings';

export function OrganizationPage() {
  const { t, lang, setLang } = useLanguage();
  const [activeTab, setActiveTab] = useState<OrganizationTab>('overview');
  const [memberSearch, setMemberSearch] = useState('');

  const filteredMembers = MOCK_MEMBERS.filter(m =>
    m.name.toLowerCase().includes(memberSearch.toLowerCase()) ||
    m.email.toLowerCase().includes(memberSearch.toLowerCase()) ||
    m.username.toLowerCase().includes(memberSearch.toLowerCase())
  );

  const tabs: { id: OrganizationTab; label: string; icon: string }[] = [
    { id: 'overview', label: t('org.tab.overview'), icon: '📊' },
    { id: 'members', label: t('org.tab.members'), icon: '👥' },
    { id: 'access', label: t('org.tab.access'), icon: '🔑' },
    { id: 'settings', label: t('settings.tab'), icon: '⚙️' },
  ];

  return (
    <div className="page-organization">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('title.organization')}</h1>
          <p className="page-subtitle">{t('org.subtitle')}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="ws-tabs">
        {tabs.map(t => (
          <button
            key={t.id}
            className={`ws-tab ${activeTab === t.id ? 'ws-tab--active' : ''}`}
            onClick={() => setActiveTab(t.id)}
          >
            <span>{t.icon}</span> {t.label}
          </button>
        ))}
      </div>

      {/* Overview Tab */}
      {activeTab === 'overview' && (
        <div className="ent-overview">
          <div className="ent-org-card">
            <div className="ent-org-logo">🌐</div>
            <div className="ent-org-info">
              <h2 className="ent-org-name">GeoHub Indonesia</h2>
              <p className="ent-org-desc">Platform geospasial terpadu untuk pemerintah, lembaga riset, dan publik Indonesia.</p>
              <div className="ent-org-meta">
                <span>📍 Jakarta, Indonesia</span>
                <span>🗓 Berdiri: 15 Januari 2024</span>
                <span>🌐 geohub.id</span>
              </div>
            </div>
          </div>

          <div className="ent-stats-grid">
            {[
              { label: t('org.stat.totalMembers'), value: MOCK_MEMBERS.length, icon: '👤', color: '#0284c7' },
              { label: t('org.stat.totalAssets'), value: '127', icon: '📦', color: '#059669' },
              { label: t('org.stat.totalTeams'), value: '6', icon: '👥', color: '#7c3aed' },
              { label: t('org.stat.storage'), value: '4.2 GB', icon: '💾', color: '#d97706' },
            ].map(s => (
              <div key={s.label} className="ent-stat-card">
                <div className="ent-stat-icon" style={{ color: s.color }}>{s.icon}</div>
                <div className="ent-stat-value" style={{ color: s.color }}>{s.value}</div>
                <div className="ent-stat-label">{s.label}</div>
              </div>
            ))}
          </div>

          <div className="ent-storage-section">
            <h3>{t('org.storage.title')}</h3>
            <div className="ent-storage-bar">
              <div className="ent-storage-used" style={{ width: '42%' }} />
            </div>
            <div className="ent-storage-legend">
              <span>{t('org.storage.used', { used: '4.2 GB', total: '10 GB' })}</span>
              <span>{t('org.storage.available', { n: 58 })}</span>
            </div>
          </div>
        </div>
      )}

      {/* Members Tab */}
      {activeTab === 'members' && (
        <div className="ent-members">
          <div className="ws-toolbar">
            <div className="ws-search-wrap">
              <svg className="ws-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                className="ws-search"
                placeholder={t('org.members.searchPlaceholder')}
                value={memberSearch}
                onChange={e => setMemberSearch(e.target.value)}
              />
            </div>
            <div className="page-header-actions">
              <button className="btn-secondary">📤 {t('org.members.export')}</button>
              <button className="btn-primary">＋ {t('org.members.invite')}</button>
            </div>
          </div>

          <div className="ent-members-table">
            <table className="members-table">
              <thead>
                <tr>
                  <th>{t('org.members.colMember')}</th>
                  <th>{t('org.members.colAccess')}</th>
                  <th>{t('org.members.colStatus')}</th>
                  <th>{t('org.members.colLastLogin')}</th>
                  <th>{t('org.members.colJoined')}</th>
                  <th>{t('org.members.colAction')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredMembers.map(member => (
                  <tr key={member.id} className={member.id === CURRENT_USER.id ? 'members-table-row--current' : ''}>
                    <td>
                      <div className="member-cell">
                        <div className="member-avatar">{member.name.charAt(0).toUpperCase()}</div>
                        <div className="member-info">
                          <span className="member-name">{member.name}</span>
                          <span className="member-email">{member.email}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`access-badge access-badge--${member.accessLevel}`}>
                        {t('accessLevel.' + member.accessLevel)}
                      </span>
                    </td>
                    <td>
                      <span className={`status-badge status-badge--${member.status}`}>
                        {t('statusLabel.' + member.status)}
                      </span>
                    </td>
                    <td className="member-meta">
                      {member.lastLogin === '—' ? '—' : new Date(member.lastLogin).toLocaleDateString('id-ID')}
                    </td>
                    <td className="member-meta">
                      {new Date(member.joinedAt).toLocaleDateString('id-ID')}
                    </td>
                    <td>
                      {member.id !== CURRENT_USER.id && (
                        <div className="member-actions">
                          <button className="asset-action-btn" title={t('org.members.edit')}>✏️</button>
                          <button className="asset-action-btn" title={t('org.members.disable')}>🔒</button>
                        </div>
                      )}
                      {member.id === CURRENT_USER.id && <span className="member-you-badge">{t('org.members.you')}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Access Levels Tab */}
      {activeTab === 'access' && (
        <div className="ent-access">
          <p className="page-subtitle" style={{ marginBottom: '24px' }}>
            {t('org.access.subtitle')}
          </p>
          <div className="access-levels-grid">
            {[
              { level: 'admin', label: t('accessLevel.admin'), icon: '👑', color: '#dc2626', perms: t('org.access.perms.admin') as unknown as string[] },
              { level: 'publisher', label: t('accessLevel.publisher'), icon: '✍️', color: '#0284c7', perms: t('org.access.perms.publisher') as unknown as string[] },
              { level: 'member', label: t('accessLevel.member'), icon: '👤', color: '#059669', perms: t('org.access.perms.member') as unknown as string[] },
              { level: 'viewer', label: t('accessLevel.viewer'), icon: '👁', color: '#6b7280', perms: t('org.access.perms.viewer') as unknown as string[] },
            ].map(al => (
              <div key={al.level} className="access-level-card">
                <div className="access-level-header" style={{ borderColor: al.color }}>
                  <span className="access-level-icon">{al.icon}</span>
                  <span className="access-level-name" style={{ color: al.color }}>{al.label}</span>
                </div>
                <ul className="access-level-perms">
                  {al.perms.map((p, i) => <li key={i}><span className="access-perm-check">✓</span> {p}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Settings Tab */}
      {activeTab === 'settings' && (
        <div className="ent-settings">
          <div className="settings-section">
            <h3 className="settings-section-title">{t('settings.title')}</h3>
            <p className="page-subtitle" style={{ marginBottom: '16px' }}>{t('settings.subtitle')}</p>
            <div className="settings-form">
              <div className="settings-field">
                <label>{t('settings.language')}</label>
                <div className="settings-language-picker">
                  <button
                    className={`language-option ${lang === 'id' ? 'language-option--active' : ''}`}
                    onClick={() => setLang('id')}
                  >
                    <span className="language-flag">🇮🇩</span>
                    <span>
                      <span className="language-option-title">{t('settings.languageId')}</span>
                      <span className="language-option-sub">Bahasa</span>
                    </span>
                    {lang === 'id' && <span className="language-check">✓</span>}
                  </button>
                  <button
                    className={`language-option ${lang === 'en' ? 'language-option--active' : ''}`}
                    onClick={() => setLang('en')}
                  >
                    <span className="language-flag">🇬🇧</span>
                    <span>
                      <span className="language-option-title">{t('settings.languageEn')}</span>
                      <span className="language-option-sub">Language</span>
                    </span>
                    {lang === 'en' && <span className="language-check">✓</span>}
                  </button>
                </div>
                <p className="settings-hint">{t('settings.languageDesc')}</p>
              </div>
            </div>
          </div>

          <div className="settings-section">
            <h3 className="settings-section-title">{t('settings.orgProfile')}</h3>
            <div className="settings-form">
              <div className="settings-field">
                <label>{t('settings.orgName')}</label>
                <input className="settings-input" defaultValue="GeoHub Indonesia" />
              </div>
              <div className="settings-field">
                <label>{t('settings.orgDesc')}</label>
                <textarea className="settings-textarea" defaultValue="Platform geospasial terpadu untuk pemerintah, lembaga riset, dan publik Indonesia." />
              </div>
              <div className="settings-field">
                <label>{t('settings.orgWebsite')}</label>
                <input className="settings-input" defaultValue="https://geohub.id" />
              </div>
            </div>
          </div>
          <div className="settings-section">
            <h3 className="settings-section-title">{t('settings.security')}</h3>
            <div className="settings-toggles">
              {[
                { label: t('settings.security.2fa'), defaultOn: true },
                { label: t('settings.security.selfRegister'), defaultOn: false },
                { label: t('settings.security.publicDir'), defaultOn: true },
                { label: t('settings.security.auditLog'), defaultOn: true },
              ].map(toggle => (
                <div key={toggle.label} className="settings-toggle-row">
                  <span>{toggle.label}</span>
                  <div className={`toggle-switch ${toggle.defaultOn ? 'toggle-switch--on' : ''}`} />
                </div>
              ))}
            </div>
          </div>
          <button className="btn-primary">{t('settings.save')}</button>
          <div className="mockup-notice" style={{ marginTop: '24px' }}>
            <span>🛠️</span>
            <span>{t('settings.mockup')}</span>
          </div>
        </div>
      )}
    </div>
  );
}
