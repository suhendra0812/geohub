import { useEffect, useRef, useState, useCallback } from 'react'
import * as maplibregl from 'maplibre-gl'
import { Map as MapLibreMap } from 'maplibre-gl'
import { GeoEditor } from 'maplibre-gl-geo-editor'
import { Geoman } from '@geoman-io/maplibre-geoman-free'
import type { GeoEditorOptions } from 'maplibre-gl-geo-editor'
import { BasemapOption, EditorGeomanTool, LayerItem } from '../../types/map'
import { getGeoJsonBounds } from '../../services/gisUtils'
import { fitPadding, NO_INSETS, type Insets } from '../../lib/mapInsets'
import { queryableLayerIds } from '../../lib/mapSync'
import { Snapper } from '../../lib/snapping'
import { WIDE_QUERY } from '../../lib/breakpoints'
import { tx } from '../../i18n'
import { alertDialog } from '../../components/dialogs'

/** The part of Geoman's snapping helper that is used here. */
interface SnappingHelper {
  getCustomLngLatsSnapping: (p: [number, number]) => [number, number] | null
}

export interface MapCoords {
  lng: number
  lat: number
  zoom: number
  pitch: number
  bearing: number
}

export const DEFAULT_CENTER: [number, number] = [116.75, -1.05]
export const DEFAULT_ZOOM = 5.2
const DEFAULT_VIEW: MapCoords = {
  lng: DEFAULT_CENTER[0],
  lat: DEFAULT_CENTER[1],
  zoom: DEFAULT_ZOOM,
  pitch: 0,
  bearing: 0
}

/** Features under a map click (top-most first), as layer id + feature index. */
export interface InspectedFeature {
  hits: { layerId: string; fid: number; coordinates: [number, number] }[]
  coordinates: [number, number]
}

export interface EditorSyncHandlers {
  /** A feature was created while a drawing target layer is active (or not). */
  onFeatureCreated: (feature: GeoJSON.Feature) => void
  /** Any create/edit/delete/attribute change occurred: sync the editor data back. */
  onDataChanged: () => void
}

/**
 * Dragging a point asks Geoman's pointer where it is, but this version of Geoman leaves the
 * pointer off in that mode, so the point only follows the mouse. This stands in for the pointer,
 * with snapping. It listens before the map does, so it is never one move behind.
 *
 * Geoman's own pointer, used in the other modes, only follows a mouse: a finger moves it here.
 */
function dragPointer(
  map: MapLibreMap,
  geoman: Geoman,
  pull: (at: [number, number], p: [number, number]) => [number, number]
) {
  const box = map.getCanvasContainer()
  let at: [number, number] = [0, 0]
  let held = false
  const down = () => {
    held = true
  }
  const up = () => {
    held = false
  }
  const under = (e: MouseEvent | Touch) => {
    const { left, top } = box.getBoundingClientRect()
    const p: [number, number] = [e.clientX - left, e.clientY - top]
    return pull(map.unproject(p).toArray(), p)
  }
  const move = (e: MouseEvent) => {
    if (held) at = under(e)
  }
  // The box goes away with the map, and this listener with it.
  box.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length === 1) geoman.markerPointer.marker?.setLngLat(under(e.touches[0]))
    },
    true
  )
  const pointer = {
    getLngLat: () => at,
    setLngLat: (to: [number, number]) => {
      at = to
    },
    remove: () => {}
  }
  const listen = (change: 'addEventListener' | 'removeEventListener') => {
    box[change]('mousedown', down, true)
    box[change]('mousemove', move as EventListener, true)
    window[change]('mouseup', up, true)
  }
  let on = false
  return {
    start: () => {
      if (on) return
      on = true
      geoman.markerPointer.marker = pointer as unknown as typeof geoman.markerPointer.marker
      listen('addEventListener')
    },
    stop: () => {
      if (!on) return
      on = false
      held = false
      geoman.markerPointer.marker = null
      listen('removeEventListener')
    }
  }
}

// Map a geoman/geo-editor mode name back to the toolbox editor tool.
function modeToGeomanTool(mode: string | null | undefined): EditorGeomanTool | null {
  if (!mode) return null
  if (mode === 'marker' || mode === 'circle_marker' || mode === 'text_marker') return 'point'
  if (mode === 'line') return 'line'
  if (mode === 'polygon') return 'polygon'
  if (mode === 'delete') return 'delete'
  if (
    mode === 'drag' ||
    mode === 'change' ||
    mode === 'rotate' ||
    mode === 'scale' ||
    mode === 'cut' ||
    mode === 'copy'
  ) {
    return 'edit'
  }
  return null
}

interface ClickContext {
  measurementMode: 'none' | 'distance' | 'area'
  layerNamesBySuffixId: Record<string, string>
  /** Layers whose pop-up is enabled (only these are queried). */
  popupLayerIds?: string[]
  onAddMeasurePoint: (pt: [number, number]) => void
  onInspect: (feat: InspectedFeature | null) => void
}

/** Snapping of the Edit panel: what to snap to, read at every move of the pointer. */
export interface SnapContext {
  on: boolean
  layers: LayerItem[]
  /** The feature being reshaped. */
  skip: { layerId: string; fid: number } | null
}

// The geo-editor / geoman tools that consume map clicks so we skip feature inspect.
const BLOCK_INSPECT = new Set([
  'marker',
  'circle',
  'circle_marker',
  'ellipse',
  'text_marker',
  'line',
  'rectangle',
  'polygon',
  'massing',
  'freehand',
  'drag',
  'change',
  'rotate',
  'cut',
  'delete',
  'scale',
  'copy',
  'split',
  'union',
  'difference',
  'simplify',
  'lasso'
])

export function useMap(basemap: BasemapOption) {
  const mapContainer = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const editorRef = useRef<GeoEditor | null>(null)
  const geomanRef = useRef<Geoman | null>(null)

  const [isWebGLSupported, setIsWebGLSupported] = useState<boolean>(true)
  // Geoman mode currently driven by the toolbox editor panel.
  const [activeEditorTool, setActiveEditorTool] = useState<EditorGeomanTool | null>(null)
  const [mapCoords, setMapCoords] = useState<MapCoords>(DEFAULT_VIEW)
  // The view a (re)created map starts with: the map is rebuilt when the basemap changes.
  const viewRef = useRef(mapCoords)
  useEffect(() => {
    viewRef.current = mapCoords
  }, [mapCoords])
  /** Move the map to a saved view, now or as soon as it exists. */
  const setView = useCallback((view: Partial<MapCoords>) => {
    const next = { ...viewRef.current, ...view }
    viewRef.current = next
    setMapCoords(next)
    setIs3d(next.pitch > 0)
    const { lng, lat, zoom, pitch, bearing } = next
    mapRef.current?.jumpTo({ center: [lng, lat], zoom, pitch, bearing })
  }, [])
  // What the panels cover: the camera centres and fits in the part of the map that is free.
  const insetsRef = useRef<Insets>(NO_INSETS)
  const setInsets = useCallback((insets: Insets) => {
    const was = insetsRef.current
    insetsRef.current = insets
    const map = mapRef.current
    if (!map) return
    const same = (Object.keys(insets) as (keyof Insets)[]).every((k) => was[k] === insets[k])
    if (same) return
    // Whatever ends this move (or the one under way, or cuts it short), the padding is right after.
    map.once('moveend', () => {
      const now = map.getPadding()
      const want = insetsRef.current
      if ((Object.keys(want) as (keyof Insets)[]).some((k) => now[k] !== want[k]))
        map.setPadding(want)
    })
    if (!map.isMoving()) map.easeTo({ padding: insets, duration: 200 })
  }, [])
  const [is3d, setIs3d] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)

  // Latest values for the (stale) map event closures.
  const clickContextRef = useRef<ClickContext>({
    measurementMode: 'none',
    layerNamesBySuffixId: {},
    onAddMeasurePoint: () => {},
    onInspect: () => {}
  })
  const snapContextRef = useRef<SnapContext>({ on: false, layers: [], skip: null })
  const snapperRef = useRef<Snapper | null>(null)
  const dragPointerRef = useRef<ReturnType<typeof dragPointer> | null>(null)
  // True while a geo-editor draw/edit tool is active (those modes consume clicks).
  const activeToolRef = useRef(false)
  const syncHandlersRef = useRef<EditorSyncHandlers>({
    onFeatureCreated: () => {},
    onDataChanged: () => {}
  })

  useEffect(() => {
    try {
      setWebGLSupport()
    } catch {
      setIsWebGLSupported(false)
    }
    function setWebGLSupport() {
      try {
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('webgl2') || canvas.getContext('webgl')
        if (!ctx) setIsWebGLSupported(false)
      } catch {
        setIsWebGLSupported(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!mapContainer.current) return
    let mapInstance: MapLibreMap | null = null
    let resizeObserver: ResizeObserver | null = null
    const wide = window.matchMedia(WIDE_QUERY)
    let foldCredits = () => {}

    try {
      mapInstance = new maplibregl.Map({
        container: mapContainer.current,
        style: basemap.styleSpec,
        center: [viewRef.current.lng, viewRef.current.lat],
        zoom: viewRef.current.zoom,
        pitch: viewRef.current.pitch,
        bearing: viewRef.current.bearing,
        canvasContextAttributes: { preserveDrawingBuffer: true }
      })

      mapInstance.setPadding(insetsRef.current)
      mapRef.current = mapInstance

      // Without much room the map credits start as their (i) button, which opens them.
      // MapLibre unfolds them once, when the first source tells who to credit.
      const map = mapInstance
      foldCredits = () => {
        const credits = map
          .getContainer()
          .querySelector('.maplibregl-ctrl-attrib.maplibregl-compact')
        if (!credits) return
        map.off('styledata', foldCredits)
        map.off('sourcedata', foldCredits)
        if (!wide.matches) credits.classList.remove('maplibregl-compact-show')
      }
      map.on('styledata', foldCredits)
      map.on('sourcedata', foldCredits)
      wide.addEventListener('change', foldCredits)

      const editorOptions: GeoEditorOptions = {
        position: 'top-left',
        collapsed: false,
        toolbarOrientation: 'vertical',
        columns: 2,
        drawModes: ['marker', 'line', 'rectangle', 'polygon', 'circle'],
        editModes: ['drag', 'change', 'delete', 'copy', 'union', 'difference', 'simplify', 'split'],
        helperModes: [],
        fileModes: [],
        hideGeomanControl: true,
        fitBoundsOnLoad: false,
        showFeatureProperties: false,
        // Attributes are edited in Map Studio's own Edit panel.
        enableAttributeEditing: false,
        attributePanelPosition: 'right',
        attributePanelTop: 10,
        attributePanelWidth: 320,
        attributePanelTitle: tx('Properti fitur', 'Feature properties'),
        onFeatureCreate: (feature) => syncHandlersRef.current.onFeatureCreated(feature),
        onFeatureEdit: () => syncHandlersRef.current.onDataChanged(),
        onFeatureDelete: () => syncHandlersRef.current.onDataChanged(),
        onAttributeChange: () => syncHandlersRef.current.onDataChanged(),
        onModeChange: (mode) => {
          activeToolRef.current = !!mode && BLOCK_INSPECT.has(mode)
          setActiveEditorTool(modeToGeomanTool(mode))
        }
      }
      const editor = new GeoEditor(editorOptions)
      mapInstance.addControl(editor, 'top-left')
      editorRef.current = editor
      // The library hard-codes its attribute panel buttons in English: relabel them.
      mapInstance
        .getContainer()
        .querySelectorAll<HTMLButtonElement>('.geo-editor-attribute-panel-footer .geo-editor-btn')
        .forEach((btn) => {
          if (btn.dataset.saveBtn) btn.textContent = tx('Simpan', 'Save')
          else btn.textContent = tx('Batal', 'Cancel')
        })
      mapInstance
        .getContainer()
        .querySelectorAll<HTMLButtonElement>('.geo-editor-attribute-panel-close')
        .forEach((btn) => (btn.title = tx('Tutup', 'Close')))

      // Geoman is required by the geo-editor API. Wire it up synchronously so
      // loadGeoJson can be called immediately, then let the editor drive the
      // toolbar (the control toolbar itself is hidden).
      const geoman = new Geoman(mapInstance)
      // Hide geoman's own toolbar, but still run its load step: that is where
      // it registers the point icon and flips `loaded` (edits wait for it).
      geoman.addControls = async () => {
        await (geoman as unknown as { onMapLoad: () => Promise<void> }).onMapLoad()
      }
      geoman.removeControls = async () => {}
      geomanRef.current = geoman
      editor.setGeoman(geoman)

      // Geoman only snaps to the shape it is editing. Its pointer asks this helper where to go,
      // so the map's layers are added here. Its own points come first: they close a shape.
      const snapper = new Snapper(mapInstance)
      snapperRef.current = snapper
      const pull = (at: [number, number], p: [number, number]): [number, number] => {
        const { on, layers, skip } = snapContextRef.current
        if (on) return snapper.snap(layers, { x: p[0], y: p[1] }, { skip })?.at ?? at
        snapper.clearLive()
        return at
      }
      Object.defineProperty(geoman.markerPointer, 'snappingHelper', {
        configurable: true,
        get: () => {
          const own = geoman.actionInstances.helper__snapping as SnappingHelper | undefined
          return (
            own && {
              getSnappedLngLat: (at: [number, number], p: [number, number]) => {
                const closing = own.getCustomLngLatsSnapping(p)
                if (!closing) return pull(at, p)
                snapper.clearLive()
                return closing
              }
            }
          )
        }
      })
      dragPointerRef.current = dragPointer(mapInstance, geoman, pull)
      // The shape has settled: show which of its points are on a snap.
      mapInstance.on('idle', () => {
        const shapes = geoman.features.asGeoJsonFeatureCollection({
          sourceNames: ['gm_main', 'gm_temporary']
        })
        snapper.mark(shapes.features.map((f) => f.geometry as GeoJSON.Geometry))
      })
      mapInstance.on('mouseup', () => snapper.clearLive())
      mapInstance.on('touchend', () => snapper.clearLive())

      if (typeof ResizeObserver !== 'undefined' && mapContainer.current) {
        resizeObserver = new ResizeObserver(() => {
          if (mapInstance) mapInstance.resize()
        })
        resizeObserver.observe(mapContainer.current)
      }

      // Geoman draws points with a "default-marker" icon that it registers
      // once; a basemap/style switch drops it. Re-supply a pin on demand.
      const map0 = mapInstance
      map0.setMissingStyleImageResolver((id) => {
        if (id !== 'default-marker' || map0.hasImage('default-marker')) return
        // Geoman shows it at icon-size 0.18, anchored at the bottom: a pin.
        const w = 120
        const h = 160
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        const g = c.getContext('2d')
        if (!g) return
        g.beginPath()
        g.moveTo(w / 2, h - 4)
        g.bezierCurveTo(w * 0.14, h * 0.58, w * 0.06, h * 0.42, w * 0.06, h * 0.36)
        g.arc(w / 2, h * 0.36, w * 0.44, Math.PI, 0)
        g.bezierCurveTo(w * 0.94, h * 0.42, w * 0.86, h * 0.58, w / 2, h - 4)
        g.fillStyle = '#2563eb'
        g.fill()
        g.lineWidth = 8
        g.strokeStyle = '#ffffff'
        g.stroke()
        g.beginPath()
        g.arc(w / 2, h * 0.36, w * 0.16, 0, Math.PI * 2)
        g.fillStyle = '#ffffff'
        g.fill()
        map0.addImage('default-marker', g.getImageData(0, 0, w, h), { pixelRatio: 1 })
      })

      mapInstance.on('error', (e) => {
        const raw = (e as any)?.error
        const detail =
          raw?.message ||
          (raw && Object.prototype.toString.call(raw) === '[object Error]'
            ? String(raw)
            : typeof e === 'object'
              ? JSON.stringify(e)
              : String(e))
        console.warn('MapLibre notice:', detail)
      })

      const updateCoords = () => {
        if (!mapInstance) return
        const center = mapInstance.getCenter()
        setMapCoords({
          lng: center.lng,
          lat: center.lat,
          zoom: parseFloat(mapInstance.getZoom().toFixed(2)),
          pitch: Math.round(mapInstance.getPitch()),
          bearing: Math.round(mapInstance.getBearing())
        })
      }

      mapInstance.on('move', updateCoords)
      mapInstance.on('zoom', updateCoords)
      mapInstance.on('pitch', updateCoords)
      mapInstance.on('rotate', updateCoords)

      mapInstance.on('click', (e) => {
        if (!mapInstance) return
        const coords: [number, number] = [e.lngLat.lng, e.lngLat.lat]
        const ctx = clickContextRef.current

        if (ctx.measurementMode !== 'none') {
          ctx.onAddMeasurePoint(coords)
          return
        }
        if (activeToolRef.current) {
          return
        }

        try {
          const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
            [e.point.x - 5, e.point.y - 5],
            [e.point.x + 5, e.point.y + 5]
          ]
          const base = ctx.popupLayerIds ?? Object.keys(ctx.layerNamesBySuffixId)
          const layerIds = queryableLayerIds(mapInstance, base)

          if (layerIds.length > 0) {
            const features = mapInstance.queryRenderedFeatures(bbox, { layers: layerIds })
            const seen = new Set<string>()
            const hits: InspectedFeature['hits'] = []
            for (const f of features) {
              const layerId = f.layer.id.replace(/-(fill|stroke|circle|line|label|hl)$/, '')
              const fid = Number(f.properties?.__fid)
              if (!Number.isInteger(fid)) continue
              const key = layerId + ':' + fid
              if (seen.has(key)) continue
              seen.add(key)
              hits.push({ layerId, fid, coordinates: coords })
            }
            if (hits.length > 0) {
              ctx.onInspect({ hits, coordinates: coords })
              return
            }
          }
          ctx.onInspect(null)
        } catch (err) {
          console.warn('Feature query notice:', err)
        }
      })
    } catch (err) {
      console.error('Failed initializing MapLibre GL:', err)
    }

    return () => {
      activeToolRef.current = false
      editorRef.current = null
      geomanRef.current = null
      snapperRef.current = null
      dragPointerRef.current = null
      setActiveEditorTool(null)
      wide.removeEventListener('change', foldCredits)
      if (resizeObserver) resizeObserver.disconnect()
      if (mapInstance) {
        try {
          mapInstance.remove()
        } catch {}
      }
    }
  }, [basemap])

  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', handler)
    return () => document.removeEventListener('fullscreenchange', handler)
  }, [])

  // Expose latest context to the map click closure.
  const setClickContext = useCallback((ctx: ClickContext) => {
    clickContextRef.current = ctx
  }, [])

  const setSnapContext = useCallback((ctx: SnapContext) => {
    snapContextRef.current = ctx
    if (!ctx.on) snapperRef.current?.clearLive()
  }, [])

  // Let the App choose what to do when the geo-editor creates/edits features.
  const registerEditorSyncHandlers = useCallback((handlers: EditorSyncHandlers) => {
    syncHandlersRef.current = handlers
  }, [])

  // Load a layer's features into the geo-editor for editing.
  const loadFeaturesIntoEditor = useCallback((fc: GeoJSON.FeatureCollection): Promise<void> => {
    const editor = editorRef.current
    if (!editor) return Promise.resolve()
    return editor
      .loadGeoJson(fc)
      .then(() => {})
      .catch((err) => {
        console.warn('GeoEditor load notice:', err)
      })
  }, [])

  // Remove all features from the geo-editor (used when editing stops).
  const clearEditorFeatures = useCallback(() => {
    const editor = editorRef.current
    if (!editor) return
    editor.loadGeoJson({ type: 'FeatureCollection', features: [] }).catch((err) => {
      console.warn('GeoEditor clear notice:', err)
    })
  }, [])

  // Edit panel: put the editor in exactly one mode (or none). Draw modes
  // sketch new features; `change` reshapes vertices, `drag` moves points.
  const setEditorMode = useCallback(
    async (mode: 'marker' | 'line' | 'polygon' | 'change' | 'drag' | null) => {
      const editor = editorRef.current
      if (!editor) return
      try {
        dragPointerRef.current?.stop()
        await editor.disableAllModes()
        activeToolRef.current = false
        setActiveEditorTool(null)
        snapperRef.current?.clearLive()
        if (!mode) return
        if (mode === 'marker' || mode === 'line' || mode === 'polygon') editor.enableDrawMode(mode)
        else {
          if (mode === 'drag') dragPointerRef.current?.start()
          editor.enableEditMode(mode)
        }
        activeToolRef.current = true
        setActiveEditorTool(modeToGeomanTool(mode))
      } catch (err) {
        console.warn('Editor mode notice:', err)
      }
    },
    []
  )

  // Drive the geo-editor from the toolbox editor panel. Going through the
  // editor (instead of raw geoman) keeps its mode state machine consistent so
  // `onModeChange` fires: the toolbox highlights the active tool and map
  // clicks are correctly consumed by draw/edit tools instead of opening the
  // feature inspector mid-edit.
  const setEditorTool = useCallback(
    async (tool: EditorGeomanTool | null) => {
      const editor = editorRef.current
      if (!editor) return
      try {
        if (!tool || tool === activeEditorTool) {
          await editor.disableAllModes()
          // disableAllModes fires no onModeChange — reset UI state manually.
          activeToolRef.current = false
          setActiveEditorTool(null)
          return
        }
        if (tool === 'point') editor.enableDrawMode('marker')
        else if (tool === 'line') editor.enableDrawMode('line')
        else if (tool === 'polygon') editor.enableDrawMode('polygon')
        else if (tool === 'edit') editor.enableEditMode('change')
        else if (tool === 'delete') editor.enableEditMode('delete')
        // Reconcile UI state from the editor (onModeChange also fires for most
        // modes, but e.g. delete-with-selection applies instantly without one).
        try {
          const st = editor.getState()
          const rawMode = (st.activeDrawMode ?? st.activeEditMode ?? null) as string | null
          const confirmed = modeToGeomanTool(rawMode)
          activeToolRef.current = !!rawMode && BLOCK_INSPECT.has(rawMode as string)
          setActiveEditorTool(confirmed)
        } catch {
          activeToolRef.current = true
          setActiveEditorTool(tool)
        }
      } catch (err) {
        console.warn('Editor tool notice:', err)
      }
    },
    [activeEditorTool]
  )

  // --- map actions ----------------------------------------------------------
  const flyToView = useCallback(
    (opts: {
      center: [number, number]
      zoom: number
      pitch?: number
      bearing?: number
      duration?: number
      essential?: boolean
    }) => {
      mapRef.current?.flyTo({
        center: opts.center,
        zoom: opts.zoom,
        pitch: opts.pitch ?? 0,
        bearing: opts.bearing ?? 0,
        duration: opts.duration ?? 1500,
        essential: opts.essential ?? true
      })
    },
    []
  )

  const fitBoundsToData = useCallback(
    (data?: GeoJSON.FeatureCollection, padding = 80, maxZoom = 14) => {
      const map = mapRef.current
      if (!map || !data) return
      const bounds = getGeoJsonBounds(data)
      if (bounds) {
        const { clientWidth, clientHeight } = map.getContainer()
        map.fitBounds(bounds, {
          padding: fitPadding(padding, clientWidth, clientHeight, insetsRef.current),
          maxZoom,
          duration: 1500
        })
      }
    },
    []
  )

  const selectBookmark = useCallback(
    (center: [number, number], zoom: number, pitch: number, bearing: number) => {
      mapRef.current?.flyTo({ center, zoom, pitch, bearing, duration: 2000, essential: true })
    },
    []
  )

  const toggle3d = useCallback(() => {
    const map = mapRef.current
    if (!map) return
    setIs3d((prev) => {
      const next = !prev
      map.easeTo({ pitch: next ? 55 : 0, duration: 1000 })
      return next
    })
  }, [])

  const resetBearing = useCallback(() => {
    mapRef.current?.resetNorth({ duration: 800 })
  }, [])

  /** Back to the view the map was saved with; a map that was never saved has the default one. */
  const goHome = useCallback((saved: MapCoords | null) => {
    const { lng, lat, zoom, pitch, bearing } = saved ?? DEFAULT_VIEW
    mapRef.current?.flyTo({ center: [lng, lat], zoom, pitch, bearing, duration: 1500 })
    setIs3d(pitch > 0)
  }, [])

  const zoomIn = useCallback(() => mapRef.current?.zoomIn({ duration: 400 }), [])
  const zoomOut = useCallback(() => mapRef.current?.zoomOut({ duration: 400 }), [])

  const toggleFullscreen = useCallback(() => {
    const el = document.querySelector('.map-view-wrapper') as HTMLElement | null
    if (!el) return
    if (document.fullscreenElement) {
      document.exitFullscreen()
    } else {
      el.requestFullscreen()
    }
    setIsFullscreen(!!document.fullscreenElement)
  }, [])

  const locate = useCallback(() => {
    const map = mapRef.current
    if (!map) return
    if (!navigator.geolocation) {
      map.flyTo({ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM, duration: 1000 })
      return
    }

    const showUserLocation = (coords: [number, number]) => {
      const target = mapRef.current
      if (!target) return
      const apply = () => {
        try {
          const sourceId = 'user-location-source'
          const geojson: GeoJSON.FeatureCollection = {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', geometry: { type: 'Point', coordinates: coords }, properties: {} }
            ]
          }
          if (!target.getSource(sourceId)) {
            target.addSource(sourceId, { type: 'geojson', data: geojson })
            target.addLayer({
              id: 'user-location-halo',
              type: 'circle',
              source: sourceId,
              paint: {
                'circle-radius': 16,
                'circle-color': '#3b82f6',
                'circle-opacity': 0.25,
                'circle-stroke-width': 0
              }
            } as any)
            target.addLayer({
              id: 'user-location-dot',
              type: 'circle',
              source: sourceId,
              paint: {
                'circle-radius': 6,
                'circle-color': '#3b82f6',
                'circle-stroke-width': 2.5,
                'circle-stroke-color': '#ffffff'
              }
            } as any)
          } else {
            ;(target.getSource(sourceId) as maplibregl.GeoJSONSource).setData(geojson)
          }
        } catch (err) {
          console.warn('Failed to render user location:', err)
        }
      }
      if (target.isStyleLoaded()) apply()
      else target.once('style.load', apply)
    }

    const hideUserLocation = () => {
      const target = mapRef.current
      if (!target) return
      try {
        if (target.getLayer('user-location-dot')) target.removeLayer('user-location-dot')
        if (target.getLayer('user-location-halo')) target.removeLayer('user-location-halo')
        if (target.getSource('user-location-source')) target.removeSource('user-location-source')
      } catch {}
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: [number, number] = [pos.coords.longitude, pos.coords.latitude]
        showUserLocation(coords)
        mapRef.current?.flyTo({ center: coords, zoom: 14, duration: 1500, essential: true })
      },
      () => {
        hideUserLocation()
        mapRef.current?.flyTo({ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM, duration: 1000 })
      },
      { enableHighAccuracy: true, timeout: 8000 }
    )
  }, [])

  const exportScreenshot = useCallback(() => {
    const map = mapRef.current
    if (!map) return
    try {
      const canvas = map.getCanvas()
      const dataUrl = canvas.toDataURL('image/png')
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = 'geohub_snapshot_' + Date.now() + '.png'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
    } catch (err) {
      void alertDialog({
        title: tx('Tangkapan layar gagal', 'Screenshot failed'),
        message: tx(
          'Keamanan browser mungkin membatasi tile dari domain lain.',
          'Browser security might restrict cross-origin tiles.'
        ),
        danger: true
      })
    }
  }, [])

  const flip3dToPitch = useCallback(() => {
    mapRef.current?.easeTo({ pitch: is3d ? 0 : 55, duration: 1000 })
  }, [is3d])

  return {
    mapContainer,
    mapRef,
    editorRef,
    geomanRef,
    activeEditorTool,
    setEditorTool,
    setEditorMode,
    isWebGLSupported,
    mapCoords,
    setView,
    setInsets,
    is3d,
    setIs3d,
    isFullscreen,
    setClickContext,
    setSnapContext,
    snapperRef,
    registerEditorSyncHandlers,
    loadFeaturesIntoEditor,
    clearEditorFeatures,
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
  }
}
