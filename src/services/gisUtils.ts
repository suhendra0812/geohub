// GIS Math & Utility Functions

/**
 * Calculates the Haversine distance between two coordinates in kilometers.
 */
export function haversineDistance(
  [lon1, lat1]: [number, number],
  [lon2, lat2]: [number, number]
): number {
  const R = 6371; // Earth's radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Calculates total length of a coordinate line path in km.
 */
export function calculatePathDistance(coords: [number, number][]): number {
  if (coords.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    total += haversineDistance(coords[i], coords[i + 1]);
  }
  return total;
}

/**
 * Calculates spherical polygon area in square kilometers.
 */
export function calculatePolygonArea(coords: [number, number][]): number {
  if (coords.length < 3) return 0;
  const radius = 6378137; // meters
  let total = 0;
  const len = coords.length;

  for (let i = 0; i < len; i++) {
    const lower = coords[i];
    const middle = coords[(i + 1) % len];
    const upper = coords[(i + 2) % len];

    const lowRad = (lower[0] * Math.PI) / 180;
    const midRad = (middle[0] * Math.PI) / 180;
    const upRad = (upper[0] * Math.PI) / 180;

    const midLatRad = (middle[1] * Math.PI) / 180;

    total += (upRad - lowRad) * Math.sin(midLatRad);
  }

  const areaSqM = Math.abs((total * radius * radius) / 2);
  return areaSqM / 1_000_000; // convert to sq km
}

/**
 * Calculates the bounding box [minX, minY, maxX, maxY] of a GeoJSON FeatureCollection.
 */
export function getGeoJsonBounds(data: GeoJSON.FeatureCollection): [number, number, number, number] | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let hasCoords = false;

  function traverse(coords: any) {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      const [x, y] = coords;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      hasCoords = true;
    } else {
      coords.forEach(traverse);
    }
  }

  data.features.forEach((feature) => {
    if (feature.geometry && 'coordinates' in feature.geometry) {
      traverse((feature.geometry as any).coordinates);
    }
  });

  return hasCoords ? [minX, minY, maxX, maxY] : null;
}

/**
 * Downloads a JavaScript object or string as a file.
 */
export function downloadJsonFile(data: any, filename: string) {
  const jsonStr = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
