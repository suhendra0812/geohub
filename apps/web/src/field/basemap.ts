// Basemaps for offline use: the tiles of one area per map, downloaded on request.
//
// Only OpenFreeMap allows this. Its terms set the limits below, per download that a person
// starts (https://openfreemap.org/tos/). OpenStreetMap's own tile server forbids it.
//
// Kept in a database of its own: tiles are large and can be downloaded again, so they must
// never stand in the way of the one with the officer's work.
import type { SourceSpecification, StyleSpecification } from 'maplibre-gl'
import { BASEMAPS } from '../services/basemaps'
import type { BasemapOption } from '../types/map'
import { tx } from '../i18n'
import { finished } from './db'
import { newId } from './sync'

export type Box = [west: number, south: number, east: number, north: number]

const HOST = 'https://tiles.openfreemap.org/'
export const MAX_TILES = 3000
export const MAX_BYTES = 50_000_000
const PARALLEL = 4
/** Below this zoom an area has a tile or two per zoom, wherever it is. */
const LOCAL_ZOOM = 6
/** Tiles of the area itself after which its size can be told. */
const SAMPLE = 60
/** The first part of the URLs of a downloaded style: `<scheme>://<area id>/<where it came from>`. */
export const BASEMAP_SCHEME = 'geohub-basemap'

/** What a source of the style gives. `key` names its tiles, whatever the version of the data. */
interface TileSource {
  key: string
  /** The TileJSON that says where the tiles are; without it `key` is their address. */
  tileJson?: string
  minzoom: number
  maxzoom: number
}

export interface BasemapArea {
  id: string
  deploymentId: string
  /** The basemap that was downloaded, which may stand in for the one of the map. */
  basemapId: string
  box: Box
  style: StyleSpecification
  sources: TileSource[]
  /** Fonts and symbols. */
  extras: string[]
  /** Received so far, compressed. */
  bytes: number
  status: 'partial' | 'ready'
  at: string
}

/** The areas of one map: the one in use, and a download that was cut off. */
export interface BasemapAreas {
  ready?: BasemapArea
  partial?: BasemapArea
}

const canDownload = (b: BasemapOption) =>
  typeof b.styleSpec === 'string' && (b.styleSpec as string).startsWith(HOST)

/** What to download for a map: its own basemap, or one that stands in. Null for a plain background. */
export function offlineBasemapOf(basemap: BasemapOption): BasemapOption | null {
  if (canDownload(basemap)) return basemap
  return basemap.id === 'offline-grid' ? null : BASEMAPS.find(canDownload)!
}

// ---- tiles of an area

function tileRange([w, s, e, n]: Box, z: number) {
  const size = 2 ** z
  const clamp = (v: number) => Math.min(size - 1, Math.max(0, Math.floor(v)))
  const x = (lon: number) => clamp(((lon + 180) / 360) * size)
  const y = (lat: number) => {
    const rad = (Math.min(85.05, Math.max(-85.05, lat)) * Math.PI) / 180
    return clamp(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * size)
  }
  return { x0: x(w), x1: x(e), y0: y(n), y1: y(s) }
}

function countTiles(box: Box, minzoom: number, maxzoom: number): number {
  let n = 0
  for (let z = minzoom; z <= maxzoom; z++) {
    const r = tileRange(box, z)
    n += (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1)
  }
  return n
}

const tileKey = (s: TileSource, z: number, x: number, y: number) =>
  s.tileJson
    ? `${s.key}#${z}/${x}/${y}`
    : s.key.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`)

function* tileKeys(area: BasemapArea, from: number, to: number): Generator<string> {
  for (const s of area.sources)
    for (let z = Math.max(s.minzoom, from); z <= Math.min(s.maxzoom, to); z++) {
      const r = tileRange(area.box, z)
      for (let x = r.x0; x <= r.x1; x++)
        for (let y = r.y0; y <= r.y1; y++) yield tileKey(s, z, x, y)
    }
}

/**
 * Before anything is downloaded. Tiles were measured around Cikarang; those of a village are half
 * as large, and those of Jakarta three times: `fill` finds out early when an area is too much.
 */
export function estimate(box: Box): { tiles: number; bytes: number; tooLarge: boolean } {
  // Every OpenFreeMap style: streets to zoom 14, and some also a shaded relief to zoom 6.
  const streets = countTiles(box, 0, 14)
  const tiles = streets + countTiles(box, 0, 6)
  // Fonts, symbols, relief and the tiles of the wide world come with every area.
  const bytes = 3_000_000 + countTiles(box, LOCAL_ZOOM, 14) * 60_000
  return { tiles, bytes, tooLarge: tiles > MAX_TILES || bytes > MAX_BYTES }
}

// ---- storage

let opened: Promise<IDBDatabase> | null = null
function open(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('geohub-field-basemaps', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('areas', { keyPath: 'id' })
      // Key: `<area id>|<name>`, so an area is one range of keys.
      req.result.createObjectStore('files')
    }
    req.onsuccess = () => {
      req.result.onversionchange = () => {
        req.result.close()
        opened = null
      }
      resolve(req.result)
    }
    req.onerror = () => reject(req.error)
  })
  opened.catch(() => (opened = null))
  return opened
}

async function read<T>(name: string, job: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const req = job((await open()).transaction(name).objectStore(name))
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as T)
    req.onerror = () => reject(req.error)
  })
}

async function write(job: (areas: IDBObjectStore, files: IDBObjectStore) => void): Promise<void> {
  const t = (await open()).transaction(['areas', 'files'], 'readwrite')
  job(t.objectStore('areas'), t.objectStore('files'))
  await finished(t)
}

const filesOf = (id: string) => IDBKeyRange.bound(`${id}|`, `${id}|\uffff`)
const saveArea = (area: BasemapArea) => write((areas) => areas.put(area))
const dropArea = (id: string) =>
  write((areas, files) => {
    areas.delete(id)
    files.delete(filesOf(id))
  })

/** The areas on this device, by map. */
export async function basemapAreas(): Promise<Record<string, BasemapAreas>> {
  const out: Record<string, BasemapAreas> = {}
  for (const a of await read<BasemapArea[]>('areas', (s) => s.getAll()))
    out[a.deploymentId] = { ...out[a.deploymentId], [a.status]: a }
  return out
}

// ---- downloading

export interface BasemapJob {
  deploymentId: string
  done: number
  /** 0 while the style is being read. */
  total: number
}
let job: BasemapJob | null = null
let abort: AbortController | null = null
let running: Promise<void> | null = null
const listeners = new Set<() => void>()
function setJob(next: BasemapJob | null) {
  job = next
  listeners.forEach((l) => l())
}
/** The running download, if any. One at a time: the limit on parallel requests is for all. */
export const basemapJob = () => job
export function onBasemapJob(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** `no-store` also tells the service worker to keep its hands off; see `vite.config.ts`. */
async function get(url: string, signal?: AbortSignal): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { signal, cache: 'no-store' })
      if (res.status < 500) return res
      if (attempt) throw new Error(`HTTP ${res.status}`)
    } catch (e) {
      if (attempt || signal?.aborted) throw e
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}
async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await get(url, signal)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

type TileJson = {
  tiles: string[]
  minzoom?: number
  maxzoom?: number
  attribution?: string
  bounds?: Box
}

const fontStacks = (style: StyleSpecification): string[] => {
  // The labels of GeoHub's own layers (`mapSync`).
  const stacks = new Set(['Noto Sans Regular', 'Noto Sans Bold'])
  for (const layer of style.layers) {
    const font: unknown = layer.type === 'symbol' && layer.layout?.['text-font']
    if (Array.isArray(font) && font[0] !== 'literal' && font.every((f) => typeof f === 'string'))
      stacks.add(font.join(','))
  }
  return [...stacks]
}

/** Reads the style and points everything it loads at the copy on this device. */
async function prepare(
  deploymentId: string,
  basemap: BasemapOption,
  box: Box,
  signal: AbortSignal
): Promise<BasemapArea> {
  const id = newId()
  const local = `${BASEMAP_SCHEME}://${id}/`
  const style = await getJson<StyleSpecification>(basemap.styleSpec as unknown as string, signal)
  const sources: TileSource[] = []
  const rewritten: Record<string, SourceSpecification> = {}
  for (const [name, spec] of Object.entries(style.sources)) {
    if (spec.type !== 'vector' && spec.type !== 'raster') {
      rewritten[name] = spec
      continue
    }
    const { url, ...own } = spec
    const said = url ? await getJson<TileJson>(url, signal) : undefined
    const source: TileSource = {
      key: url ?? spec.tiles![0],
      tileJson: url,
      minzoom: spec.minzoom ?? said?.minzoom ?? 0,
      maxzoom: spec.maxzoom ?? said?.maxzoom ?? 14
    }
    sources.push(source)
    rewritten[name] = {
      ...(said?.attribution && { attribution: said.attribution }),
      ...own,
      minzoom: source.minzoom,
      maxzoom: source.maxzoom,
      tiles: [local + (url ? `${url}#{z}/{x}/{y}` : source.key)]
    } as SourceSpecification
  }
  const sprite = typeof style.sprite === 'string' ? style.sprite : undefined
  const { glyphs } = style
  const extras = [
    ...(sprite ? ['.json', '.png', '@2x.json', '@2x.png'].map((end) => sprite + end) : []),
    // Latin, its accents, and punctuation.
    ...(glyphs
      ? fontStacks(style).flatMap((stack) =>
          ['0-255', '256-511', '8192-8447'].map((range) =>
            glyphs.replace('{fontstack}', stack).replace('{range}', range)
          )
        )
      : [])
  ]
  return {
    id,
    deploymentId,
    basemapId: basemap.id,
    box,
    style: {
      ...style,
      sources: rewritten,
      ...(sprite && { sprite: local + sprite }),
      ...(glyphs && { glyphs: local + glyphs })
    },
    sources,
    extras,
    bytes: 0,
    status: 'partial',
    at: new Date().toISOString()
  }
}

async function fill(area: BasemapArea, signal: AbortSignal): Promise<void> {
  // Read again when a download is resumed: the tiles move with every new version of the data.
  const templates = new Map<string, string>()
  for (const s of area.sources)
    if (s.tileJson)
      templates.set(s.tileJson, (await getJson<TileJson>(s.tileJson, signal)).tiles[0])

  // The tiles of the area come last and in any order, so the first of them tell its size.
  const local = [...tileKeys(area, LOCAL_ZOOM, Infinity)]
    .map((name) => ({ name, at: Math.random() }))
    .sort((a, b) => a.at - b.at)
    .map((x) => x.name)
  const wanted = [...area.extras, ...tileKeys(area, 0, LOCAL_ZOOM - 1), ...local]
  const locals = new Set(local)
  let sampled = 0
  let sample = 0
  const had = new Set(await read<string[]>('files', (s) => s.getAllKeys(filesOf(area.id))))
  const left = wanted.filter((name) => !had.has(`${area.id}|${name}`))
  let done = wanted.length - left.length
  const report = () => setJob({ deploymentId: area.deploymentId, done, total: wanted.length })
  report()

  const next = left.values()
  const worker = async () => {
    for (const name of next) {
      signal.throwIfAborted()
      const res = await get(
        addressOf(name, (tileJson) => templates.get(tileJson)!),
        signal
      )
      // Nothing there, for example at sea: kept as empty, so it is not asked for again.
      const empty = res.status === 404 || res.status === 204
      if (!res.ok && !empty) throw new Error(`HTTP ${res.status}`)
      const body = empty ? new ArrayBuffer(0) : await res.arrayBuffer()
      const size = Number(res.headers.get('content-length')) || body.byteLength
      area.bytes += size
      if (area.bytes > MAX_BYTES) throw new TooLargeError()
      if (locals.has(name) && sampled < SAMPLE) {
        sample += size
        // With some room, as this is a guess.
        if (++sampled === SAMPLE && (sample / SAMPLE) * local.length > MAX_BYTES * 1.15)
          throw new TooLargeError()
      }
      await write((areas, files) => {
        files.put(body, `${area.id}|${name}`)
        if (++done % 25 === 0) areas.put(area)
      })
      report()
    }
  }
  const workers = Array.from({ length: PARALLEL }, worker)
  const results = await Promise.allSettled(
    // The first failure stops the others too.
    workers.map((w) => w.catch((e) => (abort?.abort(e), Promise.reject(e))))
  )
  if (results.some((r) => r.status === 'rejected')) {
    await saveArea(area).catch(() => {})
    throw signal.reason
  }
}

/** The area holds more than one download may. */
class TooLargeError extends Error {
  constructor() {
    super(
      tx(
        'Area ini lebih dari 50 MB. Pilih area yang lebih kecil.',
        'This area is more than 50 MB. Choose a smaller one.'
      )
    )
  }
}

async function start(
  deploymentId: string,
  make: (signal: AbortSignal) => Promise<BasemapArea>
): Promise<boolean> {
  if (running)
    throw new Error(
      tx('Unduhan peta dasar lain masih berjalan.', 'Another basemap is still being downloaded.')
    )
  const control = new AbortController()
  abort = control
  const work = async () => {
    const area = await make(control.signal)
    try {
      await fill(area, control.signal)
    } catch (e) {
      if (e instanceof TooLargeError) await dropArea(area.id)
      throw e
    }
    // The old area stays in use until the new one is complete.
    const before = (await basemapAreas())[deploymentId]?.ready
    await saveArea({ ...area, status: 'ready', at: new Date().toISOString() })
    if (before) await dropArea(before.id)
  }
  setJob({ deploymentId, done: 0, total: 0 })
  running = work()
  try {
    await running
    return true
  } catch (e) {
    if (control.signal.reason === STOPPED) return false
    throw e
  } finally {
    running = null
    abort = null
    setJob(null)
  }
}

const STOPPED = new Error('stopped')

/** Downloads an area, in place of the one this map had. False when it was stopped. */
export const downloadBasemap = (deploymentId: string, basemap: BasemapOption, box: Box) =>
  start(deploymentId, async (signal) => {
    const area = await prepare(deploymentId, basemap, box, signal)
    const unfinished = (await basemapAreas())[deploymentId]?.partial
    if (unfinished) await dropArea(unfinished.id)
    await saveArea(area)
    return area
  })

export const resumeBasemap = (area: BasemapArea) =>
  start(area.deploymentId, async () => ({ ...area }))

/** What was received stays, to go on with later. */
export async function stopBasemap(deploymentId: string): Promise<void> {
  if (job?.deploymentId !== deploymentId) return
  abort?.abort(STOPPED)
  await running?.catch(() => {})
}

/** Takes the areas of a map off the device; with `only`, just that one. */
export async function removeBasemap(deploymentId: string, only?: keyof BasemapAreas) {
  await stopBasemap(deploymentId)
  const areas = (await basemapAreas())[deploymentId]
  for (const status of ['partial', 'ready'] as const)
    if (areas?.[status] && (!only || only === status)) await dropArea(areas[status].id)
}

// ---- reading, for the map

function addressOf(name: string, template: (tileJson: string) => string): string {
  const tile = /^(.+)#(\d+)\/(\d+)\/(\d+)$/.exec(name)
  if (!tile) return name
  const [, tileJson, z, x, y] = tile
  return template(tileJson).replace('{z}', z).replace('{x}', x).replace('{y}', y)
}

const current = new Map<string, Promise<string>>()
function currentTemplate(tileJson: string): Promise<string> {
  let found = current.get(tileJson)
  if (!found) {
    found = getJson<TileJson>(tileJson).then((t) => t.tiles[0])
    found.catch(() => current.delete(tileJson))
    current.set(tileJson, found)
  }
  return found
}

/**
 * Answers MapLibre for the URLs of a downloaded style: from this device, else from the internet,
 * so the map goes on outside the area while there is a connection.
 */
export async function readBasemap(
  { url, type }: { url: string; type?: string },
  control?: AbortController
): Promise<{ data: unknown }> {
  const [, id, name] = /^[^:]+:\/\/([^/]+)\/(.+)$/.exec(url)!
  let body = await read<ArrayBuffer | undefined>('files', (s) => s.get(`${id}|${name}`))
  if (!body) {
    const tile = name.includes('#')
    if (!navigator.onLine) {
      // Letters that were not downloaded: without an answer the whole label layer stays empty.
      if (!tile && name.endsWith('.pbf')) return { data: new ArrayBuffer(0) }
      throw new Error('not downloaded')
    }
    const template = tile ? await currentTemplate(name.split('#')[0]) : ''
    const res = await fetch(
      addressOf(name, () => template),
      { signal: control?.signal }
    )
    if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`)
    body = res.ok ? await res.arrayBuffer() : new ArrayBuffer(0)
  }
  return { data: type === 'json' ? JSON.parse(new TextDecoder().decode(body)) : body }
}
