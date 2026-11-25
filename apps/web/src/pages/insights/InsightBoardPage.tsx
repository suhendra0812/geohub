import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchDashboards } from '../../services/api';
import { useLanguage } from '../../i18n';

interface InsightDashboard {
  title: string;
  description: string;
  owner: string;
  updated: string;
  widgets: number;
  color: string;
  icon: string;
}

const CARD_META = [
  { color: '#0284c7', icon: '📊' },
  { color: '#059669', icon: '🗺️' },
  { color: '#d97706', icon: '⚠️' },
  { color: '#7c3aed', icon: '👥' },
];

export function InsightBoardPage() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const [dashboards, setDashboards] = useState<InsightDashboard[]>([]);

  useEffect(() => {
    fetchDashboards()
      .then(list =>
        setDashboards(list.map((d, i) => ({
          title: d.title,
          description: d.description,
          owner: d.owner,
          updated: d.updated,
          widgets: d.widgets,
          ...(CARD_META[i] ?? CARD_META[0]),
        })))
      )
      .catch(() => {});
  }, []);


  return (
    <div className="page-insight">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('insight.title')}</h1>
          <p className="page-subtitle">{t('insight.subtitle')}</p>
        </div>
        <button className="btn-primary" onClick={() => alert(t('insight.createAlert'))}>
          ＋ {t('insight.create')}
        </button>
      </div>

      <div className="insight-list-toolbar">
        <div>
          <h2 className="insight-list-title">{t('insight.myDashboards')}</h2>
          <p className="insight-list-count">{t('insight.count', { n: dashboards.length })}</p>
        </div>
        <select className="ws-select" defaultValue="updated" aria-label={t('insight.sortLabel')}>
          <option value="updated">{t('insight.sortUpdated')}</option>
          <option value="title">{t('insight.sortTitle')}</option>
        </select>
      </div>

      <div className="insight-dashboard-grid">
        {dashboards.map((dashboard) => (
          <article className="insight-dashboard-card" key={dashboard.title}>
            <div className="insight-dashboard-cover" style={{ '--dashboard-color': dashboard.color } as React.CSSProperties}>
              <span className="insight-dashboard-icon">{dashboard.icon}</span>
              <span className="insight-dashboard-widget-count">{t('insight.widget', { n: dashboard.widgets })}</span>
            </div>
            <div className="insight-dashboard-body">
              <h3>{dashboard.title}</h3>
              <p>{dashboard.description}</p>
              <div className="insight-dashboard-meta">
                <span>{t('insight.by', { owner: dashboard.owner })}</span>
                <span>{t('insight.updated', { date: dashboard.updated })}</span>
              </div>
              <button className="btn-primary btn--sm" onClick={() => navigate('/apps/map-studio')}>
                {t('insight.open')}
              </button>
            </div>
          </article>
        ))}
      </div>

    </div>
  );
}
