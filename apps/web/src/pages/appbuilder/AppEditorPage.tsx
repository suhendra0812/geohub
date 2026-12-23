import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Eye,
  Monitor,
  MousePointer2,
  PanelLeft,
  Redo2,
  Save,
  Settings2,
  Smartphone,
  Tablet,
  Undo2,
  X
} from 'lucide-react'
import { fetchAsset, updateAsset } from '../../services/api'
import type { PortalAsset } from '../../types/portal'
import { ThemeCycleButton } from '../../theme'
import { AppCanvas, dragging, DRAG_MIME } from '../../appbuilder/Canvas'
import { AppDataProvider } from '../../appbuilder/data'
import { isHostedDataset, useLinkedMap } from '../../appbuilder/linkedMap'
import { layerSourceId } from '../../appbuilder/layerSource'
import { AppConfigCtx, Num, Pick, Section, Seg, Text, Toggle } from '../../appbuilder/controls'
import { CATEGORIES, WIDGET_LIST, WIDGETS } from '../../appbuilder/widgets/registry'
import {
  deriveSmall,
  newId,
  reconcileSmall,
  type AppConfig,
  type WidgetConfig,
  type WidgetType
} from '../../appbuilder/types'
import { AppView, normalizeConfig } from '../../appbuilder/AppView'
import '../../styles/appbuilder.css'
import { tx, useLanguage } from '../../i18n'
import { confirmDialog } from '../../components/dialogs'

type Device = 'desktop' | 'tablet' | 'phone'
const DEVICE_WIDTH: Record<Device, number | null> = { desktop: null, tablet: 900, phone: 390 }

function useHistory(initial: AppConfig | null) {
  const [state, setState] = useState<{
    past: AppConfig[]
    now: AppConfig | null
    future: AppConfig[]
  }>({ past: [], now: initial, future: [] })
  const lastMerge = useRef(0)
  // push: new undo step; merge: rapid edits (typing) coalesce into one step;
  // replace: follow-up changes (grid compaction) amend the current step.
  const set = useCallback(
    (fn: (c: AppConfig) => AppConfig, mode: boolean | 'push' | 'merge' | 'replace' = 'push') => {
      const merge = mode === true || mode === 'merge'
      const t = Date.now()
      const coalesce = mode === 'replace' || (merge && t - lastMerge.current < 1000)
      lastMerge.current = merge ? t : 0
      setState((s) => {
        if (!s.now) return s
        const next = fn(s.now)
        if (next === s.now) return s
        return { past: coalesce ? s.past : [...s.past.slice(-60), s.now], now: next, future: [] }
      })
    },
    []
  )
  return {
    now: state.now,
    set,
    reset: (c: AppConfig) => setState({ past: [], now: c, future: [] }),
    undo: () =>
      setState((s) =>
        s.past.length && s.now
          ? {
              past: s.past.slice(0, -1),
              now: s.past[s.past.length - 1],
              future: [s.now, ...s.future]
            }
          : s
      ),
    redo: () =>
      setState((s) =>
        s.future.length && s.now
          ? { past: [...s.past, s.now], now: s.future[0], future: s.future.slice(1) }
          : s
      ),
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0
  }
}

function WidgetPanel({
  w,
  app,
  onChange,
  onClose
}: {
  w: WidgetConfig
  app: AppConfig
  onChange: (fn: (w: WidgetConfig) => WidgetConfig) => void
  onClose: () => void
}) {
  const def = WIDGETS[w.type]
  const S = def.Settings
  return (
    <div className="ab-panel-body">
      <div className="ab-panel-head">
        <span className="ui-icon-box">
          <def.icon size={16} strokeWidth={1.75} />
        </span>
        <div className="grow">
          <strong>{def.label}</strong>
          <span>{def.description}</span>
        </div>
        <button className="ab-mini" onClick={onClose} aria-label={tx('Tutup', 'Close')}>
          <X size={14} />
        </button>
      </div>
      <Section title={tx('Umum', 'General')}>
        <Text
          label={tx('Judul', 'Title')}
          value={w.title}
          onChange={(v) => onChange((x) => ({ ...x, title: v }))}
        />
        <Toggle
          label={tx('Tampilkan judul', 'Show title')}
          value={w.showTitle}
          onChange={(v) => onChange((x) => ({ ...x, showTitle: v }))}
        />
        <Seg
          label={tx('Bingkai', 'Frame')}
          value={w.frame ?? 'card'}
          onChange={(v) => onChange((x) => ({ ...x, frame: v }))}
          options={[
            { value: 'card', label: tx('Kartu', 'Card') },
            { value: 'plain', label: tx('Polos', 'Plain') },
            { value: 'accent', label: tx('Aksen', 'Accent') }
          ]}
        />
      </Section>
      {S && (
        <Section title={tx('Pengaturan', 'Settings')}>
          <S
            w={w}
            app={app}
            set={(patch) => onChange((x) => ({ ...x, props: { ...x.props, ...patch } }))}
          />
        </Section>
      )}
    </div>
  )
}

function AppPanel({
  app,
  onChange
}: {
  app: AppConfig
  onChange: (fn: (a: AppConfig) => AppConfig) => void
}) {
  return (
    <div className="ab-panel-body">
      <div className="ab-panel-head">
        <span className="ui-icon-box">
          <Settings2 size={16} strokeWidth={1.75} />
        </span>
        <div className="grow">
          <strong>{tx('Pengaturan aplikasi', 'App settings')}</strong>
          <span>
            {tx(
              'Klik widget di kanvas untuk mengubahnya.',
              'Click a widget on the canvas to edit it.'
            )}
          </span>
        </div>
      </div>
      <Section title="Header">
        <Toggle
          label={tx('Tampilkan header', 'Show header')}
          value={app.header.show}
          onChange={(v) => onChange((a) => ({ ...a, header: { ...a.header, show: v } }))}
        />
        <Text
          label={tx('Judul', 'Title')}
          value={app.header.title}
          onChange={(v) => onChange((a) => ({ ...a, header: { ...a.header, title: v } }))}
        />
        <Text
          label={tx('Subjudul', 'Subtitle')}
          value={app.header.subtitle}
          onChange={(v) => onChange((a) => ({ ...a, header: { ...a.header, subtitle: v } }))}
        />
        <Text
          label={tx('URL logo', 'Logo URL')}
          value={app.header.logoUrl ?? ''}
          onChange={(v) => onChange((a) => ({ ...a, header: { ...a.header, logoUrl: v } }))}
          placeholder="https://…"
        />
      </Section>
      <Section title={tx('Tata letak', 'Layout')}>
        <Seg
          label={tx('Kepadatan', 'Density')}
          value={app.theme.density}
          onChange={(v) => onChange((a) => ({ ...a, theme: { ...a.theme, density: v } }))}
          options={[
            { value: 'comfortable', label: tx('Lega', 'Comfortable') },
            { value: 'compact', label: tx('Rapat', 'Compact') }
          ]}
        />
        <Num
          label={tx('Tinggi baris grid (px)', 'Grid row height (px)')}
          value={app.grid.rowHeight}
          min={16}
          max={80}
          onChange={(v) => onChange((a) => ({ ...a, grid: { ...a.grid, rowHeight: v ?? 32 } }))}
        />
        <Num
          label={tx('Jarak antar widget (px)', 'Gap between widgets (px)')}
          value={app.grid.gap}
          min={0}
          max={32}
          onChange={(v) => onChange((a) => ({ ...a, grid: { ...a.grid, gap: v ?? 12 } }))}
        />
        <Pick
          label={tx('Lebar maksimum', 'Max width')}
          value={String(app.grid.maxWidth ?? '')}
          onChange={(v) =>
            onChange((a) => ({ ...a, grid: { ...a.grid, maxWidth: v ? Number(v) : null } }))
          }
          options={[
            { value: '', label: tx('Penuh', 'Full') },
            { value: '1200', label: '1200 px' },
            { value: '1440', label: '1440 px' },
            { value: '1680', label: '1680 px' }
          ]}
        />
        <button
          className="gh-btn ghost small"
          onClick={() =>
            onChange((a) => ({ ...a, layouts: { ...a.layouts, sm: deriveSmall(a.layouts.lg) } }))
          }
        >
          {tx(
            'Susun ulang tata letak ponsel dari desktop',
            'Rebuild the phone layout from desktop'
          )}
        </button>
      </Section>
    </div>
  )
}

export function AppEditorPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [asset, setAsset] = useState<PortalAsset | null>(null)
  const [error, setError] = useState<string | null>(null)
  const h = useHistory(null)
  const app = h.now
  const [saved, setSaved] = useState<string>('')
  const [selected, setSelected] = useState<string | null>(null)
  const [device, setDevice] = useState<Device>('desktop')
  const [preview, setPreview] = useState(false)
  const [palette, setPalette] = useState(true)
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    fetchAsset(id)
      .then((a) => {
        if (a.type !== 'app')
          throw new Error(tx('Aset ini bukan aplikasi', 'This asset is not an app'))
        if (a.permission !== 'edit' && a.permission !== 'manage')
          throw new Error(
            tx(
              'Anda tidak punya izin mengedit aplikasi ini',
              "You don't have permission to edit this app"
            )
          )
        const cfg = normalizeConfig(a.config, a.title)
        setAsset(a)
        h.reset(cfg)
        setSaved(JSON.stringify(cfg))
      })
      .catch((e) => setError((e as Error).message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const dirty = !!app && JSON.stringify(app) !== saved

  const save = useCallback(async () => {
    if (!app || !asset) return
    setSaving(true)
    try {
      const title = app.header.title.trim() || asset.title
      await updateAsset(asset.id, { title, config: app as unknown as Record<string, unknown> })
      setSaved(JSON.stringify(app))
      setToast(tx('Tersimpan', 'Saved'))
    } catch (e) {
      setToast(tx('Gagal menyimpan: ', 'Failed to save: ') + (e as Error).message)
    } finally {
      setSaving(false)
      setTimeout(() => setToast(null), 2200)
    }
  }, [app, asset])

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // First dataset layer of a linked map: the default source for new data widgets.
  const linkedId = Object.values(app?.widgets ?? {}).find((x) => x.type === 'map')?.props.mapId as
    string | undefined
  const linked = useLinkedMap(linkedId)
  const firstLayer = linked.layers.find(isHostedDataset)
  const linkedFirst = linkedId && firstLayer ? layerSourceId(linkedId, firstLayer.id) : undefined

  const addWidget = useCallback(
    (
      type: WidgetType,
      at?: { x: number; y: number; w: number; h: number },
      bp: 'lg' | 'sm' = 'lg'
    ) => {
      const def = WIDGETS[type]
      const wid = newId()
      h.set((a) => {
        // Reuse the app's primary dataset for new data widgets.
        const primary =
          Object.values(a.widgets)
            .map((x) =>
              x.type === 'map' && x.props.mapId
                ? linkedFirst
                : x.props.source || x.props.sources?.[0]?.id
            )
            .find(Boolean) ?? ''
        const w: WidgetConfig = {
          id: wid,
          type,
          title: def.title,
          showTitle: def.showTitle ?? true,
          frame: def.frame ?? 'card',
          props: def.defaults({
            source: primary,
            f: { label: '', category: '', number: '', date: '' }
          })
        }
        const bottom = (l: { y: number; h: number }[]) =>
          l.reduce((m, x) => Math.max(m, x.y + x.h), 0)
        const lgItem =
          bp === 'lg' && at
            ? { i: wid, ...at }
            : { i: wid, x: 0, y: bottom(a.layouts.lg), w: def.size.w, h: def.size.h }
        const sm = reconcileSmall([...a.layouts.lg, lgItem], a.layouts.sm)
        const smFinal =
          bp === 'sm' && at ? sm.map((l) => (l.i === wid ? { i: wid, ...at } : l)) : sm
        return {
          ...a,
          widgets: { ...a.widgets, [wid]: w },
          layouts: { lg: [...a.layouts.lg, lgItem], sm: smFinal }
        }
      })
      setSelected(wid)
    },
    [h, linkedFirst]
  )

  const remove = useCallback(
    (wid: string) => {
      h.set((a) => {
        const { [wid]: _, ...rest } = a.widgets // eslint-disable-line @typescript-eslint/no-unused-vars
        return {
          ...a,
          widgets: rest,
          layouts: {
            lg: a.layouts.lg.filter((l) => l.i !== wid),
            sm: a.layouts.sm?.filter((l) => l.i !== wid)
          }
        }
      })
      setSelected(null)
    },
    [h]
  )

  const duplicate = useCallback(
    (wid: string) => {
      const nid = newId()
      h.set((a) => {
        const src = a.widgets[wid]
        const l = a.layouts.lg.find((x) => x.i === wid)
        if (!src || !l) return a
        const lgItem = { i: nid, x: l.x, y: l.y + l.h, w: l.w, h: l.h }
        const lg = [...a.layouts.lg, lgItem]
        return {
          ...a,
          widgets: {
            ...a.widgets,
            [nid]: {
              ...structuredClone(src),
              id: nid,
              title: src.title + tx(' (salinan)', ' (copy)')
            }
          },
          layouts: { lg, sm: reconcileSmall(lg, a.layouts.sm) }
        }
      })
      setSelected(nid)
    },
    [h]
  )

  // Keyboard shortcuts.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const typing =
        /input|textarea|select/i.test((e.target as HTMLElement)?.tagName ?? '') ||
        (e.target as HTMLElement)?.isContentEditable
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void save()
      } else if (typing) return
      else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) h.redo()
        else h.undo()
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        h.redo()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected && !preview) {
        e.preventDefault()
        remove(selected)
      } else if (mod && e.key.toLowerCase() === 'd' && selected) {
        e.preventDefault()
        duplicate(selected)
      } else if (e.key === 'Escape') setSelected(null)
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [save, h, selected, remove, duplicate, preview])

  const selW = app && selected ? app.widgets[selected] : null
  const { lang } = useLanguage()
  // Category labels are language-dependent getters: recompute when the UI language changes.
  const grouped = useMemo(
    () =>
      CATEGORIES.map((c) => ({
        id: c.id,
        label: c.label,
        items: WIDGET_LIST.filter((d) => d.category === c.id)
      })),
    [lang]
  ) // eslint-disable-line react-hooks/exhaustive-deps

  if (error)
    return (
      <div className="app-loading">
        <div className="panel" style={{ maxWidth: 460 }}>
          <div className="panel-head">
            {tx('Tidak dapat membuka editor', 'Cannot open the editor')}
          </div>
          <p className="gh-muted">{error}</p>
          <Link className="gh-btn ghost" to="/apps/app-builder">
            {tx('Kembali', 'Back')}
          </Link>
        </div>
      </div>
    )
  if (!app || !asset)
    return <div className="app-loading">{tx('Memuat editor…', 'Loading editor…')}</div>

  const width = DEVICE_WIDTH[device]

  return (
    <AppConfigCtx.Provider value={app}>
      <AppDataProvider design={!preview}>
        <div className="ab-editor-shell">
          <header className="ab-topbar">
            <button
              className="ui-icon-btn"
              title={tx('Kembali ke App Builder', 'Back to App Builder')}
              onClick={async () => {
                if (
                  dirty &&
                  !(await confirmDialog({
                    title: tx('Tinggalkan editor?', 'Leave the editor?'),
                    message: tx('Ada perubahan yang belum disimpan.', 'You have unsaved changes.'),
                    confirmLabel: tx('Tinggalkan', 'Leave'),
                    danger: true
                  }))
                )
                  return
                navigate('/apps/app-builder')
              }}
            >
              <ArrowLeft size={17} strokeWidth={1.75} />
            </button>
            <button
              className={`ui-icon-btn ${palette ? 'on' : ''}`}
              title={tx('Panel widget', 'Widget panel')}
              onClick={() => setPalette((v) => !v)}
            >
              <PanelLeft size={17} strokeWidth={1.75} />
            </button>
            <input
              className="ab-title-input"
              value={app.header.title}
              onChange={(e) =>
                h.set((a) => ({ ...a, header: { ...a.header, title: e.target.value } }), true)
              }
              aria-label={tx('Judul aplikasi', 'App title')}
            />
            {dirty && <span className="ab-dirty">{tx('Belum disimpan', 'Unsaved')}</span>}
            <span className="push" />
            <div className="ab-seg">
              <button
                className={!preview ? 'active' : ''}
                onClick={() => setPreview(false)}
                title={tx('Mode desain', 'Design mode')}
              >
                <MousePointer2 size={14} strokeWidth={1.75} /> <span>{tx('Desain', 'Design')}</span>
              </button>
              <button
                className={preview ? 'active' : ''}
                onClick={() => (setPreview(true), setSelected(null))}
                title={tx('Mode pratinjau (interaktif)', 'Preview mode (interactive)')}
              >
                <Eye size={14} strokeWidth={1.75} /> <span>{tx('Pratinjau', 'Preview')}</span>
              </button>
            </div>
            <div className="ab-seg">
              {(
                [
                  ['desktop', Monitor, 'Desktop'],
                  ['tablet', Tablet, 'Tablet'],
                  ['phone', Smartphone, tx('Ponsel', 'Phone')]
                ] as const
              ).map(([d, I, label]) => (
                <button
                  key={d}
                  className={device === d ? 'active' : ''}
                  onClick={() => setDevice(d)}
                  title={label}
                >
                  <I size={14} strokeWidth={1.75} />
                </button>
              ))}
            </div>
            <button
              className="ui-icon-btn"
              title={tx('Urungkan (Ctrl+Z)', 'Undo (Ctrl+Z)')}
              disabled={!h.canUndo}
              onClick={h.undo}
            >
              <Undo2 size={16} strokeWidth={1.75} />
            </button>
            <button
              className="ui-icon-btn"
              title={tx('Ulangi (Ctrl+Y)', 'Redo (Ctrl+Y)')}
              disabled={!h.canRedo}
              onClick={h.redo}
            >
              <Redo2 size={16} strokeWidth={1.75} />
            </button>
            <ThemeCycleButton />
            <Link className="gh-btn ghost small" to={`/apps/view/${asset.id}`} target="_blank">
              <Eye size={14} strokeWidth={1.75} /> {tx('Lihat', 'View')}
            </Link>
            <button
              className="gh-btn small"
              onClick={() => void save()}
              disabled={saving || !dirty}
            >
              <Save size={14} strokeWidth={1.75} />{' '}
              {saving ? tx('Menyimpan…', 'Saving…') : tx('Simpan', 'Save')}
            </button>
          </header>

          <div className="ab-editor-main">
            {palette && !preview && (
              <aside className="ab-palette">
                {grouped.map((g) => (
                  <div key={g.id} className="ab-palette-group">
                    <h6>{g.label}</h6>
                    <div className="ab-palette-items">
                      {g.items.map((d) => (
                        <button
                          key={d.type}
                          className="ab-palette-item"
                          draggable
                          unselectable="on"
                          title={d.description}
                          onDragStart={(e) => {
                            dragging.type = d.type
                            e.dataTransfer.setData(DRAG_MIME, d.type)
                            e.dataTransfer.setData('text/plain', '')
                            e.dataTransfer.effectAllowed = 'copy'
                          }}
                          onDragEnd={() => (dragging.type = null)}
                          onClick={() =>
                            addWidget(d.type, undefined, device === 'phone' ? 'sm' : 'lg')
                          }
                        >
                          <d.icon size={18} strokeWidth={1.6} />
                          <span>{d.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </aside>
            )}

            <main
              className="ab-stage"
              onMouseDown={(e) => e.target === e.currentTarget && setSelected(null)}
            >
              <div className={`ab-device ${device}`} style={{ width: width ?? undefined }}>
                <AppView app={app}>
                  <AppCanvas
                    app={app}
                    mode={preview ? 'preview' : 'edit'}
                    breakpoint={device === 'phone' ? 'sm' : 'lg'}
                    selectedId={selected}
                    onSelect={setSelected}
                    onLayoutChange={(bp, layout, user) =>
                      h.set(
                        (a) => ({
                          ...a,
                          layouts:
                            bp === 'lg'
                              ? { lg: layout, sm: reconcileSmall(layout, a.layouts.sm) }
                              : { ...a.layouts, sm: layout }
                        }),
                        user ? 'push' : 'replace'
                      )
                    }
                    onDropWidget={(type, at, bp) => addWidget(type, at, bp)}
                    onRemove={remove}
                    onDuplicate={duplicate}
                  />
                </AppView>
              </div>
            </main>

            {!preview && (
              <aside className="ab-settings">
                {selW ? (
                  <WidgetPanel
                    key={selW.id}
                    w={selW}
                    app={app}
                    onClose={() => setSelected(null)}
                    onChange={(fn) =>
                      h.set(
                        (a) => ({
                          ...a,
                          widgets: { ...a.widgets, [selW.id]: fn(a.widgets[selW.id]) }
                        }),
                        true
                      )
                    }
                  />
                ) : (
                  <AppPanel app={app} onChange={(fn) => h.set(fn, true)} />
                )}
              </aside>
            )}
          </div>
          {toast && <div className="ab-toast">{toast}</div>}
        </div>
      </AppDataProvider>
    </AppConfigCtx.Provider>
  )
}
