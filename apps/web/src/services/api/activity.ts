import type { ActivityItem } from '../../types/portal';
import { getJson } from './http';

export interface Dashboard {
  id: string;
  title: string;
  description: string;
  owner: string;
  updated: string;
  widgets: number;
}

export interface NotificationsPayload {
  count: number;
  items: { id: string; message: string; read: boolean }[];
}

function mapActivity(a: Record<string, unknown>): ActivityItem {
  return {
    id: String(a.id),
    user: String(a.user),
    action: String(a.action),
    target: String(a.target ?? ''),
    targetType: (a.target_type as ActivityItem['targetType']) ?? 'asset',
    timestamp: String(a.timestamp),
  };
}

export async function fetchActivity(): Promise<ActivityItem[]> {
  const list = (await getJson('/api/activity')) as Record<string, unknown>[];
  return list.map(mapActivity);
}

function mapDashboard(d: Record<string, unknown>): Dashboard {
  return {
    id: String(d.id),
    title: String(d.title),
    description: String(d.description ?? ''),
    owner: String(d.owner ?? ''),
    updated: String(d.updated ?? ''),
    widgets: Number(d.widgets ?? 0),
  };
}

export async function fetchDashboards(): Promise<Dashboard[]> {
  const list = (await getJson('/api/dashboards')) as Record<string, unknown>[];
  return list.map(mapDashboard);
}

export async function fetchNotifications(): Promise<NotificationsPayload> {
  const raw = (await getJson('/api/notifications')) as { count?: number; items?: unknown[] };
  return {
    count: Number(raw.count ?? 0),
    items: Array.isArray(raw.items)
      ? raw.items.map((i) => i as { id: string; message: string; read: boolean })
      : [],
  };
}
