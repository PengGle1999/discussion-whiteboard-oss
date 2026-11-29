import type { BoardState } from './boardStore'

export const WORKSPACE_SCHEMA_VERSION = 1 as const
export const WORKSPACE_DB_NAME = 'discussion-whiteboard-workspace'
export const WORKSPACE_DB_VERSION = 1

export type WorkspaceSaveReason = 'autosave' | 'migration'
export type PersistedElementType =
  | 'rectangle'
  | 'diamond'
  | 'ellipse'
  | 'text'
  | 'line'
  | 'arrow'
  | 'freedraw'
  | 'image'
  | 'frame'

export type PersistedExcalidrawElement = Readonly<Record<string, unknown> & {
  id: string
  type: PersistedElementType
}>

export interface PersistedSceneAppState {
  readonly viewBackgroundColor: string
  readonly gridSize: number | null
  readonly gridStep: number
  readonly gridModeEnabled: boolean
  readonly zenModeEnabled: boolean
  readonly viewModeEnabled: boolean
  readonly scrollX: number
  readonly scrollY: number
  readonly zoom: { readonly value: number }
  readonly theme: 'light' | 'dark'
}

export interface PersistedSceneFile {
  readonly id: string
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
  readonly dataURL: string
  readonly created: number
  readonly lastRetrieved?: number
  readonly version?: number
}

export interface AttachmentSceneReference {
  readonly attachmentId: string
  readonly storageRef: string
  readonly size: number
  readonly mimeType: string
  readonly sha256: string
}

export interface PersistedScene {
  readonly elements: readonly PersistedExcalidrawElement[]
  readonly appState: PersistedSceneAppState
  readonly files: Readonly<Record<string, PersistedSceneFile>>
  readonly attachmentReferences: readonly AttachmentSceneReference[]
}

export interface WorkspaceSnapshotBody {
  readonly workspaceSchemaVersion: 1
  readonly boardStateVersion: 2
  readonly snapshotId: string
  readonly parentSnapshotId: string | null
  readonly sequence: number
  readonly reason: WorkspaceSaveReason
  readonly createdAt: string
  readonly savedAt: string
  readonly boardState: BoardState
  readonly scene: PersistedScene
}

export interface StoredWorkspaceSnapshot {
  readonly body: WorkspaceSnapshotBody
  readonly integrity: {
    readonly algorithm: 'SHA-256'
    readonly sha256: string
  }
}
