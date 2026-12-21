// "Kelola" (Manage) dropdown for a content item: asset details, move to
// folder, delete. Rendered in a portal with fixed positioning so it is never
// clipped by scrolling tables or cards.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, FolderInput, Info, MoreHorizontal, Trash2 } from 'lucide-react'
import { tx } from '../../i18n'

export interface ItemMenuProps {
  /** `button` = labelled "Kelola" button (cards), `icon` = ⋯ icon button (table rows). */
  variant: 'button' | 'icon'
  /** Open the asset details page. */
  onDetails: () => void
  onMove?: () => void
  onDelete?: () => void
}

const MENU_W = 220

export function ItemMenu({ variant, onDetails, onMove, onDelete }: ItemMenuProps) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!open || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    const h = menu.current?.offsetHeight ?? 140
    const below = r.bottom + 6 + h <= window.innerHeight - 8
    const top = below ? r.bottom + 6 : Math.max(8, r.top - 6 - h)
    // align with the button's left edge on cards, right edge on table rows; keep inside the viewport
    let left = variant === 'button' ? r.left : r.right - MENU_W
    left = Math.min(Math.max(8, left), window.innerWidth - MENU_W - 8)
    setPos({ top, left })
  }, [open, variant])

  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (menu.current?.contains(e.target as Node) || btn.current?.contains(e.target as Node))
        return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        btn.current?.focus()
      }
    }
    const onScroll = () => setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>('button')?.focus())
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [open])

  const run = (fn?: () => void) => () => {
    setOpen(false)
    fn?.()
  }

  const item = (icon: ReactNode, label: string, fn: (() => void) | undefined, danger = false) =>
    fn && (
      <button role="menuitem" className={danger ? 'danger' : undefined} onClick={run(fn)}>
        {icon}
        {label}
      </button>
    )

  return (
    <>
      {variant === 'button' ? (
        <button
          ref={btn}
          className={`gh-btn ghost small ${open ? 'active' : ''}`}
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <MoreHorizontal size={14} strokeWidth={1.75} /> {tx('Kelola', 'Manage')}{' '}
          <ChevronDown size={13} strokeWidth={1.75} />
        </button>
      ) : (
        <button
          ref={btn}
          className={`ui-icon-btn sm ${open ? 'active' : ''}`}
          onClick={() => setOpen((v) => !v)}
          title={tx('Kelola', 'Manage')}
          aria-label={tx('Kelola', 'Manage')}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <MoreHorizontal size={15} strokeWidth={1.75} />
        </button>
      )}
      {open &&
        createPortal(
          <div
            ref={menu}
            className="menu ws-item-menu"
            role="menu"
            style={{
              position: 'fixed',
              top: pos?.top ?? -9999,
              left: pos?.left ?? -9999,
              width: MENU_W,
              right: 'auto'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {item(
              <Info size={16} strokeWidth={1.75} />,
              tx('Detail aset', 'Item details'),
              onDetails
            )}
            {item(
              <FolderInput size={16} strokeWidth={1.75} />,
              tx('Pindahkan ke folder…', 'Move to folder…'),
              onMove
            )}
            {onDelete && <div className="menu-sep" role="separator" />}
            {item(<Trash2 size={16} strokeWidth={1.75} />, tx('Hapus', 'Delete'), onDelete, true)}
          </div>,
          document.body
        )}
    </>
  )
}
