export type Role = 'admin' | 'publisher' | 'member' | 'viewer';

export interface UserProfile {
  id: string;
  name: string;
  username: string;
  email: string;
  avatar?: string;
  accessLevel: Role;
  organization: string;
  orgId?: string;
  /** Effective privileges, e.g. `content:create`, `share:public`, `users:admin`. */
  privileges?: string[];
  teams?: { id: string; name: string; role: 'member' | 'manager' }[];
  joinedAt: string;
  lastLogin: string;
}

export const can = (u: UserProfile | null | undefined, privilege: string): boolean =>
  !!u?.privileges?.includes(privilege);
