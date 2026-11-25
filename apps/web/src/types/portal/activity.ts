export interface ActivityItem {
  id: string;
  user: string;
  action: string;
  target: string;
  targetType: 'map' | 'layer' | 'team' | 'asset';
  timestamp: string;
}
