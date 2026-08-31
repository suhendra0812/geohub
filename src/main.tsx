import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import './styles.css';

import { PortalLayout } from './layouts/PortalLayout';
import { HomePage } from './pages/HomePage';
import { WorkspacePage } from './pages/WorkspacePage';
import { TeamsPage } from './pages/TeamsPage';
import { OrganizationPage } from './pages/OrganizationPage';
import { InsightBoardPage } from './pages/InsightBoardPage';
import MapStudioApp from './App';
import { MapStudioLayout } from './layouts/MapStudioLayout';
import { LanguageProvider } from './i18n';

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
      <BrowserRouter>
        <LanguageProvider>
          <Routes>
            {/* Portal pages — wrapped with PortalLayout header */}
            <Route path="/" element={<PortalLayout><HomePage /></PortalLayout>} />
            <Route path="/workspace" element={<PortalLayout><WorkspacePage /></PortalLayout>} />
            <Route path="/teams" element={<PortalLayout><TeamsPage /></PortalLayout>} />
            <Route path="/organization" element={<PortalLayout><OrganizationPage /></PortalLayout>} />
            <Route path="/apps/insight-board" element={<PortalLayout><InsightBoardPage /></PortalLayout>} />

            {/* Map Studio — fullscreen, no portal header */}
            <Route path="/apps/map-studio" element={<MapStudioLayout><MapStudioApp /></MapStudioLayout>} />

            {/* Fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </LanguageProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
);
