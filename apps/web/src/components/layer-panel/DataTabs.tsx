import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Eye, EyeOff, Pencil, Plus, Table2, Trash2 } from 'lucide-react';
import type { ExpressionField, FieldFormat, FieldFormatKind, FieldSetting, LayerItem } from '../../types/map';
import { formatValue, layerFeatures, layerFields, type FieldInfo } from '../../lib/layerView';
import { FN_GROUPS, FUNCS, GEOMETRY_VARIABLES, compileExpression, validateExpression } from '../../lib/layerExpr';
import { getGeoJsonBounds } from '../../services/gisUtils';
import { Row, Section, TemplateInput, Toggle, TypeBadge, TYPE_LABEL } from './controls';
import { getLocale, tx } from '../../i18n';
import { confirmDialog } from '../dialogs';

/* ------------------------------------------------------------------ */
/* Fields                                                              */
/* ------------------------------------------------------------------ */

const FORMATS: { value: FieldFormatKind; label: string; for: FieldInfo['type'][] }[] = [
  { value: 'auto', get label() { return tx('Otomatis', 'Automatic'); }, for: ['number', 'string', 'date', 'boolean'] },
  { value: 'number', get label() { return tx('Angka', 'Number'); }, for: ['number'] },
  { value: 'percent', get label() { return tx('Persen (×100)', 'Percent (×100)'); }, for: ['number'] },
  { value: 'currency', get label() { return tx('Rupiah', 'Rupiah'); }, for: ['number'] },
  { value: 'date', get label() { return tx('Tanggal', 'Date'); }, for: ['date', 'string', 'number'] },
  { value: 'datetime', get label() { return tx('Tanggal & jam', 'Date & time'); }, for: ['date', 'string', 'number'] },
  { value: 'text', get label() { return tx('Teks apa adanya', 'Plain text'); }, for: ['number', 'string', 'date', 'boolean'] }
];

export function FieldsTab({ layer, onChange }: { layer: LayerItem; onChange: (p: Partial<LayerItem>) => void }) {
  const fields = layerFields(layer);
  const [open, setOpen] = useState<string | null>(null);
  const sample = layerFeatures(layer).shown.find(Boolean);

  const write = (list: FieldInfo[], patch?: { name: string; p: Partial<FieldSetting> }) => {
    const prev = new Map((layer.fields ?? []).map((f) => [f.name, f]));
    const next: FieldSetting[] = list.map((f) => {
      const base: FieldSetting = prev.get(f.name) ?? { name: f.name };
      return patch && patch.name === f.name ? { ...base, ...patch.p } : base;
    });
    onChange({ fields: next });
  };
  const setField = (name: string, p: Partial<FieldSetting>) => write(fields, { name, p });
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= fields.length) return;
    const list = [...fields];
    [list[i], list[j]] = [list[j], list[i]];
    write(list);
  };

  if (!layer.data) return <div className="lp-empty">{tx('Layer ini tidak punya atribut.', 'This layer has no attributes.')}</div>;
  if (!fields.length) return <div className="lp-empty">{tx('Layer belum punya field.', 'This layer has no fields yet.')}</div>;

  return (
    <>
      <p className="lp-hint block">{tx('Alias, urutan, format, dan visibilitas berlaku untuk pop-up, label, dan tabel atribut. Nama field asli tidak berubah.', 'Alias, order, format and visibility apply to pop-ups, labels and the attribute table. Original field names don\'t change.')}</p>
      <div className="lp-fields">
        {fields.map((f, i) => {
          const set = (layer.fields ?? []).find((x) => x.name === f.name);
          const fmt: FieldFormat = set?.format ?? { kind: 'auto' };
          const expanded = open === f.name;
          const setFmt = (p: Partial<FieldFormat>) => setField(f.name, { format: { ...fmt, ...p } });
          const numeric = ['number', 'percent', 'currency'].includes(fmt.kind) || (fmt.kind === 'auto' && f.type === 'number');
          return (
            <div key={f.name} className={`lp-field ${f.visible ? '' : 'off'} ${expanded ? 'open' : ''}`}>
              <div className="lp-field-head">
                <button type="button" className="lp-icon" onClick={() => setOpen(expanded ? null : f.name)} aria-label={tx('Atur format', 'Set format')}>
                  {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                <TypeBadge type={f.type} computed={f.computed} />
                <div className="lp-field-names" onClick={() => setOpen(expanded ? null : f.name)}>
                  <strong>{f.alias}</strong>
                  {f.alias !== f.name && <code>{f.name}</code>}
                </div>
                <button type="button" className="lp-icon" onClick={() => setField(f.name, { visible: !f.visible })} title={f.visible ? tx('Sembunyikan', 'Hide') : tx('Tampilkan', 'Show')}>
                  {f.visible ? <Eye size={14} strokeWidth={1.75} /> : <EyeOff size={14} strokeWidth={1.75} />}
                </button>
                <button type="button" className="lp-icon" onClick={() => move(i, -1)} disabled={i === 0} aria-label={tx('Naik', 'Up')}>
                  <ArrowUp size={13} />
                </button>
                <button type="button" className="lp-icon" onClick={() => move(i, 1)} disabled={i === fields.length - 1} aria-label={tx('Turun', 'Down')}>
                  <ArrowDown size={13} />
                </button>
              </div>
              {expanded && (
                <div className="lp-field-body">
                  <Row label={tx('Nama tampilan (alias)', 'Display name (alias)')}>
                    <input className="lp-input" value={set?.alias ?? ''} placeholder={f.alias} onChange={(e) => setField(f.name, { alias: e.target.value || undefined })} />
                  </Row>
                  <Row label={tx('Tipe', 'Type')}>
                    <span className="lp-static">
                      {TYPE_LABEL[f.type]}
                      {f.dataType ? ` · ${f.dataType}` : ''}
                      {f.computed ? ' · ekspresi' : ''}
                    </span>
                  </Row>
                  <Row label={tx('Format', tx('Format', 'Format'))}>
                    <select className="lp-input" value={fmt.kind} onChange={(e) => setFmt({ kind: e.target.value as FieldFormatKind })}>
                      {FORMATS.filter((o) => o.for.includes(f.type)).map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </Row>
                  {numeric && (
                    <>
                      <Row label={tx('Desimal', 'Decimals')}>
                        <select className="lp-input" value={fmt.decimals ?? ''} onChange={(e) => setFmt({ decimals: e.target.value === '' ? undefined : Number(e.target.value) })}>
                          <option value="">{tx('Otomatis', 'Automatic')}</option>
                          {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </Row>
                      <Toggle checked={fmt.separator !== false} onChange={(separator) => setFmt({ separator })} label={tx('Pemisah ribuan', 'Thousands separator')} />
                    </>
                  )}
                  <div className="lp-two">
                    <Row label={tx('Awalan', 'Prefix')}>
                      <input className="lp-input" value={fmt.prefix ?? ''} onChange={(e) => setFmt({ prefix: e.target.value || undefined })} />
                    </Row>
                    <Row label={tx('Akhiran', 'Suffix')}>
                      <input className="lp-input" value={fmt.suffix ?? ''} placeholder={f.type === 'number' ? ' bar' : ''} onChange={(e) => setFmt({ suffix: e.target.value || undefined })} />
                    </Row>
                  </div>
                  {sample && (
                    <div className="lp-sample">
                      {tx('Contoh:', 'Example:')} <strong>{formatValue(sample.props[f.name], { type: f.type, format: fmt })}</strong>
                      <span className="lp-muted"> ({tx('asli', 'original')}: {String(sample.props[f.name] ?? '—')})</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Expressions (calculated fields)                                     */
/* ------------------------------------------------------------------ */

const slug = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, '_$1')
    .slice(0, 40);

const BLANK: ExpressionField = { name: '', alias: '', expression: '', type: 'number' };

function ExpressionEditor({ layer, initial, onSave, onCancel }: { layer: LayerItem; initial: ExpressionField; onSave: (e: ExpressionField) => void; onCancel: () => void }) {
  const [e, setE] = useState<ExpressionField>(initial);
  const editing = !!initial.name;
  const fields = layerFields(layer).filter((f) => f.name !== initial.name);
  const names = fields.map((f) => f.name);
  const error = validateExpression(e.expression, names);
  const nameErr = !e.name ? tx('Nama field wajib diisi', 'Field name is required') : !editing && names.includes(e.name) ? tx('Nama field sudah dipakai', 'Field name is already used') : null;
  const [grp, setGrp] = useState<string>('math');

  const preview = useMemo(() => {
    if (error) return [];
    try {
      const fn = compileExpression(e.expression);
      return layerFeatures(layer)
        .all.slice(0, 5)
        .map((vf) => fn({ props: vf.props, geometry: vf.feature.geometry }));
    } catch {
      return [];
    }
  }, [e.expression, error, layer]);

  const insertFn = (name: string) => {
    const doc = FUNCS[name].doc;
    setE({ ...e, expression: e.expression + (e.expression && !/[\s(,]$/.test(e.expression) ? ' ' : '') + doc.replace(/\s—.*$/, '') });
  };

  return (
    <div className="lp-expr-editor">
      <div className="lp-two">
        <Row label={tx('Nama field', 'Field name')}>
          <input className="lp-input" value={e.name} disabled={editing} placeholder="luas_ha" onChange={(ev) => setE({ ...e, name: slug(ev.target.value) })} />
        </Row>
        <Row label={tx('Tipe hasil', 'Result type')}>
          <select className="lp-input" value={e.type} onChange={(ev) => setE({ ...e, type: ev.target.value as ExpressionField['type'] })}>
            <option value="number">{tx('Angka', 'Number')}</option>
            <option value="string">{tx('Teks', 'Text')}</option>
            <option value="boolean">{tx('Ya/Tidak', 'Yes/No')}</option>
          </select>
        </Row>
      </div>
      <Row label={tx('Alias', tx('Alias', 'Alias'))}>
        <input className="lp-input" value={e.alias} placeholder={tx('Luas (ha)', 'Area (ha)')} onChange={(ev) => setE({ ...e, alias: ev.target.value })} />
      </Row>
      <Row label={tx('Ekspresi', 'Expression')}>
        <TemplateInput multiline rows={4} value={e.expression} onChange={(expression) => setE({ ...e, expression })} fields={fields} wrap={(n) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : `$feature["${n}"]`)} placeholder="ROUND($area / 10000, 2)" />
      </Row>
      <div className="lp-fn">
        <div className="lp-fn-tabs">
          {FN_GROUPS.map((g) => (
            <button key={g.id} type="button" className={grp === g.id ? 'on' : ''} onClick={() => setGrp(g.id)}>
              {g.label}
            </button>
          ))}
        </div>
        <div className="lp-fn-list">
          {grp === 'geometry'
            ? GEOMETRY_VARIABLES.map((v) => (
                <button key={v.name} type="button" title={v.doc} onClick={() => setE({ ...e, expression: e.expression + v.name })}>
                  {v.name}
                </button>
              ))
            : Object.entries(FUNCS)
                .filter(([, f]) => f.group === grp)
                .map(([n, f]) => (
                  <button key={n} type="button" title={f.doc} onClick={() => insertFn(n)}>
                    {n.toUpperCase()}
                  </button>
                ))}
        </div>
      </div>
      {e.expression && error && <div className="lp-error">{error}</div>}
      {!error && preview.length > 0 && (
        <div className="lp-sample">
          {tx('Hasil 5 fitur pertama:', 'Result for the first 5 features:')}{' '}
          {preview.map((v, i) => (
            <code key={i}>{v === null ? 'null' : String(v)}</code>
          ))}
        </div>
      )}
      <div className="lp-actions">
        <button type="button" className="lp-btn ghost" onClick={onCancel}>
          {tx('Batal', 'Cancel')}
        </button>
        <button type="button" className="lp-btn" disabled={!!error || !!nameErr} title={nameErr ?? error ?? ''} onClick={() => onSave({ ...e, alias: e.alias || e.name })}>
          {editing ? tx('Simpan', 'Save') : tx('Tambahkan field', 'Add field')}
        </button>
      </div>
      {nameErr && e.expression && <div className="lp-hint block">{nameErr}</div>}
    </div>
  );
}

export function ExpressionTab({ layer, onChange }: { layer: LayerItem; onChange: (p: Partial<LayerItem>) => void }) {
  const list = layer.expressions ?? [];
  const [edit, setEdit] = useState<ExpressionField | null>(null);

  if (!layer.data) return <div className="lp-empty">{tx('Ekspresi hanya tersedia untuk layer vektor.', 'Expressions are only available for vector layers.')}</div>;

  const save = (e: ExpressionField) => {
    const exists = list.some((x) => x.name === e.name);
    onChange({ expressions: exists ? list.map((x) => (x.name === e.name ? e : x)) : [...list, e] });
    setEdit(null);
  };
  const remove = async (name: string) => {
    const ok = await confirmDialog({ title: tx('Hapus field ekspresi “{n}”?', 'Delete expression field “{n}”?', { n: name }), message: tx('Simbol, label, atau filter yang memakainya akan kosong.', 'Symbols, labels or filters that use it will be empty.'), confirmLabel: tx('Hapus', 'Delete'), danger: true });
    if (!ok) return;
    onChange({ expressions: list.filter((x) => x.name !== name) });
  };

  return (
    <>
      <p className="lp-hint block">
        {tx('Field ekspresi dihitung di peta untuk setiap fitur dan bisa dipakai di filter, simbol, pop-up, label, dan tabel. Data sumber tidak berubah.', 'Expression fields are calculated on the map for each feature and can be used in filters, symbols, pop-ups, labels and the table. Source data is not changed.')}
      </p>
      {edit ? (
        <ExpressionEditor layer={layer} initial={edit} onSave={save} onCancel={() => setEdit(null)} />
      ) : (
        <>
          <div className="lp-exprs">
            {list.map((e) => (
              <div key={e.name} className="lp-expr">
                <div className="lp-expr-head">
                  <TypeBadge type={e.type} computed />
                  <strong>{e.alias || e.name}</strong>
                  <code>{e.name}</code>
                  <span className="push" />
                  <button type="button" className="lp-icon" onClick={() => setEdit(e)} title={tx('Ubah', 'Edit')}>
                    <Pencil size={13} strokeWidth={1.75} />
                  </button>
                  <button type="button" className="lp-icon danger" onClick={() => void remove(e.name)} title={tx('Hapus', 'Delete')}>
                    <Trash2 size={13} strokeWidth={1.75} />
                  </button>
                </div>
                <pre>{e.expression}</pre>
              </div>
            ))}
            {!list.length && <p className="lp-muted">{tx('Belum ada field ekspresi.', 'No expression fields yet.')}</p>}
          </div>
          <button type="button" className="lp-btn ghost" onClick={() => setEdit(BLANK)}>
            <Plus size={14} strokeWidth={1.75} /> {tx('Tambah field ekspresi', 'Add expression field')}
          </button>
          <Section title={tx('Contoh', 'Examples')}>
            <ul className="lp-examples">
              <li>
                <code>ROUND($area / 10000, 2)</code> {tx('luas dalam hektare', 'area in hectares')}
              </li>
              <li>
                <code>{"IIF(tekanan_bar >= 4, 'Baik', 'Rendah')"}</code>
              </li>
              <li>
                <code>{"CONCAT(UPPER(nama), ' – ', kecamatan)"}</code>
              </li>
              <li>
                <code>{"DATEDIFF(NOW(), tanggal_inspeksi, 'days')"}</code>
              </li>
            </ul>
          </Section>
        </>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Source                                                              */
/* ------------------------------------------------------------------ */

function sourceKind(layer: LayerItem): string {
  if (layer.itemType === 'raster') return tx('Layanan {s}', '{s} service', { s: layer.ogc?.serviceType ?? 'raster' });
  if (layer.config?.kind === 'ogc' || layer.serviceType === 'WFS') return tx('Layanan WFS (OGC)', 'WFS service (OGC)');
  if (layer.isLive) return tx('Feed langsung', 'Live feed');
  if (layer.sourceType === 'vector' && layer.tileUrl) return tx('Tile vektor', 'Vector tiles');
  if (layer.assetId && layer.isUserDataset) return tx('Dataset GeoHub (hosted)', 'GeoHub dataset (hosted)');
  if (layer.id.startsWith('user-draw-')) return tx('Digambar di peta', 'Drawn on the map');
  if (layer.id.startsWith('imported-')) return tx('Impor GeoJSON', 'GeoJSON import');
  return layer.isUserDataset ? tx('Data lokal', 'Local data') : tx('Contoh / katalog', 'Sample / catalog');
}

export function SourceTab({ layer, onOpenTable }: { layer: LayerItem; onOpenTable: () => void }) {
  const feats = layer.data?.features ?? [];
  const bbox = layer.data ? getGeoJsonBounds(layer.data) : null;
  const fields = layerFields(layer);
  const geomTypes = [...new Set(feats.map((f) => f.geometry?.type).filter(Boolean))];
  const rows: [string, React.ReactNode][] = [
    [tx('Jenis sumber', 'Source type'), sourceKind(layer)],
    [tx('Geometri', 'Geometry'), geomTypes.length ? geomTypes.join(', ') : layer.geometryType],
    [tx('Jumlah fitur', 'Feature count'), layer.data ? feats.length.toLocaleString(getLocale()) : '—'],
    [tx('Sistem koordinat', 'Coordinate system'), 'WGS 84 (EPSG:4326)']
  ];
  if (layer.assetId)
    rows.push([
      tx('Item', 'Item'),
      <code key="a">{layer.assetId}</code>
    ]);
  if (layer.ogc?.url) rows.push([tx('URL layanan', 'Service URL'), <code key="u">{layer.ogc.url}</code>]);
  if (layer.ogc?.layerName) rows.push([tx('Nama layer', 'Layer name'), layer.ogc.layerName]);
  if (layer.tileUrl) rows.push([tx('URL tile', 'Tile URL'), <code key="t">{layer.tileUrl}</code>]);
  if (layer.url) rows.push(['URL', <code key="l">{layer.url}</code>]);
  if (layer.lastUpdated) rows.push([tx('Diperbarui', 'Updated'), new Date(layer.lastUpdated).toLocaleString(getLocale())]);
  if (bbox) rows.push([tx('Cakupan', 'Extent'), <code key="b">{bbox.map((n) => n.toFixed(5)).join(', ')}</code>]);

  return (
    <>
      <dl className="lp-dl">
        {rows.map(([k, v]) => (
          <div key={String(k)}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {layer.description && <p className="lp-muted">{layer.description}</p>}
      {layer.data && (
        <button type="button" className="lp-btn ghost" onClick={onOpenTable}>
          <Table2 size={14} strokeWidth={1.75} /> {tx('Buka tabel atribut', 'Open attribute table')}
        </button>
      )}
      {fields.length > 0 && (
        <Section title={tx('Skema ({n} field)', 'Schema ({n} fields)', { n: fields.length })}>
          <table className="lp-schema">
            <thead>
              <tr>
                <th>{tx('Field', tx('Field', 'Field'))}</th>
                <th>{tx('Tipe', 'Type')}</th>
                <th>{tx('Wajib', 'Required')}</th>
              </tr>
            </thead>
            <tbody>
              {fields.map((f) => {
                const s = layer.schema?.find((x) => x.name === f.name);
                return (
                  <tr key={f.name}>
                    <td>
                      <code>{f.name}</code>
                    </td>
                    <td>
                      {s?.dataType ?? TYPE_LABEL[f.type]}
                      {f.computed ? ' · ƒx' : ''}
                    </td>
                    <td>{s?.nullable === false ? tx('ya', 'yes') : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Section>
      )}
    </>
  );
}
