import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { X } from 'lucide-react'
import { fetchRelated, type AssetRelation } from '../../services/api'
import { tx } from '../../i18n'
import { Pager, usePages } from '../ui'

/** Side panel: one parent feature's records in a related table (read with the table's own access). */
export function RelatedRecordsPanel(props: {
  child: string
  relation: AssetRelation
  parentFid: string
  onClose: () => void
}) {
  const { child, relation, parentFid, onClose } = props
  const [rows, setRows] = useState<GeoJSON.Feature[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const pages = usePages(rows ?? [], `${relation.id} ${parentFid}`)

  useEffect(() => {
    setRows(null)
    setErr(null)
    fetchRelated(child, relation.id, parentFid)
      .then((fc) => setRows(fc.features))
      .catch((e) => setErr((e as Error).message))
  }, [child, relation.id, parentFid])

  return (
    <aside className="ad-history ad-related" aria-label={relation.name}>
      <header>
        <h3>
          {relation.name} {rows && `(${rows.length})`}
        </h3>
        <button className="ui-icon-btn sm" onClick={onClose} aria-label={tx('Tutup', 'Close')}>
          <X size={15} strokeWidth={1.75} />
        </button>
      </header>
      {err && <div className="gh-alert err">{err}</div>}
      {!rows && !err && <p className="gh-muted small">{tx('Memuat…', 'Loading…')}</p>}
      {rows && rows.length === 0 && (
        <p className="gh-muted small">
          {tx('Belum ada catatan untuk fitur ini.', 'No records for this feature yet.')}
        </p>
      )}
      {rows && rows.length > 0 && (
        <ul className="ad-related-list">
          {pages.shown.map((f) => (
            <li key={String(f.id)}>
              <dl>
                {Object.entries(f.properties ?? {})
                  .filter(([k]) => k !== relation.child_key)
                  .map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>
                        {v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v)}
                      </dd>
                    </div>
                  ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
      <Pager {...pages.pager} />
      <Link className="gh-btn ghost small" to={`/catalogue/item/${child}?tab=data`}>
        {tx('Buka tabel {n}', 'Open the {n} table', { n: relation.other.title })}
      </Link>
    </aside>
  )
}
