import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ExternalLink,
  Monitor,
  MousePointer2,
  Play,
  Plus,
  Redo2,
  Save,
  Settings2,
  Smartphone,
  Tablet,
  Undo2
} from 'lucide-react'
import { fetchAsset, updateAsset } from '../../services/api'
import type { PortalAsset } from '../../types/portal'
import { ThemeCycleButton } from '../../theme'
import { AppCanvas } from '../../appbuilder/Canvas'
import { AppDataProvider } from '../../appbuilder/data'
import { isHostedDataset, useLinkedMap } from '../../appbuilder/linkedMap'
import { layerSourceId } from '../../appbuilder/layerSource'
import { AppConfigCtx } from '../../appbuilder/controls'
import { WIDGETS } from '../../appbuilder/widgets/registry'
import {
  newId,
  reconcileSmall,
  type AppConfig,
  type WidgetConfig,
  type WidgetType
} from '../../appbuilder/types'
import { AppView, normalizeConfig } from '../../appbuilder/AppView'
import { AppPanel, WidgetPanel } from './Inspector'
import { WidgetPalette } from './WidgetPalette'
import '../../styles/appbuilder.css'
import { tx } from '../../i18n'
import { confirmDialog } from '../../components/dialogs'

type Device = 'desktop' | 'tablet' | 'phone'
const DEVICE_WIDTH: Record<Device, number | null> = { desktop: null, tablet: 900, phone: 390 }

function useMedia(query: string) {
  const [on, setOn] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const m = matchMedia(query)
    const update = () => setOn(m.matches)
    update()
    m.addEventListener('change', update)
    return () => m.removeEventListener('change', update)
  }, [query])
  return on
}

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

export function AppEditorPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [asset, setAsset] = useState<PortalAsset | null>(null)
  const [error, setError] = useState<string | null>(null)
  const h = useHistory(null)
  const app = h.now
  const [saved, setSaved] = useState<string>('')
  const [selected, setSelected] = useState<string | null>(null)
  const [device, setDevice] = useState<Device>(() =>
    matchMedia('(max-width: 767px)').matches ? 'phone' : 'desktop'
  )
  const [preview, setPreview] = useState(false)
  // Side by side on a wide screen; on a narrow one they lie over the canvas, one at a time.
  const narrow = useMedia('(max-width: 1100px)')
  const [panels, setPanels] = useState({ left: !narrow, right: !narrow })
  useEffect(() => setPanels({ left: !narrow, right: !narrow }), [narrow])
  const show = (side: 'left' | 'right', open: boolean) =>
    setPanels((p) => ({ ...(open && narrow ? { left: false, right: false } : p), [side]: open }))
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
            <div className="ab-topbar-start">
              <button
                className="ui-icon-btn"
                title={tx('Kembali ke App Builder', 'Back to App Builder')}
                aria-label={tx('Kembali ke App Builder', 'Back to App Builder')}
                onClick={async () => {
                  if (
                    dirty &&
                    !(await confirmDialog({
                      title: tx('Tinggalkan editor?', 'Leave the editor?'),
                      message: tx(
                        'Ada perubahan yang belum disimpan.',
                        'You have unsaved changes.'
                      ),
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
              <input
                className="ab-title-input"
                value={app.header.title}
                onChange={(e) =>
                  h.set((a) => ({ ...a, header: { ...a.header, title: e.target.value } }), true)
                }
                aria-label={tx('Judul aplikasi', 'App title')}
              />
              <span className={`ab-saved${dirty ? ' dirty' : ''}`} role="status">
                {dirty ? tx('Belum disimpan', 'Unsaved') : tx('Tersimpan', 'Saved')}
              </span>
            </div>
            <div className="ab-topbar-mid">
              <div className="ab-seg" role="group" aria-label={tx('Mode', 'Mode')}>
                <button
                  className={!preview ? 'active' : ''}
                  aria-pressed={!preview}
                  onClick={() => setPreview(false)}
                >
                  <MousePointer2 size={14} strokeWidth={1.75} /> {tx('Desain', 'Design')}
                </button>
                <button
                  className={preview ? 'active' : ''}
                  aria-pressed={preview}
                  onClick={() => (setPreview(true), setSelected(null))}
                  title={tx(
                    'Coba aplikasinya, termasuk perubahan yang belum disimpan',
                    'Try the app, with the changes that are not saved yet'
                  )}
                >
                  <Play size={14} strokeWidth={1.75} /> {tx('Pratinjau', 'Preview')}
                </button>
              </div>
              <div className="ab-seg" role="group" aria-label={tx('Ukuran layar', 'Screen size')}>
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
                    aria-pressed={device === d}
                    onClick={() => setDevice(d)}
                    title={label}
                    aria-label={label}
                  >
                    <I size={15} strokeWidth={1.75} />
                  </button>
                ))}
              </div>
            </div>
            <div className="ab-topbar-end">
              <button
                className="ui-icon-btn"
                title={tx('Urungkan (Ctrl+Z)', 'Undo (Ctrl+Z)')}
                aria-label={tx('Urungkan', 'Undo')}
                disabled={!h.canUndo}
                onClick={h.undo}
              >
                <Undo2 size={16} strokeWidth={1.75} />
              </button>
              <button
                className="ui-icon-btn"
                title={tx('Ulangi (Ctrl+Y)', 'Redo (Ctrl+Y)')}
                aria-label={tx('Ulangi', 'Redo')}
                disabled={!h.canRedo}
                onClick={h.redo}
              >
                <Redo2 size={16} strokeWidth={1.75} />
              </button>
              <ThemeCycleButton />
              <Link
                className="gh-btn ghost small"
                to={`/apps/view/${asset.id}`}
                target="_blank"
                title={tx(
                  'Buka versi tersimpan di tab baru',
                  'Open the saved version in a new tab'
                )}
              >
                <ExternalLink size={14} strokeWidth={1.75} /> <span>{tx('Buka', 'Open')}</span>
              </Link>
              <button
                className="gh-btn small"
                onClick={() => void save()}
                disabled={saving || !dirty}
              >
                <Save size={14} strokeWidth={1.75} />{' '}
                {saving ? tx('Menyimpan…', 'Saving…') : tx('Simpan', 'Save')}
              </button>
            </div>
          </header>

          <div className="ab-editor-main">
            {!preview && panels.left && (
              <WidgetPalette
                onAdd={(type) => {
                  addWidget(type, undefined, device === 'phone' ? 'sm' : 'lg')
                  if (narrow) show('left', false)
                }}
                onClose={() => show('left', false)}
              />
            )}
            {!preview && !panels.left && (
              <button className="ab-side-open left" onClick={() => show('left', true)}>
                <Plus size={16} strokeWidth={1.75} /> {tx('Widget', 'Widgets')}
              </button>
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
                    onSettings={panels.right ? undefined : () => show('right', true)}
                  />
                </AppView>
              </div>
            </main>

            {!preview && !panels.right && (
              <button className="ab-side-open right" onClick={() => show('right', true)}>
                <Settings2 size={16} strokeWidth={1.75} /> {tx('Pengaturan', 'Settings')}
              </button>
            )}
            {!preview && panels.right && (
              <aside className="ab-settings" aria-label={tx('Pengaturan', 'Settings')}>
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
                  <AppPanel
                    app={app}
                    asset={asset}
                    onClose={() => show('right', false)}
                    onChange={(fn) => h.set(fn, true)}
                  />
                )}
              </aside>
            )}
          </div>
          {toast && (
            <div className="ab-toast" role="status">
              {toast}
            </div>
          )}
        </div>
      </AppDataProvider>
    </AppConfigCtx.Provider>
  )
}
