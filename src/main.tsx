import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { setWorkerUrl } from 'maplibre-gl';
import maplibreGlWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import './styles/base.css';
import './styles/map-studio.css';
import './styles/portal.css';
import './styles/responsive.css';

setWorkerUrl(maplibreGlWorkerUrl);

import { PortalLayout } from './layouts/PortalLayout';
import { HomePage } from './pages/workspace/HomePage';
import { WorkspacePage } from './pages/workspace/WorkspacePage';
import { AddVectorAssetPage } from './pages/workspace/AddVectorAssetPage';
import { AddOgcAssetPage } from './pages/workspace/AddOgcAssetPage';
import { TeamsPage } from './pages/teams/TeamsPage';
import { OrganizationPage } from './pages/organization/OrganizationPage';
import { InsightBoardPage } from './pages/insights/InsightBoardPage';
import MapStudioApp from './App';
import { MapStudioLayout } from './layouts/MapStudioLayout';
import { LanguageProvider } from './i18n';
import { AuthProvider, RequireAuth } from './auth';
import { LoginPage } from './pages/auth/LoginPage';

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

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter future={{ v7_startTransition: true }}>
        <LanguageProvider>
          <AuthProvider>
            <Routes>
              {/* Login */}
              <Route path="/login" element={<LoginPage />} />

              {/* Portal pages — wrapped with PortalLayout header */}
              <Route path="/" element={<RequireAuth><PortalLayout><HomePage /></PortalLayout></RequireAuth>} />
              <Route path="/workspace" element={<RequireAuth><PortalLayout><WorkspacePage /></PortalLayout></RequireAuth>} />
              <Route path="/workspace/asset/add-vector" element={<RequireAuth><PortalLayout><AddVectorAssetPage /></PortalLayout></RequireAuth>} />
              <Route path="/workspace/asset/add-ogc" element={<RequireAuth><PortalLayout><AddOgcAssetPage /></PortalLayout></RequireAuth>} />
              <Route path="/teams" element={<RequireAuth><PortalLayout><TeamsPage /></PortalLayout></RequireAuth>} />
              <Route path="/organization" element={<RequireAuth><PortalLayout><OrganizationPage /></PortalLayout></RequireAuth>} />
              <Route path="/apps/insight-board" element={<RequireAuth><PortalLayout><InsightBoardPage /></PortalLayout></RequireAuth>} />

              {/* Map Studio — fullscreen, no portal header */}
              <Route path="/apps/map-studio" element={<RequireAuth><MapStudioLayout><MapStudioApp /></MapStudioLayout></RequireAuth>} />

              {/* Fallback */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AuthProvider>
        </LanguageProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
);
