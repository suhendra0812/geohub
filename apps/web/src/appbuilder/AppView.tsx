// App chrome (header + body) shared by the builder canvas and the published viewer.
import type { ReactNode } from 'react'
import { isAppConfig, reconcileSmall, type AppConfig } from './types'
import { templateById } from './templates'
import { tx } from '../i18n'

/** Accept current, legacy (insight-board) and empty configs. */
export function normalizeConfig(raw: unknown, title: string): AppConfig {
  if (isAppConfig(raw))
    return {
      ...raw,
      layouts: { lg: raw.layouts.lg, sm: reconcileSmall(raw.layouts.lg, raw.layouts.sm) }
    }
  return templateById('blank').build({
    title,
    source: '',
    f: { label: '', category: '', number: '', date: '' }
  })
}

export function AppView({
  app,
  children,
  actions
}: {
  app: AppConfig
  children: ReactNode
  actions?: ReactNode
}) {
  const logo =
    app.header.logoUrl && /^https:\/\//.test(app.header.logoUrl) ? app.header.logoUrl : null
  return (
    <div className={`ab-app density-${app.theme.density}`}>
      {app.header.show && (
        <header className="ab-app-header">
          {logo && <img src={logo} alt="" className="ab-app-logo" referrerPolicy="no-referrer" />}
          <div className="ab-app-heading">
            <h1>{app.header.title || tx('Aplikasi tanpa judul', 'Untitled app')}</h1>
            {app.header.subtitle && <p>{app.header.subtitle}</p>}
          </div>
          <span className="push" />
          {actions}
        </header>
      )}
      <div className="ab-app-body">{children}</div>
      {!app.header.show && actions && <div className="ab-app-float">{actions}</div>}
    </div>
  )
}
