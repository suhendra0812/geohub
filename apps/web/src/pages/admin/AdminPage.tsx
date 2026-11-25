import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  createMember,
  fetchAudit,
  fetchMembers,
  fetchPrivilegeCatalog,
  updateMember,
  type AuditEntry,
} from '../../services/api';
import { useAuth } from '../../auth';
import { can, type OrgMember } from '../../types/portal';

const ROLES = ['viewer', 'member', 'publisher', 'admin'] as const;
const err = (e: unknown) => (e instanceof ApiError ? e.message : String((e as Error)?.message ?? e));

export function AdminPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<'users' | 'audit'>('users');
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [catalog, setCatalog] = useState<{ privileges: string[]; roles: { role: string; privileges: string[] }[] } | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [actionFilter, setActionFilter] = useState('');
  const [editing, setEditing] = useState<OrgMember | null>(null);
  const [form, setForm] = useState({ username: '', email: '', display_name: '', password: '', role: 'member' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setMembers(await fetchMembers());
      setCatalog(await fetchPrivilegeCatalog());
    } catch (e) {
      setMsg({ ok: false, text: err(e) });
    }
  }, []);
  const loadAudit = useCallback(async (before?: number) => {
    try {
      const rows = await fetchAudit({ action: actionFilter || undefined, before, limit: 100 });
      setAudit((prev) => (before ? [...prev, ...rows] : rows));
    } catch (e) {
      setMsg({ ok: false, text: err(e) });
    }
  }, [actionFilter]);

  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (tab === 'audit') void loadAudit();
  }, [tab, loadAudit]);

  if (!can(user, 'users:admin')) return <div className="page-settings"><p>Halaman ini khusus administrator.</p></div>;

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: err(e) });
    }
  };

  const roleDefaults = (role: string) => new Set(catalog?.roles.find((r) => r.role === role)?.privileges ?? []);

  return (
    <div className="page-settings">
      <div className="page-header">
        <div>
          <h1 className="page-title">Administrasi</h1>
          <p className="page-subtitle">Pengguna, peran, hak akses granular, dan jejak audit organisasi.</p>
        </div>
      </div>
      <div className="gh-tabs">
        <button className={tab === 'users' ? 'active' : ''} onClick={() => setTab('users')}>
          Pengguna
        </button>
        <button className={tab === 'audit' ? 'active' : ''} onClick={() => setTab('audit')}>
          Audit log
        </button>
      </div>
      {msg && <div className={`gh-alert ${msg.ok ? '' : 'err'}`}>{msg.text}</div>}

      {tab === 'users' && (
        <>
          <section className="gh-card">
            <h3>Tambah pengguna</h3>
            <div className="gh-row">
              <input placeholder="username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
              <input placeholder="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              <input placeholder="nama tampilan" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
              <input type="password" placeholder="kata sandi awal (≥10)" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                {ROLES.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
              <button
                className="gh-btn"
                onClick={() =>
                  act(async () => {
                    await createMember(form);
                    setForm({ username: '', email: '', display_name: '', password: '', role: 'member' });
                  }, 'Pengguna dibuat.')
                }
              >
                Tambah
              </button>
            </div>
          </section>

          <section className="gh-card">
            <table className="gh-table">
              <thead>
                <tr>
                  <th>Pengguna</th>
                  <th>Peran</th>
                  <th>Status</th>
                  <th>Login terakhir</th>
                  <th>Aset</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <b>{m.name}</b> <span className="gh-muted">@{m.username}</span>
                      <div className="gh-muted small">{m.email}</div>
                    </td>
                    <td>
                      <select value={m.accessLevel} disabled={m.id === user?.id} onChange={(e) => act(() => updateMember(m.id, { role: e.target.value }), 'Peran diperbarui.')}>
                        {ROLES.map((r) => (
                          <option key={r}>{r}</option>
                        ))}
                      </select>
                    </td>
                    <td><span className={`ui-badge ${m.status === 'active' ? 'success' : m.status === 'locked' ? 'warning' : ''}`}>{m.status === 'active' ? 'Aktif' : m.status === 'locked' ? 'Terkunci' : 'Nonaktif'}</span></td>
                    <td className="gh-muted">{m.lastLogin ? new Date(m.lastLogin).toLocaleString() : '—'}</td>
                    <td>{m.assetCount ?? 0}</td>
                    <td className="gh-actions">
                      <button className="gh-btn ghost small" onClick={() => setEditing(m)}>
                        Hak akses
                      </button>
                      {m.status === 'locked' && (
                        <button className="gh-btn ghost small" onClick={() => act(() => updateMember(m.id, { unlock: true }), 'Akun dibuka.')}>
                          Buka kunci
                        </button>
                      )}
                      {m.id !== user?.id && (
                        <button
                          className="gh-btn ghost small"
                          onClick={() =>
                            act(
                              () => updateMember(m.id, { is_active: m.status === 'disabled' }),
                              m.status === 'disabled' ? 'Akun diaktifkan.' : 'Akun dinonaktifkan; sesi & API key dicabut.',
                            )
                          }
                        >
                          {m.status === 'disabled' ? 'Aktifkan' : 'Nonaktifkan'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {editing && catalog && (
            <section className="gh-card">
              <h3>Hak akses: {editing.name}</h3>
              <p className="gh-muted small">
                Default dari peran <b>{editing.accessLevel}</b>. Centang untuk menambah, hapus centang untuk mencabut secara individual.
              </p>
              <PrivilegeEditor
                all={catalog.privileges}
                defaults={roleDefaults(editing.accessLevel)}
                granted={editing.privilegesGranted ?? []}
                revoked={editing.privilegesRevoked ?? []}
                onSave={(granted, revoked) =>
                  act(async () => {
                    await updateMember(editing.id, { privileges_granted: granted, privileges_revoked: revoked });
                    setEditing(null);
                  }, 'Hak akses disimpan.')
                }
                onCancel={() => setEditing(null)}
              />
            </section>
          )}
        </>
      )}

      {tab === 'audit' && (
        <section className="gh-card">
          <div className="gh-row">
            <input placeholder="filter aksi, mis. asset. / auth." value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} />
            <button className="gh-btn ghost" onClick={() => void loadAudit()}>
              Muat
            </button>
          </div>
          <table className="gh-table">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Pelaku</th>
                <th>Aksi</th>
                <th>Target</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {audit.map((a) => (
                <tr key={a.id} title={JSON.stringify(a.details)}>
                  <td className="gh-muted">{new Date(a.created_at).toLocaleString()}</td>
                  <td>
                    {a.actor_name || '—'} {a.credential === 'api_key' && <span className="gh-pill">API key</span>}
                  </td>
                  <td>
                    <code className="gh-code">{a.action}</code>
                  </td>
                  <td>{a.target_name ?? a.target_type ?? ''}</td>
                  <td className="gh-muted">{a.ip ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {audit.length >= 100 && (
            <button className="gh-btn ghost" onClick={() => void loadAudit(audit[audit.length - 1].id)}>
              Muat lebih lama
            </button>
          )}
        </section>
      )}
    </div>
  );
}

function PrivilegeEditor(props: {
  all: string[];
  defaults: Set<string>;
  granted: string[];
  revoked: string[];
  onSave: (granted: string[], revoked: string[]) => void;
  onCancel: () => void;
}) {
  const initial = new Set(props.all.filter((p) => (props.defaults.has(p) || props.granted.includes(p)) && !props.revoked.includes(p)));
  const [eff, setEff] = useState<Set<string>>(initial);
  const toggle = (p: string) => setEff((s) => {
    const n = new Set(s);
    if (n.has(p)) n.delete(p);
    else n.add(p);
    return n;
  });
  return (
    <>
      <div className="gh-chips">
        {props.all.map((p) => (
          <label key={p} className={`gh-chip ${props.defaults.has(p) ? '' : 'extra'}`}>
            <input type="checkbox" checked={eff.has(p)} onChange={() => toggle(p)} /> {p}
          </label>
        ))}
      </div>
      <div className="gh-row">
        <button
          className="gh-btn"
          onClick={() =>
            props.onSave(
              props.all.filter((p) => eff.has(p) && !props.defaults.has(p)),
              props.all.filter((p) => !eff.has(p) && props.defaults.has(p)),
            )
          }
        >
          Simpan
        </button>
        <button className="gh-btn ghost" onClick={props.onCancel}>
          Batal
        </button>
      </div>
    </>
  );
}
