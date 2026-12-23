import { useRef, useState } from 'react'
import { FileText, Upload } from 'lucide-react'
import { formatBytes } from '../ui'
import { tx } from '../../i18n'

/** Choose or drop one file; after that the file is shown instead of the field. */
export function FilePicker({
  file,
  accept,
  hint,
  disabled,
  onPick
}: {
  file: { name: string; size: number } | null
  accept?: string
  hint?: string
  disabled?: boolean
  onPick: (file: File) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const choose = () => input.current?.click()
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        if (!disabled) setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const f = e.dataTransfer.files[0]
        if (f && !disabled) onPick(f)
      }}
    >
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = '' // the same file can be chosen again
          if (f) onPick(f)
        }}
      />
      {file ? (
        <div className="fp-file">
          <FileText size={22} strokeWidth={1.5} aria-hidden />
          <FileFacts file={file} />
          <button type="button" className="gh-btn ghost small" disabled={disabled} onClick={choose}>
            {tx('Ganti file', 'Change file')}
          </button>
        </div>
      ) : (
        <button
          type="button"
          className={`fp-drop${over ? ' over' : ''}`}
          disabled={disabled}
          onClick={choose}
        >
          <Upload size={22} strokeWidth={1.5} aria-hidden />
          <strong>{tx('Pilih file atau seret ke sini', 'Choose a file or drop it here')}</strong>
          {hint && <span>{hint}</span>}
        </button>
      )}
    </div>
  )
}

export function FileFacts({ file }: { file: { name: string; size: number } }) {
  return (
    <span className="fp-name">
      <strong>{file.name}</strong>
      <span>{formatBytes(file.size)}</span>
    </span>
  )
}
