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
