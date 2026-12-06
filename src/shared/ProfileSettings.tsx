import {useUiLanguage} from '../i18n/language'
import { useEffect, useState } from 'react'
import { sharedRequest } from './sharedClient'
import type { Preferences } from './sharedProtocol'

interface NamedProfile { id: string; name: string; revision: number; preferences: Preferences }
interface Settings { shared: boolean; selectedProfileId: string | null; revision: number; profiles: NamedProfile[] }

export function ProfileSettings({ boardId, onClose, onApplied }: {
  boardId?: string; onClose: () => void; onApplied: () => void
}) {
  const {t}=useUiLanguage()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [boundId, setBoundId] = useState<string | null>(null)
  const [shared, setShared] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let active = true
    setBusy(true)
    setError('')
    setSettings(null)
    void (async () => {
      try {
        const result = boardId
          ? await sharedRequest(`/${encodeURIComponent(boardId)}/settings/open`, {})
          : { settings: await sharedRequest('/settings'), profile: null }
        if (!active) return
        const next = result.settings as Settings
        const currentId = result.profile?.id ?? next.selectedProfileId
        setSettings(next)
        setBoundId(currentId)
        setShared(next.shared)
        setSelectedId(currentId ?? '')
      } catch {
        if (active) setError('無法讀取設定，請重新載入。')
      } finally {
        if (active) setBusy(false)
      }
    })()
    return () => { active = false }
  }, [boardId, reload])

  async function createProfile() {
    if (!settings || !name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const profile: NamedProfile = await sharedRequest('/settings/profiles', {
        id: crypto.randomUUID(), name: name.trim(),
        preferences: settings.profiles.find(profile => profile.id === selectedId)?.preferences ?? {},
      })
      // Creating a profile does not change which one the board uses.
      const next: Settings = await sharedRequest('/settings')
      setSettings({ ...next, profiles: next.profiles.some(item => item.id === profile.id) ? next.profiles : [...next.profiles, profile] })
      setSelectedId(profile.id)
      setName('')
    } catch {
      setError('無法確認設定組是否建立，請重新載入後確認。')
    } finally { setBusy(false) }
  }

  async function apply() {
    if (!settings || busy || (shared && !selectedId)) return
    setBusy(true)
    setError('')
    try {
      const next: Settings = await sharedRequest('/settings', {
        expectedRevision: settings.revision, shared,
        // Turning sharing off must retain the board's current profile first.
        selectedProfileId: !shared && boardId ? boundId : selectedId || null,
        ...(boardId ? { boardId } : {}),
      })
      setSettings(next)
      if (!shared && boardId && selectedId && selectedId !== boundId) {
        await sharedRequest(`/${encodeURIComponent(boardId)}/settings/bind`, { profileId: selectedId })
        setBoundId(selectedId)
      }
      onApplied()
    } catch {
      setError('無法確認所有設定已套用，可能已有部分變更。請重新載入確認後再操作。')
    } finally { setBusy(false) }
  }

  return <section role="dialog" aria-modal="true" aria-labelledby="profile-settings-title" className="shared-library"
    style={{ position: 'fixed', zIndex: 1200, inset: '8vh 12px auto', margin: '0 auto', maxHeight: '80vh', overflowY: 'auto' }}>
    <h2 id="profile-settings-title">{t("設定組")}</h2>
    <p>{t("設定組獨立保存工具群組與個人偏好，可命名並在不同白板選用。")}</p>
    {busy && <p role="status">{t("正在處理設定…")}</p>}
    {error && <p role="alert">{t(error)}</p>}
    {error && <button disabled={busy} onClick={() => setReload(value => value + 1)}>{t("重新載入")}</button>}
    {settings && <fieldset disabled={busy || Boolean(error)} style={{ border: 0, padding: 0 }}>
      <label><input type="checkbox" checked={shared} onChange={event => {
        setShared(event.target.checked)
        if (!event.target.checked && boardId) setSelectedId(boundId ?? '')
      }} />{t("所有白板共用設定")}</label>
      <p>{shared
        ? t('開啟後，所有白板使用下方選定的設定組；修改這組設定會一起生效。')
        : t('關閉後，目前白板保留正在使用的設定組。其他白板保留已選用的設定；尚未選用的白板會建立自己的設定組。你也可以手動選用現有設定組。')}</p>
      <label>{t("使用的設定組")} <select value={selectedId} onChange={event => setSelectedId(event.target.value)}>
        <option value="" disabled>{t("請建立或選擇設定組")}</option>
        {settings.profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
      </select></label>
      {!shared && boardId && <p>{t("套用後，此白板會使用所選設定組。使用同一設定組的白板會共用該組的後續修改。")}</p>}
      <p><label>{t("新設定組名稱")} <input value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label>
        <button disabled={!name.trim()} onClick={() => void createProfile()}>{t("建立設定組")}</button></p>
      <p>{t("新設定組會複製目前選定組的偏好，建立後請按「套用設定」。")}</p>
      <button disabled={shared && !selectedId} onClick={() => void apply()}>{t("套用設定")}</button>
    </fieldset>}
    <button disabled={busy} onClick={onClose}>{t("關閉")}</button>
  </section>
}
