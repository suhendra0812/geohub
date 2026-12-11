// File export: a dataset written to a file in the background, then downloaded.
// Shapes follow apps/api/src/routes/fileexports.rs.

import { send, get, withToken } from './http';

export type ExportFormat = 'shp' | 'gpkg' | 'kml' | 'csv' | 'xlsx' | 'dxf';
export type FileExportStatus = 'queued' | 'running' | 'ok' | 'error';

/** The most rows an Excel sheet holds, besides its header. */
export const XLSX_MAX_ROWS = 1_048_575;

export interface FileExport {
  id: string;
  asset_id: string;
  format: ExportFormat;
  crs: string;
  status: FileExportStatus;
  message: string | null;
  progress_done: number;
  progress_total: number | null;
  feature_count: number | null;
  warnings: string[];
  filename: string | null;
  size_bytes: number | null;
  created_at: string;
  finished_at: string | null;
}

export const startExport = (assetId: string, body: { format: ExportFormat; crs?: string }) =>
  send<{ id: string }>('POST', `/api/assets/${assetId}/exports`, body);

export const getExport = (id: string) => get<FileExport>(`/api/exports/${id}`);

export const downloadUrl = (id: string) => `/api/exports/${id}/download`;

/**
 * Checks that a finished export may still be downloaded, then starts the download. The API
 * answers a redirect to the file, or 410 when the dataset's access rules changed since.
 * Resolves with that error message (or null once the download started).
 */
export async function downloadExport(id: string): Promise<{ gone: boolean; message: string } | null> {
  const url = withToken(downloadUrl(id));
  const res = await fetch(url, { redirect: 'manual', credentials: 'include' });
  if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
    window.location.assign(url);
    return null;
  }
  const body = await res.json().catch(() => null);
  return { gone: res.status === 410, message: body?.error?.message ?? res.statusText };
}
