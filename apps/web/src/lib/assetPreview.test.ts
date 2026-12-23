import { describe, expect, it } from 'vitest'
import type { AssetType } from '../types/portal'
import { previewKind } from './assetPreview'

describe('previewKind', () => {
  it('draws the features of a dataset, but not of a table', () => {
    expect(previewKind({ type: 'dataset', config: { geometry_type: 'Point' } })).toBe('features')
    expect(previewKind({ type: 'dataset', config: { geometry_type: 'none' } })).toBeNull()
  })
  it('draws a raster once it is processed', () => {
    expect(previewKind({ type: 'raster', config: { raster: { status: 'ready' } } })).toBe('raster')
    expect(previewKind({ type: 'raster', config: { raster: { status: 'processing' } } })).toBeNull()
    expect(previewKind({ type: 'raster', config: {} })).toBeNull()
  })
  it('has none for other assets', () => {
    for (const type of [
      'map',
      'app',
      'service',
      'tile',
      'file',
      'datasource',
      'field'
    ] as AssetType[])
      expect(previewKind({ type, config: {} })).toBeNull()
  })
})
