import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Eye, EyeOff, Pencil, Plus, Table2, Trash2 } from 'lucide-react';
import type { ExpressionField, FieldFormat, FieldFormatKind, FieldSetting, LayerItem } from '../../types/map';
import { formatValue, layerFeatures, layerFields, type FieldInfo } from '../../lib/layerView';
import { FUNCS, GEOMETRY_VARIABLES, compileExpression, validateExpression } from '../../lib/layerExpr';
import { getGeoJsonBounds } from '../../services/gisUtils';
import { Row, Section, TemplateInput, Toggle, TypeBadge, TYPE_LABEL } from './controls';

/* ------------------------------------------------------------------ */
/* Fields                                                              */
/* ------------------------------------------------------------------ */

const FORMATS: { value: FieldFormatKind; label: string; for: FieldInfo['type'][] }[] = [
  { value: 'auto', label: 'Otomatis', for: ['number', 'string', 'date', 'boolean'] },
  { value: 'number', label: 'Angka', for: ['number'] },
  { value: 'percent', label: 'Persen (×100)', for: ['number'] },
  { value: 'currency', label: 'Rupiah', for: ['number'] },
  { value: 'date', label: 'Tanggal', for: ['date', 'string', 'number'] },
  { value: 'datetime', label: 'Tanggal & jam', for: ['date', 'string', 'number'] },
  { value: 'text', label: 'Teks apa adanya', for: ['number', 'string', 'date', 'boolean'] }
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

  if (!layer.data) return <div className="lp-empty">Layer ini tidak punya atribut.</div>;
  if (!fields.length) return <div className="lp-empty">Layer belum punya field.</div>;

  return (
    <>
      <p className="lp-hint block">Alias, urutan, format, dan visibilitas berlaku untuk pop-up, label, dan tabel atribut. Nama field asli tidak berubah.</p>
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
                <button type="button" className="lp-icon" onClick={() => setOpen(expanded ? null : f.name)} aria-label="Atur format">
                  {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                <TypeBadge type={f.type} computed={f.computed} />
                <div className="lp-field-names" onClick={() => setOpen(expanded ? null : f.name)}>
                  <strong>{f.alias}</strong>
                  {f.alias !== f.name && <code>{f.name}</code>}
                </div>
                <button type="button" className="lp-icon" onClick={() => setField(f.name, { visible: !f.visible })} title={f.visible ? 'Sembunyikan' : 'Tampilkan'}>
                  {f.visible ? <Eye size={14} strokeWidth={1.75} /> : <EyeOff size={14} strokeWidth={1.75} />}
                </button>
                <button type="button" className="lp-icon" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Naik">
                  <ArrowUp size={13} />
                </button>
                <button type="button" className="lp-icon" onClick={() => move(i, 1)} disabled={i === fields.length - 1} aria-label="Turun">
                  <ArrowDown size={13} />
                </button>
              </div>
              {expanded && (
                <div className="lp-field-body">
                  <Row label="Nama tampilan (alias)">
                    <input className="lp-input" value={set?.alias ?? ''} placeholder={f.alias} onChange={(e) => setField(f.name, { alias: e.target.value || undefined })} />
                  </Row>
                  <Row label="Tipe">
                    <span className="lp-static">
                      {TYPE_LABEL[f.type]}
                      {f.dataType ? ` · ${f.dataType}` : ''}
                      {f.computed ? ' · ekspresi' : ''}
                    </span>
                  </Row>
                  <Row label="Format">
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
                      <Row label="Desimal">
                        <select className="lp-input" value={fmt.decimals ?? ''} onChange={(e) => setFmt({ decimals: e.target.value === '' ? undefined : Number(e.target.value) })}>
                          <option value="">Otomatis</option>
                          {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </Row>
                      <Toggle checked={fmt.separator !== false} onChange={(separator) => setFmt({ separator })} label="Pemisah ribuan" />
                    </>
                  )}
                  <div className="lp-two">
                    <Row label="Awalan">
                      <input className="lp-input" value={fmt.prefix ?? ''} onChange={(e) => setFmt({ prefix: e.target.value || undefined })} />
                    </Row>
                    <Row label="Akhiran">
                      <input className="lp-input" value={fmt.suffix ?? ''} placeholder={f.type === 'number' ? ' bar' : ''} onChange={(e) => setFmt({ suffix: e.target.value || undefined })} />
                    </Row>
                  </div>
                  {sample && (
                    <div className="lp-sample">
                      Contoh: <strong>{formatValue(sample.props[f.name], { type: f.type, format: fmt })}</strong>
                      <span className="lp-muted"> (asli: {String(sample.props[f.name] ?? '—')})</span>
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
  const nameErr = !e.name ? 'Nama field wajib diisi' : !editing && names.includes(e.name) ? 'Nama field sudah dipakai' : null;
  const [grp, setGrp] = useState('Matematika');
  const groups = useMemo(() => [...new Set(Object.values(FUNCS).map((f) => f.group))], []);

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
        <Row label="Nama field">
          <input className="lp-input" value={e.name} disabled={editing} placeholder="luas_ha" onChange={(ev) => setE({ ...e, name: slug(ev.target.value) })} />
        </Row>
        <Row label="Tipe hasil">
          <select className="lp-input" value={e.type} onChange={(ev) => setE({ ...e, type: ev.target.value as ExpressionField['type'] })}>
            <option value="number">Angka</option>
            <option value="string">Teks</option>
            <option value="boolean">Ya/Tidak</option>
          </select>
        </Row>
      </div>
      <Row label="Alias">
        <input className="lp-input" value={e.alias} placeholder="Luas (ha)" onChange={(ev) => setE({ ...e, alias: ev.target.value })} />
      </Row>
      <Row label="Ekspresi">
        <TemplateInput multiline rows={4} value={e.expression} onChange={(expression) => setE({ ...e, expression })} fields={fields} wrap={(n) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : `$feature["${n}"]`)} placeholder="ROUND($area / 10000, 2)" />
      </Row>
      <div className="lp-fn">
        <div className="lp-fn-tabs">
          {[...groups, 'Geometri'].map((g) => (
            <button key={g} type="button" className={grp === g ? 'on' : ''} onClick={() => setGrp(g)}>
              {g}
            </button>
          ))}
        </div>
        <div className="lp-fn-list">
          {grp === 'Geometri'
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
          Hasil 5 fitur pertama:{' '}
          {preview.map((v, i) => (
            <code key={i}>{v === null ? 'null' : String(v)}</code>
          ))}
        </div>
      )}
      <div className="lp-actions">
        <button type="button" className="lp-btn ghost" onClick={onCancel}>
          Batal
        </button>
        <button type="button" className="lp-btn" disabled={!!error || !!nameErr} title={nameErr ?? error ?? ''} onClick={() => onSave({ ...e, alias: e.alias || e.name })}>
          {editing ? 'Simpan' : 'Tambahkan field'}
        </button>
      </div>
      {nameErr && e.expression && <div className="lp-hint block">{nameErr}</div>}
    </div>
  );
}

export function ExpressionTab({ layer, onChange }: { layer: LayerItem; onChange: (p: Partial<LayerItem>) => void }) {
  const list = layer.expressions ?? [];
  const [edit, setEdit] = useState<ExpressionField | null>(null);

  if (!layer.data) return <div className="lp-empty">Ekspresi hanya tersedia untuk layer vektor.</div>;

  const save = (e: ExpressionField) => {
    const exists = list.some((x) => x.name === e.name);
    onChange({ expressions: exists ? list.map((x) => (x.name === e.name ? e : x)) : [...list, e] });
    setEdit(null);
  };
  const remove = (name: string) => {
    if (!window.confirm(`Hapus field ekspresi “${name}”? Simbol, label, atau filter yang memakainya akan kosong.`)) return;
    onChange({ expressions: list.filter((x) => x.name !== name) });
  };

  return (
    <>
      <p className="lp-hint block">
        Field ekspresi dihitung di peta untuk setiap fitur dan bisa dipakai di filter, simbol, pop-up, label, dan tabel. Data sumber tidak berubah.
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
                  <button type="button" className="lp-icon" onClick={() => setEdit(e)} title="Ubah">
                    <Pencil size={13} strokeWidth={1.75} />
                  </button>
                  <button type="button" className="lp-icon danger" onClick={() => remove(e.name)} title="Hapus">
                    <Trash2 size={13} strokeWidth={1.75} />
                  </button>
                </div>
                <pre>{e.expression}</pre>
              </div>
            ))}
            {!list.length && <p className="lp-muted">Belum ada field ekspresi.</p>}
          </div>
          <button type="button" className="lp-btn ghost" onClick={() => setEdit(BLANK)}>
            <Plus size={14} strokeWidth={1.75} /> Tambah field ekspresi
          </button>
          <Section title="Contoh">
            <ul className="lp-examples">
              <li>
                <code>ROUND($area / 10000, 2)</code> luas dalam hektare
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
  if (layer.itemType === 'raster') return `Layanan ${layer.ogc?.serviceType ?? 'raster'}`;
  if (layer.config?.kind === 'ogc' || layer.serviceType === 'WFS') return 'Layanan WFS (OGC)';
  if (layer.isLive) return 'Feed langsung';
  if (layer.sourceType === 'vector' && layer.tileUrl) return 'Tile vektor';
  if (layer.assetId && layer.isUserDataset) return 'Dataset GeoHub (hosted)';
  if (layer.id.startsWith('user-draw-')) return 'Digambar di peta';
  if (layer.id.startsWith('imported-')) return 'Impor GeoJSON';
  return layer.isUserDataset ? 'Data lokal' : 'Contoh / katalog';
}

export function SourceTab({ layer, onOpenTable }: { layer: LayerItem; onOpenTable: () => void }) {
  const feats = layer.data?.features ?? [];
  const bbox = layer.data ? getGeoJsonBounds(layer.data) : null;
  const fields = layerFields(layer);
  const geomTypes = [...new Set(feats.map((f) => f.geometry?.type).filter(Boolean))];
  const rows: [string, React.ReactNode][] = [
    ['Jenis sumber', sourceKind(layer)],
    ['Geometri', geomTypes.length ? geomTypes.join(', ') : layer.geometryType],
    ['Jumlah fitur', layer.data ? feats.length.toLocaleString('id-ID') : '—'],
    ['Sistem koordinat', 'WGS 84 (EPSG:4326)']
  ];
  if (layer.assetId)
    rows.push([
      'Item',
      <code key="a">{layer.assetId}</code>
    ]);
  if (layer.ogc?.url) rows.push(['URL layanan', <code key="u">{layer.ogc.url}</code>]);
  if (layer.ogc?.layerName) rows.push(['Nama layer', layer.ogc.layerName]);
  if (layer.tileUrl) rows.push(['URL tile', <code key="t">{layer.tileUrl}</code>]);
  if (layer.url) rows.push(['URL', <code key="l">{layer.url}</code>]);
  if (layer.lastUpdated) rows.push(['Diperbarui', new Date(layer.lastUpdated).toLocaleString('id-ID')]);
  if (bbox) rows.push(['Cakupan', <code key="b">{bbox.map((n) => n.toFixed(5)).join(', ')}</code>]);

  return (
    <>
      <dl className="lp-dl">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {layer.description && <p className="lp-muted">{layer.description}</p>}
      {layer.data && (
        <button type="button" className="lp-btn ghost" onClick={onOpenTable}>
          <Table2 size={14} strokeWidth={1.75} /> Buka tabel atribut
        </button>
      )}
      {fields.length > 0 && (
        <Section title={`Skema (${fields.length} field)`}>
          <table className="lp-schema">
            <thead>
              <tr>
                <th>Field</th>
                <th>Tipe</th>
                <th>Wajib</th>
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
                    <td>{s?.nullable === false ? 'ya' : '—'}</td>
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
