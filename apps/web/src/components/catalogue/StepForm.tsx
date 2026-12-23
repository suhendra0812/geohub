import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, Pencil } from 'lucide-react'
import { PageHeader } from '../ui'
import { tx } from '../../i18n'
import '../datasource/datasource.css'
import '../../styles/create.css'

export interface Step {
  id: string
  title: string
  body: ReactNode
  /** What is still needed before the next step, in words. */
  missing?: string[]
  /** What was filled in, for the last step. Without it the step is not in the summary. */
  review?: ReactNode
  /** Show this part first in the summary. */
  lead?: boolean
  /** Work to do before the next step (e.g. connect to a server); stays here when it gives false. */
  next?: { label: string; busyLabel: string; run: () => Promise<boolean> }
}

/**
 * A form in steps: one part at a time, then a summary of all of them with the button that saves.
 * The caller keeps the values, so going back loses nothing.
 */
export function StepForm({
  steps: parts,
  at,
  onStep,
  busy = false,
  waiting = false,
  progress,
  submitLabel,
  busyLabel,
  onSubmit,
  onCancel
}: {
  steps: Step[]
  /** Id of the open step, when the caller decides about it too. */
  at?: string
  onStep?: (id: string) => void
  /** Saving: nothing can be changed. */
  busy?: boolean
  /** The open step is being checked: no way forward yet. */
  waiting?: boolean
  /** Upload progress in percent. */
  progress?: number | null
  submitLabel: string
  busyLabel: string
  onSubmit: () => void
  onCancel: () => void
}) {
  const [own, setOwn] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const headRef = useRef<HTMLHeadingElement>(null)
  const headId = useId()
  const steps: Step[] = [...parts, { id: 'review', title: tx('Periksa', 'Review'), body: null }]
  const index = Math.max(
    0,
    steps.findIndex((s) => s.id === (at ?? own))
  )
  const step = steps[index]
  const isReview = index === steps.length - 1
  const missing = isReview ? parts.flatMap((s) => s.missing ?? []) : (step.missing ?? [])
  const blocked = busy || running || waiting || missing.length > 0

  const open = (id: string) => {
    setOwn(id)
    onStep?.(id)
  }
  /** Back is always possible; forward only over steps that are complete. */
  const reachable = (i: number) =>
    i < index || steps.slice(0, i).every((s) => !s.missing?.length && !s.next)

  // A new step: read its title out and start at its top.
  const shown = useRef(step.id)
  useEffect(() => {
    if (shown.current === step.id) return
    shown.current = step.id
    headRef.current?.focus({ preventScroll: true })
    headRef.current?.scrollIntoView({ block: 'center' })
  }, [step.id])

  const forward = async (e: FormEvent) => {
    e.preventDefault()
    if (blocked) return
    if (isReview) return onSubmit()
    if (step.next) {
      setRunning(true)
      const ok = await step.next.run().finally(() => setRunning(false))
      if (!ok) return
    }
    open(steps[index + 1].id)
  }

  const reviewed = parts.filter((s) => s.review)
  return (
    <form className="sf" onSubmit={(e) => void forward(e)} aria-labelledby={headId} noValidate>
      <ol className="sf-steps" aria-label={tx('Langkah', 'Steps')}>
        {steps.map((s, i) => {
          const done = i < index
          const inner = (
            <>
              <span className="sf-num">
                {done ? <Check size={14} strokeWidth={2.25} aria-hidden /> : i + 1}
              </span>
              <span className="sf-name">{s.title}</span>
            </>
          )
          return (
            <li
              key={s.id}
              className={i === index ? 'on' : done ? 'done' : undefined}
              aria-current={i === index ? 'step' : undefined}
            >
              {i !== index && reachable(i) ? (
                <button type="button" disabled={busy || running} onClick={() => open(s.id)}>
                  {inner}
                </button>
              ) : (
                <span className="sf-step">{inner}</span>
              )}
            </li>
          )
        })}
      </ol>

      <div className={isReview ? 'sf-review' : 'ds-card'}>
        <h2 className="sf-title" id={headId} ref={headRef} tabIndex={-1}>
          {isReview ? tx('Periksa sebelum disimpan', 'Check before saving') : step.title}
        </h2>
        {isReview ? (
          [...reviewed.filter((s) => s.lead), ...reviewed.filter((s) => !s.lead)].map((s) => (
            <section key={s.id} className={s.lead ? 'sf-part lead' : 'sf-part'}>
              <header>
                <h3>{s.title}</h3>
                <button type="button" disabled={busy} onClick={() => open(s.id)}>
                  <Pencil size={13} strokeWidth={1.75} /> {tx('Ubah', 'Change')}
                  <span className="sr-only"> {s.title}</span>
                </button>
              </header>
              {s.review}
            </section>
          ))
        ) : (
          <fieldset key={step.id} className="sf-body" disabled={busy || running}>
            {step.body}
          </fieldset>
        )}
      </div>

      {progress != null && (
        <div>
          <div className="progress">
            <div style={{ width: `${progress}%` }} />
          </div>
          <div className="progress-legend">
            <span>{tx('Mengunggah…', 'Uploading…')}</span>
            <span>{progress}%</span>
          </div>
        </div>
      )}

      <div className="sf-nav">
        <button
          type="button"
          className="gh-btn ghost"
          disabled={busy || running}
          onClick={() => (index === 0 ? onCancel() : open(steps[index - 1].id))}
        >
          {index === 0 ? tx('Batal', 'Cancel') : tx('Kembali', 'Back')}
        </button>
        <span className="gh-muted small" role="status">
          {missing.length > 0 &&
            tx('Lengkapi: {list}', 'Still needed: {list}', { list: missing.join(', ') })}
        </span>
        <button type="submit" className="gh-btn" disabled={blocked}>
          {isReview
            ? busy
              ? busyLabel
              : submitLabel
            : step.next
              ? running
                ? step.next.busyLabel
                : step.next.label
              : tx('Lanjut', 'Next')}
        </button>
      </div>
    </form>
  )
}

/** The page around a `StepForm`. */
export function CreatePage({
  title,
  subtitle,
  error,
  children
}: {
  title: string
  subtitle: string
  error?: string | null
  children: ReactNode
}) {
  return (
    <div className="page-add-asset ds-page">
      <PageHeader title={title} subtitle={subtitle} />
      {error && (
        <div className="gh-alert err" role="alert">
          {error}
        </div>
      )}
      {children}
    </div>
  )
}

/** Leaves a new-asset page for the one the user came from. */
export function useCancel() {
  const navigate = useNavigate()
  return () => navigate(-1)
}

/** Label and value, as read-only text. Rows without a value are left out. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="sf-facts">
      {rows
        .filter(([, v]) => v !== '' && v != null && v !== false)
        .map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
    </dl>
  )
}

/** What a step gives so far, in the look of the summary: never the look of a field. */
export function PreviewPanel({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="sf-preview">
      <h3>{title}</h3>
      {children}
    </section>
  )
}
