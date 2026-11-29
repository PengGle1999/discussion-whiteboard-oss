import { sharedRequest } from './sharedClient'
import type { Preferences } from './sharedProtocol'

export interface PersonalProfile { id?: string; revision: number; preferences: Preferences }
// Separate revision and queue: changing personal preferences must not invalidate a board writer.
export class PersonalProfileWriter {
  private queue: Promise<void> = Promise.resolve()
  private pending: { operationId: string; expectedRevision: number; preferences: Preferences } | null = null
  private failed = false
  private desired: Preferences
  constructor(private profile: PersonalProfile, private status: (message: string) => void) { this.desired = { ...profile.preferences } }
  save(preferences: Preferences) {
    this.desired = { ...preferences }
    this.queue = this.queue.then(async () => {
      if (this.failed) return
      if (JSON.stringify(this.profile.preferences) === JSON.stringify(preferences)) return
      this.pending = { operationId: crypto.randomUUID(), expectedRevision: this.profile.revision, preferences }
      await this.send()
    })
    return this.queue
  }
  private async send() {
    this.status('正在儲存個人設定…')
    try {
      this.profile = await sharedRequest(this.profile.id ? `/settings/profiles/${this.profile.id}` : '/profile', this.pending)
      this.pending = null; this.failed = false
      this.status('設定檔已儲存')
    } catch (error) {
      this.failed = true
      this.status(error instanceof Error && error.message === 'profile-revision-conflict'
        ? '個人設定尚未儲存：其他視窗已修改設定。請先保留此視窗，重新開啟白板查看最新設定。'
        : '個人設定尚未儲存：無法確認存檔，請重試設定儲存。')
    }
  }
  async flush() {
    await this.queue
    if (this.failed || this.pending) throw new Error('設定檔尚未儲存，請先重試設定儲存。')
  }
  async retry() {
    await this.queue
    if (this.pending) await this.send()
    if (!this.failed) await this.save(this.desired)
  }
}
