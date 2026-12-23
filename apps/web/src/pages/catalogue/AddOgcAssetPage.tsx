import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useLanguage, tx } from '../../i18n'
import { TranslationKey } from '../../i18n/translations'
import { OgcServiceType } from '../../types/map'
import {
  buildOgcAssetConfig,
  buildWfsLayer,
  defaultFormat,
  detectServiceType,
  fetchCapabilities,
  OgcCapabilities,
  OgcLayerMeta
} from '../../services/ogc'
import { createAsset } from '../../services/api'
import { Pager, usePages } from '../../components/ui'
import { basicsStep, useAssetBasics } from '../../components/catalogue/AssetBasics'
import {
  CreatePage,
  Facts,
  PreviewPanel,
  StepForm,
  useCancel
} from '../../components/catalogue/StepForm'

const SERVICE_OPTIONS: { value: OgcServiceType; desc: TranslationKey }[] = [
  { value: 'WFS', desc: 'addOgc.wfsDesc' },
  { value: 'WMS', desc: 'addOgc.wmsDesc' }
]

/**
 * Catalogue → Buat Baru → Layanan eksternal → Layanan OGC (WMS/WFS), or → Tile Service → Layanan WMTS (`?service=wmts`):
 * a live, read-only layer from the server; same layout as the other new-asset pages. WMTS is saved as a Tile Service item.
 */
export function AddOgcAssetPage() {
  const { t } = useLanguage()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const tile = params.get('service') === 'wmts'
  const cancel = useCancel()
  const basics = useAssetBasics()

  const [serviceType, setServiceType] = useState<OgcServiceType>(tile ? 'WMTS' : 'WMS')
  const [url, setUrl] = useState('')
  const [caps, setCaps] = useState<OgcCapabilities | null>(null)
  const [selectedLayer, setSelectedLayer] = useState<OgcLayerMeta | null>(null)
  const [connectError, setConnectError] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const layerPages = usePages(caps?.layers ?? [], caps ? url : '')

  /** Another server or service: the layers found belong to the old one. */
  const forget = () => {
    setCaps(null)
    setSelectedLayer(null)
    setConnectError('')
  }

  const handleConnect = async (): Promise<boolean> => {
    setConnectError('')
    setCaps(null)
    setSelectedLayer(null)
    try {
      if (!/^https?:\/\//i.test(url.trim())) throw new Error(t('addOgc.notConnected'))
      const found = detectServiceType(url)
      if (!tile && found === 'WMTS')
        throw new Error(
          tx(
            'Ini layanan WMTS. Tambahkan lewat Buat Baru → Layanan tile → Layanan WMTS.',
            'This is a WMTS service. Add it via Create → Tile service → WMTS service.'
          )
        )
      const detected = tile ? 'WMTS' : found || serviceType
      const result = await fetchCapabilities(url, detected)
      setCaps(result)
      setSelectedLayer(result.layers[0] || null)
      if (result.layers[0]?.title && !basics.title) basics.setTitle(result.layers[0].title)
      return true
    } catch (e) {
      setConnectError(e instanceof Error ? e.message : String(e))
      return false
    }
  }

  const pickLayer = (meta: OgcLayerMeta) => {
    setSelectedLayer(meta)
    if (meta.title) basics.setTitle(meta.title)
  }

  const handleSubmit = async () => {
    if (!caps || !selectedLayer) return
    setError('')
    setSaving(true)
    try {
      const format = defaultFormat(selectedLayer.formats || caps.formats)
      const style = selectedLayer.styles?.[0]
      const srs = caps.serviceType === 'WFS' ? selectedLayer.crs?.[0] || 'EPSG:4326' : 'EPSG:3857'

      let geometryType: string | undefined
      let featureCount: number | undefined
      if (caps.serviceType === 'WFS') {
        try {
          const layer = await buildWfsLayer(caps, selectedLayer)
          geometryType = layer.geometryType
          featureCount = layer.data?.features?.length || 0
        } catch {
          geometryType = 'Point'
          featureCount = 0
        }
      }

      const config = buildOgcAssetConfig(
        {
          service: caps,
          layer: selectedLayer,
          format,
          style,
          srs,
          tileMatrixSet: selectedLayer.tileMatrixSets?.[0]
        },
        { geometryType, featureCount }
      )

      const a = await createAsset({
        title: basics.title.trim(),
        description: basics.description.trim(),
        tags: [tile ? 'tile' : 'ogc', caps.serviceType.toLowerCase()],
        type: tile ? 'tile' : 'service',
        access: basics.access,
        folder: basics.folder || undefined,
        config
      })
      navigate(`/catalogue/item/${a.id}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : t('addOgc.submitError'))
      setSaving(false)
    }
  }

  return (
    <CreatePage
      title={
        tile
          ? tx('Layanan WMTS baru', 'New WMTS service')
          : tx('Layanan OGC baru', 'New OGC service')
      }
      subtitle={
        tile
          ? tx(
              'Hubungkan server WMTS lalu pilih satu layer. Tile dibaca langsung dari server; tidak ada data yang disalin.',
              'Connect a WMTS server and pick a layer. Tiles are read live from the server; no data is copied.'
            )
          : tx(
              'Hubungkan server WMS atau WFS lalu pilih satu layer. Layer dibaca langsung dari server; tidak ada data yang disalin.',
              'Connect a WMS or WFS server and pick a layer. The layer is read live from the server; no data is copied.'
            )
      }
      error={error}
    >
      <StepForm
        busy={saving}
        submitLabel={tx('Simpan layanan', 'Save service')}
        busyLabel={tx('Menyimpan…', 'Saving…')}
        onSubmit={() => void handleSubmit()}
        onCancel={cancel}
        steps={[
          {
            id: 'server',
            title: tx('Server', 'Server'),
            missing: url.trim() ? [] : [tx('URL layanan', 'the service URL')],
            next: caps
              ? undefined
              : {
                  label: t('addOgc.connect'),
                  busyLabel: t('addOgc.connecting'),
                  run: handleConnect
                },
            body: (
              <div className="ds-form">
                {!tile && (
                  <div
                    className="ds-options"
                    role="radiogroup"
                    aria-label={t('sidebar.ogc.serviceType')}
                  >
                    {SERVICE_OPTIONS.map((opt) => (
                      <label key={opt.value} className="ds-radio">
                        <input
                          type="radio"
                          name="ogc-type"
                          checked={serviceType === opt.value}
                          onChange={() => (setServiceType(opt.value), forget())}
                        />
                        <strong>{opt.value}</strong>
                        <small className="gh-muted">{t(opt.desc)}</small>
                      </label>
                    ))}
                  </div>
                )}
                <label>
                  <span>{t('addOgc.urlLabel')} *</span>
                  <input
                    type="url"
                    value={url}
                    onChange={(e) => (setUrl(e.target.value), forget())}
                    placeholder="https://server.example.com/geoserver/wms"
                  />
                </label>
                {connectError && (
                  <div className="gh-alert err" role="alert">
                    {connectError}
                  </div>
                )}
              </div>
            ),
            review: caps && (
              <Facts
                rows={[
                  [tx('Server', 'Server'), caps.title],
                  [tx('Layanan', 'Service'), caps.serviceType],
                  ['URL', url.trim()]
                ]}
              />
            )
          },
          {
            id: 'layer',
            title: 'Layer',
            missing: selectedLayer ? [] : ['layer'],
            body: caps && (
              <>
                {caps.layers.length === 0 ? (
                  <p className="gh-muted small">{t('sidebar.ogc.noneAvailable')}</p>
                ) : (
                  <div className="ds-form" role="radiogroup" aria-label="Layer">
                    {layerPages.shown.map((meta) => (
                      <label key={meta.name} className="ds-radio">
                        <input
                          type="radio"
                          name="ogc-layer"
                          checked={selectedLayer?.name === meta.name}
                          onChange={() => pickLayer(meta)}
                        />
                        <span>
                          <strong>{meta.title || meta.name}</strong>{' '}
                          <span className="gh-muted small">{meta.name}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
                <Pager {...layerPages.pager} />
                {selectedLayer && (
                  <PreviewPanel title={tx('Layer terpilih', 'Selected layer')}>
                    <LayerFacts layer={selectedLayer} />
                  </PreviewPanel>
                )}
              </>
            ),
            review: selectedLayer && <LayerFacts layer={selectedLayer} />
          },
          basicsStep(basics, tile ? 'tile' : 'service', {
            titleLabel: tx('Judul layanan', 'Service title')
          })
        ]}
      />
    </CreatePage>
  )
}

function LayerFacts({ layer }: { layer: OgcLayerMeta }) {
  return (
    <Facts
      rows={[
        [tx('Judul', 'Title'), layer.title],
        [tx('Nama', 'Name'), layer.name],
        ['CRS', layer.crs?.slice(0, 4).join(', ')],
        [tx('Format', 'Format'), layer.formats?.slice(0, 4).join(', ')]
      ]}
    />
  )
}
