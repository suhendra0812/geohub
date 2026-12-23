import React, { useState } from 'react'
import { Menu, Smartphone } from 'lucide-react'
import { tx, useLanguage } from '../i18n'

interface NavbarProps {
  projectName?: string
  hasUnsavedChanges?: boolean
  onSaveMap: () => void
  onSaveAsMap: () => void
  onDeployField: () => void
  menuOpen: boolean
  onToggleMenu: () => void
  /** Map tools, left of the save buttons. */
  tools: React.ReactNode
}

export const Navbar: React.FC<NavbarProps> = ({
  projectName,
  hasUnsavedChanges,
  onSaveMap,
  onSaveAsMap,
  onDeployField,
  menuOpen,
  onToggleMenu,
  tools
}) => {
  const { t } = useLanguage()
  const [saveMenuOpen, setSaveMenuOpen] = useState(false)

  return (
    <header className="map-studio-navbar">
      {/* Left Branding */}
      <div className="navbar-brand">
        <button
          type="button"
          className="navbar-menu-btn"
          onClick={onToggleMenu}
          aria-expanded={menuOpen}
          title={t('nav.expandMenu')}
          aria-label={t('nav.expandMenu')}
        >
          <Menu size={18} strokeWidth={2} />
        </button>
        <div className="brand-icon">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"></polygon>
            <line x1="8" y1="2" x2="8" y2="18"></line>
            <line x1="16" y1="6" x2="16" y2="22"></line>
          </svg>
        </div>
        <div className="brand-text">
          <div className="brand-title" title={projectName || t('navbar.untitledProject')}>
            <span className="brand-map-name">{projectName || t('navbar.untitledProject')}</span>
          </div>
          <div className={`brand-status ${hasUnsavedChanges ? 'unsaved' : ''}`} role="status">
            {hasUnsavedChanges
              ? tx('Belum disimpan', 'Not saved')
              : projectName
                ? tx('Tersimpan', 'Saved')
                : tx('Peta baru', 'New map')}
          </div>
        </div>
      </div>

      {/* Right: map tools, deploy and save */}
      <div className="navbar-right">
        {tools}
        <button
          type="button"
          className="navbar-deploy-btn"
          onClick={onDeployField}
          title={t('navbar.deployField')}
          aria-label={t('navbar.deployField')}
        >
          <Smartphone size={16} strokeWidth={1.75} />
          <span>{t('navbar.deployField')}</span>
        </button>
        <div className="navbar-save-group">
          <button className="navbar-save-btn" onClick={onSaveMap} title={t('navbar.saveMapTitle')}>
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
              <polyline points="17 21 17 13 7 13 7 21"></polyline>
              <polyline points="7 3 7 8 15 8"></polyline>
            </svg>
            <span>{t('navbar.save')}</span>
          </button>
          <button
            className={`navbar-save-caret ${saveMenuOpen ? 'active' : ''}`}
            onClick={() => setSaveMenuOpen(!saveMenuOpen)}
            aria-label={t('navbar.saveOptions')}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {saveMenuOpen && (
            <div className="navbar-save-menu" onMouseLeave={() => setSaveMenuOpen(false)}>
              <button
                className="navbar-save-menu-item"
                onClick={() => {
                  setSaveMenuOpen(false)
                  onSaveMap()
                }}
              >
                {t('navbar.saveMapTitle')}
              </button>
              <button
                className="navbar-save-menu-item"
                onClick={() => {
                  setSaveMenuOpen(false)
                  onSaveAsMap()
                }}
              >
                {t('navbar.saveAsMapTitle')}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
