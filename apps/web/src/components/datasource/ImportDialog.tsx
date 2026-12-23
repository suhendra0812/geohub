import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { importDsResource, SCHEDULES, type DsInfo, type ImportSchedule } from '../../services/api'
import type { PortalAsset } from '../../types/portal'
import { tx } from '../../i18n'
import { Modal } from '../ui/Modal'
import { Facts, StepForm } from '../catalogue/StepForm'

export const scheduleLabel = (s: ImportSchedule): string =>
  ({
    manual: tx('Manual', 'Manual'),
    '15m': tx('Tiap 15 menit', 'Every 15 minutes'),
    '1h': tx('Tiap jam', 'Hourly'),
    '6h': tx('Tiap 6 jam', 'Every 6 hours'),
    '24h': tx('Harian', 'Daily')
  })[s]

/** "Impor sebagai dataset": key, geometry and schedule for a new imported dataset. */
export function ImportDialog({
  source,
  resource,
  info,
  onClose
}: {
  source: PortalAsset
  resource: { id: string; name: string }
  info: DsInfo
  onClose: () => void
}) {
  const navigate = useNavigate()
  const keys = [
    ...info.key_candidates,
    ...info.fields.map((f) => f.name).filter((n) => !info.key_candidates.includes(n))
  ]
  const [title, setTitle] = useState(resource.name)
  const [key, setKey] = useState(info.key_candidates[0] ?? '')
  const [withGeom, setWithGeom] = useState(Boolean(info.geometry))
  const [schedule, setSchedule] = useState<ImportSchedule>('24h')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const go = async () => {
    setBusy(true)
    setErr(null)
    try {
      const r = await importDsResource(source.id, {
        title: title.trim(),
        resource: resource.id,
        key_field: key,
        geometry_field: withGeom && info.geometry ? info.geometry.field : undefined,
        schedule
      })
      navigate(`/catalogue/item/${r.dataset_id}?tab=settings&section=import`)
    } catch (e) {
      setErr((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal title={tx('Impor sebagai dataset', 'Import as dataset')} onClose={onClose} busy={busy}>
      {err && <div className="gh-alert err">{err}</div>}
      <StepForm
        busy={busy}
        submitLabel={tx('Impor', 'Import')}
        busyLabel={tx('Mengimpor…', 'Importing…')}
        onSubmit={() => void go()}
        onCancel={onClose}
        steps={[
          {
            id: 'rows',
            title: tx('Data', 'Data'),
            missing: key ? [] : [tx('kunci baris', 'row key')],
            body: (
              <div className="ds-form">
                <label>
                  <span>{tx('Kunci baris', 'Row key')} *</span>
                  <select value={key} onChange={(e) => setKey(e.target.value)}>
                    <option value="">{tx('Pilih kolom…', 'Choose a field…')}</option>
                    {keys.map((k) => (
                      <option key={k} value={k}>
                        {k}
                        {info.key_candidates.includes(k)
                          ? ` (${tx('disarankan', 'suggested')})`
                          : ''}
                      </option>
                    ))}
                  </select>
                  <small className="gh-muted">
                    {tx(
                      'Nilai unik tiap baris di sumber. Dipakai agar baris yang sama tetap dikenali di setiap pembaruan; tidak bisa diubah nanti.',
                      'A value unique to each source row, so the same row is recognised on every refresh. It cannot change later.'
                    )}
                  </small>
                </label>
                {info.geometry && (
                  <label className="ds-check">
                    <span>
                      {tx('Impor geometri ({g})', 'Import geometry ({g})', {
                        g: info.geometry.geometry_type
                      })}
                    </span>
                    <input
                      type="checkbox"
                      checked={withGeom}
                      onChange={(e) => setWithGeom(e.target.checked)}
                    />
                  </label>
                )}
              </div>
            ),
            review: (
              <Facts
                rows={[
                  [tx('Sumber', 'Source'), `${source.title} · ${resource.name}`],
                  [tx('Kunci baris', 'Row key'), key],
                  [
                    tx('Geometri', 'Geometry'),
                    withGeom && info.geometry
                      ? info.geometry.geometry_type
                      : tx('Tanpa geometri', 'No geometry')
                  ]
                ]}
              />
            )
          },
          {
            id: 'schedule',
            title: tx('Pembaruan', 'Refresh'),
            body: (
              <div className="ds-form">
                <label>
                  <span>{tx('Jadwal pembaruan', 'Refresh schedule')}</span>
                  <select
                    value={schedule}
                    onChange={(e) => setSchedule(e.target.value as ImportSchedule)}
                  >
                    {SCHEDULES.map((s) => (
                      <option key={s} value={s}>
                        {scheduleLabel(s)}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="gh-muted small">
                  {tx(
                    'Dataset hasil impor hanya-baca: isinya selalu mengikuti sumber. Tabel terkait (mis. inspeksi) tetap bisa diisi.',
                    'Imported datasets are read-only: their content always follows the source. Related tables (e.g. inspections) stay editable.'
                  )}
                </p>
              </div>
            ),
            review: <Facts rows={[[tx('Jadwal', 'Schedule'), scheduleLabel(schedule)]]} />
          },
          {
            id: 'info',
            title: tx('Informasi', 'Details'),
            missing: title.trim() ? [] : [tx('judul', 'title')],
            body: (
              <div className="ds-form">
                <label>
                  <span>{tx('Judul dataset', 'Dataset title')} *</span>
                  <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
                </label>
              </div>
            ),
            review: <Facts rows={[[tx('Judul dataset', 'Dataset title'), title.trim()]]} />,
            lead: true
          }
        ]}
      />
    </Modal>
  )
}
