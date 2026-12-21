// Look of a hosted raster (a COG): how its pixels are coloured and the paint adjustments
// MapLibre applies afterwards. Rendering a single band with a color ramp is done by the COG
// protocol, driven by a `#color:` fragment on the source URL.

import type { LayerItem, RasterStyle } from '../types/map';

export const DEFAULT_RASTER_STYLE: Required<Omit<RasterStyle, 'min' | 'max' | 'ramp'>> = {
  render: 'default',
  continuous: true,
  reverse: false,
  brightnessMin: 0,
  brightnessMax: 1,
  contrast: 0,
  saturation: 0,
  hue: 0,
  resampling: 'linear'
};

/** Color ramps offered for a single band (all exist in the COG protocol). */
export const RASTER_RAMPS: { id: string; label: () => string }[] = [
  { id: 'BrewerGreys9', label: () => 'Grayscale' },
  { id: 'BrewerSpectral9', label: () => 'Spectral' },
  { id: 'BrewerRdYlGn9', label: () => 'RdYlGn' },
  { id: 'BrewerRdYlBu9', label: () => 'RdYlBu' },
  { id: 'BrewerRdBu9', label: () => 'RdBu' },
  { id: 'BrewerBrBG9', label: () => 'BrBG' },
  { id: 'BrewerYlGnBu9', label: () => 'YlGnBu' },
  { id: 'BrewerYlOrRd9', label: () => 'YlOrRd' },
  { id: 'BrewerBlues9', label: () => 'Blues' },
  { id: 'BrewerGreens9', label: () => 'Greens' },
  { id: 'BrewerOrRd9', label: () => 'OrRd' },
  { id: 'BrewerPurples9', label: () => 'Purples' },
  { id: 'CartoEarth', label: () => 'Earth' },
  { id: 'CartoTemps', label: () => 'Temps' },
  { id: 'CartoSunset', label: () => 'Sunset' },
  { id: 'CartoTealRose', label: () => 'TealRose' },
  { id: 'CartoGeyser', label: () => 'Geyser' }
];

/** Only a single-band raster can be drawn with a color ramp; imagery keeps its own colors. */
export function supportsRamp(layer: Pick<LayerItem, 'rasterInfo'>): boolean {
  return (layer.rasterInfo?.bands ?? 0) === 1;
}

/** The range and ramp a layer starts with: the first band's approximate range. */
export function rampDefaults(layer: Pick<LayerItem, 'rasterInfo'>): { ramp: string; min: number; max: number } {
  const info = layer.rasterInfo;
  const min = typeof info?.min === 'number' ? info.min : 0;
  const max = typeof info?.max === 'number' && info.max > min ? info.max : min + 255;
  return { ramp: 'BrewerSpectral9', min, max };
}

/** The effective style: stored values over the defaults. */
export function rasterStyleOf(layer: Pick<LayerItem, 'rasterStyle' | 'rasterInfo'>): Required<RasterStyle> {
  const d = rampDefaults(layer);
  const s = layer.rasterStyle ?? {};
  return { ...DEFAULT_RASTER_STYLE, ...d, ...s } as Required<RasterStyle>;
}

/**
 * The source URL of a hosted raster. With the default render the URL is what the layer was
 * added with (a numeric single band already carries a ramp); pseudocolor replaces the fragment.
 */
export function cogRenderUrl(layer: Pick<LayerItem, 'url' | 'rasterStyle' | 'rasterInfo'>): string {
  const base = (layer.url ?? '').split('#')[0];
  if (layer.rasterStyle?.render !== 'pseudocolor' || !supportsRamp(layer)) return layer.url ?? base;
  const s = rasterStyleOf(layer);
  return `${base}#color:${s.ramp},${s.min},${s.max},${s.continuous ? 'c' : ''}${s.reverse ? '-' : ''}`;
}

/** MapLibre raster paint properties for a layer. */
export function rasterPaint(layer: Pick<LayerItem, 'opacity' | 'rasterStyle' | 'rasterInfo'>): Record<string, unknown> {
  const s = rasterStyleOf(layer);
  return {
    'raster-opacity': layer.opacity,
    'raster-fade-duration': 0,
    'raster-brightness-min': s.brightnessMin,
    'raster-brightness-max': s.brightnessMax,
    'raster-contrast': s.contrast,
    'raster-saturation': s.saturation,
    'raster-hue-rotate': s.hue,
    'raster-resampling': s.resampling
  };
}
