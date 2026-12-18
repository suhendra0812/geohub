import { GeoDataset } from '../types/map';
import { PortalAsset } from '../types/portal';
import { buildLayerFromOgcConfig, buildTileUrlLayer, buildWmsLayer, buildWmtsLayer, isTileUrlType, OgcServiceType } from './ogc';
import type { ExternalServiceType } from '../types/map';
import { fetchFeatures, type RasterInfo } from './api/assets';
import type { LayerItem } from '../types/map';
import { cogPath } from '../lib/cogUrl';

// Newly created vector assets belong to the "dataset saya" (my datasets) category,
// while the built-in samples belong to "dataset sample".
export const CATEGORY_MY_DATASETS = 'dataset saya';
export const CATEGORY_SAMPLE = 'dataset sample';

// Pre-built GeoJSON datasets for instant offline/online GIS inspection
const INDONESIA_GEOJSON: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        id: 'ikn-nusantara',
        name: 'IKN Nusantara (New Capital City)',
        province: 'East Kalimantan',
        type: 'Capital Special Region',
        area_sqkm: 256142,
        planned_population: 1900000,
        status: 'Under Construction / Active',
        focus_sectors: 'Green Smart City, Governance, Eco-Tourism'
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [116.65, -0.85],
          [117.10, -0.85],
          [117.15, -1.25],
          [116.70, -1.30],
          [116.55, -1.05],
          [116.65, -0.85]
        ]]
      }
    },
    {
      type: 'Feature',
      properties: {
        id: 'dki-jakarta',
        name: 'DKI Jakarta Metropole',
        province: 'DKI Jakarta',
        type: 'Special Capital Region',
        area_sqkm: 661.5,
        population: 10562088,
        status: 'Financial & Commercial Center',
        focus_sectors: 'Finance, Trade, Tech, Harbor Logistics'
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [106.68, -6.10],
          [106.98, -6.10],
          [106.96, -6.37],
          [106.70, -6.37],
          [106.68, -6.10]
        ]]
      }
    },
    {
      type: 'Feature',
      properties: {
        id: 'bali-province',
        name: 'Bali Province',
        province: 'Bali',
        type: 'Island Province',
        area_sqkm: 5780,
        population: 4317404,
        status: 'Cultural & Tourism Epicenter',
        focus_sectors: 'Tourism, Agriculture, Creative Economy'
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [114.43, -8.15],
          [115.70, -8.10],
          [115.60, -8.85],
          [114.95, -8.85],
          [114.43, -8.30],
          [114.43, -8.15]
        ]]
      }
    },
    {
      type: 'Feature',
      properties: {
        id: 'west-java',
        name: 'West Java (Jawa Barat)',
        province: 'West Java',
        type: 'Province',
        area_sqkm: 35377,
        population: 49405808,
        status: 'Industrial & Manufacturing Hub',
        focus_sectors: 'Automotive, Textile, Agriculture, Education'
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [106.35, -5.92],
          [108.82, -6.28],
          [108.65, -7.78],
          [106.40, -7.45],
          [106.35, -5.92]
        ]]
      }
    }
  ]
};

const WORLD_CITIES_GEOJSON: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        name: 'Jakarta',
        country: 'Indonesia',
        population: 10562000,
        metro_pop: 33430000,
        elevation_m: 8,
        timezone: 'UTC+7',
        is_capital: true,
        rank: 2
      },
      geometry: { type: 'Point', coordinates: [106.8456, -6.2088] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Tokyo',
        country: 'Japan',
        population: 13960000,
        metro_pop: 37400000,
        elevation_m: 40,
        timezone: 'UTC+9',
        is_capital: true,
        rank: 1
      },
      geometry: { type: 'Point', coordinates: [139.6917, 35.6895] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Singapore',
        country: 'Singapore',
        population: 5640000,
        metro_pop: 5640000,
        elevation_m: 15,
        timezone: 'UTC+8',
        is_capital: true,
        rank: 8
      },
      geometry: { type: 'Point', coordinates: [103.8198, 1.3521] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'London',
        country: 'United Kingdom',
        population: 8982000,
        metro_pop: 14250000,
        elevation_m: 11,
        timezone: 'UTC+0',
        is_capital: true,
        rank: 5
      },
      geometry: { type: 'Point', coordinates: [-0.1278, 51.5074] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'New York City',
        country: 'United States',
        population: 8336000,
        metro_pop: 20140000,
        elevation_m: 10,
        timezone: 'UTC-5',
        is_capital: false,
        rank: 4
      },
      geometry: { type: 'Point', coordinates: [-74.0060, 40.7128] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Paris',
        country: 'France',
        population: 2161000,
        metro_pop: 12270000,
        elevation_m: 35,
        timezone: 'UTC+1',
        is_capital: true,
        rank: 9
      },
      geometry: { type: 'Point', coordinates: [2.3522, 48.8566] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Sydney',
        country: 'Australia',
        population: 5312000,
        metro_pop: 5312000,
        elevation_m: 19,
        timezone: 'UTC+10',
        is_capital: false,
        rank: 12
      },
      geometry: { type: 'Point', coordinates: [151.2093, -33.8688] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Cairo',
        country: 'Egypt',
        population: 9540000,
        metro_pop: 21320000,
        elevation_m: 23,
        timezone: 'UTC+2',
        is_capital: true,
        rank: 6
      },
      geometry: { type: 'Point', coordinates: [31.2357, 30.0444] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Sao Paulo',
        country: 'Brazil',
        population: 12330000,
        metro_pop: 22040000,
        elevation_m: 760,
        timezone: 'UTC-3',
        is_capital: false,
        rank: 3
      },
      geometry: { type: 'Point', coordinates: [-46.6333, -23.5505] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Nusantara',
        country: 'Indonesia',
        population: 200000,
        metro_pop: 1900000,
        elevation_m: 55,
        timezone: 'UTC+8',
        is_capital: true,
        rank: 15
      },
      geometry: { type: 'Point', coordinates: [116.7000, -0.9700] }
    }
  ]
};

const RENEWABLE_ENERGY_GEOJSON: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        name: 'Cirata Floating Solar PV',
        type: 'Solar (Floating)',
        country: 'Indonesia',
        capacity_mw: 192,
        area_ha: 250,
        commissioned: 2023,
        operator: 'PLN Nusantara Power / Masdar',
        co2_reduction_tons_yr: 214000
      },
      geometry: { type: 'Point', coordinates: [107.3625, -6.7022] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Sidrap Wind Farm',
        type: 'Wind (Onshore)',
        country: 'Indonesia',
        capacity_mw: 75,
        turbines: 30,
        commissioned: 2018,
        operator: 'UPC Renewables',
        co2_reduction_tons_yr: 150000
      },
      geometry: { type: 'Point', coordinates: [119.8214, -3.9167] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Sarulla Geothermal Power Plant',
        type: 'Geothermal',
        country: 'Indonesia',
        capacity_mw: 330,
        depth_m: 2500,
        commissioned: 2018,
        operator: 'Sarulla Operations Ltd',
        co2_reduction_tons_yr: 1300000
      },
      geometry: { type: 'Point', coordinates: [99.0436, 1.9547] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Bhadla Solar Park',
        type: 'Solar (Ground)',
        country: 'India',
        capacity_mw: 2245,
        area_ha: 5700,
        commissioned: 2020,
        operator: 'Saurya Urja Company',
        co2_reduction_tons_yr: 4000000
      },
      geometry: { type: 'Point', coordinates: [71.9167, 27.5333] }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Hornsea Wind Farm Phase 2',
        type: 'Wind (Offshore)',
        country: 'United Kingdom',
        capacity_mw: 1320,
        turbines: 165,
        commissioned: 2022,
        operator: 'Ørsted',
        co2_reduction_tons_yr: 2500000
      },
      geometry: { type: 'Point', coordinates: [1.8833, 53.9500] }
    }
  ]
};

const PROTECTED_RESERVES_GEOJSON: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        name: 'Komodo National Park',
        designation: 'UNESCO World Heritage Site',
        country: 'Indonesia',
        established: 1980,
        area_sqkm: 1733,
        key_species: 'Komodo Dragon, Manta Ray, Coral Reefs',
        protection_level: 'Strict Nature Reserve'
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [119.30, -8.45],
          [119.85, -8.45],
          [119.80, -8.90],
          [119.35, -8.90],
          [119.30, -8.45]
        ]]
      }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Lorentz National Park',
        designation: 'UNESCO World Heritage Site',
        country: 'Indonesia (Papua)',
        established: 1997,
        area_sqkm: 25056,
        key_species: 'Tree Kangaroo, Birds of Paradise, Glaciers',
        protection_level: 'National Park / Biosphere Reserve'
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [136.70, -4.00],
          [138.20, -4.00],
          [138.20, -5.30],
          [136.70, -5.30],
          [136.70, -4.00]
        ]]
      }
    },
    {
      type: 'Feature',
      properties: {
        name: 'Yellowstone National Park',
        designation: 'UNESCO Biosphere & National Park',
        country: 'United States',
        established: 1872,
        area_sqkm: 8983,
        key_species: 'Grizzly Bear, Bison, Geothermal Features',
        protection_level: 'Category II National Park'
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [-111.15, 44.10],
          [-109.80, 44.10],
          [-109.80, 45.10],
          [-111.15, 45.10],
          [-111.15, 44.10]
        ]]
      }
    }
  ]
};

const MARITIME_ROUTES_GEOJSON: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        route_name: 'Strait of Malacca Primary Shipping Route',
        chokepoint: 'Malacca Strait',
        annual_vessels: 84000,
        trade_volume: '25% of global maritime commerce',
        category: 'Tier 1 Global Chokepoint'
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [95.30, 5.60],
          [98.50, 3.80],
          [101.40, 2.50],
          [103.80, 1.20],
          [104.50, 1.35]
        ]
      }
    },
    {
      type: 'Feature',
      properties: {
        route_name: 'Suez Canal to Arabian Sea Corridor',
        chokepoint: 'Suez Canal & Bab-el-Mandeb',
        annual_vessels: 22000,
        trade_volume: '12% of global trade',
        category: 'Tier 1 Global Chokepoint'
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [32.34, 31.25],
          [32.55, 29.95],
          [34.50, 27.50],
          [38.50, 20.00],
          [43.30, 12.60],
          [51.00, 12.00]
        ]
      }
    }
  ]
};

// Fallback earthquakes if live feed is offline
const FALLBACK_EARTHQUAKES: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        place: 'Java Sea, Indonesia',
        mag: 6.4,
        depth: 25.4,
        time: Date.now() - 3600000 * 4,
        felt: 420,
        alert: 'yellow',
        tsunami: 0
      },
      geometry: { type: 'Point', coordinates: [108.45, -5.85] }
    },
    {
      type: 'Feature',
      properties: {
        place: 'Banda Sea, Maluku, Indonesia',
        mag: 5.8,
        depth: 140.2,
        time: Date.now() - 3600000 * 8,
        felt: 85,
        alert: 'green',
        tsunami: 0
      },
      geometry: { type: 'Point', coordinates: [129.20, -6.50] }
    },
    {
      type: 'Feature',
      properties: {
        place: 'Off the coast of Miyagi, Japan',
        mag: 6.1,
        depth: 42.0,
        time: Date.now() - 3600000 * 12,
        felt: 1200,
        alert: 'yellow',
        tsunami: 0
      },
      geometry: { type: 'Point', coordinates: [142.10, 38.30] }
    },
    {
      type: 'Feature',
      properties: {
        place: 'Southern California, USA',
        mag: 4.6,
        depth: 10.5,
        time: Date.now() - 3600000 * 2,
        felt: 3100,
        alert: 'green',
        tsunami: 0
      },
      geometry: { type: 'Point', coordinates: [-117.80, 34.10] }
    },
    {
      type: 'Feature',
      properties: {
        place: 'Santiago, Chile',
        mag: 5.3,
        depth: 65.0,
        time: Date.now() - 3600000 * 18,
        felt: 640,
        alert: 'green',
        tsunami: 0
      },
      geometry: { type: 'Point', coordinates: [-70.65, -33.45] }
    }
  ]
};

export const DATASET_CATALOG: GeoDataset[] = [
  {
    id: 'indonesia-regions',
    title: 'Indonesia Strategic Regions & IKN',
    description: 'Provinces, Capital regions, and new Nusantara Capital (IKN) boundary polygon geometries.',
    category: CATEGORY_SAMPLE,
    itemType: 'vector',
    sourceType: 'geojson',
    geometryType: 'Polygon',
    tags: ['Indonesia', 'IKN', 'Provinces', 'Boundaries'],
    featureCount: INDONESIA_GEOJSON.features.length,
    defaultStyle: {
      fillColor: '#0ea5e9',
      fillOpacity: 0.35,
      strokeColor: '#0284c7',
      strokeWidth: 2.5,
      circleColor: '#0ea5e9',
      circleRadius: 6,
      circleStrokeColor: '#ffffff',
      circleStrokeWidth: 1.5,
      labelField: 'name',
      showLabels: false
    },
    fetchData: () => INDONESIA_GEOJSON
  },
  {
    id: 'world-megacities',
    title: 'Major Global Megacities',
    description: 'World population hubs, capitals, elevation, and metropolitan statistical areas.',
    category: CATEGORY_SAMPLE,
    itemType: 'vector',
    sourceType: 'geojson',
    geometryType: 'Point',
    tags: ['Cities', 'Urban', 'Population', 'Global'],
    featureCount: WORLD_CITIES_GEOJSON.features.length,
    defaultStyle: {
      fillColor: '#ec4899',
      fillOpacity: 0.8,
      strokeColor: '#db2777',
      strokeWidth: 1,
      circleColor: '#ec4899',
      circleRadius: 8,
      circleStrokeColor: '#ffffff',
      circleStrokeWidth: 2,
      labelField: 'name',
      showLabels: false
    },
    fetchData: () => WORLD_CITIES_GEOJSON
  },
  {
    id: 'live-earthquakes',
    title: 'Live Global Earthquakes (USGS M2.5+)',
    description: 'Real-time seismic activity feed from USGS with magnitude, depth, and intensity telemetry.',
    category: CATEGORY_SAMPLE,
    itemType: 'live',
    geometryType: 'Point',
    tags: ['Earthquakes', 'Seismic', 'Live Feed', 'USGS', 'Hazards'],
    featureCount: 5,
    defaultStyle: {
      fillColor: '#f97316',
      fillOpacity: 0.9,
      strokeColor: '#c2410c',
      strokeWidth: 1.5,
      circleColor: '#f97316',
      circleRadius: 9,
      circleStrokeColor: '#ffffff',
      circleStrokeWidth: 2,
      labelField: 'mag',
      showLabels: false
    },
    fetchData: async () => {
      try {
        const res = await fetch('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson');
        if (res.ok) {
          const data = await res.json();
          return data as GeoJSON.FeatureCollection;
        }
      } catch (err) {
        console.warn('Live earthquake feed fetch failed, using fallback dataset:', err);
      }
      return FALLBACK_EARTHQUAKES;
    }
  },
  {
    id: 'renewable-energy',
    title: 'Renewable Energy Facilities',
    description: 'Major solar PV, onshore & offshore wind farms, and geothermal installations.',
    category: CATEGORY_SAMPLE,
    itemType: 'vector',
    sourceType: 'geojson',
    geometryType: 'Point',
    tags: ['Renewable', 'Solar', 'Wind', 'Geothermal', 'Clean Energy'],
    featureCount: RENEWABLE_ENERGY_GEOJSON.features.length,
    defaultStyle: {
      fillColor: '#10b981',
      fillOpacity: 0.85,
      strokeColor: '#059669',
      strokeWidth: 1.5,
      circleColor: '#10b981',
      circleRadius: 8,
      circleStrokeColor: '#ffffff',
      circleStrokeWidth: 2,
      labelField: 'name',
      showLabels: false
    },
    fetchData: () => RENEWABLE_ENERGY_GEOJSON
  },
  {
    id: 'protected-reserves',
    title: 'Protected Eco-Reserves & National Parks',
    description: 'Global biosphere reserves, protected conservation polygons, and biodiversity zones.',
    category: CATEGORY_SAMPLE,
    itemType: 'vector',
    sourceType: 'geojson',
    geometryType: 'Polygon',
    tags: ['Conservation', 'Biodiversity', 'National Parks', 'Environment'],
    featureCount: PROTECTED_RESERVES_GEOJSON.features.length,
    defaultStyle: {
      fillColor: '#22c55e',
      fillOpacity: 0.4,
      strokeColor: '#15803d',
      strokeWidth: 2,
      circleColor: '#22c55e',
      circleRadius: 6,
      circleStrokeColor: '#ffffff',
      circleStrokeWidth: 1.5,
      labelField: 'name',
      showLabels: false
    },
    fetchData: () => PROTECTED_RESERVES_GEOJSON
  },
  {
    id: 'maritime-routes',
    title: 'Global Maritime Trade Corridors',
    description: 'High-density international shipping lanes and strategic geographic chokepoints.',
    category: CATEGORY_SAMPLE,
    itemType: 'vector',
    sourceType: 'geojson',
    geometryType: 'LineString',
    tags: ['Maritime', 'Shipping', 'Trade', 'Logistics'],
    featureCount: MARITIME_ROUTES_GEOJSON.features.length,
    defaultStyle: {
      fillColor: '#6366f1',
      fillOpacity: 0.8,
      strokeColor: '#6366f1',
      strokeWidth: 3.5,
      circleColor: '#6366f1',
      circleRadius: 6,
      circleStrokeColor: '#ffffff',
      circleStrokeWidth: 1.5,
      labelField: 'route_name',
      showLabels: false
    },
    fetchData: () => MARITIME_ROUTES_GEOJSON
  }
];

// Build a GeoDataset (empty, ready-to-fill) from a backend vector asset.
// Newly created vector assets are stored in the assets table with config.kind === 'vector'.
export function userDatasetFromAsset(asset: PortalAsset): GeoDataset | null {
  const config = (asset.config ?? {}) as Record<string, unknown>;
  if (asset.type !== 'dataset' && asset.type !== 'form') return null;
  if (config.kind && config.kind !== 'vector') return null;

  const geometryType = (config.geometry_type as GeoDataset['geometryType']) ?? 'Point';
  const crs = (config.crs as string) ?? 'EPSG:4326';
  const schema = (Array.isArray(config.schema) ? config.schema : []) as Array<{
    name: string;
    alias?: string;
    dataType?: string;
    nullable?: boolean;
  }>;

  const labelField = schema.find((s) => s.name)?.name;
  const storedData = (config.data && typeof config.data === 'object'
    ? (config.data as GeoJSON.FeatureCollection)
    : null);
  const raw = storedData && Array.isArray(storedData.features) ? storedData : EMPTY_FEATURE_COLLECTION;
  const empty: GeoJSON.FeatureCollection = JSON.parse(JSON.stringify(raw));

  const geometryTypeStr = String(geometryType);
  const isPoint = /Point/.test(geometryTypeStr);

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
      showLabels: false,
    },
    // Hosted features live in the API (policy-filtered); legacy inline data is a fallback.
    fetchData: async () => {
      try {
        return await fetchFeatures(asset.id);
      } catch {
        return empty;
      }
    },
  };
}

export function normalizeGeometryType(g: unknown): GeoDataset['geometryType'] {
  const s = String(g ?? 'Point');
  const map: Record<string, GeoDataset['geometryType']> = {
    Point: 'Point',
    LineString: 'LineString',
    Polygon: 'Polygon',
    MultiPoint: 'MultiPoint',
    MultiLineString: 'MultiLineString',
    MultiPolygon: 'MultiPolygon',
  };
  return map[s] ?? 'Point';
}

function storedOgcData(config: Record<string, unknown>): GeoJSON.FeatureCollection | null {
  const d = config.data as GeoJSON.FeatureCollection | undefined;
  if (d && typeof d === 'object' && d.type === 'FeatureCollection' && Array.isArray((d as any).features) && (d as any).features.length > 0) {
    try {
      return JSON.parse(JSON.stringify(d));
    } catch {
      return d as GeoJSON.FeatureCollection;
    }
  }
  return null;
}

/** Build a catalog GeoDataset from an OGC service asset (config.kind === 'ogc'). */
export function ogcAssetFromAsset(asset: PortalAsset): GeoDataset | null {
  const config = (asset.config ?? {}) as Record<string, unknown>;
  if (config.kind !== 'ogc') return null;

  const serviceType = (config.service_type as ExternalServiceType) || 'WMS';
  const layerCfg = (Array.isArray(config.layers) ? config.layers[0] : undefined) as
    | Record<string, unknown>
    | undefined;
  const url = String(config.url || '');
  const layerName = String(layerCfg?.name || '');
  if (!url || !layerName) return null;

  const geometryType = normalizeGeometryType(layerCfg?.geometry_type ?? (serviceType === 'WFS' ? 'Point' : 'Polygon'));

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
        showLabels: false,
      },
      fetchData: async (): Promise<GeoJSON.FeatureCollection> => {
        // Prefer locally edited snapshot stored in config.data (persisted via
        // updateAsset) so WFS edits survive reload; fall back to remote fetch.
        const stored = storedOgcData(config);
        if (stored) return stored;
        try {
          const layer = await buildLayerFromOgcConfig(config);
          return (layer.data as GeoJSON.FeatureCollection) || EMPTY_FEATURE_COLLECTION;
        } catch {
          return EMPTY_FEATURE_COLLECTION;
        }
      },
    };
  }

  // WMS / WMTS raster
  const rasterLayer = isTileUrlType(serviceType) ? buildTileUrlLayer(config) : serviceType === 'WMTS' ? buildWmtsLayer2(config) : buildWmsLayer2(config);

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
      showLabels: false,
    },
    fetchData: () => EMPTY_FEATURE_COLLECTION,
  };
}

function deriveSchemaFromConfig(layerCfg: Record<string, unknown> | undefined): GeoDataset['schema'] {
  if (!Array.isArray(layerCfg?.schema)) return undefined;
  return (layerCfg.schema as Array<{ name: string; alias?: string; dataType?: string }>).map((s) => ({
    name: s.name,
    alias: s.alias,
    dataType: s.dataType,
  }));
}

function schemaLabelField(layerCfg: Record<string, unknown> | undefined): string | undefined {
  const schema = deriveSchemaFromConfig(layerCfg);
  const nameField = schema?.find(
    (s) => /name|title|label/i.test(s.name) || (s.alias && /name|judul|label/i.test(s.alias))
  );
  return nameField?.name || schema?.[0]?.name || undefined;
}

function buildWmsLayer2(config: Record<string, unknown>): LayerItem {
  const layerCfg = (Array.isArray(config.layers) ? config.layers[0] : undefined) as
    | Record<string, unknown>
    | undefined;
  const caps = {
    serviceType: 'WMS' as const,
    title: String(config.title || 'WMS Service'),
    version: String(config.version || '1.1.1'),
    serviceUrl: String(config.url),
    formats: [String(layerCfg?.format || 'image/png')],
    layers: [{ name: String(layerCfg?.name), title: String(layerCfg?.title || layerCfg?.name), crs: ['EPSG:3857'], styles: layerCfg?.style ? [String(layerCfg.style)] : [] }],
    tileMatrixSets: [],
    resourceTemplates: {},
  };
  return buildWmsLayer(caps, caps.layers[0], {
    format: String(layerCfg?.format || 'image/png'),
    style: layerCfg?.style ? String(layerCfg.style) : undefined,
  });
}

function buildWmtsLayer2(config: Record<string, unknown>): LayerItem {
  const layerCfg = (Array.isArray(config.layers) ? config.layers[0] : undefined) as
    | Record<string, unknown>
    | undefined;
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
        tileMatrixSets: layerCfg?.tileMatrixSet ? [String(layerCfg.tileMatrixSet)] : undefined,
      },
    ],
    tileMatrixSets: [],
    resourceTemplates: {},
  };
  return buildWmtsLayer(caps, caps.layers[0], {
    style: layerCfg?.style ? String(layerCfg.style) : undefined,
    tileMatrixSet: layerCfg?.tileMatrixSet ? String(layerCfg.tileMatrixSet) : undefined,
    format: String(layerCfg?.format || 'image/png'),
  });
}

export const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

/** Map any portal asset into a catalog dataset (vector, OGC service, etc.). */
export function assetToDataset(asset: PortalAsset): GeoDataset | null {
  return userDatasetFromAsset(asset) ?? ogcAssetFromAsset(asset) ?? rasterAssetFromAsset(asset);
}

/** A hosted raster (a Cloud Optimized GeoTIFF) that finished processing. */
export function rasterAssetFromAsset(asset: PortalAsset): GeoDataset | null {
  const raster = (asset.config as { raster?: RasterInfo } | undefined)?.raster;
  if (asset.type !== 'raster' || raster?.status !== 'ready') return null;
  const b = raster.bounds;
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
    defaultStyle: {
      fillColor: '#0ea5e9',
      fillOpacity: 1,
      strokeColor: '#0284c7',
      strokeWidth: 1,
      circleColor: '#0ea5e9',
      circleRadius: 5,
      circleStrokeColor: '#ffffff',
      circleStrokeWidth: 1,
      showLabels: false,
    },
    fetchData: () => EMPTY_FEATURE_COLLECTION,
  };
}

/** A color ramp for a single-band numeric raster (a DEM, say); imagery draws as it is. */
function rampOf(r: RasterInfo): string {
  const numeric = r.bands === 1 && r.data_type !== 'U8' && typeof r.min === 'number' && typeof r.max === 'number' && r.min < r.max;
  return numeric ? `#color:BrewerSpectral9,${r.min},${r.max},c` : '';
}
