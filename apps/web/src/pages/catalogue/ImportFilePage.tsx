import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, FileUp } from 'lucide-react'
import { fetchFolders, type ContentFolder } from '../../services/api'
import {
  FILE_IMPORT_EXTENSIONS,
  createUpload,
  getImport,
  inspect,
  putFile,
  startImport,
  type FileImport,
  type GeometryFamily,
  type GeometryMode,
  type ImportBody,
  type ImportResult,
  type InspectLayer
} from '../../services/api/fileImports'
import { can } from '../../types/portal'
import { useAuth } from '../../auth'
import { useLanguage } from '../../i18n'
import { PageHeader } from '../../components/ui'
import '../../components/datasource/datasource.css'

const POLL_MS = 1500
const FAMILIES: GeometryFamily[] = ['point', 'line', 'polygon']
const ACCEPT = FILE_IMPORT_EXTENSIONS.map((e) => `.${e}`).join(',')

type Phase = 'pick' | 'uploading' | 'inspecting' | 'layers' | 'importing' | 'done'
type Access = 'private' | 'org' | 'public'
type TabularMode = 'xy' | 'wkt' | 'none'

const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''
const isTabularFile = (name: string) => ['csv', 'xlsx'].includes(extOf(name))
const stem = (name: string) => name.replace(/\.[^.]+$/, '') || name
const presentFamilies = (l: InspectLayer) => FAMILIES.filter((f) => (l.families[f] ?? 0) > 0)

/** The CRS input's starting value for a layer: its EPSG code, EPSG:4326 for a CSV/XLSX sheet
 *  without one (the API needs a CRS for geometry), or empty. */
function initialCrs(l: InspectLayer): string {
  if (l.crs?.epsg) return `EPSG:${l.crs.epsg}`
  if (l.geometry_columns && !l.crs) return 'EPSG:4326'
  return ''
}

/** Catalogue → Buat aset → Impor file → Impor dari berkas: one layer of a geodata file into a new dataset. */
export function ImportFilePage() {
  const { tx } = useLanguage()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const toMapStudio = params.get('return') === 'map-studio'

  const [phase, setPhase] = useState<Phase>('pick')
  const [err, setErr] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [upload, setUpload] = useState<{ id: string; filename: string } | null>(null)
  const [layers, setLayers] = useState<InspectLayer[]>([])
  /** A layer whose re-inspection failed: its details on screen are stale until it succeeds. */
  const [failedLayer, setFailedLayer] = useState<string | null>(null)
  const [layerName, setLayerName] = useState('')
  /** CRS input per layer, kept across layer switches and failed inspections. */
  const [crsByLayer, setCrsByLayer] = useState<Record<string, string>>({})
  /** The CRS each layer was last inspected with, so only a changed value re-inspects. */
  const inspectedCrs = useRef<Record<string, string>>({})
  const [tabMode, setTabMode] = useState<TabularMode>('xy')
  const [xCol, setXCol] = useState('')
  const [yCol, setYCol] = useState('')
  const [wktCol, setWktCol] = useState('')
  const [family, setFamily] = useState<GeometryFamily | ''>('')
  const [title, setTitle] = useState('')
  const [titleTouched, setTitleTouched] = useState(false)
  const [description, setDescription] = useState('')
  const [folders, setFolders] = useState<ContentFolder[]>([])
  const [folder, setFolder] = useState('')
  const [access, setAccess] = useState<Access>('private')
  const [result, setResult] = useState<ImportResult | null>(null)
  /** Families already imported per layer from this upload. */
  const [imported, setImported] = useState<Record<string, GeometryFamily[]>>({})
  const [lastImport, setLastImport] = useState<{
    layer: string
    family: GeometryFamily | null
  } | null>(null)

  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    fetchFolders()
      .then((r) => alive.current && setFolders(r.folders))
      .catch(() => {})
  }, [])

  /** Polls the upload until its job ends; null when the page was left meanwhile. */
  const waitForJob = useCallback(async (id: string): Promise<FileImport | null> => {
    for (;;) {
      await new Promise((r) => setTimeout(r, POLL_MS))
      if (!alive.current) return null
      const u = await getImport(id)
      if (u.status !== 'queued' && u.status !== 'running') return u
    }
  }, [])

  const layer = layers.find((l) => l.name === layerName) ?? null
  const tabular = !!layer?.geometry_columns
  const crs = layer ? (crsByLayer[layer.name] ?? '') : ''

  /** Sets the per-layer form defaults when a layer is chosen. */
  const selectLayer = useCallback(
    (
      l: InspectLayer,
      filename: string,
      many: boolean,
      done: Record<string, GeometryFamily[]> = {}
    ) => {
      setLayerName(l.name)
      setCrsByLayer((prev) => (l.name in prev ? prev : { ...prev, [l.name]: initialCrs(l) }))
      const gc = l.geometry_columns
      if (gc) {
        setXCol(gc.x ?? '')
        setYCol(gc.y ?? '')
        setWktCol(gc.wkt ?? '')
        setTabMode(gc.x && gc.y ? 'xy' : gc.wkt ? 'wkt' : 'none')
      }
      const left = presentFamilies(l).filter((f) => !(done[l.name] ?? []).includes(f))
      // With several families left the user picks one deliberately.
      setFamily(left.length === 1 ? left[0] : '')
      if (!titleTouched) setTitle(many ? l.name : stem(filename))
    },
    [titleTouched]
  )

  /** Runs an inspection and applies its outcome. A layer inspection that fails marks that
   *  layer stale; a whole-file inspection that fails goes back to picking a file. */
  const runInspect = useCallback(
    async (id: string, filename: string, opts: { s_srs?: string; layer?: string }) => {
      setErr(null)
      if (!opts.layer) setPhase('inspecting')
      try {
        await inspect(id, opts)
        const u = await waitForJob(id)
        if (!u) return
        if (u.status === 'error' || !u.inspect) {
          setErr(
            u.message || tx('Berkas tidak dapat diperiksa.', 'The file could not be inspected.')
          )
          if (opts.layer) setFailedLayer(opts.layer)
          else {
            setLayers([])
            setPhase('pick')
          }
          return
        }
        const ls = u.inspect.layers
        setLayers(ls)
        setFailedLayer(null)
        if (opts.layer) {
          inspectedCrs.current[opts.layer] = opts.s_srs ?? ''
        } else {
          inspectedCrs.current = Object.fromEntries(ls.map((l) => [l.name, opts.s_srs ?? '']))
          if (ls.length === 0) {
            setErr(tx('Berkas tidak berisi lapisan.', 'The file has no layers.'))
            setPhase('pick')
            return
          }
          selectLayer(ls[0], filename, ls.length > 1)
          setPhase('layers')
        }
      } catch (e) {
        setErr((e as Error).message)
        if (opts.layer) setFailedLayer(opts.layer)
        else setPhase('pick')
      }
    },
    [waitForJob, selectLayer, tx]
  )

  const onFile = async (file: File) => {
    if (!(FILE_IMPORT_EXTENSIONS as readonly string[]).includes(extOf(file.name))) {
      setErr(
        tx(
          'Jenis berkas tidak didukung (yang didukung: {list}).',
          'Unsupported file type (supported: {list}).',
          { list: FILE_IMPORT_EXTENSIONS.join(', ') }
        )
      )
      return
    }
    setErr(null)
    setProgress(0)
    setUpload(null)
    setFailedLayer(null)
    setPhase('uploading')
    setLayers([])
    setCrsByLayer({})
    setImported({})
    setResult(null)
    setTitleTouched(false)
    try {
      const slot = await createUpload(file.name, file.size)
      await putFile(slot.upload_url, slot.headers, file, setProgress)
      if (!alive.current) return
      setUpload({ id: slot.id, filename: file.name })
      // CSV/XLSX rarely declare a CRS: inspect with WGS 84 so sample features are returned.
      await runInspect(slot.id, file.name, isTabularFile(file.name) ? { s_srs: 'EPSG:4326' } : {})
    } catch (e) {
      setErr((e as Error).message)
      setPhase('pick')
    }
  }

  const [reinspecting, setReinspecting] = useState(false)
  /** Re-inspects the layer when its CRS input changed since the last inspection (or failed). */
  const commitCrs = async () => {
    if (!upload || !layer || reinspecting) return
    const value = crs.trim()
    if (value === (inspectedCrs.current[layer.name] ?? '') && failedLayer !== layer.name) return
    setReinspecting(true)
    try {
      await runInspect(upload.id, upload.filename, {
        layer: layer.name,
        ...(value ? { s_srs: value } : {})
      })
    } finally {
      if (alive.current) setReinspecting(false)
    }
  }

  const familyLabel = (f: GeometryFamily | 'collection' | 'none') =>
    ({
      point: tx('titik', 'point'),
      line: tx('garis', 'line'),
      polygon: tx('poligon', 'polygon'),
      collection: tx('koleksi geometri (dilewati)', 'geometry collection (skipped)'),
      none: tx('tanpa geometri', 'no geometry')
    })[f]

  const fieldNames = useMemo(() => (layer ? layer.fields.map((f) => f.name) : []), [layer])
  const families = layer ? presentFamilies(layer) : []
  const geometry: GeometryMode = !tabular
    ? { mode: 'native' }
    : tabMode === 'xy'
      ? { mode: 'xy', x: xCol, y: yCol }
      : tabMode === 'wkt'
        ? { mode: 'wkt', column: wktCol }
        : { mode: 'none' }
  const hasGeometry = geometry.mode !== 'none'
  // A WKT column may hold any family; when inspection counted none, offer all three.
  const familyOptions = geometry.mode === 'wkt' && families.length === 0 ? FAMILIES : families
  const familyPicker = hasGeometry && geometry.mode !== 'xy' && familyOptions.length > 1
  // A layer with a declared CRS needs no input; otherwise geometry needs one.
  const crsRequired = hasGeometry && !layer?.crs

  const missing: string[] = []
  if (!layer) missing.push(tx('lapisan', 'layer'))
  if (layer && failedLayer === layer.name)
    missing.push(tx('pemeriksaan lapisan yang berhasil', 'a successful layer inspection'))
  if (crsRequired && !crs.trim()) missing.push('CRS')
  if (geometry.mode === 'xy' && (!xCol || !yCol)) missing.push(tx('kolom X/Y', 'X/Y columns'))
  if (geometry.mode === 'wkt' && !wktCol) missing.push(tx('kolom WKT', 'WKT column'))
  if (geometry.mode === 'native' && families.length === 0) {
    missing.push(
      tx(
        'geometri titik, garis atau poligon di lapisan',
        'point, line or polygon geometry in the layer'
      )
    )
  }
  if (familyPicker && !family) missing.push(tx('jenis geometri', 'geometry type'))
  if (!title.trim()) missing.push(tx('judul', 'title'))

  const runImport = async () => {
    if (!upload || !layer || missing.length > 0) return
    const chosenFamily = !hasGeometry
      ? null
      : geometry.mode === 'xy'
        ? 'point'
        : familyPicker
          ? (family as GeometryFamily)
          : (families[0] ?? null)
    const body: ImportBody = {
      layer: layer.name,
      geometry,
      title: title.trim(),
      access,
      ...(crs.trim() ? { s_srs: crs.trim() } : {}),
      ...(familyPicker && family ? { family } : {}),
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(folder ? { folder } : {})
    }
    setErr(null)
    setPhase('importing')
    try {
      await startImport(upload.id, body)
      const u = await waitForJob(upload.id)
      if (!u) return
      if (u.status === 'error' || !u.result) {
        // Keep every setting so the user can fix it and retry.
        setErr(u.message || tx('Impor gagal.', 'The import failed.'))
        setPhase('layers')
        return
      }
      const done = {
        ...imported,
        [layer.name]: [...(imported[layer.name] ?? []), ...(chosenFamily ? [chosenFamily] : [])]
      }
      setImported(done)
      setLastImport({ layer: layer.name, family: chosenFamily })
      setResult(u.result)
      setPhase('done')
      if (toMapStudio && hasGeometry && u.result.warnings.length === 0) {
        navigate(`/apps/map-studio?add=${encodeURIComponent(u.result.dataset_id)}`)
      }
    } catch (e) {
      setErr((e as Error).message)
      setPhase('layers')
    }
  }

  const remaining = (l: InspectLayer) =>
    presentFamilies(l).filter((f) => !(imported[l.name] ?? []).includes(f))
  const lastLayer = lastImport ? layers.find((l) => l.name === lastImport.layer) : undefined
  const canImportOther =
    !!lastLayer &&
    !lastLayer.geometry_columns &&
    lastImport?.family != null &&
    remaining(lastLayer).length > 0

  const importOther = () => {
    if (!lastLayer || !upload) return
    const left = remaining(lastLayer)
    setLayerName(lastLayer.name)
    setFamily(left[0] ?? '')
    setTitle(
      `${layers.length > 1 ? lastLayer.name : stem(upload.filename)} (${familyLabel(left[0])})`
    )
    setTitleTouched(true)
    setResult(null)
    setErr(null)
    setPhase('layers')
  }

  const canOrg = can(user, 'share:org')
  const canPublic = can(user, 'share:public')
  const busy = phase === 'uploading' || phase === 'inspecting' || phase === 'importing'

  return (
    <div className="page-add-asset ds-page">
      <button
        className="gh-btn ghost small"
        onClick={() => navigate(-1)}
        disabled={phase === 'importing'}
      >
        <ArrowLeft size={14} strokeWidth={1.75} /> {tx('Kembali', 'Back')}
      </button>
      <PageHeader
        title={tx('Impor dari berkas', 'Import from file')}
        subtitle={tx(
          'Buat dataset baru dari Shapefile (zip), GeoPackage, KML/KMZ, CSV, XLSX, DXF atau GeoJSON.',
          'Create a new dataset from a Shapefile (zip), GeoPackage, KML/KMZ, CSV, XLSX, DXF or GeoJSON file.'
        )}
      />
      {err && <div className="gh-alert err">{err}</div>}

      {/* 1. Pick a file and upload it */}
      {(phase === 'pick' || phase === 'uploading') && (
        <div className="ds-card">
          <label className="ds-form">
            <span>{tx('Berkas', 'File')} *</span>
            <input
              type="file"
              accept={ACCEPT}
              disabled={phase === 'uploading'}
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void onFile(f)
              }}
            />
          </label>
          <p className="gh-muted small">
            {tx(
              'Didukung: {list}. Zip berisi satu atau beberapa Shapefile.',
              'Supported: {list}. A zip holds one or more Shapefiles.',
              {
                list: FILE_IMPORT_EXTENSIONS.join(', ')
              }
            )}
          </p>
          {phase === 'uploading' && (
            <div>
              <div className="progress">
                <div style={{ width: `${progress}%` }} />
              </div>
              <div className="progress-legend">
                <span>{tx('Mengunggah…', 'Uploading…')}</span>
                <span>{progress}%</span>
              </div>
            </div>
          )}
          {phase === 'pick' && upload && err && (
            <button
              className="gh-btn ghost small"
              onClick={() =>
                void runInspect(
                  upload.id,
                  upload.filename,
                  isTabularFile(upload.filename) ? { s_srs: 'EPSG:4326' } : {}
                )
              }
            >
              {tx('Periksa lagi {name}', 'Inspect {name} again', { name: upload.filename })}
            </button>
          )}
        </div>
      )}

      {/* 2. Inspecting */}
      {phase === 'inspecting' && (
        <div className="ds-card">
          <p>{tx('Memeriksa {name}…', 'Inspecting {name}…', { name: upload?.filename ?? '' })}</p>
        </div>
      )}

      {/* 3 + 4. Layer settings, then title, folder and access */}
      {(phase === 'layers' || phase === 'importing') && upload && (
        <>
          <div className="ds-card">
            <div className="ds-card-head">
              <strong>
                <FileUp size={14} strokeWidth={1.75} /> {upload.filename}
              </strong>
              <button
                className="gh-btn ghost small"
                disabled={busy}
                onClick={() => {
                  setUpload(null)
                  setLayers([])
                  setFailedLayer(null)
                  setErr(null)
                  setPhase('pick')
                }}
              >
                {tx('Pilih berkas lain', 'Choose another file')}
              </button>
            </div>

            <fieldset className="ds-form" disabled={busy || reinspecting}>
              <legend>{tx('Lapisan', 'Layer')}</legend>
              {layers.map((l) => (
                <label key={l.name} className="ds-radio">
                  <input
                    type="radio"
                    name="layer"
                    checked={l.name === layerName}
                    onChange={() => selectLayer(l, upload.filename, layers.length > 1, imported)}
                  />
                  <span>
                    <strong>{l.name}</strong>{' '}
                    <span className="gh-muted small">
                      {tx('{n} fitur', '{n} features', { n: l.count })}
                      {(['point', 'line', 'polygon', 'collection', 'none'] as const)
                        .filter((f) => (l.families[f] ?? 0) > 0)
                        .map((f) => ` · ${l.families[f]} ${familyLabel(f)}`)
                        .join('')}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>

            {layer && (
              <div className="ds-form">
                {tabular && (
                  <fieldset className="ds-form" disabled={busy}>
                    <legend>{tx('Geometri', 'Geometry')}</legend>
                    <label className="ds-radio">
                      <input
                        type="radio"
                        name="tabmode"
                        checked={tabMode === 'xy'}
                        onChange={() => setTabMode('xy')}
                      />
                      {tx('Kolom X/Y (titik)', 'X/Y columns (points)')}
                    </label>
                    {tabMode === 'xy' && (
                      <div className="ds-row" style={{ display: 'flex', gap: 8 }}>
                        <label>
                          <span>{tx('X (bujur)', 'X (longitude)')}</span>
                          <select value={xCol} onChange={(e) => setXCol(e.target.value)}>
                            <option value="">—</option>
                            {fieldNames.map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          <span>{tx('Y (lintang)', 'Y (latitude)')}</span>
                          <select value={yCol} onChange={(e) => setYCol(e.target.value)}>
                            <option value="">—</option>
                            {fieldNames.map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}
                    <label className="ds-radio">
                      <input
                        type="radio"
                        name="tabmode"
                        checked={tabMode === 'wkt'}
                        onChange={() => setTabMode('wkt')}
                      />
                      {tx('Kolom WKT', 'WKT column')}
                    </label>
                    {tabMode === 'wkt' && (
                      <div className="ds-row">
                        <select value={wktCol} onChange={(e) => setWktCol(e.target.value)}>
                          <option value="">—</option>
                          {fieldNames.map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <label className="ds-radio">
                      <input
                        type="radio"
                        name="tabmode"
                        checked={tabMode === 'none'}
                        onChange={() => setTabMode('none')}
                      />
                      {tx('Tanpa geometri (tabel)', 'No geometry (table)')}
                    </label>
                  </fieldset>
                )}

                {hasGeometry && (
                  <label>
                    <span>
                      {tx('CRS sumber', 'Source CRS')}
                      {crsRequired ? ' *' : ''}
                    </span>
                    <input
                      value={crs}
                      disabled={busy}
                      placeholder={
                        layer.crs ? tx('CRS dari berkas', 'CRS from the file') : 'EPSG:32748'
                      }
                      onChange={(e) =>
                        setCrsByLayer((prev) => ({ ...prev, [layer.name]: e.target.value }))
                      }
                      onBlur={() => void commitCrs()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          void commitCrs()
                        }
                      }}
                    />
                    <span className="gh-muted small">
                      {layer.crs
                        ? tx(
                            'Dari berkas: {crs}. Ubah hanya jika keliru.',
                            'From the file: {crs}. Change it only if it is wrong.',
                            {
                              crs: layer.crs.epsg ? `EPSG:${layer.crs.epsg}` : 'WKT'
                            }
                          )
                        : tx(
                            'Berkas tidak menyebut CRS. Isi kode EPSG (mis. EPSG:32748) atau WKT.',
                            'The file does not state a CRS. Enter an EPSG code (e.g. EPSG:32748) or WKT.'
                          )}
                    </span>
                  </label>
                )}

                {familyPicker && (
                  <fieldset className="ds-form" disabled={busy}>
                    <legend>
                      {tx('Jenis geometri yang diimpor', 'Geometry type to import')} *
                    </legend>
                    {familyOptions.map((f) => (
                      <label key={f} className="ds-radio">
                        <input
                          type="radio"
                          name="family"
                          checked={family === f}
                          onChange={() => setFamily(f)}
                        />
                        <span>
                          {familyLabel(f)} ({layer.families[f]})
                        </span>
                        {(imported[layer.name] ?? []).includes(f) && (
                          <small className="gh-muted">
                            {tx('sudah diimpor', 'already imported')}
                          </small>
                        )}
                      </label>
                    ))}
                    <span className="gh-muted small">
                      {tx(
                        'Satu dataset hanya menampung satu jenis geometri; jenis lain bisa diimpor sesudahnya.',
                        'A dataset holds one geometry type; import the others afterwards.'
                      )}
                    </span>
                  </fieldset>
                )}

                {reinspecting && (
                  <p className="gh-muted small">
                    {tx('Memeriksa lapisan…', 'Inspecting the layer…')}
                  </p>
                )}
                {failedLayer === layer.name ? (
                  <p className="gh-muted small">
                    {tx(
                      'Pemeriksaan lapisan ini gagal. Perbaiki CRS lalu tekan Enter untuk memeriksa lagi.',
                      'Inspecting this layer failed. Fix the CRS and press Enter to inspect it again.'
                    )}
                  </p>
                ) : (
                  <>
                    <div>
                      <span>{tx('Kolom ({n})', 'Fields ({n})', { n: layer.fields.length })}</span>
                      {layer.fields.length === 0 ? (
                        <p className="gh-muted small">
                          {tx('Tidak ada kolom atribut.', 'No attribute fields.')}
                        </p>
                      ) : (
                        <table className="add-asset-review-table">
                          <thead>
                            <tr>
                              <th>{tx('Nama', 'Name')}</th>
                              <th>{tx('Tipe di berkas', 'Type in the file')}</th>
                              <th>{tx('Tipe GeoHub', 'GeoHub type')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {layer.fields.map((f) => (
                              <tr key={f.name}>
                                <td>{f.name}</td>
                                <td>{f.source_type}</td>
                                <td>{f.type}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                    <SampleList layer={layer} />
                  </>
                )}
              </div>
            )}
          </div>

          <div className="ds-card">
            <fieldset className="ds-form" disabled={busy}>
              <label>
                <span>{tx('Judul dataset', 'Dataset title')} *</span>
                <input
                  value={title}
                  maxLength={200}
                  onChange={(e) => {
                    setTitle(e.target.value)
                    setTitleTouched(true)
                  }}
                />
              </label>
              <label>
                <span>{tx('Deskripsi', 'Description')}</span>
                <textarea
                  value={description}
                  rows={2}
                  maxLength={10000}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              <label>
                <span>{tx('Folder', 'Folder')}</span>
                <select value={folder} onChange={(e) => setFolder(e.target.value)}>
                  <option value="">{tx('(Akar konten saya)', '(My content root)')}</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{tx('Akses', 'Access')}</span>
                <select value={access} onChange={(e) => setAccess(e.target.value as Access)}>
                  <option value="private">{tx('Pribadi', 'Private')}</option>
                  {canOrg && <option value="org">{tx('Organisasi', 'Organization')}</option>}
                  {canPublic && <option value="public">{tx('Publik', 'Public')}</option>}
                </select>
              </label>
            </fieldset>
            {missing.length > 0 && phase === 'layers' && (
              <p className="gh-muted small">
                {tx('Lengkapi: {list}', 'Still needed: {list}', { list: missing.join(', ') })}
              </p>
            )}
            <button
              className="gh-btn"
              disabled={busy || reinspecting || missing.length > 0}
              onClick={() => void runImport()}
            >
              {phase === 'importing' ? tx('Mengimpor…', 'Importing…') : tx('Impor', 'Import')}
            </button>
          </div>
        </>
      )}

      {/* 6. Done */}
      {phase === 'done' && result && (
        <div className="ds-card">
          <strong>
            {tx('Impor selesai: {n} fitur ditambahkan.', 'Import finished: {n} features added.', {
              n: result.added
            })}
          </strong>
          {result.warnings.length > 0 && (
            <div className="gh-alert">
              <strong>{tx('Peringatan', 'Warnings')}</strong>
              <ul>
                {result.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link className="gh-btn" to={`/catalogue/item/${result.dataset_id}`}>
              {tx('Buka dataset', 'Open the dataset')}
            </Link>
            {toMapStudio && lastImport?.family && (
              <Link
                className="gh-btn"
                to={`/apps/map-studio?add=${encodeURIComponent(result.dataset_id)}`}
              >
                {tx('Tambahkan ke peta', 'Add to the map')}
              </Link>
            )}
            {canImportOther && (
              <button className="gh-btn ghost" onClick={importOther}>
                {tx('Impor jenis lain dari berkas ini', 'Import another type from this file')}
              </button>
            )}
            {layers.length > 1 && (
              <button
                className="gh-btn ghost"
                onClick={() => {
                  setResult(null)
                  setTitleTouched(false)
                  setPhase('layers')
                }}
              >
                {tx('Impor lapisan lain', 'Import another layer')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** The sample features' attributes (the API gives up to five, in EPSG:4326). */
function SampleList({ layer }: { layer: InspectLayer }) {
  const { tx } = useLanguage()
  if (layer.sample.length === 0) {
    return (
      <p className="gh-muted small">
        {tx(
          'Contoh fitur belum tersedia (CRS belum diketahui).',
          'No sample features yet (the CRS is unknown).'
        )}
      </p>
    )
  }
  const cols = layer.fields.slice(0, 6).map((f) => f.name)
  return (
    <div>
      <span>{tx('Contoh fitur', 'Sample features')}</span>
      <table className="add-asset-review-table">
        <thead>
          <tr>
            <th>{tx('Geometri', 'Geometry')}</th>
            {cols.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {layer.sample.map((f, i) => (
            <tr key={i}>
              <td>{f.geometry?.type ?? '—'}</td>
              {cols.map((c) => {
                const v = f.properties?.[c]
                return <td key={c}>{v == null ? '—' : String(v)}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
