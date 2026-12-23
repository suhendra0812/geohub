// Small, non-interactive-by-default map preview for the asset details page:
// hosted datasets are drawn from the policy-checked vector tiles, other items
// with a known extent show its outline. Loaded lazily (pulls in MapLibre).
import { useEffect, useRef } from 'react'
import { maplibregl, transformRequest } from '../../lib/maplibre'
import { BASEMAPS, DEFAULT_BASEMAP } from '../../services/basemaps'
import { tileUrl } from '../../services/api'
import { useTheme } from '../../theme'
import type { PortalAsset } from '../../types/portal'
import 'maplibre-gl/dist/maplibre-gl.css'

export default function AssetPreviewMap({
  asset,
  hosted
}: {
  asset: PortalAsset
  hosted: boolean
}) {
  const el = useRef<HTMLDivElement>(null)
  const { theme } = useTheme()
  const style = (
    BASEMAPS.find((b) => b.id === (theme === 'dark' ? 'ofm-dark' : 'ofm-positron')) ??
    DEFAULT_BASEMAP
  ).styleSpec
  const extent = asset.extent

  useEffect(() => {
    if (!el.current) return
    const map = new maplibregl.Map({
      container: el.current,
      style,
      transformRequest,
      center: [106.82, -6.2],
      zoom: 8,
      attributionControl: { compact: true },
      cooperativeGestures: true
    })
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    if (extent)
      map.fitBounds([extent[0], extent[1], extent[2], extent[3]], {
        padding: 28,
        duration: 0,
        maxZoom: 16
      })
    map.on('load', () => {
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
      if (hosted) {
        map.addSource('asset', {
          type: 'vector',
          tiles: [window.location.origin + tileUrl(asset.id)],
          minzoom: 0,
          maxzoom: 16
        })
        map.addLayer({
          id: 'asset-fill',
          type: 'fill',
          source: 'asset',
          'source-layer': 'features',
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { 'fill-color': accent, 'fill-opacity': 0.22 }
        })
        map.addLayer({
          id: 'asset-line',
          type: 'line',
          source: 'asset',
          'source-layer': 'features',
          filter: ['!=', ['geometry-type'], 'Point'],
          paint: { 'line-color': accent, 'line-width': 1.4 }
        })
        map.addLayer({
          id: 'asset-pt',
          type: 'circle',
          source: 'asset',
          'source-layer': 'features',
          filter: ['==', ['geometry-type'], 'Point'],
          paint: {
            'circle-color': accent,
            'circle-radius': 4,
            'circle-stroke-color': '#fff',
            'circle-stroke-width': 1.2
          }
        })
      } else if (extent) {
        const [x0, y0, x1, y1] = extent
        map.addSource('extent', {
          type: 'geojson',
          data: {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [x0, y0],
                  [x1, y0],
                  [x1, y1],
                  [x0, y1],
                  [x0, y0]
                ]
              ]
            }
          }
        })
        map.addLayer({
          id: 'extent-fill',
          type: 'fill',
          source: 'extent',
          paint: { 'fill-color': accent, 'fill-opacity': 0.08 }
        })
        map.addLayer({
          id: 'extent-line',
          type: 'line',
          source: 'extent',
          paint: { 'line-color': accent, 'line-width': 1.5, 'line-dasharray': [2, 2] }
        })
      }
    })
    const ro = new ResizeObserver(() => map.resize())
    ro.observe(el.current)
    return () => {
      ro.disconnect()
      map.remove()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset.id, hosted, style, extent?.join(',')])

  return <div ref={el} className="ad-map" />
}
