// Style of a hosted raster, after QGIS: Multiband color (the image as it is) or Singleband
// pseudocolor (one band through a color ramp), then brightness, contrast, saturation, hue and
// resampling.

import { RotateCcw } from 'lucide-react'
import { colorScale } from '@geomatico/maplibre-cog-protocol'
import type { LayerItem, RasterStyle } from '../../types/map'
import { RASTER_RAMPS, rampDefaults, rasterStyleOf, supportsRamp } from '../../lib/rasterStyle'
import { tx } from '../../i18n'
import { PalettePicker, Range, Row, Section, Seg, Toggle } from './controls'

/** A CSS gradient previewing a ramp. */
function rampGradient(ramp: string, continuous: boolean, reverse: boolean): string {
  try {
    const f = colorScale({
      colorScheme: ramp as never,
      min: 0,
      max: 1,
      isContinuous: continuous,
      isReverse: reverse
    })
    const stops = Array.from({ length: 12 }, (_, i) => {
      const c = f(i / 11) as number[]
      return `rgb(${c[0]},${c[1]},${c[2]}) ${(i / 11) * 100}%`
    })
    return `linear-gradient(90deg, ${stops.join(', ')})`
  } catch {
    return 'none'
  }
}

export function RasterStyleTab({
  layer,
  onChange
}: {
  layer: LayerItem
  onChange: (p: Partial<LayerItem>) => void
}) {
  const s = rasterStyleOf(layer)
  const canRamp = supportsRamp(layer)
  const set = (p: Partial<RasterStyle>) => onChange({ rasterStyle: { ...layer.rasterStyle, ...p } })
  const num = (v: string, fallback: number) =>
    v.trim() === '' || Number.isNaN(Number(v)) ? fallback : Number(v)
  const pseudo = canRamp && s.render === 'pseudocolor'

  return (
    <>
      <Section title={tx('Jenis render', 'Render type')}>
        <Seg<'default' | 'pseudocolor'>
          value={pseudo ? 'pseudocolor' : 'default'}
          options={[
            {
              value: 'default',
              label: canRamp ? tx('Bawaan', 'Default') : tx('Warna multiband', 'Multiband color')
            },
            ...(canRamp
              ? [{ value: 'pseudocolor' as const, label: tx('Pseudocolor', 'Pseudocolor') }]
              : [])
          ]}
          onChange={(render) =>
            set({
              render,
              ...(render === 'pseudocolor' && !layer.rasterStyle?.ramp ? rampDefaults(layer) : {})
            })
          }
        />
        {!canRamp && (
          <p className="lp-hint block">
            {tx(
              'Citra berpita banyak (RGB) memakai warnanya sendiri. Palet warna hanya untuk raster satu pita, misalnya DEM.',
              'Multiband imagery (RGB) keeps its own colors. A color ramp is for a single-band raster, such as a DEM.'
            )}
          </p>
        )}
      </Section>

      {pseudo && (
        <Section title={tx('Palet warna', 'Color ramp')}>
          <Row label={tx('Palet', 'Ramp')} group>
            <PalettePicker
              label={tx('Palet', 'Ramp')}
              value={s.ramp}
              onChange={(ramp) => set({ ramp })}
              options={RASTER_RAMPS.map((r) => ({
                id: r.id,
                name: r.label(),
                background: rampGradient(r.id, s.continuous, s.reverse)
              }))}
            />
          </Row>
          <div
            className="lp-ramp-preview"
            style={{ background: rampGradient(s.ramp, s.continuous, s.reverse) }}
            aria-hidden
          />
          <div className="lp-ramp-range">
            <span>{s.min}</span>
            <span>{s.max}</span>
          </div>
          <Row label={tx('Nilai minimum', 'Minimum value')}>
            <input
              className="lp-input"
              type="number"
              value={s.min}
              onChange={(e) => set({ min: num(e.target.value, s.min) })}
            />
          </Row>
          <Row label={tx('Nilai maksimum', 'Maximum value')}>
            <input
              className="lp-input"
              type="number"
              value={s.max}
              onChange={(e) => set({ max: num(e.target.value, s.max) })}
            />
          </Row>
          <Row label={tx('Interpolasi', 'Interpolation')}>
            <Seg<'continuous' | 'discrete'>
              value={s.continuous ? 'continuous' : 'discrete'}
              options={[
                { value: 'continuous', label: tx('Kontinu', 'Continuous') },
                { value: 'discrete', label: tx('Diskrit', 'Discrete') }
              ]}
              onChange={(v) => set({ continuous: v === 'continuous' })}
            />
          </Row>
          <Toggle
            checked={s.reverse}
            onChange={(reverse) => set({ reverse })}
            label={tx('Balik urutan warna', 'Invert ramp')}
          />
          <button
            className="lp-link"
            type="button"
            onClick={() => set({ min: rampDefaults(layer).min, max: rampDefaults(layer).max })}
          >
            {tx('Pakai rentang nilai raster', 'Use the raster value range')}
          </button>
        </Section>
      )}

      <Section
        title={tx('Penyesuaian warna', 'Color adjustments')}
        aside={
          <button
            className="lp-link"
            type="button"
            onClick={() =>
              onChange({
                rasterStyle: {
                  ...layer.rasterStyle,
                  brightnessMin: 0,
                  brightnessMax: 1,
                  contrast: 0,
                  saturation: 0,
                  hue: 0
                }
              })
            }
          >
            <RotateCcw size={12} strokeWidth={1.75} /> {tx('Reset', 'Reset')}
          </button>
        }
      >
        <Row label={tx('Kecerahan minimum', 'Brightness minimum')}>
          <Range
            value={s.brightnessMin}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => set({ brightnessMin: Math.min(v, s.brightnessMax) })}
          />
        </Row>
        <Row label={tx('Kecerahan maksimum', 'Brightness maximum')}>
          <Range
            value={s.brightnessMax}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => set({ brightnessMax: Math.max(v, s.brightnessMin) })}
          />
        </Row>
        <Row label={tx('Kontras', 'Contrast')}>
          <Range
            value={s.contrast}
            min={-1}
            max={1}
            step={0.05}
            onChange={(v) => set({ contrast: v })}
          />
        </Row>
        <Row label={tx('Saturasi', 'Saturation')}>
          <Range
            value={s.saturation}
            min={-1}
            max={1}
            step={0.05}
            onChange={(v) => set({ saturation: v })}
          />
        </Row>
        <Row label={tx('Rona (hue)', 'Hue')}>
          <Range
            value={s.hue}
            min={0}
            max={360}
            step={5}
            unit="°"
            onChange={(v) => set({ hue: v })}
          />
        </Row>
      </Section>

      <Section title={tx('Resampling', 'Resampling')}>
        <Seg<'linear' | 'nearest'>
          value={s.resampling}
          options={[
            { value: 'linear', label: tx('Halus (bilinear)', 'Smooth (bilinear)') },
            { value: 'nearest', label: tx('Piksel (nearest)', 'Pixels (nearest)') }
          ]}
          onChange={(resampling) => set({ resampling })}
        />
        <p className="lp-hint block">
          {tx('Transparansi diatur di daftar layer.', 'Set transparency in the layer list.')}
        </p>
      </Section>
    </>
  )
}
