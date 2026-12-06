import { useUiLanguage } from '../i18n/language'
import type { AutomaticCheckpointViewState } from './automaticCheckpointScheduler'

interface AutomaticCheckpointStatusProps {
  view: AutomaticCheckpointViewState
}

function formatTime(value: string | null): string | null {
  if (value === null) {
    return null
  }

  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString()
}

export function AutomaticCheckpointStatus({ view }: AutomaticCheckpointStatusProps) {
  const { t } = useUiLanguage()
  if (view.status === 'idle' || view.status === 'scheduled' || view.status === 'saving') {
    return null
  }

  if (view.status === 'blocked') {
    return (
      <details className="automatic-checkpoint-status automatic-checkpoint-status--blocked">
        <summary>{t("自動節點暫停")}</summary>
        {view.errorCode ? <p>{view.errorCode}</p> : null}
      </details>
    )
  }

  const firstFailureAt = formatTime(view.firstFailureAt)
  const lastAttemptAt = formatTime(view.lastAttemptAt)

  return (
    <details className={`automatic-checkpoint-status automatic-checkpoint-status--${view.status}`}>
      <summary>{t(view.status === 'warning' ? '自動節點等待過久' : '節點待補')}</summary>
      {view.status === 'warning' ? <p role="alert">{t("自動節點已等待超過 15 分鐘")}</p> : null}
      {view.errorCode ? <p>{view.errorCode}</p> : null}
      {firstFailureAt ? <p>{t("首次失敗：")}{firstFailureAt}</p> : null}
      {lastAttemptAt ? <p>{t("最近嘗試：")}{lastAttemptAt}</p> : null}
    </details>
  )
}
