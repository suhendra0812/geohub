import '../lib/maplibre';
import '../styles/map-studio.css';
import MapStudioApp from '../App';
import { MapStudioLayout } from '../layouts/MapStudioLayout';

export default function MapStudioRoute() {
  return (
    <MapStudioLayout>
      <MapStudioApp />
    </MapStudioLayout>
  );
}
