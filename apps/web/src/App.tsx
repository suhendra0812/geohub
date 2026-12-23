import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Layers, SlidersHorizontal, X } from 'lucide-react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import 'maplibre-gl-geo-editor/style.css'
import '@geoman-io/maplibre-geoman-free/dist/maplibre-geoman.css'

import { AUTO_BASEMAP_ID, basemapFor } from './services/basemaps'
import { useTheme } from './theme'
import { updateAsset, replaceFeatures, fetchAsset, isTable } from './services/api'
import { assetToDataset } from './services/datasets'
import { useSearchParams } from 'react-router-dom'
import {
  applyHostedEdit,
  applyLocalEdit,
  isEditableLayer,
  isHostedLayer,
  isServiceLayer,
  type FeatureEdit
} from './lib/featureEdits'
import {
  EditPanel,
  type EditHit,
  type EditMapApi,
  type GeomKind
} from './components/edit-panel/EditPanel'
import { confirmDialog, errorDialog } from './components/dialogs'
import { syncLayersToMap, removeLayerFromMap, styleReady } from './lib/mapSync'
import { buildMeasurementGeoJson } from './lib/geometry'
import { computeScaleBar, scaleDenominator } from './lib/scaleBar'
import { mapInsets, NO_INSETS, PANEL } from './lib/mapInsets'
import { snappingSetting } from './lib/snapping'
import { LayerItem } from './types/map'

import { useMap } from './app/hooks/useMap'
import { useLayers } from './app/hooks/useLayers'
import { useMeasurement } from './app/hooks/useMeasurement'
import { useMapProject } from './app/hooks/useMapProject'
import { SaveMapModal } from './app/components/SaveMapModal'
import { DeployFieldDialog } from './components/DeployFieldDialog'
import { useLanguage, tx } from './i18n'

import { Navbar } from './components/Navbar'
import { Sidebar } from './components/Sidebar'
import { MapControls } from './components/MapControls'
import { MapTools } from './components/MapTools'
import { AttributeTable } from './components/AttributeTable'
import { FeaturePopup, type PopupHit } from './components/FeaturePopup'
import { LayerPanel, LayerSettingsStrip, type LayerTab } from './components/layer-panel/LayerPanel'
import { layerPopup } from './lib/layerView'
import { MapMenu } from './components/MapMenu'
import { MapDock } from './components/MapDock'
import { useMobile } from './lib/useMobile'
import { BP } from './lib/breakpoints'

const studioSnapping = snappingSetting('geohub_studio_snapping')

const backendUrl = (path: string): string => {
  const base = import.meta.env.VITE_BACKEND_URL as string | undefined
  if (!base) return path
  return `${base.replace(/\/$/, '')}${path}`
}

/** Wide enough for the layers and the properties panel with a usable map between them. */
const roomForBoth = () => window.innerWidth >= BP.tablet + 76

export default function MapStudioApp() {
  const { t } = useLanguage()
  const { theme } = useTheme()
  // A new map follows the UI theme; a saved map's own basemap (applied later) wins.
  const [basemapId, setBasemapId] = useState(AUTO_BASEMAP_ID)
  const currentBasemap = basemapFor(basemapId, theme === 'dark')

  const {
    mapContainer,
    mapRef,
    editorRef,
    setEditorMode,
    isWebGLSupported,
    mapCoords,
    setView,
    setInsets,
    is3d,
    isFullscreen,
    setClickContext,
    setSnapContext,
    snapperRef,
    registerEditorSyncHandlers,
    loadFeaturesIntoEditor,
    flyToView,
    fitBoundsToData,
    selectBookmark,
    toggle3d,
    resetBearing,
    goHome,
    zoomIn,
    zoomOut,
    toggleFullscreen,
    locate,
    exportScreenshot
  } = useMap(currentBasemap)

  const [layers, setLayers] = useState<LayerItem[]>([])
  const layersRef = useRef<LayerItem[]>([])
  layersRef.current = layers

  // ---- pop-up state (fed into map click context) ----
  const [popupHits, setPopupHits] = useState<PopupHit[] | null>(null)
  const [highlight, setHighlight] = useState<{ layerId: string; fid: number } | null>(null)
  const [crudNotice, setCrudNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  // ---- layer selection, properties panel and attribute table (per layer) ----
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null)
  const [panelTab, setPanelTab] = useState<LayerTab>('style')
  const isMobile = useMobile()
  const [panelOpen, setPanelOpen] = useState(() => !isMobile && roomForBoth())
  /** The settings bar on a wide screen. It stays when the panel beside it is closed. */
  const [barOpen, setBarOpen] = useState(panelOpen)
  const [tableLayerId, setTableLayerId] = useState<string | null>(null)
  const [tableCollapsed, setTableCollapsed] = useState(false)
  const [tableHeight, setTableHeight] = useState(() =>
    typeof window !== 'undefined'
      ? Math.round(Math.min(360, Math.max(220, window.innerHeight * 0.34)))
      : 300
  )

  const {
    measurementMode,
    measurePoints,
    setMeasurementMode,
    addMeasurePoint,
    clearMeasurement,
    measurementValue
  } = useMeasurement()

  // ---- layer projection persistence (backend) ----
  const persistLayerData = useCallback(async (layer: LayerItem): Promise<boolean> => {
    if (!layer.assetId || !layer.isUserDataset) return true
    // A service layer of a reopened map has no asset config: its edits are saved with the map.
    if (isServiceLayer(layer) && !layer.config) return true
    try {
      const data = (layer.data as GeoJSON.FeatureCollection) || {
        type: 'FeatureCollection',
        features: []
      }
      if (layer.config?.kind === 'ogc') {
        // OGC (WFS) edits are kept as a snapshot on the service asset.
        await updateAsset(layer.assetId, { config: { ...(layer.config || {}), data } })
      } else {
        // Hosted datasets: features table (versioned, policy-checked, sync-aware).
        await replaceFeatures(layer.assetId, data)
      }
      return true
    } catch (err) {
      console.error('Failed to persist layer data:', err)
      return false
    }
  }, [])

  const onPersistNotice = useCallback((ok: boolean, silent = false) => {
    if (silent) {
      setCrudNotice(null)
      return
    }
    setCrudNotice(
      ok
        ? { kind: 'ok', text: tx('Data tersimpan di backend.', 'Data saved to the backend.') }
        : { kind: 'err', text: tx('Gagal menyimpan ke backend.', 'Failed to save to the backend.') }
    )
  }, [])

  // ---- map actions shims ----
  const fitBounds = useCallback(
    (data?: GeoJSON.FeatureCollection, padding = 80, maxZoom = 14) =>
      fitBoundsToData(data, padding, maxZoom),
    [fitBoundsToData]
  )

  const removeLayerFromMapCb = useCallback(
    (layerId: string) => removeLayerFromMap(mapRef.current, layerId),
    [mapRef]
  )

  // ---- Edit panel (create / update / delete features) ----
  const [editOpen, setEditOpen] = useState(false)
  const [editFocus, setEditFocus] = useState<string | null>(null)
  const [sketch, setSketch] = useState<GeoJSON.Feature | null>(null)
  const [editPick, setEditPick] = useState<EditHit[] | null>(null)
  const editOpenRef = useRef(false)
  editOpenRef.current = editOpen

  const {
    replaceLayerData,
    handleToggleLayerVisibility,
    handleChangeLayerOpacity,
    handleRemoveLayer,
    handleMoveLayer,
    handleZoomToLayer,
    handleAddDataset,
    handleZoomToFeature
  } = useLayers({
    layers,
    setLayers,
    persistLayerData,
    fitBounds,
    removeLayerFromMap: removeLayerFromMapCb,
    onPersistNotice
  })

  // `?add=<dataset id>` (back from "Impor dari berkas"): add that dataset as a layer, once.
  const [searchParams] = useSearchParams()
  const addParam = searchParams.get('add')
  const addedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!addParam || addedRef.current === addParam) return
    addedRef.current = addParam
    fetchAsset(addParam)
      .then((asset) => {
        const dataset = isTable(asset) ? null : assetToDataset(asset)
        if (dataset) return handleAddDataset(dataset)
      })
      .catch((e) => void errorDialog(e))
      .finally(() => {
        // Drop the parameter without a router navigation, so a reload does not add it again
        // and the map project (which watches the search params) is not reloaded.
        const url = new URL(window.location.href)
        url.searchParams.delete('add')
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
      })
  }, [addParam, handleAddDataset])

  // One feature edit (Edit panel or attribute table). Hosted datasets are
  // saved per feature through the versioned sync API; other layers are
  // updated in memory and saved the usual way (map / OGC snapshot).
  const applyFeatureEdit = useCallback(
    async (layerId: string, edit: FeatureEdit) => {
      const layer = layersRef.current.find((l) => l.id === layerId)
      if (!layer) throw new Error(tx('Layer tidak ditemukan.', 'Layer not found.'))
      if (isHostedLayer(layer)) {
        const next = await applyHostedEdit(layer, edit)
        replaceLayerData(layerId, next, { silent: true, persist: false })
        setCrudNotice({
          kind: 'ok',
          text: tx('Perubahan fitur tersimpan.', 'Feature change saved.')
        })
        window.setTimeout(() => setCrudNotice(null), 2500)
      } else {
        replaceLayerData(layerId, applyLocalEdit(layer, edit))
      }
    },
    [replaceLayerData]
  )

  const handleUpdateFeature = useCallback(
    (layerId: string, index: number, feature: GeoJSON.Feature) =>
      void applyFeatureEdit(layerId, { type: 'update', fid: index, feature }).catch(
        (e) => void errorDialog(e)
      ),
    [applyFeatureEdit]
  )
  const handleDeleteFeature = useCallback(
    (layerId: string, index: number) =>
      void applyFeatureEdit(layerId, { type: 'delete', fid: index }).catch(
        (e) => void errorDialog(e)
      ),
    [applyFeatureEdit]
  )

  const {
    currentAssetId,
    projectName,
    savedView,
    hasUnsavedChanges,
    assetLoading,
    showSaveModal,
    saveTitle,
    setSaveTitle,
    saveDesc,
    setSaveDesc,
    saveFolder,
    setSaveFolder,
    saveIsNew,
    saving,
    saveMsg,
    setShowSaveModal,
    handleBeforeNavigate,
    handleSaveMap,
    handleSaveAsMap,
    submitSaveMap
  } = useMapProject({
    basemapId,
    mapCoords,
    layers,
    setBasemapId,
    setView,
    setLayers
  })

  // A deployment opens the saved map, so what is on screen has to be saved first.
  const [deployOpen, setDeployOpen] = useState(false)
  const handleDeployField = useCallback(async () => {
    if (currentAssetId && !hasUnsavedChanges) return setDeployOpen(true)
    const save = await confirmDialog({
      title: tx('Simpan peta dulu?', 'Save the map first?'),
      message: tx(
        'Field membuka peta yang tersimpan. Simpan perubahan Anda, lalu pilih Deploy ke Field lagi.',
        'Field opens the saved map. Save your changes, then choose Deploy to Field again.'
      ),
      confirmLabel: tx('Simpan peta', 'Save map')
    })
    if (save) handleSaveMap()
  }, [currentAssetId, hasUnsavedChanges, handleSaveMap])

  // Live edits from the layer properties panel (filter, style, pop-up, labels, fields, expressions).
  const handleUpdateLayer = useCallback((layerId: string, patch: Partial<LayerItem>) => {
    setLayers((prev) => prev.map((l) => (l.id === layerId ? { ...l, ...patch } : l)))
  }, [])

  const openLayerSettings = useCallback((layerId: string, tab: LayerTab) => {
    setSelectedLayerId(layerId)
    setPanelTab(tab)
    setEditOpen(false)
    setEditFocus(null)
    setEditPick(null)
    setPanelOpen(true)
    setBarOpen(true)
  }, [])

  const openTable = useCallback((layerId: string) => {
    setSelectedLayerId(layerId)
    setTableCollapsed(false)
    setTableLayerId((cur) => (cur === layerId ? null : layerId))
  }, [])

  // Keep selection / table / pop-up pointing at existing layers.
  useEffect(() => {
    const ids = new Set(layers.map((l) => l.id))
    if (selectedLayerId && !ids.has(selectedLayerId)) setSelectedLayerId(layers[0]?.id ?? null)
    if (!selectedLayerId && layers.length) setSelectedLayerId(layers[0].id)
    if (tableLayerId && !ids.has(tableLayerId)) setTableLayerId(null)
    if (popupHits && popupHits.some((h) => !ids.has(h.layerId))) setPopupHits(null)
  }, [layers, selectedLayerId, tableLayerId, popupHits])

  const selectedLayer = layers.find((l) => l.id === selectedLayerId) ?? null
  const tableLayer = layers.find((l) => l.id === tableLayerId) ?? null

  // Geo-editor -> Edit panel: a finished sketch becomes the new feature's shape.
  useEffect(() => {
    registerEditorSyncHandlers({
      onFeatureCreated: (feature) => {
        if (editOpenRef.current && feature?.geometry) setSketch({ ...feature, properties: {} })
      },
      onDataChanged: () => {}
    })
  }, [registerEditorSyncHandlers])

  // Editor calls are async (geoman import/delete); run them strictly in order
  // so a "clear" never lands after the next "load".
  const editorQueue = useRef<Promise<unknown>>(Promise.resolve())
  const enqueue = useCallback((fn: () => Promise<unknown>) => {
    editorQueue.current = editorQueue.current
      .then(fn, fn)
      .catch((e) => console.warn('Editor notice:', e))
  }, [])
  const editMapApi = useMemo<EditMapApi>(() => {
    const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
    return {
      startDraw: (kind: GeomKind) => {
        setSketch(null)
        snapperRef.current?.reset()
        enqueue(async () => {
          await setEditorMode(null)
          await loadFeaturesIntoEditor(empty)
          await setEditorMode(kind === 'point' ? 'marker' : kind)
        })
      },
      editGeometry: (feature) => {
        const isPoint = /Point/.test(feature.geometry?.type ?? '')
        if (feature.geometry) snapperRef.current?.keep(feature.geometry)
        enqueue(async () => {
          await setEditorMode(null)
          await loadFeaturesIntoEditor({
            type: 'FeatureCollection',
            features: [{ type: 'Feature', geometry: feature.geometry, properties: {} }]
          })
          await setEditorMode(isPoint ? 'drag' : 'change')
        })
      },
      readGeometry: () => {
        const fc = editorRef.current?.getAllFeatureCollection()
        const geometry = fc?.features?.[0]?.geometry ?? null
        return geometry && (snapperRef.current?.exact(geometry) ?? geometry)
      },
      stop: () => {
        setSketch(null)
        snapperRef.current?.reset()
        enqueue(async () => {
          await setEditorMode(null)
          await loadFeaturesIntoEditor(empty)
        })
      }
    }
  }, [enqueue, loadFeaturesIntoEditor, setEditorMode, editorRef, snapperRef])

  // On a wide screen the properties come back when editing ends.
  const openEdit = useCallback((focusLayerId: string | null = null) => {
    setPopupHits(null)
    setEditFocus(focusLayerId)
    setEditOpen(true)
    setBarOpen(true)
  }, [])
  const closeEdit = useCallback(() => {
    setEditOpen(false)
    setEditFocus(null)
    setEditPick(null)
  }, [])
  // Sidebar pencil: open the Edit panel on that layer (again = close).
  const toggleEditingLayer = useCallback(
    (layer: LayerItem) => {
      if (editOpen && editFocus === layer.id) closeEdit()
      else openEdit(layer.id)
    },
    [editOpen, editFocus, openEdit, closeEdit]
  )

  // ---- one panel at a time ----
  // The menu, the layers panel, the properties panel, the Edit panel and the attribute
  // table never pile up. On a phone every panel is a bottom sheet, so all of them
  // exclude each other. On a wide screen the layers panel (left) and the properties
  // panel (right) start open, together when the map between them is still wide enough, and the
  // menu opens over them without closing them. A closed one leaves a button in its corner of the map.
  const [menuOpen, setMenuOpen] = useState(false)
  const [layersOpen, setLayersOpen] = useState(() => !isMobile)
  /* eslint-disable react-hooks/exhaustive-deps -- each effect reacts to one panel opening */
  useEffect(() => {
    if (!menuOpen || !isMobile) return
    setLayersOpen(false)
    setPanelOpen(false)
    closeEdit()
    setTableLayerId(null)
  }, [menuOpen])
  useEffect(() => {
    if (!layersOpen) return
    setMenuOpen(false)
    if (isMobile) {
      setPanelOpen(false)
      closeEdit()
      setTableLayerId(null)
    } else if (!roomForBoth()) {
      setPanelOpen(false)
      closeEdit()
    }
  }, [layersOpen])
  useEffect(() => {
    if (!isMobile) return
    setLayersOpen(false)
    setPanelOpen(false)
  }, [isMobile])
  useEffect(() => {
    if (!panelOpen) return
    setMenuOpen(false)
    if (isMobile) {
      setLayersOpen(false)
      setTableLayerId(null)
    } else if (!roomForBoth()) setLayersOpen(false)
  }, [panelOpen])
  useEffect(() => {
    if (!editOpen) return
    setMenuOpen(false)
    if (isMobile) {
      setPanelOpen(false)
      setLayersOpen(false)
      setTableLayerId(null)
    } else if (!roomForBoth()) setLayersOpen(false)
  }, [editOpen])
  useEffect(() => {
    if (!tableLayerId || !isMobile) return
    setMenuOpen(false)
    setLayersOpen(false)
    setPanelOpen(false)
    closeEdit()
  }, [tableLayerId])
  /* eslint-enable react-hooks/exhaustive-deps */
  const propertiesShown = !editOpen && panelOpen && !!selectedLayer
  const settingsShown = editOpen || propertiesShown
  const barShown = settingsShown || (barOpen && !!selectedLayer)
  // Room the floating panels take on a wide screen (on a phone they are sheets over the map).
  const insets =
    isMobile || isFullscreen
      ? NO_INSETS
      : mapInsets({
          layersOpen,
          barOpen: barShown,
          settingsOpen: settingsShown,
          table: tableLayer ? (tableCollapsed ? PANEL.tableHead : tableHeight) : null
        })
  const { left, right, bottom } = insets
  useEffect(() => {
    setInsets({ top: 0, left, right, bottom })
  }, [setInsets, left, right, bottom])
  const toggleProperties = useCallback(() => {
    if (propertiesShown) setPanelOpen(false)
    else if (selectedLayer) {
      closeEdit()
      openLayerSettings(selectedLayer.id, panelTab)
    }
  }, [propertiesShown, selectedLayer, closeEdit, openLayerSettings, panelTab])

  // Feed the map click handler with the latest interactive context.
  useEffect(() => {
    const layerNamesBySuffixId: Record<string, string> = {}
    layers.forEach((l) => {
      layerNamesBySuffixId[l.id] = l.name
    })
    setClickContext({
      measurementMode,
      layerNamesBySuffixId,
      // While editing, every visible editable layer is clickable (pop-ups or not).
      popupLayerIds: editOpen
        ? layers.filter((l) => l.visible && isEditableLayer(l)).map((l) => l.id)
        : layers.filter((l) => l.visible && l.data && layerPopup(l).enabled).map((l) => l.id),
      onAddMeasurePoint: addMeasurePoint,
      onInspect: (info) => {
        if (editOpen) {
          if (info) setEditPick(info.hits.map((h) => ({ layerId: h.layerId, fid: h.fid })))
          return
        }
        setPopupHits(info ? info.hits : null)
      }
    })
  }, [layers, measurementMode, addMeasurePoint, setClickContext, editOpen])

  // Editing snaps to every visible layer; the feature being reshaped is the highlighted one.
  const [snapping, setSnapping] = useState(studioSnapping.read)
  useEffect(() => {
    setSnapContext({ on: editOpen && snapping, layers, skip: highlight })
  }, [setSnapContext, editOpen, snapping, layers, highlight])

  const onPopupActive = useCallback((hit: PopupHit | null) => {
    setHighlight(hit ? { layerId: hit.layerId, fid: hit.fid } : null)
  }, [])

  // Sync layer sources/styles to the map.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const syncFn = () => syncLayersToMap(map, layers, highlight)
    if (styleReady(map)) {
      syncFn()
    } else {
      map.once('style.load', syncFn)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layers, mapRef.current, highlight])

  // Sync measurement overlay.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady(map)) return
    try {
      const sourceId = 'measurement-source'
      const geoJson = buildMeasurementGeoJson(measurePoints, measurementMode)
      if (!map.getSource(sourceId)) {
        map.addSource(sourceId, { type: 'geojson', data: geoJson })
        map.addLayer({
          id: 'measurement-line-layer',
          type: measurementMode === 'area' ? 'fill' : 'line',
          source: sourceId,
          paint:
            measurementMode === 'area'
              ? { 'fill-color': '#f43f5e', 'fill-opacity': 0.3 }
              : { 'line-color': '#f43f5e', 'line-width': 3, 'line-dasharray': [2, 2] }
        } as any)
        map.addLayer({
          id: 'measurement-point-layer',
          type: 'circle',
          source: sourceId,
          filter: ['==', '$type', 'Point'],
          paint: {
            'circle-radius': 6,
            'circle-color': '#f43f5e',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#ffffff'
          }
        })
      } else {
        ;(map.getSource(sourceId) as maplibregl.GeoJSONSource).setData(geoJson)
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measurePoints, measurementMode])

  if (!isWebGLSupported) {
    return <WebGLErrorScreen />
  }

  const scale = computeScaleBar(mapCoords.lat, mapCoords.zoom)
  // Only on a wide screen: the panels there float over the map (see map-layout.css).
  const panelVars = {
    '--ms-left': `${left}px`,
    '--ms-right': `${right}px`,
    '--ms-bottom': `${bottom}px`
  } as React.CSSProperties

  return (
    <div className="map-studio-app">
      <div className="map-studio-content">
        <Navbar
          projectName={projectName}
          hasUnsavedChanges={hasUnsavedChanges}
          onSaveMap={handleSaveMap}
          onSaveAsMap={handleSaveAsMap}
          onDeployField={() => void handleDeployField()}
          menuOpen={menuOpen}
          onToggleMenu={() => setMenuOpen((v) => !v)}
          tools={
            <MapTools
              basemapId={basemapId}
              onSelectBasemap={setBasemapId}
              onSelectBookmark={(bm) => selectBookmark(bm.center, bm.zoom, bm.pitch, bm.bearing)}
              onExportScreenshot={exportScreenshot}
              measurementMode={measurementMode}
              onSetMeasurementMode={setMeasurementMode}
            />
          }
        />

        <MapMenu
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          onBeforeNavigate={handleBeforeNavigate}
        />

        <div
          className={`map-studio-main ${settingsShown ? 'settings-open' : ''} ${tableLayer ? 'table-open' : ''}`}
          style={panelVars}
        >
          <Sidebar
            layers={layers}
            onToggleLayerVisibility={handleToggleLayerVisibility}
            onChangeLayerOpacity={handleChangeLayerOpacity}
            onRemoveLayer={handleRemoveLayer}
            onMoveLayer={handleMoveLayer}
            onZoomToLayer={handleZoomToLayer}
            selectedLayerId={selectedLayerId}
            onSelectLayer={setSelectedLayerId}
            onOpenSettings={openLayerSettings}
            onOpenTable={openTable}
            tableLayerId={tableLayerId}
            onAddDataset={handleAddDataset}
            editingTargetLayerId={editOpen ? editFocus : null}
            onToggleEditingTarget={toggleEditingLayer}
            open={layersOpen}
            onOpenChange={setLayersOpen}
          />

          <div className="map-center-col">
            <div className="map-view-wrapper">
              <div ref={mapContainer} className="map-canvas" />

              <MapControls
                zoom={mapCoords.zoom}
                scale={scaleDenominator(mapCoords.lat, mapCoords.zoom)}
                onZoomIn={zoomIn}
                onZoomOut={zoomOut}
                onHome={() => goHome(savedView)}
                bearing={mapCoords.bearing}
                onResetBearing={resetBearing}
                onLocate={locate}
                is3d={is3d}
                onToggle3d={toggle3d}
                isFullscreen={isFullscreen}
                onToggleFullscreen={toggleFullscreen}
                measurementMode={measurementMode}
                onClearMeasurement={clearMeasurement}
                onEndMeasurement={() => setMeasurementMode('none')}
                measurementValue={measurementValue}
              />

              {!isMobile && !isFullscreen && !layersOpen && (
                <button
                  type="button"
                  className="map-corner left"
                  onClick={() => setLayersOpen(true)}
                  title={tx('Buka panel layer', 'Open layer panel')}
                  aria-label={tx('Buka panel layer ({n})', 'Open layer panel ({n})', {
                    n: layers.length
                  })}
                >
                  <Layers size={22} strokeWidth={1.75} />
                  <span className="map-dock-badge">{layers.length}</span>
                </button>
              )}
              {!isMobile && !isFullscreen && !barShown && (
                <button
                  type="button"
                  className="map-corner right"
                  onClick={() => setBarOpen(true)}
                  disabled={!selectedLayer}
                  title={
                    selectedLayer
                      ? tx('Buka properti', 'Open properties')
                      : tx('Tambahkan layer dulu', 'Add a layer first')
                  }
                  aria-label={tx('Buka properti', 'Open properties')}
                >
                  <SlidersHorizontal size={22} strokeWidth={1.75} />
                </button>
              )}

              {popupHits && popupHits.length > 0 && (
                <FeaturePopup
                  hits={popupHits}
                  layers={layers}
                  onClose={() => setPopupHits(null)}
                  onActive={onPopupActive}
                  onZoom={handleZoomToFeature}
                  onOpenTable={openTable}
                />
              )}

              <div className="map-scale-bar" title={tx('Perkiraan skala', 'Approximate scale')}>
                <div className="map-scale-line" style={{ width: `${scale.width}px` }}></div>
                <span className="map-scale-label">{scale.label}</span>
              </div>
            </div>

            {tableLayer && (
              <AttributeTable
                layer={tableLayer}
                height={tableHeight}
                onResize={setTableHeight}
                collapsed={tableCollapsed && !isMobile}
                onCollapse={isMobile ? undefined : setTableCollapsed}
                selectedFid={
                  highlight && highlight.layerId === tableLayer.id ? highlight.fid : null
                }
                onSelectFeature={(fid) => setPopupHits([{ layerId: tableLayer.id, fid }])}
                onZoomToFeature={handleZoomToFeature}
                onUpdateFeature={handleUpdateFeature}
                onDeleteFeature={handleDeleteFeature}
                onOpenFilter={() => openLayerSettings(tableLayer.id, 'filter')}
                onClose={() => setTableLayerId(null)}
              />
            )}
          </div>

          {editOpen && (
            <EditPanel
              layers={layers}
              focusLayerId={editFocus}
              sketch={sketch}
              pickHits={editPick}
              onPickConsumed={() => setEditPick(null)}
              map={editMapApi}
              snapping={snapping}
              onSnapping={(on) => {
                studioSnapping.write(on)
                setSnapping(on)
              }}
              onApply={applyFeatureEdit}
              onHighlight={(h) => setHighlight(h)}
              onZoom={handleZoomToFeature}
              onClose={() => {
                setPanelOpen(false)
                closeEdit()
              }}
            />
          )}
          {!editOpen && panelOpen && selectedLayer && (
            <LayerPanel
              layer={selectedLayer}
              tab={panelTab}
              onTab={setPanelTab}
              onChange={(patch) => handleUpdateLayer(selectedLayer.id, patch)}
              onClose={() => setPanelOpen(false)}
            />
          )}
          {barShown && (
            <LayerSettingsStrip
              layer={selectedLayer}
              tab={panelTab}
              open={propertiesShown}
              onPick={(tab) => {
                if (propertiesShown && tab === panelTab) setPanelOpen(false)
                else if (selectedLayer) openLayerSettings(selectedLayer.id, tab)
              }}
              editOpen={editOpen}
              onEdit={() => (editOpen ? closeEdit() : openEdit(selectedLayerId))}
              onClose={() => {
                setBarOpen(false)
                setPanelOpen(false)
                closeEdit()
              }}
            />
          )}
        </div>

        <MapDock
          layerCount={layers.length}
          layersOpen={layersOpen}
          propertiesOpen={propertiesShown}
          canOpenProperties={!!selectedLayer}
          onToggleLayers={() => setLayersOpen((v) => !v)}
          onToggleProperties={toggleProperties}
        />

        {crudNotice && (
          <div className={`crud-notice crud-${crudNotice.kind}`}>
            {crudNotice.text}
            <button className="crud-notice-close" onClick={() => setCrudNotice(null)}>
              <X size={16} strokeWidth={1.75} />
            </button>
          </div>
        )}

        {showSaveModal && (
          <SaveMapModal
            saving={saving}
            title={saveTitle}
            setTitle={setSaveTitle}
            desc={saveDesc}
            setDesc={setSaveDesc}
            folder={saveFolder}
            setFolder={setSaveFolder}
            showFolder={saveIsNew}
            msg={saveMsg}
            onClose={() => !saving && setShowSaveModal(false)}
            onSubmit={submitSaveMap}
          />
        )}
        {deployOpen && currentAssetId && (
          <DeployFieldDialog
            mapId={currentAssetId}
            mapTitle={projectName}
            layers={layers}
            onClose={() => setDeployOpen(false)}
          />
        )}
      </div>
    </div>
  )
}

function WebGLErrorScreen() {
  return (
    <div
      className="webgl-error-container"
      style={{
        height: '100vh',
        width: '100vw',
        background: '#0b1120',
        color: '#f8fafc',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px'
      }}
    >
      <div
        style={{
          maxWidth: '560px',
          background: '#1e293b',
          border: '1px solid #f59e0b',
          borderRadius: '12px',
          padding: '24px',
          boxShadow: '0 20px 40px rgba(0,0,0,0.6)'
        }}
      >
        <h2 style={{ color: '#fcd34d', marginBottom: '12px', fontSize: '18px' }}>
          <AlertTriangle size={18} strokeWidth={1.75} />{' '}
          {tx(
            'Akselerasi perangkat keras WebGL diperlukan',
            tx(
              'Akselerasi perangkat keras WebGL diperlukan',
              'WebGL Hardware Acceleration Required'
            )
          )}
        </h2>
        <p style={{ color: '#94a3b8', fontSize: '13px', lineHeight: 1.5, marginBottom: '16px' }}>
          {tx(
            'MapLibre GL membutuhkan dukungan WebGL di browser. Pastikan akselerasi perangkat keras aktif di pengaturan browser (mis. Chrome:',
            'MapLibre GL requires WebGL support in your browser. Please ensure hardware acceleration is enabled in your browser settings (e.g. Chrome:'
          )}{' '}
          <code>chrome://settings/system</code> &gt; "Use graphics acceleration when available").
        </p>
        <button
          onClick={() => window.location.reload()}
          style={{
            background: '#047857',
            color: 'white',
            border: 'none',
            padding: '8px 16px',
            borderRadius: '6px',
            cursor: 'pointer',
            fontWeight: 600
          }}
        >
          {tx('Coba lagi', tx('Coba lagi', 'Retry Initialization'))}
        </button>
      </div>
    </div>
  )
}
