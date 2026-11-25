import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import './styles/base.css';
import './styles/portal.css';
import './styles/responsive.css';
import './styles/gh.css';

import { PortalLayout } from './layouts/PortalLayout';
import { HomePage } from './pages/workspace/HomePage';
import { WorkspacePage } from './pages/workspace/WorkspacePage';
import { LanguageProvider } from './i18n';
import { AuthProvider, RequireAuth } from './auth';
import { LoginPage } from './pages/auth/LoginPage';
import { registerServiceWorker } from './pwa';

// Heavy or rarely used screens are split into their own chunks.
const AddVectorAssetPage = lazy(() => import('./pages/workspace/AddVectorAssetPage').then((m) => ({ default: m.AddVectorAssetPage })));
const AddOgcAssetPage = lazy(() => import('./pages/workspace/AddOgcAssetPage').then((m) => ({ default: m.AddOgcAssetPage })));
const TeamsPage = lazy(() => import('./pages/teams/TeamsPage').then((m) => ({ default: m.TeamsPage })));
const OrganizationPage = lazy(() => import('./pages/organization/OrganizationPage').then((m) => ({ default: m.OrganizationPage })));
const InsightBoardPage = lazy(() => import('./pages/insights/InsightBoardPage').then((m) => ({ default: m.InsightBoardPage })));
const SecurityPage = lazy(() => import('./pages/settings/SecurityPage').then((m) => ({ default: m.SecurityPage })));
const AdminPage = lazy(() => import('./pages/admin/AdminPage').then((m) => ({ default: m.AdminPage })));
const MapStudio = lazy(() => import('./pages/MapStudioRoute'));
const FieldPage = lazy(() => import('./pages/field/FieldRoute'));

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[GeoHub ErrorBoundary]', error, info);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          height: '100vh', width: '100vw', background: '#0b1120', color: '#f8fafc',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px'
        }}>
          <div style={{
            maxWidth: '560px', background: '#1e293b', border: '1px solid #ef4444',
            borderRadius: '12px', padding: '28px'
          }}>
            <h2 style={{ color: '#f87171', marginBottom: '12px' }}>⚠️ Terjadi Kesalahan</h2>
            <p style={{ color: '#94a3b8', fontSize: '13px', marginBottom: '16px' }}>
              {this.state.error?.message || 'Unknown error'}
            </p>
            <button
              onClick={() => { this.setState({ hasError: false, error: null }); window.location.reload(); }}
              style={{ background: '#0284c7', color: 'white', border: 'none', padding: '8px 16px', borderRadius: '6px', cursor: 'pointer' }}
            >
              Muat Ulang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const Loading = () => <div className="app-loading">Memuat…</div>;
const portal = (el: React.ReactNode) => (
  <RequireAuth>
    <PortalLayout>
      <Suspense fallback={<Loading />}>{el}</Suspense>
    </PortalLayout>
  </RequireAuth>
);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <LanguageProvider>
          <AuthProvider>
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route path="/login" element={<LoginPage />} />

                <Route path="/" element={portal(<HomePage />)} />
                <Route path="/workspace" element={portal(<WorkspacePage />)} />
                <Route path="/workspace/asset/add-vector" element={portal(<AddVectorAssetPage />)} />
                <Route path="/workspace/asset/add-ogc" element={portal(<AddOgcAssetPage />)} />
                <Route path="/teams" element={portal(<TeamsPage />)} />
                <Route path="/organization" element={portal(<OrganizationPage />)} />
                <Route path="/apps/insight-board" element={portal(<InsightBoardPage />)} />
                <Route path="/settings/security" element={portal(<SecurityPage />)} />
                <Route path="/admin" element={portal(<AdminPage />)} />

                {/* Full-screen apps */}
                <Route path="/apps/map-studio" element={<RequireAuth><MapStudio /></RequireAuth>} />
                <Route path="/field" element={<RequireAuth><FieldPage /></RequireAuth>} />

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </AuthProvider>
        </LanguageProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
);

registerServiceWorker();
