import { tx } from '../i18n'

export const DEFAULT_ACCENT = 'emerald'

/** Accent colors an organization can choose; the colors are in styles/accents.css. */
export const ACCENTS: { id: string; label: string }[] = [
  {
    id: 'emerald',
    get label() {
      return tx('Zamrud', 'Emerald')
    }
  },
  {
    id: 'teal',
    get label() {
      return tx('Toska', 'Teal')
    }
  },
  {
    id: 'blue',
    get label() {
      return tx('Biru', 'Blue')
    }
  },
  {
    id: 'violet',
    get label() {
      return tx('Ungu', 'Violet')
    }
  },
  {
    id: 'magenta',
    get label() {
      return tx('Magenta', 'Magenta')
    }
  },
  {
    id: 'orange',
    get label() {
      return tx('Oranye', 'Orange')
    }
  },
  {
    id: 'slate',
    get label() {
      return tx('Abu-abu', 'Slate')
    }
  }
]
