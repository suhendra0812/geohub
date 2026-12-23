import type { DsResource } from '../services/api'

/** What was read of a data source so far: the items in each opened level, by the id of the level. */
export type DsLevels = Record<string, DsResource[]>
/** The top level has no id of its own. */
export const ROOT = ''

/** The levels above an item, from the top down, without the top level itself. */
export function pathTo(levels: DsLevels, id: string): DsResource[] {
  const path: DsResource[] = []
  for (let at = id; at !== ROOT;) {
    const parent = Object.keys(levels).find((k) => levels[k].some((r) => r.id === at))
    const item = parent === undefined ? undefined : levels[parent].find((r) => r.id === at)
    if (parent === undefined || !item || path.includes(item)) break
    path.unshift(item)
    at = parent
  }
  return path.slice(0, -1)
}

/** Items with the text in their name, in every level read so far. */
export function searchLevels(levels: DsLevels, text: string): DsResource[] {
  const q = text.trim().toLowerCase()
  const seen = new Set<string>()
  return Object.values(levels)
    .flat()
    .filter((r) => r.name.toLowerCase().includes(q) && !seen.has(r.id) && !!seen.add(r.id))
}

/** Folders and schemas a search still has to read. Not services: one request each is too many. */
export function unread(levels: DsLevels): DsResource[] {
  return Object.values(levels)
    .flat()
    .filter((r) => (r.kind === 'folder' || r.kind === 'schema') && r.has_children && !levels[r.id])
}
