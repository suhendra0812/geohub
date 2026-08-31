import React, { useState, useMemo } from 'react';
import { LayerItem } from '../types/geoportal';
import { downloadJsonFile } from '../services/gisUtils';
import { useLanguage } from '../i18n';

interface AttributeTableProps {
  layers: LayerItem[];
  selectedLayerId: string | null;
  onSelectLayer: (layerId: string) => void;
  onZoomToFeature: (feature: GeoJSON.Feature) => void;
  onClose: () => void;
}

export const AttributeTable: React.FC<AttributeTableProps> = ({
  layers,
  selectedLayerId,
  onSelectLayer,
  onZoomToFeature,
  onClose
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;
  const { t } = useLanguage();

  const currentLayer = layers.find((l) => l.id === selectedLayerId) || layers[0];

  // Extract columns
  const columns = useMemo(() => {
    if (!currentLayer || !currentLayer.data || currentLayer.data.features.length === 0) {
      return [];
    }
    const allKeys = new Set<string>();
    currentLayer.data.features.forEach((f) => {
      if (f.properties) {
        Object.keys(f.properties).forEach((k) => allKeys.add(k));
      }
    });
    return Array.from(allKeys);
  }, [currentLayer]);

  // Filter and sort features
  const processedFeatures = useMemo(() => {
    if (!currentLayer || !currentLayer.data) return [];
    let list = [...currentLayer.data.features];

    // Filter
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      list = list.filter((f) => {
        if (!f.properties) return false;
        return Object.values(f.properties).some((val) =>
          String(val).toLowerCase().includes(q)
        );
      });
    }

    // Sort
    if (sortColumn) {
      list.sort((a, b) => {
        const valA = a.properties ? a.properties[sortColumn] : '';
        const valB = b.properties ? b.properties[sortColumn] : '';

        if (typeof valA === 'number' && typeof valB === 'number') {
          return sortAsc ? valA - valB : valB - valA;
        }
        return sortAsc
          ? String(valA).localeCompare(String(valB))
          : String(valB).localeCompare(String(valA));
      });
    }

    return list;
  }, [currentLayer, searchTerm, sortColumn, sortAsc]);

  const totalPages = Math.ceil(processedFeatures.length / pageSize) || 1;
  const paginatedFeatures = processedFeatures.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  const handleSort = (col: string) => {
    if (sortColumn === col) {
      setSortAsc(!sortAsc);
    } else {
      setSortColumn(col);
      setSortAsc(true);
    }
  };

  const exportTableCSV = () => {
    if (!currentLayer || columns.length === 0) return;
    const header = columns.join(',');
    const rows = processedFeatures.map((f) =>
      columns
        .map((col) => {
          const val = f.properties ? f.properties[col] : '';
          const str = String(val ?? '').replace(/"/g, '""');
          return `"${str}"`;
        })
        .join(',')
    );
    const csvContent = [header, ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentLayer.name.replace(/\s+/g, '_')}_attributes.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!currentLayer) {
    return (
      <div className="attribute-table-drawer">
        <div className="drawer-header">
          <h4>{t('attr.title')}</h4>
          <button className="drawer-close-btn" onClick={onClose}>✕</button>
        </div>
        <div className="drawer-empty">{t('attr.emptyNoLayer')}</div>
      </div>
    );
  }

  return (
    <div className="attribute-table-drawer">
      {/* Drawer Header & Controls */}
      <div className="drawer-header">
        <div className="drawer-title-group">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18"></path>
          </svg>
          <h4>{t('attr.title2')}</h4>

          {/* Layer Selector */}
          <select
            value={currentLayer.id}
            onChange={(e) => {
              onSelectLayer(e.target.value);
              setCurrentPage(1);
            }}
            className="layer-select-dropdown"
          >
            {layers.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({t('attr.featureCount', { n: l.data?.features?.length || 0 })})
              </option>
            ))}
          </select>

          <span className="row-counter">
            {t('attr.showing', { shown: processedFeatures.length, total: currentLayer.data?.features?.length || 0 })}
          </span>
        </div>

        {/* Action Controls */}
        <div className="drawer-actions">
          <input
            type="text"
            placeholder={t('attr.search')}
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            className="table-search-input"
          />

          <button className="export-table-btn" onClick={exportTableCSV} title={t('attr.exportTitle')}>
            {t('attr.export')}
          </button>

          <button className="drawer-close-btn" onClick={onClose} title={t('attr.closeTitle')}>
            ✕
          </button>
        </div>
      </div>

      {/* Table Content */}
      <div className="table-responsive-container">
        {columns.length === 0 ? (
          <div className="drawer-empty">{t('attr.noProps')}</div>
        ) : (
          <table className="map-studio-table">
            <thead>
              <tr>
                <th className="th-action">{t('attr.action')}</th>
                <th className="th-action">{t('attr.type')}</th>
                {columns.map((col) => (
                  <th key={col} onClick={() => handleSort(col)} className="sortable-th">
                    <div className="th-inner">
                      <span>{col}</span>
                      <span className="sort-arrow">
                        {sortColumn === col ? (sortAsc ? '▲' : '▼') : '↕'}
                      </span>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {paginatedFeatures.map((f, idx) => (
                <tr key={idx}>
                  <td className="td-action">
                    <button
                      className="zoom-feat-btn"
                      onClick={() => onZoomToFeature(f)}
                      title={t('attr.zoomTitle')}
                    >
                      🔍 {t('attr.zoom')}
                    </button>
                  </td>
                  <td className="td-type">
                    <span className={`badge-${f.geometry?.type.toLowerCase()}`}>
                      {f.geometry?.type}
                    </span>
                  </td>
                  {columns.map((col) => {
                    const val = f.properties ? f.properties[col] : '';
                    return (
                      <td key={col} className="td-cell" title={String(val ?? '')}>
                        {typeof val === 'object' && val !== null ? JSON.stringify(val) : String(val ?? '—')}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination Footer */}
      {totalPages > 1 && (
        <div className="table-pagination">
          <button
            disabled={currentPage === 1}
            onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
            className="page-btn"
          >
            {t('attr.prev')}
          </button>
          <span className="page-indicator">
            {t('attr.page', { current: currentPage, total: totalPages })}
          </span>
          <button
            disabled={currentPage === totalPages}
            onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
            className="page-btn"
          >
            {t('attr.next')}
          </button>
        </div>
      )}
    </div>
  );
};
