import { useCallback, useEffect, useState } from 'react'
import {
  ApiError,
  changePassword,
  createApiKey,
  listApiKeys,
  listSessions,
  revokeApiKey,
  revokeSession,
  type ApiKeyInfo,
  type SessionInfo
} from '../../services/api'
import { useAuth } from '../../auth'
import { tx } from '../../i18n'
import { MfaCard } from '../../components/MfaCard'
import { Pager, usePages } from '../../components/ui'

const fmt = (s: string | null) => (s ? new Date(s).toLocaleString() : '—')
const err = (e: unknown) => (e instanceof ApiError ? e.message : String((e as Error)?.message ?? e))

export function SecurityPage() {
  const { user, logout } = useAuth()
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [keys, setKeys] = useState<ApiKeyInfo[]>([])
  const [newKey, setNewKey] = useState<string | null>(null)
  const [keyName, setKeyName] = useState('')
  const [keyRO, setKeyRO] = useState(true)
  const [keyDays, setKeyDays] = useState(90)
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' })
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const sessionPages = usePages(sessions)
  const keyPages = usePages(keys)

  const load = useCallback(async () => {
    try {
      setSessions(await listSessions())
      setKeys(await listApiKeys())
    } catch (e) {
      setMsg({ ok: false, text: err(e) })
    }
  }, [])
  useEffect(() => void load(), [load])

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

  return (
    <div className="page-settings">
      <div className="page-header">
        <div>
          <h1 className="page-title">{tx('Keamanan akun', 'Account security')}</h1>
          <p className="page-subtitle">
            {user?.name} · peran <b>{user?.accessLevel}</b> · {user?.privileges?.length ?? 0} hak
            akses
          </p>
        </div>
      </div>
      {msg && <div className={`gh-alert ${msg.ok ? '' : 'err'}`}>{msg.text}</div>}

      <section className="gh-card">
        <h3>{tx('Perangkat & sesi aktif', 'Devices & active sessions')}</h3>
        <p className="gh-muted small">
          {tx(
            'Setiap kali masuk, GeoHub membuat sesi per perangkat. Cabut sesi yang tidak dikenali.',
            "Every sign-in creates a session per device. Revoke sessions you don't recognize."
          )}
        </p>
        <table className="gh-table">
          <thead>
            <tr>
              <th>{tx('Perangkat', 'Device')}</th>
              <th>IP</th>
              <th>{tx('Terakhir aktif', 'Last active')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sessionPages.shown.map((s) => (
              <tr key={s.id}>
                <td title={s.user_agent}>{s.user_agent.slice(0, 60) || '—'}</td>
                <td>{s.ip}</td>
                <td>{fmt(s.last_used_at)}</td>
                <td>
                  <button
                    className="gh-btn ghost small"
                    onClick={() =>
                      act(() => revokeSession(s.id), tx('Sesi dicabut.', 'Session revoked.'))
                    }
                  >
                    {tx('Cabut', 'Revoke')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager {...sessionPages.pager} />
      </section>

      <section className="gh-card">
        <h3>{tx('API key pribadi', 'Personal API keys')}</h3>
        <p className="gh-muted small">
          {tx(
            'Untuk skrip, QGIS, atau integrasi. Key memakai izin Anda, tidak bisa dipakai untuk admin atau mengelola key lain, dan sebaiknya',
            'For scripts, QGIS or integrations. Keys use your permissions, cannot be used for admin or to manage other keys, and should ideally be'
          )}
          <b> {tx('hanya-baca', 'read-only')}</b>.{' '}
          {tx('Key hanya ditampilkan sekali.', 'A key is shown only once.')}
        </p>
        {newKey && (
          <div className="gh-alert">
            {tx('Salin sekarang:', 'Copy it now:')} <code className="gh-code">{newKey}</code>{' '}
            <button
              className="gh-btn ghost small"
              onClick={() => navigator.clipboard?.writeText(newKey)}
            >
              {tx('Salin', 'Copy')}
            </button>
          </div>
        )}
        <div className="gh-row">
          <input
            placeholder={tx('Nama key', 'Key name')}
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
          />
          <label className="gh-check">
            <input type="checkbox" checked={keyRO} onChange={(e) => setKeyRO(e.target.checked)} />{' '}
            {tx('hanya-baca', 'read-only')}
          </label>
          <select value={keyDays} onChange={(e) => setKeyDays(Number(e.target.value))}>
            {[7, 30, 90, 180, 365].map((d) => (
              <option key={d} value={d}>
                {d} hari
              </option>
            ))}
          </select>
          <button
            className="gh-btn"
            disabled={!keyName.trim()}
            onClick={() =>
              act(
                async () => {
                  const k = await createApiKey(keyName.trim(), keyRO, keyDays)
                  setNewKey(k.key)
                  setKeyName('')
                },
                tx('API key dibuat.', 'API key created.')
              )
            }
          >
            {tx('Buat key', 'Create key')}
          </button>
        </div>
        <table className="gh-table">
          <tbody>
            {keyPages.shown.map((k) => (
              <tr key={k.id}>
                <td>
                  <b>{k.name}</b> <code className="gh-code">{k.prefix}…</code>
                </td>
                <td>
                  {k.read_only ? tx('hanya-baca', 'read-only') : tx('baca-tulis', 'read-write')}
                </td>
                <td className="gh-muted">kedaluwarsa {fmt(k.expires_at)}</td>
                <td className="gh-muted">dipakai {fmt(k.last_used_at)}</td>
                <td>
                  <button
                    className="gh-btn ghost small"
                    onClick={() =>
                      act(() => revokeApiKey(k.id), tx('Key dicabut.', 'Key revoked.'))
                    }
                  >
                    {tx('Cabut', 'Revoke')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager {...keyPages.pager} />
        <h4>{tx('Hubungkan QGIS', 'Connect QGIS')}</h4>
        <ol className="gh-muted small">
          <li>
            {tx(
              'Minta file ZIP plugin GeoHub (geohub_qgis-<versi>.zip) dari administrator.',
              'Get the GeoHub plugin ZIP file (geohub_qgis-<version>.zip) from your administrator.'
            )}
          </li>
          <li>
            {tx(
              'Di QGIS 4: Plugins → Manage and Install Plugins → Install from ZIP, pilih file itu lalu Install Plugin.',
              'In QGIS 4: Plugins → Manage and Install Plugins → Install from ZIP, choose the file and click Install Plugin.'
            )}
          </li>
          <li>
            {tx(
              'Buat API key di atas (hanya-baca bila hanya untuk melihat data). Key hanya-baca membatasi akses ke Lihat, bahkan untuk pemilik atau admin, karena kebijakan tetap berlaku; editor perlu key baca-tulis.',
              'Create an API key above (read-only if you only need to view data). A read-only key limits access to View, even for an owner or admin, because policies still apply; editors need a read-write key.'
            )}
          </li>
          <li>
            {tx('Pilih', 'Choose')} <b>GeoHub → Hubungkan…</b>{' '}
            {tx('dan isi URL', 'and enter the URL')}{' '}
            <code className="gh-code">{window.location.origin}</code>{' '}
            {tx('beserta API key.', 'and your API key.')}
          </li>
        </ol>
      </section>

      <MfaCard />

      <section className="gh-card">
        <h3>{tx('Ganti kata sandi', 'Change password')}</h3>
        <p className="gh-muted small">
          {tx(
            'Minimal 10 karakter. Semua perangkat akan keluar setelah kata sandi diganti.',
            'At least 10 characters. All devices are signed out after the password changes.'
          )}
        </p>
        <div className="gh-row">
          <input
            type="password"
            autoComplete="current-password"
            placeholder={tx('Kata sandi saat ini', 'Current password')}
            value={pw.current}
            onChange={(e) => setPw({ ...pw, current: e.target.value })}
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder={tx('Kata sandi baru', 'New password')}
            value={pw.next}
            onChange={(e) => setPw({ ...pw, next: e.target.value })}
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder={tx('Ulangi', 'Repeat')}
            value={pw.confirm}
            onChange={(e) => setPw({ ...pw, confirm: e.target.value })}
          />
          <button
            className="gh-btn"
            disabled={pw.next.length < 10 || pw.next !== pw.confirm}
            onClick={() =>
              act(
                async () => (await changePassword(pw.current, pw.next), await logout()),
                tx(
                  'Kata sandi diganti. Silakan masuk kembali.',
                  'Password changed. Please sign in again.'
                )
              )
            }
          >
            {tx('Simpan', 'Save')}
          </button>
        </div>
      </section>
    </div>
  )
}
