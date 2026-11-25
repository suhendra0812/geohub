import React from 'react';

/**
 * Keeps the map editor isolated from the portal shell so its existing
 * full-screen controls and viewport sizing remain unchanged.
 */
export function MapStudioLayout({ children }: { children: React.ReactNode }) {
  return <div className="map-studio-layout">{children}</div>;
}
