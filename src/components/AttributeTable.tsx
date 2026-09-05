import React, { useState, useMemo, useRef, useCallback } from 'react';
import { LayerItem, DatasetFieldSchema } from '../types/map';
import { downloadJsonFile } from '../services/gisUtils';
import { useLanguage } from '../i18n';

interface AttributeTableProps {
  layers: LayerItem[];
  selectedLayerId: string | null;
  onSelectLayer: (layerId: string) => void;
  onZoomToFeature: (feature: GeoJSON.Feature) => void;
  onAddFeature: (layerId: string, feature: GeoJSON.Feature) => void;
  onUpdateFeature: (layerId: string, index: number, feature: GeoJSON.Feature) => void;
  onDeleteFeature: (layerId: string, index: number) => void;
  onSetPlacePointHandler: (handler: ((coords: [number, number]) => void) | null) => void;
  panelWidth: number;
  onPanelResize: (width: number) => void;
  onClose: () => void;
}

interface EditorState {
  mode: 'add' | 'edit';
  index: number;
  values: Record<string, unknown>;
}

export const AttributeTable: React.FC<AttributeTableProps> = ({
  layers,
  selectedLayerId,
  onSelectLayer,
  onZoomToFeature,
  onAddFeature,
  onUpdateFeature,
  onDeleteFeature,
  onSetPlacePointHandler,
  panelWidth,
  onPanelResize,
  onClose
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [geomCoords, setGeomCoords] = useState<[number, number][]>([]);
  const [placingGeom, setPlacingGeom] = useState(false);
  const resizeRef = useRef<{
    startX: number;
    startWidth: number;
  } | null>(null);
  const pageSize = 10;
  const { t } = useLanguage();

  const currentLayer = layers.find((l) => l.id === selectedLayerId) || layers[0];

  const geomType = (currentLayer?.geometryType || 'Point').replace('Multi', '');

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

  const clearGeometryPlacement = () => {
    setGeomCoords([]);
    setPlacingGeom(false);
    onSetPlacePointHandler(null);
  };

  const openAdd = () => {
    const values: Record<string, unknown> = { created_at: new Date().toISOString() };
    editableFields.forEach((name) => {
      if (!(name in values)) values[name] = '';
    });
    clearGeometryPlacement();
    setEditor({ mode: 'add', index: -1, values });
  };

  const openEdit = (feature: GeoJSON.Feature) => {
    const values: Record<string, unknown> = {};
    editableFields.forEach((name) => {
      values[name] = feature.properties ? feature.properties[name] : '';
    });
    clearGeometryPlacement();
    setEditor({ mode: 'edit', index: processedFeatures.indexOf(feature), values });
  };

  const handleMapClick = useCallback(
    (coords: [number, number]) => {
      if (geomType === 'Point') {
        setGeomCoords([coords]);
        setPlacingGeom(false);
        onSetPlacePointHandler(null);
      } else {
        setGeomCoords((prev) => [...prev, coords]);
      }
    },
    [geomType, onSetPlacePointHandler]
  );

  const beginPlaceGeometry = () => {
    if (!currentLayer) return;
    setGeomCoords([]);
    setPlacingGeom(true);
    onSetPlacePointHandler(handleMapClick);
  };

  const finishPlaceGeometry = () => {
    setPlacingGeom(false);
    onSetPlacePointHandler(null);
  };

  const saveEditor = () => {
    if (!currentLayer || !editor) return;
    const props: Record<string, unknown> = {};
    editableFields.forEach((name) => {
      let raw = editor.values[name] ?? '';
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
    props.created_at = props.created_at || new Date().toISOString();

    if (editor.mode === 'add') {
      const geomType = (currentLayer.geometryType || 'Point').replace('Multi', '');
      let geometry: GeoJSON.Geometry;
      if (geomType === 'Point') {
        if (geomCoords.length < 1) {
          window.alert(t('attr.placePointFirst'));
          return;
        }
        geometry = { type: 'Point', coordinates: [geomCoords[0][0], geomCoords[0][1]] };
      } else if (geomType === 'LineString') {
        if (geomCoords.length < 2) {
          window.alert(t('attr.placeGeomFirst', { n: 2 }));
          return;
        }
        geometry = { type: 'LineString', coordinates: geomCoords };
      } else {
        if (geomCoords.length < 3) {
          window.alert(t('attr.placeGeomFirst', { n: 3 }));
          return;
        }
        geometry = { type: 'Polygon', coordinates: [[...geomCoords, geomCoords[0]]] };
      }
      const feature: GeoJSON.Feature = { type: 'Feature', properties: props, geometry };
      onAddFeature(currentLayer.id, feature);
    } else {
      const idx = editor.index;
      const current = currentLayer.data?.features[idx];
      if (current) {
        const feature: GeoJSON.Feature = { ...current, properties: { ...current.properties, ...props } };
        onUpdateFeature(currentLayer.id, idx, feature);
      }
    }
    setEditor(null);
    clearGeometryPlacement();
  };

  const confirmDelete = (feature: GeoJSON.Feature) => {
    if (!currentLayer) return;
    const label = feature.properties?.name
      || (editableFields.length > 0 && feature.properties ? feature.properties[editableFields[0]] : undefined)
      || 'fitur ini';
    if (window.confirm(`Hapus "${String(label)}"?`)) {
      onDeleteFeature(currentLayer.id, processedFeatures.indexOf(feature));
    }
  };

  const closeEditor = () => {
    setEditor(null);
    clearGeometryPlacement();
  };

  const startPanelResize = (e: React.MouseEvent) => {
    e.preventDefault();
    resizeRef.current = { startX: e.clientX, startWidth: panelWidth };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (ev: MouseEvent) => {
      if (!resizeRef.current) return;
      const dx = resizeRef.current.startX - ev.clientX;
      const next = Math.min(1000, Math.max(320, resizeRef.current.startWidth + dx));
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
          <button className="drawer-close-btn" onClick={onClose}>✕</button>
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

          {currentLayer.isUserDataset && (
            <button className="export-table-btn add-row-btn" onClick={openAdd} title={t('attr.addTitle')}>
              + {t('attr.addRow')}
            </button>
          )}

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
                    {currentLayer.isUserDataset && (
                      <>
                        <button
                          className="feat-edit-btn"
                          onClick={() => openEdit(f)}
                          title={t('attr.editTitle')}
                        >
                          ✏️
                        </button>
                        <button
                          className="feat-delete-btn"
                          onClick={() => confirmDelete(f)}
                          title={t('attr.deleteTitle')}
                        >
                          🗑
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

      {/* Feature Editor Modal */}
      {editor && (
        <div className={`attr-editor-overlay ${placingGeom ? 'attr-editor-overlay--placing' : ''}`} onClick={closeEditor}>
          <div className="attr-editor-modal" onClick={(e) => e.stopPropagation()}>
            <div className="attr-editor-header">
              <h4>{editor.mode === 'add' ? t('attr.addTitleModal') : t('attr.editTitleModal')}</h4>
              <button className="drawer-close-btn" onClick={closeEditor}>✕</button>
            </div>
            <div className="attr-editor-body">
              {editor.mode === 'add' && (
                <div className="attr-editor-geom">
                  <span className={`badge-${geomType.toLowerCase()}`}>
                    {currentLayer.geometryType}
                  </span>
                  {placingGeom ? (
                    <>
                      <span className="attr-editor-coord">
                        {geomType === 'Point'
                          ? t('attr.placePointHint')
                          : t('attr.geomPlacingHint', { n: geomCoords.length })}
                      </span>
                      {geomType !== 'Point' && (
                        <button className="attr-editor-btn place" onClick={finishPlaceGeometry}>
                          {t('attr.finish')}
                        </button>
                      )}
                    </>
                  ) : geomCoords.length > 0 ? (
                    <span className="attr-editor-coord">
                      {geomType === 'Point'
                        ? t('attr.coordSelected', { lng: geomCoords[0][0].toFixed(6), lat: geomCoords[0][1].toFixed(6) })
                        : t('attr.geomPlacedCount', { n: geomCoords.length })}
                    </span>
                  ) : (
                    <button className="attr-editor-btn place" onClick={beginPlaceGeometry}>
                      {geomType === 'Point' ? '📍 ' : geomType === 'LineString' ? '〰️ ' : '⬡ '}
                      {t(geomType === 'Point' ? 'attr.placePoint' : geomType === 'LineString' ? 'attr.placeLine' : 'attr.placePolygon')}
                    </button>
                  )}
                </div>
              )}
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
              {editor.mode === 'add' && (
                <div className="attr-editor-note">{t('attr.editorGeomHint')}</div>
              )}
            </div>
            <div className="attr-editor-footer">
              <button className="attr-editor-btn cancel" onClick={closeEditor}>
                {t('attr.cancel')}
              </button>
              <button className="attr-editor-btn save" onClick={saveEditor}>
                {editor.mode === 'add' ? t('attr.addRow') : t('attr.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
