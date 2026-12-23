import { useCallback, useEffect, useRef, useState } from 'react'
import { confirmDialog } from '../../components/dialogs'
import {
  ApiError,
  createMember,
  fetchAudit,
  fetchMembers,
  fetchPrivilegeCatalog,
  updateMember,
  type AuditEntry
} from '../../services/api'
import { useAuth } from '../../auth'
import { can, type OrgMember } from '../../types/portal'
import { tx } from '../../i18n'
import { SsoSettings } from '../../components/SsoSettings'
import { Pager, usePages } from '../../components/ui'

/** Audit entries are loaded in parts of this size. */
const AUDIT_CHUNK = 100
const ROLES = ['viewer', 'member', 'publisher', 'admin'] as const
const err = (e: unknown) => (e instanceof ApiError ? e.message : String((e as Error)?.message ?? e))

export function AdminPage() {
  const { user } = useAuth()
  const [tab, setTab] = useState<'users' | 'sso' | 'audit'>('users')
  const [members, setMembers] = useState<OrgMember[]>([])
  const [catalog, setCatalog] = useState<{
    privileges: string[]
    roles: { role: string; privileges: string[] }[]
  } | null>(null)
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [actionFilter, setActionFilter] = useState('')
  const [editing, setEditing] = useState<OrgMember | null>(null)
  const [form, setForm] = useState({
    username: '',
    email: '',
    display_name: '',
    password: '',
    role: 'member'
  })
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const memberPages = usePages(members)
  const auditPages = usePages(audit, actionFilter)
  /** The server has older entries than the ones loaded. */
  const [older, setOlder] = useState(false)
  const auditRun = useRef(0)

  const load = useCallback(async () => {
    try {
      setMembers(await fetchMembers())
      setCatalog(await fetchPrivilegeCatalog())
    } catch (e) {
      setMsg({ ok: false, text: err(e) })
    }
  }, [])
  const loadAudit = useCallback(
    async (before?: number) => {
      const run = before ? auditRun.current : ++auditRun.current
      try {
        const rows = await fetchAudit({
          action: actionFilter || undefined,
          before,
          limit: AUDIT_CHUNK
        })
        if (run !== auditRun.current) return // the filter changed meanwhile
        setOlder(rows.length === AUDIT_CHUNK)
        setAudit((prev) => (before ? [...prev, ...rows] : rows))
      } catch (e) {
        setMsg({ ok: false, text: err(e) })
      }
    },
    [actionFilter]
  )

  useEffect(() => void load(), [load])
  useEffect(() => {
    if (tab === 'audit') void loadAudit()
  }, [tab, loadAudit])
  // On the last page: get the next older entries, so there is a next page.
  const { atEnd } = auditPages
  useEffect(() => {
    if (atEnd && older && audit.length) void loadAudit(audit[audit.length - 1].id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atEnd, older, audit])

  if (!can(user, 'users:admin'))
    return (
      <div className="page-settings">
        <p>{tx('Halaman ini khusus administrator.', 'This page is for administrators only.')}</p>
      </div>
    )

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null)
    try {
      await fn()
      setMsg({ ok: true, text: ok })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: err(e) })
    }
  }

  const roleDefaults = (role: string) =>
    new Set(catalog?.roles.find((r) => r.role === role)?.privileges ?? [])

  return (
    <div className="page-settings">
      <div className="page-header">
        <div>
          <h1 className="page-title">{tx('Administrasi', 'Administration')}</h1>
          <p className="page-subtitle">
            {tx(
              'Pengguna, peran, hak akses granular, dan jejak audit organisasi.',
              "Users, roles, granular privileges and the organization's audit trail."
            )}
          </p>
        </div>
      </div>
      <div className="gh-tabs">
        <button className={tab === 'users' ? 'active' : ''} onClick={() => setTab('users')}>
          {tx('Pengguna', 'Users')}
        </button>
        <button className={tab === 'sso' ? 'active' : ''} onClick={() => setTab('sso')}>
          Single sign-on
        </button>
        <button className={tab === 'audit' ? 'active' : ''} onClick={() => setTab('audit')}>
          {tx('Audit log', tx('Audit log', 'Audit log'))}
        </button>
      </div>
      {msg && <div className={`gh-alert ${msg.ok ? '' : 'err'}`}>{msg.text}</div>}

      {tab === 'users' && (
        <>
          <section className="gh-card">
            <h3>{tx('Tambah pengguna', 'Add user')}</h3>
            <div className="gh-row">
              <input
                placeholder="username"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
              />
              <input
                placeholder="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
              <input
                placeholder={tx('nama tampilan', 'display name')}
                value={form.display_name}
                onChange={(e) => setForm({ ...form, display_name: e.target.value })}
              />
              <input
                type="password"
                placeholder={tx('kata sandi awal (≥10)', 'initial password (≥10)')}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
              <select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
              >
                {ROLES.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
              <button
                className="gh-btn"
                onClick={() =>
                  act(
                    async () => {
                      await createMember(form)
                      setForm({
                        username: '',
                        email: '',
                        display_name: '',
                        password: '',
                        role: 'member'
                      })
                    },
                    tx('Pengguna dibuat.', 'User created.')
                  )
                }
              >
                {tx('Tambah', 'Add')}
              </button>
            </div>
          </section>

          <section className="gh-card">
            <table className="gh-table">
              <thead>
                <tr>
                  <th>{tx('Pengguna', 'Users')}</th>
                  <th>{tx('Peran', 'Role')}</th>
                  <th>{tx('Status', tx('Status', 'Status'))}</th>
                  <th>{tx('Terakhir masuk', 'Last sign-in')}</th>
                  <th>{tx('Aset', 'Assets')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {memberPages.shown.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <b>{m.name}</b> <span className="gh-muted">@{m.username}</span>
                      <div className="gh-muted small">{m.email}</div>
                    </td>
                    <td>
                      <select
                        value={m.accessLevel}
                        disabled={m.id === user?.id}
                        onChange={(e) =>
                          act(
                            () => updateMember(m.id, { role: e.target.value }),
                            tx('Peran diperbarui.', 'Role updated.')
                          )
                        }
                      >
                        {ROLES.map((r) => (
                          <option key={r}>{r}</option>
                        ))}
                      </select>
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
                    <td className="gh-muted">
                      {m.lastLogin ? new Date(m.lastLogin).toLocaleString() : '—'}
                    </td>
                    <td>{m.assetCount ?? 0}</td>
                    <td className="gh-actions">
                      <button className="gh-btn ghost small" onClick={() => setEditing(m)}>
                        {tx('Hak akses', 'Privileges')}
                      </button>
                      {m.mfaEnabled && (
                        <button
                          className="gh-btn ghost small"
                          onClick={async () => {
                            const ok = await confirmDialog({
                              title: tx(
                                'Reset verifikasi dua langkah?',
                                'Reset two-step verification?'
                              ),
                              message: tx(
                                `Verifikasi dua langkah ${m.name} dihapus dan pengguna keluar dari semua perangkat.`,
                                `${m.name}'s two-step verification is removed and they are signed out everywhere.`
                              ),
                              confirmLabel: tx('Reset', 'Reset'),
                              danger: true
                            })
                            if (ok)
                              act(
                                () => updateMember(m.id, { reset_mfa: true }),
                                tx(
                                  'Verifikasi dua langkah dihapus.',
                                  'Two-step verification removed.'
                                )
                              )
                          }}
                        >
                          {tx('Reset 2FA', 'Reset 2FA')}
                        </button>
                      )}
                      {m.status === 'locked' && (
                        <button
                          className="gh-btn ghost small"
                          onClick={() =>
                            act(
                              () => updateMember(m.id, { unlock: true }),
                              tx('Akun dibuka.', 'Account unlocked.')
                            )
                          }
                        >
                          {tx('Buka kunci', 'Unlock')}
                        </button>
                      )}
                      {m.id !== user?.id && (
                        <button
                          className="gh-btn ghost small"
                          onClick={() =>
                            act(
                              () => updateMember(m.id, { is_active: m.status === 'disabled' }),
                              m.status === 'disabled'
                                ? tx('Akun diaktifkan.', 'Account enabled.')
                                : tx(
                                    'Akun dinonaktifkan; sesi & API key dicabut.',
                                    'Account disabled; sessions & API keys revoked.'
                                  )
                            )
                          }
                        >
                          {m.status === 'disabled'
                            ? tx('Aktifkan', 'Enable')
                            : tx('Nonaktifkan', 'Disable')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager {...memberPages.pager} />
          </section>

          {editing && catalog && (
            <section className="gh-card">
              <h3>
                {tx('Hak akses', 'Privileges')}: {editing.name}
              </h3>
              <p className="gh-muted small">
                {tx('Default dari peran', 'Defaults from role')} <b>{editing.accessLevel}</b>.{' '}
                {tx(
                  'Centang untuk menambah, hapus centang untuk mencabut secara individual.',
                  'Check to grant, uncheck to revoke individually.'
                )}
              </p>
              <PrivilegeEditor
                all={catalog.privileges}
                defaults={roleDefaults(editing.accessLevel)}
                granted={editing.privilegesGranted ?? []}
                revoked={editing.privilegesRevoked ?? []}
                onSave={(granted, revoked) =>
                  act(
                    async () => {
                      await updateMember(editing.id, {
                        privileges_granted: granted,
                        privileges_revoked: revoked
                      })
                      setEditing(null)
                    },
                    tx('Hak akses disimpan.', 'Privileges saved.')
                  )
                }
                onCancel={() => setEditing(null)}
              />
            </section>
          )}
        </>
      )}

      {tab === 'sso' && <SsoSettings />}

      {tab === 'audit' && (
        <section className="gh-card">
          <div className="gh-row">
            <input
              placeholder={tx(
                'filter aksi, mis. asset. / auth.',
                'filter actions, e.g. asset. / auth.'
              )}
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
            />
            <button className="gh-btn ghost" onClick={() => void loadAudit()}>
              {tx('Muat', 'Load')}
            </button>
          </div>
          <table className="gh-table">
            <thead>
              <tr>
                <th>{tx('Waktu', 'Time')}</th>
                <th>{tx('Pelaku', 'Actor')}</th>
                <th>{tx('Aksi', 'Action')}</th>
                <th>{tx('Target', tx('Target', 'Target'))}</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {auditPages.shown.map((a) => (
                <tr key={a.id} title={JSON.stringify(a.details)}>
                  <td className="gh-muted">{new Date(a.created_at).toLocaleString()}</td>
                  <td>
                    {a.actor_name || '—'}{' '}
                    {a.credential === 'api_key' && <span className="gh-pill">API key</span>}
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
          <Pager {...auditPages.pager} more={older} />
        </section>
      )}
    </div>
  )
}

function PrivilegeEditor(props: {
  all: string[]
  defaults: Set<string>
  granted: string[]
  revoked: string[]
  onSave: (granted: string[], revoked: string[]) => void
  onCancel: () => void
}) {
  const initial = new Set(
    props.all.filter(
      (p) => (props.defaults.has(p) || props.granted.includes(p)) && !props.revoked.includes(p)
    )
  )
  const [eff, setEff] = useState<Set<string>>(initial)
  const toggle = (p: string) =>
    setEff((s) => {
      const n = new Set(s)
      if (n.has(p)) n.delete(p)
      else n.add(p)
      return n
    })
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
              props.all.filter((p) => !eff.has(p) && props.defaults.has(p))
            )
          }
        >
          {tx('Simpan', 'Save')}
        </button>
        <button className="gh-btn ghost" onClick={props.onCancel}>
          {tx('Batal', 'Cancel')}
        </button>
      </div>
    </>
  )
}
