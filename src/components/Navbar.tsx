import React from 'react';
import { useLanguage } from '../i18n';

interface NavbarProps {
  backendHealthy: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  backendHealthy
}) => {
  const { t } = useLanguage();

  return (
    <header className="map-studio-navbar">
      {/* Left Branding */}
      <div className="navbar-brand">
        <div className="brand-text">
          <div className="brand-title">Map Studio</div>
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
