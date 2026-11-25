export interface AppDefinition {
  id: string;
  name: string;
  description: string;
  route: string;
  category: 'mapping' | 'analytics' | 'admin';
  available: boolean;
}
