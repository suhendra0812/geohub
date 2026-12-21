// File import: upload a geodata file, inspect its layers, import one layer into a new dataset.
// Shapes follow apps/api/src/routes/fileimports.rs and apps/ingest/src/model.rs.

import { send, get } from './http'
import { putWithProgress } from './assets'

/** Extensions the API accepts (apps/api/src/fileimport/mod.rs `EXTENSIONS`). */
export const FILE_IMPORT_EXTENSIONS = [
  'zip',
  'gpkg',
  'kml',
  'kmz',
  'csv',
  'xlsx',
  'dxf',
  'geojson',
  'json'
] as const

export type FileImportStatus = 'uploading' | 'queued' | 'running' | 'ok' | 'error'
export type GeometryFamily = 'point' | 'line' | 'polygon'

export interface UploadSlot {
  id: string
  upload_url: string
  method: 'PUT'
  headers: Record<string, string>
  expires_in: number
}

export interface InspectField {
  name: string
  /** The type as the file names it. */
  source_type: string
  /** The GeoHub type: text, integer, decimal, boolean or date. */
  type: string
}

export interface InspectLayer {
  name: string
  count: number
  families: Record<GeometryFamily | 'collection' | 'none', number>
  multi: Record<GeometryFamily, boolean>
  fields: InspectField[]
  /** The CRS the file declares; null when unknown. */
  crs: { epsg: number | null; wkt: string | null } | null
  /** Null for formats with native geometry; the guessed columns for CSV and XLSX. */
  geometry_columns: { x?: string; y?: string; wkt?: string } | null
  /** Up to 5 GeoJSON features in EPSG:4326; empty when the CRS is unknown. */
  sample: GeoJSON.Feature[]
}

export interface ImportResult {
  dataset_id: string
  added: number
  warnings: string[]
}

export interface FileImport {
  id: string
  filename: string
  size: number
  job: 'inspect' | 'import' | null
  status: FileImportStatus
  message: string | null
  inspect: { layers: InspectLayer[] } | null
  result: ImportResult | null
}

export type GeometryMode =
  | { mode: 'native' }
  | { mode: 'xy'; x: string; y: string }
  | { mode: 'wkt'; column: string }
  | { mode: 'none' }

export interface ImportBody {
  layer: string
  s_srs?: string
  family?: GeometryFamily
  geometry: GeometryMode
  title: string
  description?: string
  folder?: string
  access?: 'private' | 'org' | 'public'
}

const base = '/api/imports/files'

export function createUpload(filename: string, size: number): Promise<UploadSlot> {
  return send<UploadSlot>('POST', base, { filename, size })
}

export function putFile(
  url: string,
  headers: Record<string, string>,
  file: File,
  onProgress?: (pct: number) => void
): Promise<void> {
  return putWithProgress(
    url,
    file,
    headers['content-type'] ?? 'application/octet-stream',
    onProgress
  )
}

/** Queues an inspection (202); poll `getImport` for the outcome. */
export async function inspect(
  id: string,
  opts: { s_srs?: string; layer?: string } = {}
): Promise<void> {
  await send('POST', `${base}/${id}/inspect`, opts)
}

/** Queues an import (202); poll `getImport` for the outcome. */
export async function startImport(id: string, body: ImportBody): Promise<void> {
  await send('POST', `${base}/${id}/import`, body)
}

export function getImport(id: string): Promise<FileImport> {
  return get<FileImport>(`${base}/${id}`)
}
