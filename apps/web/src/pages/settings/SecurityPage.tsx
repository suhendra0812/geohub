import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  changePassword,
  createApiKey,
  listApiKeys,
  listSessions,
  revokeApiKey,
  revokeSession,
  type ApiKeyInfo,
  type SessionInfo,
} from '../../services/api';
import { useAuth } from '../../auth';

const fmt = (s: string | null) => (s ? new Date(s).toLocaleString() : '—');
const err = (e: unknown) => (e instanceof ApiError ? e.message : String((e as Error)?.message ?? e));

export function SecurityPage() {
  const { user, logout } = useAuth();
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [keys, setKeys] = useState<ApiKeyInfo[]>([]);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [keyName, setKeyName] = useState('');
  const [keyRO, setKeyRO] = useState(true);
  const [keyDays, setKeyDays] = useState(90);
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setSessions(await listSessions());
      setKeys(await listApiKeys());
    } catch (e) {
      setMsg({ ok: false, text: err(e) });
    }
  }, []);
  useEffect(() => void load(), [load]);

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

  return (
    <div className="page-settings">
      <div className="page-header">
        <div>
          <h1 className="page-title">Keamanan akun</h1>
          <p className="page-subtitle">
            {user?.name} · peran <b>{user?.accessLevel}</b> · {user?.privileges?.length ?? 0} hak akses
          </p>
        </div>
      </div>
      {msg && <div className={`gh-alert ${msg.ok ? '' : 'err'}`}>{msg.text}</div>}

      <section className="gh-card">
        <h3>Perangkat &amp; sesi aktif</h3>
        <p className="gh-muted small">Setiap login membuat sesi per perangkat. Cabut sesi yang tidak dikenali.</p>
        <table className="gh-table">
          <thead>
            <tr>
              <th>Perangkat</th>
              <th>IP</th>
              <th>Terakhir aktif</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id}>
                <td title={s.user_agent}>{s.user_agent.slice(0, 60) || '—'}</td>
                <td>{s.ip}</td>
                <td>{fmt(s.last_used_at)}</td>
                <td>
                  <button className="gh-btn ghost small" onClick={() => act(() => revokeSession(s.id), 'Sesi dicabut.')}>
                    Cabut
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="gh-card">
        <h3>API key pribadi</h3>
        <p className="gh-muted small">
          Untuk skrip, QGIS, atau integrasi. Key memakai izin Anda, tidak bisa dipakai untuk admin atau mengelola key lain, dan sebaiknya
          <b> hanya-baca</b>. Key hanya ditampilkan sekali.
        </p>
        {newKey && (
          <div className="gh-alert">
            Salin sekarang: <code className="gh-code">{newKey}</code>{' '}
            <button className="gh-btn ghost small" onClick={() => navigator.clipboard?.writeText(newKey)}>
              Salin
            </button>
          </div>
        )}
        <div className="gh-row">
          <input placeholder="Nama key" value={keyName} onChange={(e) => setKeyName(e.target.value)} />
          <label className="gh-check">
            <input type="checkbox" checked={keyRO} onChange={(e) => setKeyRO(e.target.checked)} /> hanya-baca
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
              act(async () => {
                const k = await createApiKey(keyName.trim(), keyRO, keyDays);
                setNewKey(k.key);
                setKeyName('');
              }, 'API key dibuat.')
            }
          >
            Buat key
          </button>
        </div>
        <table className="gh-table">
          <tbody>
            {keys.map((k) => (
              <tr key={k.id}>
                <td>
                  <b>{k.name}</b> <code className="gh-code">{k.prefix}…</code>
                </td>
                <td>{k.read_only ? 'hanya-baca' : 'baca-tulis'}</td>
                <td className="gh-muted">kedaluwarsa {fmt(k.expires_at)}</td>
                <td className="gh-muted">dipakai {fmt(k.last_used_at)}</td>
                <td>
                  <button className="gh-btn ghost small" onClick={() => act(() => revokeApiKey(k.id), 'Key dicabut.')}>
                    Cabut
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="gh-card">
        <h3>Ganti kata sandi</h3>
        <p className="gh-muted small">Minimal 10 karakter. Semua perangkat akan keluar setelah kata sandi diganti.</p>
        <div className="gh-row">
          <input type="password" autoComplete="current-password" placeholder="Kata sandi saat ini" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          <input type="password" autoComplete="new-password" placeholder="Kata sandi baru" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          <input type="password" autoComplete="new-password" placeholder="Ulangi" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
          <button
            className="gh-btn"
            disabled={pw.next.length < 10 || pw.next !== pw.confirm}
            onClick={() => act(async () => (await changePassword(pw.current, pw.next), await logout()), 'Kata sandi diganti. Silakan masuk kembali.')}
          >
            Simpan
          </button>
        </div>
      </section>
    </div>
  );
}
