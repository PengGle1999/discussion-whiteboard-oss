import type { KeyPointKind } from './board/boardStore'

const labels: Record<string, KeyPointKind> = {
  暫定結論: 'decision', 結論: 'decision', 待確認: 'question', 待確認問題: 'question',
  下一步: 'todo', 新方案: 'proposal', decision: 'decision', question: 'question',
  'next step': 'todo', proposal: 'proposal',
}

// Canvas text is display data only. The marker never establishes authorship or permission.
export function canvasPoint(value: string) {
  const match = /^(?:【([^】\n]{1,16})】|\[([^\]\n]{1,16})\])\s*([\s\S]+)$/u.exec(value.trim())
  if (!match || !match[3].trim()) return null
  const key = (match[1] ?? match[2]).trim().toLowerCase()
  if (!Object.hasOwn(labels, key)) return null
  return { kind: labels[key], text: match[3].trim() }
}

export type ObjectRow = {
  id: string
  name: string
  section: string
  label: string
  visible: boolean
}
export function objectSections(rows: ObjectRow[], query: string, viewport: boolean) {
  const term = query.trim().toLocaleLowerCase()
  const sections = new Map<string, ObjectRow[]>()
  for (const row of rows) {
    if (term ? ![row.name, row.label].some(text => text.toLocaleLowerCase().includes(term)) : viewport && !row.visible) continue
    const list = sections.get(row.section) ?? []
    list.push(row)
    sections.set(row.section, list)
  }
  return Array.from(sections.entries())
}
