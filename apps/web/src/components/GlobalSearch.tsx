// Search from anywhere in the portal: pages, apps and assets, opened with Ctrl/⌘ K.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LayoutGrid, Search } from 'lucide-react'
import { PORTAL_APPS, searchAssets } from '../services/api'
import type { PortalAsset } from '../types/portal'
import { assetRoute } from '../lib/assetRoute'
import { useLanguage, tx } from '../i18n'
import { APP_ICONS, ASSET_ICONS, appColor, assetFacet, typeColor, type IconType } from './ui'

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform)

export interface SearchPage {
  to: string
  label: string
  icon: IconType
}
interface Entry {
  key: string
  to: string
  label: string
  kind: string
  icon: IconType
  /** Only for apps and assets. */
  color?: string
}

export function GlobalSearch({ pages }: { pages: SearchPage[] }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen(true)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return (
    <>
      <button
        className="shell-search"
        onClick={() => setOpen(true)}
        aria-label={tx('Cari aset, aplikasi, dan halaman', 'Search assets, apps and pages')}
        aria-keyshortcuts="Control+K Meta+K"
      >
        <Search size={16} strokeWidth={1.75} />
        <span className="shell-search-text">
          {tx('Cari aset, aplikasi…', 'Search assets, apps…')}
        </span>
        <kbd>{IS_MAC ? '⌘ K' : 'Ctrl K'}</kbd>
      </button>
      {open && <SearchDialog pages={pages} onClose={() => setOpen(false)} />}
    </>
  )
}

function SearchDialog({ pages, onClose }: { pages: SearchPage[]; onClose: () => void }) {
  const navigate = useNavigate()
  const { t } = useLanguage()
  const dialog = useRef<HTMLDialogElement>(null)
  const listId = useId()
  const [q, setQ] = useState('')
  const [assets, setAssets] = useState<PortalAsset[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [active, setActive] = useState(0)

  // The native modal keeps Tab inside, closes on Escape and gives the focus back.
  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
  }, [])

  useEffect(() => {
    let stale = false
    setState('loading')
    const id = window.setTimeout(
      () => {
        searchAssets({ q: q.trim() || undefined, limit: 8 })
          .then((r) => {
            if (stale) return
            setAssets(r.items)
            setState('ready')
          })
          .catch(() => {
            if (stale) return
            setAssets([])
            setState('error')
          })
      },
      q ? 200 : 0
    )
    return () => {
      stale = true
      window.clearTimeout(id)
    }
  }, [q])

  const entries = useMemo<Entry[]>(() => {
    const hit = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase())
    return [
      ...PORTAL_APPS.filter((a) => hit(a.name)).map((a) => ({
        key: 'app:' + a.id,
        to: a.route,
        label: a.name,
        kind: tx('Aplikasi', 'App'),
        icon: APP_ICONS[a.id] ?? LayoutGrid,
        color: appColor(a.id)
      })),
      ...(q.trim() ? pages.filter((p) => hit(p.label)) : []).map((p) => ({
        key: 'page:' + p.to,
        to: p.to,
        label: p.label,
        kind: tx('Halaman', 'Page'),
        icon: p.icon
      })),
      ...assets.map((a) => ({
        key: a.id,
        to: assetRoute(a),
        label: a.title,
        kind: t('typeLabel.' + assetFacet(a)),
        icon: ASSET_ICONS[assetFacet(a)] ?? LayoutGrid,
        color: typeColor(assetFacet(a))
      }))
    ]
  }, [q, assets, pages, t])

  const at = Math.min(active, entries.length - 1)
  useEffect(() => {
    document.getElementById(`${listId}-${at}`)?.scrollIntoView({ block: 'nearest' })
  }, [at, listId])

  const go = (e?: Entry) => {
    if (!e) return
    dialog.current?.close()
    navigate(e.to)
  }

  return (
    <dialog
      ref={dialog}
      className="gs"
      aria-label={tx('Pencarian', 'Search')}
      onClose={onClose}
      onMouseDown={(e) => e.target === e.currentTarget && e.currentTarget.close()}
    >
      <label className="gs-input">
        <Search size={18} strokeWidth={1.75} />
        <input
          autoFocus
          value={q}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={at >= 0 ? `${listId}-${at}` : undefined}
          aria-label={tx('Cari aset, aplikasi, dan halaman', 'Search assets, apps and pages')}
          placeholder={tx('Cari aset, aplikasi, dan halaman…', 'Search assets, apps and pages…')}
          onChange={(e) => {
            setQ(e.target.value)
            setActive(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (!entries.length) return
              const step = e.key === 'ArrowDown' ? 1 : -1
              setActive((at + step + entries.length) % entries.length)
            } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              go(entries[at])
            }
          }}
        />
      </label>
      <div className="gs-list" id={listId} role="listbox" aria-label={tx('Hasil', 'Results')}>
        {entries.map(({ key, label, kind, icon: I, color, ...e }, i) => (
          <div
            key={key}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === at}
            className={`gs-item ${i === at ? 'active' : ''}`}
            onMouseMove={() => setActive(i)}
            onClick={() => go({ key, label, kind, icon: I, ...e })}
          >
            <I size={16} strokeWidth={1.75} style={{ color }} />
            <span className="gs-label">{label}</span>
            <span className="gs-kind">{kind}</span>
          </div>
        ))}
      </div>
      <div className="gs-status" role="status">
        {state === 'error'
          ? tx('Aset tidak dapat dimuat.', 'Assets could not be loaded.')
          : state === 'ready' && entries.length === 0
            ? tx('Tidak ada yang cocok.', 'Nothing matches.')
            : ''}
      </div>
    </dialog>
  )
}
