import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BASEMAPS } from '../services/basemaps'
import {
  BASEMAP_SCHEME,
  MAX_BYTES,
  basemapAreas,
  basemapJob,
  downloadBasemap,
  estimate,
  offlineBasemapOf,
  readBasemap,
  removeBasemap,
  resumeBasemap,
  stopBasemap,
  type Box
} from './basemap'

const HOST = 'https://tiles.openfreemap.org'
const liberty = BASEMAPS.find((b) => b.id === 'ofm-liberty')!
const near = (h: number): Box => [107.17 - h, -6.3 - h, 107.17 + h, -6.3 + h]
const small = near(0.01)

let version: number
let log: string[]
let parallel: number
let most: number
let before: (url: string) => void | Promise<void>
let tileSize: number

beforeEach(async () => {
  for (const id of Object.keys(await basemapAreas())) await removeBasemap(id)
  Object.assign(navigator, { onLine: true })
  version = 1
  log = []
  parallel = most = 0
  before = () => {}
  tileSize = 100
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    most = Math.max(most, ++parallel)
    try {
      await new Promise((resolve) => setTimeout(resolve))
      init?.signal?.throwIfAborted()
      await before(url)
      log.push(url)
      if (url.endsWith('/styles/liberty'))
        return Response.json({
          version: 8,
          glyphs: `${HOST}/fonts/{fontstack}/{range}.pbf`,
          sprite: `${HOST}/sprites/ofm`,
          sources: {
            relief: { type: 'raster', maxzoom: 2, tiles: [`${HOST}/relief/{z}/{x}/{y}.png`] },
            streets: { type: 'vector', url: `${HOST}/planet` }
          },
          layers: [
            { id: 'a', type: 'symbol', source: 'streets', layout: { 'text-font': ['Noto Italic'] } }
          ]
        })
      if (url.endsWith('/planet'))
        return Response.json({
          tiles: [`${HOST}/planet/v${version}/{z}/{x}/{y}.pbf`],
          maxzoom: 14,
          attribution: '© OSM'
        })
      if (url.endsWith('.json')) return Response.json({ from: url })
      return new Response(url, { headers: { 'content-length': `${tileSize}` } })
    } finally {
      parallel--
    }
  })
})
const read = async (url: string, type = 'arrayBuffer') => (await readBasemap({ url, type })).data
const text = async (url: string) => new TextDecoder().decode((await read(url)) as ArrayBuffer)
/** The address MapLibre asks for, from the stored style. */
const at = (template: string, z: number, x: number, y: number) =>
  template.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`)

describe('estimate', () => {
  it('counts the tiles of an area and refuses what one download may not hold', () => {
    const work = estimate(near(0.045)) // 10 km
    expect(work.tiles).toBeGreaterThan(40)
    expect(work.tiles).toBeLessThan(80)
    expect(work.tooLarge).toBe(false)
    expect(estimate(near(1)).tooLarge).toBe(true)
  })
})

describe('offlineBasemapOf', () => {
  it('stands in for basemaps that may not be downloaded', () => {
    const of = (id: string) => offlineBasemapOf(BASEMAPS.find((b) => b.id === id)!)?.id
    expect(of('ofm-dark')).toBe('ofm-dark')
    for (const id of ['osm-standard', 'esri-satellite', 'opentopomap'])
      expect(of(id)).toBe('ofm-liberty')
    expect(of('offline-grid')).toBeUndefined()
  })
})

describe('downloading', () => {
  it('makes everything the style needs readable without a connection', async () => {
    expect(await downloadBasemap('A', liberty, small)).toBe(true)
    expect(basemapJob()).toBeNull()
    expect(most).toBeLessThanOrEqual(4)
    const { ready, partial } = (await basemapAreas()).A
    expect(partial).toBeUndefined()
    expect(ready!.bytes).toBeGreaterThan(0)
    Object.assign(navigator, { onLine: false })
    const { sources, sprite, glyphs } = ready!.style as unknown as {
      sources: Record<string, { tiles: string[]; attribution?: string }>
      sprite: string
      glyphs: string
    }
    expect(sources.streets.attribution).toBe('© OSM')
    expect(await text(at(sources.streets.tiles[0], 0, 0, 0))).toBe(`${HOST}/planet/v1/0/0/0.pbf`)
    expect(await text(at(sources.streets.tiles[0], 14, 13069, 8479))).toContain('/14/13069/8479')
    expect(await text(at(sources.relief.tiles[0], 0, 0, 0))).toBe(`${HOST}/relief/0/0/0.png`)
    expect(await read(`${sprite}@2x.json`, 'json')).toEqual({ from: `${HOST}/sprites/ofm@2x.json` })
    for (const font of ['Noto Italic', 'Noto Sans Bold'])
      expect(await text(glyphs.replace('{fontstack}', font).replace('{range}', '0-255'))).toContain(
        font
      )
  })

  it('goes on where it was cut off, also when the tiles have moved', async () => {
    let n = 0
    before = () => {
      if (++n > 20) throw new TypeError('network')
    }
    await expect(downloadBasemap('A', liberty, small)).rejects.toThrow('network')
    const { partial, ready } = (await basemapAreas()).A
    expect(ready).toBeUndefined()
    const got = new Set(log)
    before = () => {}
    log = []
    version = 2
    await resumeBasemap(partial!)
    expect(log.filter((u) => got.has(u) && !u.endsWith('/planet'))).toEqual([])
    expect(log.some((u) => u.includes('/v2/'))).toBe(true)
    expect(log.some((u) => u.includes('/v1/'))).toBe(false)
    expect((await basemapAreas()).A).toMatchObject({ ready: { id: partial!.id } })
  }, 10_000)

  it('keeps the old area until the new one is complete', async () => {
    await downloadBasemap('A', liberty, small)
    const old = (await basemapAreas()).A.ready!
    before = (url) => {
      if (url.includes('/planet/')) void stopBasemap('A')
    }
    expect(await downloadBasemap('A', liberty, near(0.02))).toBe(false)
    expect((await basemapAreas()).A.ready!.id).toBe(old.id)
    before = () => {}
    await downloadBasemap('A', liberty, near(0.02))
    const { ready, partial } = (await basemapAreas()).A
    expect(ready!.id).not.toBe(old.id)
    expect(partial).toBeUndefined()
    Object.assign(navigator, { onLine: false })
    await expect(
      read(`${BASEMAP_SCHEME}://${old.id}/${HOST}/planet#0/0/0`) // its files are gone too
    ).rejects.toThrow()
  })

  it('stops at the size one download may have, and leaves nothing behind', async () => {
    tileSize = MAX_BYTES / 10
    await expect(downloadBasemap('A', liberty, small)).rejects.toThrow('50 MB')
    expect(await basemapAreas()).toEqual({})
  })

  it('finds out early that an area is too much', async () => {
    tileSize = 200_000 // a dense city
    const area = near(0.2)
    expect(estimate(area).tooLarge).toBe(false)
    await expect(downloadBasemap('A', liberty, area)).rejects.toThrow('50 MB')
    expect(log.length).toBeLessThan(110)
    expect(await basemapAreas()).toEqual({})
  })

  it('removes one map without touching another', async () => {
    await downloadBasemap('A', liberty, small)
    await downloadBasemap('B', liberty, small)
    await removeBasemap('A')
    const areas = await basemapAreas()
    expect(Object.keys(areas)).toEqual(['B'])
    Object.assign(navigator, { onLine: false })
    expect(await text(`${BASEMAP_SCHEME}://${areas.B.ready!.id}/${HOST}/planet#0/0/0`)).toBeTruthy()
  })
})

describe('outside the area', () => {
  it('uses the internet when there is one', async () => {
    await downloadBasemap('A', liberty, small)
    const id = (await basemapAreas()).A.ready!.id
    const url = `${BASEMAP_SCHEME}://${id}/${HOST}/planet#14/1/1`
    version = 3
    expect(await text(url)).toBe(`${HOST}/planet/v3/14/1/1.pbf`)
    Object.assign(navigator, { onLine: false })
    await expect(read(url)).rejects.toThrow('not downloaded')
    const letters = `${BASEMAP_SCHEME}://${id}/${HOST}/fonts/Noto Italic/1024-1279.pbf`
    expect(((await read(letters)) as ArrayBuffer).byteLength).toBe(0)
  })
})
