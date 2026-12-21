import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertCircle, Eye, EyeOff, KeyRound, Loader2, Lock, ShieldCheck, User } from 'lucide-react'
import { useAuth } from '../../auth'
import { ThemeToggle } from '../../theme'
import { Logo } from '../../components/ui'
import { tx } from '../../i18n'
import { useBranding } from '../../branding'
import { fetchProviders, needsMfa, type Providers } from '../../services/api'
import { BASE } from '../../services/api/http'

/** What the API's `sso_error` code means for the person signing in. */
function ssoMessage(code: string): string {
  switch (code) {
    case 'denied':
      return tx(
        'Masuk dibatalkan atau ditolak oleh penyedia identitas.',
        'Sign-in was cancelled or refused by the identity provider.'
      )
    case 'no_account':
      return tx(
        'Akun Anda belum terdaftar di GeoHub. Hubungi administrator.',
        'You do not have a GeoHub account yet. Contact your administrator.'
      )
    case 'inactive':
      return tx('Akun Anda dinonaktifkan.', 'Your account is disabled.')
    case 'no_email':
    case 'email_unverified':
      return tx(
        'Penyedia identitas tidak memberi email yang terverifikasi.',
        'The identity provider did not give a verified email.'
      )
    case 'rate_limited':
      return tx(
        'Terlalu banyak percobaan. Coba lagi sebentar lagi.',
        'Too many attempts. Try again shortly.'
      )
    case 'state':
      return tx('Sesi masuk kedaluwarsa. Coba lagi.', 'The sign-in expired. Try again.')
    default:
      return tx(
        'Masuk dengan SSO gagal. Coba lagi, atau hubungi administrator.',
        'Single sign-on failed. Try again, or contact your administrator.'
      )
  }
}

export function LoginPage() {
  const { login, verifyMfa } = useAuth()
  const { appName } = useBranding()
  const navigate = useNavigate()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState<string | null>(() => {
    const code = new URLSearchParams(window.location.search).get('sso_error')
    return code ? ssoMessage(code) : null
  })
  const [submitting, setSubmitting] = useState(false)
  // Set once the password was right and the account asks for a code.
  const [mfaToken, setMfaToken] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [providers, setProviders] = useState<Providers | null>(null)

  const next = () => {
    const n = new URLSearchParams(window.location.search).get('next')
    return n && n.startsWith('/') && !n.startsWith('//') ? n : '/'
  }

  useEffect(() => {
    fetchProviders()
      .then(setProviders)
      .catch(() => setProviders(null))
  }, [])

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      const r = await login(username.trim(), password)
      if (needsMfa(r)) {
        setMfaToken(r.mfaToken)
        return
      }
      navigate(next(), { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : tx('Gagal masuk', 'Sign-in failed'))
    } finally {
      setSubmitting(false)
    }
  }

  const onVerify = async (e: FormEvent) => {
    e.preventDefault()
    if (!mfaToken) return
    setError(null)
    setSubmitting(true)
    try {
      await verifyMfa(mfaToken, code.trim())
      navigate(next(), { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : tx('Gagal masuk', 'Sign-in failed'))
    } finally {
      setSubmitting(false)
    }
  }

  const alert = error && (
    <div className="gh-alert err">
      <AlertCircle size={16} strokeWidth={1.75} /> {error}
    </div>
  )

  return (
    <div className="auth">
      <div className="auth-top">
        <Logo />
        <ThemeToggle />
      </div>
      <div className="auth-card">
        {mfaToken ? (
          <>
            <h1>{tx('Verifikasi dua langkah', 'Two-step verification')}</h1>
            <p className="auth-sub">
              {tx(
                'Masukkan kode 6 digit dari aplikasi autentikator Anda, atau salah satu kode pemulihan.',
                'Enter the 6-digit code from your authenticator app, or one of your recovery codes.'
              )}
            </p>
            <form onSubmit={onVerify} className="auth-form">
              <label>
                <span>{tx('Kode', 'Code')}</span>
                <div className="input-icon">
                  <ShieldCheck size={16} strokeWidth={1.75} />
                  <input
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    inputMode="text"
                    autoComplete="one-time-code"
                    maxLength={32}
                    autoFocus
                    required
                  />
                </div>
              </label>
              {alert}
              <button
                type="submit"
                className="gh-btn auth-submit"
                disabled={submitting || !code.trim()}
              >
                {submitting ? <Loader2 size={16} className="spin" /> : null}
                {submitting ? tx('Memproses…', 'Processing…') : tx('Verifikasi', 'Verify')}
              </button>
              <button
                type="button"
                className="gh-btn ghost"
                onClick={() => {
                  setMfaToken(null)
                  setCode('')
                  setError(null)
                }}
              >
                {tx('Kembali', 'Back')}
              </button>
            </form>
          </>
        ) : (
          <>
            <h1>{tx(`Masuk ke ${appName}`, `Sign in to ${appName}`)}</h1>
            <p className="auth-sub">
              {tx(
                'Gunakan akun organisasi Anda untuk melanjutkan.',
                'Use your organization account to continue.'
              )}
            </p>
            <form onSubmit={onSubmit} className="auth-form">
              <label>
                <span>{tx('Nama pengguna atau email', 'Username or email')}</span>
                <div className="input-icon">
                  <User size={16} strokeWidth={1.75} />
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete="username"
                    autoFocus
                    required
                  />
                </div>
              </label>
              <label>
                <span>{tx('Kata sandi', 'Password')}</span>
                <div className="input-icon">
                  <Lock size={16} strokeWidth={1.75} />
                  <input
                    type={show ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                  <button
                    type="button"
                    className="input-icon-btn"
                    onClick={() => setShow((s) => !s)}
                    aria-label={show ? tx('Sembunyikan', 'Hide') : tx('Tampilkan', 'Show')}
                  >
                    {show ? (
                      <EyeOff size={16} strokeWidth={1.75} />
                    ) : (
                      <Eye size={16} strokeWidth={1.75} />
                    )}
                  </button>
                </div>
              </label>
              {alert}
              <button type="submit" className="gh-btn auth-submit" disabled={submitting}>
                {submitting ? <Loader2 size={16} className="spin" /> : null}
                {submitting ? tx('Memproses…', 'Processing…') : tx('Masuk', 'Sign in')}
              </button>
            </form>
            {providers?.oidc && (
              <>
                <p className="auth-sub" style={{ textAlign: 'center', margin: '12px 0' }}>
                  {tx('atau', 'or')}
                </p>
                <a
                  className="gh-btn ghost auth-submit"
                  style={{ textDecoration: 'none', justifyContent: 'center' }}
                  href={`${BASE}/api/auth/oidc/login?next=${encodeURIComponent(next())}`}
                >
                  <KeyRound size={16} strokeWidth={1.75} /> {providers.oidc.label}
                </a>
              </>
            )}
          </>
        )}
      </div>
      <p className="auth-foot">
        {tx(
          'Akses dilindungi: sesi per perangkat, penguncian setelah percobaan gagal, dan audit log.',
          'Protected access: per-device sessions, lockout after failed attempts, and audit logging.'
        )}
      </p>
    </div>
  )
}
