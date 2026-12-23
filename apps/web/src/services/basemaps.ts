import { BasemapOption } from '../types/map'
import { tx } from '../i18n'

// OpenFreeMap: 100% free, no API key, no registration, no limits
// https://openfreemap.org

export const BASEMAPS: BasemapOption[] = [
  // ─── OpenFreeMap Styles (no API key required) ───────────────────────────
  {
    id: 'ofm-liberty',
    name: 'OpenFreeMap Liberty',
    get description() {
      return tx(
        'Gaya vektor bawaan — jalan, alam, dan label yang bersih (OpenStreetMap)',
        'Default vector style — clean streets, nature & labels (OpenStreetMap)'
      )
    },
    category: 'Vector',
    previewColor: '#e8f4e8',
    styleSpec: 'https://tiles.openfreemap.org/styles/liberty' as any
  },
  {
    id: 'ofm-bright',
    name: 'OpenFreeMap Bright',
    get description() {
      return tx(
        'Peta vektor cerah dan kontras tinggi, cocok untuk overlay data',
        'Vibrant & high-contrast vector map, great for data overlays'
      )
    },
    category: 'Vector',
    previewColor: '#d4ebfa',
    styleSpec: 'https://tiles.openfreemap.org/styles/bright' as any
  },
  {
    id: 'ofm-positron',
    name: 'OpenFreeMap Positron',
    get description() {
      return tx(
        'Gaya vektor abu-abu terang yang minimal, ideal untuk visibilitas layer GIS',
        'Minimal light grey vector style, optimal for GIS layer visibility'
      )
    },
    category: 'Vector',
    previewColor: '#e0e0e0',
    styleSpec: 'https://tiles.openfreemap.org/styles/positron' as any
  },
  {
    id: 'ofm-dark',
    name: 'OpenFreeMap Dark',
    get description() {
      return tx(
        'Basemap vektor gelap untuk mode malam dan visualisasi kontras tinggi',
        'Dark vector basemap for night mode & high-contrast visualization'
      )
    },
    category: 'Dark',
    previewColor: '#1a1d24',
    styleSpec: 'https://tiles.openfreemap.org/styles/dark' as any
  },
  {
    id: 'ofm-fiord',
    name: 'OpenFreeMap Fiord',
    get description() {
      return tx(
        'Tema vektor biru-abu lembut, ideal untuk data maritim dan pesisir',
        'Subdued blue-grey vector theme, ideal for maritime & coastal data'
      )
    },
    category: 'Dark',
    previewColor: '#2d3748',
    styleSpec: 'https://tiles.openfreemap.org/styles/fiord' as any
  },

  // ─── Free Raster Basemaps (no API key required) ──────────────────────────
  {
    id: 'osm-standard',
    name: 'OpenStreetMap Standard',
    get description() {
      return tx(
        'Peta topografi dan jaringan jalan dari komunitas global',
        'Global community topographic & street road network map'
      )
    },
    category: 'Raster',
    previewColor: '#bed89e',
    styleSpec: {
      version: 8,
      glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
      sources: {
        'osm-standard': {
          type: 'raster',
          tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          tileSize: 256,
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        }
      },
      layers: [
        {
          id: 'background',
          type: 'background',
          paint: { 'background-color': '#e2e8f0' }
        },
        {
          id: 'osm-standard-layer',
          type: 'raster',
          source: 'osm-standard',
          minzoom: 0,
          maxzoom: 19
        }
      ]
    }
  },
  {
    id: 'esri-satellite',
    name: 'ESRI World Imagery',
    get description() {
      return tx(
        'Citra satelit dan foto udara global resolusi tinggi',
        'High-resolution global satellite and aerial photography'
      )
    },
    category: 'Satellite',
    previewColor: '#1c3127',
    styleSpec: {
      version: 8,
      glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
      sources: {
        'esri-satellite': {
          type: 'raster',
          tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
          ],
          tileSize: 256,
          attribution:
            'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
        }
      },
      layers: [
        {
          id: 'background',
          type: 'background',
          paint: { 'background-color': '#022c22' }
        },
        {
          id: 'esri-satellite-layer',
          type: 'raster',
          source: 'esri-satellite',
          minzoom: 0,
          maxzoom: 19
        }
      ]
    }
  },
  {
    id: 'opentopomap',
    name: 'OpenTopoMap (Terrain)',
    get description() {
      return tx(
        'Kontur elevasi, bayangan bukit, dan relief yang detail',
        'Detailed elevation contours, hillshading and relief'
      )
    },
    category: 'Terrain',
    previewColor: '#d6b88d',
    styleSpec: {
      version: 8,
      glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
      sources: {
        opentopomap: {
          type: 'raster',
          tiles: ['https://tile.opentopomap.org/{z}/{x}/{y}.png'],
          tileSize: 256,
          attribution:
            'Map data: &copy; OpenStreetMap, SRTM | Map style: &copy; OpenTopoMap (CC-BY-SA)'
        }
      },
      layers: [
        {
          id: 'background',
          type: 'background',
          paint: { 'background-color': '#fef3c7' }
        },
        {
          id: 'opentopomap-layer',
          type: 'raster',
          source: 'opentopomap',
          minzoom: 0,
          maxzoom: 17
        }
      ]
    }
  },
  {
    id: 'offline-grid',
    name: 'Offline Grid (No Network)',
    get description() {
      return tx(
        'Kanvas GIS 100% offline — tanpa permintaan tile eksternal',
        '100% offline GIS canvas — zero external tile requests'
      )
    },
    category: 'Dark',
    previewColor: '#090d16',
    styleSpec: {
      version: 8,
      glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
      sources: {},
      layers: [
        {
          id: 'background',
          type: 'background',
          paint: { 'background-color': '#090d16' }
        }
      ]
    }
  }
]

// Default: OpenFreeMap Liberty — no API key needed
export const DEFAULT_BASEMAP = BASEMAPS[0]

/** Saved as `basemapId` when a map follows the light or dark theme instead of one basemap. */
export const AUTO_BASEMAP_ID = 'auto'

/** The basemap to draw for a saved id. An unknown id (a basemap that was removed) gets the default. */
export function basemapFor(id: string | undefined, dark: boolean): BasemapOption {
  const key = !id || id === AUTO_BASEMAP_ID ? (dark ? 'ofm-dark' : 'ofm-positron') : id
  return BASEMAPS.find((b) => b.id === key) ?? DEFAULT_BASEMAP
}
