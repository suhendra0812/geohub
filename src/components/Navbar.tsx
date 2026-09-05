import React from 'react';
import { useLanguage } from '../i18n';
import { APP_VERSION } from '../config/version';

interface NavbarProps {
  backendHealthy: boolean;
  backendVersion?: string | null;
  dbSchemaVersion?: string | null;
  projectName?: string;
}

export const Navbar: React.FC<NavbarProps> = ({
  backendHealthy,
  backendVersion,
  dbSchemaVersion,
  projectName
}) => {
  const { t } = useLanguage();

  const statusTitle = [
    t('navbar.statusTitle', { status: backendHealthy ? t('navbar.statusConnected') : t('navbar.statusConnecting') }),
    backendVersion && `Backend: v${backendVersion}`,
    dbSchemaVersion && `DB Schema: v${dbSchemaVersion}`,
    `Frontend: v${APP_VERSION}`,
  ]
    .filter(Boolean)
    .join(' | ');

  return (
    <header className="map-studio-navbar">
      {/* Left Branding */}
      <div className="navbar-brand">
        <div className="brand-icon">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"></polygon>
            <line x1="8" y1="2" x2="8" y2="18"></line>
            <line x1="16" y1="6" x2="16" y2="22"></line>
          </svg>
        </div>
        <div className="brand-text">
          <div className="brand-title">Map Studio</div>
          {projectName && <div className="brand-project-name">{projectName}</div>}
        </div>
      </div>

      {/* Right: API Status + Versions */}
      <div className="navbar-right">
        <div className={`status-indicator ${backendHealthy ? 'online' : 'checking'}`} title={statusTitle}>
          <span className="status-dot"></span>
          <span className="status-text">{backendHealthy ? t('navbar.statusOnline') : t('navbar.statusConnecting')}</span>
        </div>
      </div>
    </header>
  );
};
