// How much of the map the floating panels of Map Studio cover on a wide screen. The same numbers
// place the panels (as CSS variables) and pad the camera, so "zoom to" lands in the free part.

export const PANEL = { gap: 12, layers: 320, rail: 72, settings: 328, tableHead: 48 } as const

export interface Insets {
  top: number
  right: number
  bottom: number
  left: number
}

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 }

export function mapInsets(p: {
  layersOpen: boolean
  /** The settings bar on the right. */
  barOpen: boolean
  /** The panel beside the bar. */
  settingsOpen: boolean
  /** Height of the attribute table, or null when it is closed. */
  table: number | null
}): Insets {
  const { gap, layers, rail, settings } = PANEL
  return {
    top: 0,
    left: p.layersOpen ? gap + layers : 0,
    right: (p.barOpen ? gap + rail : 0) + (p.settingsOpen ? gap + settings : 0),
    bottom: p.table === null ? 0 : gap + p.table
  }
}

/** Padding around a fitted extent: what was asked for, or less when little of the map is free. */
export function fitPadding(wanted: number, width: number, height: number, i: Insets): number {
  const free = Math.min(width - i.left - i.right, height - i.top - i.bottom)
  return Math.max(0, Math.min(wanted, Math.floor(free / 4)))
}
