import React, { useEffect, useState } from 'react'
import { fetchFolders, type ContentFolder } from '../../services/api'
import { tx } from '../../i18n'

interface SaveMapModalProps {
  saving: boolean
  title: string
  setTitle: (v: string) => void
  desc: string
  setDesc: (v: string) => void
  folder: string
  setFolder: (v: string) => void
  /** A new map picks its folder; a map that is already saved keeps where it is. */
  showFolder: boolean
  msg: { ok: boolean; text: string } | null
  onClose: () => void
  onSubmit: () => void
}

export const SaveMapModal: React.FC<SaveMapModalProps> = ({
  saving,
  title,
  setTitle,
  desc,
  setDesc,
  folder,
  setFolder,
  showFolder,
  msg,
  onClose,
  onSubmit
}) => {
  const [folders, setFolders] = useState<ContentFolder[]>([])
  useEffect(() => {
    if (!showFolder) return
    let alive = true
    fetchFolders()
      .then((r) => alive && setFolders(r.folders))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [showFolder])

  return (
    <div className="save-map-overlay" onClick={() => !saving && onClose()}>
      <div className="save-map-modal" onClick={(e) => e.stopPropagation()}>
        <div className="save-map-header">
          <h3>{tx('Simpan Peta sebagai Aset', 'Save Map as Asset')}</h3>
          <button className="save-map-close" onClick={() => !saving && onClose()} disabled={saving}>
            &times;
          </button>
        </div>
        <div className="save-map-body">
          <label className="save-map-field">
            <span>{tx('Judul Peta', 'Map Title')}</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tx('Contoh: Peta Sebaran IKN', 'e.g. IKN Distribution Map')}
              autoFocus
              disabled={saving}
            />
          </label>
          <label className="save-map-field">
            <span>{tx('Deskripsi (opsional)', 'Description (optional)')}</span>
            <textarea
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder={tx('Deskripsi singkat peta', 'Short map description')}
              rows={3}
              disabled={saving}
            />
          </label>
          {showFolder && (
            <label className="save-map-field">
              <span>{tx('Folder', 'Folder')}</span>
              <select value={folder} onChange={(e) => setFolder(e.target.value)} disabled={saving}>
                <option value="">{tx('(Akar konten saya)', '(My content root)')}</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {msg && <div className={`save-map-msg ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</div>}
        </div>
        <div className="save-map-footer">
          <button
            className="save-map-btn cancel"
            onClick={() => !saving && onClose()}
            disabled={saving}
          >
            {tx('Batal', 'Cancel')}
          </button>
          <button
            className="save-map-btn confirm"
            onClick={onSubmit}
            disabled={saving || !title.trim()}
          >
            {saving ? tx('Menyimpan…', 'Saving…') : tx('Simpan Peta', 'Save Map')}
          </button>
        </div>
      </div>
    </div>
  )
}
