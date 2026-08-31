import React, { useState, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(username.trim(), password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{
      minHeight: '100vh', width: '100vw', background: 'linear-gradient(135deg,#0b1120 0%,#0f2a43 60%,#123c52 100%)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
    }}>
      <div style={{
        width: '100%', maxWidth: '400px', background: '#0f1b2d', border: '1px solid #1e3a5f',
        borderRadius: '16px', padding: '36px', boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
          <div style={{
            width: '44px', height: '44px', borderRadius: '12px', background: '#0ea5e9',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '22px',
          }}>🌐</div>
          <div>
            <div style={{ color: '#f8fafc', fontWeight: 700, fontSize: '18px' }}>GeoHub</div>
            <div style={{ color: '#64748b', fontSize: '12px' }}>Geoportal CMS</div>
          </div>
        </div>

        <h1 style={{ color: '#f1f5f9', fontSize: '20px', margin: 0, marginBottom: '6px' }}>Masuk</h1>
        <p style={{ color: '#64748b', fontSize: '13px', marginTop: 0, marginBottom: '24px' }}>
          Gunakan akun GeoHub Anda untuk melanjutkan.
        </p>

        <form onSubmit={onSubmit}>
          <label style={{ display: 'block', color: '#94a3b8', fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}>
            Nama Pengguna
          </label>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="mis. suhendra"
            autoComplete="username"
            style={{ ...inputStyle }}
          />

          <label style={{ display: 'block', color: '#94a3b8', fontSize: '12px', fontWeight: 600, margin: '16px 0 6px' }}>
            Kata Sandi
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            autoComplete="current-password"
            style={{ ...inputStyle }}
          />

          {error && (
            <div style={{
              marginTop: '14px', padding: '10px 12px', background: '#3f1d1d', border: '1px solid #7f1d1d',
              color: '#fca5a5', borderRadius: '8px', fontSize: '13px',
            }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            style={{
              marginTop: '22px', width: '100%', padding: '12px', borderRadius: '10px',
              background: '#0284c7', color: 'white', fontWeight: 600, fontSize: '14px',
              border: 'none', cursor: submitting ? 'not-allowed' : 'pointer', opacity: submitting ? 0.7 : 1,
            }}
          >
            {submitting ? 'Memproses…' : 'Masuk'}
          </button>
        </form>

        <p style={{ color: '#475569', fontSize: '11px', textAlign: 'center', marginTop: '20px' }}>
          Akun demo: <strong style={{ color: '#94a3b8' }}>suhendra</strong> / <strong style={{ color: '#94a3b8' }}>geohub2024</strong>
        </p>
      </div>
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '11px 12px', borderRadius: '10px', color: '#f1f5f9',
  background: '#0d1829', border: '1px solid #263c57', fontSize: '14px',
  boxSizing: 'border-box', outline: 'none',
};
