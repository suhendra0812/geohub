import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { createAsset } from '../../services/api'
import { PageHeader } from '../../components/ui'
import { AssetBasicsCard, useAssetBasics } from '../../components/catalogue/AssetBasics'
import { errMsg } from '../../components/asset/AssetPanels'
import { tx } from '../../i18n'
import '../../components/datasource/datasource.css'

/**
 * Catalogue → Buat aset → Tile Service → XYZ / TMS (`?kind=xyz|tms`): raster tiles from a URL template, read live.
 * (WMTS has a capabilities document and uses the OGC page with `?service=wmts`.)
 */
export function AddTileServicePage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const tms = params.get('kind') === 'tms'
  const basics = useAssetBasics()
  const [url, setUrl] = useState('')
  const [tileSize, setTileSize] = useState('256')
  const [minZoom, setMinZoom] = useState('')
  const [maxZoom, setMaxZoom] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const hasTemplate = /\{z\}/.test(url) && /\{x\}/.test(url) && /\{y\}/.test(url)
  const validUrl = /^https?:\/\//i.test(url.trim()) && hasTemplate
  const missing = [
    !validUrl && tx('URL tile dengan {z}/{x}/{y}', 'a tile URL with {z}/{x}/{y}'),
    !basics.title.trim() && tx('judul', 'title')
  ].filter(Boolean) as string[]
  const zoom = (v: string) =>
    v.trim() === '' ? undefined : Math.max(0, Math.min(24, Math.round(Number(v)) || 0))

  const save = async () => {
    setErr(null)
    setSaving(true)
    const type = tms ? 'TMS' : 'XYZ'
    try {
      const a = await createAsset({
        title: basics.title.trim(),
        description: basics.description.trim(),
        tags: ['tile', type.toLowerCase()],
        type: 'tile',
        access: basics.access,
        folder: basics.folder || undefined,
        config: {
          kind: 'ogc',
          service_type: type,
          url: url.trim(),
          title: basics.title.trim(),
          layers: [
            {
              name: basics.title.trim(),
              title: basics.title.trim(),
              format: 'image/png',
              srs: 'EPSG:3857',
              tileSize: Number(tileSize) === 512 ? 512 : 256,
              minZoom: zoom(minZoom),
              maxZoom: zoom(maxZoom)
            }
          ]
        }
      })
      navigate(`/catalogue/item/${a.id}`)
    } catch (e) {
      setErr(errMsg(e))
      setSaving(false)
    }
  }

  return (
    <div className="page-add-asset ds-page">
      <button className="gh-btn ghost small" onClick={() => navigate(-1)} disabled={saving}>
        <ArrowLeft size={14} strokeWidth={1.75} /> {tx('Kembali', 'Back')}
      </button>
      <PageHeader
        title={
          tms
            ? tx('Layanan TMS baru', 'New TMS service')
            : tx('Layanan XYZ Tiles baru', 'New XYZ tiles service')
        }
        subtitle={
          tms
            ? tx(
                'Tile raster dari URL dengan sumbu Y dari bawah (TMS). Tile dibaca langsung; tidak ada data yang disalin.',
                'Raster tiles from a URL whose Y axis starts at the bottom (TMS). Tiles are read live; no data is copied.'
              )
            : tx(
                'Tile raster dari URL {z}/{x}/{y}, misalnya OpenStreetMap, layanan tile ArcGIS (…/MapServer/tile/{z}/{y}/{x}) atau server tile sendiri. Tile dibaca langsung; tidak ada data yang disalin.',
                'Raster tiles from a {z}/{x}/{y} URL, such as OpenStreetMap, an ArcGIS tile service (…/MapServer/tile/{z}/{y}/{x}) or your own tile server. Tiles are read live; no data is copied.'
              )
        }
      />
      {err && <div className="gh-alert err">{err}</div>}
      <div className="ds-card">
        <fieldset className="ds-form" disabled={saving}>
          <label>
            <span>{tx('URL tile', 'Tile URL')} *</span>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://tiles.example.com/{z}/{x}/{y}.png"
            />
          </label>
          {url.trim() !== '' && !validUrl && (
            <p className="gh-muted small">
              {tx(
                'Alamat harus diawali http(s):// dan memuat {z}, {x} dan {y}.',
                'The address must start with http(s):// and contain {z}, {x} and {y}.'
              )}
            </p>
          )}
          <div className="ds-row">
            <label>
              <span>{tx('Ukuran tile', 'Tile size')}</span>
              <select value={tileSize} onChange={(e) => setTileSize(e.target.value)}>
                <option value="256">256 px</option>
                <option value="512">512 px</option>
              </select>
            </label>
            <label>
              <span>{tx('Zoom minimum', 'Min zoom')}</span>
              <input
                type="number"
                min={0}
                max={24}
                value={minZoom}
                onChange={(e) => setMinZoom(e.target.value)}
                placeholder="0"
              />
            </label>
            <label>
              <span>{tx('Zoom maksimum', 'Max zoom')}</span>
              <input
                type="number"
                min={0}
                max={24}
                value={maxZoom}
                onChange={(e) => setMaxZoom(e.target.value)}
                placeholder="19"
              />
            </label>
          </div>
        </fieldset>
      </div>
      <AssetBasicsCard
        basics={basics}
        titleLabel={tx('Judul layanan', 'Service title')}
        disabled={saving}
      />
      {missing.length > 0 && (
        <p className="gh-muted small">
          {tx('Lengkapi: {list}', 'Still needed: {list}', { list: missing.join(', ') })}
        </p>
      )}
      <div>
        <button
          className="gh-btn"
          disabled={saving || missing.length > 0}
          onClick={() => void save()}
        >
          {saving ? tx('Menyimpan…', 'Saving…') : tx('Simpan layanan', 'Save service')}
        </button>
      </div>
    </div>
  )
}
