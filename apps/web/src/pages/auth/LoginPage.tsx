import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Eye, EyeOff, Loader2, Lock, User } from 'lucide-react';
import { useAuth } from '../../auth';
import { ThemeToggle } from '../../theme';
import { Logo } from '../../components/ui';
import { tx } from '../../i18n';
import { useBranding } from '../../branding';

export function LoginPage() {
  const { login } = useAuth();
  const { appName } = useBranding();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(username.trim(), password);
      const next = new URLSearchParams(window.location.search).get('next');
      navigate(next && next.startsWith('/') && !next.startsWith('//') ? next : '/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : tx('Gagal masuk', 'Sign-in failed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth">
      <div className="auth-top">
        <Logo />
        <ThemeToggle />
      </div>
      <div className="auth-card">
        <h1>{tx(`Masuk ke ${appName}`, `Sign in to ${appName}`)}</h1>
        <p className="auth-sub">{tx('Gunakan akun organisasi Anda untuk melanjutkan.', 'Use your organization account to continue.')}</p>
        <form onSubmit={onSubmit} className="auth-form">
          <label>
            <span>{tx('Nama pengguna atau email', 'Username or email')}</span>
            <div className="input-icon">
              <User size={16} strokeWidth={1.75} />
              <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
            </div>
          </label>
          <label>
            <span>{tx('Kata sandi', 'Password')}</span>
            <div className="input-icon">
              <Lock size={16} strokeWidth={1.75} />
              <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
              <button type="button" className="input-icon-btn" onClick={() => setShow((s) => !s)} aria-label={show ? tx('Sembunyikan', 'Hide') : tx('Tampilkan', 'Show')}>
                {show ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}
              </button>
            </div>
          </label>
          {error && (
            <div className="gh-alert err">
              <AlertCircle size={16} strokeWidth={1.75} /> {error}
            </div>
          )}
          <button type="submit" className="gh-btn auth-submit" disabled={submitting}>
            {submitting ? <Loader2 size={16} className="spin" /> : null}
            {submitting ? tx('Memproses…', 'Processing…') : tx('Masuk', 'Sign in')}
          </button>
        </form>
      </div>
      <p className="auth-foot">{tx('Akses dilindungi: sesi per perangkat, penguncian setelah percobaan gagal, dan audit log.', 'Protected access: per-device sessions, lockout after failed attempts, and audit logging.')}</p>
    </div>
  );
}
