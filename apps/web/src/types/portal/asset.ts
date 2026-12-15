export type AssetType = 'map' | 'dataset' | 'service' | 'tile' | 'file' | 'app' | 'form' | 'datasource' | 'raster';
export type Access = 'private' | 'org' | 'public';
export type Permission = 'none' | 'view' | 'edit' | 'manage';

export interface PortalAsset {
  id: string;
  title: string;
  description: string;
  type: AssetType;
  owner: string;
  ownerId?: string;
  /** Owner's folder (only known to the owner); null/undefined = root folder. */
  folderId?: string | null;
  created: string;
  modified: string;
  access: Access;
  tags: string[];
  thumbnail?: string;
  viewCount: number;
  favorited: boolean;
  shared: boolean;
  hasFile?: boolean;
  sizeBytes?: number;
  extent?: [number, number, number, number] | null;
  permission?: Permission;
  featureCount?: number | null;
  config?: Record<string, unknown>;
  /** For a table: parent datasets (of its relations) the caller can view. */
  relatedParents?: string[];
  /** Data source, to managers: names of the stored secrets (never values). */
  secretsSet?: string[];
}

export interface AssetShare {
  principal_type: 'user' | 'team';
  principal_id: string;
  principal_name: string | null;
  permission: Exclude<Permission, 'none'>;
  expires_at: string | null;
  created_at: string;
}

export type FilterOp = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'contains' | 'is_null';

export interface PolicyRule {
  principal:
    | { kind: 'any' }
    | { kind: 'authenticated' }
    | { kind: 'user'; id: string }
    | { kind: 'team'; id: string }
    | { kind: 'role'; role: 'viewer' | 'member' | 'publisher' | 'admin' };
  row_filter?: Record<string, unknown> | null;
  fields?: string[] | null;
  editable?: boolean;
}

export interface AssetPolicy {
  id: string;
  name: string;
  rule: PolicyRule;
  created_at: string;
}
