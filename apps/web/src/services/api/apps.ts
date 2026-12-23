import type { AppDefinition } from '../../types/portal'
import { tx } from '../../i18n'

// Icon and colour come from `id`: APP_ICONS and appColor in components/ui.
export const PORTAL_APPS: AppDefinition[] = [
  {
    id: 'map-studio',
    name: 'Map Studio',
    get description() {
      return tx(
        'Buat dan analisis peta interaktif dengan layer GIS',
        'Create and analyze interactive maps with GIS layers'
      )
    },
    route: '/apps/map-studio',
    category: 'mapping',
    available: true
  },
  {
    id: 'field',
    name: 'GeoHub Field',
    get description() {
      return tx('Pengumpulan data lapangan offline (PWA)', 'Offline field data collection (PWA)')
    },
    route: '/field',
    category: 'mapping',
    available: true
  },
  {
    id: 'app-builder',
    name: 'App Builder',
    get description() {
      return tx(
        'Rakit aplikasi web dan dashboard dari widget peta, data, dan grafik',
        'Build web apps and dashboards from map, data and chart widgets'
      )
    },
    route: '/apps/app-builder',
    category: 'analytics',
    available: true
  }
]
