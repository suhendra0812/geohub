// The parts of a browser that the tested code touches.
import 'fake-indexeddb/auto'

const stored = new Map<string, string>()
const localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, String(v)),
  removeItem: (k: string) => void stored.delete(k),
  clear: () => stored.clear()
}
const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

define('localStorage', localStorage)
define('window', Object.assign(new EventTarget(), { localStorage }))
define('navigator', { onLine: true, language: 'id' })
