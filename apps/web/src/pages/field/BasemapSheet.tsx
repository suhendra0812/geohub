// Choosing the area whose basemap is kept on this device: the frame on the map is the area.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Download, Trash2 } from 'lucide-react'
import {
  basemapJob,
  downloadBasemap,
  estimate,
  offlineBasemapOf,
  onBasemapJob,
  removeBasemap,
  resumeBasemap,
  stopBasemap,
  type BasemapArea,
  type BasemapAreas,
  type Box
} from '../../field/basemap'
import type { maplibregl } from '../../lib/maplibre'
import type { BasemapOption } from '../../types/map'
import { confirmDialog } from '../../components/dialogs'
import { getLocale, tx } from '../../i18n'
import { FieldSheet } from './FieldSheet'
import { fmtTime } from './MapsTab'

export const useBasemapJob = () => useSyncExternalStore(onBasemapJob, basemapJob)

export const fmtMB = (bytes: number) =>
  `${(bytes / 1e6).toLocaleString(getLocale(), { maximumFractionDigits: bytes < 1e7 ? 1 : 0 })} MB`

/** Room between the frame and the free part of the map. */
const MARGIN = { top: 100, right: 24, bottom: 24, left: 24 }
type Inset = { top: number; right: number; bottom: number; left: number }

const sizeOf = ([w, s, e, n]: Box) => {
  const km = (v: number) => v.toLocaleString(getLocale(), { maximumFractionDigits: v < 10 ? 1 : 0 })
  const width = (e - w) * 111.32 * Math.cos((((s + n) / 2) * Math.PI) / 180)
  return `${km(width)} × ${km((n - s) * 110.57)} km`
}

export function BasemapSheet({
  map,
  deploymentId,
  basemap,
  areas,
  data,
  ready,
  inset,
  online,
  onCover,
  onChanged,
  onMessage,
  onClose
}: {
  map: maplibregl.Map
  deploymentId: string
  /** The basemap of the map, which may not be the one that can be downloaded. */
  basemap: BasemapOption
  areas: BasemapAreas
  /** Where the data of the map is: the frame starts there. */
  data: Box | null
  /** The data was read and the place of this panel is known. */
  ready: boolean
  inset: Inset
  online: boolean
  onCover: (box: DOMRect) => void
  onChanged: () => void
  onMessage: (text: string) => void
  onClose: () => void
}) {
  const job = useBasemapJob()
  const mine = job?.deploymentId === deploymentId ? job : null
  const { partial, ready: kept } = areas
  const offered = offlineBasemapOf(basemap)
  const [box, setBox] = useState<Box | null>(null)
  const [error, setError] = useState<string | null>(null)
  const choosing = !mine && !partial

  // Start at the area on this device, else at the data. Again when this panel changes size, until
  // the officer moves the map.
  const moved = useRef(false)
  useEffect(() => {
    const box = map.getContainer()
    const byHand = () => {
      moved.current = true
    }
    box.addEventListener('pointerdown', byHand)
    box.addEventListener('wheel', byHand)
    return () => {
      box.removeEventListener('pointerdown', byHand)
      box.removeEventListener('wheel', byHand)
    }
  }, [map])
  useEffect(() => {
    if (!ready) return
    const start = (partial ?? kept)?.box ?? data
    // The area on this device fills the frame again; data gets some room around it.
    const room = start && start === data ? 32 : 0
    const padding = {
      top: MARGIN.top + room,
      right: MARGIN.right + room,
      bottom: MARGIN.bottom + room,
      left: MARGIN.left + room
    }
    const place = () => {
      if (moved.current) return
      if (start) map.fitBounds(start, { padding, maxZoom: 15, bearing: 0, pitch: 0, duration: 0 })
      else map.jumpTo({ bearing: 0, pitch: 0 })
    }
    place()
    map.on('resize', place)
    return () => void map.off('resize', place)
  }, [ready, map, partial, kept, data, inset])

  useEffect(() => {
    if (!ready || !choosing) return
    const read = () => {
      const { width, height } = map.getContainer().getBoundingClientRect()
      const x = [inset.left + MARGIN.left, width - inset.right - MARGIN.right]
      const y = [inset.top + MARGIN.top, height - inset.bottom - MARGIN.bottom]
      // All four corners: the map may be turned.
      const at = x.flatMap((px) => y.map((py) => map.unproject([px, py])))
      const lng = at.map((p) => p.lng)
      const lat = at.map((p) => p.lat)
      setBox([Math.min(...lng), Math.min(...lat), Math.max(...lng), Math.max(...lat)])
    }
    read()
    map.on('move', read)
    return () => void map.off('move', read)
  }, [ready, choosing, map, inset])

  const run = async (start: () => Promise<boolean>) => {
    setError(null)
    // Ask the browser not to clear this site's data when the device runs low on space.
    void navigator.storage?.persist?.().catch(() => false)
    try {
      if (await start())
        onMessage(
          tx('Peta dasar area ini siap dipakai offline.', 'The basemap is ready for offline use.')
        )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      onChanged()
    }
  }
  const remove = async (which: keyof BasemapAreas) => {
    const ok =
      which === 'partial' ||
      (await confirmDialog({
        title: tx('Hapus peta dasar offline?', 'Remove the offline basemap?'),
        message: tx(
          'Data peta dan perubahan Anda tetap ada. Peta dasar bisa diunduh lagi.',
          'The data of the map and your changes stay. The basemap can be downloaded again.'
        ),
        confirmLabel: tx('Hapus', 'Remove')
      }))
    if (!ok) return
    await removeBasemap(deploymentId, which)
    onChanged()
  }

  if (!offered) return null
  const size = box && estimate(box)
  const describe = (a: BasemapArea) => `${sizeOf(a.box)} · ${fmtMB(a.bytes)}`

  return (
    <>
      {choosing && (
        <div
          className="field-area"
          aria-hidden
          style={{
            top: inset.top + MARGIN.top,
            right: inset.right + MARGIN.right,
            bottom: inset.bottom + MARGIN.bottom,
            left: inset.left + MARGIN.left
          }}
        />
      )}
      <FieldSheet
        title={<strong>{tx('Peta dasar offline', 'Offline basemap')}</strong>}
        onCover={onCover}
        onClose={onClose}
        footer={
          mine ? (
            <button className="field-btn ghost" onClick={() => void stopBasemap(deploymentId)}>
              {tx('Hentikan', 'Stop')}
            </button>
          ) : partial ? (
            <>
              <button className="field-btn ghost" onClick={() => void remove('partial')}>
                {tx('Buang', 'Discard')}
              </button>
              <button
                className="field-btn"
                disabled={!online || !!job}
                onClick={() => void run(() => resumeBasemap(partial))}
              >
                <Download size={16} strokeWidth={1.75} /> {tx('Lanjutkan', 'Resume')}
              </button>
            </>
          ) : (
            <button
              className="field-btn"
              disabled={!online || !!job || !size || size.tooLarge}
              onClick={() => box && void run(() => downloadBasemap(deploymentId, offered, box))}
            >
              <Download size={16} strokeWidth={1.75} />{' '}
              {online
                ? tx('Unduh area ini', 'Download this area')
                : tx('Butuh koneksi', 'Needs a connection')}
            </button>
          )
        }
      >
        <div className="field-area-info" role="status">
          {mine ? (
            <>
              <strong>
                {mine.total
                  ? `${tx('Mengunduh', 'Downloading')} ${Math.floor((mine.done / mine.total) * 100)}%`
                  : tx('Menyiapkan…', 'Preparing…')}
              </strong>
              <progress max={mine.total || 1} value={mine.done} />
              <span className="muted">
                {tx(
                  'Anda bisa kembali ke peta. Biarkan GeoHub tetap terbuka.',
                  'You can go back to the map. Keep GeoHub open.'
                )}
              </span>
            </>
          ) : partial ? (
            <>
              <strong>{tx('Unduhan belum selesai', 'The download is not finished')}</strong>
              <span className="muted">{describe(partial)}</span>
            </>
          ) : (
            box &&
            size && (
              <>
                <strong>
                  {sizeOf(box)}
                  {!size.tooLarge && ` · ${tx('sekitar', 'about')} ${fmtMB(size.bytes)}`}
                </strong>
                <span className={size.tooLarge ? 'field-area-warn' : 'muted'}>
                  {size.tooLarge
                    ? tx(
                        'Area terlalu besar untuk sekali unduh. Perbesar peta agar bingkai mencakup area yang lebih kecil.',
                        'This area is too large for one download. Zoom in so the frame covers less.'
                      )
                    : tx(
                        'Geser atau zoom peta agar bingkai menutupi area kerja.',
                        'Move or zoom the map so the frame covers the work area.'
                      )}
                </span>
              </>
            )
          )}
          {error && <span className="field-area-warn">{error}</span>}
          {offered.id !== basemap.id && (
            <span className="muted">
              {tx(
                '{a} tidak boleh diunduh. Saat offline, peta memakai {b}.',
                '{a} may not be downloaded. Without a connection the map uses {b}.',
                { a: basemap.name, b: offered.name }
              )}
            </span>
          )}
        </div>
        {kept && (
          <div className="field-area-kept">
            <span className="grow">
              <strong>{tx('Di perangkat', 'On this device')}</strong>
              <small>
                {describe(kept)} · {fmtTime(kept.at)}
              </small>
              {choosing && (
                <small>
                  {tx('Unduhan baru menggantikannya.', 'A new download takes its place.')}
                </small>
              )}
            </span>
            <button
              className="field-icon"
              disabled={!!mine}
              onClick={() => void remove('ready')}
              title={tx('Hapus peta dasar offline', 'Remove the offline basemap')}
              aria-label={tx('Hapus peta dasar offline', 'Remove the offline basemap')}
            >
              <Trash2 size={18} strokeWidth={1.75} />
            </button>
          </div>
        )}
      </FieldSheet>
    </>
  )
}
