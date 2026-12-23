// Keeps an open form on the device while it is filled in; see `field/forms.ts`.
import { createContext, useCallback, useEffect, useRef, useState } from 'react'
import { dropForm, keepForm, type SavedForm } from '../../field/forms'
import { newId } from '../../field/sync'

/** Where the forms below belong. Without it a form is not kept. */
export const FormPlace = createContext<{
  deploymentId: string
  layerId: string
  /** The form of a related record to open again. */
  open?: SavedForm
} | null>(null)

/**
 * `contents` gives what to keep, or null while nothing was entered. Runs shortly after `watch`
 * changes, and at once when the app goes to the background: it may not come back.
 */
export function useSavedForm(
  contents: () => Omit<SavedForm, 'key' | 'at'> | null,
  watch: readonly unknown[],
  resumed?: SavedForm
) {
  const [key] = useState(() => resumed?.key ?? newId())
  const latest = useRef(contents)
  useEffect(() => {
    latest.current = contents
  })
  const kept = useRef(!!resumed)
  const over = useRef(false)
  const chain = useRef<Promise<void>>(Promise.resolve())

  const keep = useCallback((): Promise<void> => {
    if (over.current) return chain.current
    const now = latest.current()
    if (!now && !kept.current) return chain.current
    kept.current = !!now
    // The form itself must keep working when the device is full or storage is off.
    chain.current = chain.current
      .then(() => (now ? keepForm({ ...now, key, at: new Date().toISOString() }) : dropForm(key)))
      .catch(() => {})
    return chain.current
  }, [key])

  useEffect(() => {
    const t = setTimeout(() => void keep(), 400)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keep, ...watch])
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === 'hidden') void keep()
    }
    document.addEventListener('visibilitychange', hidden)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      void keep()
    }
  }, [keep])

  /** Saved or discarded: nothing left to keep. */
  const finish = useCallback((): Promise<void> => {
    over.current = true
    chain.current = chain.current.then(() => dropForm(key)).catch(() => {})
    return chain.current
  }, [key])
  return { keep, finish }
}
