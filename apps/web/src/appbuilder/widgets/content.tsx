// Content widgets: Text (safe Markdown subset), Image, Embed, Button, Divider.
import { ExternalLink, ImageOff } from 'lucide-react'
import { collectionBBox, useAppData } from '../data'
import type { WidgetConfig } from '../types'
import { Markdown, safeUrl } from '../../components/Markdown'
import { tx } from '../../i18n'
import { useMapSources } from './map'

export { Markdown, safeUrl }

export function TextWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  return (
    <div className={`ab-text size-${p.size || 'md'} align-${p.align || 'left'}`}>
      <Markdown text={p.text || ''} />
    </div>
  )
}

export function ImageWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  const src = safeUrl(p.url)
  if (!src)
    return (
      <div className="ab-placeholder">
        <ImageOff size={18} strokeWidth={1.5} /> Masukkan URL gambar (https)
      </div>
    )
  const img = (
    <img
      className="ab-image"
      src={src}
      alt={p.alt || ''}
      style={{ objectFit: p.fit || 'cover' }}
      loading="lazy"
      referrerPolicy="no-referrer"
    />
  )
  const href = safeUrl(p.link)
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="ab-image-link">
      {img}
    </a>
  ) : (
    img
  )
}

export function EmbedWidget({ w }: { w: WidgetConfig }) {
  const { design } = useAppData()
  const url = (w.props.url || '').trim()
  if (!/^https:\/\//i.test(url))
    return (
      <div className="ab-placeholder">
        {tx(
          'Masukkan URL https yang mengizinkan disematkan (iframe)',
          'Enter an https URL that allows embedding (iframe)'
        )}
      </div>
    )
  return (
    <div className="ab-embed">
      <iframe
        src={url}
        title={w.title || tx('Embed', tx('Embed', tx('Embed', 'Embed')))}
        sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
        referrerPolicy="no-referrer"
        loading="lazy"
        style={{ pointerEvents: design ? 'none' : undefined }}
      />
    </div>
  )
}

export function ButtonWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  const { clearFilters, select, map, datasets, design } = useAppData()
  const mapSources = useMapSources()
  const run = () => {
    if (design) return
    if (p.action === 'clear') {
      clearFilters()
      select(null)
    } else if (p.action === 'zoom') {
      const all = mapSources.flatMap((s) => datasets[s.id]?.features ?? [])
      const b = collectionBBox(all)
      if (b) map()?.fitBounds(b)
    }
  }
  const href = p.action === 'url' || !p.action ? safeUrl(p.url) : null
  const cls = `gh-btn ${p.variant === 'ghost' ? 'ghost' : ''} ${p.full ? 'full' : ''}`
  return (
    <div className={`ab-button align-${p.align || 'center'}`}>
      {href ? (
        <a
          className={cls}
          href={href}
          target={p.newTab !== false ? '_blank' : undefined}
          rel="noopener noreferrer"
          onClick={(e) => design && e.preventDefault()}
        >
          {p.label || tx('Buka', 'Open')}{' '}
          {p.newTab !== false && <ExternalLink size={14} strokeWidth={1.75} />}
        </a>
      ) : (
        <button className={cls} onClick={run}>
          {p.label ||
            (p.action === 'clear' ? tx('Reset filter', 'Reset filters') : tx('Tombol', 'Button'))}
        </button>
      )}
    </div>
  )
}

export function DividerWidget({ w }: { w: WidgetConfig }) {
  return (
    <div className="ab-divider">
      <span />
      {w.props.label && <em>{w.props.label}</em>}
      <span />
    </div>
  )
}
