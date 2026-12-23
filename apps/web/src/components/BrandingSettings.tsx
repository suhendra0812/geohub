import { useEffect, useRef, useState } from 'react'
import { Check, FolderOpen, ImagePlus, Map as MapIcon, Trash2 } from 'lucide-react'
import { tx } from '../i18n'
import { useAuth } from '../auth'
import { DEFAULT_APP_NAME, useBranding } from '../branding'
import { ApiError } from '../services/api'
import {
  BRANDING_IMAGE_MAX,
  BRANDING_IMAGE_TYPES,
  brandingAsset,
  removeBrandingImage,
  saveBrandingText,
  uploadBrandingImage,
  type BrandingImage
} from '../services/api/branding'
import { ACCENTS, DEFAULT_ACCENT } from '../lib/accents'
import { HomeHero } from './HomeHero'
import { Logo } from './ui'

type Msg = { ok: boolean; text: string } | null

const uploadedText = (slot: BrandingImage) =>
  slot === 'logo'
    ? tx('Logo diunggah.', 'Logo uploaded.')
    : slot === 'favicon'
      ? tx('Ikon tab diunggah.', 'Tab icon uploaded.')
      : tx('Gambar jumbotron diunggah.', 'Hero image uploaded.')
const removedText = (slot: BrandingImage) =>
  slot === 'logo'
    ? tx('Logo dihapus.', 'Logo removed.')
    : slot === 'favicon'
      ? tx('Ikon tab dihapus.', 'Tab icon removed.')
      : tx('Gambar jumbotron dihapus.', 'Hero image removed.')

const errText = (e: unknown) =>
  e instanceof ApiError
    ? e.message
    : tx('Tidak dapat menyimpan. Coba lagi.', "Couldn't save. Try again.")

/** Organization branding: app name, accent color, logo and the home-page hero. Admins only. */
export function BrandingSettings() {
  const { user } = useAuth()
  const { branding, setBranding } = useBranding()
  const [form, setForm] = useState({
    app_name: branding.app_name,
    hero_title: branding.hero_title,
    hero_subtitle: branding.hero_subtitle,
    show_app_name: branding.show_app_name,
    accent: branding.accent || DEFAULT_ACCENT
  })
  const [msg, setMsg] = useState<Msg>(null)
  const [busy, setBusy] = useState<'text' | BrandingImage | null>(null)

  // Pick up the server copy once it arrives (the cached one may be stale).
  const loaded = useRef(false)
  useEffect(() => {
    if (loaded.current || !branding.org_id) return
    loaded.current = true
    setForm({
      app_name: branding.app_name,
      hero_title: branding.hero_title,
      hero_subtitle: branding.hero_subtitle,
      show_app_name: branding.show_app_name,
      accent: branding.accent || DEFAULT_ACCENT
    })
  }, [branding])

  const dirty =
    form.app_name.trim() !== branding.app_name ||
    form.hero_title.trim() !== branding.hero_title ||
    form.hero_subtitle.trim() !== branding.hero_subtitle ||
    form.show_app_name !== branding.show_app_name ||
    form.accent !== (branding.accent || DEFAULT_ACCENT)

  const saveText = async () => {
    setBusy('text')
    setMsg(null)
    try {
      const b = await saveBrandingText({
        app_name: form.app_name.trim(),
        hero_title: form.hero_title.trim(),
        hero_subtitle: form.hero_subtitle.trim(),
        show_app_name: form.show_app_name,
        accent: form.accent
      })
      setBranding(b)
      setForm({
        app_name: b.app_name,
        hero_title: b.hero_title,
        hero_subtitle: b.hero_subtitle,
        show_app_name: b.show_app_name,
        accent: b.accent || DEFAULT_ACCENT
      })
      setMsg({ ok: true, text: tx('Branding disimpan.', 'Branding saved.') })
    } catch (e) {
      setMsg({ ok: false, text: errText(e) })
    } finally {
      setBusy(null)
    }
  }

  const upload = async (slot: BrandingImage, file: File | undefined) => {
    if (!file) return
    setMsg(null)
    if (file.size > BRANDING_IMAGE_MAX[slot]) {
      setMsg({
        ok: false,
        text: tx(
          `File terlalu besar. Batasnya ${BRANDING_IMAGE_MAX[slot] / 1024} KB.`,
          `That file is too large. The limit is ${BRANDING_IMAGE_MAX[slot] / 1024} KB.`
        )
      })
      return
    }
    setBusy(slot)
    try {
      setBranding(await uploadBrandingImage(slot, file))
      setMsg({ ok: true, text: uploadedText(slot) })
    } catch (e) {
      setMsg({ ok: false, text: errText(e) })
    } finally {
      setBusy(null)
    }
  }

  const remove = async (slot: BrandingImage) => {
    setBusy(slot)
    setMsg(null)
    try {
      setBranding(await removeBrandingImage(slot))
      setMsg({ ok: true, text: removedText(slot) })
    } catch (e) {
      setMsg({ ok: false, text: errText(e) })
    } finally {
      setBusy(null)
    }
  }

  const firstName = user?.name?.split(' ')[0] ?? ''
  const greeting = `${tx('Selamat pagi', 'Good morning')}, ${firstName}`
  const previewName = form.app_name.trim() || DEFAULT_APP_NAME

  return (
    <div className="branding-layout">
      <div>
        <section className="panel">
          <div className="panel-head">{tx('Identitas aplikasi', 'App identity')}</div>
          <div className="form-stack">
            <label>
              {tx('Nama aplikasi', 'App name')}
              <input
                className="input"
                maxLength={40}
                placeholder={DEFAULT_APP_NAME}
                value={form.app_name}
                onChange={(e) => setForm({ ...form, app_name: e.target.value })}
              />
              <span className="field-help">
                {tx(
                  'Tampil di header, halaman masuk, dan judul tab browser. Kosongkan untuk memakai GeoHub.',
                  'Shown in the header, sign-in page and browser tab. Leave empty to use GeoHub.'
                )}
              </span>
            </label>
            <ImageField
              label={tx('Logo', 'Logo')}
              help={tx(
                'PNG, JPEG, WebP, atau SVG, maksimal 512 KB. Ditampilkan setinggi 28 px; logo mendatar paling pas.',
                'PNG, JPEG, WebP or SVG, up to 512 KB. Shown 28 px tall; wide logos fit best.'
              )}
              url={brandingAsset(branding.logo_url)}
              busy={busy === 'logo'}
              onPick={(f) => void upload('logo', f)}
              onRemove={() => void remove('logo')}
              uploadLabel={tx('Unggah logo', 'Upload logo')}
              removeLabel={tx('Hapus logo', 'Remove logo')}
              thumbClass="branding-thumb logo"
              slot="logo"
            />
            <ImageField
              label={tx('Ikon tab browser', 'Browser tab icon')}
              help={tx(
                'PNG, SVG, atau ICO, maksimal 128 KB. Ukuran 32 × 32 px atau SVG paling tajam.',
                'PNG, SVG or ICO, up to 128 KB. 32 × 32 px or SVG stays sharpest.'
              )}
              url={brandingAsset(branding.favicon_url)}
              busy={busy === 'favicon'}
              onPick={(f) => void upload('favicon', f)}
              onRemove={() => void remove('favicon')}
              uploadLabel={tx('Unggah ikon', 'Upload icon')}
              removeLabel={tx('Hapus ikon', 'Remove icon')}
              thumbClass="branding-thumb favicon"
              slot="favicon"
            />
            {branding.logo_url && (
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={form.show_app_name}
                  onChange={(e) => setForm({ ...form, show_app_name: e.target.checked })}
                />
                {tx(
                  'Tampilkan nama aplikasi di samping logo',
                  'Show the app name next to the logo'
                )}
                <span className="field-help">
                  {tx(
                    'Matikan jika logo sudah memuat nama.',
                    'Turn off when the logo already contains the name.'
                  )}
                </span>
              </label>
            )}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">{tx('Tema', 'Theme')}</div>
          <fieldset className="accent-field">
            <legend>{tx('Warna utama', 'Accent color')}</legend>
            <div className="accent-grid">
              {ACCENTS.map((a) => (
                <label key={a.id} className="accent-opt" data-accent={a.id}>
                  <input
                    type="radio"
                    name="accent"
                    checked={form.accent === a.id}
                    onChange={() => setForm({ ...form, accent: a.id })}
                  />
                  <span className="accent-dot" aria-hidden>
                    <Check size={14} strokeWidth={3} />
                  </span>
                  {a.label}
                </label>
              ))}
            </div>
            <span className="field-help">
              {tx(
                'Dipakai untuk logo bawaan, ikon Map Studio, tombol, dan tautan, di tema terang dan gelap. Berlaku untuk semua anggota setelah disimpan.',
                'Used for the default logo, the Map Studio icon, buttons and links, in the light and the dark theme. Applies to every member once saved.'
              )}
            </span>
          </fieldset>
        </section>

        <section className="panel">
          <div className="panel-head">{tx('Jumbotron beranda', 'Home page hero')}</div>
          <div className="form-stack">
            <label>
              {tx('Judul', 'Title')}
              <input
                className="input"
                maxLength={120}
                placeholder={tx(
                  'Sapaan sesuai waktu, mis. "Selamat pagi, Rina"',
                  'A time-of-day greeting, like "Good morning, Rina"'
                )}
                value={form.hero_title}
                onChange={(e) => setForm({ ...form, hero_title: e.target.value })}
              />
              <span className="field-help">
                {tx(
                  'Jika diisi, sapaan pindah ke baris kecil di atas judul.',
                  'When set, the greeting moves to the small line above the title.'
                )}
              </span>
            </label>
            <label>
              {tx('Deskripsi', 'Description')}
              <textarea
                className="input"
                rows={2}
                maxLength={300}
                placeholder={tx(
                  'Platform geospasial terpadu untuk analisis, kolaborasi, dan visualisasi data spasial.',
                  'An integrated geospatial platform for analysis, collaboration and visualization.'
                )}
                value={form.hero_subtitle}
                onChange={(e) => setForm({ ...form, hero_subtitle: e.target.value })}
              />
            </label>
            <ImageField
              label={tx('Gambar latar', 'Background image')}
              help={tx(
                'PNG, JPEG, atau WebP, maksimal 1,5 MB, lebar minimal 1600 px. Di desktop tampil 4:1; di ponsel lebih tinggi. Bagian tengah gambar selalu terlihat, sisi kiri tertutup teks.',
                'PNG, JPEG or WebP, up to 1.5 MB, at least 1600 px wide. Shown at 4:1 on desktop and taller on phones. The centre always stays visible; the text covers the left side.'
              )}
              url={brandingAsset(branding.hero_image_url)}
              busy={busy === 'hero'}
              onPick={(f) => void upload('hero', f)}
              onRemove={() => void remove('hero')}
              uploadLabel={tx('Unggah gambar', 'Upload image')}
              removeLabel={tx('Hapus gambar', 'Remove image')}
              thumbClass="branding-thumb hero"
              slot="hero"
            />
          </div>
        </section>

        {msg && (
          <div className={`gh-alert ${msg.ok ? '' : 'err'}`} role="status">
            {msg.text}
          </div>
        )}
        <div className="dialog-actions">
          <button
            className="gh-btn"
            disabled={!dirty || busy === 'text'}
            onClick={() => void saveText()}
          >
            {busy === 'text' ? tx('Menyimpan…', 'Saving…') : tx('Simpan branding', 'Save branding')}
          </button>
        </div>
      </div>

      <aside className="branding-preview" aria-label={tx('Pratinjau', 'Preview')}>
        <div className="branding-preview-label">{tx('Pratinjau beranda', 'Home page preview')}</div>
        <div className="branding-preview-frame" data-accent={form.accent}>
          <div className="branding-preview-bar">
            <PreviewLogo name={previewName} showName={!branding.logo_url || form.show_app_name} />
          </div>
          <div className="branding-preview-body">
            <HomeHero
              as="h2"
              eyebrow={form.hero_title.trim() ? greeting : user?.organization}
              title={form.hero_title.trim() || greeting}
              subtitle={
                form.hero_subtitle.trim() ||
                tx(
                  'Platform geospasial terpadu untuk analisis, kolaborasi, dan visualisasi data spasial.',
                  'An integrated geospatial platform for analysis, collaboration and visualization.'
                )
              }
              imageUrl={brandingAsset(branding.hero_image_url)}
              actions={
                <>
                  <span className="gh-btn ghost" aria-hidden="true">
                    <FolderOpen size={16} strokeWidth={1.75} />{' '}
                    {tx('Kelola Katalog', 'Manage catalogue')}
                  </span>
                  <span className="gh-btn" aria-hidden="true">
                    <MapIcon size={16} strokeWidth={1.75} />{' '}
                    {tx('Buka Map Studio', 'Open Map Studio')}
                  </span>
                </>
              }
            />
          </div>
        </div>
      </aside>
    </div>
  )
}

/** The header logo with the unsaved name typed so far. */
function PreviewLogo({ name, showName }: { name: string; showName: boolean }) {
  return (
    <span className="branding-preview-logo">
      <Logo compact />
      {showName && <span className="ui-logo-text">{name}</span>}
    </span>
  )
}

function ImageField(props: {
  label: string
  help: string
  url: string | null
  busy: boolean
  onPick: (f: File | undefined) => void
  onRemove: () => void
  uploadLabel: string
  removeLabel: string
  thumbClass: string
  slot: BrandingImage
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="branding-image">
      <span className="branding-image-label">{props.label}</span>
      <div className="branding-image-row">
        <div className={props.thumbClass}>
          {props.url ? <img src={props.url} alt="" /> : <span>{tx('Bawaan', 'Default')}</span>}
        </div>
        <div className="branding-image-actions">
          <input
            ref={input}
            type="file"
            accept={BRANDING_IMAGE_TYPES[props.slot]}
            hidden
            onChange={(e) => {
              props.onPick(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <button
            type="button"
            className="gh-btn ghost small"
            disabled={props.busy}
            onClick={() => input.current?.click()}
          >
            <ImagePlus size={14} strokeWidth={1.75} />{' '}
            {props.busy ? tx('Mengunggah…', 'Uploading…') : props.uploadLabel}
          </button>
          {props.url && (
            <button
              type="button"
              className="gh-btn ghost small"
              disabled={props.busy}
              onClick={props.onRemove}
            >
              <Trash2 size={14} strokeWidth={1.75} /> {props.removeLabel}
            </button>
          )}
        </div>
      </div>
      <span className="field-help">{props.help}</span>
    </div>
  )
}
