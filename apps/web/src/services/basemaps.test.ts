import { describe, expect, it } from 'vitest'
import { AUTO_BASEMAP_ID, basemapFor, DEFAULT_BASEMAP } from './basemaps'

describe('basemapFor', () => {
  it('follows the theme when automatic or not set', () => {
    expect(basemapFor(AUTO_BASEMAP_ID, true).id).toBe('ofm-dark')
    expect(basemapFor(AUTO_BASEMAP_ID, false).id).toBe('ofm-positron')
    expect(basemapFor(undefined, true).id).toBe('ofm-dark')
  })
  it('keeps a chosen basemap in both themes', () => {
    expect(basemapFor('esri-satellite', true).id).toBe('esri-satellite')
    expect(basemapFor('esri-satellite', false).id).toBe('esri-satellite')
  })
  it('falls back to the default for one that no longer exists', () => {
    expect(basemapFor('gone', true)).toBe(DEFAULT_BASEMAP)
  })
})
