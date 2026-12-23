import '../lib/maplibre'
import '../styles/map-studio.css'
import '../styles/layer-panel.css'
import '../styles/map-layout.css'
import MapStudioApp from '../App'
import { MapStudioLayout } from '../layouts/MapStudioLayout'

export default function MapStudioRoute() {
  return (
    <MapStudioLayout>
      <MapStudioApp />
    </MapStudioLayout>
  )
}
