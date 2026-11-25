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
