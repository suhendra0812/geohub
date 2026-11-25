import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BarChart3, LayoutDashboard, Plus } from 'lucide-react';
import { createAsset, fetchDashboards, type Dashboard } from '../../services/api';
import { can } from '../../types/portal';
import { useLanguage } from '../../i18n';
import { useAuth } from '../../auth';
import { EmptyState, PageHeader, timeAgo } from '../../components/ui';

export function InsightBoardPage() {
  const navigate = useNavigate();
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const [boards, setBoards] = useState<Dashboard[]>([]);
  const [sort, setSort] = useState<'updated' | 'title'>('updated');

  const load = () => fetchDashboards().then(setBoards).catch(() => {});
  useEffect(() => void load(), []);

  const create = async () => {
    const title = prompt('Judul dashboard');
    if (!title?.trim()) return;
    await createAsset({ title: title.trim(), type: 'app', config: { kind: 'insight-board', widgets: [] } });
    void load();
  };

  const list = [...boards].sort((a, b) => (sort === 'title' ? a.title.localeCompare(b.title) : b.updated.localeCompare(a.updated)));

  return (
    <div className="page">
      <PageHeader
        title={t('insight.title')}
        subtitle={t('insight.subtitle')}
        actions={
          can(user, 'content:create') && (
            <button className="gh-btn" onClick={() => void create()}>
              <Plus size={16} strokeWidth={1.75} /> {t('insight.create')}
            </button>
          )
        }
      />
      <div className="toolbar">
        <span className="toolbar-count">{t('insight.count', { n: boards.length })}</span>
        <select className="select push" value={sort} onChange={(e) => setSort(e.target.value as 'updated' | 'title')} aria-label={t('insight.sortLabel')}>
          <option value="updated">{t('insight.sortUpdated')}</option>
          <option value="title">{t('insight.sortTitle')}</option>
        </select>
      </div>
      {list.length === 0 ? (
        <EmptyState icon={BarChart3} title="Belum ada dashboard" />
      ) : (
        <div className="card-grid">
          {list.map((d) => (
            <article key={d.id} className="board-card">
              <div className="board-cover">
                <LayoutDashboard size={22} strokeWidth={1.5} />
                <span className="ui-badge">{t('insight.widget', { n: d.widgets })}</span>
              </div>
              <div className="board-body">
                <h3>{d.title}</h3>
                <p>{d.description || '—'}</p>
                <div className="board-meta">
                  <span>{d.owner}</span>
                  <span>{timeAgo(d.updated, lang)}</span>
                </div>
                <button className="gh-btn ghost small" onClick={() => navigate('/workspace?asset=' + d.id)}>
                  {t('insight.open')}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
