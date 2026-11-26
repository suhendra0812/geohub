import { ArrowDown, ArrowUp } from 'lucide-react';
import type { LabelPlacement, LayerItem, LayerLabels, LayerPopup } from '../../types/map';
import { layerFeatures, layerFields, layerLabels, layerPopup, renderTemplate } from '../../lib/layerView';
import { ColorInput, Range, Row, Section, Seg, TemplateInput, Toggle } from './controls';
import { PopupBody } from '../FeaturePopup';

export function PopupTab({ layer, onChange }: { layer: LayerItem; onChange: (p: Partial<LayerItem>) => void }) {
  const popup = layerPopup(layer);
  const fields = layerFields(layer);
  const set = (p: Partial<LayerPopup>) => onChange({ popup: { ...popup, ...p } });
  const sample = layerFeatures(layer).shown[0];
  const chosen = popup.fields ?? fields.filter((f) => f.visible).map((f) => f.name);
  const ordered = [...chosen.filter((n) => fields.some((f) => f.name === n)), ...fields.map((f) => f.name).filter((n) => !chosen.includes(n))];

  const toggleField = (name: string, on: boolean) => set({ fields: on ? ordered.filter((n) => chosen.includes(n) || n === name) : chosen.filter((n) => n !== name) });
  const move = (name: string, d: -1 | 1) => {
    const list = ordered.filter((n) => chosen.includes(n));
    const i = list.indexOf(name);
    const j = i + d;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    set({ fields: list });
  };

  if (!layer.data) return <div className="lp-empty">Pop-up hanya tersedia untuk layer vektor.</div>;

  return (
    <>
      <Section title="Pop-up" aside={<Toggle checked={popup.enabled} onChange={(enabled) => set({ enabled })} label="Aktif" />}>
        <Row label="Judul" hint="Pakai {field} untuk menyisipkan nilai.">
          <TemplateInput value={popup.title} onChange={(title) => set({ title })} fields={fields} placeholder="{nama}" />
        </Row>
        <Row label="Isi">
          <Seg
            value={popup.mode}
            onChange={(mode) => set({ mode })}
            options={[
              { value: 'fields', label: 'Daftar field' },
              { value: 'text', label: 'Teks' },
              { value: 'both', label: 'Keduanya' }
            ]}
          />
        </Row>
        {popup.mode !== 'fields' && (
          <Row label="Teks" hint="Mendukung {field}, **tebal**, *miring*, [tautan](https://…) dan baris baru.">
            <TemplateInput
              multiline
              rows={5}
              value={popup.text}
              onChange={(text) => set({ text })}
              fields={fields}
              placeholder={'Hidran **{nama}** di {kecamatan}.\nTekanan: {tekanan_bar} bar'}
            />
          </Row>
        )}
        <Toggle checked={!!popup.showCoords} onChange={(showCoords) => set({ showCoords })} label="Tampilkan koordinat klik" />
      </Section>

      {popup.mode !== 'text' && (
        <Section title="Field yang ditampilkan" aside={<button className="lp-link" type="button" onClick={() => set({ fields: undefined })}>Reset</button>}>
          <div className="lp-fieldlist">
            {ordered.map((n) => {
              const f = fields.find((x) => x.name === n)!;
              const on = chosen.includes(n);
              return (
                <div key={n} className={`lp-fieldrow ${on ? '' : 'off'}`}>
                  <input type="checkbox" checked={on} onChange={(e) => toggleField(n, e.target.checked)} aria-label={`Tampilkan ${f.alias}`} />
                  <span className="lp-fieldname">
                    {f.alias}
                    {f.computed && <em> ƒx</em>}
                  </span>
                  {on && (
                    <span className="lp-fieldmove">
                      <button type="button" className="lp-icon" onClick={() => move(n, -1)} aria-label="Naik">
                        <ArrowUp size={13} />
                      </button>
                      <button type="button" className="lp-icon" onClick={() => move(n, 1)} aria-label="Turun">
                        <ArrowDown size={13} />
                      </button>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </Section>
      )}

      {sample && (
        <Section title="Pratinjau">
          <div className="lp-preview fp-card">
            <PopupBody layer={layer} props={sample.props} />
          </div>
        </Section>
      )}
    </>
  );
}

const PLACEMENTS: Record<'point' | 'line' | 'polygon', { value: LabelPlacement; label: string }[]> = {
  point: [
    { value: 'above', label: 'Atas' },
    { value: 'below', label: 'Bawah' },
    { value: 'left', label: 'Kiri' },
    { value: 'right', label: 'Kanan' },
    { value: 'center', label: 'Tengah' }
  ],
  line: [
    { value: 'line', label: 'Mengikuti garis' },
    { value: 'above', label: 'Di atas titik tengah' },
    { value: 'center', label: 'Di titik tengah' }
  ],
  polygon: [
    { value: 'center', label: 'Tengah' },
    { value: 'above', label: 'Atas' },
    { value: 'below', label: 'Bawah' }
  ]
};

export function LabelTab({ layer, onChange }: { layer: LayerItem; onChange: (p: Partial<LayerItem>) => void }) {
  const lab = layerLabels(layer);
  const fields = layerFields(layer);
  const set = (p: Partial<LayerLabels>) => onChange({ labels: { ...lab, ...p } });
  const kind = layer.geometryType.includes('Point') ? 'point' : layer.geometryType.includes('Line') ? 'line' : 'polygon';
  const samples = layerFeatures(layer).shown.slice(0, 3);
  const vectorTiles = layer.sourceType === 'vector' && !!layer.tileUrl;

  if (layer.itemType === 'raster') return <div className="lp-empty">Label tidak tersedia untuk layer raster.</div>;

  return (
    <>
      <Section title="Label" aside={<Toggle checked={lab.enabled} onChange={(enabled) => set({ enabled, template: lab.template || (fields[0] ? `{${fields[0].name}}` : '') })} label="Aktif" />}>
        <Row label="Teks label" hint={vectorTiles ? 'Layer tile vektor hanya memakai field pertama di template.' : 'Gabungkan field dan teks bebas, mis. {nama} ({kapasitas} L). Enter = baris baru.'}>
          <TemplateInput multiline rows={2} value={lab.template} onChange={(template) => set({ template })} fields={fields} placeholder="{nama}" />
        </Row>
        {lab.enabled && samples.length > 0 && (
          <div className="lp-label-sample">
            {samples.map((s, i) => (
              <span key={i} style={{ color: lab.color, textShadow: `0 0 ${lab.haloWidth}px ${lab.haloColor}, 0 0 ${lab.haloWidth}px ${lab.haloColor}`, fontWeight: lab.bold ? 700 : 400 }}>
                {renderTemplate(lab.template, s.props, fields) || '—'}
              </span>
            ))}
          </div>
        )}
      </Section>
      <Section title="Tampilan">
        <Row label="Ukuran huruf">
          <Range value={lab.size} min={8} max={28} step={1} onChange={(size) => set({ size })} unit=" px" />
        </Row>
        <Row label="Warna teks">
          <div className="lp-inline">
            <ColorInput value={lab.color} onChange={(color) => set({ color })} />
            <Toggle checked={!!lab.bold} onChange={(bold) => set({ bold })} label="Tebal" />
          </div>
        </Row>
        <Row label="Halo">
          <div className="lp-inline">
            <ColorInput value={lab.haloColor} onChange={(haloColor) => set({ haloColor })} />
            <Range value={lab.haloWidth} min={0} max={4} step={0.5} onChange={(haloWidth) => set({ haloWidth })} unit=" px" />
          </div>
        </Row>
        <Row label="Posisi">
          <select className="lp-input" value={lab.placement} onChange={(e) => set({ placement: e.target.value as LabelPlacement })}>
            {PLACEMENTS[kind].map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </Row>
        <Toggle checked={!!lab.allowOverlap} onChange={(allowOverlap) => set({ allowOverlap })} label="Izinkan label bertumpuk" />
      </Section>
      <Section title="Rentang skala (zoom)">
        <Row label="Tampil mulai zoom">
          <Range value={lab.minZoom ?? 0} min={0} max={22} step={1} onChange={(minZoom) => set({ minZoom, maxZoom: Math.max(minZoom, lab.maxZoom ?? 24) })} />
        </Row>
        <Row label="Sampai zoom">
          <Range value={lab.maxZoom ?? 24} min={0} max={24} step={1} onChange={(maxZoom) => set({ maxZoom, minZoom: Math.min(maxZoom, lab.minZoom ?? 0) })} />
        </Row>
      </Section>
    </>
  );
}
