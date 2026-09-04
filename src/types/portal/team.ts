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
