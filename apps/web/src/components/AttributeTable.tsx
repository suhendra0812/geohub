import React, { useState, useMemo, useRef, useEffect } from 'react';
import { X, ChevronUp, ChevronDown, ChevronsUpDown, ZoomIn, Pencil, Trash2 } from 'lucide-react';
import { LayerItem, DatasetFieldSchema } from '../types/map';
import { downloadJsonFile } from '../services/gisUtils';
import { useLanguage } from '../i18n';

function isLayerEditable(layer: LayerItem | undefined): boolean {
  return !!layer
    && layer.itemType === 'vector'
    && !layer.isLive
    && !!layer.data
    && Array.isArray(layer.data.features);
}

function originalIndexOf(layer: LayerItem | undefined, feature: GeoJSON.Feature): number {
  if (!layer?.data) return -1;
  const idx = layer.data.features.indexOf(feature);
  if (idx >= 0) return idx;
  // Fallback by id when reference differs (e.g. after reload/clone)
  const fid = (feature as any)?.id;
  if (fid !== undefined && fid !== null) {
    return layer.data.features.findIndex((f) => (f as any)?.id === fid);
  }
  return -1;
}

function featureKey(feature: GeoJSON.Feature, fallback: number): string | number {
  const id = (feature as any)?.id;
  if (id !== undefined && id !== null && id !== '') return String(id);
  const props = feature.properties as any;
  if (props?.id !== undefined && props?.id !== null && props?.id !== '') return `prop-${props.id}`;
  return `idx-${fallback}`;
}

interface AttributeTableProps {
  layers: LayerItem[];
  selectedLayerId: string | null;
  onSelectLayer: (layerId: string) => void;
  onZoomToFeature: (feature: GeoJSON.Feature) => void;
  onUpdateFeature: (layerId: string, index: number, feature: GeoJSON.Feature) => void;
  onDeleteFeature: (layerId: string, index: number) => void;
  panelWidth: number;
  onPanelResize: (width: number) => void;
  onClose: () => void;
}

interface EditorState {
  originalIndex: number;
  values: Record<string, unknown>;
}

export const AttributeTable: React.FC<AttributeTableProps> = ({
  layers,
  selectedLayerId,
  onSelectLayer,
  onZoomToFeature,
  onUpdateFeature,
  onDeleteFeature,
  panelWidth,
  onPanelResize,
  onClose
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const resizeRef = useRef<{
    startX: number;
    startWidth: number;
  } | null>(null);
  const pageSize = 10;
  const { t } = useLanguage();

  const currentLayer = layers.find((l) => l.id === selectedLayerId) || layers[0];
  const canEditCurrent = isLayerEditable(currentLayer);

  const schema: DatasetFieldSchema[] = currentLayer?.schema && currentLayer.schema.length > 0
    ? currentLayer.schema
    : [];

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
  // Keep page in range when filter/layer shrinks the list
  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);
  useEffect(() => {
    setCurrentPage(1);
    setEditor(null);
  }, [selectedLayerId, currentLayer?.id]);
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

  const editableFields = schema.length > 0 ? schema.map((s) => s.name) : columns;

  const openEdit = (feature: GeoJSON.Feature) => {
    if (!currentLayer) return;
    const originalIndex = originalIndexOf(currentLayer, feature);
    if (originalIndex < 0) return;
    const values: Record<string, unknown> = {};
    editableFields.forEach((name) => {
      values[name] = feature.properties ? feature.properties[name] : '';
    });
    setEditor({ originalIndex, values });
  };

  const saveEditor = () => {
    if (!currentLayer || !editor) return;
    const props: Record<string, unknown> = {};
    editableFields.forEach((name) => {
      const raw = editor.values[name] ?? '';
      const field = schema.find((s) => s.name === name);
      if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (trimmed === '') {
          props[name] = field?.dataType === 'integer' ? 0 : field?.dataType === 'decimal' ? 0 : '';
          return;
        }
        const type = field?.dataType || 'text';
        if (type === 'integer') props[name] = parseInt(trimmed, 10);
        else if (type === 'decimal') props[name] = parseFloat(trimmed);
        else if (type === 'date') props[name] = trimmed;
        else if (type === 'boolean') props[name] = trimmed.toLowerCase() === 'true' || trimmed === '1' || trimmed === 'ya';
        else props[name] = trimmed;
      } else {
        props[name] = raw;
      }
    });

    const idx = editor.originalIndex;
    const current = currentLayer.data?.features[idx];
    if (current) {
      const feature: GeoJSON.Feature = { ...current, properties: { ...current.properties, ...props } };
      onUpdateFeature(currentLayer.id, idx, feature);
    }
    setEditor(null);
  };

  const confirmDelete = (feature: GeoJSON.Feature) => {
    if (!currentLayer) return;
    const originalIndex = originalIndexOf(currentLayer, feature);
    if (originalIndex < 0) return;
    const label = feature.properties?.name
      || (editableFields.length > 0 && feature.properties ? feature.properties[editableFields[0]] : undefined)
      || 'fitur ini';
    if (window.confirm(`Hapus "${String(label)}"?`)) {
      onDeleteFeature(currentLayer.id, originalIndex);
    }
  };

  const closeEditor = () => {
    setEditor(null);
  };

  const startPanelResize = (e: React.MouseEvent) => {
    e.preventDefault();
    resizeRef.current = { startX: e.clientX, startWidth: panelWidth };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (ev: MouseEvent) => {
      if (!resizeRef.current) return;
      const dx = resizeRef.current.startX - ev.clientX;
      // Keep the drawer proportional: never wider than 60% of the viewport
      const maxW = Math.min(1000, Math.floor(window.innerWidth * 0.6));
      const next = Math.min(maxW, Math.max(320, resizeRef.current.startWidth + dx));
      onPanelResize(next);
    };
    const onUp = () => {
      resizeRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  if (!currentLayer) {
    return (
      <div className="attribute-table-drawer" style={{ width: panelWidth }}>
        <div className="attr-resize-handle" onMouseDown={startPanelResize} title="Drag to resize" />
        <div className="drawer-header">
          <h4>{t('attr.title')}</h4>
          <button className="drawer-close-btn" onClick={onClose} aria-label="Tutup"><X size={16} strokeWidth={1.75} /></button>
        </div>
        <div className="drawer-empty">{t('attr.emptyNoLayer')}</div>
      </div>
    );
  }

  return (
    <div className="attribute-table-drawer" style={{ width: panelWidth }}>
      <div className="attr-resize-handle" onMouseDown={startPanelResize} title="Drag to resize" />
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
            <X size={16} strokeWidth={1.75} />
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
                        {sortColumn === col ? (sortAsc ? <ChevronUp size={13} strokeWidth={1.75} /> : <ChevronDown size={13} strokeWidth={1.75} />) : <ChevronsUpDown size={13} strokeWidth={1.75} />}
                      </span>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {paginatedFeatures.map((f) => {
                const originalIndex = originalIndexOf(currentLayer, f);
                return (
                <tr key={featureKey(f, originalIndex)}>
                  <td className="td-action">
                    <button
                      className="zoom-feat-btn"
                      onClick={() => onZoomToFeature(f)}
                      title={t('attr.zoomTitle')}
                    >
                      <ZoomIn size={14} strokeWidth={1.75} /> {t('attr.zoom')}
                    </button>
                    {canEditCurrent && (
                      <>
                        <button
                          className="feat-edit-btn"
                          onClick={() => openEdit(f)}
                          title={t('attr.editTitle')}
                        >
                          <Pencil size={14} strokeWidth={1.75} />
                        </button>
                        <button
                          className="feat-delete-btn"
                          onClick={() => confirmDelete(f)}
                          title={t('attr.deleteTitle')}
                        >
                          <Trash2 size={14} strokeWidth={1.75} />
                        </button>
                      </>
                    )}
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
                );
              })}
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

      {/* Feature Editor Modal */}
      {editor && (
        <div className="attr-editor-overlay" onClick={closeEditor}>
          <div className="attr-editor-modal" onClick={(e) => e.stopPropagation()}>
            <div className="attr-editor-header">
              <h4>{t('attr.editTitleModal')}</h4>
              <button className="drawer-close-btn" onClick={closeEditor} aria-label="Tutup"><X size={16} strokeWidth={1.75} /></button>
            </div>
            <div className="attr-editor-body">
              {editableFields.length === 0 && (
                <div className="attr-editor-note">{t('attr.editorNoFields')}</div>
              )}
              {editableFields.map((name) => {
                const field = schema.find((s) => s.name === name);
                const label = field?.alias || name;
                const isNumeric = field?.dataType === 'integer' || field?.dataType === 'decimal';
                const isDate = field?.dataType === 'date';
                return (
                  <label className="attr-editor-row" key={name}>
                    <span className="attr-editor-label">{label}</span>
                    <input
                      type={isNumeric ? 'number' : isDate ? 'date' : 'text'}
                      value={String(editor.values[name] ?? '')}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, values: { ...prev.values, [name]: e.target.value } } : prev
                        )
                      }
                      placeholder={
                        isNumeric
                          ? '0'
                          : field?.dataType === 'boolean'
                          ? 'true/false'
                          : isDate
                          ? 'yyyy-mm-dd'
                          : '...'
                      }
                    />
                  </label>
                );
              })}
            </div>
            <div className="attr-editor-footer">
              <button className="attr-editor-btn cancel" onClick={closeEditor}>
                {t('attr.cancel')}
              </button>
              <button className="attr-editor-btn save" onClick={saveEditor}>
                {t('attr.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
