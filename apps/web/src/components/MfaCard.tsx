import { useCallback, useEffect, useState } from 'react'
import { ApiError, disableMfa, enableMfa, getMfa, setupMfa, type MfaStatus } from '../services/api'
import { tx } from '../i18n'

const err = (e: unknown) => (e instanceof ApiError ? e.message : String((e as Error)?.message ?? e))

/** Two-step verification: turn it on with an authenticator app, keep the recovery codes, turn it off. */
export function MfaCard() {
  const [status, setStatus] = useState<MfaStatus | null>(null)
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null)
  const [code, setCode] = useState('')
  const [recovery, setRecovery] = useState<string[] | null>(null)
  const [offPw, setOffPw] = useState('')
  const [offCode, setOffCode] = useState('')
  const [off, setOff] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      setStatus(await getMfa())
    } catch (e) {
      setMsg({ ok: false, text: err(e) })
    }
  }, [])
  useEffect(() => void load(), [load])

  const start = async () => {
    setMsg(null)
    try {
      const s = await setupMfa()
      // Drawn in the browser: the secret never goes to a third party.
      const { default: qrcode } = await import('qrcode-generator')
      const q = qrcode(0, 'M')
      q.addData(s.otpauth_url)
      q.make()
      setSetup({ secret: s.secret, qr: q.createDataURL(5, 2) })
      setCode('')
    } catch (e) {
      setMsg({ ok: false, text: err(e) })
    }
  }

  const confirm = async () => {
    setMsg(null)
    try {
      const r = await enableMfa(code.trim())
      setRecovery(r.recovery_codes)
      setSetup(null)
      await load()
    } catch (e) {
      setMsg({ ok: false, text: err(e) })
    }
  }

  const turnOff = async () => {
    setMsg(null)
    try {
      await disableMfa(offPw, offCode.trim())
      setOff(false)
      setOffPw('')
      setOffCode('')
      setMsg({
        ok: true,
        text: tx('Verifikasi dua langkah dimatikan.', 'Two-step verification turned off.')
      })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: err(e) })
    }
  }

  if (status && !status.available) {
    return (
      <section className="gh-card">
        <h3>{tx('Verifikasi dua langkah', 'Two-step verification')}</h3>
        <p className="gh-muted small">
          {tx(
            'Belum tersedia: administrator server perlu mengisi GEOHUB_SECRETS_KEY.',
            'Not available yet: the server administrator needs to set GEOHUB_SECRETS_KEY.'
          )}
        </p>
      </section>
    )
  }

  return (
    <section className="gh-card">
      <h3>{tx('Verifikasi dua langkah', 'Two-step verification')}</h3>
      <p className="gh-muted small">
        {tx(
          'Selain kata sandi, masuk meminta kode 6 digit dari aplikasi autentikator (Google Authenticator, Microsoft Authenticator, dan sejenisnya). Berlaku untuk masuk dengan kata sandi; masuk lewat SSO memakai pengaturan penyedia identitas.',
          'Besides the password, sign-in asks for a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator and the like). It applies to password sign-in; SSO follows the identity provider.'
        )}
      </p>
      {msg && <div className={`gh-alert ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</div>}

      {recovery && (
        <div className="gh-alert ok">
          <div>
            <b>
              {tx(
                'Simpan kode pemulihan ini sekarang. Tidak akan ditampilkan lagi.',
                'Save these recovery codes now. They will not be shown again.'
              )}
            </b>
            <p className="gh-muted small">
              {tx(
                'Masing-masing bisa dipakai sekali bila perangkat Anda hilang.',
                'Each works once if you lose your device.'
              )}
            </p>
            <pre className="gh-code">{recovery.join('\n')}</pre>
            <button
              className="gh-btn ghost small"
              onClick={() => navigator.clipboard?.writeText(recovery.join('\n'))}
            >
              {tx('Salin', 'Copy')}
            </button>{' '}
            <button className="gh-btn small" onClick={() => setRecovery(null)}>
              {tx('Sudah saya simpan', 'I saved them')}
            </button>
          </div>
        </div>
      )}

      {status && !status.enabled && !setup && (
        <button className="gh-btn" onClick={start}>
          {tx('Aktifkan', 'Turn on')}
        </button>
      )}

      {setup && (
        <div>
          <ol className="gh-muted small">
            <li>
              {tx(
                'Pindai kode QR ini dengan aplikasi autentikator.',
                'Scan this QR code with your authenticator app.'
              )}
            </li>
          </ol>
          <img
            src={setup.qr}
            alt={tx('Kode QR untuk aplikasi autentikator', 'QR code for the authenticator app')}
            width={180}
            height={180}
          />
          <p className="gh-muted small">
            {tx('Atau ketik kuncinya:', 'Or type the key:')}{' '}
            <code className="gh-code">{setup.secret}</code>
          </p>
          <div className="gh-row">
            <input
              placeholder={tx('Kode 6 digit', '6-digit code')}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <button
              className="gh-btn"
              disabled={code.replace(/\s/g, '').length !== 6}
              onClick={confirm}
            >
              {tx('Konfirmasi', 'Confirm')}
            </button>
            <button className="gh-btn ghost" onClick={() => setSetup(null)}>
              {tx('Batal', 'Cancel')}
            </button>
          </div>
        </div>
      )}

      {status?.enabled && (
        <div>
          <p>
            <b>{tx('Aktif.', 'On.')}</b>{' '}
            <span className="gh-muted small">
              {tx(
                `Sisa kode pemulihan: ${status.recovery_codes_left}`,
                `Recovery codes left: ${status.recovery_codes_left}`
              )}
            </span>
          </p>
          {!off ? (
            <button className="gh-btn ghost" onClick={() => setOff(true)}>
              {tx('Matikan', 'Turn off')}
            </button>
          ) : (
            <div className="gh-row">
              <input
                type="password"
                autoComplete="current-password"
                placeholder={tx('Kata sandi saat ini', 'Current password')}
                value={offPw}
                onChange={(e) => setOffPw(e.target.value)}
              />
              <input
                placeholder={tx('Kode atau kode pemulihan', 'Code or recovery code')}
                autoComplete="one-time-code"
                maxLength={32}
                value={offCode}
                onChange={(e) => setOffCode(e.target.value)}
              />
              <button className="gh-btn" disabled={!offPw || !offCode.trim()} onClick={turnOff}>
                {tx('Matikan', 'Turn off')}
              </button>
              <button className="gh-btn ghost" onClick={() => setOff(false)}>
                {tx('Batal', 'Cancel')}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
