import type { ActivityItem } from '../../types/portal';
import { getJson, send } from './http';
import { searchAssets } from './assets';

export interface Dashboard {
  id: string;
  title: string;
  description: string;
  owner: string;
  updated: string;
  widgets: number;
}

export interface NotificationItem {
  id: string;
  message: string;
  link: string | null;
  read: boolean;
  created_at: string;
}

export interface NotificationsPayload {
  count: number;
  items: NotificationItem[];
}

const ACTION_LABELS: Record<string, string> = {
  'asset.created': 'created',
  'asset.updated': 'updated',
  'asset.shared': 'shared',
  'asset.file_uploaded': 'uploaded',
  'features.replaced': 'edited',
  'features.synced': 'synced',
};

function mapActivity(a: Record<string, unknown>): ActivityItem {
  const action = String(a.action);
  return {
    id: String(a.id),
    user: String(a.user),
    action: ACTION_LABELS[action] ?? action,
    target: String(a.target ?? ''),
    targetType: (a.target_type as ActivityItem['targetType']) ?? 'asset',
    timestamp: String(a.timestamp),
  };
}

export async function fetchActivity(): Promise<ActivityItem[]> {
  const list = (await getJson('/api/activity')) as Record<string, unknown>[];
  return list.map(mapActivity);
}

/** Insight boards are `app` assets with `config.kind === 'insight-board'`. */
export async function fetchDashboards(): Promise<Dashboard[]> {
  const { items } = await searchAssets({ type: 'app', limit: 100 });
  return items
    .filter((a) => (a.config?.kind ?? 'insight-board') === 'insight-board')
    .map((a) => ({
      id: a.id,
      title: a.title,
      description: a.description,
      owner: a.owner,
      updated: a.modified,
      widgets: Array.isArray(a.config?.widgets) ? (a.config!.widgets as unknown[]).length : 0,
    }));
}

export async function fetchNotifications(): Promise<NotificationsPayload> {
  const items = (await getJson('/api/notifications')) as NotificationItem[];
  return { count: items.filter((i) => !i.read).length, items };
}

export const markNotificationsRead = () => send('POST', '/api/notifications/read');
