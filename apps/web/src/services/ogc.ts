import { BASE } from './api/http'
import type {
  ExternalServiceType,
  LayerItem,
  OgcLayerSource,
  OgcServiceType,
  TileUrlType
} from '../types/map'
import { tx } from '../i18n'

export type { OgcServiceType }

export interface OgcLayerMeta {
  name: string
  title: string
  abstract?: string
  crs: string[]
  styles: string[]
  formats?: string[]
  tileMatrixSets?: string[]
  bbox?: [number, number, number, number] | null
}

export interface OgcTileMatrixSet {
  id: string
  tileSize: number
  topLeftCorner?: string
  matrixIds: { id: string; scaleDenominator: number }[]
}

export interface OgcCapabilities {
  serviceType: OgcServiceType
  title: string
  version: string
  serviceUrl: string
  formats: string[]
  layers: OgcLayerMeta[]
  tileMatrixSets: OgcTileMatrixSet[]
  resourceTemplates: Record<string, string>
}

export interface OgcImportSelection {
  service: OgcCapabilities
  layer: OgcLayerMeta
  format: string
  style?: string
  srs?: string
  tileMatrixSet?: string
}

const SERVICE_VERSIONS: Record<OgcServiceType, string> = {
  WFS: '1.1.0',
  WMS: '1.1.1',
  WMTS: '1.0.0'
}

export function detectServiceType(url: string): OgcServiceType | null {
  try {
    const p = new URL(url).searchParams
    const svc = (p.get('service') || '').toUpperCase()
    if (svc === 'WFS' || svc === 'WMS' || svc === 'WMTS') return svc
    const lower = url.toLowerCase()
    if (/wmts/.test(lower) || /\bservice=wmts\b/.test(lower)) return 'WMTS'
  } catch {}
  return null
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim())
}

async function fetchText(url: string): Promise<string> {
  // Prefer a direct browser fetch (fast path), then fall back to the
  // server-side proxy which avoids CORS restrictions on most OGC endpoints.
  try {
    const direct = await fetch(url)
    if (direct.ok) return await direct.text()
    throw new Error('direct fetch failed: ' + direct.status)
  } catch {
    const proxyUrl = `${BASE}/api/ogc/proxy?url=${encodeURIComponent(url)}`
    const res = await fetch(proxyUrl)
    if (!res.ok) {
      throw new Error(
        tx('Gagal mengambil layanan OGC (HTTP {s})', 'Failed to fetch the OGC service (HTTP {s})', {
          s: res.status
        })
      )
    }
    return await res.text()
  }
}

function buildCapabilitiesUrl(url: string, serviceType: OgcServiceType): string {
  const u = new URL(url)
  const p = u.searchParams
  if (!p.get('service')) p.set('service', serviceType)
  if (!p.get('version')) p.set('version', SERVICE_VERSIONS[serviceType])
  p.set('request', 'GetCapabilities')
  return u.toString()
}

/* ------------------------------------------------------------------ */
/* Tiny DOM helpers (namespace-agnostic)                              */
/* ------------------------------------------------------------------ */

function first(root: Document | Element, tag: string): Element | null {
  const els = root.getElementsByTagName(tag)
  return els && els[0] ? els[0] : null
}

function all(root: Document | Element, tag: string): Element[] {
  return Array.from(root.getElementsByTagName(tag))
}

function textOf(el: Element | null): string {
  return el ? (el.textContent || '').trim() : ''
}

function qText(root: Document | Element, tag: string, container?: Element): string {
  return textOf(
    container ? container.getElementsByTagName(tag)[0] : root.getElementsByTagName(tag)[0]
  )
}

function pickFormat(formats: string[]): string {
  const order = [
    'image/png',
    'image/png8',
    'image/png; mode=8bit',
    'image/jpeg',
    'image/vnd.jpeg-png'
  ]
  const normalized = formats.map((f) => f.split(';')[0].trim().toLowerCase())
  for (const o of order) {
    const idx = normalized.indexOf(o.toLowerCase())
    if (idx >= 0) return formats[idx]
  }
  const anyImage = formats.find((f) => f.toLowerCase().startsWith('image/'))
  return anyImage || formats[0] || 'image/png'
}

function unique<T>(arr: T[]): T[] {
  return Array.from(new Set(arr))
}

/** Pick a sensible default image/output format for an OGC capabilities doc. */
export function defaultFormat(formats: string[]): string {
  return pickFormat(formats)
}

/* ------------------------------------------------------------------ */
/* WMS capabilities parsing                                           */
/* ------------------------------------------------------------------ */

function parseWmsMeta(el: Element): OgcLayerMeta {
  let name = ''
  let title = ''
  const abstract: string[] = []
  const crs: string[] = []
  const styles: string[] = []
  let bbox: OgcLayerMeta['bbox'] = null
  Array.from(el.children).forEach((child) => {
    switch (child.tagName) {
      case 'Name':
        name = textOf(child)
        break
      case 'Title':
        title = textOf(child)
        break
      case 'Abstract':
        abstract.push(textOf(child))
        break
      case 'CRS':
      case 'SRS':
        crs.push(textOf(child))
        break
      case 'Style': {
        const sn = child.getElementsByTagName('Name')[0]
        if (sn && textOf(sn)) styles.push(textOf(sn))
        break
      }
      case 'BoundingBox':
        if (child.getAttribute('CRS') === 'EPSG:4326') {
          const minx = parseFloat(child.getAttribute('minx') || '')
          const miny = parseFloat(child.getAttribute('miny') || '')
          const maxx = parseFloat(child.getAttribute('maxx') || '')
          const maxy = parseFloat(child.getAttribute('maxy') || '')
          if (![minx, miny, maxx, maxy].some(Number.isNaN)) {
            bbox = [minx, miny, maxx, maxy]
          }
        }
        break
    }
  })
  return {
    name,
    title: title || name,
    abstract: abstract.join(' ') || undefined,
    crs,
    styles,
    bbox
  }
}

function parseWmsCapabilities(text: string, baseUrl: string): OgcCapabilities {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  const root = doc.getElementsByTagName('WMS_Capabilities')[0] || doc.documentElement
  const version = root.getAttribute('version') || '1.1.1'
  const title = qText(doc, 'Title')
  const formats = unique(all(doc, 'Format').map((f) => textOf(f)))
  const capability = first(doc, 'Capability')
  const topLayer = capability ? capability.getElementsByTagName('Layer')[0] : null

  const layers: OgcLayerMeta[] = []

  const walk = (el: Element) => {
    Array.from(el.children).forEach((child) => {
      if (child.tagName === 'Layer') {
        const meta = parseWmsMeta(child)
        if (meta.name) layers.push(meta)
        walk(child)
      }
    })
  }
  if (topLayer) walk(topLayer)

  return {
    serviceType: 'WMS',
    title: title || 'WMS Service',
    version,
    serviceUrl: baseUrl,
    formats,
    layers,
    tileMatrixSets: [],
    resourceTemplates: {}
  }
}

/* ------------------------------------------------------------------ */
/* WFS capabilities parsing                                           */
/* ------------------------------------------------------------------ */

function parseWfsCapabilities(text: string, baseUrl: string): OgcCapabilities {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  const root = doc.getElementsByTagName('WFS_Capabilities')[0] || doc.documentElement
  const version = root.getAttribute('version') || '1.1.0'
  const title = qText(doc, 'Title')

  const formats: string[] = []
  all(doc, 'Operation').forEach((op) => {
    if (op.getAttribute('name')?.toLowerCase() !== 'getfeature') return
    const values = all(op, 'Value').map((v) => textOf(v))
    const out = Array.from(op.getElementsByTagName('Parameter')).find(
      (p) => (p.getAttribute('name') || '').toLowerCase() === 'outputformat'
    )
    if (out) formats.push(...Array.from(out.getElementsByTagName('Value')).map((v) => textOf(v)))
    else formats.push(...values)
  })

  const layers: OgcLayerMeta[] = []
  all(doc, 'FeatureType').forEach((ft) => {
    const name = qText(doc, 'Name', ft)
    if (!name) return
    const crs = unique(
      [qText(doc, 'DefaultSRS', ft), qText(doc, 'DefaultCRS', ft)]
        .concat(all(ft, 'OtherSRS').map((s) => textOf(s)))
        .concat(all(ft, 'OtherCRS').map((s) => textOf(s)))
        .filter(Boolean)
    )
    let bbox: OgcLayerMeta['bbox'] = null
    const latlon = first(ft, 'LatLongBoundingBox')
    if (latlon) {
      const mnx = parseFloat(latlon.getAttribute('minx') || '')
      const mny = parseFloat(latlon.getAttribute('miny') || '')
      const mxx = parseFloat(latlon.getAttribute('maxx') || '')
      const mxy = parseFloat(latlon.getAttribute('maxy') || '')
      if (![mnx, mny, mxx, mxy].some(Number.isNaN)) bbox = [mnx, mny, mxx, mxy]
    }
    const owbbox = first(ft, 'BoundingBox')
    if (owbbox && owbbox.getAttribute('CRS') === 'urn:ogc:def:crs:OGC:1.3:CRS84' && !bbox) {
      const mnx = parseFloat(owbbox.getAttribute('minx') || '')
      const mny = parseFloat(owbbox.getAttribute('miny') || '')
      const mxx = parseFloat(owbbox.getAttribute('maxx') || '')
      const mxy = parseFloat(owbbox.getAttribute('maxy') || '')
      if (![mnx, mny, mxx, mxy].some(Number.isNaN)) bbox = [mnx, mny, mxx, mxy]
    }
    layers.push({
      name,
      title: qText(doc, 'Title', ft) || name,
      abstract: qText(doc, 'Abstract', ft) || undefined,
      crs: crs.length ? crs : ['EPSG:4326'],
      styles: [],
      bbox
    })
  })

  return {
    serviceType: 'WFS',
    title: title || 'WFS Service',
    version,
    serviceUrl: baseUrl,
    formats: unique(formats),
    layers,
    tileMatrixSets: [],
    resourceTemplates: {}
  }
}

/* ------------------------------------------------------------------ */
/* WMTS capabilities parsing                                          */
/* ------------------------------------------------------------------ */

function parseWmtsCapabilities(text: string, baseUrl: string): OgcCapabilities {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  const root = doc.documentElement
  const version = root.getAttribute('version') || '1.0.0'
  const title = qText(doc, 'Title')
  const contents = first(doc, 'Contents')

  // Tile matrix sets
  const tileMatrixSets: OgcTileMatrixSet[] = []
  const tmsById: Record<string, OgcTileMatrixSet> = {}
  const contentsTms = contents ? contents.getElementsByTagName('TileMatrixSet') : []
  Array.from(contentsTms).forEach((ts) => {
    const id = qText(doc, 'Identifier', ts)
    const matrices: OgcTileMatrixSet['matrixIds'] = []
    Array.from(ts.getElementsByTagName('TileMatrix')).forEach((tm) => {
      const mid = qText(doc, 'Identifier', tm)
      const scale = parseFloat(qText(doc, 'ScaleDenominator', tm))
      if (mid && !Number.isNaN(scale)) matrices.push({ id: mid, scaleDenominator: scale })
    })
    matrices.sort((a, b) => b.scaleDenominator - a.scaleDenominator)
    const tileSize =
      parseInt(qText(doc, 'TileWidth', ts), 10) || parseInt(qText(doc, 'TileHeight', ts), 10) || 256
    const set: OgcTileMatrixSet = {
      id,
      tileSize,
      topLeftCorner: qText(doc, 'TopLeftCorner', ts) || undefined,
      matrixIds: matrices
    }
    tileMatrixSets.push(set)
    if (id) tmsById[id] = set
  })

  // Layers
  const layers: OgcLayerMeta[] = []
  const resourceTemplates: Record<string, string> = {}
  const contentsLayers = contents ? contents.getElementsByTagName('Layer') : []
  Array.from(contentsLayers).forEach((layerEl) => {
    const id = qText(doc, 'Identifier', layerEl)
    if (!id) return
    const styles = unique(
      Array.from(layerEl.getElementsByTagName('Style')).map((s) => qText(doc, 'Identifier', s))
    )
    const tmsLinks = Array.from(layerEl.getElementsByTagName('TileMatrixSetLink')).map((l) =>
      qText(doc, 'TileMatrixSet', l)
    )
    let bbox: OgcLayerMeta['bbox'] = null
    const wgs84b = layerEl.getElementsByTagName('WGS84BoundingBox')[0]
    if (wgs84b) {
      const lc = wgs84b.getElementsByTagName('LowerCorner')[0]
      const uc = wgs84b.getElementsByTagName('UpperCorner')[0]
      const parseVals = (el: Element | null) => textOf(el).split(/\s+/).map(parseFloat)
      const lo = parseVals(lc)
      const hi = parseVals(uc)
      if (lo.length >= 2 && hi.length >= 2 && ![lo[0], lo[1], hi[0], hi[1]].some(Number.isNaN)) {
        bbox = [lo[0], lo[1], hi[0], hi[1]]
      }
    }

    const resource = Array.from(layerEl.getElementsByTagName('ResourceURL')).find(
      (r) => r.getAttribute('resourceType') === 'tile'
    )
    if (resource) {
      const tpl = resource.getAttribute('template') || ''
      if (tpl) resourceTemplates[id] = tpl
    }

    layers.push({
      name: id,
      title: qText(doc, 'Title', layerEl) || id,
      abstract: qText(doc, 'Abstract', layerEl) || undefined,
      crs: ['EPSG:3857'],
      styles,
      formats: unique(Array.from(layerEl.getElementsByTagName('Format')).map((f) => textOf(f))),
      tileMatrixSets: unique(tmsLinks),
      bbox
    })
  })

  return {
    serviceType: 'WMTS',
    title: title || 'WMTS Service',
    version,
    serviceUrl: baseUrl,
    formats: unique(all(doc, 'Format').map((f) => textOf(f))),
    layers,
    tileMatrixSets,
    resourceTemplates
  }
}

export async function fetchCapabilities(
  url: string,
  serviceType: OgcServiceType
): Promise<OgcCapabilities> {
  if (!isHttpUrl(url))
    throw new Error(tx('URL layanan OGC tidak valid.', 'Invalid OGC service URL.'))
  const capsUrl = buildCapabilitiesUrl(url, serviceType)
  const text = await fetchText(capsUrl)
  let caps: OgcCapabilities
  try {
    if (serviceType === 'WMS') caps = parseWmsCapabilities(text, url)
    else if (serviceType === 'WFS') caps = parseWfsCapabilities(text, url)
    else caps = parseWmtsCapabilities(text, url)
  } catch (e) {
    throw new Error(
      tx(
        'Gagal membaca dokumen GetCapabilities. ',
        'Failed to read the GetCapabilities document. '
      ) + (e instanceof Error ? e.message : '')
    )
  }
  if (caps.layers.length === 0) {
    throw new Error(
      tx(
        'Tidak ada layer yang ditemukan pada layanan OGC tersebut.',
        'No layers were found in that OGC service.'
      )
    )
  }
  return caps
}

/* ------------------------------------------------------------------ */
/* Tile template builders                                             */
/* ------------------------------------------------------------------ */

export function buildWmsTileTemplate(
  serviceUrl: string,
  layerName: string,
  opts: { format?: string; style?: string; srs?: string } = {}
): string {
  const u = new URL(serviceUrl)
  const p = u.searchParams
  p.set('SERVICE', 'WMS')
  p.set('VERSION', '1.1.1')
  p.set('REQUEST', 'GetMap')
  p.set('LAYERS', layerName)
  p.set('STYLES', opts.style || '')
  p.set('SRS', opts.srs || 'EPSG:3857')
  p.set('BBOX', '{bbox-epsg-3857}')
  p.set('WIDTH', '256')
  p.set('HEIGHT', '256')
  p.set('FORMAT', opts.format || 'image/png')
  p.set('TRANSPARENT', 'TRUE')
  return u.toString()
}

export function buildWmtsTileTemplate(
  caps: OgcCapabilities,
  layer: OgcLayerMeta,
  opts: { style?: string; tileMatrixSet?: string; format?: string } = {}
): { tiles: string[]; minZoom: number; maxZoom: number; tileSize: number; tileMatrixSet: string } {
  const tmsId = opts.tileMatrixSet || layer.tileMatrixSets?.[0] || caps.tileMatrixSets[0]?.id || ''
  const tms = caps.tileMatrixSets.find((t) => t.id === tmsId) || caps.tileMatrixSets[0]
  const style = opts.style || layer.styles?.[0] || 'default'
  const format = opts.format || pickFormat(layer.formats?.length ? layer.formats : caps.formats)

  const resourceTemplate = caps.resourceTemplates[layer.name]
  let template: string | null = null
  if (resourceTemplate) {
    template = resourceTemplate
      .replace(/\{TileMatrixSet\}/g, tmsId)
      .replace(/\{Style\}/g, style)
      .replace(/\{Layer\}/g, layer.name)
      .replace(/\{TileMatrix\}/g, '{z}')
      .replace(/\{TileCol\}/g, '{x}')
      .replace(/\{TileRow\}/g, '{y}')
  } else {
    const u = new URL(caps.serviceUrl)
    u.searchParams.set('SERVICE', 'WMTS')
    u.searchParams.set('REQUEST', 'GetTile')
    u.searchParams.set('VERSION', caps.version || '1.0.0')
    u.searchParams.set('LAYER', layer.name)
    u.searchParams.set('STYLE', style)
    u.searchParams.set('TILEMATRIXSET', tmsId)
    u.searchParams.set('TILEMATRIX', '{z}')
    u.searchParams.set('TILEROW', '{y}')
    u.searchParams.set('TILECOL', '{x}')
    u.searchParams.set('FORMAT', format)
    template = u.toString()
  }

  const maxZoom = Math.max(0, (tms ? tms.matrixIds.length : 19) - 1)
  return {
    tiles: [template],
    minZoom: 0,
    maxZoom,
    tileSize: tms ? tms.tileSize : 256,
    tileMatrixSet: tmsId
  }
}

/* ------------------------------------------------------------------ */
/* WFS feature fetching                                               */
/* ------------------------------------------------------------------ */

async function fetchWfsGeoJson(
  caps: OgcCapabilities,
  typeName: string,
  maxFeatures = 5000
): Promise<GeoJSON.FeatureCollection> {
  // WFS 1.0.0 returns lon/lat when EPSG:4326 is requested (WFS 1.1.0 honours
  // the EPSG axis order and can return [lat, lon]); try it first, then 1.1.0.
  const attempts: Array<{ version: string; params: Record<string, string>; outputFormat: string }> =
    []
  for (const version of ['1.0.0', '1.1.0']) {
    const key = version === '1.0.0' ? 'TYPENAME' : 'TYPENAMES'
    for (const outputFormat of [
      'application/json',
      'text/javascript',
      'application/geo+json',
      'json'
    ]) {
      attempts.push({
        version,
        params: {
          SERVICE: 'WFS',
          VERSION: version,
          REQUEST: 'GetFeature',
          [key]: typeName,
          outputFormat,
          srsName: 'EPSG:4326'
        },
        outputFormat
      })
    }
  }

  let lastErr: Error | null = null
  for (const attempt of attempts) {
    const u = new URL(caps.serviceUrl)
    Object.entries(attempt.params).forEach(([k, v]) => u.searchParams.set(k, v))
    u.searchParams.set('maxFeatures', String(maxFeatures))
    try {
      const raw = await fetchText(u.toString())
      const parsed = JSON.parse(raw)
      if (parsed && parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)) {
        return parsed
      }
      if (parsed && parsed.type === 'Feature') {
        return { type: 'FeatureCollection', features: [parsed] }
      }
      lastErr = new Error(
        'Respons bukan GeoJSON (versi ' + attempt.version + ', format ' + attempt.outputFormat + ')'
      )
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e))
    }
  }
  throw new Error(
    tx(
      'Gagal mengambil fitur WFS. Pastikan server mendukung output GeoJSON (application/json) dan CORS diizinkan. ',
      'Failed to fetch WFS features. Make sure the server supports GeoJSON output (application/json) and allows CORS. '
    ) + (lastErr?.message ?? '')
  )
}

/* ------------------------------------------------------------------ */
/* WFS geometry normalization                                         */
/* ------------------------------------------------------------------ */

function visitCoords(
  geometry: GeoJSON.Geometry | null,
  visit: (x: number, y: number) => void
): void {
  if (!geometry) return
  const g = geometry as unknown as {
    type: string
    coordinates?: unknown
    geometries?: GeoJSON.Geometry[]
  }
  const push = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') {
      visit(c[0], c[1])
    } else if (Array.isArray(c)) {
      c.forEach(push)
    }
  }
  if (g.type === 'GeometryCollection') {
    ;(g.geometries || []).forEach((child) => visitCoords(child, visit))
    return
  }
  push(g.coordinates)
}

/** Detect whether a GeoJSON collection stores its axis pairs in [lat, lon] order. */
export function coordinatesNeedSwap(fc: GeoJSON.FeatureCollection): boolean {
  let xmin = Infinity,
    xmax = -Infinity,
    ymin = Infinity,
    ymax = -Infinity
  let n = 0
  fc.features.forEach((f) =>
    visitCoords(f.geometry as GeoJSON.Geometry | null, (x, y) => {
      xmin = Math.min(xmin, x)
      xmax = Math.max(xmax, x)
      ymin = Math.min(ymin, y)
      ymax = Math.max(ymax, y)
      n += 1
    })
  )
  if (n === 0) return false
  const inside = (v: number, lo: number, hi: number) => v >= lo && v <= hi
  const asLonLat =
    inside(xmin, -180, 180) &&
    inside(xmax, -180, 180) &&
    inside(ymin, -90, 90) &&
    inside(ymax, -90, 90)
  if (asLonLat) return false
  const asLatLon =
    inside(xmin, -90, 90) &&
    inside(xmax, -90, 90) &&
    inside(ymin, -180, 180) &&
    inside(ymax, -180, 180)
  return asLatLon
}

/** Swap [lat, lon] pairs back to [lon, lat] (in place). */
export function swapAxesCoordinates(fc: GeoJSON.FeatureCollection): void {
  const flip = (v: unknown): unknown =>
    Array.isArray(v) ? (Array.isArray(v[0]) ? v.map(flip) : [v[1], v[0]]) : v
  fc.features.forEach((f) => {
    const g = f.geometry as unknown as {
      type: string
      coordinates?: unknown
      geometries?: GeoJSON.Geometry[]
    } | null
    if (!g) return
    if (g.type === 'GeometryCollection') {
      ;(g.geometries || []).forEach((child) => {
        const c = child as unknown as { coordinates?: unknown }
        if (c && c.coordinates !== undefined) c.coordinates = flip(c.coordinates)
      })
    } else if (g.coordinates !== undefined) {
      g.coordinates = flip(g.coordinates)
    }
  })
}

/** Most common renderable geometry type across all features (skips nulls/collections). */
export function dominantGeometryType(fc: GeoJSON.FeatureCollection): LayerItem['geometryType'] {
  const counts: Record<string, number> = {}
  fc.features.forEach((f) => {
    const g = f.geometry as unknown as { type: string; geometries?: GeoJSON.Geometry[] } | null
    if (!g) return
    let t = g.type
    if (t === 'GeometryCollection') {
      const first = (g.geometries || []).find((x) => x)
      t = first ? (first as { type: string }).type : 'Point'
    }
    counts[t] = (counts[t] || 0) + 1
  })
  let best = 'Point'
  let bestN = 0
  for (const [t, n] of Object.entries(counts)) {
    if (n > bestN) {
      bestN = n
      best = t
    }
  }
  return best.replace('Multi', '') as LayerItem['geometryType']
}

/** MapLibre skips GeometryCollection features; replace them with a flat geometry of the target kind. */
export function flattenGeometryCollections(
  fc: GeoJSON.FeatureCollection,
  targetClean: string
): void {
  const partsFor = (members: unknown[]): unknown[] => {
    const parts: unknown[] = []
    const walk = (m: unknown): void => {
      if (!m) return
      const mm = m as { type?: string; coordinates?: unknown; geometries?: unknown[] }
      if (mm.type === 'GeometryCollection') {
        ;(mm.geometries || []).forEach(walk)
        return
      }
      if (mm.type === targetClean || mm.type === 'Multi' + targetClean) parts.push(mm)
    }
    members.forEach(walk)
    return parts
  }
  const build = (parts: unknown[]): GeoJSON.Geometry | null => {
    if (parts.length === 0) return null
    const coords = (m: { type?: string; coordinates?: unknown }): unknown =>
      (m.type === 'Multi' + targetClean ? m.coordinates : [m.coordinates]) as unknown
    const flat = parts
      .map((p) => coords(p as { type?: string; coordinates?: unknown }))
      .flat() as unknown[]
    if (targetClean === 'Point') {
      return { type: 'MultiPoint', coordinates: flat as [number, number][] }
    }
    if (targetClean === 'LineString') {
      return { type: 'MultiLineString', coordinates: flat as [number, number][][] }
    }
    return { type: 'MultiPolygon', coordinates: flat as [number, number][][][] }
  }
  fc.features.forEach((f) => {
    const g = f.geometry as unknown as { type?: string; geometries?: unknown[] } | null
    if (!g || g.type !== 'GeometryCollection') return
    const next = build(partsFor((g.geometries || []) as unknown[]))
    if (next) f.geometry = next
  })
}

/* ------------------------------------------------------------------ */
/* Layer builders                                                     */
/* ------------------------------------------------------------------ */

function ogcLayerId(serviceType: ExternalServiceType, name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40)
  return `ogc-${serviceType.toLowerCase()}-${safe}-${Date.now()}`
}

const RASTER_STYLE = {
  fillColor: '#38bdf8' as const,
  fillOpacity: 1 as const,
  strokeColor: '#0284c7' as const,
  strokeWidth: 1 as const,
  circleColor: '#38bdf8' as const,
  circleRadius: 5 as const,
  circleStrokeColor: '#ffffff' as const,
  circleStrokeWidth: 1 as const,
  showLabels: false as const
}

const VECTOR_STYLE = {
  fillColor: '#38bdf8' as const,
  fillOpacity: 0.45 as const,
  strokeColor: '#0284c7' as const,
  strokeWidth: 2 as const,
  circleColor: '#38bdf8' as const,
  circleRadius: 7 as const,
  circleStrokeColor: '#ffffff' as const,
  circleStrokeWidth: 1.5 as const,
  showLabels: false as const
}

export function buildWmsLayer(
  caps: OgcCapabilities,
  meta: OgcLayerMeta,
  opts: { format?: string; style?: string } = {}
): LayerItem {
  const format = opts.format || pickFormat(caps.formats)
  const tiles = [buildWmsTileTemplate(caps.serviceUrl, meta.name, { format, style: opts.style })]
  return {
    id: ogcLayerId('WMS', meta.name),
    name: meta.title || meta.name,
    description: meta.abstract,
    itemType: 'raster',
    serviceType: 'WMS',
    geometryType: 'Polygon',
    visible: true,
    opacity: 1,
    style: { ...RASTER_STYLE },
    ogc: {
      serviceType: 'WMS',
      url: caps.serviceUrl,
      layerName: meta.name,
      version: caps.version,
      format,
      srs: 'EPSG:3857',
      style: opts.style,
      tileSize: 256,
      tiles
    } as OgcLayerSource
  }
}

export function buildWmtsLayer(
  caps: OgcCapabilities,
  meta: OgcLayerMeta,
  opts: { style?: string; tileMatrixSet?: string; format?: string } = {}
): LayerItem {
  const { tiles, minZoom, maxZoom, tileSize, tileMatrixSet } = buildWmtsTileTemplate(
    caps,
    meta,
    opts
  )
  const format = opts.format || pickFormat(meta.formats?.length ? meta.formats : caps.formats)
  return {
    id: ogcLayerId('WMTS', meta.name),
    name: meta.title || meta.name,
    description: meta.abstract,
    itemType: 'raster',
    serviceType: 'WMTS',
    geometryType: 'Polygon',
    visible: true,
    opacity: 1,
    style: { ...RASTER_STYLE },
    ogc: {
      serviceType: 'WMTS',
      url: caps.serviceUrl,
      layerName: meta.name,
      version: caps.version,
      format,
      srs: 'EPSG:3857',
      style: opts.style,
      tileSize,
      minZoom,
      maxZoom,
      tiles,
      tileMatrixSet
    } as OgcLayerSource
  }
}

export async function buildWfsLayer(caps: OgcCapabilities, meta: OgcLayerMeta): Promise<LayerItem> {
  const fc = await fetchWfsGeoJson(caps, meta.name)
  if (coordinatesNeedSwap(fc)) {
    swapAxesCoordinates(fc)
  }
  const cleanType = dominantGeometryType(fc) || 'Point'
  flattenGeometryCollections(fc, cleanType)
  const labelField = Object.keys(fc.features[0]?.properties || {})[0] || undefined
  const schema = Object.keys(fc.features[0]?.properties || {}).map((name) => ({
    name,
    alias: name,
    dataType: inferDataType(fc.features[0]?.properties?.[name])
  }))
  return {
    id: ogcLayerId('WFS', meta.name),
    name: meta.title || meta.name,
    description: meta.abstract,
    itemType: 'vector',
    sourceType: 'geojson',
    serviceType: 'WFS',
    geometryType: cleanType,
    visible: true,
    opacity: 1,
    style: {
      ...VECTOR_STYLE,
      labelField
    },
    data: fc,
    schema,
    isUserDataset: true,
    ogc: {
      serviceType: 'WFS',
      url: caps.serviceUrl,
      layerName: meta.name,
      version: caps.version,
      srs: meta.crs?.[0] || 'EPSG:4326'
    } as OgcLayerSource
  }
}

function inferDataType(v: unknown): string {
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'decimal'
  if (typeof v === 'boolean') return 'boolean'
  if (typeof v === 'object' && v !== null) return 'text'
  const s = String(v ?? '')
  return s ? 'text' : 'text'
}

/** True for the plain tile-URL services (XYZ, TMS), which have a template instead of a capabilities document. */
export const isTileUrlType = (t: unknown): t is TileUrlType => t === 'XYZ' || t === 'TMS'

/** A raster layer from an XYZ/TMS URL template (`{z}/{x}/{y}`); `TMS` flips the Y axis. */
export function buildTileUrlLayer(config: Record<string, unknown>): LayerItem {
  const layerCfg = (Array.isArray(config.layers) ? config.layers[0] : undefined) as
    Record<string, unknown> | undefined
  const serviceType: TileUrlType = config.service_type === 'TMS' ? 'TMS' : 'XYZ'
  const url = String(config.url || '')
  const name = String(layerCfg?.name || config.title || 'Tiles')
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  return {
    id: ogcLayerId(serviceType, name),
    name: String(layerCfg?.title || name),
    itemType: 'raster',
    serviceType,
    geometryType: 'Polygon',
    visible: true,
    opacity: 1,
    style: { ...RASTER_STYLE },
    ogc: {
      serviceType,
      url,
      layerName: name,
      srs: 'EPSG:3857',
      tileSize: num(layerCfg?.tileSize) ?? 256,
      minZoom: num(layerCfg?.minZoom),
      maxZoom: num(layerCfg?.maxZoom),
      tiles: [url],
      scheme: serviceType === 'TMS' ? 'tms' : 'xyz'
    } as OgcLayerSource
  }
}

/** Build a full LayerItem from a saved OGC asset config (kind === 'ogc'). */
export async function buildLayerFromOgcConfig(config: Record<string, unknown>): Promise<LayerItem> {
  const layerCfg = (Array.isArray(config.layers) ? config.layers : [])[0] as
    Record<string, unknown> | undefined
  if (isTileUrlType(config.service_type)) return buildTileUrlLayer(config)
  const serviceType = (config.service_type as OgcServiceType) || 'WMS'
  const url = String(config.url || '')
  const name = String(layerCfg?.name || config.title || 'Layer')
  const format = String(layerCfg?.format || 'image/png')
  const style = layerCfg?.style ? String(layerCfg.style) : undefined

  if (serviceType === 'WFS') {
    const caps: OgcCapabilities = {
      serviceType: 'WFS',
      title: String(config.title || 'WFS Service'),
      version: String(config.version || '1.1.0'),
      serviceUrl: url,
      formats: [],
      layers: [
        {
          name,
          title: String(layerCfg?.title || name),
          crs: layerCfg?.srs ? [String(layerCfg.srs)] : [],
          styles: []
        }
      ],
      tileMatrixSets: [],
      resourceTemplates: {}
    }
    return buildWfsLayer(caps, caps.layers[0])
  }

  if (serviceType === 'WMTS') {
    const caps: OgcCapabilities = {
      serviceType: 'WMTS',
      title: String(config.title || 'WMTS Service'),
      version: String(config.version || '1.0.0'),
      serviceUrl: url,
      formats: [format],
      layers: [
        {
          name,
          title: String(layerCfg?.title || name),
          crs: ['EPSG:3857'],
          styles: style ? [style] : [],
          formats: [format],
          tileMatrixSets: layerCfg?.tileMatrixSet ? [String(layerCfg.tileMatrixSet)] : undefined
        }
      ],
      tileMatrixSets: [],
      resourceTemplates: {}
    }
    const layer = buildWmtsLayer(caps, caps.layers[0], {
      style,
      tileMatrixSet: layerCfg?.tileMatrixSet ? String(layerCfg.tileMatrixSet) : undefined,
      format
    })
    return layer
  }

  // WMS default
  const caps: OgcCapabilities = {
    serviceType: 'WMS',
    title: String(config.title || 'WMS Service'),
    version: String(config.version || '1.1.1'),
    serviceUrl: url,
    formats: [format],
    layers: [
      {
        name,
        title: String(layerCfg?.title || name),
        crs: ['EPSG:3857'],
        styles: style ? [style] : []
      }
    ],
    tileMatrixSets: [],
    resourceTemplates: {}
  }
  return buildWmsLayer(caps, caps.layers[0], { format, style })
}

/** Serialize the currently imported layers into an OGC asset config. */
export function buildOgcAssetConfig(
  selection: OgcImportSelection,
  info?: { geometryType?: string; featureCount?: number }
): Record<string, unknown> {
  const { service, layer, format, style, srs, tileMatrixSet } = selection
  return {
    kind: 'ogc',
    service_type: service.serviceType,
    url: service.serviceUrl,
    version: service.version,
    title: service.title,
    layers: [
      {
        name: layer.name,
        title: layer.title,
        geometry_type: info?.geometryType,
        feature_count: info?.featureCount,
        format: format || 'image/png',
        style,
        srs: srs || (service.serviceType === 'WFS' ? layer.crs?.[0] || 'EPSG:4326' : 'EPSG:3857'),
        tileMatrixSet
      }
    ]
  }
}
