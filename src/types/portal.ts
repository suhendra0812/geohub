// Portal-specific types for GeoHub

export interface UserProfile {
  id: string;
  name: string;
  username: string;
  email: string;
  avatar?: string;
  accessLevel: 'admin' | 'publisher' | 'member' | 'viewer';
  organization: string;
  joinedAt: string;
  lastLogin: string;
}

export interface PortalAsset {
  id: string;
  title: string;
  description: string;
  type: 'map' | 'layer' | 'dataset' | 'application' | 'document' | 'tile';
  owner: string;
  created: string;
  modified: string;
  access: 'private' | 'org' | 'public';
  tags: string[];
  thumbnail?: string;
  viewCount: number;
  favorited: boolean;
  shared: boolean;
  config?: Record<string, unknown>;
}

export interface PortalTeam {
  id: string;
  name: string;
  description: string;
  memberCount: number;
  assetCount: number;
  access: 'private' | 'org' | 'public';
  thumbnail?: string;
  owner: string;
  created: string;
  tags: string[];
  joined: boolean;
}

export interface OrgMember {
  id: string;
  name: string;
  username: string;
  email: string;
  accessLevel: 'admin' | 'publisher' | 'member' | 'viewer';
  status: 'active' | 'disabled' | 'invited';
  lastLogin: string;
  joinedAt: string;
}

export interface AppDefinition {
  id: string;
  name: string;
  description: string;
  icon: string;
  route: string;
  color: string;
  category: 'mapping' | 'analytics' | 'admin';
  available: boolean;
}

export interface ActivityItem {
  id: string;
  user: string;
  action: string;
  target: string;
  targetType: 'map' | 'layer' | 'team' | 'asset';
  timestamp: string;
}
