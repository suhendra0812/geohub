import { useCallback, useEffect, useRef, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import {
  addAccess,
  checkAccess,
  type AccessCheck,
  type MissingGrant
} from '../../services/api/fieldDeployments'
import type { AssetShare, PortalAsset } from '../../types/portal'
import { confirmDialog } from '../dialogs'
import { getLocale, tx } from '../../i18n'
import { Pager, usePages } from '../ui'

const levelOf = (g: MissingGrant) => (g.need === 'edit' ? 'Edit' : tx('Lihat', 'View'))
const untilOf = (g: MissingGrant) =>
  g.expiresAt
    ? tx('s.d. {d}', 'until {d}', { d: new Date(g.expiresAt).toLocaleDateString(getLocale()) })
    : tx('tanpa batas waktu', 'no expiry')
const stateOf = (g: MissingGrant) => {
  switch (g.blocked) {
    case 'owner':
      return tx('minta pemiliknya', 'ask its owner')
    case 'limited':
      return tx('dibatasi peran atau kebijakan data', 'limited by their role or the data policies')
    case 'policies':
      return tx('ada kebijakan data; periksa per orang', 'has data policies; check per person')
    default:
      return tx('belum dibagikan', 'not shared')
  }
}

/** A deployment gives no access of its own: shows who still lacks the map or its datasets, and adds it on request. */
export function FieldAccessCheck({ asset, shares }: { asset: PortalAsset; shares: AssetShare[] }) {
  const [check, setCheck] = useState<AccessCheck | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pages = usePages(check?.missing ?? [])

  const latest = useRef(0)

  const load = useCallback(async () => {
    const run = ++latest.current
    try {
      const result = await checkAccess(asset)
      if (run !== latest.current) return // a newer check is on its way
      setCheck(result)
      setError(null)
    } catch (e) {
      if (run !== latest.current) return
      setCheck(null)
      setError((e as Error).message)
    }
    // `shares` is not read here: a changed share list means the check is out of date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset, shares])
  useEffect(() => void load(), [load])

  const complete =
    check &&
    !check.unshared &&
    ![check.missing, check.hidden, check.viewOnly, check.restricted].some((l) => l.length)
  const grantable = check?.missing.filter((g) => !g.blocked) ?? []
  const fix = async () => {
    const ok = await confirmDialog({
      title: tx('Tambahkan akses ini?', 'Add this access?'),
      message: grantable
        .map((g) => `${g.principalName}: ${g.title} (${levelOf(g)}, ${untilOf(g)})`)
        .join('; '),
      confirmLabel: tx('Tambahkan', 'Add')
    })
    if (!ok) return
    setBusy(true)
    let failed: string | null = null
    try {
      await addAccess(asset, grantable)
    } catch (e) {
      failed = (e as Error).message
    }
    await load()
    if (failed) setError(failed)
    setBusy(false)
  }

  return (
    <div className="ad-access-check">
      <h4>{tx('Akses ke peta dan dataset', 'Access to the map and datasets')}</h4>
      <p className="gh-muted small">
        {tx(
          'Membagikan peta Field tidak membagikan peta sumber dan dataset di dalamnya.',
          'Sharing a deployment does not share its map and datasets.'
        )}
      </p>
      {error && (
        <div className="gh-alert err">
          {tx('Akses tidak bisa diperiksa sepenuhnya: ', 'Access could not be fully checked: ')}
          {error}
        </div>
      )}
      {!check && !error && <p className="gh-muted">{tx('Memeriksa…', 'Checking…')}</p>}
      {check && check.hidden.length > 0 && (
        <div className="gh-alert err">
          {tx(
            'Peta Field ini terlihat oleh organisasi, tetapi aset berikut masih privat: {t}. Ubah aksesnya di halaman masing-masing.',
            'This deployment is visible to the organization, but these assets are still private: {t}. Change their access on their own pages.',
            { t: check.hidden.join(', ') }
          )}
        </div>
      )}
      {check && check.viewOnly.length > 0 && (
        <div className="gh-alert err">
          {tx(
            'Organisasi hanya bisa melihat aset ini: {t}. Agar bisa diedit di Field, bagikan peta Field ini ke tim atau orangnya, lalu tambahkan akses di sini.',
            'The organization can only view these assets: {t}. To let people edit in Field, share this deployment with their team or with them, then add the access here.',
            { t: check.viewOnly.join(', ') }
          )}
        </div>
      )}
      {check && check.restricted.length > 0 && (
        <div className="gh-alert err">
          {tx(
            'Aset ini punya kebijakan data, jadi sebagian orang mungkin tidak melihat isinya: {t}.',
            'These assets have data policies, so some people may not see their content: {t}.',
            { t: check.restricted.join(', ') }
          )}
        </div>
      )}
      {check?.unshared && (
        <p className="gh-muted">
          {tx(
            'Peta Field ini belum dibagikan ke siapa pun.',
            'This deployment is not shared with anyone yet.'
          )}
        </p>
      )}
      {check && complete && (
        <p className="ad-inline">
          <ShieldCheck size={15} strokeWidth={1.75} />{' '}
          {tx('Tidak ada akses yang kurang.', 'No access is missing.')}
        </p>
      )}
      {check && check.missing.length > 0 && (
        <table className="gh-table">
          <tbody>
            {pages.shown.map((g) => (
              <tr key={g.principalType + g.principalId + g.assetId}>
                <td>{g.principalName}</td>
                <td>{g.title}</td>
                <td>{levelOf(g)}</td>
                <td className="gh-muted">{stateOf(g)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pager {...pages.pager} />
      {grantable.length > 0 && (
        <button className="gh-btn" disabled={busy} onClick={() => void fix()}>
          {tx('Tambahkan akses yang kurang', 'Add the missing access')}
        </button>
      )}
    </div>
  )
}
