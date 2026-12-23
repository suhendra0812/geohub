import { useCallback, useEffect, useState } from 'react'
import { Check, LogIn, LogOut, Plus, Trash2, UserPlus, Users, X } from 'lucide-react'
import {
  createTeam,
  deleteTeam,
  fetchMembers,
  fetchTeam,
  fetchTeams,
  removeTeamMember,
  setTeamMember,
  toggleTeam,
  ApiError,
  type TeamMember
} from '../../services/api'
import type { OrgMember, PortalTeam } from '../../types/portal'
import { can } from '../../types/portal'
import { useLanguage, tx } from '../../i18n'
import { useAuth } from '../../auth'
import {
  AccessBadge,
  Avatar,
  EmptyState,
  PageHeader,
  Pager,
  SearchInput,
  Tabs,
  usePages
} from '../../components/ui'
import { alertDialog, confirmDialog } from '../../components/dialogs'

type Filter = 'all' | 'joined' | 'public'
const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error)?.message)

export function TeamsPage() {
  const { t } = useLanguage()
  const { user } = useAuth()
  const [teams, setTeams] = useState<PortalTeam[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [detail, setDetail] = useState<string | null>(null)

  const load = useCallback(
    () =>
      fetchTeams()
        .then(setTeams)
        .catch(() => {}),
    []
  )
  useEffect(() => void load(), [load])

  const list = teams.filter((tm) => {
    const s = q.toLowerCase()
    const match =
      !s ||
      tm.name.toLowerCase().includes(s) ||
      tm.description.toLowerCase().includes(s) ||
      tm.tags.some((x) => x.toLowerCase().includes(s))
    return (
      match &&
      (filter === 'all' ||
        (filter === 'joined' && tm.joined) ||
        (filter === 'public' && tm.access === 'public'))
    )
  })

  const pages = usePages(list, filter + '\n' + q)

  const toggle = async (tm: PortalTeam) => {
    try {
      const r = await toggleTeam(tm.id, tm.joined)
      setTeams((p) =>
        p.map((x) =>
          x.id === tm.id
            ? { ...x, joined: r.joined, memberCount: x.memberCount + (r.joined ? 1 : -1) }
            : x
        )
      )
    } catch (e) {
      void alertDialog({ title: tx('Gagal', 'Failed'), message: errMsg(e), danger: true })
    }
  }

  return (
    <div className="page">
      <PageHeader
        title={t('title.teams')}
        subtitle={t('teams.subtitle')}
        actions={
          can(user, 'team:create') && (
            <button className="gh-btn" onClick={() => setCreating(true)}>
              <Plus size={16} strokeWidth={1.75} /> {t('teams.create')}
            </button>
          )
        }
      />
      <Tabs
        value={filter}
        onChange={setFilter}
        items={[
          { id: 'all', label: t('teams.tab.all'), count: teams.length },
          {
            id: 'joined',
            label: t('teams.tab.joined'),
            count: teams.filter((x) => x.joined).length
          },
          { id: 'public', label: t('teams.tab.public') }
        ]}
      />
      <div className="toolbar">
        <SearchInput value={q} onChange={setQ} placeholder={t('teams.searchPlaceholder')} />
        <span className="toolbar-count">{t('teams.count', { n: list.length })}</span>
      </div>

      {list.length === 0 ? (
        <EmptyState icon={Users} title={t('teams.empty')} />
      ) : (
        <div className="card-grid">
          {pages.shown.map((tm) => (
            <article key={tm.id} className="team-card">
              <div className="team-card-head">
                <Avatar name={tm.name} size={40} />
                <div className="team-card-badges">
                  <AccessBadge access={tm.access} label={t('access.' + tm.access)} />
                  {tm.joined && (
                    <span className="ui-badge success">
                      <Check size={12} strokeWidth={2} />{' '}
                      {tm.myRole === 'manager'
                        ? tx('Pengelola', 'Manager')
                        : t('teams.joinedBadge')}
                    </span>
                  )}
                </div>
              </div>
              <h3 className="team-card-name">{tm.name}</h3>
              <p className="team-card-desc">{tm.description || '—'}</p>
              <div className="team-card-stats">
                <span>
                  <b>{tm.memberCount}</b> {t('teams.member')}
                </span>
                <span>
                  <b>{tm.assetCount}</b> {t('teams.asset')}
                </span>
                <span className="meta-dim">
                  {tm.open ? tx('Terbuka', 'Open') : tx('Tertutup', 'Closed')}
                </span>
              </div>
              <div className="team-card-actions">
                <button className="gh-btn ghost small" onClick={() => setDetail(tm.id)}>
                  {t('teams.detail')}
                </button>
                {tm.joined ? (
                  <button className="gh-btn ghost small" onClick={() => void toggle(tm)}>
                    <LogOut size={14} strokeWidth={1.75} /> {t('teams.leave')}
                  </button>
                ) : tm.open ? (
                  <button className="gh-btn small" onClick={() => void toggle(tm)}>
                    <LogIn size={14} strokeWidth={1.75} /> {t('teams.join')}
                  </button>
                ) : (
                  <span className="meta-dim small">
                    {tx('Minta pengelola menambahkan Anda', 'Ask a manager to add you')}
                  </span>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      <Pager {...pages.pager} />

      {creating && (
        <CreateTeamDialog
          onClose={() => setCreating(false)}
          onCreated={() => (setCreating(false), void load())}
        />
      )}
      {detail && (
        <TeamDialog id={detail} onClose={() => setDetail(null)} onChanged={() => void load()} />
      )}
    </div>
  )
}

function CreateTeamDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [access, setAccess] = useState('org')
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const submit = async () => {
    try {
      await createTeam({ name: name.trim(), description, access, open })
      onCreated()
    } catch (e) {
      setErr(errMsg(e) ?? tx('Gagal', 'Failed'))
    }
  }
  return (
    <div className="gh-modal-backdrop" onClick={onClose}>
      <div className="gh-modal narrow" onClick={(e) => e.stopPropagation()}>
        <div className="gh-modal-head">
          <div className="gh-modal-title">{tx('Tim baru', 'New team')}</div>
          <button className="ui-icon-btn" onClick={onClose} aria-label={tx('Tutup', 'Close')}>
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>
        <div className="gh-modal-body form-stack">
          <label>
            {tx('Nama tim', 'Team name')}
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </label>
          <label>
            {tx('Deskripsi', 'Description')}
            <textarea
              className="input"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <label>
            {tx('Visibilitas', 'Visibility')}
            <select className="input" value={access} onChange={(e) => setAccess(e.target.value)}>
              <option value="private">
                {tx('Privat — hanya anggota', 'Private — members only')}
              </option>
              <option value="org">{tx('Organisasi', 'Organization')}</option>
              <option value="public">{tx('Publik', 'Public')}</option>
            </select>
          </label>
          <label className="gh-check">
            <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />{' '}
            {tx(
              'Anggota organisasi boleh bergabung sendiri',
              'Organization members may join on their own'
            )}
          </label>
          {err && <div className="gh-alert err">{err}</div>}
          <div className="dialog-actions">
            <button className="gh-btn ghost" onClick={onClose}>
              {tx('Batal', 'Cancel')}
            </button>
            <button className="gh-btn" disabled={!name.trim()} onClick={() => void submit()}>
              {tx('Buat tim', 'Create team')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function TeamDialog({
  id,
  onClose,
  onChanged
}: {
  id: string
  onClose: () => void
  onChanged: () => void
}) {
  const { user } = useAuth()
  const [data, setData] = useState<{
    team: PortalTeam
    members: TeamMember[]
    can_manage: boolean
  } | null>(null)
  const [org, setOrg] = useState<OrgMember[]>([])
  const [pick, setPick] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(
    () =>
      fetchTeam(id)
        .then(setData)
        .catch((e) => setErr(errMsg(e) ?? tx('Gagal', 'Failed'))),
    [id]
  )
  useEffect(() => {
    void load()
    fetchMembers()
      .then(setOrg)
      .catch(() => {})
  }, [load])

  const act = async (fn: () => Promise<unknown>) => {
    setErr(null)
    try {
      await fn()
      await load()
      onChanged()
    } catch (e) {
      setErr(errMsg(e) ?? tx('Gagal', 'Failed'))
    }
  }

  const pages = usePages(data?.members ?? [])
  const inTeam = new Set(data?.members.map((m) => m.user_id))
  return (
    <div className="gh-modal-backdrop" onClick={onClose}>
      <div className="gh-modal" onClick={(e) => e.stopPropagation()}>
        <div className="gh-modal-head">
          <div>
            <div className="gh-modal-title">{data?.team.name ?? tx('Tim', 'Team')}</div>
            <div className="gh-muted small">{data?.team.description}</div>
          </div>
          <button className="ui-icon-btn" onClick={onClose} aria-label={tx('Tutup', 'Close')}>
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>
        <div className="gh-modal-body">
          {err && <div className="gh-alert err">{err}</div>}
          {data?.can_manage && (
            <div className="gh-row">
              <select className="input" value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">{tx('Tambah anggota…', 'Add member…')}</option>
                {org
                  .filter((m) => !inTeam.has(m.id) && m.status === 'active')
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} (@{m.username})
                    </option>
                  ))}
              </select>
              <button
                className="gh-btn"
                disabled={!pick}
                onClick={() => void act(async () => (await setTeamMember(id, pick), setPick('')))}
              >
                <UserPlus size={15} strokeWidth={1.75} /> {tx('Tambah', 'Add')}
              </button>
            </div>
          )}
          <table className="gh-table">
            <tbody>
              {pages.shown.map((m) => (
                <tr key={m.user_id}>
                  <td>
                    <div className="cell-title">
                      <Avatar name={m.display_name} size={28} />
                      <span>
                        {m.display_name} <span className="meta-dim">@{m.username}</span>
                      </span>
                    </div>
                  </td>
                  <td>
                    {data?.can_manage && m.user_id !== user?.id ? (
                      <select
                        className="input sm"
                        value={m.role}
                        onChange={(e) =>
                          void act(() =>
                            setTeamMember(id, m.user_id, e.target.value as 'member' | 'manager')
                          )
                        }
                      >
                        <option value="member">{tx('Anggota', 'Member')}</option>
                        <option value="manager">{tx('Pengelola', 'Manager')}</option>
                      </select>
                    ) : (
                      <span className="ui-badge">
                        {m.role === 'manager'
                          ? tx('Pengelola', 'Manager')
                          : tx('Anggota', 'Member')}
                      </span>
                    )}
                  </td>
                  <td className="row-actions">
                    {data?.can_manage && m.user_id !== user?.id && (
                      <button
                        className="ui-icon-btn sm"
                        title={tx('Keluarkan', 'Remove')}
                        onClick={() => void act(() => removeTeamMember(id, m.user_id))}
                      >
                        <X size={15} strokeWidth={1.75} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager {...pages.pager} />
          {data?.can_manage && (
            <div className="dialog-actions">
              <button
                className="gh-btn ghost danger-text"
                onClick={async () => {
                  const ok = await confirmDialog({
                    title: tx('Hapus tim ini?', 'Delete this team?'),
                    message: tx(
                      'Akses yang dibagikan ke tim akan hilang.',
                      'Access shared with the team will be lost.'
                    ),
                    confirmLabel: tx('Hapus tim', 'Delete team'),
                    danger: true
                  })
                  if (ok) void deleteTeam(id).then(() => (onChanged(), onClose()))
                }}
              >
                <Trash2 size={15} strokeWidth={1.75} /> {tx('Hapus tim', 'Delete team')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
