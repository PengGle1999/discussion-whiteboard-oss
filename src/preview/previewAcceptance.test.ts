import { describe, expect, it } from 'vitest'
import { MemoryAttachmentRepository } from '../attachments/attachmentRepository'
import { importAttachment } from '../attachments/importAttachment'
import { BoardStore } from '../board/boardStore'
import { SourceCardBridge } from '../mcp/sourceCardBridge'
import { imagePreviewAdapter } from './imagePreviewAdapter'
import { PreviewRegistry } from './previewRegistry'
import { textPreviewAdapter } from './textPreviewAdapter'

describe('native preview and scoped bridge acceptance', () => {
  it('isolates suspicious content while exposing only an explicit healthy-text selection', async () => {
    const store = new BoardStore(() => new Date('2026-08-12T11:00:00+08:00'))
    const repository = new MemoryAttachmentRepository()
    const existing = store.createKeyPointCard({
      text: 'existing board content',
      kind: 'decision',
      sourceIds: [],
    })
    const healthy = await importAttachment(
      new File(['prefix approved excerpt suffix'], 'note.txt', { type: 'text/plain' }),
      { x: 0, y: 0 },
      store,
      repository,
    )
    const suspicious = await importAttachment(
      new File(['<script>alert(1)</script>'], 'fake.png', { type: 'image/png' }),
      { x: 20, y: 20 },
      store,
      repository,
    )
    const registry = new PreviewRegistry([imagePreviewAdapter, textPreviewAdapter])
    const healthyBlob = await repository.get(healthy.metadata.id)
    const suspiciousBlob = await repository.get(suspicious.metadata.id)
    if (!healthyBlob || !suspiciousBlob) throw new Error('expected-imported-attachments')

    const healthyResult = await registry.create(healthy.metadata, healthyBlob)
    const suspiciousResult = await registry.create(suspicious.metadata, suspiciousBlob)

    expect(healthyResult.status).toBe('ready')
    expect(suspiciousResult).toEqual({ status: 'failed', errorCode: 'suspicious-content' })
    if (healthyResult.status !== 'ready' || healthyResult.preview.kind !== 'text') {
      throw new Error('expected-text-preview')
    }
    store.updateSourceCardPreview(healthy.card.id, {
      status: 'ready',
      adapterId: healthyResult.adapterId,
      adapterVersion: healthyResult.adapterVersion,
      errorCode: null,
    })
    store.updateSourceCardPreview(suspicious.card.id, {
      status: 'failed',
      adapterId: null,
      adapterVersion: null,
      errorCode: 'suspicious-content',
    })
    const start = healthyResult.preview.text.indexOf('approved excerpt')
    const selection = store.saveTextSelection(
      healthy.card.id,
      healthyResult.preview.text,
      start,
      start + 'approved excerpt'.length,
    )
    const bridge = new SourceCardBridge(store)

    expect(bridge.readTextSelection({ selectionId: selection.id }).text).toBe('approved excerpt')
    expect(() => bridge.readTextSelection({ sourceCardId: healthy.card.id }))
      .toThrow('invalid-selection-request')
    const metadata = bridge.getSourceCardMetadata({ sourceCardId: healthy.card.id })
    expect(metadata).not.toHaveProperty('storageRef')
    expect(JSON.stringify(metadata)).not.toContain('storageRef')
    expect(store.getBoard().sourceCards).toHaveLength(2)
    expect(store.getBoard().elements).toEqual([existing])
  })
})
