import type { AppDefinition } from '../../types/portal';

// Icons are resolved from `id` (components/ui APP_ICONS) — monochrome by design.
export const PORTAL_APPS: AppDefinition[] = [
  { id: 'map-studio', name: 'Map Studio', description: 'Buat dan analisis peta interaktif dengan layer GIS', route: '/apps/map-studio', category: 'mapping', available: true },
  { id: 'field', name: 'GeoHub Field', description: 'Pengumpulan data lapangan offline (PWA)', route: '/field', category: 'mapping', available: true },
  { id: 'app-builder', name: 'App Builder', description: 'Rakit aplikasi web dan dashboard dari widget peta, data, dan grafik', route: '/apps/app-builder', category: 'analytics', available: true },
];
