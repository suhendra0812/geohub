import type { AppDefinition } from '../../types/portal';

export const PORTAL_APPS: AppDefinition[] = [
  { id: 'map-studio', name: 'Map Studio', description: 'Buat dan analisis peta interaktif dengan layer GIS', icon: '🗺️', route: '/apps/map-studio', color: '#0284c7', category: 'mapping', available: true },
  { id: 'field', name: 'GeoHub Field', description: 'Pengumpulan data lapangan offline (PWA)', icon: '📱', route: '/field', color: '#059669', category: 'mapping', available: true },
  { id: 'insight-board', name: 'Insight Board', description: 'Visualisasi data geospasial dalam bentuk dashboard', icon: '📊', route: '/apps/insight-board', color: '#7c3aed', category: 'analytics', available: true },
];
