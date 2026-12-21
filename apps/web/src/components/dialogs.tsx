// App-styled replacements for window.confirm / window.alert.
//
//   if (!(await confirmDialog({ title: 'Hapus?', message: '…', danger: true }))) return;
//   await alertDialog({ title: 'Gagal', message: e.message });
//
// <DialogHost /> is mounted once (main.tsx); calls queue up and resolve in order.
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { AlertTriangle, Info, Trash2, X } from 'lucide-react'
import { tx } from '../i18n'
import '../styles/dialogs.css'

export interface ConfirmOptions {
  title: string
  message?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** Destructive action: red confirm button, focus starts on Cancel. */
  danger?: boolean
}

interface Pending {
  kind: 'confirm' | 'alert'
  opts: ConfirmOptions
  resolve: (ok: boolean) => void
}

let queue: Pending[] = []
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
const snapshot = () => queue[0] ?? null

function push(p: Pending) {
  queue = [...queue, p]
  emit()
}
function settle(ok: boolean) {
  const [head, ...rest] = queue
  queue = rest
  emit()
  head?.resolve(ok)
}

/** Ask the user to confirm. Resolves true on confirm, false on cancel / Esc / backdrop. */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => push({ kind: 'confirm', opts, resolve }))
}

/** Show a message with a single OK button. */
export function alertDialog(opts: ConfirmOptions | string): Promise<void> {
  const o = typeof opts === 'string' ? { title: opts } : opts
  return new Promise((resolve) => push({ kind: 'alert', opts: o, resolve: () => resolve() }))
}

/** Show an error (from a caught exception) in an app dialog. */
export function errorDialog(
  e: unknown,
  title = tx('Terjadi kesalahan', 'Something went wrong')
): Promise<void> {
  const message = e instanceof Error ? e.message : String(e ?? '')
  return alertDialog({ title, message, danger: true })
}

export function DialogHost() {
  const cur = useSyncExternalStore(subscribe, snapshot, snapshot)
  const okRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!cur) return
    const prev = document.activeElement as HTMLElement | null
    // Destructive confirms start on Cancel so Enter doesn't delete by accident.
    ;(cur.kind === 'confirm' && cur.opts.danger ? cancelRef.current : okRef.current)?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        settle(cur.kind === 'alert')
      } else if (e.key === 'Tab') {
        // keep focus inside the two buttons
        const els = [cancelRef.current, okRef.current].filter(Boolean) as HTMLElement[]
        const i = els.indexOf(document.activeElement as HTMLElement)
        e.preventDefault()
        els[(i + (e.shiftKey ? els.length - 1 : 1)) % els.length]?.focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      prev?.focus?.()
    }
  }, [cur])

  if (!cur) return null
  const { opts, kind } = cur
  const Icon = opts.danger ? (kind === 'confirm' ? Trash2 : AlertTriangle) : Info
  const titleId = 'gh-dialog-title'
  return (
    <div
      className="gh-modal-backdrop gh-dialog-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && settle(kind === 'alert')}
    >
      <div
        className={`gh-dialog ${opts.danger ? 'danger' : ''}`}
        role={kind === 'confirm' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <button
          className="ui-icon-btn sm gh-dialog-close"
          onClick={() => settle(kind === 'alert')}
          aria-label={tx('Tutup', 'Close')}
        >
          <X size={16} />
        </button>
        <div className="gh-dialog-icon" aria-hidden>
          <Icon size={20} strokeWidth={1.75} />
        </div>
        <div className="gh-dialog-text">
          <h2 id={titleId}>{opts.title}</h2>
          {opts.message && <div className="gh-dialog-msg">{opts.message}</div>}
        </div>
        <div className="gh-dialog-actions">
          {kind === 'confirm' && (
            <button ref={cancelRef} className="gh-btn ghost" onClick={() => settle(false)}>
              {opts.cancelLabel ?? tx('Batal', 'Cancel')}
            </button>
          )}
          <button
            ref={okRef}
            className={`gh-btn ${opts.danger && kind === 'confirm' ? 'danger' : ''}`}
            onClick={() => settle(true)}
          >
            {opts.confirmLabel ?? (kind === 'confirm' ? tx('Lanjutkan', 'Continue') : 'OK')}
          </button>
        </div>
      </div>
    </div>
  )
}
