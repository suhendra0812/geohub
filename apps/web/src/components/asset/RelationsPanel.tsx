import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Link2, Plus, Trash2 } from 'lucide-react'
import type { PortalAsset } from '../../types/portal'
import {
  createRelation,
  deleteRelation,
  isTable,
  listRelations,
  searchAssets,
  type AssetRelation
} from '../../services/api'
import { tx } from '../../i18n'
import { confirmDialog, errorDialog } from '../dialogs'
import { Pager, usePages } from '../ui'

/** Settings → Relations: link this spatial dataset to child tables (1:N). */
export function RelationsPanel({
  asset,
  onChanged
}: {
  asset: PortalAsset
  onChanged?: () => void
}) {
  const [rels, setRels] = useState<AssetRelation[] | null>(null)
  const [tables, setTables] = useState<PortalAsset[]>([])
  const [adding, setAdding] = useState(false)
  const [childId, setChildId] = useState('')
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const parentSide = !isTable(asset)
  const pages = usePages(rels ?? [])

  const load = useCallback(async () => {
    setRels(await listRelations(asset.id))
  }, [asset.id])
  useEffect(() => {
    void load().catch((e) => setErr((e as Error).message))
  }, [load])
  useEffect(() => {
    if (!adding) return
    searchAssets({ type: 'dataset', limit: 200, sort: 'title' })
      // The listing carries no permission; the server refuses tables the caller does not manage.
      .then((r) => setTables(r.items.filter((a) => isTable(a) && a.id !== asset.id)))
      .catch(() => setTables([]))
  }, [adding, asset.id])

  const add = async () => {
    setErr(null)
    try {
      await createRelation(asset.id, {
        child_id: childId,
        name: name.trim(),
        child_key: key.trim() || undefined
      })
      setAdding(false)
      setChildId('')
      setName('')
      setKey('')
      await load()
      onChanged?.()
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  const remove = async (r: AssetRelation) => {
    const ok = await confirmDialog({
      title: tx('Hapus relasi “{n}”?', 'Remove relation “{n}”?', { n: r.name }),
      message: tx(
        'Data {n} tetap disimpan; kolom kunci menjadi kolom biasa.',
        '{n} records are kept; the key becomes an ordinary field.',
        { n: r.name }
      ),
      confirmLabel: tx('Hapus relasi', 'Remove relation'),
      danger: true
    })
    if (!ok) return
    try {
      await deleteRelation(asset.id, r.id)
      await load()
      onChanged?.()
    } catch (e) {
      void errorDialog(e)
    }
  }

  return (
    <>
      <h2 className="ad-h">{tx('Relasi', 'Relations')}</h2>
      <p className="gh-muted small">
        {parentSide
          ? tx(
              'Hubungkan dataset ini ke tabel (data tanpa geometri), misalnya hidran → inspeksi. Setiap baris tabel menyimpan id fitur induknya.',
              'Link this dataset to tables (data without geometry), e.g. hydrants → inspections. Each table row stores its parent feature id.'
            )
          : tx(
              'Tabel ini terhubung ke dataset induk berikut.',
              'This table is linked to the following parent datasets.'
            )}
      </p>
      {err && <div className="gh-alert err">{err}</div>}
      {rels === null ? (
        <p className="gh-muted">{tx('Memuat…', 'Loading…')}</p>
      ) : rels.length === 0 ? (
        <p className="gh-muted">{tx('Belum ada relasi.', 'No relations yet.')}</p>
      ) : (
        <ul className="ad-rel-list">
          {pages.shown.map((r) => (
            <li key={r.id}>
              <Link2 size={15} strokeWidth={1.75} />
              <div>
                <strong>{r.name}</strong>
                <span className="gh-muted small">
                  {r.role === 'parent'
                    ? tx('Tabel anak', 'Child table')
                    : tx('Dataset induk', 'Parent dataset')}
                  : <Link to={`/catalogue/item/${r.other.id}`}>{r.other.title}</Link> ·{' '}
                  {tx('kolom kunci', 'key field')} <code>{r.child_key}</code>
                </span>
              </div>
              {r.role === 'parent' && (
                <button
                  className="gh-btn ghost small"
                  onClick={() => void remove(r)}
                  title={tx('Hapus relasi', 'Remove relation')}
                >
                  <Trash2 size={14} strokeWidth={1.75} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Pager {...pages.pager} />
      {parentSide && !adding && (
        <button className="gh-btn" onClick={() => setAdding(true)}>
          <Plus size={15} strokeWidth={1.75} /> {tx('Relasi', 'Relation')}
        </button>
      )}
      {parentSide && adding && (
        <div className="ad-rel-form">
          <label>
            {tx('Tabel anak', 'Child table')}
            <select
              value={childId}
              onChange={(e) => (
                setChildId(e.target.value),
                !name && setName(tables.find((t) => t.id === e.target.value)?.title ?? '')
              )}
            >
              <option value="">{tx('Pilih tabel…', 'Choose a table…')}</option>
              {tables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          {tables.length === 0 && (
            <p className="gh-muted small">
              {tx(
                'Belum ada tabel. Buat lewat Katalog → Buat Baru → Dataset baru → Tabel.',
                'No tables yet. Create one via Catalogue → Create → New dataset → Table.'
              )}
            </p>
          )}
          <label>
            {tx('Nama relasi', 'Relation name')}
            <input
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
              placeholder={tx('mis. Inspeksi', 'e.g. Inspections')}
            />
          </label>
          <label>
            {tx('Nama kolom kunci (opsional)', 'Key field name (optional)')}
            <input
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={tx('otomatis: <nama induk>_id', 'automatic: <parent name>_id')}
            />
          </label>
          <div className="ad-rel-actions">
            <button
              className="gh-btn"
              disabled={!childId || !name.trim()}
              onClick={() => void add()}
            >
              {tx('Simpan relasi', 'Save relation')}
            </button>
            <button className="gh-btn ghost" onClick={() => (setAdding(false), setErr(null))}>
              {tx('Batal', 'Cancel')}
            </button>
          </div>
        </div>
      )}
    </>
  )
}
