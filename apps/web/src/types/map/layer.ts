import type { GeometryType } from './geometry'

export type OgcServiceType = 'WFS' | 'WMS' | 'WMTS'
/** Plain raster tile URL templates: `XYZ` (top-left origin) and `TMS` (bottom-left origin, flipped Y). */
export type TileUrlType = 'XYZ' | 'TMS'
export type ExternalServiceType = OgcServiceType | TileUrlType

export interface OgcLayerSource {
  serviceType: ExternalServiceType
  url: string
  layerName: string
  version?: string
  format?: string
  srs?: string
  style?: string
  tileSize?: number
  minZoom?: number
  maxZoom?: number
  tiles?: string[]
  tileMatrixSet?: string
  /** `tms` flips the Y axis of the tile template. */
  scheme?: 'xyz' | 'tms'
}

export interface LayerStyle {
  fillColor: string
  fillOpacity: number
  strokeColor: string
  strokeWidth: number
  circleColor: string
  circleRadius: number
  circleStrokeColor: string
  circleStrokeWidth: number
  extrusionHeight?: number
  labelField?: string
  showLabels?: boolean
}

export interface DatasetFieldSchema {
  name: string
  alias?: string
  dataType?: 'text' | 'integer' | 'decimal' | 'boolean' | 'date' | string
  nullable?: boolean
  description?: string
  /** Pre-filled when a feature is created. */
  defaultValue?: string | number | boolean | null
  /** Pick-list or numeric range (hosted dataset schema). */
  domain?:
    | { type: 'coded'; values: { code: string | number | boolean; label: string }[] }
    | { type: 'range'; min?: number | null; max?: number | null }
}

export interface LayerItem extends LayerItemConfig {
  id: string
  name: string
  description?: string
  itemType: 'vector' | 'raster' | 'live'
  sourceType?: 'geojson' | 'vector'
  geometryType: GeometryType
  visible: boolean
  opacity: number
  style: LayerStyle
  data?: GeoJSON.FeatureCollection
  tileUrl?: string
  sourceLayer?: string
  url?: string
  isLive?: boolean
  lastUpdated?: string
  assetId?: string
  schema?: DatasetFieldSchema[]
  isUserDataset?: boolean
  config?: Record<string, unknown>
  serviceType?: ExternalServiceType
  ogc?: OgcLayerSource
  /** What is known of a hosted raster: used to offer a color ramp and its default range. */
  rasterInfo?: RasterBandInfo
  /** Hosted raster extent `[west, south, east, north]` in EPSG:4326. */
  bounds?: [number, number, number, number]
}

/* ------------------------------------------------------------------ *
 * Layer configuration (Map Viewer–style): filter, symbology, pop-up, *
 * labels, field settings and calculated (expression) fields.         *
 * Everything is optional so older saved maps keep loading.           *
 * ------------------------------------------------------------------ */

export type FilterOp =
  | 'eq'
  | 'ne'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'contains'
  | 'not_contains'
  | 'starts'
  | 'ends'
  | 'in'
  | 'not_in'
  | 'between'
  | 'empty'
  | 'not_empty'

export interface FilterCondition {
  id: string
  field: string
  op: FilterOp
  value?: string
  value2?: string
}

export interface LayerFilter {
  enabled: boolean
  match: 'all' | 'any'
  conditions: FilterCondition[]
}

export type RendererType = 'single' | 'unique' | 'graduated'
export type ClassMethod = 'continuous' | 'equal' | 'quantile' | 'jenks' | 'manual'

export interface UniqueClass {
  value: string
  label: string
  color: string
}

export interface ClassBreak {
  /** Lower bound (inclusive); the first class starts at -Infinity when rendering. */
  min: number
  max: number
  label: string
  color: string
  size?: number
}

export interface LayerRenderer {
  type: RendererType
  field?: string
  /** unique values */
  palette?: string
  classes?: UniqueClass[]
  showOther?: boolean
  otherColor?: string
  otherLabel?: string
  /** graduated */
  method?: ClassMethod
  count?: number
  ramp?: string
  reverse?: boolean
  vary?: 'color' | 'size'
  sizeMin?: number
  sizeMax?: number
  breaks?: ClassBreak[]
}

export interface LayerPopup {
  enabled: boolean
  /** Title template, e.g. "{nama} – {kecamatan}". */
  title: string
  /** fields = attribute list, text = templated text, both = text then list. */
  mode: 'fields' | 'text' | 'both'
  /** Templated text (supports {field}, **bold**, *italic*, line breaks, links). */
  text: string
  /** Ordered field names shown in the list (undefined = all visible fields). */
  fields?: string[]
  showCoords?: boolean
}

export type LabelPlacement = 'above' | 'below' | 'center' | 'left' | 'right' | 'line'

export interface LayerLabels {
  enabled: boolean
  /** Text template, e.g. "{nama}" or "{nama}\n{kapasitas} L". */
  template: string
  size: number
  color: string
  haloColor: string
  haloWidth: number
  bold?: boolean
  placement: LabelPlacement
  minZoom?: number
  maxZoom?: number
  allowOverlap?: boolean
}

export type FieldFormatKind =
  'auto' | 'number' | 'percent' | 'currency' | 'date' | 'datetime' | 'text'

export interface FieldFormat {
  kind: FieldFormatKind
  decimals?: number
  separator?: boolean
  prefix?: string
  suffix?: string
}

export interface FieldSetting {
  name: string
  alias?: string
  /** Hidden fields are left out of the pop-up list and attribute table. */
  visible?: boolean
  format?: FieldFormat
}

export interface ExpressionField {
  name: string
  alias: string
  expression: string
  type: 'number' | 'string' | 'boolean'
}

export interface RasterBandInfo {
  bands: number
  dataType?: string
  /** Approximate range of the first band. */
  min?: number | null
  max?: number | null
}

/** How a hosted raster is drawn (QGIS: multiband color or singleband pseudocolor, plus the paint adjustments). */
export interface RasterStyle {
  render?: 'default' | 'pseudocolor'
  ramp?: string
  min?: number
  max?: number
  continuous?: boolean
  reverse?: boolean
  brightnessMin?: number
  brightnessMax?: number
  contrast?: number
  saturation?: number
  hue?: number
  resampling?: 'linear' | 'nearest'
}

export interface LayerItemConfig {
  rasterStyle?: RasterStyle
  filter?: LayerFilter
  renderer?: LayerRenderer
  popup?: LayerPopup
  labels?: LayerLabels
  fields?: FieldSetting[]
  expressions?: ExpressionField[]
  /** Officers may edit this layer in GeoHub Field. Only narrows: the server still decides who may write. */
  fieldEditable?: boolean
}
