import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Eye, LayoutTemplate, PencilRuler, Plus, Share2, Trash2, X } from 'lucide-react'
import { createAsset, deleteAsset, fetchFeatures, searchAssets } from '../../services/api'
import type { PortalAsset } from '../../types/portal'
import { can } from '../../types/portal'
import { useAuth } from '../../auth'
import { useLanguage, tx } from '../../i18n'
import {
  Pager,
  usePaging,
  AccessBadge,
  EmptyState,
  PageHeader,
  SearchInput,
  timeAgo,
  typeColor
} from '../../components/ui'
import { TEMPLATES, type TemplateDef } from '../../appbuilder/templates'
import { guessFields, inferFields, type Feature } from '../../appbuilder/data'
import { isAppConfig, type AppConfig, type GridLayout } from '../../appbuilder/types'
import { CATALOG } from '../../appbuilder/widgets/catalog'
import { useDatasetOptions, useMapLayerOptions } from '../../appbuilder/controls'
import { fetchLayerSource, layerSourceId } from '../../appbuilder/layerSource'
import { Facts, StepForm } from '../../components/catalogue/StepForm'
import '../../styles/appbuilder.css'
import { confirmDialog } from '../../components/dialogs'

/** Schematic preview of a layout: one rounded block per widget, shaded by category. */
export function LayoutThumb({ app }: { app: Pick<AppConfig, 'layouts' | 'widgets'> }) {
  const lg: GridLayout = app.layouts.lg
  const rows = Math.max(12, ...lg.map((l) => l.y + l.h))
  const W = 120
  const H = 72
  const cw = W / 12
  const rh = H / rows
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="ab-thumb" aria-hidden>
      {lg.map((l) => {
        const cat = CATALOG[app.widgets[l.i]?.type]?.category ?? 'content'
        return (
          <rect
            key={l.i}
            x={l.x * cw + 1}
            y={l.y * rh + 1}
            width={Math.max(1, l.w * cw - 2)}
            height={Math.max(1, l.h * rh - 2)}
            rx={2}
            className={`t-${cat}`}
          />
        )
      })}
      {!lg.length && <rect x={1} y={1} width={W - 2} height={H - 2} rx={3} className="t-empty" />}
    </svg>
  )
}

const DUMMY = { title: '', source: 'x', f: { label: 'a', category: 'b', number: 'c', date: 'd' } }

const buildPreviews = () => Object.fromEntries(TEMPLATES.map((t) => [t.id, t.build(DUMMY)]))

function NewAppDialog({ initial, onClose }: { initial: TemplateDef; onClose: () => void }) {
  const navigate = useNavigate()
  const datasets = useDatasetOptions()
  const [kind, setKind] = useState<'dataset' | 'map'>('dataset')
  const maps = useMapLayerOptions(kind === 'map')
  const [mapId, setMapId] = useState('')
  const [layerId, setLayerId] = useState('')
  const mapLayers = maps.find((m) => m.mapId === mapId)?.layers ?? []
  const [tpl, setTpl] = useState(initial)
  const [title, setTitle] = useState('')
  const [source, setSource] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const previews = useMemo(buildPreviews, [])

  const layer = layerId || mapLayers[0]?.id
  const src = kind === 'map' ? (mapId && layer ? layerSourceId(mapId, layer) : '') : source

  const create = async () => {
    setBusy(true)
    setErr(null)
    try {
      let f = { label: '', category: '', number: '', date: '' }
      if (src) {
        const features =
          kind === 'map'
            ? (await fetchLayerSource(src)).features
            : ((await fetchFeatures(src)).features as Feature[])
        f = guessFields(inferFields(features))
      }
      const config = tpl.build({
        title: title.trim(),
        source: src,
        mapId: kind === 'map' && src ? mapId : undefined,
        f
      })
      const a = await createAsset({
        title: title.trim(),
        type: 'app',
        access: 'private',
        tags: ['app-builder', tpl.id],
        config: config as unknown as Record<string, unknown>
      })
      navigate(`/apps/app-builder/${a.id}/edit`)
    } catch (e) {
      setErr((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <div
      className="gh-modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="gh-modal ab-new"
        role="dialog"
        aria-modal="true"
        aria-label={tx('Aplikasi baru', 'New app')}
      >
        <div className="gh-modal-head">
          <div>
            <div className="gh-modal-title">{tx('Aplikasi baru', 'New app')}</div>
            <div className="gh-muted small">
              {tx(
                'Pilih template sebagai titik awal. Semua bagian bisa diubah di editor.',
                'Pick a template as a starting point. Everything can be changed in the editor.'
              )}
            </div>
          </div>
          <button className="ui-icon-btn" onClick={onClose} aria-label={tx('Tutup', 'Close')}>
            <X size={16} />
          </button>
        </div>
        <div className="gh-modal-body">
          {err && <div className="gh-alert err">{err}</div>}
          <StepForm
            busy={busy}
            submitLabel={tx('Buat aplikasi', 'Create app')}
            busyLabel={tx('Menyiapkan…', 'Preparing…')}
            onSubmit={() => void create()}
            onCancel={onClose}
            steps={[
              {
                id: 'template',
                title: tx('Template', 'Template'),
                body: (
                  <div className="ab-tpl-grid">
                    {TEMPLATES.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={tpl.id === t.id}
                        className={`ab-tpl ${tpl.id === t.id ? 'on' : ''}`}
                        onClick={() => setTpl(t)}
                      >
                        <LayoutThumb app={previews[t.id]} />
                        <strong>{t.name}</strong>
                        <span>{t.description}</span>
                      </button>
                    ))}
                  </div>
                ),
                review: (
                  <div className="ab-new-tpl">
                    <LayoutThumb app={previews[tpl.id]} />
                    <Facts
                      rows={[
                        [tx('Template', 'Template'), tpl.name],
                        [tx('Isi', 'Content'), tpl.description]
                      ]}
                    />
                  </div>
                )
              },
              {
                id: 'data',
                title: tx('Data', 'Data'),
                missing:
                  tpl.needsData && !src
                    ? [kind === 'map' ? tx('peta', 'map') : tx('dataset', 'dataset')]
                    : [],
                body: (
                  <div className="ab-new-form">
                    <div
                      className="ab-new-kind"
                      role="radiogroup"
                      aria-label={tx('Sumber utama', 'Primary source')}
                    >
                      <span>
                        {tx('Sumber utama', 'Primary source')}{' '}
                        {tpl.needsData ? '' : tx('(opsional)', '(optional)')}
                      </span>
                      <div className="ab-seg">
                        <button
                          type="button"
                          role="radio"
                          aria-checked={kind === 'dataset'}
                          className={kind === 'dataset' ? 'active' : ''}
                          onClick={() => setKind('dataset')}
                        >
                          {tx('Dataset', 'Dataset')}
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={kind === 'map'}
                          className={kind === 'map' ? 'active' : ''}
                          onClick={() => setKind('map')}
                        >
                          {tx('Peta', 'Map')}
                        </button>
                      </div>
                    </div>
                    {kind === 'dataset' ? (
                      <label>
                        <span>{tx('Dataset utama', 'Primary dataset')}</span>
                        <select
                          className="input"
                          value={source}
                          onChange={(e) => setSource(e.target.value)}
                        >
                          <option value="">{tx('— pilih dataset —', '— choose dataset —')}</option>
                          {datasets.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.title}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <>
                        <label>
                          <span>{tx('Peta tersimpan', 'Saved map')}</span>
                          <select
                            className="input"
                            value={mapId}
                            onChange={(e) => {
                              setMapId(e.target.value)
                              setLayerId('')
                            }}
                          >
                            <option value="">{tx('— pilih peta —', '— choose map —')}</option>
                            {maps.map((m) => (
                              <option key={m.mapId} value={m.mapId}>
                                {m.title}
                              </option>
                            ))}
                          </select>
                        </label>
                        {mapLayers.length > 1 && (
                          <label>
                            <span>{tx('Layer untuk widget data', 'Layer for data widgets')}</span>
                            <select
                              className="input"
                              value={layerId || mapLayers[0].id}
                              onChange={(e) => setLayerId(e.target.value)}
                            >
                              {mapLayers.map((l) => (
                                <option key={l.id} value={l.id}>
                                  {l.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </>
                    )}
                  </div>
                ),
                review: (
                  <Facts
                    rows={[
                      [
                        tx('Sumber utama', 'Primary source'),
                        (src &&
                          (kind === 'map'
                            ? maps.find((m) => m.mapId === mapId)?.title
                            : datasets.find((d) => d.id === source)?.title)) ||
                          tx('Belum ada', 'None')
                      ],
                      [
                        'Layer',
                        kind === 'map' && src && mapLayers.find((l) => l.id === layer)?.name
                      ]
                    ]}
                  />
                )
              },
              {
                id: 'info',
                title: tx('Informasi', 'Details'),
                missing: title.trim() ? [] : [tx('judul', 'title')],
                lead: true,
                body: (
                  <div className="ds-form">
                    <label>
                      <span>{tx('Judul aplikasi', 'App title')} *</span>
                      <input
                        value={title}
                        maxLength={200}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder={tx(
                          'mis. Dashboard Hidran Cikarang',
                          'e.g. Cikarang Hydrant Dashboard'
                        )}
                      />
                    </label>
                  </div>
                ),
                review: <Facts rows={[[tx('Judul aplikasi', 'App title'), title.trim()]]} />
              }
            ]}
          />
        </div>
      </div>
    </div>
  )
}

export function AppBuilderPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { lang } = useLanguage()
  const [apps, setApps] = useState<PortalAsset[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  /** The template the new app starts with, while its dialog is open. */
  const [creating, setCreating] = useState<TemplateDef | null>(null)
  const previews = useMemo(buildPreviews, [])
  const [total, setTotal] = useState(0)
  const paging = usePaging(q)
  const { page, size, onPage } = paging
  const run = useRef(0)

  const load = () => {
    const id = ++run.current
    return searchAssets({
      type: 'app',
      limit: size,
      offset: page * size,
      sort: 'modified',
      q: q.trim() || undefined
    })
      .then((r) => {
        if (id !== run.current) return
        // The last app of the last page was deleted.
        if (!r.items.length && r.total) return onPage(Math.ceil(r.total / size) - 1)
        setApps(r.items)
        setTotal(r.total)
      })
      .catch(() => id === run.current && setApps([]))
      .finally(() => setLoading(false))
  }
  useEffect(() => {
    const h = setTimeout(load, q ? 200 : 0)
    return () => clearTimeout(h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, page, size])

  const remove = async (a: PortalAsset) => {
    const ok = await confirmDialog({
      title: tx('Hapus aplikasi “{t}”?', 'Delete app “{t}”?', { t: a.title }),
      message: tx(
        'Aplikasi dan pengaturannya akan dihapus permanen. Dataset yang dipakai tidak ikut terhapus.',
        'The app and its settings are deleted permanently. Datasets it uses are not deleted.'
      ),
      confirmLabel: tx('Hapus', 'Delete'),
      danger: true
    })
    if (!ok) return
    await deleteAsset(a.id)
    void load()
  }

  const canEdit = (a: PortalAsset) =>
    a.permission === 'edit' || a.permission === 'manage' || a.ownerId === user?.id

  return (
    <div className="page">
      <PageHeader
        title="App Builder"
        subtitle={tx(
          'Rakit aplikasi web dan dashboard dari peta, data, grafik, dan konten — tanpa kode.',
          'Build web apps and dashboards from maps, data, charts and content — no code.'
        )}
        actions={
          can(user, 'content:create') && (
            <button className="gh-btn" onClick={() => setCreating(TEMPLATES[0])}>
              <Plus size={16} strokeWidth={1.75} /> {tx('Aplikasi baru', 'New app')}
            </button>
          )
        }
      />
      <div className="toolbar">
        <SearchInput value={q} onChange={setQ} placeholder={tx('Cari aplikasi…', 'Search apps…')} />
        <span className="toolbar-count">
          {loading ? tx('Memuat…', 'Loading…') : tx('{n} aplikasi', '{n} apps', { n: total })}
        </span>
      </div>
      {!loading && apps.length === 0 ? (
        <EmptyState
          icon={LayoutTemplate}
          title={
            q
              ? tx('Tidak ada aplikasi yang cocok', 'No matching apps')
              : tx('Belum ada aplikasi', 'No apps yet')
          }
        >
          {!q && can(user, 'content:create') && (
            <>
              <p className="gh-muted">{tx('Mulai dari template:', 'Start from a template:')}</p>
              <div className="ab-tpl-grid ab-empty-tpls">
                {TEMPLATES.map((t) => (
                  <button key={t.id} className="ab-tpl" onClick={() => setCreating(t)}>
                    <LayoutThumb app={previews[t.id]} />
                    <strong>{t.name}</strong>
                    <span>{t.description}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </EmptyState>
      ) : (
        <div className="ab-app-grid">
          {apps.map((a) => {
            const cfg = isAppConfig(a.config) ? a.config : null
            return (
              <article key={a.id} className="ab-app-card">
                <button
                  className="ab-app-cover"
                  onClick={() => navigate(`/apps/view/${a.id}`)}
                  aria-label={tx('Buka {t}', 'Open {t}', { t: a.title })}
                >
                  {cfg ? (
                    <LayoutThumb app={cfg} />
                  ) : (
                    <LayoutTemplate
                      size={28}
                      strokeWidth={1.25}
                      style={{ color: typeColor('app') }}
                    />
                  )}
                </button>
                <div className="ab-appcard-body">
                  <div className="ab-app-title">{a.title}</div>
                  <div className="ab-app-meta">
                    <AccessBadge
                      access={a.access}
                      label={
                        a.access === 'public'
                          ? tx('Publik', 'Public')
                          : a.access === 'org'
                            ? tx('Organisasi', 'Organization')
                            : tx('Privat', 'Private')
                      }
                    />
                    {cfg && (
                      <span className="meta-dim">
                        {TEMPLATES.find((t) => t.id === cfg.template)?.name ??
                          tx('Kustom', 'Custom')}
                      </span>
                    )}
                    <span className="meta-dim push">{timeAgo(a.modified, lang)}</span>
                  </div>
                  <div className="ab-app-actions">
                    <button
                      className="gh-btn ghost small"
                      onClick={() => navigate(`/apps/view/${a.id}`)}
                    >
                      <Eye size={14} strokeWidth={1.75} /> {tx('Buka', 'Open')}
                    </button>
                    {canEdit(a) && (
                      <button
                        className="gh-btn ghost small"
                        onClick={() => navigate(`/apps/app-builder/${a.id}/edit`)}
                      >
                        <PencilRuler size={14} strokeWidth={1.75} /> {tx('Ubah', 'Edit')}
                      </button>
                    )}
                    <span className="push" />
                    <button
                      className="ui-icon-btn sm"
                      title={tx('Kelola akses', 'Manage access')}
                      aria-label={tx('Kelola akses', 'Manage access')}
                      onClick={() => navigate('/catalogue/item/' + a.id + '?tab=settings')}
                    >
                      <Share2 size={15} strokeWidth={1.75} />
                    </button>
                    {a.ownerId === user?.id && (
                      <button
                        className="ui-icon-btn sm"
                        title={tx('Hapus', 'Delete')}
                        aria-label={tx('Hapus', 'Delete')}
                        onClick={() => void remove(a)}
                      >
                        <Trash2 size={15} strokeWidth={1.75} />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
      <Pager {...paging} total={total} />
      {creating && <NewAppDialog initial={creating} onClose={() => setCreating(null)} />}
    </div>
  )
}
