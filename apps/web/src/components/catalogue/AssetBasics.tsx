import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { fetchFolders, type ContentFolder } from '../../services/api'
import { can } from '../../types/portal'
import { useAuth } from '../../auth'
import { tx, useLanguage } from '../../i18n'
import { AccessBadge, AssetTypeIcon } from '../ui'
import type { Step } from './StepForm'
import '../datasource/datasource.css'

export type AssetAccess = 'private' | 'org' | 'public'

/** What every new asset needs: title, description, folder, access. */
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
function AssetBasicsFields({
  basics,
  titleLabel,
  placeholder,
  noAccess
}: {
  basics: AssetBasics
  titleLabel: string
  placeholder?: string
  noAccess?: boolean
}) {
  const { user } = useAuth()
  const canOrg = can(user, 'share:org')
  const canPublic = can(user, 'share:public')
  return (
    <div className="ds-form">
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
          <option value="">{tx('Tanpa folder', 'No folder')}</option>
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
    </div>
  )
}

/** How the asset will look in the catalogue. */
function AssetSummary({
  basics,
  type,
  noAccess
}: {
  basics: AssetBasics
  type: string
  noAccess?: boolean
}) {
  const { t } = useLanguage()
  const folder = basics.folders.find((f) => f.id === basics.folder)?.title
  return (
    <div className="sf-asset">
      <AssetTypeIcon box type={type} size={22} />
      <div>
        <span className="sf-asset-type">{t(`typeLabel.${type}`)}</span>
        <strong>{basics.title.trim() || tx('Tanpa judul', 'Untitled')}</strong>
        {basics.description.trim() && <p>{basics.description.trim()}</p>}
        <div className="sf-asset-meta">
          <AccessBadge
            access={noAccess ? 'private' : basics.access}
            label={t(`access.${noAccess ? 'private' : basics.access}`)}
          />
          <span>{folder ?? tx('Tanpa folder', 'No folder')}</span>
        </div>
      </div>
    </div>
  )
}

/** The step every new asset has: title, description, folder and access. */
export function basicsStep(
  basics: AssetBasics,
  type: string,
  fields: { titleLabel: string; placeholder?: string; noAccess?: boolean }
): Step {
  return {
    id: 'info',
    title: tx('Informasi', 'Details'),
    body: <AssetBasicsFields basics={basics} {...fields} />,
    missing: basics.title.trim() ? [] : [tx('judul', 'title')],
    review: <AssetSummary basics={basics} type={type} noAccess={fields.noAccess} />,
    lead: true
  }
}
