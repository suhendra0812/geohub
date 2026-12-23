// Folder sidebar and "move to folder" dialog for My Content (ArcGIS Online style):
// one level of personal folders plus the owner's root folder.
import { useState } from 'react'
import {
  Check,
  Folder,
  FolderOpen,
  FolderPlus,
  Inbox,
  Layers,
  MoreHorizontal,
  Pencil,
  Trash2,
  X
} from 'lucide-react'
import type { ContentFolder } from '../../services/api'
import { tx } from '../../i18n'

/** `all` = all my content, `root` = items not in a folder, otherwise a folder id. */
export type FolderKey = 'all' | 'root' | string

export const DRAG_ITEMS_MIME = 'application/x-geohub-items'

export function readDraggedIds(e: React.DragEvent): string[] {
  try {
    const v = JSON.parse(e.dataTransfer.getData(DRAG_ITEMS_MIME) || '[]')
    return Array.isArray(v) ? v.map(String) : []
  } catch {
    return []
  }
}

function FolderRow({
  active,
  icon: Icon,
  label,
  count,
  onSelect,
  onDrop,
  actions
}: {
  active: boolean
  icon: typeof Folder
  label: string
  count?: number
  onSelect: () => void
  onDrop?: (ids: string[]) => void
  actions?: React.ReactNode
}) {
  const [over, setOver] = useState(false)
  return (
    <div
      className={`ws-folder ${active ? 'active' : ''} ${over ? 'drop' : ''}`}
      onDragOver={
        onDrop
          ? (e) => {
              if (!e.dataTransfer.types.includes(DRAG_ITEMS_MIME)) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              setOver(true)
            }
          : undefined
      }
      onDragLeave={() => setOver(false)}
      onDrop={
        onDrop
          ? (e) => {
              e.preventDefault()
              setOver(false)
              const ids = readDraggedIds(e)
              if (ids.length) onDrop(ids)
            }
          : undefined
      }
    >
      <button className="ws-folder-main" onClick={onSelect} aria-current={active || undefined}>
        <Icon size={16} strokeWidth={1.75} />
        <span className="ws-folder-name" title={label}>
          {label}
        </span>
        {count !== undefined && <span className="ws-folder-count">{count}</span>}
      </button>
      {actions}
    </div>
  )
}

function FolderMenu({ onRename, onDelete }: { onRename: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="menu-anchor ws-folder-menu">
      <button
        className="ui-icon-btn sm"
        onClick={() => setOpen((v) => !v)}
        aria-label={tx('Opsi folder', 'Folder options')}
      >
        <MoreHorizontal size={15} strokeWidth={1.75} />
      </button>
      {open && (
        <div className="menu" onMouseLeave={() => setOpen(false)}>
          <button onClick={() => (setOpen(false), onRename())}>
            <Pencil size={15} strokeWidth={1.75} /> {tx('Ganti nama', 'Rename')}
          </button>
          <button className="danger" onClick={() => (setOpen(false), onDelete())}>
            <Trash2 size={15} strokeWidth={1.75} /> {tx('Hapus folder', 'Delete folder')}
          </button>
        </div>
      )}
    </div>
  )
}

/** Inline title editor used for "new folder" and "rename". */
function TitleInput({
  initial,
  onSubmit,
  onCancel
}: {
  initial: string
  onSubmit: (t: string) => void
  onCancel: () => void
}) {
  const [v, setV] = useState(initial)
  return (
    <form
      className="ws-folder-edit"
      onSubmit={(e) => {
        e.preventDefault()
        if (v.trim()) onSubmit(v.trim())
      }}
    >
      <Folder size={16} strokeWidth={1.75} />
      <input
        autoFocus
        className="input sm"
        value={v}
        maxLength={120}
        placeholder={tx('Nama folder', 'Folder name')}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      />
      <button
        type="submit"
        className="ui-icon-btn sm"
        aria-label={tx('Simpan', 'Save')}
        disabled={!v.trim()}
      >
        <Check size={15} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className="ui-icon-btn sm"
        aria-label={tx('Batal', 'Cancel')}
        onClick={onCancel}
      >
        <X size={15} strokeWidth={1.75} />
      </button>
    </form>
  )
}

export function FolderSidebar({
  folders,
  rootCount,
  current,
  canCreate,
  adding,
  onAdding,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  onDropItems
}: {
  folders: ContentFolder[]
  rootCount: number
  current: FolderKey
  canCreate: boolean
  /** The title field of a new folder is open. */
  adding: boolean
  onAdding: (on: boolean) => void
  onSelect: (k: FolderKey) => void
  onCreate: (title: string) => Promise<void>
  onRename: (f: ContentFolder, title: string) => Promise<void>
  onDelete: (f: ContentFolder) => void
  onDropItems: (folder: string | null, ids: string[]) => void
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const total = rootCount + folders.reduce((s, f) => s + f.itemCount, 0)
  return (
    <aside className="ws-folders" aria-label={tx('Folder', 'Folders')}>
      <div className="ws-folders-head">
        <span>{tx('Folder', 'Folders')}</span>
        {canCreate && (
          <button
            className="ui-icon-btn sm"
            onClick={() => onAdding(true)}
            title={tx('Folder baru', 'New folder')}
            aria-label={tx('Folder baru', 'New folder')}
          >
            <FolderPlus size={16} strokeWidth={1.75} />
          </button>
        )}
      </div>
      <FolderRow
        active={current === 'all'}
        icon={Layers}
        label={tx('Semua aset saya', 'All my assets')}
        count={total}
        onSelect={() => onSelect('all')}
      />
      <FolderRow
        active={current === 'root'}
        icon={Inbox}
        label={tx('Tanpa folder', 'No folder')}
        count={rootCount}
        onSelect={() => onSelect('root')}
        onDrop={(ids) => onDropItems(null, ids)}
      />
      <div className="ws-folder-list">
        {folders.map((f) =>
          editing === f.id ? (
            <TitleInput
              key={f.id}
              initial={f.title}
              onCancel={() => setEditing(null)}
              onSubmit={(t) => void onRename(f, t).then(() => setEditing(null))}
            />
          ) : (
            <FolderRow
              key={f.id}
              active={current === f.id}
              icon={current === f.id ? FolderOpen : Folder}
              label={f.title}
              count={f.itemCount}
              onSelect={() => onSelect(f.id)}
              onDrop={(ids) => onDropItems(f.id, ids)}
              actions={
                canCreate && (
                  <FolderMenu onRename={() => setEditing(f.id)} onDelete={() => onDelete(f)} />
                )
              }
            />
          )
        )}
        {adding && (
          <TitleInput
            initial=""
            onCancel={() => onAdding(false)}
            onSubmit={(t) => void onCreate(t).then(() => onAdding(false))}
          />
        )}
      </div>
      {!folders.length && !adding && (
        <p className="ws-folders-hint">
          {tx(
            'Kelompokkan aset Anda ke dalam folder. Seret aset ke folder untuk memindahkannya.',
            'Group your assets into folders. Drag assets onto a folder to move them.'
          )}
        </p>
      )}
    </aside>
  )
}

export function MoveDialog({
  count,
  folders,
  currentFolder,
  onMove,
  onCreate,
  onClose
}: {
  count: number
  folders: ContentFolder[]
  /** The items' current folder when they all share one (undefined = mixed). */
  currentFolder?: string | null
  onMove: (folder: string | null) => Promise<void>
  onCreate: (title: string) => Promise<ContentFolder | undefined>
  onClose: () => void
}) {
  const [target, setTarget] = useState<string | null | undefined>(undefined)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const options: { id: string | null; title: string; icon: typeof Folder }[] = [
    { id: null, title: tx('Tanpa folder', 'No folder'), icon: Inbox },
    ...folders.map((f) => ({ id: f.id, title: f.title, icon: Folder }))
  ]
  const submit = async () => {
    if (target === undefined) return
    setBusy(true)
    setErr(null)
    try {
      await onMove(target)
      onClose()
    } catch (e) {
      setErr((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <div
      className="gh-modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="gh-modal ws-move"
        role="dialog"
        aria-modal="true"
        aria-label={tx('Pindahkan ke folder', 'Move to folder')}
      >
        <div className="gh-modal-head">
          <div>
            <div className="gh-modal-title">{tx('Pindahkan ke folder', 'Move to folder')}</div>
            <div className="gh-muted small">
              {tx('{n} aset dipilih', '{n} assets selected', { n: count })}
            </div>
          </div>
          <button className="ui-icon-btn" onClick={onClose} aria-label={tx('Tutup', 'Close')}>
            <X size={16} />
          </button>
        </div>
        <div className="gh-modal-body">
          <div className="ws-move-list" role="radiogroup">
            {options.map((o) => {
              const here = currentFolder !== undefined && (currentFolder ?? null) === o.id
              return (
                <button
                  key={o.id ?? 'root'}
                  role="radio"
                  aria-checked={target === o.id}
                  className={`ws-move-opt ${target === o.id ? 'on' : ''}`}
                  disabled={here}
                  onClick={() => setTarget(o.id)}
                >
                  <o.icon size={16} strokeWidth={1.75} />
                  <span>{o.title}</span>
                  {here && (
                    <span className="gh-muted small">
                      {tx('lokasi saat ini', 'current location')}
                    </span>
                  )}
                </button>
              )
            })}
            {adding ? (
              <TitleInput
                initial=""
                onCancel={() => setAdding(false)}
                onSubmit={(t) =>
                  void onCreate(t).then((f) => {
                    setAdding(false)
                    if (f) setTarget(f.id)
                  })
                }
              />
            ) : (
              <button className="ws-move-opt add" onClick={() => setAdding(true)}>
                <FolderPlus size={16} strokeWidth={1.75} /> {tx('Folder baru', 'New folder')}
              </button>
            )}
          </div>
          {err && <div className="gh-alert err">{err}</div>}
          <div className="dialog-actions">
            <button className="gh-btn ghost" onClick={onClose}>
              {tx('Batal', 'Cancel')}
            </button>
            <button
              className="gh-btn"
              disabled={target === undefined || busy}
              onClick={() => void submit()}
            >
              {busy ? tx('Memindahkan…', 'Moving…') : tx('Pindahkan', 'Move')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
