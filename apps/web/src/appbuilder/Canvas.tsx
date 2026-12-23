// Grid canvas shared by the builder (edit/preview) and the published viewer.
// Desktop uses a 12-column layout; below 760px a separate 4-column phone layout.
import {
  Component,
  memo,
  useMemo,
  useRef,
  type DragEvent as ReactDragEvent,
  type ReactNode,
  type RefObject
} from 'react'
import GridLayout, {
  useContainerWidth,
  verticalCompactor,
  type Layout,
  type LayoutItem
} from 'react-grid-layout'
import 'react-grid-layout/css/styles.css'
import { Copy, GripVertical, Settings2, Trash2 } from 'lucide-react'
import { WIDGETS } from './widgets/registry'
import {
  BREAKPOINTS,
  COLS,
  reconcileSmall,
  type AppConfig,
  type GridLayout as GL,
  type WidgetConfig,
  type WidgetType
} from './types'
import { tx } from '../i18n'

class WidgetBoundary extends Component<
  { children: ReactNode; name: string },
  { err: Error | null }
> {
  state = { err: null as Error | null }
  static getDerivedStateFromError(err: Error) {
    return { err }
  }
  render() {
    return this.state.err ? (
      <div className="ab-placeholder err">
        {tx('Widget “{n}” gagal dimuat: {m}', 'Widget “{n}” could not be loaded: {m}', {
          n: this.props.name,
          m: this.state.err.message
        })}
      </div>
    ) : (
      this.props.children
    )
  }
}

export const DRAG_MIME = 'application/x-geohub-widget'
/** Widget type currently dragged from the palette (dataTransfer is unreadable during dragover). */
export const dragging: { type: WidgetType | null } = { type: null }

const Frame = memo(function Frame({
  w,
  edit,
  selected,
  onSelect,
  onRemove,
  onDuplicate,
  onSettings
}: {
  w: WidgetConfig
  edit: boolean
  selected: boolean
  onSelect?: (id: string) => void
  onRemove?: (id: string) => void
  onDuplicate?: (id: string) => void
  onSettings?: () => void
}) {
  const def = WIDGETS[w.type]
  if (!def)
    return (
      <div className="ab-placeholder err">
        {tx('Widget tidak dikenal: {t}', 'Unknown widget: {t}', { t: w.type })}
      </div>
    )
  const View = def.View
  return (
    <>
      <div
        className={`ab-cell frame-${w.frame ?? 'card'} type-${w.type} ${selected ? 'selected' : ''}`}
      >
        {w.showTitle && w.title && <div className="ab-cell-title">{w.title}</div>}
        <div className="ab-cell-body">
          <WidgetBoundary name={def.label}>
            <View w={w} />
          </WidgetBoundary>
        </div>
        {edit && (
          <div
            className="ab-cell-overlay ab-drag"
            role="button"
            tabIndex={0}
            aria-pressed={selected}
            aria-label={tx('Pilih widget {n}', 'Select widget {n}', { n: w.title || def.label })}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              onSelect?.(w.id)
            }}
            onMouseDown={() => onSelect?.(w.id)}
            onTouchStart={() => onSelect?.(w.id)}
          />
        )}
      </div>
      {/* Outside the cell, which cuts off what is over its edge. */}
      {edit && (
        <>
          <div className="ab-cell-tag ab-drag">
            <GripVertical size={12} /> {w.title || def.label}
          </div>
          {selected && (
            <div className="ab-cell-actions">
              {onSettings && (
                <button
                  title={tx('Pengaturan', 'Settings')}
                  aria-label={tx('Pengaturan', 'Settings')}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={onSettings}
                >
                  <Settings2 size={14} strokeWidth={1.75} />
                </button>
              )}
              <button
                title={tx('Duplikat', 'Duplicate')}
                aria-label={tx('Duplikat', 'Duplicate')}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => onDuplicate?.(w.id)}
              >
                <Copy size={14} strokeWidth={1.75} />
              </button>
              <button
                title={tx('Hapus', 'Delete')}
                aria-label={tx('Hapus', 'Delete')}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => onRemove?.(w.id)}
              >
                <Trash2 size={14} strokeWidth={1.75} />
              </button>
            </div>
          )}
        </>
      )}
    </>
  )
})

const sameLayout = (a: readonly LayoutItem[], b: readonly LayoutItem[]) => {
  if (a.length !== b.length) return false
  const m = new Map(b.map((x) => [x.i, x]))
  return a.every((x) => {
    const y = m.get(x.i)
    return y && y.x === x.x && y.y === x.y && y.w === x.w && y.h === x.h
  })
}

export function AppCanvas({
  app,
  mode,
  selectedId,
  onSelect,
  onLayoutChange,
  onDropWidget,
  onRemove,
  onDuplicate,
  onSettings,
  breakpoint
}: {
  app: AppConfig
  /** Force a layout (builder device preview); otherwise chosen from the width. */
  breakpoint?: 'lg' | 'sm'
  mode: 'edit' | 'preview' | 'view'
  selectedId?: string | null
  onSelect?: (id: string | null) => void
  /** `user` is true for a drag/resize by the author, false for automatic compaction. */
  onLayoutChange?: (bp: 'lg' | 'sm', layout: GL, user: boolean) => void
  onDropWidget?: (
    type: WidgetType,
    item: { x: number; y: number; w: number; h: number },
    bp: 'lg' | 'sm'
  ) => void
  onRemove?: (id: string) => void
  onDuplicate?: (id: string) => void
  /** Shown as a button on the selected widget while the settings are closed. */
  onSettings?: () => void
}) {
  const { width, containerRef, mounted } = useContainerWidth({
    measureBeforeMount: true,
    debounceTimeout: 60
  })
  const edit = mode === 'edit'
  const bp: 'lg' | 'sm' = breakpoint ?? (width >= BREAKPOINTS.lg ? 'lg' : 'sm')
  const cols = COLS[bp]
  const layout = useMemo<GL>(() => {
    const base = bp === 'lg' ? app.layouts.lg : reconcileSmall(app.layouts.lg, app.layouts.sm)
    return base.map((l) => {
      const def = WIDGETS[app.widgets[l.i]?.type]
      return { ...l, minW: Math.min(def?.size.minW ?? 1, cols), minH: def?.size.minH ?? 1 }
    })
  }, [app.layouts, app.widgets, bp, cols])
  const last = useRef<readonly LayoutItem[]>(layout)
  const interacting = useRef(false)
  const userChange = useRef(false)
  const startInteraction = () => {
    interacting.current = true
    userChange.current = true
  }
  const stopInteraction = () => {
    interacting.current = false
  }
  const gap = app.grid.gap

  const handleLayout = (all: Layout) => {
    const next = all.filter((l) => l.i !== '__drop__')
    if (!edit || sameLayout(next, last.current) || sameLayout(next, layout)) return
    last.current = next
    const user = userChange.current
    if (!interacting.current) userChange.current = false
    onLayoutChange?.(
      bp,
      next.map(({ i, x, y, w, h }) => ({ i, x, y, w, h })),
      user
    )
  }

  const size = (t: WidgetType | null) => {
    const s = t ? WIDGETS[t]?.size : null
    return s ? { w: Math.min(s.w, cols), h: s.h } : { w: 4, h: 4 }
  }

  return (
    <div
      ref={containerRef as RefObject<HTMLDivElement>}
      className={`ab-canvas ${edit ? 'editing' : ''} density-${app.theme.density}`}
      style={{ maxWidth: app.grid.maxWidth ?? undefined }}
      onMouseDown={(e) => {
        if (edit && e.target === e.currentTarget) onSelect?.(null)
      }}
    >
      {mounted && (
        <GridLayout
          width={width}
          layout={layout}
          gridConfig={{
            cols,
            rowHeight: app.grid.rowHeight,
            margin: [gap, gap],
            containerPadding: [0, 0]
          }}
          dragConfig={{ enabled: edit, handle: '.ab-drag', threshold: 4 }}
          resizeConfig={{ enabled: edit, handles: ['s', 'e', 'w', 'se', 'sw', 'ne', 'nw'] }}
          dropConfig={{ enabled: edit, defaultItem: size(dragging.type) }}
          droppingItem={{ i: '__drop__', x: 0, y: 0, ...size(dragging.type) }}
          onDropDragOver={(e: ReactDragEvent) =>
            edit && (dragging.type || e.dataTransfer?.types.includes(DRAG_MIME))
              ? size(dragging.type)
              : false
          }
          onDrop={(_l, item) => {
            if (item && dragging.type)
              onDropWidget?.(dragging.type, { x: item.x, y: item.y, w: item.w, h: item.h }, bp)
            dragging.type = null
          }}
          compactor={verticalCompactor}
          onLayoutChange={handleLayout}
          onDragStart={startInteraction}
          onDragStop={stopInteraction}
          onResizeStart={startInteraction}
          onResizeStop={stopInteraction}
          className="ab-grid"
        >
          {layout.map((l) => {
            const w = app.widgets[l.i]
            return (
              <div key={l.i} onClick={() => edit && onSelect?.(l.i)}>
                {w ? (
                  <Frame
                    w={w}
                    edit={edit}
                    selected={edit && selectedId === l.i}
                    onSelect={onSelect ?? undefined}
                    onRemove={onRemove}
                    onDuplicate={onDuplicate}
                    onSettings={onSettings}
                  />
                ) : null}
              </div>
            )
          })}
        </GridLayout>
      )}
      {edit && !layout.length && (
        <div className="ab-canvas-empty">
          {tx(
            'Kanvas masih kosong. Seret widget ke sini, atau klik widget di panel untuk menambahkannya.',
            'The canvas is empty. Drag a widget here, or click one in the panel to add it.'
          )}
        </div>
      )}
    </div>
  )
}
