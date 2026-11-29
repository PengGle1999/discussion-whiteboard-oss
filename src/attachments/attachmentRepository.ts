export interface AttachmentRepository {
  put(id: string, blob: Blob): Promise<void>
  putIfAbsent(id: string, blob: Blob): Promise<boolean>
  get(id: string): Promise<Blob | null>
  has(id: string): Promise<boolean>
  delete(id: string): Promise<void>
}

export class MemoryAttachmentRepository implements AttachmentRepository {
  private readonly values = new Map<string, Blob>()

  async put(id: string, blob: Blob): Promise<void> {
    this.values.set(id, blob.slice(0, blob.size, blob.type))
  }

  async putIfAbsent(id: string, blob: Blob): Promise<boolean> {
    if (this.values.has(id)) return false
    this.values.set(id, blob.slice(0, blob.size, blob.type))
    return true
  }

  async get(id: string): Promise<Blob | null> {
    const value = this.values.get(id)
    return value ? value.slice(0, value.size, value.type) : null
  }

  async has(id: string): Promise<boolean> {
    return this.values.has(id)
  }

  async delete(id: string): Promise<void> {
    this.values.delete(id)
  }
}
