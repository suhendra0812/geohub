export interface OrgMember {
  id: string;
  name: string;
  username: string;
  email: string;
  accessLevel: 'admin' | 'publisher' | 'member' | 'viewer';
  status: 'active' | 'disabled' | 'locked' | 'invited';
  mfaEnabled?: boolean;
  lastLogin: string;
  joinedAt: string;
  privilegesGranted?: string[];
  privilegesRevoked?: string[];
  assetCount?: number;
}
