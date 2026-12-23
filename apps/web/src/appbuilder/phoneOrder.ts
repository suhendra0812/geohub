import { COLS, type GridLayout } from './types'

/** The widgets of a phone layout from top to bottom, or null when some stand side by side. */
export function phoneOrder(sm: GridLayout): string[] | null {
  if (sm.some((l) => l.x !== 0 || l.w !== COLS.sm)) return null
  return [...sm].sort((a, b) => a.y - b.y).map((l) => l.i)
}

/** Moves a widget one place up (-1) or down (1) in a phone layout of one column. */
export function movePhone(sm: GridLayout, id: string, by: -1 | 1): GridLayout {
  const order = phoneOrder(sm)
  const from = order?.indexOf(id) ?? -1
  const to = from + by
  if (!order || from < 0 || to < 0 || to >= order.length) return sm
  ;[order[from], order[to]] = [order[to], order[from]]
  let y = 0
  return order.map((i) => {
    const item = { ...sm.find((l) => l.i === i)!, y }
    y += item.h
    return item
  })
}
