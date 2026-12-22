// Per-feature edits for Map Studio ("apply edits"). Hosted datasets go through
// the versioned sync API one feature at a time, so edits respect row/field
// policies and never overwrite other people's changes. Other layers (local
// imports, OGC snapshots) are edited in memory and saved the usual way.
import { send } from '../services/api/http'
import { tx } from '../i18n'
import type { DatasetFieldSchema, LayerItem } from '../types/map'

export type FeatureEdit =
  | { type: 'add'; feature: GeoJSON.Feature }
  | { type: 'update'; fid: number; feature: GeoJSON.Feature }
  | { type: 'delete'; fid: number }

interface OpResult {
  id: string
  status: 'ok' | 'conflict' | 'denied' | 'error'
  version?: number
  message?: string
}

/** Layer of an external service (WFS …). A saved map does not keep the asset's `config`, only `ogc`. */
export const isServiceLayer = (l: LayerItem) =>
  !!l.ogc || !!l.serviceType || l.config?.kind === 'ogc'

/** Hosted dataset layer whose features live in the features table. */
export const isHostedLayer = (l: LayerItem) =>
  !!l.assetId && !!l.isUserDataset && !isServiceLayer(l)

/** Vector layers with in-memory features that the Edit panel can work on. */
export const isEditableLayer = (l: LayerItem) =>
  l.itemType === 'vector' && !l.isLive && !!l.data && l.sourceType !== 'vector'

/** Drop renderer/editor internals (`__fid`, `__c`, geoman `__gm_*` …). */
export function cleanProps(
  props: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(props ?? {})) if (!k.startsWith('__')) out[k] = v
  return out
}

const uuid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
      })

function failure(r: OpResult | undefined): Error {
  if (!r)
    return new Error(tx('Server tidak merespons edit.', 'The server did not answer the edit.'))
  if (r.status === 'conflict')
    return new Error(
      tx(
        'Fitur ini sudah diubah orang lain. Muat ulang layer lalu coba lagi.',
        'Someone else changed this feature. Reload the layer and try again.'
      )
    )
  if (r.status === 'denied')
    return new Error(
      r.message ||
        tx('Anda tidak boleh mengubah fitur ini.', 'You are not allowed to change this feature.')
    )
  return new Error(r.message || tx('Edit gagal disimpan.', 'The edit could not be saved.'))
}

/**
 * Send one edit for a hosted layer. Returns the feature collection to show
 * afterwards (with server ids/versions), or throws with a readable message.
 */
export async function applyHostedEdit(
  layer: LayerItem,
  edit: FeatureEdit
): Promise<GeoJSON.FeatureCollection> {
  const features = [...(layer.data?.features ?? [])]
  const assetId = layer.assetId!
  const push = async (op: Record<string, unknown>) => {
    const res = await send<{ results: OpResult[] }>('POST', `/api/assets/${assetId}/sync`, {
      ops: [op]
    })
    const r = res.results?.[0]
    if (!r || r.status !== 'ok') throw failure(r)
    return r
  }
  const versionOf = (f: GeoJSON.Feature) => (f as unknown as { version?: number }).version ?? null

  if (edit.type === 'add') {
    const id = uuid()
    const properties = cleanProps(edit.feature.properties)
    const r = await push({
      op: 'upsert',
      id,
      base_version: null,
      geometry: edit.feature.geometry,
      properties
    })
    features.push({
      type: 'Feature',
      id,
      version: r.version,
      geometry: edit.feature.geometry,
      properties
    } as GeoJSON.Feature)
  } else {
    const cur = features[edit.fid]
    if (!cur) throw new Error(tx('Fitur tidak ditemukan.', 'Feature not found.'))
    const id = String(cur.id ?? '')
    if (!/^[0-9a-f-]{36}$/i.test(id))
      throw new Error(
        tx(
          'Fitur belum tersimpan di server. Muat ulang layer.',
          'This feature is not on the server yet. Reload the layer.'
        )
      )
    if (edit.type === 'delete') {
      await push({ op: 'delete', id, base_version: versionOf(cur) })
      features.splice(edit.fid, 1)
    } else {
      const properties = cleanProps(edit.feature.properties)
      const r = await push({
        op: 'upsert',
        id,
        base_version: versionOf(cur),
        geometry: edit.feature.geometry,
        properties
      })
      features[edit.fid] = {
        type: 'Feature',
        id,
        version: r.version,
        geometry: edit.feature.geometry,
        properties
      } as GeoJSON.Feature
    }
  }
  return { type: 'FeatureCollection', features }
}

/** Same edit applied locally (non-hosted layers). */
export function applyLocalEdit(layer: LayerItem, edit: FeatureEdit): GeoJSON.FeatureCollection {
  const features = [...(layer.data?.features ?? [])]
  if (edit.type === 'add')
    features.push({ ...edit.feature, properties: cleanProps(edit.feature.properties) })
  else if (edit.type === 'delete') features.splice(edit.fid, 1)
  else features[edit.fid] = { ...edit.feature, properties: cleanProps(edit.feature.properties) }
  return { type: 'FeatureCollection', features }
}

// ---------------------------------------------------------------- fields

export type EditFieldType = 'text' | 'integer' | 'decimal' | 'boolean' | 'date'

export interface EditField extends DatasetFieldSchema {
  type: EditFieldType
  label: string
}

export function normType(t?: string): EditFieldType {
  const s = String(t ?? '').toLowerCase()
  if (s === 'integer' || s === 'int' || s === 'long' || s === 'short') return 'integer'
  if (s === 'decimal' || s === 'number' || s === 'double' || s === 'float' || s === 'numeric')
    return 'decimal'
  if (s === 'boolean' || s === 'bool') return 'boolean'
  if (s === 'date' || s === 'datetime') return 'date'
  return 'text'
}

/** Fields the attribute form shows: schema order + aliases from the Fields tab; falls back to property keys. */
export function editFields(layer: LayerItem): EditField[] {
  const settings = new Map((layer.fields ?? []).map((f) => [f.name, f]))
  let base: DatasetFieldSchema[] = layer.schema?.length ? layer.schema : []
  if (!base.length) {
    const keys = new Set<string>()
    for (const f of layer.data?.features ?? [])
      for (const k of Object.keys(f.properties ?? {})) if (!k.startsWith('__')) keys.add(k)
    base = [...keys].map((name) => {
      const sample = layer.data?.features.find((f) => f.properties?.[name] != null)?.properties?.[
        name
      ]
      return {
        name,
        dataType:
          typeof sample === 'number' ? 'decimal' : typeof sample === 'boolean' ? 'boolean' : 'text'
      }
    })
  }
  return base
    .filter((f) => f.name && !f.name.startsWith('__'))
    .map((f) => ({
      ...f,
      type: normType(f.dataType),
      label: settings.get(f.name)?.alias || f.alias || f.name
    }))
}

/** Convert a form value to the stored JSON value for the field type. */
export function coerce(field: EditField, raw: unknown): unknown {
  if (raw === '' || raw === undefined || raw === null) return null
  if (field.domain?.type === 'coded') {
    const hit = field.domain.values.find((v) => String(v.code) === String(raw))
    if (hit) return hit.code
  }
  switch (field.type) {
    case 'integer': {
      const n = Number(raw)
      return Number.isFinite(n) ? Math.trunc(n) : null
    }
    case 'decimal': {
      const n = Number(raw)
      return Number.isFinite(n) ? n : null
    }
    case 'boolean':
      return raw === true || raw === 'true' ? true : raw === false || raw === 'false' ? false : null
    default:
      return String(raw)
  }
}

/** Validation message per field (required, range, number). */
export function validate(
  fields: EditField[],
  values: Record<string, unknown>
): Record<string, string> {
  const errs: Record<string, string> = {}
  for (const f of fields) {
    const v = values[f.name]
    const empty = v === null || v === undefined || v === ''
    if (empty) {
      if (f.nullable === false) errs[f.name] = tx('Wajib diisi', 'Required')
      continue
    }
    if ((f.type === 'integer' || f.type === 'decimal') && !Number.isFinite(Number(v)))
      errs[f.name] = tx('Harus angka', 'Must be a number')
    else if (f.type === 'integer' && !Number.isInteger(Number(v)))
      errs[f.name] = tx('Harus bilangan bulat', 'Must be a whole number')
    else if (f.domain?.type === 'range') {
      const n = Number(v)
      if (f.domain.min != null && n < f.domain.min)
        errs[f.name] = tx('Minimal {n}', 'At least {n}', { n: f.domain.min })
      else if (f.domain.max != null && n > f.domain.max)
        errs[f.name] = tx('Maksimal {n}', 'At most {n}', { n: f.domain.max })
    }
  }
  return errs
}
