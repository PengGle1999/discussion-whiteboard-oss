export const LAYOUT_KEY = 'discussion-whiteboard.layout.v1'
export type Position = { x: number; y: number }
export type Layout = { collapsed: boolean; position: Position | null; pinned: boolean }
export function readLayout(storage: Pick<Storage, 'getItem'>): Layout {
  try {
    const value = JSON.parse(storage.getItem(LAYOUT_KEY) ?? '{}')
    const p = value?.position
    return { collapsed: value?.collapsed === true, pinned: value?.pinned !== false, position: p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null }
  } catch { return { collapsed: false, position: null, pinned: true } }
}
export function clampPanel(p: Position, viewport: { width: number; height: number }, panel: { width: number; height: number }): Position {
  return { x: Math.max(8, Math.min(p.x, viewport.width - panel.width - 8)), y: Math.max(8, Math.min(p.y, viewport.height - panel.height - 8)) }
}
