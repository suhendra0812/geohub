import { GeoDataset } from '../types/map'
import { PortalAsset } from '../types/portal'
import {
  buildLayerFromOgcConfig,
  buildTileUrlLayer,
  buildWmsLayer,
  buildWmtsLayer,
  isTileUrlType
} from './ogc'
import type { ExternalServiceType } from '../types/map'
import { fetchFeatures, type RasterInfo } from './api/assets'
import type { LayerItem } from '../types/map'
import { cogPath } from '../lib/cogUrl'

// Assets saved by users all share one category label.
export const CATEGORY_MY_DATASETS = 'dataset saya'

// Build a GeoDataset (empty, ready-to-fill) from a backend vector asset.
export function userDatasetFromAsset(asset: PortalAsset): GeoDataset | null {
  const config = (asset.config ?? {}) as Record<string, unknown>
  if (asset.type !== 'dataset' && asset.type !== 'form') return null
  if (config.kind && config.kind !== 'vector') return null

  const geometryType = (config.geometry_type as GeoDataset['geometryType']) ?? 'Point'
  const crs = (config.crs as string) ?? 'EPSG:4326'
  const schema = (Array.isArray(config.schema) ? config.schema : []) as Array<{
    name: string
    alias?: string
    dataType?: string
    nullable?: boolean
  }>

  const labelField = schema.find((s) => s.name)?.name
  const storedData =
    config.data && typeof config.data === 'object'
      ? (config.data as GeoJSON.FeatureCollection)
      : null
  const raw =
    storedData && Array.isArray(storedData.features) ? storedData : EMPTY_FEATURE_COLLECTION
  const empty: GeoJSON.FeatureCollection = JSON.parse(JSON.stringify(raw))

  const geometryTypeStr = String(geometryType)
  const isPoint = /Point/.test(geometryTypeStr)

  return {
    id: 'dataset-' + asset.id,
    title: asset.title,
    description: asset.description || `Dataset vektor (${crs})`,
    category: CATEGORY_MY_DATASETS,
    itemType: 'vector',
    sourceType: 'geojson',
    geometryType: normalizeGeometryType(geometryType),
    tags: [...asset.tags, 'dataset-saya'],
    featureCount: asset.featureCount ?? (Array.isArray(empty.features) ? empty.features.length : 0),
    assetId: asset.id,
    schema,
    config: config as Record<string, unknown>,
    defaultStyle: {
      fillColor: '#38bdf8',
      fillOpacity: 0.45,
      strokeColor: '#0284c7',
      strokeWidth: 2,
      circleColor: isPoint ? '#38bdf8' : '#0284c7',
      circleRadius: 7,
      circleStrokeColor: '#ffffff',
      circleStrokeWidth: 1.5,
      labelField,
      showLabels: false
    },
    // Hosted features live in the API (policy-filtered); legacy inline data is a fallback.
    fetchData: async () => {
      try {
        return await fetchFeatures(asset.id)
      } catch {
        return empty
      }
    }
  }
}

export function normalizeGeometryType(g: unknown): GeoDataset['geometryType'] {
  const s = String(g ?? 'Point')
  const map: Record<string, GeoDataset['geometryType']> = {
    Point: 'Point',
    LineString: 'LineString',
    Polygon: 'Polygon',
    MultiPoint: 'MultiPoint',
    MultiLineString: 'MultiLineString',
    MultiPolygon: 'MultiPolygon'
  }
  return map[s] ?? 'Point'
}

function storedOgcData(config: Record<string, unknown>): GeoJSON.FeatureCollection | null {
  const d = config.data as GeoJSON.FeatureCollection | undefined
  if (
    d &&
    typeof d === 'object' &&
    d.type === 'FeatureCollection' &&
    Array.isArray((d as any).features) &&
    (d as any).features.length > 0
  ) {
    try {
      return JSON.parse(JSON.stringify(d))
    } catch {
      return d as GeoJSON.FeatureCollection
    }
  }
  return null
}

/** Build a catalog GeoDataset from an OGC service asset (config.kind === 'ogc'). */
export function ogcAssetFromAsset(asset: PortalAsset): GeoDataset | null {
  const config = (asset.config ?? {}) as Record<string, unknown>
  if (config.kind !== 'ogc') return null

  const serviceType = (config.service_type as ExternalServiceType) || 'WMS'
  const layerCfg = (Array.isArray(config.layers) ? config.layers[0] : undefined) as
    Record<string, unknown> | undefined
  const url = String(config.url || '')
  const layerName = String(layerCfg?.name || '')
  if (!url || !layerName) return null

  const geometryType = normalizeGeometryType(
    layerCfg?.geometry_type ?? (serviceType === 'WFS' ? 'Point' : 'Polygon')
  )

  if (serviceType === 'WFS') {
    return {
      id: 'ogc-' + asset.id,
      title: asset.title || layerName,
      description: asset.description || `WFS: ${layerName}`,
      category: CATEGORY_MY_DATASETS,
      itemType: 'vector',
      sourceType: 'geojson',
      geometryType,
      tags: [...asset.tags, 'wfs', 'ogc'],
      featureCount:
        typeof layerCfg?.feature_count === 'number' ? Number(layerCfg.feature_count) : 0,
      assetId: asset.id,
      serviceType: 'WFS',
      config,
      schema: deriveSchemaFromConfig(layerCfg),
      defaultStyle: {
        fillColor: '#a855f7',
        fillOpacity: 0.4,
        strokeColor: '#7e22ce',
        strokeWidth: 2,
        circleColor: '#a855f7',
        circleRadius: 7,
        circleStrokeColor: '#ffffff',
        circleStrokeWidth: 1.5,
        labelField: schemaLabelField(layerCfg),
        showLabels: false
      },
      fetchData: async (): Promise<GeoJSON.FeatureCollection> => {
        // Prefer locally edited snapshot stored in config.data (persisted via
        // updateAsset) so WFS edits survive reload; fall back to remote fetch.
        const stored = storedOgcData(config)
        if (stored) return stored
        try {
          const layer = await buildLayerFromOgcConfig(config)
          return (layer.data as GeoJSON.FeatureCollection) || EMPTY_FEATURE_COLLECTION
        } catch {
          return EMPTY_FEATURE_COLLECTION
        }
      }
    }
  }

  // WMS / WMTS raster
  const rasterLayer = isTileUrlType(serviceType)
    ? buildTileUrlLayer(config)
    : serviceType === 'WMTS'
      ? buildWmtsLayer2(config)
      : buildWmsLayer2(config)

  return {
    id: 'ogc-' + asset.id,
    title: asset.title || layerName,
    description: asset.description || `${serviceType}: ${layerName}`,
    category: CATEGORY_MY_DATASETS,
    itemType: 'raster',
    geometryType: 'Polygon',
    tags: [...asset.tags, serviceType.toLowerCase(), 'ogc'],
    featureCount: 0,
    assetId: asset.id,
    serviceType,
    ogc: rasterLayer.ogc,
    config,
    defaultStyle: {
      fillColor: '#0ea5e9',
      fillOpacity: 1,
      strokeColor: '#0284c7',
      strokeWidth: 1,
      circleColor: '#0ea5e9',
      circleRadius: 5,
      circleStrokeColor: '#ffffff',
      circleStrokeWidth: 1,
      showLabels: false
    },
    fetchData: () => EMPTY_FEATURE_COLLECTION
  }
}

function deriveSchemaFromConfig(
  layerCfg: Record<string, unknown> | undefined
): GeoDataset['schema'] {
  if (!Array.isArray(layerCfg?.schema)) return undefined
  return (layerCfg.schema as Array<{ name: string; alias?: string; dataType?: string }>).map(
    (s) => ({
      name: s.name,
      alias: s.alias,
      dataType: s.dataType
    })
  )
}

function schemaLabelField(layerCfg: Record<string, unknown> | undefined): string | undefined {
  const schema = deriveSchemaFromConfig(layerCfg)
  const nameField = schema?.find(
    (s) => /name|title|label/i.test(s.name) || (s.alias && /name|judul|label/i.test(s.alias))
  )
  return nameField?.name || schema?.[0]?.name || undefined
}

function buildWmsLayer2(config: Record<string, unknown>): LayerItem {
  const layerCfg = (Array.isArray(config.layers) ? config.layers[0] : undefined) as
    Record<string, unknown> | undefined
  const caps = {
    serviceType: 'WMS' as const,
    title: String(config.title || 'WMS Service'),
    version: String(config.version || '1.1.1'),
    serviceUrl: String(config.url),
    formats: [String(layerCfg?.format || 'image/png')],
    layers: [
      {
        name: String(layerCfg?.name),
        title: String(layerCfg?.title || layerCfg?.name),
        crs: ['EPSG:3857'],
        styles: layerCfg?.style ? [String(layerCfg.style)] : []
      }
    ],
    tileMatrixSets: [],
    resourceTemplates: {}
  }
  return buildWmsLayer(caps, caps.layers[0], {
    format: String(layerCfg?.format || 'image/png'),
    style: layerCfg?.style ? String(layerCfg.style) : undefined
  })
}

function buildWmtsLayer2(config: Record<string, unknown>): LayerItem {
  const layerCfg = (Array.isArray(config.layers) ? config.layers[0] : undefined) as
    Record<string, unknown> | undefined
  const caps = {
    serviceType: 'WMTS' as const,
    title: String(config.title || 'WMTS Service'),
    version: String(config.version || '1.0.0'),
    serviceUrl: String(config.url),
    formats: [String(layerCfg?.format || 'image/png')],
    layers: [
      {
        name: String(layerCfg?.name),
        title: String(layerCfg?.title || layerCfg?.name),
        crs: ['EPSG:3857'],
        styles: layerCfg?.style ? [String(layerCfg.style)] : [],
        tileMatrixSets: layerCfg?.tileMatrixSet ? [String(layerCfg.tileMatrixSet)] : undefined
      }
    ],
    tileMatrixSets: [],
    resourceTemplates: {}
  }
  return buildWmtsLayer(caps, caps.layers[0], {
    style: layerCfg?.style ? String(layerCfg.style) : undefined,
    tileMatrixSet: layerCfg?.tileMatrixSet ? String(layerCfg.tileMatrixSet) : undefined,
    format: String(layerCfg?.format || 'image/png')
  })
}

export const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: []
}

/** Map any portal asset into a catalog dataset (vector, OGC service, etc.). */
export function assetToDataset(asset: PortalAsset): GeoDataset | null {
  return userDatasetFromAsset(asset) ?? ogcAssetFromAsset(asset) ?? rasterAssetFromAsset(asset)
}

/** A hosted raster (a Cloud Optimized GeoTIFF) that finished processing. */
export function rasterAssetFromAsset(asset: PortalAsset): GeoDataset | null {
  const raster = (asset.config as { raster?: RasterInfo } | undefined)?.raster
  if (asset.type !== 'raster' || raster?.status !== 'ready') return null
  const b = raster.bounds
  return {
    id: 'raster-' + asset.id,
    title: asset.title,
    description: asset.description,
    category: CATEGORY_MY_DATASETS,
    itemType: 'raster',
    geometryType: 'Polygon',
    tags: [...asset.tags, 'raster'],
    featureCount: 0,
    assetId: asset.id,
    url: cogPath(asset.id) + rampOf(raster),
    bounds: b?.length === 4 ? (b as [number, number, number, number]) : undefined,
    rasterInfo: {
      bands: raster.bands ?? 1,
      dataType: raster.data_type,
      min: raster.min,
      max: raster.max
    },
    defaultStyle: {
      fillColor: '#0ea5e9',
      fillOpacity: 1,
      strokeColor: '#0284c7',
      strokeWidth: 1,
      circleColor: '#0ea5e9',
      circleRadius: 5,
      circleStrokeColor: '#ffffff',
      circleStrokeWidth: 1,
      showLabels: false
    },
    fetchData: () => EMPTY_FEATURE_COLLECTION
  }
}

/** A color ramp for a single-band numeric raster (a DEM, say); imagery draws as it is. */
function rampOf(r: RasterInfo): string {
  const numeric =
    r.bands === 1 &&
    r.data_type !== 'U8' &&
    typeof r.min === 'number' &&
    typeof r.max === 'number' &&
    r.min < r.max
  return numeric ? `#color:BrewerSpectral9,${r.min},${r.max},c` : ''
}
