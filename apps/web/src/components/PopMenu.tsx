// A button with a menu of actions. The menu is rendered in a portal with fixed
// positioning so it is never clipped by scrolling tables or cards.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface PopMenuItem {
  icon: ReactNode
  label: string
  onClick: () => void
  disabled?: boolean
  /** Shown in red, after a separator. */
  danger?: boolean
}

const MENU_W = 220

export function PopMenu({
  className,
  menuClassName = '',
  title,
  align = 'right',
  items,
  children
}: {
  /** Of the button. */
  className: string
  menuClassName?: string
  title?: string
  /** The edge of the button the menu lines up with. */
  align?: 'left' | 'right'
  items: (PopMenuItem | false | undefined)[]
  /** What is on the button. */
  children: ReactNode
}) {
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
    // keep inside the viewport
    let left = align === 'left' ? r.left : r.right - MENU_W
    left = Math.min(Math.max(8, left), window.innerWidth - MENU_W - 8)
    setPos({ top, left })
  }, [open, align])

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
    requestAnimationFrame(() =>
      menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    )
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [open])

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`${className} ${open ? 'active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {children}
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            className={`menu ws-item-menu ${menuClassName}`}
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
            {items.map(
              (item) =>
                item && (
                  <Fragment key={item.label}>
                    {item.danger && <div className="menu-sep" role="separator" />}
                    <button
                      role="menuitem"
                      className={item.danger ? 'danger' : undefined}
                      disabled={item.disabled}
                      onClick={() => {
                        setOpen(false)
                        item.onClick()
                      }}
                    >
                      {item.icon}
                      {item.label}
                    </button>
                  </Fragment>
                )
            )}
          </div>,
          document.body
        )}
    </>
  )
}
