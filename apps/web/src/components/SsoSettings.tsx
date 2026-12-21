import { useCallback, useEffect, useState } from 'react'
import {
  ApiError,
  getSso,
  removeSso,
  saveSso,
  testSso,
  type SsoSettings as Settings,
  type SsoTestResult
} from '../services/api'
import { tx } from '../i18n'

const err = (e: unknown) => (e instanceof ApiError ? e.message : String((e as Error)?.message ?? e))

interface Form {
  enabled: boolean
  issuer: string
  client_id: string
  client_secret: string
  scopes: string
  label: string
  provision_org: string
  link_by_email: boolean
}

const fromSettings = (s: Settings): Form => ({
  enabled: s.source === 'none' ? true : s.enabled,
  issuer: s.issuer,
  client_id: s.client_id,
  client_secret: '',
  scopes: s.scopes,
  label: s.label,
  provision_org: s.provision_org ?? '',
  link_by_email: s.link_by_email
})

/** Administrator page for single sign-on: the provider, a connection test, and the redirect URI to register. */
export function SsoSettings() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [probe, setProbe] = useState<SsoTestResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const apply = useCallback((s: Settings) => {
    setSettings(s)
    setForm(fromSettings(s))
  }, [])

  useEffect(() => {
    getSso()
      .then(apply)
      .catch((e) => setMsg({ ok: false, text: err(e) }))
  }, [apply])

  if (!settings || !form)
    return msg ? (
      <div className="gh-alert err">{msg.text}</div>
    ) : (
      <div className="gh-muted">{tx('Memuat…', 'Loading…')}</div>
    )

  const set = (patch: Partial<Form>) => {
    setForm({ ...form, ...patch })
    if ('issuer' in patch) setProbe(null)
  }
  const needsSecret = !settings.has_secret || settings.source !== 'database'
  const canSave =
    !!form.issuer.trim() &&
    !!form.client_id.trim() &&
    (!needsSecret || !!form.client_secret.trim()) &&
    !!settings.redirect_uri &&
    settings.secrets_available

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
    } catch (e) {
      setMsg({ ok: false, text: err(e) })
    } finally {
      setBusy(false)
    }
  }

  const test = () =>
    run(async () => {
      setProbe(await testSso(form.issuer))
    })
  const save = () =>
    run(async () => {
      apply(await saveSso(form))
      setMsg({
        ok: true,
        text: tx(
          'Pengaturan disimpan. Buka halaman masuk untuk mencobanya.',
          'Settings saved. Open the sign-in page to try it.'
        )
      })
    })
  const reset = () =>
    run(async () => {
      apply(await removeSso())
      setProbe(null)
      setMsg({
        ok: true,
        text: tx(
          'Pengaturan di database dihapus; kembali ke pengaturan server.',
          'Saved settings removed; back to the server settings.'
        )
      })
    })
  const copy = async () => {
    if (!settings.redirect_uri) return
    await navigator.clipboard?.writeText(settings.redirect_uri)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const sourceText = {
    database: tx('Disimpan di sini (database).', 'Saved here (database).'),
    environment: tx(
      'Dari pengaturan server (GEOHUB_OIDC_*). Menyimpan di sini menggantikannya.',
      'From the server settings (GEOHUB_OIDC_*). Saving here replaces them.'
    ),
    none: tx('Belum diatur.', 'Not set up.')
  }[settings.source]

  return (
    <div className="form-stack">
      <section className="panel">
        <div className="panel-head">
          {tx('Single sign-on (OpenID Connect)', 'Single sign-on (OpenID Connect)')}
        </div>
        <p className="gh-muted small" style={{ margin: 0 }}>
          {sourceText}{' '}
          <span className="gh-code">
            {settings.environment === 'development'
              ? tx('mode development', 'development mode')
              : tx('mode production', 'production mode')}
          </span>
        </p>
        {msg && <div className={`gh-alert ${msg.ok ? '' : 'err'}`}>{msg.text}</div>}
        {!settings.redirect_uri && (
          <div className="gh-alert err">
            {tx(
              'GEOHUB_PUBLIC_URL belum diatur di server, jadi alamat redirect tidak bisa dibuat. Isi dengan alamat aplikasi ini (mis. http://localhost:15173) lalu mulai ulang API.',
              "GEOHUB_PUBLIC_URL is not set on the server, so the redirect URI cannot be built. Set it to this app's address (for example http://localhost:15173) and restart the API."
            )}
          </div>
        )}
        {!settings.secrets_available && (
          <div className="gh-alert err">
            {tx(
              'Menyimpan butuh GEOHUB_SECRETS_KEY di server (rahasia klien dienkripsi).',
              'Saving needs GEOHUB_SECRETS_KEY on the server (the client secret is encrypted).'
            )}
          </div>
        )}

        <div className="form-stack" style={{ marginTop: 'var(--space-3)' }}>
          {settings.redirect_uri && (
            <label>
              {tx(
                'Redirect URI (daftarkan di provider)',
                'Redirect URI (register at the provider)'
              )}
              <span className="gh-row">
                <code className="gh-code" style={{ flex: 1, overflowWrap: 'anywhere' }}>
                  {settings.redirect_uri}
                </code>
                <button type="button" className="gh-btn ghost small" onClick={() => void copy()}>
                  {copied ? tx('Tersalin', 'Copied') : tx('Salin', 'Copy')}
                </button>
              </span>
            </label>
          )}

          <label className="check-row">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => set({ enabled: e.target.checked })}
            />
            {tx(
              'Aktifkan tombol single sign-on di halaman masuk',
              'Show the single sign-on button on the sign-in page'
            )}
          </label>

          <label>
            {tx('Issuer', 'Issuer')}
            <input
              className="input"
              placeholder="https://idp.contoh.com/realms/org"
              value={form.issuer}
              onChange={(e) => set({ issuer: e.target.value })}
            />
            <span className="field-help">
              {settings.environment === 'production'
                ? tx(
                    'Harus https://. Provider di jaringan privat harus terdaftar di GEOHUB_DATASOURCE_PRIVATE_HOSTS. Di Entra ID pakai issuer tenant, bukan "common".',
                    'Must be https://. A provider on a private network must be listed in GEOHUB_DATASOURCE_PRIVATE_HOSTS. On Entra ID use the tenant issuer, not "common".'
                  )
                : tx(
                    'Mode development: http:// dan host lokal diizinkan. Di Entra ID pakai issuer tenant, bukan "common".',
                    'Development mode: http:// and local hosts are allowed. On Entra ID use the tenant issuer, not "common".'
                  )}
            </span>
          </label>
          <div className="gh-row">
            <button
              type="button"
              className="gh-btn ghost"
              disabled={busy || !form.issuer.trim()}
              onClick={() => void test()}
            >
              {tx('Uji koneksi', 'Test connection')}
            </button>
            {probe && (
              <span className="gh-muted small">
                {tx(
                  `Terhubung: ${probe.keys} kunci penandatangan, endpoint otorisasi ditemukan.`,
                  `Connected: ${probe.keys} signing keys, authorization endpoint found.`
                )}
              </span>
            )}
          </div>

          <label>
            {tx('Client ID', 'Client ID')}
            <input
              className="input"
              autoComplete="off"
              value={form.client_id}
              onChange={(e) => set({ client_id: e.target.value })}
            />
          </label>
          <label>
            {tx('Client secret', 'Client secret')}
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              placeholder={
                needsSecret
                  ? ''
                  : tx(
                      'Tersimpan. Kosongkan untuk tidak mengubah.',
                      'Stored. Leave empty to keep it.'
                    )
              }
              value={form.client_secret}
              onChange={(e) => set({ client_secret: e.target.value })}
            />
            <span className="field-help">
              {tx(
                'Dienkripsi di database dan tidak pernah ditampilkan lagi.',
                'Encrypted in the database and never shown again.'
              )}
            </span>
          </label>
          <label>
            {tx('Teks tombol', 'Button text')}
            <input
              className="input"
              maxLength={60}
              value={form.label}
              onChange={(e) => set({ label: e.target.value })}
            />
          </label>
          <label>
            {tx('Scope', 'Scopes')}
            <input
              className="input"
              value={form.scopes}
              onChange={(e) => set({ scopes: e.target.value })}
            />
          </label>
          <label>
            {tx('Organisasi untuk akun baru (slug)', 'Organization for new accounts (slug)')}
            <input
              className="input"
              placeholder={tx(
                'kosong = tolak orang yang belum punya akun',
                'empty = refuse people without an account'
              )}
              value={form.provision_org}
              onChange={(e) => set({ provision_org: e.target.value })}
            />
            <span className="field-help">
              {tx('Akun baru masuk sebagai viewer.', 'New accounts join as viewer.')}
            </span>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={form.link_by_email}
              onChange={(e) => set({ link_by_email: e.target.checked })}
            />
            {tx(
              'Tautkan ke akun dengan email yang sama saat masuk pertama kali',
              'Link to the account with the same email on first sign-in'
            )}
            <span className="field-help">
              {tx(
                'Aman hanya jika provider milik organisasi dan memeriksa email.',
                "Safe only when the provider is the organization's own and checks emails."
              )}
            </span>
          </label>

          <div className="gh-row">
            <button
              type="button"
              className="gh-btn"
              disabled={busy || !canSave}
              onClick={() => void save()}
            >
              {tx('Simpan', 'Save')}
            </button>
            {settings.source === 'database' && (
              <button
                type="button"
                className="gh-btn ghost"
                disabled={busy}
                onClick={() => void reset()}
              >
                {tx('Hapus pengaturan tersimpan', 'Remove saved settings')}
              </button>
            )}
            <a className="gh-btn ghost" href="/login" target="_blank" rel="noreferrer">
              {tx('Buka halaman masuk', 'Open the sign-in page')}
            </a>
          </div>
        </div>
      </section>
    </div>
  )
}
