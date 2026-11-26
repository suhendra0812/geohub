// App Builder — document model. An app is an `app` asset whose `config` holds
// an AppConfig: a 12-column grid layout (desktop) plus an optional phone layout,
// and a map of widget configs keyed by the layout item id.
import type { LayoutItem } from 'react-grid-layout';

export const APP_KIND = 'app-builder';

export type WidgetType =
  // map
  | 'map'
  | 'legend'
  | 'layers'
  | 'basemap'
  | 'search'
  | 'bookmarks'
  | 'coordinates'
  // data
  | 'table'
  | 'details'
  | 'list'
  | 'filter'
  | 'editor'
  | 'export'
  // charts & indicators
  | 'chart'
  | 'kpi'
  | 'gauge'
  // content
  | 'text'
  | 'image'
  | 'embed'
  | 'button'
  | 'divider';

export type Agg = 'count' | 'sum' | 'avg' | 'min' | 'max' | 'distinct';

/** Free-form per-widget properties; each widget documents and defaults its own keys. */
export type WidgetProps = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface WidgetConfig {
  id: string;
  type: WidgetType;
  title: string;
  showTitle: boolean;
  /** Visual frame: card (default), plain (no border/background) or accent (tinted). */
  frame?: 'card' | 'plain' | 'accent';
  props: WidgetProps;
}

export type GridLayout = LayoutItem[];

export interface AppConfig {
  kind: typeof APP_KIND;
  version: 1;
  template: string;
  header: { show: boolean; title: string; subtitle: string; logoUrl?: string };
  theme: { mode: 'auto' | 'light' | 'dark'; density: 'comfortable' | 'compact' };
  grid: { rowHeight: number; gap: number; maxWidth: number | null };
  layouts: { lg: GridLayout; sm?: GridLayout };
  widgets: Record<string, WidgetConfig>;
}

export const COLS = { lg: 12, sm: 4 } as const;
export const BREAKPOINTS = { lg: 760, sm: 0 } as const;

export function isAppConfig(v: unknown): v is AppConfig {
  return !!v && typeof v === 'object' && (v as AppConfig).kind === APP_KIND && !!(v as AppConfig).layouts;
}

export const newId = (prefix = 'w') => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Derive a single-column phone layout from the desktop layout (reading order). */
export function deriveSmall(lg: GridLayout): GridLayout {
  const sorted = [...lg].sort((a, b) => a.y - b.y || a.x - b.x);
  let y = 0;
  return sorted.map((it) => {
    const h = Math.min(it.h, 11);
    const out = { i: it.i, x: 0, y, w: COLS.sm, h };
    y += h;
    return out;
  });
}

/** Keep the phone layout in sync with added/removed widgets. */
export function reconcileSmall(lg: GridLayout, sm: GridLayout | undefined): GridLayout {
  if (!sm) return deriveSmall(lg);
  const ids = new Set(lg.map((l) => l.i));
  const kept = sm.filter((l) => ids.has(l.i));
  const have = new Set(kept.map((l) => l.i));
  let y = kept.reduce((m, l) => Math.max(m, l.y + l.h), 0);
  for (const it of [...lg].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (have.has(it.i)) continue;
    const h = Math.min(it.h, 11);
    kept.push({ i: it.i, x: 0, y, w: COLS.sm, h });
    y += h;
  }
  return kept;
}
