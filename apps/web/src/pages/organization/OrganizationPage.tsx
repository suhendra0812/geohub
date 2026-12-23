import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Building2,
  Check,
  HardDrive,
  Languages,
  Layers,
  Palette,
  Settings,
  Shield,
  UserRound,
  Users
} from 'lucide-react'
import {
  fetchMembers,
  fetchOrganization,
  fetchPrivilegeCatalog,
  ApiError,
  type Org
} from '../../services/api'
import { send } from '../../services/api/http'
import type { OrgMember } from '../../types/portal'
import { can } from '../../types/portal'
import { useLanguage, tx } from '../../i18n'
import { useAuth } from '../../auth'
import { ThemeToggle } from '../../theme'
import { BrandingSettings } from '../../components/BrandingSettings'
import {
  Avatar,
  PageHeader,
  Pager,
  SearchInput,
  StatCard,
  Tabs,
  formatBytes,
  timeAgo,
  usePages
} from '../../components/ui'

type Tab = 'overview' | 'members' | 'roles' | 'settings' | 'branding'
const ROLE_ORDER = ['viewer', 'member', 'publisher', 'admin']

export function OrganizationPage() {
  const { t, lang, setLang } = useLanguage()
  const { user } = useAuth()
  const [tab, setTab] = useState<Tab>('overview')
  const [org, setOrg] = useState<Org | null>(null)
  const [members, setMembers] = useState<OrgMember[]>([])
  const [catalog, setCatalog] = useState<{
    privileges: string[]
    roles: { role: string; privileges: string[] }[]
  } | null>(null)
  const [q, setQ] = useState('')
  const [form, setForm] = useState({ name: '', description: '', website: '', location: '' })
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    fetchOrganization()
      .then((o) => {
        setOrg(o)
        setForm({
          name: o.name,
          description: o.description,
          website: o.website,
          location: o.location
        })
      })
      .catch(() => {})
    fetchMembers()
      .then(setMembers)
      .catch(() => {})
    fetchPrivilegeCatalog()
      .then(setCatalog)
      .catch(() => {})
  }, [])

  const pct =
    org && org.storage_limit ? Math.min(100, (org.storage_used / org.storage_limit) * 100) : 0
  const filtered = members.filter((m) =>
    [m.name, m.username, m.email].some((v) => v.toLowerCase().includes(q.toLowerCase()))
  )
  const memberPages = usePages(filtered, q)
  const privilegePages = usePages(catalog?.privileges ?? [])
  const isAdmin = can(user, 'org:admin')

  const save = async () => {
    setMsg(null)
    try {
      await send('PATCH', '/api/organization', {
        name: form.name,
        description: form.description,
        settings: { ...(org?.settings ?? {}), website: form.website, location: form.location }
      })
      setMsg({ ok: true, text: tx('Profil organisasi disimpan.', 'Organization profile saved.') })
    } catch (e) {
      setMsg({
        ok: false,
        text: e instanceof ApiError ? e.message : tx('Gagal menyimpan', 'Failed to save')
      })
    }
  }

  return (
    <div className="page">
      <PageHeader title={t('title.organization')} subtitle={t('org.subtitle')} />
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'overview', label: t('org.tab.overview'), icon: Building2 },
          { id: 'members', label: t('org.tab.members'), icon: Users, count: members.length },
          { id: 'roles', label: tx('Peran & hak akses', 'Roles & privileges'), icon: Shield },
          { id: 'settings', label: t('settings.tab'), icon: Settings },
          ...(isAdmin
            ? [{ id: 'branding' as const, label: tx('Branding', 'Branding'), icon: Palette }]
            : [])
        ]}
      />

      {tab === 'overview' && (
        <>
          <section className="org-hero">
            <span className="ui-icon-box lg">
              <Building2 size={22} strokeWidth={1.75} />
            </span>
            <div>
              <h2>{org?.name}</h2>
              <p>{org?.description || tx('Belum ada deskripsi.', 'No description yet.')}</p>
              <div className="org-meta">
                {org?.location && <span>{org.location}</span>}
                {org?.website && <span>{org.website}</span>}
                {org?.slug && <span className="mono">{org.slug}</span>}
              </div>
            </div>
          </section>
          <section className="stat-grid">
            <StatCard
              icon={UserRound}
              label={t('org.stat.totalMembers')}
              value={org?.member_count ?? '—'}
            />
            <StatCard
              icon={Layers}
              label={t('org.stat.totalAssets')}
              value={org?.asset_count ?? '—'}
            />
            <StatCard
              icon={Users}
              label={t('org.stat.totalTeams')}
              value={org?.team_count ?? '—'}
            />
            <StatCard
              icon={HardDrive}
              label={t('org.stat.storage')}
              value={formatBytes(org?.storage_used ?? 0)}
              hint={tx('dari {n}', 'of {n}', { n: formatBytes(org?.storage_limit ?? 0) })}
            />
          </section>
          <section className="panel">
            <div className="panel-head">{t('org.storage.title')}</div>
            <div className="progress">
              <div style={{ width: `${pct}%` }} />
            </div>
            <div className="progress-legend">
              <span>{formatBytes(org?.storage_used ?? 0)} terpakai</span>
              <span>{(100 - pct).toFixed(1)}% tersedia</span>
            </div>
          </section>
        </>
      )}

      {tab === 'members' && (
        <>
          <div className="toolbar">
            <SearchInput
              value={q}
              onChange={setQ}
              placeholder={t('org.members.searchPlaceholder')}
            />
            {can(user, 'users:admin') && (
              <Link to="/admin" className="gh-btn ghost">
                <Shield size={15} strokeWidth={1.75} /> {tx('Kelola di Admin', 'Manage in Admin')}
              </Link>
            )}
          </div>
          <div className="table-card">
            <table className="gh-table">
              <thead>
                <tr>
                  <th>{t('org.members.colMember')}</th>
                  <th>{t('org.members.colAccess')}</th>
                  <th>{t('org.members.colStatus')}</th>
                  <th>{t('org.members.colLastLogin')}</th>
                  <th className="num">{tx('Aset', 'Assets')}</th>
                </tr>
              </thead>
              <tbody>
                {memberPages.shown.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div className="cell-title">
                        <Avatar name={m.name} size={30} />
                        <span>
                          <span className="cell-strong">{m.name}</span>
                          {m.id === user?.id && (
                            <span className="ui-badge accent">{t('org.members.you')}</span>
                          )}
                          <span className="cell-sub">{m.email || '@' + m.username}</span>
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="ui-badge">{t('accessLevel.' + m.accessLevel)}</span>
                    </td>
                    <td>
                      <span
                        className={`ui-badge ${m.status === 'active' ? 'success' : m.status === 'locked' ? 'warning' : ''}`}
                      >
                        {m.status === 'active'
                          ? tx('Aktif', 'Active')
                          : m.status === 'locked'
                            ? tx('Terkunci', 'Locked')
                            : tx('Nonaktif', 'Disabled')}
                      </span>
                    </td>
                    <td className="meta-dim">{m.lastLogin ? timeAgo(m.lastLogin, lang) : '—'}</td>
                    <td className="num">{m.assetCount ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager {...memberPages.pager} />
          </div>
        </>
      )}

      {tab === 'roles' && (
        <>
          <p className="page-lead">
            {t('org.access.subtitle')} Admin dapat menambah atau mencabut hak akses per pengguna di
            halaman Admin.
          </p>
          <div className="table-card">
            <table className="gh-table matrix">
              <thead>
                <tr>
                  <th>{tx('Hak akses', 'Privileges')}</th>
                  {ROLE_ORDER.map((r) => (
                    <th key={r} className="center">
                      {t('accessLevel.' + r)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {privilegePages.shown.map((p) => (
                  <tr key={p}>
                    <td>
                      <code className="gh-code">{p}</code>
                    </td>
                    {ROLE_ORDER.map((r) => (
                      <td key={r} className="center">
                        {catalog?.roles.find((x) => x.role === r)?.privileges.includes(p) ? (
                          <Check size={16} strokeWidth={2} className="tick" />
                        ) : (
                          <span className="meta-dim">—</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager {...privilegePages.pager} />
          </div>
        </>
      )}

      {tab === 'branding' && isAdmin && <BrandingSettings />}

      {tab === 'settings' && (
        <div className="settings-grid">
          <section className="panel">
            <div className="panel-head">{tx('Tampilan', 'Appearance')}</div>
            <div className="setting-row">
              <div>
                <div className="setting-label">{tx('Tema', 'Theme')}</div>
                <div className="setting-desc">
                  {tx(
                    'Terang, gelap, atau mengikuti sistem.',
                    'Light, dark, or follow the system.'
                  )}
                </div>
              </div>
              <ThemeToggle />
            </div>
            <div className="setting-row">
              <div>
                <div className="setting-label">
                  <Languages size={14} strokeWidth={1.75} /> {t('settings.language')}
                </div>
                <div className="setting-desc">{t('settings.languageDesc')}</div>
              </div>
              <div className="seg">
                <button className={lang === 'id' ? 'active' : ''} onClick={() => setLang('id')}>
                  Indonesia
                </button>
                <button className={lang === 'en' ? 'active' : ''} onClick={() => setLang('en')}>
                  English
                </button>
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">{t('settings.orgProfile')}</div>
            {!isAdmin && (
              <p className="gh-muted small">
                {tx(
                  'Hanya admin organisasi yang dapat mengubah profil.',
                  'Only organization admins can change the profile.'
                )}
              </p>
            )}
            <div className="form-stack">
              <label>
                {t('settings.orgName')}
                <input
                  className="input"
                  disabled={!isAdmin}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>
              <label>
                {t('settings.orgDesc')}
                <textarea
                  className="input"
                  rows={3}
                  disabled={!isAdmin}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </label>
              <label>
                {t('settings.orgWebsite')}
                <input
                  className="input"
                  disabled={!isAdmin}
                  value={form.website}
                  onChange={(e) => setForm({ ...form, website: e.target.value })}
                />
              </label>
              <label>
                {tx('Lokasi', 'Location')}
                <input
                  className="input"
                  disabled={!isAdmin}
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                />
              </label>
              {msg && <div className={`gh-alert ${msg.ok ? '' : 'err'}`}>{msg.text}</div>}
              {isAdmin && (
                <div className="dialog-actions">
                  <button className="gh-btn" onClick={() => void save()}>
                    {t('settings.save')}
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
