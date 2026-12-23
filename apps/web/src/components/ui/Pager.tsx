import { useState } from 'react'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { getLocale, tx } from '../../i18n'

export const PAGE_SIZE = 10
const SIZES = [10, 25, 50, 100]

/** The rows of a page. A page past the end (rows were removed) becomes the last one. */
export function pageRange(total: number, page: number, size: number) {
  const last = Math.max(0, Math.ceil(total / size) - 1)
  const at = Math.min(Math.max(0, page), last)
  return { page: at, last, from: at * size, to: Math.min(total, (at + 1) * size) }
}

/**
 * Page and page size of a list the server cuts into pages; `usePages` cuts one that is all here.
 * @param key what the list shows (search, filter, sort): a change goes back to the first page
 */
export function usePaging(key = '', initial = PAGE_SIZE) {
  const [size, setSize] = useState(initial)
  const [page, setPage] = useState(0)
  const [seen, setSeen] = useState({ key, initial })
  if (seen.key !== key || seen.initial !== initial) {
    setSeen({ key, initial })
    setPage(0)
    if (seen.initial !== initial) setSize(initial)
  }
  return {
    page,
    size,
    initial,
    onPage: setPage,
    /** Keeps the first row of the page in view. */
    onSize: (next: number) => {
      setPage(Math.floor((page * size) / next))
      setSize(next)
    }
  }
}

export function usePages<T>(list: readonly T[], key = '', initial = PAGE_SIZE) {
  const paging = usePaging(key, initial)
  const { page, last, from, to } = pageRange(list.length, paging.page, paging.size)
  return {
    shown: list.slice(from, to),
    from,
    atEnd: page === last,
    pager: { ...paging, page, total: list.length }
  }
}

/** Under a list or table. Shows nothing while everything fits on the smallest page. */
export function Pager({
  page: wanted,
  size,
  initial,
  total,
  more,
  onPage,
  onSize
}: ReturnType<typeof usePaging> & {
  total: number
  /** The server has more rows than `total`. */
  more?: boolean
}) {
  const smallest = Math.min(PAGE_SIZE, initial)
  if (total <= smallest && !more) return null
  const { page, last, from, to } = pageRange(total, wanted, size)
  const n = (v: number) => v.toLocaleString(getLocale())
  const sizes = [...new Set([...SIZES, initial])].sort((a, b) => a - b)
  const button = (label: string, Icon: typeof ChevronLeft, to: number, off: boolean) => (
    <button
      type="button"
      className="ui-icon-btn sm"
      disabled={off}
      onClick={() => onPage(to)}
      title={label}
      aria-label={label}
    >
      <Icon size={16} strokeWidth={1.75} />
    </button>
  )
  return (
    <nav className="pager" aria-label={tx('Halaman daftar', 'List pages')}>
      <span role="status">
        {tx('{a}–{b} dari {n}', '{a}–{b} of {n}', {
          a: n(from + 1),
          b: n(to),
          n: n(total) + (more ? '+' : '')
        })}
      </span>
      <select
        value={size}
        onChange={(e) => onSize(Number(e.target.value))}
        aria-label={tx('Item per halaman', 'Items per page')}
      >
        {sizes.map((v) => (
          <option key={v} value={v}>
            {tx('{n} per halaman', '{n} per page', { n: v })}
          </option>
        ))}
      </select>
      <span className="pager-nav">
        {button(tx('Halaman pertama', 'First page'), ChevronsLeft, 0, page === 0)}
        {button(tx('Sebelumnya', 'Previous'), ChevronLeft, page - 1, page === 0)}
        <span>
          {n(page + 1)} / {n(last + 1)}
        </span>
        {button(tx('Berikutnya', 'Next'), ChevronRight, page + 1, page === last)}
        {button(tx('Halaman terakhir', 'Last page'), ChevronsRight, last, page === last)}
      </span>
    </nav>
  )
}
