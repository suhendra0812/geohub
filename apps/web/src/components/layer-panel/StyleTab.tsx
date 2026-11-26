import { RefreshCw, Shapes, Tags, TrendingUp } from 'lucide-react';
import type { ClassBreak, ClassMethod, LayerItem, LayerRenderer, LayerStyle, RendererType } from '../../types/map';
import {
  PALETTES,
  RAMPS,
  autoRenderer,
  distinctValues,
  layerFields,
  layerRenderer,
  numericValues,
  rampColors
} from '../../lib/layerView';
import { ColorInput, FieldSelect, Range, Row, Section, Seg, Toggle } from './controls';

const TYPES: { type: RendererType; label: string; desc: string; icon: typeof Shapes }[] = [
  { type: 'single', label: 'Simbol tunggal', desc: 'Semua fitur dengan simbol yang sama', icon: Shapes },
  { type: 'unique', label: 'Kategori', desc: 'Warna berbeda per nilai unik', icon: Tags },
  { type: 'graduated', label: 'Gradasi', desc: 'Warna atau ukuran menurut angka', icon: TrendingUp }
];

const METHODS: { value: ClassMethod; label: string }[] = [
  { value: 'jenks', label: 'Natural breaks (Jenks)' },
  { value: 'quantile', label: 'Kuantil' },
  { value: 'equal', label: 'Interval sama' },
  { value: 'continuous', label: 'Kontinu (tanpa kelas)' },
  { value: 'manual', label: 'Manual' }
];

function RampPreview({ ramp, reverse }: { ramp: string; reverse?: boolean }) {
  const c = rampColors(ramp, 7, reverse);
  return <span className="lp-ramp" style={{ background: `linear-gradient(90deg, ${c.join(', ')})` }} />;
}

function BaseSymbol({ layer, onStyle, hideMainColor }: { layer: LayerItem; onStyle: (s: Partial<LayerStyle>) => void; hideMainColor: boolean }) {
  const s = layer.style;
  const g = layer.geometryType;
  const poly = g.includes('Polygon');
  const line = g.includes('Line');
  const point = g.includes('Point');
  return (
    <Section title="Simbol">
      {poly && (
        <>
          {!hideMainColor && (
            <Row label="Warna isi">
              <ColorInput value={s.fillColor} onChange={(fillColor) => onStyle({ fillColor })} />
            </Row>
          )}
          <Row label="Transparansi isi">
            <Range value={s.fillOpacity ?? 0.4} min={0} max={1} step={0.05} onChange={(fillOpacity) => onStyle({ fillOpacity })} />
          </Row>
          <Row label="Warna garis tepi">
            <ColorInput value={s.strokeColor} onChange={(strokeColor) => onStyle({ strokeColor })} />
          </Row>
          <Row label="Tebal garis tepi">
            <Range value={s.strokeWidth ?? 2} min={0} max={8} step={0.5} onChange={(strokeWidth) => onStyle({ strokeWidth })} unit=" px" />
          </Row>
        </>
      )}
      {line && (
        <>
          {!hideMainColor && (
            <Row label="Warna garis">
              <ColorInput value={s.strokeColor} onChange={(strokeColor) => onStyle({ strokeColor })} />
            </Row>
          )}
          <Row label="Tebal garis">
            <Range value={s.strokeWidth ?? 3} min={0.5} max={16} step={0.5} onChange={(strokeWidth) => onStyle({ strokeWidth })} unit=" px" />
          </Row>
        </>
      )}
      {point && (
        <>
          {!hideMainColor && (
            <Row label="Warna titik">
              <ColorInput value={s.circleColor} onChange={(circleColor) => onStyle({ circleColor })} />
            </Row>
          )}
          <Row label="Ukuran titik">
            <Range value={s.circleRadius ?? 8} min={2} max={30} step={1} onChange={(circleRadius) => onStyle({ circleRadius })} unit=" px" />
          </Row>
          <Row label="Transparansi titik">
            <Range value={s.fillOpacity ?? 0.9} min={0} max={1} step={0.05} onChange={(fillOpacity) => onStyle({ fillOpacity })} />
          </Row>
          <Row label="Warna tepi titik">
            <ColorInput value={s.circleStrokeColor} onChange={(circleStrokeColor) => onStyle({ circleStrokeColor })} />
          </Row>
          <Row label="Tebal tepi titik">
            <Range value={s.circleStrokeWidth ?? 1.5} min={0} max={6} step={0.5} onChange={(circleStrokeWidth) => onStyle({ circleStrokeWidth })} unit=" px" />
          </Row>
        </>
      )}
    </Section>
  );
}

function UniqueEditor({ layer, r, set }: { layer: LayerItem; r: LayerRenderer; set: (r: LayerRenderer, recalc?: boolean) => void }) {
  const counts = new Map(r.field ? distinctValues(layer, r.field, 500).map((v) => [v.value, v.count]) : []);
  const classes = r.classes ?? [];
  const total = distinctValues(layer, r.field ?? '', 10_000).filter((v) => v.value !== '').length;
  return (
    <>
      <Row label="Palet warna">
        <select className="lp-input" value={r.palette ?? 'vivid'} onChange={(e) => set({ ...r, palette: e.target.value }, true)}>
          {Object.entries(PALETTES).map(([id, p]) => (
            <option key={id} value={id}>
              {p.name}
            </option>
          ))}
        </select>
      </Row>
      <div className="lp-classes">
        {classes.map((c, i) => (
          <div className="lp-class" key={c.value + i}>
            <ColorInput value={c.color} onChange={(color) => set({ ...r, classes: classes.map((x, j) => (j === i ? { ...x, color } : x)) })} />
            <input className="lp-input" value={c.label} title={`Nilai: ${c.value}`} onChange={(e) => set({ ...r, classes: classes.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
            <span className="lp-count">{counts.get(c.value) ?? 0}</span>
          </div>
        ))}
        {!classes.length && <p className="lp-muted">Field ini tidak punya nilai.</p>}
      </div>
      {total > classes.length && <p className="lp-hint block">Menampilkan {classes.length} dari {total} nilai terbanyak; sisanya masuk “Lainnya”.</p>}
      <div className="lp-class other">
        <ColorInput value={r.otherColor ?? '#9ca3af'} onChange={(otherColor) => set({ ...r, otherColor })} />
        <input className="lp-input" value={r.otherLabel ?? 'Lainnya'} onChange={(e) => set({ ...r, otherLabel: e.target.value })} />
        <Toggle checked={r.showOther !== false} onChange={(showOther) => set({ ...r, showOther })} label="" />
      </div>
    </>
  );
}

function GraduatedEditor({ layer, r, set }: { layer: LayerItem; r: LayerRenderer; set: (r: LayerRenderer, recalc?: boolean) => void }) {
  const g = layer.geometryType;
  const canSize = g.includes('Point') || g.includes('Line');
  const method = r.method ?? 'jenks';
  const breaks = r.breaks ?? [];
  const values = r.field ? numericValues(layer, r.field) : [];
  const stats = values.length ? { min: Math.min(...values), max: Math.max(...values), n: values.length } : null;
  const editBreak = (i: number, p: Partial<ClassBreak>) => {
    const next = breaks.map((b, j) => (j === i ? { ...b, ...p } : b));
    // keep ranges contiguous when a lower bound moves
    if (p.min !== undefined && i > 0) next[i - 1] = { ...next[i - 1], max: p.min };
    set({ ...r, method: 'manual', breaks: next });
  };
  return (
    <>
      {stats && (
        <p className="lp-hint block">
          {stats.n.toLocaleString('id-ID')} nilai · min {stats.min.toLocaleString('id-ID')} · maks {stats.max.toLocaleString('id-ID')}
        </p>
      )}
      {canSize && (
        <Row label="Variasikan">
          <Seg
            value={r.vary ?? 'color'}
            onChange={(vary) => set({ ...r, vary }, true)}
            options={[
              { value: 'color', label: 'Warna' },
              { value: 'size', label: 'Ukuran' }
            ]}
          />
        </Row>
      )}
      <Row label="Metode">
        <select className="lp-input" value={method} onChange={(e) => set({ ...r, method: e.target.value as ClassMethod, ...(e.target.value === 'manual' ? {} : { breaks: undefined }) }, true)}>
          {METHODS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </Row>
      {method !== 'continuous' && (
        <Row label="Jumlah kelas">
          <Range value={r.count ?? 5} min={2} max={9} step={1} onChange={(count) => set({ ...r, count, ...(method === 'manual' ? { method: 'equal' } : {}) }, true)} />
        </Row>
      )}
      {(r.vary ?? 'color') === 'color' ? (
        <Row label="Gradasi warna">
          <div className="lp-ramp-pick">
            <select className="lp-input" value={r.ramp ?? 'blues'} onChange={(e) => set({ ...r, ramp: e.target.value }, true)}>
              {Object.entries(RAMPS).map(([id, p]) => (
                <option key={id} value={id}>
                  {p.name}
                </option>
              ))}
            </select>
            <RampPreview ramp={r.ramp ?? 'blues'} reverse={r.reverse} />
            <Toggle checked={!!r.reverse} onChange={(reverse) => set({ ...r, reverse }, true)} label="Balik" />
          </div>
        </Row>
      ) : (
        <>
          <Row label="Ukuran minimum">
            <Range value={r.sizeMin ?? 4} min={1} max={30} step={1} onChange={(sizeMin) => set({ ...r, sizeMin }, true)} unit=" px" />
          </Row>
          <Row label="Ukuran maksimum">
            <Range value={r.sizeMax ?? 18} min={2} max={48} step={1} onChange={(sizeMax) => set({ ...r, sizeMax }, true)} unit=" px" />
          </Row>
        </>
      )}
      {method !== 'continuous' && breaks.length > 0 && (
        <div className="lp-classes">
          <div className="lp-class head">
            <span />
            <span>Mulai dari</span>
            <span>Label</span>
          </div>
          {breaks.map((b, i) => (
            <div className="lp-class break" key={i}>
              {(r.vary ?? 'color') === 'color' ? (
                <ColorInput value={b.color} onChange={(color) => editBreak(i, { color })} />
              ) : (
                <span className="lp-size-dot" style={{ width: Math.min(26, (b.size ?? 6) * 1.2), height: Math.min(26, (b.size ?? 6) * 1.2) }} />
              )}
              <input className="lp-input" type="number" value={b.min} disabled={i === 0} title={i === 0 ? 'Kelas pertama dimulai dari nilai terkecil' : ''} onChange={(e) => editBreak(i, { min: Number(e.target.value) })} />
              <input className="lp-input" value={b.label} onChange={(e) => editBreak(i, { label: e.target.value })} />
            </div>
          ))}
        </div>
      )}
      <div className="lp-class other">
        <ColorInput value={r.otherColor ?? '#d1d5db'} onChange={(otherColor) => set({ ...r, otherColor })} />
        <span className="lp-muted">Warna untuk nilai kosong</span>
      </div>
    </>
  );
}

export function StyleTab({ layer, onChange }: { layer: LayerItem; onChange: (p: Partial<LayerItem>) => void }) {
  const r = layerRenderer(layer);
  const fields = layerFields(layer);
  const set = (next: LayerRenderer, recalc = false) => onChange({ renderer: recalc ? autoRenderer(layer, next) : next });
  const onStyle = (s: Partial<LayerStyle>) => onChange({ style: { ...layer.style, ...s } });

  if (layer.itemType === 'raster') {
    return <div className="lp-empty">Layer raster (WMS/WMTS) memakai gaya dari server. Atur transparansi di daftar layer.</div>;
  }

  const pickType = (type: RendererType) => {
    if (type === r.type) return;
    let field = r.field;
    if (type === 'graduated' && !fields.find((f) => f.name === field && f.type === 'number')) field = fields.find((f) => f.type === 'number')?.name;
    if (type === 'unique' && fields.find((f) => f.name === field)?.type !== 'string') field = fields.find((f) => f.type === 'string' && !f.name.startsWith('_'))?.name ?? field ?? fields[0]?.name;
    set({ ...r, type, field, breaks: undefined, classes: undefined }, true);
  };

  return (
    <>
      <div className="lp-cards">
        {TYPES.map((t) => {
          const disabled = t.type === 'graduated' && !fields.some((f) => f.type === 'number');
          return (
            <button key={t.type} type="button" className={`lp-card ${r.type === t.type ? 'on' : ''}`} onClick={() => pickType(t.type)} disabled={disabled} title={disabled ? 'Tidak ada field angka' : t.desc}>
              <t.icon size={18} strokeWidth={1.5} />
              <strong>{t.label}</strong>
              <span>{t.desc}</span>
            </button>
          );
        })}
      </div>

      {r.type !== 'single' && (
        <Section
          title={r.type === 'unique' ? 'Kategori' : 'Gradasi'}
          aside={
            r.field && (
              <button className="lp-link" type="button" onClick={() => set({ ...r, ...(r.method === 'manual' ? { method: 'jenks' } : {}), breaks: undefined }, true)} title="Hitung ulang dari data">
                <RefreshCw size={13} strokeWidth={1.75} /> Hitung ulang
              </button>
            )
          }
        >
          <Row label="Field">
            <FieldSelect fields={fields} types={r.type === 'graduated' ? ['number'] : undefined} value={r.field} onChange={(field) => set({ ...r, field, classes: undefined, breaks: undefined, method: r.method === 'manual' ? 'jenks' : r.method }, true)} />
          </Row>
          {r.field && r.type === 'unique' && <UniqueEditor layer={layer} r={r} set={set} />}
          {r.field && r.type === 'graduated' && <GraduatedEditor layer={layer} r={r} set={set} />}
        </Section>
      )}

      <BaseSymbol layer={layer} onStyle={onStyle} hideMainColor={r.type === 'unique' || (r.type === 'graduated' && (r.vary ?? 'color') === 'color')} />
    </>
  );
}
