import type { AssetPolicy, AssetShare, PolicyRule, PortalAsset } from '../../types/portal';
import { raw, request, send, ApiError } from './http';

export interface AssetCreatePayload {
  title: string;
  description?: string;
  tags?: string[];
  type?: PortalAsset['type'];
  access?: PortalAsset['access'];
  config?: Record<string, unknown>;
}

const LEGACY_TYPES: Record<string, PortalAsset['type']> = { layer: 'service', application: 'app', document: 'file' };

export function mapAsset(a: Record<string, unknown>): PortalAsset {
  const t = String(a.type ?? 'dataset');
  return {
    id: String(a.id),
    title: String(a.title),
    description: String(a.description ?? ''),
    type: (LEGACY_TYPES[t] ?? t) as PortalAsset['type'],
    owner: String(a.owner ?? 'unknown'),
    ownerId: a.owner_id ? String(a.owner_id) : undefined,
    created: String(a.created ?? ''),
    modified: String(a.modified ?? ''),
    access: (a.access as PortalAsset['access']) ?? 'private',
    tags: Array.isArray(a.tags) ? (a.tags as string[]) : [],
    viewCount: Number(a.view_count ?? 0),
    favorited: Boolean(a.favorited),
    shared: Boolean(a.shared),
    hasFile: Boolean(a.has_file),
    sizeBytes: Number(a.size_bytes ?? 0),
    extent: Array.isArray(a.extent) ? (a.extent as PortalAsset['extent']) : null,
    permission: a.permission as PortalAsset['permission'],
    featureCount: typeof a.feature_count === 'number' ? a.feature_count : null,
    config: a.config && typeof a.config === 'object' ? (a.config as Record<string, unknown>) : undefined,
  };
}

export interface AssetQuery {
  q?: string;
  type?: PortalAsset['type'];
  owner?: 'me';
  favorites?: boolean;
  shared_with_me?: boolean;
  team?: string;
  sort?: 'modified' | 'created' | 'title' | 'views';
  limit?: number;
  offset?: number;
}

export async function searchAssets(query: AssetQuery = {}): Promise<{ items: PortalAsset[]; total: number }> {
  const qs = new URLSearchParams();
  Object.entries(query).forEach(([k, v]) => v !== undefined && v !== '' && v !== false && qs.set(k, String(v)));
  const res = await raw(`/api/assets?${qs}`);
  if (!res.ok) throw new ApiError(res.status, 'error', `assets ${res.status}`);
  const list = (await res.json()) as Record<string, unknown>[];
  return { items: list.map(mapAsset), total: Number(res.headers.get('x-total-count') ?? list.length) };
}

export async function fetchAssets(): Promise<PortalAsset[]> {
  return (await searchAssets({ limit: 200 })).items;
}

export async function createAsset(payload: AssetCreatePayload): Promise<PortalAsset> {
  const raw = await send<Record<string, unknown>>('POST', '/api/assets', {
    title: payload.title,
    description: payload.description,
    tags: payload.tags,
    type: payload.type ?? 'dataset',
    access: payload.access ?? 'private',
    config: payload.config,
  });
  return mapAsset(raw);
}

export async function fetchAsset(id: string): Promise<PortalAsset> {
  return mapAsset(await request<Record<string, unknown>>(`/api/assets/${id}`));
}

export async function updateAsset(id: string, payload: Partial<AssetCreatePayload>): Promise<PortalAsset> {
  return mapAsset(await send<Record<string, unknown>>('PATCH', `/api/assets/${id}`, payload));
}

export async function deleteAsset(id: string): Promise<void> {
  await send('DELETE', `/api/assets/${id}`);
}

export const setFavorite = (id: string, on: boolean) => send(on ? 'POST' : 'DELETE', `/api/assets/${id}/favorite`);

// ---- hosted features

export async function fetchFeatures(id: string): Promise<GeoJSON.FeatureCollection> {
  return request<GeoJSON.FeatureCollection>(`/api/assets/${id}/features`);
}

export async function replaceFeatures(id: string, fc: GeoJSON.FeatureCollection): Promise<{ count: number }> {
  return send('PUT', `/api/assets/${id}/features`, fc);
}

export const tileUrl = (id: string) => `/api/tiles/${id}/{z}/{x}/{y}.pbf`;

// ---- sharing & policies

export const listShares = (id: string) => request<AssetShare[]>(`/api/assets/${id}/shares`);
export const putShare = (id: string, s: { principal_type: 'user' | 'team'; principal_id: string; permission: string; expires_at?: string | null }) =>
  send('PUT', `/api/assets/${id}/shares`, s);
export const deleteShare = (id: string, type: string, pid: string) => send('DELETE', `/api/assets/${id}/shares/${type}/${pid}`);

export const listPolicies = (id: string) => request<AssetPolicy[]>(`/api/assets/${id}/policies`);
export const createPolicy = (id: string, name: string, rule: PolicyRule) => send<AssetPolicy>('POST', `/api/assets/${id}/policies`, { name, rule });
export const deletePolicy = (id: string, pid: string) => send('DELETE', `/api/assets/${id}/policies/${pid}`);

export interface EffectiveAccess {
  permission: PortalAsset['permission'];
  can_read?: boolean;
  can_write?: boolean;
  restricted?: boolean;
  fields?: string[] | null;
}
export const effectiveAccess = (id: string, asUser?: string) =>
  request<EffectiveAccess>(`/api/assets/${id}/access${asUser ? `?as_user=${asUser}` : ''}`);

// ---- files (object storage, presigned)

export async function uploadAssetFile(id: string, file: File, onProgress?: (pct: number) => void): Promise<void> {
  const contentType = file.type || 'application/octet-stream';
  const ticket = await send<{ upload_url: string; key: string }>('POST', `/api/assets/${id}/upload`, {
    filename: file.name,
    content_type: contentType,
    size: file.size,
  });
  await putWithProgress(ticket.upload_url, file, contentType, onProgress);
  await send('POST', `/api/assets/${id}/upload/complete`, { key: ticket.key, content_type: contentType, filename: file.name });
}

export function putWithProgress(url: string, body: Blob, contentType: string, onProgress?: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error('upload failed (network)'));
    xhr.send(body);
  });
}

export const downloadUrl = (id: string) => `/api/assets/${id}/download`;
