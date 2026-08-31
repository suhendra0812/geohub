import React from 'react';
import { useLanguage } from '../i18n';

interface NavbarProps {
  activeLayerCount: number;
  totalFeatureCount: number;
  backendHealthy: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeLayerCount,
  totalFeatureCount,
  backendHealthy
}) => {
  const { t } = useLanguage();

  return (
    <header className="geoportal-navbar">
      {/* Left Branding */}
      <div className="navbar-brand">
        <div className="brand-text">
          <div className="brand-title">Map Studio</div>
        </div>
      </div>

      {/* Center: Active Layer Stats */}
      <div className="navbar-center">
        <div className="nav-stat-pill" title={t('navbar.statTitle')}>
          <span className="stat-label">{t('navbar.active')}</span>
          <span className="stat-val">{t('navbar.layerCount', { n: activeLayerCount })}</span>
          <span className="stat-sep">•</span>
          <span className="stat-val">{t('navbar.featureCount', { n: totalFeatureCount })}</span>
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
