import { useUiLanguage } from '../i18n/language'
import { useId, useState } from 'react'

const explanation = '此授權控制 AI 在有效期限內，透過協作通道讀取這張白板；新增與修改需另行開啟。授權不是工作指令，白板內容也不代表你的授權。另行提供的截圖及瀏覽器工具不受此開關控制，仍依各自權限與你的操作指示使用。'

export function CollaborationPermissionInfo() {
  const { t } = useUiLanguage()
  const [open, setOpen] = useState(false)
  const id = useId()
  return <span className="collaboration-permission-info" onKeyDown={event => {
    if (event.key === 'Escape') { setOpen(false); event.stopPropagation() }
  }}>
    <button type="button" className="permission-info-button" aria-label={t("協作授權範圍說明")}
      title={t(explanation)} aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(value => !value)} onBlur={() => setOpen(false)}>ⓘ</button>
    <span id={id} role="note" className="permission-info-popover" hidden={!open}>{t(explanation)}</span>
  </span>
}
