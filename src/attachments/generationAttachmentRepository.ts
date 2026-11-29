import type { GenerationRepository } from '../board/generationTypes'
import type { AttachmentRepository } from './attachmentRepository'

export class GenerationAttachmentRepository implements AttachmentRepository {
  constructor(private readonly repo: GenerationRepository, private readonly generationId: string) {}

  put(id: string, blob: Blob): Promise<void> {
    return this.repo.putAttachment(this.generationId, id, blob)
  }

  putIfAbsent(id: string, blob: Blob): Promise<boolean> {
    return this.repo.putAttachmentIfAbsent(this.generationId, id, blob)
  }

  get(id: string): Promise<Blob | null> {
    return this.repo.getAttachment(this.generationId, id)
  }

  async has(id: string): Promise<boolean> {
    return (await this.get(id)) !== null
  }

  delete(id: string): Promise<void> {
    return this.repo.deleteAttachment(this.generationId, id)
  }
}
