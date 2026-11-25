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
