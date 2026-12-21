import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { fetchFolders, type ContentFolder } from '../../services/api'
import { can } from '../../types/portal'
import { useAuth } from '../../auth'
import { tx } from '../../i18n'
import '../datasource/datasource.css'

export type AssetAccess = 'private' | 'org' | 'public'

/** The fields every "new asset" page asks for last, in the same card as the file-import flow: title, description, folder, access. */
export function useAssetBasics(init: { title?: string } = {}) {
  const [params] = useSearchParams()
  const [title, setTitle] = useState(init.title ?? '')
  const [description, setDescription] = useState('')
  const [folder, setFolder] = useState(params.get('folder') ?? '')
  const [access, setAccess] = useState<AssetAccess>('private')
  const [folders, setFolders] = useState<ContentFolder[]>([])
  useEffect(() => {
    let alive = true
    fetchFolders()
      .then((r) => alive && setFolders(r.folders))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  return {
    title,
    setTitle,
    description,
    setDescription,
    folder,
    setFolder,
    access,
    setAccess,
    folders
  }
}

export type AssetBasics = ReturnType<typeof useAssetBasics>

/**
 * @param titleLabel what the title is called here ("Judul dataset", "Nama tabel", …)
 * @param noAccess hide the access choice (a data source connection stays private; share it from its page)
 */
export function AssetBasicsCard({
  basics,
  titleLabel,
  placeholder,
  noAccess,
  disabled
}: {
  basics: AssetBasics
  titleLabel: string
  placeholder?: string
  noAccess?: boolean
  disabled?: boolean
}) {
  const { user } = useAuth()
  const canOrg = can(user, 'share:org')
  const canPublic = can(user, 'share:public')
  return (
    <div className="ds-card">
      <fieldset className="ds-form" disabled={disabled}>
        <label>
          <span>{titleLabel} *</span>
          <input
            value={basics.title}
            maxLength={200}
            placeholder={placeholder}
            onChange={(e) => basics.setTitle(e.target.value)}
          />
        </label>
        <label>
          <span>{tx('Deskripsi', 'Description')}</span>
          <textarea
            value={basics.description}
            rows={2}
            maxLength={10000}
            onChange={(e) => basics.setDescription(e.target.value)}
          />
        </label>
        <label>
          <span>{tx('Folder', 'Folder')}</span>
          <select value={basics.folder} onChange={(e) => basics.setFolder(e.target.value)}>
            <option value="">{tx('(Akar konten saya)', '(My content root)')}</option>
            {basics.folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.title}
              </option>
            ))}
          </select>
        </label>
        {!noAccess && (
          <label>
            <span>{tx('Akses', 'Access')}</span>
            <select
              value={basics.access}
              onChange={(e) => basics.setAccess(e.target.value as AssetAccess)}
            >
              <option value="private">{tx('Pribadi', 'Private')}</option>
              {canOrg && <option value="org">{tx('Organisasi', 'Organization')}</option>}
              {canPublic && <option value="public">{tx('Publik', 'Public')}</option>}
            </select>
          </label>
        )}
      </fieldset>
    </div>
  )
}
