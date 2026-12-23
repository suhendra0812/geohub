import { describe, expect, it } from 'vitest'
import type { DsResource } from '../services/api'
import { pathTo, searchLevels, unread, type DsLevels } from './dsLevels'

const item = (id: string, kind: string, name = id): DsResource => ({
  id,
  name,
  kind,
  selectable: kind === 'layer',
  has_children: kind !== 'layer',
  geometry_type: null
})
const levels: DsLevels = {
  '': [item('Land', 'folder'), item('Water', 'folder'), item('Roads/MapServer', 'service')],
  Land: [item('Land/Plots', 'service', 'Plots')],
  'Land/Plots': [item('Land/Plots/0', 'layer', 'Plot borders')]
}

describe('data source levels', () => {
  it('gives the levels above an item', () => {
    expect(pathTo(levels, 'Land/Plots/0').map((r) => r.id)).toEqual(['Land', 'Land/Plots'])
    expect(pathTo(levels, 'Land')).toEqual([])
    expect(pathTo(levels, 'nowhere')).toEqual([])
  })
  it('searches every level', () => {
    expect(searchLevels(levels, ' plot ').map((r) => r.id)).toEqual(['Land/Plots', 'Land/Plots/0'])
  })
  it('leaves services out of what a search still reads', () => {
    expect(unread(levels).map((r) => r.id)).toEqual(['Water'])
  })
})
