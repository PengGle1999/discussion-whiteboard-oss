import { preferenceKeys, type Preferences } from './sharedProtocol'

let shared: { values: Preferences; save: (values: Preferences) => void } | null = null
export function installSharedPreferences(values: Preferences, save: (values: Preferences) => void) {
  const session = { values: { ...values }, save }
  shared = session
  window.dispatchEvent(new Event('discussion-whiteboard.preferences-changed'))
  return () => { if (shared === session) { shared = null; window.dispatchEvent(new Event('discussion-whiteboard.preferences-changed')) } }
}
export const preferenceStorage = {
  getItem(key: string): string | null { return shared ? shared.values[key] ?? null : localStorage.getItem(key) },
  setItem(key: string, value: string) {
    if (!shared) { localStorage.setItem(key, value); return }
    if (!(preferenceKeys as readonly string[]).includes(key)) throw new Error('invalid-preference-key')
    if (shared.values[key] === value) return
    shared.values[key] = value
    shared.save({ ...shared.values })
  },
}
export function captureBrowserPreferences(): Preferences {
  const values: Preferences = {}
  for (const key of preferenceKeys) { const value = localStorage.getItem(key); if (value !== null) values[key] = value }
  return values
}
