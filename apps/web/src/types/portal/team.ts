export interface PortalTeam {
  id: string;
  name: string;
  description: string;
  memberCount: number;
  assetCount: number;
  access: 'private' | 'org' | 'public';
  open?: boolean;
  thumbnail?: string;
  owner: string;
  created: string;
  tags: string[];
  joined: boolean;
  myRole?: 'member' | 'manager' | null;
}
