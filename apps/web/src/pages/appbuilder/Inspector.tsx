import { Link } from 'react-router-dom'
import { ChevronDown, ChevronUp, PanelRightClose, Settings2, X } from 'lucide-react'
import { Num, Pick, Section, Seg, Text, Toggle } from '../../appbuilder/controls'
import { movePhone, phoneOrder } from '../../appbuilder/phoneOrder'
import {
  deriveSmall,
  reconcileSmall,
  type AppConfig,
  type WidgetConfig
} from '../../appbuilder/types'
import { WIDGETS } from '../../appbuilder/widgets/registry'
import { AccessBadge } from '../../components/ui'
import { tx, useLanguage } from '../../i18n'
import type { PortalAsset } from '../../types/portal'

/** Settings of the selected widget. */
export function WidgetPanel({
  w,
  app,
  onChange,
  onClose
}: {
  w: WidgetConfig
  app: AppConfig
  onChange: (fn: (w: WidgetConfig) => WidgetConfig) => void
  onClose: () => void
}) {
  const def = WIDGETS[w.type]
  const S = def.Settings
  return (
    <div className="ab-panel-body">
      <div className="ab-panel-head">
        <span className="ui-icon-box">
          <def.icon size={16} strokeWidth={1.75} />
        </span>
        <div className="grow">
          <h2>{def.label}</h2>
          <span>{def.description}</span>
        </div>
        <button
          className="ui-icon-btn sm"
          onClick={onClose}
          title={tx('Kembali ke pengaturan aplikasi', 'Back to the app settings')}
          aria-label={tx('Kembali ke pengaturan aplikasi', 'Back to the app settings')}
        >
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>
      <Section title={tx('Umum', 'General')}>
        <Text
          label={tx('Judul', 'Title')}
          value={w.title}
          onChange={(v) => onChange((x) => ({ ...x, title: v }))}
        />
        <Toggle
          label={tx('Tampilkan judul', 'Show title')}
          value={w.showTitle}
          onChange={(v) => onChange((x) => ({ ...x, showTitle: v }))}
        />
        <Seg
          label={tx('Bingkai', 'Frame')}
          value={w.frame ?? 'card'}
          onChange={(v) => onChange((x) => ({ ...x, frame: v }))}
          options={[
            { value: 'card', label: tx('Kartu', 'Card') },
            { value: 'plain', label: tx('Polos', 'Plain') },
            { value: 'accent', label: tx('Aksen', 'Accent') }
          ]}
        />
      </Section>
      {S && (
        <Section title={tx('Pengaturan', 'Settings')}>
          <S
            w={w}
            app={app}
            set={(patch) => onChange((x) => ({ ...x, props: { ...x.props, ...patch } }))}
          />
        </Section>
      )}
    </div>
  )
}

/** Settings of the app as a whole, shown while no widget is selected. */
export function AppPanel({
  app,
  asset,
  onClose,
  onChange
}: {
  app: AppConfig
  asset: PortalAsset
  onClose: () => void
  onChange: (fn: (a: AppConfig) => AppConfig) => void
}) {
  const { t } = useLanguage()
  const sm = reconcileSmall(app.layouts.lg, app.layouts.sm)
  const order = phoneOrder(sm)
  return (
    <div className="ab-panel-body">
      <div className="ab-panel-head">
        <span className="ui-icon-box">
          <Settings2 size={16} strokeWidth={1.75} />
        </span>
        <div className="grow">
          <h2>{tx('Pengaturan aplikasi', 'App settings')}</h2>
          <span>
            {tx(
              'Klik widget di kanvas untuk mengubahnya.',
              'Click a widget on the canvas to edit it.'
            )}
          </span>
        </div>
        <button
          className="ui-icon-btn sm"
          onClick={onClose}
          title={tx('Tutup panel pengaturan', 'Close the settings panel')}
          aria-label={tx('Tutup panel pengaturan', 'Close the settings panel')}
        >
          <PanelRightClose size={16} strokeWidth={1.75} />
        </button>
      </div>
      <Section title="Header">
        <Toggle
          label={tx('Tampilkan header', 'Show header')}
          value={app.header.show}
          onChange={(v) => onChange((a) => ({ ...a, header: { ...a.header, show: v } }))}
        />
        <Text
          label={tx('Judul', 'Title')}
          value={app.header.title}
          onChange={(v) => onChange((a) => ({ ...a, header: { ...a.header, title: v } }))}
        />
        <Text
          label={tx('Subjudul', 'Subtitle')}
          value={app.header.subtitle}
          onChange={(v) => onChange((a) => ({ ...a, header: { ...a.header, subtitle: v } }))}
        />
        <Text
          label={tx('URL logo', 'Logo URL')}
          value={app.header.logoUrl ?? ''}
          onChange={(v) => onChange((a) => ({ ...a, header: { ...a.header, logoUrl: v } }))}
          placeholder="https://…"
        />
      </Section>
      <Section title={tx('Tata letak', 'Layout')}>
        <Seg
          label={tx('Kepadatan', 'Density')}
          value={app.theme.density}
          onChange={(v) => onChange((a) => ({ ...a, theme: { ...a.theme, density: v } }))}
          options={[
            { value: 'comfortable', label: tx('Lega', 'Comfortable') },
            { value: 'compact', label: tx('Rapat', 'Compact') }
          ]}
        />
        <div className="ab-grid2">
          <Num
            label={tx('Tinggi baris (px)', 'Row height (px)')}
            value={app.grid.rowHeight}
            min={16}
            max={80}
            onChange={(v) => onChange((a) => ({ ...a, grid: { ...a.grid, rowHeight: v ?? 32 } }))}
          />
          <Num
            label={tx('Jarak widget (px)', 'Widget gap (px)')}
            value={app.grid.gap}
            min={0}
            max={32}
            onChange={(v) => onChange((a) => ({ ...a, grid: { ...a.grid, gap: v ?? 12 } }))}
          />
        </div>
        <Pick
          label={tx('Lebar maksimum', 'Max width')}
          value={String(app.grid.maxWidth ?? '')}
          onChange={(v) =>
            onChange((a) => ({ ...a, grid: { ...a.grid, maxWidth: v ? Number(v) : null } }))
          }
          options={[
            { value: '', label: tx('Penuh', 'Full') },
            { value: '1200', label: '1200 px' },
            { value: '1440', label: '1440 px' },
            { value: '1680', label: '1680 px' }
          ]}
        />
      </Section>
      <Section title={tx('Tata letak ponsel', 'Phone layout')}>
        {order && order.length > 1 && (
          <ol className="ab-order">
            {order.map((id, i) => {
              const w = app.widgets[id]
              const def = w && WIDGETS[w.type]
              if (!def) return null
              const name = w.title || def.label
              const move = (by: -1 | 1) =>
                onChange((a) => ({
                  ...a,
                  layouts: {
                    ...a.layouts,
                    sm: movePhone(reconcileSmall(a.layouts.lg, a.layouts.sm), id, by)
                  }
                }))
              return (
                <li key={id}>
                  <def.icon size={14} strokeWidth={1.75} aria-hidden />
                  <span>{name}</span>
                  <button
                    className="ui-icon-btn sm"
                    disabled={i === 0}
                    onClick={() => move(-1)}
                    title={tx('Naikkan {n}', 'Move {n} up', { n: name })}
                    aria-label={tx('Naikkan {n}', 'Move {n} up', { n: name })}
                  >
                    <ChevronUp size={14} strokeWidth={2} />
                  </button>
                  <button
                    className="ui-icon-btn sm"
                    disabled={i === order.length - 1}
                    onClick={() => move(1)}
                    title={tx('Turunkan {n}', 'Move {n} down', { n: name })}
                    aria-label={tx('Turunkan {n}', 'Move {n} down', { n: name })}
                  >
                    <ChevronDown size={14} strokeWidth={2} />
                  </button>
                </li>
              )
            })}
          </ol>
        )}
        <button
          className="gh-btn ghost small"
          onClick={() =>
            onChange((a) => ({ ...a, layouts: { ...a.layouts, sm: deriveSmall(a.layouts.lg) } }))
          }
        >
          {tx('Susun ulang dari desktop', 'Rebuild from desktop')}
        </button>
      </Section>
      <Section title={tx('Akses', 'Access')}>
        <div className="ab-access">
          <AccessBadge access={asset.access} label={t('access.' + asset.access)} />
          <Link to={`/catalogue/item/${asset.id}?tab=settings`} target="_blank">
            {tx('Kelola akses', 'Manage access')}
          </Link>
        </div>
        <p className="ab-field-hint">
          {tx(
            'Perubahan yang disimpan langsung terlihat oleh semua yang punya akses.',
            'Saved changes are visible right away to everyone with access.'
          )}
        </p>
      </Section>
    </div>
  )
}
