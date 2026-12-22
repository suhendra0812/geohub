// The panel over the map: from the bottom on a phone, at the side on a wide screen.
// The map stays usable behind it, and the phone's back button closes it.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { tx } from '../../i18n'

// ---- the back button
// One history entry stands for "something is open", however many panels are stacked or
// replace each other; back closes the top one instead of leaving the map.
const open: { close: () => void }[] = []
let entryAt: string | null = null
let ownBack = false

function settle() {
  setTimeout(() => {
    if (open.length && !entryAt) {
      window.history.pushState(window.history.state, '')
      entryAt = window.location.pathname
    } else if (!open.length && entryAt) {
      // After leaving the page the entry is behind the new one; going back would undo that.
      const here = entryAt === window.location.pathname
      entryAt = null
      if (here) {
        ownBack = true
        window.history.back()
      }
    }
  })
}
window.addEventListener('popstate', () => {
  if (ownBack) {
    ownBack = false
    return
  }
  if (!entryAt) return
  entryAt = null
  open[open.length - 1]?.close()
  settle()
})

export function useBackToClose(close: () => void) {
  const latest = useRef(close)
  useEffect(() => {
    latest.current = close
  })
  useEffect(() => {
    const me = { close: () => latest.current() }
    open.push(me)
    settle()
    return () => {
      open.splice(open.indexOf(me), 1)
      settle()
    }
  }, [])
}

/** How much of the window the on-screen keyboard covers (iOS does not resize the page). */
function useKeyboard() {
  const [px, setPx] = useState(0)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const read = () => setPx(Math.max(0, window.innerHeight - vv.height - vv.offsetTop))
    vv.addEventListener('resize', read)
    vv.addEventListener('scroll', read)
    return () => {
      vv.removeEventListener('resize', read)
      vv.removeEventListener('scroll', read)
    }
  }, [])
  return px
}

export function FieldSheet({
  title,
  action,
  footer,
  fixed,
  onClose,
  onCover,
  children
}: {
  title: ReactNode
  /** At the right of the title, where the keyboard never covers it. */
  action?: ReactNode
  footer?: ReactNode
  /** Always half the screen, whatever is in it. */
  fixed?: boolean
  onClose: () => void
  /** The panel's place on screen, whenever it changes. */
  onCover?: (box: DOMRect) => void
  children: ReactNode
}) {
  const el = useRef<HTMLDivElement>(null)
  const [tall, setTall] = useState(false)
  const [height, setHeight] = useState<number | null>(null)
  const drag = useRef<{ y: number; height: number } | null>(null)
  const keyboard = useKeyboard()
  useBackToClose(onClose)

  useEffect(() => {
    if (!el.current || !onCover) return
    const seen = new ResizeObserver(() => el.current && onCover(el.current.getBoundingClientRect()))
    seen.observe(el.current)
    return () => seen.disconnect()
  }, [onCover])

  const release = (y: number) => {
    const from = drag.current
    drag.current = null
    setHeight(null)
    if (!from) return
    const by = y - from.y
    if (Math.abs(by) < 6) setTall((t) => !t)
    else if (by < -24) setTall(true)
    else if (by > 24 && tall) setTall(false)
    else if (by > 90) onClose()
  }

  return (
    <div
      ref={el}
      className={`field-sheet${tall ? ' tall' : ''}${fixed ? ' fixed' : ''}`}
      style={{
        bottom: keyboard || undefined,
        ...(height !== null && { height, maxHeight: height })
      }}
    >
      <button
        type="button"
        className="field-sheet-grip"
        aria-label={tall ? tx('Perkecil', 'Make smaller') : tx('Perbesar', 'Make larger')}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { y: e.clientY, height: el.current!.offsetHeight }
        }}
        onPointerMove={(e) => {
          const from = drag.current
          if (from) setHeight(Math.max(120, from.height + from.y - e.clientY))
        }}
        onPointerUp={(e) => release(e.clientY)}
        onPointerCancel={() => {
          drag.current = null
          setHeight(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') setTall((t) => !t)
        }}
      />
      <div className="field-sheet-head">
        <button
          type="button"
          className="field-icon"
          onClick={onClose}
          title={tx('Tutup', 'Close')}
          aria-label={tx('Tutup', 'Close')}
        >
          <X size={20} strokeWidth={1.75} />
        </button>
        <div className="field-sheet-title">{title}</div>
        {action}
      </div>
      <div className="field-form">{children}</div>
      {footer && <div className="field-sheet-foot">{footer}</div>}
    </div>
  )
}
