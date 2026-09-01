import React from 'react';
import { useLanguage } from '../i18n';

interface NavbarProps {
  backendHealthy: boolean;
  projectName?: string;
}

export const Navbar: React.FC<NavbarProps> = ({
  backendHealthy,
  projectName
}) => {
  const { t } = useLanguage();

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

      {/* Right: API Status */}
      <div className="navbar-right">
        <div className={`status-indicator ${backendHealthy ? 'online' : 'checking'}`} title={t('navbar.statusTitle', { status: backendHealthy ? t('navbar.statusConnected') : t('navbar.statusConnecting') })}>
          <span className="status-dot"></span>
          <span className="status-text">{backendHealthy ? t('navbar.statusOnline') : t('navbar.statusConnecting')}</span>
        </div>
      </div>
    </header>
  );
};
