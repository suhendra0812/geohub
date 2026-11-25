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
