import { LogOut } from 'lucide-react'
import { useAuth } from '../../auth'
import { useBranding } from '../../branding'
import { BUILD_VERSION } from '../../config/version'
import { Avatar } from '../../components/ui'
import { confirmDialog } from '../../components/dialogs'
import type { SyncState } from '../../field/sync'
import { tx, useLanguage } from '../../i18n'
import { ThemeToggle } from '../../theme'

/** Who is signed in, and the settings of Field on this device. */
export function AccountTab({
  online,
  sync,
  hand,
  onHand,
  snapping,
  onSnapping
}: {
  online: boolean
  sync: SyncState | null
  hand: 'left' | 'right'
  onHand: (hand: 'left' | 'right') => void
  snapping: boolean
  onSnapping: (on: boolean) => void
}) {
  const { user, logout } = useAuth()
  const { api_version, environment } = useBranding().branding
  const { lang, setLang } = useLanguage()
  if (!user) return null

  const leave = async () => {
    const waiting = sync?.pending ?? 0
    const ok = await confirmDialog({
      title: tx('Keluar dari GeoHub?', 'Sign out of GeoHub?'),
      message: waiting
        ? tx(
            '{n} perubahan belum terkirim. Perubahan itu tetap di perangkat ini dan akan dikirim atas nama orang yang masuk berikutnya. Sebaiknya sinkronkan dulu.',
            '{n} changes are not sent. They stay on this device and will be sent as the next person who signs in. It is better to sync first.',
            { n: waiting }
          )
        : tx(
            'Peta yang sudah diunduh tetap ada di perangkat ini.',
            'Downloaded maps stay on this device.'
          ),
      confirmLabel: tx('Keluar', 'Sign out'),
      danger: waiting > 0
    })
    if (ok) await logout()
  }

  return (
    <section className="field-account">
      <div className="field-card">
        <Avatar name={user.name} size={52} />
        <span className="grow">
          <strong>{user.name}</strong>
          <span className="field-state">{user.email}</span>
        </span>
      </div>

      <h3>{tx('Pengaturan', 'Settings')}</h3>
      <div className="field-card column field-settings">
        <div className="field-setting">
          <span>{tx('Tema', 'Theme')}</span>
          <ThemeToggle />
        </div>
        <div className="field-setting">
          <span>{tx('Bahasa', 'Language')}</span>
          <div className="seg">
            <button className={lang === 'id' ? 'active' : ''} onClick={() => setLang('id')}>
              Indonesia
            </button>
            <button className={lang === 'en' ? 'active' : ''} onClick={() => setLang('en')}>
              English
            </button>
          </div>
        </div>
        <label className="field-setting">
          <span>
            {tx('Tombol peta di kiri', 'Map buttons on the left')}
            <small className="muted">
              {tx(
                'Untuk memegang ponsel dengan tangan kiri',
                'For holding the phone in the left hand'
              )}
            </small>
          </span>
          <input
            type="checkbox"
            className="field-switch"
            checked={hand === 'left'}
            onChange={(e) => onHand(e.target.checked ? 'left' : 'right')}
          />
        </label>
        <label className="field-setting">
          <span>
            {tx('Tempel ke fitur lain', 'Snap to features')}
            <small className="muted">
              {tx(
                'Titik baru dan titik yang digeser menempel ke sudut atau sisi terdekat. Lokasi GPS tidak ikut menempel.',
                'New and dragged points snap to the nearest corner or edge. A GPS position does not snap.'
              )}
            </small>
          </span>
          <input
            type="checkbox"
            className="field-switch"
            checked={snapping}
            onChange={(e) => onSnapping(e.target.checked)}
          />
        </label>
      </div>

      <button
        className="field-btn ghost field-signout"
        disabled={!online}
        onClick={() => void leave()}
      >
        <LogOut size={16} strokeWidth={1.75} />{' '}
        {online
          ? tx('Keluar', 'Sign out')
          : tx('Keluar (butuh koneksi)', 'Sign out (needs a connection)')}
      </button>
      <p className="field-version">
        {environment && `${environment} · `}Web v{BUILD_VERSION} · API{' '}
        {api_version ? `v${api_version}` : '—'}
      </p>
    </section>
  )
}
