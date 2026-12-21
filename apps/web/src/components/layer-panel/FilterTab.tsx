import { Plus, Trash2 } from 'lucide-react'
import type { FilterCondition, FilterOp, LayerFilter, LayerItem } from '../../types/map'
import {
  FILTER_OPS,
  distinctValues,
  filterActive,
  layerFeatures,
  layerFields,
  type FieldInfo
} from '../../lib/layerView'
import { FieldSelect, Section, Seg, Toggle, uid } from './controls'
import { getLocale, tx } from '../../i18n'

const EMPTY: LayerFilter = { enabled: true, match: 'all', conditions: [] }

function inputType(f?: FieldInfo) {
  if (f?.type === 'number') return 'number'
  if (f?.type === 'date') return 'date'
  return 'text'
}

function Condition({
  layer,
  c,
  fields,
  onChange,
  onRemove
}: {
  layer: LayerItem
  c: FilterCondition
  fields: FieldInfo[]
  onChange: (c: FilterCondition) => void
  onRemove: () => void
}) {
  const f = fields.find((x) => x.name === c.field)
  const ops = FILTER_OPS.filter((o) => !f || o.types.includes(f.type))
  const op = FILTER_OPS.find((o) => o.op === c.op) ?? FILTER_OPS[0]
  const listId = `lpv-${c.id}`
  const suggestions =
    f && (f.type === 'string' || f.type === 'boolean')
      ? distinctValues(layer, f.name, 80).filter((v) => v.value !== '')
      : []
  return (
    <div className="lp-cond">
      <div className="lp-cond-top">
        <FieldSelect
          fields={fields}
          value={c.field}
          onChange={(field) => {
            const nf = fields.find((x) => x.name === field)
            const valid = !nf || FILTER_OPS.find((o) => o.op === c.op)?.types.includes(nf.type)
            onChange({ ...c, field, op: valid ? c.op : 'eq', value: '', value2: '' })
          }}
        />
        <button
          className="lp-icon danger"
          onClick={onRemove}
          title={tx('Hapus kondisi', 'Remove condition')}
          type="button"
        >
          <Trash2 size={14} strokeWidth={1.75} />
        </button>
      </div>
      <select
        className="lp-input"
        value={c.op}
        onChange={(e) => onChange({ ...c, op: e.target.value as FilterOp })}
      >
        {ops.map((o) => (
          <option key={o.op} value={o.op}>
            {o.label}
          </option>
        ))}
      </select>
      {op.arity >= 1 &&
        (f?.type === 'boolean' ? (
          <select
            className="lp-input"
            value={c.value ?? ''}
            onChange={(e) => onChange({ ...c, value: e.target.value })}
          >
            <option value="">{tx('— pilih —', '— choose —')}</option>
            <option value="true">{tx('Ya (true)', 'Yes (true)')}</option>
            <option value="false">{tx('Tidak (false)', 'No (false)')}</option>
          </select>
        ) : (
          <>
            <input
              className="lp-input"
              type={c.op === 'in' || c.op === 'not_in' ? 'text' : inputType(f)}
              value={c.value ?? ''}
              list={suggestions.length ? listId : undefined}
              placeholder={
                c.op === 'in' || c.op === 'not_in'
                  ? tx('nilai1, nilai2, …', 'value1, value2, …')
                  : op.arity === 2
                    ? tx('dari', 'of')
                    : tx('nilai', 'value')
              }
              onChange={(e) => onChange({ ...c, value: e.target.value })}
            />
            {suggestions.length > 0 && (
              <datalist id={listId}>
                {suggestions.map((s) => (
                  <option key={s.value} value={s.value}>
                    {tx('{n} fitur', '{n} features', { n: s.count })}
                  </option>
                ))}
              </datalist>
            )}
          </>
        ))}
      {op.arity === 2 && (
        <input
          className="lp-input"
          type={inputType(f)}
          value={c.value2 ?? ''}
          placeholder="sampai"
          onChange={(e) => onChange({ ...c, value2: e.target.value })}
        />
      )}
    </div>
  )
}

export function FilterTab({
  layer,
  onChange
}: {
  layer: LayerItem
  onChange: (p: Partial<LayerItem>) => void
}) {
  const fields = layerFields(layer)
  const filter = layer.filter ?? EMPTY
  const set = (f: Partial<LayerFilter>) => onChange({ filter: { ...filter, ...f } })
  const { all, shown } = layerFeatures(layer)
  const active = filterActive(filter)

  if (!layer.data)
    return (
      <div className="lp-empty">
        {tx(
          'Filter hanya tersedia untuk layer vektor.',
          'Filters are only available for vector layers.'
        )}
      </div>
    )

  return (
    <>
      <div className={`lp-banner ${active ? 'on' : ''}`}>
        <strong>{shown.length.toLocaleString(getLocale())}</strong> {tx('dari', 'of')}{' '}
        {all.length.toLocaleString(getLocale())} fitur ditampilkan
        {active && (
          <button
            className="lp-link"
            type="button"
            onClick={() => onChange({ filter: { ...filter, conditions: [] } })}
          >
            {tx('Hapus filter', 'Clear filter')}
          </button>
        )}
      </div>
      <Section
        title={tx('Kondisi', 'Conditions')}
        aside={
          <Toggle
            checked={filter.enabled}
            onChange={(enabled) => set({ enabled })}
            label={tx('Aktif', 'On')}
          />
        }
      >
        {filter.conditions.length > 1 && (
          <div className="lp-match">
            <span>{tx('Tampilkan fitur yang memenuhi', 'Show features that match')}</span>
            <Seg
              value={filter.match}
              onChange={(match) => set({ match })}
              options={[
                {
                  value: 'all',
                  get label() {
                    return tx('semua', 'all')
                  }
                },
                {
                  value: 'any',
                  get label() {
                    return tx('salah satu', 'any')
                  }
                }
              ]}
            />
            <span>{tx('kondisi', 'conditions')}</span>
          </div>
        )}
        {filter.conditions.map((c, i) => (
          <Condition
            key={c.id}
            layer={layer}
            c={c}
            fields={fields}
            onChange={(nc) =>
              set({ conditions: filter.conditions.map((x, j) => (j === i ? nc : x)) })
            }
            onRemove={() => set({ conditions: filter.conditions.filter((_, j) => j !== i) })}
          />
        ))}
        {!filter.conditions.length && (
          <p className="lp-muted">
            {tx(
              'Belum ada kondisi. Semua fitur ditampilkan.',
              'No conditions yet. All features are shown.'
            )}
          </p>
        )}
        <button
          className="lp-btn ghost"
          type="button"
          onClick={() =>
            set({
              enabled: true,
              conditions: [
                ...filter.conditions,
                { id: uid(), field: fields[0]?.name ?? '', op: 'eq', value: '' }
              ]
            })
          }
        >
          <Plus size={14} strokeWidth={1.75} /> {tx('Tambah kondisi', 'Add condition')}
        </button>
      </Section>
      <p className="lp-hint block">
        {tx(
          'Filter memengaruhi peta, pop-up, label, dan tabel atribut. Data sumber tidak berubah.',
          'Filters affect the map, pop-ups, labels and the attribute table. Source data is not changed.'
        )}
      </p>
    </>
  )
}
