import type { GenerationRepository } from '../board/generationTypes'
import { capturePointer } from '../board/generationRepository'
import type { CheckpointClient } from './checkpointClient'
import type { CheckpointCoordinator } from './checkpointCoordinator'
import { readVerifiedCheckpoint } from './checkpointCoordinator'

export type RestoreState = 'idle' | 'validating' | 'creating-safety' | 'staging' | 'activating' | 'reloading' | 'failed'
export interface RestoreRuntimePort {
  freezeAndDrain(): Promise<void>
  resume(): void
  quiesce(): Promise<void>
  reload(): void
}
export interface RestoreView { readonly state: RestoreState; readonly error: string | null }
export interface ReturnAvailability { readonly available: boolean; readonly error: string | null }
export function createRestoreCoordinator({ client, generations, checkpoints, runtime, confirm,
  randomUUID = crypto.randomUUID.bind(crypto) }: {
  client: CheckpointClient
  generations: GenerationRepository
  checkpoints: CheckpointCoordinator
  runtime: RestoreRuntimePort
  confirm: (checkpointId: string) => boolean | Promise<boolean>
  randomUUID?: () => string
}) {
  let view: RestoreView = { state:'idle', error:null }
  let busy = false
  const listeners = new Set<() => void>()
  function publish(state: RestoreState, error: string | null = null) {
    view = Object.freeze({state,error})
    for (const listener of listeners) { try { listener() } catch { /* observers cannot interrupt restore */ } }
  }
  async function resolveReturn() {
    const pointer = capturePointer(await generations.getActivePointer())
    const projectId = client.getProjectId()
    const target = pointer.returnTarget
    if (!target || target.projectId !== projectId) throw new Error('safety-return-unavailable')
    return { pointer, projectId, checkpointId:target.safetyCheckpointId }
  }
  async function run(requestedId: string | null): Promise<boolean> {
    if (busy) throw new Error('restore-busy')
    busy = true
    let frozen = false
    let quiescing = false
    let reloadAttempted = false
    try {
      const returning = requestedId === null
      const context = returning ? await resolveReturn() : {
        pointer:capturePointer(await generations.getActivePointer()),
        projectId:client.getProjectId(), checkpointId:requestedId,
      }
      if (!await confirm(context.checkpointId)) { publish('idle'); return false }
      publish('validating')
      const target = await readVerifiedCheckpoint(client, context.projectId, context.checkpointId)
      if (returning && (target.envelope.kind !== 'safety' || !target.envelope.locked)) {
        throw new Error('safety-return-unavailable')
      }
      frozen = true
      await runtime.freezeAndDrain()
      // A replaced App / other activation must not save or switch using a stale binding.
      const pointer = capturePointer(await generations.getActivePointer())
      if (pointer.revision !== context.pointer.revision || pointer.activeGenerationId !== context.pointer.activeGenerationId
        || client.getProjectId() !== context.projectId) throw new Error('restore-failed')
      publish('creating-safety')
      const safety = await checkpoints.createSafety()
      if (safety.projectId !== context.projectId || safety.kind !== 'safety' || safety.locked !== true
        || client.getProjectId() !== context.projectId) throw new Error('restore-failed')
      publish('staging')
      const generationId = randomUUID()
      await generations.stage({ generationId, sourceCheckpointId:context.checkpointId,
        workspace:target.envelope.workspace, attachments:target.attachments })
      await generations.verify(generationId)
      quiescing = true
      await runtime.quiesce()
      publish('activating')
      await generations.activate({ expectedRevision:context.pointer.revision, generationId,
        returnTarget:{projectId:context.projectId,safetyCheckpointId:safety.checkpointId} })
      publish('reloading')
      reloadAttempted = true
      runtime.reload()
      return true
    } catch (error) {
      const code = error instanceof Error && error.message === 'safety-return-unavailable'
        ? 'safety-return-unavailable' : 'restore-failed'
      if (quiescing && !reloadAttempted) {
        reloadAttempted = true
        try { runtime.reload() } catch { /* actual pointer remains the recovery source */ }
      } else if (frozen && !quiescing) {
        try { runtime.resume() } catch { /* reload rather than leave a disposed/frozen runtime usable */
          quiescing = true
          try { runtime.reload() } catch { /* report safe failure */ }
        }
      }
      publish('failed',code)
      throw new Error(code)
    } finally {
      // A quiesced runtime must never accept another operation before bootstrap.
      if (!quiescing) busy = false
    }
  }
  return Object.freeze({
    getState: (): RestoreView => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    restore: (checkpointId: string) => run(checkpointId),
    returnToSafety: () => run(null),
    getReturnAvailability: async (): Promise<ReturnAvailability> => {
      try {
        if (busy) return {available:false,error:'restore-busy'}
        const context = await resolveReturn()
        const {envelope} = await readVerifiedCheckpoint(client,context.projectId,context.checkpointId)
        const current = capturePointer(await generations.getActivePointer())
        if (busy || client.getProjectId() !== context.projectId || current.revision !== context.pointer.revision
          || envelope.kind !== 'safety' || !envelope.locked) {
          throw new Error('safety-return-unavailable')
        }
        return {available:true,error:null}
      } catch { return {available:false,error:'safety-return-unavailable'} }
    },
  })
}
