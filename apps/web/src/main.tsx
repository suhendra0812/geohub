import React, { Suspense, lazy } from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import '@fontsource-variable/atkinson-hyperlegible-next'
import './styles/tokens.css'
import './styles/accents.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/portal.css'
import './styles/responsive.css'
import './styles/gh.css'

import { PortalLayout } from './layouts/PortalLayout'
import { BrandingProvider } from './branding'
import { HomePage } from './pages/catalogue/HomePage'
import { CataloguePage } from './pages/catalogue/CataloguePage'
import { LanguageProvider, tx } from './i18n'
import { AuthProvider, RequireAuth, useAuth } from './auth'
import { LoginPage } from './pages/auth/LoginPage'
import { registerServiceWorker } from './pwa'
import { ThemeProvider } from './theme'
import { DialogHost } from './components/dialogs'

// Heavy or rarely used screens are split into their own chunks.
const AddVectorAssetPage = lazy(() =>
  import('./pages/catalogue/AddVectorAssetPage').then((m) => ({ default: m.AddVectorAssetPage }))
)
const AssetDetailsPage = lazy(() =>
  import('./pages/catalogue/AssetDetailsPage').then((m) => ({ default: m.AssetDetailsPage }))
)
const AddDataSourcePage = lazy(() =>
  import('./pages/catalogue/AddDataSourcePage').then((m) => ({ default: m.AddDataSourcePage }))
)
const ImportFilePage = lazy(() =>
  import('./pages/catalogue/ImportFilePage').then((m) => ({ default: m.ImportFilePage }))
)
const AddRasterAssetPage = lazy(() =>
  import('./pages/catalogue/AddRasterAssetPage').then((m) => ({ default: m.AddRasterAssetPage }))
)
const AddTablePage = lazy(() =>
  import('./pages/catalogue/AddTablePage').then((m) => ({ default: m.AddTablePage }))
)
const AddTileServicePage = lazy(() =>
  import('./pages/catalogue/AddTileServicePage').then((m) => ({ default: m.AddTileServicePage }))
)
const AddFilePage = lazy(() =>
  import('./pages/catalogue/AddFilePage').then((m) => ({ default: m.AddFilePage }))
)
const AddOgcAssetPage = lazy(() =>
  import('./pages/catalogue/AddOgcAssetPage').then((m) => ({ default: m.AddOgcAssetPage }))
)
const TeamsPage = lazy(() =>
  import('./pages/teams/TeamsPage').then((m) => ({ default: m.TeamsPage }))
)
const OrganizationPage = lazy(() =>
  import('./pages/organization/OrganizationPage').then((m) => ({ default: m.OrganizationPage }))
)
const AppBuilderPage = lazy(() =>
  import('./pages/appbuilder/AppBuilderPage').then((m) => ({ default: m.AppBuilderPage }))
)
const AppEditorPage = lazy(() =>
  import('./pages/appbuilder/AppEditorPage').then((m) => ({ default: m.AppEditorPage }))
)
const AppViewerPage = lazy(() =>
  import('./pages/appbuilder/AppViewerPage').then((m) => ({ default: m.AppViewerPage }))
)
const PublicHomePage = lazy(() =>
  import('./pages/public/PublicHomePage').then((m) => ({ default: m.PublicHomePage }))
)
const PublicAssetPage = lazy(() =>
  import('./pages/public/PublicAssetPage').then((m) => ({ default: m.PublicAssetPage }))
)
const SecurityPage = lazy(() =>
  import('./pages/settings/SecurityPage').then((m) => ({ default: m.SecurityPage }))
)
const AdminPage = lazy(() =>
  import('./pages/admin/AdminPage').then((m) => ({ default: m.AdminPage }))
)
const MapStudio = lazy(() => import('./pages/MapStudioRoute'))
const FieldPage = lazy(() => import('./pages/field/FieldRoute'))

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, error: null }
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error }
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[GeoHub ErrorBoundary]', error, info)
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="app-loading" role="alert">
          <div className="panel" style={{ maxWidth: 520 }}>
            <div className="panel-head">{tx('Terjadi kesalahan', 'Something went wrong')}</div>
            <p className="gh-muted" style={{ marginBottom: 16 }}>
              {this.state.error?.message || tx('Kesalahan tidak dikenal', 'Unknown error')}
            </p>
            <button
              className="gh-btn"
              onClick={() => {
                this.setState({ hasError: false, error: null })
                window.location.reload()
              }}
            >
              {tx('Muat ulang', 'Reload')}
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

/** `/`: the portal home when signed in, the public page otherwise. */
function HomeRoute() {
  const { user, loading } = useAuth()
  if (loading) return <Loading />
  return user ? (
    portal(<HomePage />)
  ) : (
    <Suspense fallback={<Loading />}>
      <PublicHomePage />
    </Suspense>
  )
}

const Loading = () => <div className="app-loading">{tx('Memuat…', 'Loading…')}</div>

const portal = (el: React.ReactNode) => (
  <RequireAuth>
    <PortalLayout>
      <Suspense fallback={<Loading />}>{el}</Suspense>
    </PortalLayout>
  </RequireAuth>
)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <ErrorBoundary>
        <BrowserRouter>
          <LanguageProvider>
            <DialogHost />
            <AuthProvider>
              <BrandingProvider>
                <Suspense fallback={<Loading />}>
                  <Routes>
                    <Route path="/login" element={<LoginPage />} />

                    <Route path="/" element={<HomeRoute />} />
                    <Route
                      path="/p/:id"
                      element={
                        <Suspense fallback={<Loading />}>
                          <PublicAssetPage />
                        </Suspense>
                      }
                    />
                    <Route path="/catalogue" element={portal(<CataloguePage />)} />
                    <Route path="/catalogue/item/:id" element={portal(<AssetDetailsPage />)} />
                    <Route
                      path="/catalogue/asset/add-vector"
                      element={portal(<AddVectorAssetPage />)}
                    />
                    <Route path="/catalogue/asset/add-ogc" element={portal(<AddOgcAssetPage />)} />
                    <Route
                      path="/catalogue/asset/add-datasource"
                      element={portal(<AddDataSourcePage />)}
                    />
                    <Route
                      path="/catalogue/asset/import-file"
                      element={portal(<ImportFilePage />)}
                    />
                    <Route
                      path="/catalogue/asset/add-raster"
                      element={portal(<AddRasterAssetPage />)}
                    />
                    <Route path="/catalogue/asset/add-table" element={portal(<AddTablePage />)} />
                    <Route path="/catalogue/asset/add-file" element={portal(<AddFilePage />)} />
                    <Route
                      path="/catalogue/asset/add-tile"
                      element={portal(<AddTileServicePage />)}
                    />
                    <Route path="/teams" element={portal(<TeamsPage />)} />
                    <Route path="/organization" element={portal(<OrganizationPage />)} />
                    <Route path="/apps/app-builder" element={portal(<AppBuilderPage />)} />
                    <Route
                      path="/apps/insight-board"
                      element={<Navigate to="/apps/app-builder" replace />}
                    />
                    <Route path="/settings/security" element={portal(<SecurityPage />)} />
                    <Route path="/admin" element={portal(<AdminPage />)} />

                    {/* Full-screen apps */}
                    <Route
                      path="/apps/map-studio"
                      element={
                        <RequireAuth>
                          <MapStudio />
                        </RequireAuth>
                      }
                    />
                    <Route
                      path="/field/:id?"
                      element={
                        <RequireAuth>
                          <FieldPage />
                        </RequireAuth>
                      }
                    />
                    <Route
                      path="/apps/app-builder/:id/edit"
                      element={
                        <RequireAuth>
                          <AppEditorPage />
                        </RequireAuth>
                      }
                    />
                    {/* Published apps: public ones open without signing in */}
                    <Route path="/apps/view/:id" element={<AppViewerPage />} />

                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              </BrandingProvider>
            </AuthProvider>
          </LanguageProvider>
        </BrowserRouter>
      </ErrorBoundary>
    </ThemeProvider>
  </React.StrictMode>
)

registerServiceWorker()
