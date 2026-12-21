// Data sources: connections to databases, REST APIs and ArcGIS services whose
// resources are imported into read-only datasets refreshed on a schedule.
import type { PortalAsset } from '../../types/portal'
import { mapAsset } from './assets'
import { request, send } from './http'

export interface DsConfigField {
  name: string
  labelId: string
  labelEn: string
  kind: 'text' | 'password' | 'number' | 'boolean' | 'select' | 'url' | 'textarea'
  required: boolean
  secret: boolean
  default?: unknown
  options?: [string, string][]
  /** `{ field: [values] }`: shown only while another field has one of the values. */
  showIf?: Record<string, string[]>
  helpId?: string
}

export interface DataSourceKind {
  kind: string
  label: string
  category: 'database' | 'api' | 'gis'
  supports_geometry: boolean
  config_schema: DsConfigField[]
}

export interface DsResource {
  id: string
  name: string
  kind: string
  selectable: boolean
  has_children: boolean
  geometry_type: string | null
}

export interface DsField {
  name: string
  source_type: string
  data_type: string
  nullable: boolean
}

export interface DsInfo {
  fields: DsField[]
  geometry: { field: string; geometry_type: string; srid: number } | null
  key_candidates: string[]
}

export interface DsPreview {
  fields: DsField[]
  geometry: DsInfo['geometry']
  rows: { key: string; geometry: GeoJSON.Geometry | null; properties: Record<string, unknown> }[]
}

export type ImportSchedule = 'manual' | '15m' | '1h' | '6h' | '24h'

export interface ImportConfig {
  source_id: string
  resource: string
  key_field: string
  geometry_field?: string
  fields?: string[]
  schedule: ImportSchedule
  configured_by: string
}

export interface ImportRun {
  id: string
  status: 'queued' | 'running' | 'ok' | 'error'
  started_at: string | null
  finished_at: string | null
  rows_added: number | null
  rows_updated: number | null
  rows_deleted: number | null
  message: string | null
  warnings: string[]
  created_at: string
}

export interface ImportRuns {
  schedule: {
    schedule: ImportSchedule
    next_run_at?: string | null
    failures?: number
    paused?: boolean
  }
  /** null when the data source was deleted; id/title null when it is hidden from you. */
  source: { id: string | null; title: string | null } | null
  runs: ImportRun[]
}

export const SCHEDULES: ImportSchedule[] = ['manual', '15m', '1h', '6h', '24h']

export const listDataSourceKinds = () => request<DataSourceKind[]>('/api/datasources/kinds')

export async function createDataSource(input: {
  title: string
  kind: string
  settings: Record<string, unknown>
  secrets: Record<string, string>
  description?: string
  folder?: string
}): Promise<PortalAsset> {
  const a = await send<Record<string, unknown>>('POST', '/api/assets', {
    title: input.title,
    description: input.description,
    type: 'datasource',
    access: 'private',
    config: { kind: input.kind, settings: input.settings },
    secrets: input.secrets,
    folder: input.folder
  })
  return mapAsset(a)
}

export const updateDataSourceSettings = (
  id: string,
  kind: string,
  settings: Record<string, unknown>
) => send('PATCH', `/api/assets/${id}`, { config: { kind, settings } })

/** Omitted names are kept; `null` clears one. */
export const putDataSourceSecrets = (id: string, secrets: Record<string, string | null>) =>
  send<{ secrets_set: string[] }>('PUT', `/api/assets/${id}/secrets`, secrets)

export const testDataSource = (id: string) =>
  send<{ ok: boolean; message: string }>('POST', `/api/assets/${id}/datasource/test`, {})

export const listDsResources = (id: string, parent?: string) =>
  request<DsResource[]>(
    `/api/assets/${id}/datasource/resources${parent ? `?parent=${encodeURIComponent(parent)}` : ''}`
  )

export const describeDsResource = (id: string, resource: string) =>
  request<DsInfo>(`/api/assets/${id}/datasource/describe?resource=${encodeURIComponent(resource)}`)

export const previewDsResource = (id: string, resource: string, limit = 20) =>
  request<DsPreview>(
    `/api/assets/${id}/datasource/preview?resource=${encodeURIComponent(resource)}&limit=${limit}`
  )

export const importDsResource = (
  id: string,
  body: {
    title: string
    resource: string
    key_field: string
    geometry_field?: string
    fields?: string[]
    schedule: ImportSchedule
    folder?: string
  }
) =>
  send<{ dataset_id: string; run_id: string }>('POST', `/api/assets/${id}/datasource/import`, body)

export const refreshImport = (id: string) =>
  send<{ run_id: string }>('POST', `/api/assets/${id}/refresh`, {})

export const listImportRuns = (id: string, limit = 20) =>
  request<ImportRuns>(`/api/assets/${id}/import-runs?limit=${limit}`)

export const updateImport = (id: string, body: { schedule?: ImportSchedule; fields?: string[] }) =>
  send<{ import: ImportConfig }>('PUT', `/api/assets/${id}/import`, body)

export const detachImport = (id: string) => send('POST', `/api/assets/${id}/import/detach`, {})

export const importConfig = (a: Pick<PortalAsset, 'config'>): ImportConfig | null =>
  a.config && typeof a.config.import === 'object' && a.config.import
    ? (a.config.import as ImportConfig)
    : null

export const isImported = (a: Pick<PortalAsset, 'type' | 'config'>) =>
  a.type === 'dataset' && importConfig(a) !== null
