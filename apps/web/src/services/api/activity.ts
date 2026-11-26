import type { ActivityItem } from '../../types/portal';
import { getJson, send } from './http';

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

export async function fetchNotifications(): Promise<NotificationsPayload> {
  const items = (await getJson('/api/notifications')) as NotificationItem[];
  return { count: items.filter((i) => !i.read).length, items };
}

export const markNotificationsRead = () => send('POST', '/api/notifications/read');
