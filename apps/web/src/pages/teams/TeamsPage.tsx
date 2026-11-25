import { useCallback, useEffect, useState } from 'react';
import { Check, LogIn, LogOut, Plus, Trash2, UserPlus, Users, X } from 'lucide-react';
import { createTeam, deleteTeam, fetchMembers, fetchTeam, fetchTeams, removeTeamMember, setTeamMember, toggleTeam, ApiError, type TeamMember } from '../../services/api';
import type { OrgMember, PortalTeam } from '../../types/portal';
import { can } from '../../types/portal';
import { useLanguage } from '../../i18n';
import { useAuth } from '../../auth';
import { AccessBadge, Avatar, EmptyState, PageHeader, SearchInput, Tabs } from '../../components/ui';

type Filter = 'all' | 'joined' | 'public';
const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error)?.message);

export function TeamsPage() {
  const { t } = useLanguage();
  const { user } = useAuth();
  const [teams, setTeams] = useState<PortalTeam[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);

  const load = useCallback(() => fetchTeams().then(setTeams).catch(() => {}), []);
  useEffect(() => void load(), [load]);

  const list = teams.filter((tm) => {
    const s = q.toLowerCase();
    const match = !s || tm.name.toLowerCase().includes(s) || tm.description.toLowerCase().includes(s) || tm.tags.some((x) => x.toLowerCase().includes(s));
    return match && (filter === 'all' || (filter === 'joined' && tm.joined) || (filter === 'public' && tm.access === 'public'));
  });

  const toggle = async (tm: PortalTeam) => {
    try {
      const r = await toggleTeam(tm.id, tm.joined);
      setTeams((p) => p.map((x) => (x.id === tm.id ? { ...x, joined: r.joined, memberCount: x.memberCount + (r.joined ? 1 : -1) } : x)));
    } catch (e) {
      alert(errMsg(e));
    }
  };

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
          { id: 'joined', label: t('teams.tab.joined'), count: teams.filter((x) => x.joined).length },
          { id: 'public', label: t('teams.tab.public') },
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
          {list.map((tm) => (
            <article key={tm.id} className="team-card">
              <div className="team-card-head">
                <Avatar name={tm.name} size={40} />
                <div className="team-card-badges">
                  <AccessBadge access={tm.access} label={t('access.' + tm.access)} />
                  {tm.joined && (
                    <span className="ui-badge success">
                      <Check size={12} strokeWidth={2} /> {tm.myRole === 'manager' ? 'Pengelola' : t('teams.joinedBadge')}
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
                <span className="meta-dim">{tm.open ? 'Terbuka' : 'Tertutup'}</span>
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
                  <span className="meta-dim small">Minta pengelola menambahkan Anda</span>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {creating && <CreateTeamDialog onClose={() => setCreating(false)} onCreated={() => (setCreating(false), void load())} />}
      {detail && <TeamDialog id={detail} onClose={() => setDetail(null)} onChanged={() => void load()} />}
    </div>
  );
}

function CreateTeamDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [access, setAccess] = useState('org');
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    try {
      await createTeam({ name: name.trim(), description, access, open });
      onCreated();
    } catch (e) {
      setErr(errMsg(e) ?? 'Gagal');
    }
  };
  return (
    <div className="gh-modal-backdrop" onClick={onClose}>
      <div className="gh-modal narrow" onClick={(e) => e.stopPropagation()}>
        <div className="gh-modal-head">
          <div className="gh-modal-title">Tim baru</div>
          <button className="ui-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>
        <div className="gh-modal-body form-stack">
          <label>
            Nama tim
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </label>
          <label>
            Deskripsi
            <textarea className="input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label>
            Visibilitas
            <select className="input" value={access} onChange={(e) => setAccess(e.target.value)}>
              <option value="private">Privat — hanya anggota</option>
              <option value="org">Organisasi</option>
              <option value="public">Publik</option>
            </select>
          </label>
          <label className="gh-check">
            <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> Anggota organisasi boleh bergabung sendiri
          </label>
          {err && <div className="gh-alert err">{err}</div>}
          <div className="dialog-actions">
            <button className="gh-btn ghost" onClick={onClose}>
              Batal
            </button>
            <button className="gh-btn" disabled={!name.trim()} onClick={() => void submit()}>
              Buat tim
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function TeamDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { user } = useAuth();
  const [data, setData] = useState<{ team: PortalTeam; members: TeamMember[]; can_manage: boolean } | null>(null);
  const [org, setOrg] = useState<OrgMember[]>([]);
  const [pick, setPick] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => fetchTeam(id).then(setData).catch((e) => setErr(errMsg(e) ?? 'Gagal')), [id]);
  useEffect(() => {
    void load();
    fetchMembers().then(setOrg).catch(() => {});
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      await load();
      onChanged();
    } catch (e) {
      setErr(errMsg(e) ?? 'Gagal');
    }
  };

  const inTeam = new Set(data?.members.map((m) => m.user_id));
  return (
    <div className="gh-modal-backdrop" onClick={onClose}>
      <div className="gh-modal" onClick={(e) => e.stopPropagation()}>
        <div className="gh-modal-head">
          <div>
            <div className="gh-modal-title">{data?.team.name ?? 'Tim'}</div>
            <div className="gh-muted small">{data?.team.description}</div>
          </div>
          <button className="ui-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>
        <div className="gh-modal-body">
          {err && <div className="gh-alert err">{err}</div>}
          {data?.can_manage && (
            <div className="gh-row">
              <select className="input" value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Tambah anggota…</option>
                {org
                  .filter((m) => !inTeam.has(m.id) && m.status === 'active')
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} (@{m.username})
                    </option>
                  ))}
              </select>
              <button className="gh-btn" disabled={!pick} onClick={() => void act(async () => (await setTeamMember(id, pick), setPick('')))}>
                <UserPlus size={15} strokeWidth={1.75} /> Tambah
              </button>
            </div>
          )}
          <table className="gh-table">
            <tbody>
              {data?.members.map((m) => (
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
                    {data.can_manage && m.user_id !== user?.id ? (
                      <select className="input sm" value={m.role} onChange={(e) => void act(() => setTeamMember(id, m.user_id, e.target.value as 'member' | 'manager'))}>
                        <option value="member">Anggota</option>
                        <option value="manager">Pengelola</option>
                      </select>
                    ) : (
                      <span className="ui-badge">{m.role === 'manager' ? 'Pengelola' : 'Anggota'}</span>
                    )}
                  </td>
                  <td className="row-actions">
                    {data.can_manage && m.user_id !== user?.id && (
                      <button className="ui-icon-btn sm" title="Keluarkan" onClick={() => void act(() => removeTeamMember(id, m.user_id))}>
                        <X size={15} strokeWidth={1.75} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data?.can_manage && (
            <div className="dialog-actions">
              <button
                className="gh-btn ghost danger-text"
                onClick={() => {
                  if (confirm('Hapus tim ini? Akses yang dibagikan ke tim akan hilang.')) void deleteTeam(id).then(() => (onChanged(), onClose()));
                }}
              >
                <Trash2 size={15} strokeWidth={1.75} /> Hapus tim
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
