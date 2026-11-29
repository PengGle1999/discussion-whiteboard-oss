import type { StorageUsageViewModel } from './storageUsageViewModel.ts'

export interface StorageUsagePanelProps {
  readonly projectLabel: string
  readonly model: StorageUsageViewModel
}

export function StorageUsagePanel({ projectLabel, model }: StorageUsagePanelProps) {
  if (model.state === 'invalid') {
    return (
      <section aria-label="專案儲存空間">
        <p role="alert">{model.message}</p>
      </section>
    )
  }

  return (
    <section aria-label="專案儲存空間">
      <header>
        <h2>專案儲存空間</h2>
        <p><bdi>{projectLabel}</bdi></p>
        <p>{model.levelLabel}</p>
      </header>

      <dl>
        <dt>邏輯資料量</dt>
        <dd>{model.logical.label}</dd>
        <dt>實體配置量</dt>
        <dd>{model.allocation.label}</dd>
        <dt>附件引用總量</dt>
        <dd>{model.referenced.label}</dd>
        <dt>附件去重後總量</dt>
        <dd>{model.uniqueReferenced.label}</dd>
        <dt>去重節省量</dt>
        <dd>{model.deduplicated.label}</dd>
        <dt>安全可回收估算</dt>
        <dd>{model.reclaimable.label}</dd>
        <dt>磁碟可用空間</dt>
        <dd>{model.diskFree.label}</dd>
        <dt>量測時間</dt>
        <dd><time dateTime={model.measuredAt}>{model.measuredAt}</time></dd>
      </dl>

      <ul aria-label="空間占用分類">
        {model.categories.map(category => (
          <li key={category.key}>{category.label}：{category.byteLabel}</li>
        ))}
      </ul>

      <p>節點 {model.nodeCount.toLocaleString('en-US')} 筆</p>
      <p>里程碑 {model.milestoneCount.toLocaleString('en-US')} 筆</p>
    </section>
  )
}
