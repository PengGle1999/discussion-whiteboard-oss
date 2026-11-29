import { describe, expect, it } from 'vitest'
import { BoardStore } from '../board/boardStore'
import { MemoryAttachmentRepository } from './attachmentRepository'
import { importAttachment } from './importAttachment'

describe('source-card foundation acceptance', () => {
  it('preserves bytes and leaves an earlier source card usable when a later import fails', async () => {
    const store = new BoardStore()
    const repository = new MemoryAttachmentRepository()
    const bytes = new Uint8Array([1, 2, 3, 4])
    const first = await importAttachment(
      new File([bytes], 'first.bin'),
      { x: 1, y: 2 },
      store,
      repository,
    )
    repository.putIfAbsent = async () => { throw new Error('quota-exceeded') }

    await expect(
      importAttachment(new File(['bad'], 'second.bin'), { x: 3, y: 4 }, store, repository),
    ).rejects.toThrow('quota-exceeded')
    expect(store.getBoard().sourceCards).toHaveLength(1)
    expect(
      new Uint8Array(await (await repository.get(first.metadata.id))!.arrayBuffer()),
    ).toEqual(bytes)
  })
})
