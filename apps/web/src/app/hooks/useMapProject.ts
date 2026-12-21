import React, { useCallback, useEffect, useRef, useState } from 'react'
import { tx } from '../../i18n'
import { useSearchParams } from 'react-router-dom'
import { LayerItem, BasemapOption, MapProjectConfig } from '../../types/map'
import { BASEMAPS } from '../../services/basemaps'
import { createAsset, updateAsset, fetchAsset, fetchFeatures } from '../../services/api'
import { APP_VERSION } from '../../config/version'
import { normalizeLayers } from '../../lib/mapProject'
import { confirmDialog } from '../../components/dialogs'

export const AUTOSAVE_KEY = 'mapStudio_autosave_v1'

export interface MapCoordsLike {
  lng: number
  lat: number
  zoom: number
  pitch: number
  bearing: number
}

export function useMapProject(options: {
  currentBasemap: BasemapOption
  mapCoords: MapCoordsLike
  layers: LayerItem[]
  setCurrentBasemap: (bm: BasemapOption) => void
  setMapCoords: React.Dispatch<React.SetStateAction<MapCoordsLike>>
  setLayers: React.Dispatch<React.SetStateAction<LayerItem[]>>
}) {
  const { currentBasemap, mapCoords, layers, setCurrentBasemap, setMapCoords, setLayers } = options
  const [searchParams] = useSearchParams()

  const [currentAssetId, setCurrentAssetId] = useState<string | null>(null)
  const [projectName, setProjectName] = useState<string>('')
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [assetLoading, setAssetLoading] = useState(false)

  // Save modal state
  const [showSaveModal, setShowSaveModal] = useState(false)
  const [saveTitle, setSaveTitle] = useState('')
  const [saveDesc, setSaveDesc] = useState('')
  /** Folder for a new map ('' = the root of my content). */
  const [saveFolder, setSaveFolder] = useState('')
  /** False when saving over the map that is open: it stays in its folder. */
  const [saveIsNew, setSaveIsNew] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const saveModeRef = useRef<'save' | 'saveAs'>('save')
  const baselineSnapshotRef = useRef<string>('')

  const applyConfig = useCallback(
    (config: any, title?: string, markClean = true) => {
      if (!config) return
      if (config.basemapId) {
        const bm = BASEMAPS.find((b) => b.id === config.basemapId)
        if (bm) setCurrentBasemap(bm)
      }
      if (Array.isArray(config.center)) {
        setMapCoords((p) => ({ ...p, lng: config.center[0], lat: config.center[1] }))
      }
      if (typeof config.zoom === 'number') setMapCoords((p) => ({ ...p, zoom: config.zoom }))
      if (typeof config.pitch === 'number') setMapCoords((p) => ({ ...p, pitch: config.pitch }))
      if (typeof config.bearing === 'number')
        setMapCoords((p) => ({ ...p, bearing: config.bearing }))
      if (Array.isArray(config.layers)) {
        setLayers(normalizeLayers(config.layers))
        // Hydrate referenced hosted datasets (policy-filtered by the API).
        config.layers
          .filter((l: any) => l?.assetId && !l.data && l.itemType !== 'raster')
          .forEach((l: any) => {
            fetchFeatures(l.assetId)
              .then((fc) =>
                setLayers((prev) =>
                  prev.map((x: any) =>
                    x.id === l.id ? { ...x, data: fc, featureCount: fc.features.length } : x
                  )
                )
              )
              .catch(() =>
                setLayers((prev) =>
                  prev.map((x: any) =>
                    x.id === l.id
                      ? {
                          ...x,
                          data: { type: 'FeatureCollection', features: [] },
                          error: tx('Tidak punya akses ke aset ini', 'No access to this asset')
                        }
                      : x
                  )
                )
              )
          })
      }
      setProjectName(title || config.title || '')
      if (markClean) {
        baselineSnapshotRef.current = JSON.stringify({
          basemapId: config.basemapId,
          center: Array.isArray(config.center) ? config.center : null,
          zoom: config.zoom ?? null,
          pitch: config.pitch ?? null,
          bearing: config.bearing ?? null,
          layers: Array.isArray(config.layers) ? config.layers : []
        })
        setHasUnsavedChanges(false)
      }
    },
    [setCurrentBasemap, setMapCoords, setLayers]
  )

  // Load asset from ?asset=<id> or auto-restore from localStorage on mount
  useEffect(() => {
    const assetId = searchParams.get('asset')
    if (assetId) {
      setAssetLoading(true)
      fetchAsset(assetId)
        .then((asset) => {
          const cfg = asset.config as any
          setCurrentAssetId(asset.id)
          applyConfig(cfg, asset.title)
          setHasUnsavedChanges(false)
        })
        .catch(() => {})
        .finally(() => setAssetLoading(false))
    } else {
      try {
        const raw = localStorage.getItem(AUTOSAVE_KEY)
        if (raw) {
          const saved = JSON.parse(raw)
          if (saved && saved.config) {
            applyConfig(saved.config, saved.projectName, false)
            setCurrentAssetId(saved.assetId || null)
            setHasUnsavedChanges(true)
          }
        }
      } catch {}
    }
  }, [searchParams, applyConfig])

  // Debounced autosave to localStorage
  useEffect(() => {
    if (assetLoading) return
    const { lng, lat, zoom, pitch, bearing } = mapCoords
    const snapshot = {
      projectName,
      assetId: currentAssetId,
      config: {
        basemapId: currentBasemap.id,
        center: [lng, lat],
        zoom,
        pitch,
        bearing,
        layers
      }
    }
    const t = setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(snapshot))
      } catch {}
    }, 400)
    return () => clearTimeout(t)
  }, [layers, mapCoords, currentBasemap, projectName, currentAssetId, assetLoading])

  const currentSnapshotString = useCallback((): string => {
    return JSON.stringify({
      basemapId: currentBasemap.id,
      center: [mapCoords.lng, mapCoords.lat],
      zoom: mapCoords.zoom,
      pitch: mapCoords.pitch,
      bearing: mapCoords.bearing,
      layers
    })
  }, [currentBasemap.id, mapCoords, layers])

  // Recompute dirty state whenever the map document changes
  useEffect(() => {
    if (assetLoading) return
    setHasUnsavedChanges(currentSnapshotString() !== baselineSnapshotRef.current)
  }, [currentSnapshotString, assetLoading])

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [hasUnsavedChanges])

  const handleBeforeNavigate = useCallback((): boolean | Promise<boolean> => {
    if (!hasUnsavedChanges) return true
    return confirmDialog({
      title: tx('Tinggalkan Map Studio?', 'Leave Map Studio?'),
      message: tx('Ada perubahan yang belum disimpan.', 'You have unsaved changes.'),
      confirmLabel: tx('Tinggalkan', 'Leave'),
      danger: true
    })
  }, [hasUnsavedChanges])

  const buildMapConfig = useCallback(
    (title: string, description: string): MapProjectConfig => ({
      title,
      description,
      version: APP_VERSION,
      createdAt: new Date().toISOString(),
      basemapId: currentBasemap.id,
      center: [mapCoords.lng, mapCoords.lat],
      zoom: mapCoords.zoom,
      pitch: mapCoords.pitch,
      bearing: mapCoords.bearing,
      layers: layers.map((l) => ({
        id: l.id,
        name: l.name,
        description: l.description,
        itemType: l.itemType,
        sourceType: l.sourceType,
        geometryType: l.geometryType,
        visible: l.visible,
        opacity: l.opacity,
        style: l.style,
        assetId: l.assetId,
        isUserDataset: l.isUserDataset,
        // Hosted datasets are referenced, not copied: the API re-checks access on load.
        data:
          l.assetId && l.isUserDataset && (l as any).config?.kind !== 'ogc' ? undefined : l.data,
        tileUrl: l.tileUrl,
        sourceLayer: l.sourceLayer,
        url: l.url,
        bounds: l.bounds,
        isLive: l.isLive,
        lastUpdated: l.lastUpdated,
        serviceType: l.serviceType,
        ogc: l.ogc,
        // Map Viewer–style layer configuration
        filter: l.filter,
        renderer: l.renderer,
        popup: l.popup,
        labels: l.labels,
        fields: l.fields,
        expressions: l.expressions,
        rasterStyle: l.rasterStyle,
        rasterInfo: l.rasterInfo
      }))
    }),
    [currentBasemap.id, mapCoords, layers]
  )

  const handleSaveMap = useCallback(() => {
    saveModeRef.current = 'save'
    setSaveTitle(currentAssetId ? projectName : '')
    setSaveDesc('')
    setSaveFolder('')
    setSaveIsNew(!currentAssetId)
    setSaveMsg(null)
    setShowSaveModal(true)
  }, [currentAssetId, projectName])

  const handleSaveAsMap = useCallback(() => {
    saveModeRef.current = 'saveAs'
    setSaveTitle(projectName ? `${projectName} (salinan)` : '')
    setSaveDesc('')
    setSaveFolder('')
    setSaveIsNew(true)
    setSaveMsg(null)
    setShowSaveModal(true)
  }, [projectName])

  const submitSaveMap = useCallback(async () => {
    const title = saveTitle.trim()
    if (!title) {
      setSaveMsg({ ok: false, text: tx('Judul tidak boleh kosong', 'Title cannot be empty') })
      return
    }
    setSaving(true)
    setSaveMsg(null)
    try {
      const config = buildMapConfig(title, saveDesc.trim()) as unknown as Record<string, unknown>
      let asset
      if (currentAssetId && saveModeRef.current === 'save') {
        asset = await updateAsset(currentAssetId, {
          title,
          description: saveDesc.trim(),
          tags: ['map-studio', 'peta'],
          config
        })
      } else {
        asset = await createAsset({
          title,
          type: 'map',
          folder: saveFolder || undefined,
          description: saveDesc.trim(),
          tags: ['map-studio', 'peta'],
          config
        })
      }
      setCurrentAssetId(asset.id)
      setProjectName(asset.title)
      baselineSnapshotRef.current = currentSnapshotString()
      setHasUnsavedChanges(false)
      try {
        localStorage.removeItem(AUTOSAVE_KEY)
      } catch {}
      setSaveMsg({
        ok: true,
        text:
          currentAssetId && saveModeRef.current === 'save'
            ? tx('Perubahan tersimpan', 'Changes saved')
            : tx('Peta berhasil disimpan ke Katalog', 'Map saved to Catalogue')
      })
      setTimeout(() => setShowSaveModal(false), 1200)
    } catch (err: any) {
      setSaveMsg({
        ok: false,
        text: err?.message || tx('Gagal menyimpan peta', 'Failed to save map')
      })
    } finally {
      setSaving(false)
    }
  }, [saveTitle, saveDesc, saveFolder, currentAssetId, buildMapConfig, currentSnapshotString])

  return {
    currentAssetId,
    projectName,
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
    setHasUnsavedChanges,
    setProjectName,
    setCurrentAssetId,
    applyConfig,
    handleBeforeNavigate,
    handleSaveMap,
    handleSaveAsMap,
    submitSaveMap
  }
}
