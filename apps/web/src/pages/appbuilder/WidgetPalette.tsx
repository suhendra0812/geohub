import { useState, type CSSProperties } from 'react'
import { PanelLeftClose } from 'lucide-react'
import { dragging, DRAG_MIME } from '../../appbuilder/Canvas'
import type { WidgetType } from '../../appbuilder/types'
import { CATEGORIES, WIDGET_LIST } from '../../appbuilder/widgets/registry'
import { SearchInput, typeColor } from '../../components/ui'
import { tx } from '../../i18n'

/** Icon color per category, from the asset types the widgets show. */
const CATEGORY_COLOR: Record<string, string> = {
  map: typeColor('map'),
  data: typeColor('dataset'),
  chart: typeColor('service'),
  content: typeColor('app')
}

/** The widgets to put on the canvas: drag one there, or click it to add it at the bottom. */
export function WidgetPalette({
  onAdd,
  onClose
}: {
  onAdd: (type: WidgetType) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const found = WIDGET_LIST.filter((d) =>
    `${d.label} ${d.description}`.toLowerCase().includes(needle)
  )
  return (
    <aside className="ab-palette" aria-label={tx('Widget', 'Widgets')}>
      <div className="ab-palette-top">
        <div className="ab-side-head">
          <h2>{tx('Widget', 'Widgets')}</h2>
          <button
            className="ui-icon-btn sm"
            onClick={onClose}
            title={tx('Tutup panel widget', 'Close the widget panel')}
            aria-label={tx('Tutup panel widget', 'Close the widget panel')}
          >
            <PanelLeftClose size={16} strokeWidth={1.75} />
          </button>
        </div>
        <SearchInput
          value={q}
          onChange={setQ}
          placeholder={tx('Cari widget…', 'Search widgets…')}
        />
      </div>
      {CATEGORIES.map((c) => {
        const items = found.filter((d) => d.category === c.id)
        if (!items.length) return null
        return (
          <section
            key={c.id}
            className="ab-palette-group"
            style={{ '--cat': CATEGORY_COLOR[c.id] } as CSSProperties}
          >
            <h3>{c.label}</h3>
            <div className="ab-palette-items">
              {items.map((d) => (
                <button
                  key={d.type}
                  className="ab-palette-item"
                  draggable
                  title={d.description}
                  onDragStart={(e) => {
                    dragging.type = d.type
                    e.dataTransfer.setData(DRAG_MIME, d.type)
                    e.dataTransfer.setData('text/plain', '')
                    e.dataTransfer.effectAllowed = 'copy'
                  }}
                  onDragEnd={() => (dragging.type = null)}
                  onClick={() => onAdd(d.type)}
                >
                  <d.icon size={16} strokeWidth={1.75} aria-hidden />
                  <span>{d.label}</span>
                </button>
              ))}
            </div>
          </section>
        )
      })}
      {found.length === 0 && (
        <p className="gh-muted small">{tx('Tidak ada yang cocok.', 'Nothing matches.')}</p>
      )}
      <p className="ab-palette-tip">
        {tx(
          'Seret widget ke kanvas, atau klik untuk menaruhnya di bawah.',
          'Drag a widget to the canvas, or click it to add it at the bottom.'
        )}
      </p>
    </aside>
  )
}
