// Accessible modal dialog: Escape closes, Tab stays inside, focus returns to the opener.
import { useEffect, useId, useRef, type ReactNode } from 'react'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function Modal({
  title,
  onClose,
  children,
  busy = false,
  className = ''
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  /** While true, Escape and backdrop clicks do nothing (e.g. an upload is in flight). */
  busy?: boolean
  className?: string
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  // Keep the latest values without re-running the focus setup on every render.
  const closeRef = useRef(onClose)
  const busyRef = useRef(busy)
  closeRef.current = onClose
  busyRef.current = busy

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const box = boxRef.current
    const first = box?.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? box)?.focus()

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (busyRef.current) return
        e.preventDefault()
        e.stopPropagation()
        closeRef.current()
        return
      }
      if (e.key !== 'Tab' || !box) return
      // Wrap at the ends; in the middle the browser moves focus normally.
      const els = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null
      )
      if (els.length === 0) {
        e.preventDefault()
        return
      }
      const firstEl = els[0]
      const lastEl = els[els.length - 1]
      const active = document.activeElement
      if (e.shiftKey && (active === firstEl || !box.contains(active))) {
        e.preventDefault()
        lastEl.focus()
      } else if (!e.shiftKey && (active === lastEl || !box.contains(active))) {
        e.preventDefault()
        firstEl.focus()
      }
    }
    // Capture phase so the dialog wins over page-level Escape handlers.
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      if (opener && document.contains(opener)) opener.focus()
    }
  }, [])

  return (
    <div
      className="ds-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div
        ref={boxRef}
        className={`ds-modal-box ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <h2 className="ad-h" id={titleId}>
          {title}
        </h2>
        {children}
      </div>
    </div>
  )
}
