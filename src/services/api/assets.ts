import type { PortalAsset } from '../../types/portal';
import { request, getJson } from './http';

export interface AssetCreatePayload {
  title: string;
  description?: string;
  tags?: string[];
  type?: PortalAsset['type'];
  access?: PortalAsset['access'];
  config?: Record<string, unknown>;
}

function mapAsset(a: Record<string, unknown>): PortalAsset {
  const tags = Array.isArray(a.tags) ? (a.tags as string[]) : [];
  return {
    id: String(a.id),
    title: String(a.title),
    description: String(a.description ?? ''),
    type: (a.type as PortalAsset['type']) ?? 'layer',
    owner: String(a.owner ?? 'unknown'),
    created: String(a.created ?? new Date().toISOString()),
    modified: String(a.modified ?? new Date().toISOString()),
    access: (a.access as PortalAsset['access']) ?? 'private',
    tags,
    viewCount: Number(a.view_count ?? 0),
    favorited: Boolean(a.favorited),
    shared: Boolean(a.shared),
    config: (a.config && typeof a.config === 'object' ? a.config : undefined) as Record<string, unknown> | undefined,
  };
}

export async function fetchAssets(): Promise<PortalAsset[]> {
  const list = (await getJson('/api/assets')) as Record<string, unknown>[];
  return list.map(mapAsset);
}

export async function createAsset(payload: AssetCreatePayload): Promise<PortalAsset> {
  const raw = await request<Record<string, unknown>>('/api/assets', {
    method: 'POST',
    body: JSON.stringify({
      title: payload.title,
      description: payload.description,
      tags: payload.tags,
      asset_type: payload.type ?? 'dataset',
      access: payload.access ?? 'private',
      config: payload.config,
    }),
  });
  return mapAsset(raw);
}

export async function fetchAsset(id: string): Promise<PortalAsset> {
  const raw = await request<Record<string, unknown>>(`/api/assets/${id}`);
  return mapAsset(raw);
}

export async function updateAsset(id: string, payload: AssetCreatePayload): Promise<PortalAsset> {
  const raw = await request<Record<string, unknown>>(`/api/assets/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return mapAsset(raw);
}

export async function deleteAsset(id: string): Promise<void> {
  await request<{ deleted: boolean }>(`/api/assets/${id}`, { method: 'DELETE' });
}
