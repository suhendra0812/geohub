// Feature history, as-of reads, restore and sync-conflict review.
import { request, send } from './http';

export interface FeatureVersion {
  version: number;
  op: 'create' | 'update' | 'delete';
  at: string;
  actor: { id: string; username: string } | null;
  /** Set when no user made the change, e.g. "Sumber data: Hidran" for imports. */
  actor_label?: string | null;
  geometry: GeoJSON.Geometry | null;
  properties: Record<string, unknown>;
}

export interface FeatureHistory {
  feature_id: string;
  history_start: string;
  versions: FeatureVersion[];
}

export const fetchFeatureHistory = (asset: string, fid: string, beforeVersion?: number) =>
  request<FeatureHistory>(`/api/assets/${asset}/features/${fid}/history${beforeVersion ? `?before_version=${beforeVersion}` : ''}`);

export const fetchFeaturesAsOf = (asset: string, asOf: string, limit?: number) =>
  request<GeoJSON.FeatureCollection & { history_start?: string }>(
    `/api/assets/${asset}/features?as_of=${encodeURIComponent(asOf)}${limit ? `&limit=${limit}` : ''}`
  );

export const restoreFeature = (asset: string, fid: string, version: number) =>
  send<{ id: string; status: string; version?: number; message?: string }>('POST', `/api/assets/${asset}/features/${fid}/restore`, { version });

/** Fields that differ between a version and the one before it (by JSON value). */
export function diffVersions(
  newer: FeatureVersion,
  older: FeatureVersion | undefined
): { changed: { field: string; from: unknown; to: unknown }[]; geometryChanged: boolean } {
  const before = older?.properties ?? {};
  const after = newer.properties ?? {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const changed = keys
    .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .map((k) => ({ field: k, from: before[k], to: after[k] }));
  const geometryChanged = JSON.stringify(older?.geometry ?? null) !== JSON.stringify(newer.geometry ?? null);
  return { changed, geometryChanged };
}

// ---- sync conflicts

export interface SyncConflict {
  id: string;
  feature_id: string;
  op: 'upsert' | 'delete';
  base_version: number | null;
  server_version: number | null;
  submitted: { geometry: GeoJSON.Geometry | null; properties: Record<string, unknown> } | null;
  user: { id: string; username: string } | null;
  created_at: string;
  resolved_at: string | null;
  resolution: 'applied' | 'dismissed' | null;
  current: GeoJSON.Feature | null;
}

export const listConflicts = (asset: string, status: 'open' | 'all' = 'open') =>
  request<SyncConflict[]>(`/api/assets/${asset}/conflicts?status=${status}`);

export const applyConflict = (asset: string, cid: string) => send('POST', `/api/assets/${asset}/conflicts/${cid}/apply`, {});

export const dismissConflict = (asset: string, cid: string) => send('POST', `/api/assets/${asset}/conflicts/${cid}/dismiss`, {});
