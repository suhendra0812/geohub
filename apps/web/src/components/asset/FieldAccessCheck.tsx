import { useCallback, useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import {
  addAccess,
  checkAccess,
  type AccessCheck,
  type MissingGrant
} from '../../services/api/fieldDeployments'
import type { AssetShare, PortalAsset } from '../../types/portal'
import { confirmDialog } from '../dialogs'
import { tx } from '../../i18n'

const levelOf = (g: MissingGrant) => (g.need === 'edit' ? 'Edit' : tx('Lihat', 'View'))

/** A deployment gives no access of its own: shows who still lacks the map or its datasets, and adds it on request. */
export function FieldAccessCheck({ asset, shares }: { asset: PortalAsset; shares: AssetShare[] }) {
  const [check, setCheck] = useState<AccessCheck | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setCheck(await checkAccess(asset))
      setError(null)
    } catch (e) {
      setCheck(null)
      setError((e as Error).message)
    }
    // `shares` is not read here: a changed share list means the check is out of date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset, shares])
  useEffect(() => void load(), [load])

  const grantable = check?.missing.filter((g) => !g.blocked) ?? []
  const fix = async () => {
    const ok = await confirmDialog({
      title: tx('Tambahkan akses ini?', 'Add this access?'),
      message: grantable.map((g) => `${g.principalName}: ${g.title} (${levelOf(g)})`).join('; '),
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
          'Membagikan deployment tidak membagikan peta dan dataset di dalamnya.',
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
            'Deployment ini terlihat oleh organisasi, tetapi item berikut masih privat: {t}. Ubah visibilitasnya di halaman masing-masing.',
            'This deployment is visible to the organization, but these items are still private: {t}. Change their visibility on their own pages.',
            { t: check.hidden.join(', ') }
          )}
        </div>
      )}
      {check && check.missing.length === 0 && check.hidden.length === 0 && (
        <p className="ad-inline">
          <ShieldCheck size={15} strokeWidth={1.75} />{' '}
          {tx('Tidak ada akses yang kurang.', 'No access is missing.')}
        </p>
      )}
      {check && check.missing.length > 0 && (
        <table className="gh-table">
          <tbody>
            {check.missing.map((g) => (
              <tr key={g.principalType + g.principalId + g.assetId}>
                <td>{g.principalName}</td>
                <td>{g.title}</td>
                <td>{levelOf(g)}</td>
                <td className="gh-muted">
                  {g.blocked === 'owner'
                    ? tx('minta pemiliknya', 'ask its owner')
                    : g.blocked === 'policy'
                      ? tx('dibatasi kebijakan data', 'limited by its data policies')
                      : tx('belum dibagikan', 'not shared')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {grantable.length > 0 && (
        <button className="gh-btn" disabled={busy} onClick={() => void fix()}>
          {tx('Tambahkan akses yang kurang', 'Add the missing access')}
        </button>
      )}
    </div>
  )
}
