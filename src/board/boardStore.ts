import type { AttachmentMetadata, SourceCard } from '../attachments/attachmentTypes'
import { assertSelectionOutputLimit, sliceTextSelection } from '../preview/previewTypes'

export type KeyPointKind = 'decision' | 'question' | 'todo' | 'proposal'

export type KeyPointCard = {
  id: string
  kind: KeyPointKind
  text: string
  sourceIds: string[]
  createdAt: string
}

export type SemanticCheckpoint = {
  id: string
  reason: 'key-point-card-created' | 'source-card-created'
  eventTime: string
  writeTime: string
}

export type TextSelection = {
  id: string
  sourceCardId: string
  start: number
  end: number
  selectedText: string
  createdAt: string
}

export type BoardState = {
  elements: KeyPointCard[]
  attachments: AttachmentMetadata[]
  sourceCards: SourceCard[]
  selections: TextSelection[]
  checkpoints: SemanticCheckpoint[]
}

const emptyState = (): BoardState => ({
  elements: [],
  attachments: [],
  sourceCards: [],
  selections: [],
  checkpoints: [],
})

type KeyPointInput = {
  text: string
  kind: KeyPointKind
  sourceIds: string[]
}

export class BoardStore {
  private readonly now: () => Date
  private state: BoardState
  private undoStack: KeyPointCard[] = []
  private focusIds: string[] = []
  private nextId = 1
  private createdKeyPointTransactions = new Set<string>()
  private importedAttachmentTransactions = new Set<string>()
  private createdTextSelectionTransactions = new Set<string>()

  constructor(now: () => Date = () => new Date(), initialState: BoardState = emptyState()) {
    this.now = now
    initialState.selections.forEach((selection) => assertSelectionOutputLimit(selection.selectedText))
    this.state = structuredClone(initialState)
  }

  getBoard(): BoardState {
    return structuredClone(this.state)
  }

  /** Remove a visible source, retaining bytes used by canvas objects/history. */
  removeSourceCard(id: string): () => void {
    if (!this.state.sourceCards.some(card => card.id === id)) throw new Error('source-card-not-found')
    const before = structuredClone(this.state)
    const removed = new Set([id, ...this.state.selections.filter(s => s.sourceCardId === id).map(s => s.id)])
    this.state.sourceCards = this.state.sourceCards.filter(card => card.id !== id)
    this.state.selections = this.state.selections.filter(s => s.sourceCardId !== id)
    this.state.elements = this.state.elements.map(e => ({...e, sourceIds:e.sourceIds.filter(source => !removed.has(source))}))
    return () => { this.state = before }
  }

  setFocus(sourceIds: string[]): void {
    this.focusIds = [...sourceIds]
  }

  getFocus(): string[] {
    return [...this.focusIds]
  }

  createKeyPointCard(input: KeyPointInput): KeyPointCard {
    const timestamp = this.now().toISOString()
    let id: string
    do {
      id = `card-${this.nextId++}`
    } while (
      this.state.elements.some((element) => element.id === id)
      || this.state.checkpoints.some((checkpoint) => checkpoint.id === `checkpoint-${id}`)
    )
    const card: KeyPointCard = { ...input, id, createdAt: timestamp }

    this.state.elements.push(card)
    this.state.checkpoints.push({
      id: `checkpoint-${id}`,
      reason: 'key-point-card-created',
      eventTime: timestamp,
      writeTime: timestamp,
    })
    this.undoStack.push(card)
    this.createdKeyPointTransactions.add(card.id)

    return structuredClone(card)
  }

  editKeyPoint(id: string, text: string) {
    const card = this.state.elements.find(item => item.id === id)
    if (!card || !text.trim()) throw new Error('invalid-key-point')
    const before = card.text
    card.text = text
    return () => { if (card.text === text) card.text = before }
  }

  rollbackKeyPointCard(cardId: string): void {
    if (!this.createdKeyPointTransactions.delete(cardId)) return

    this.state.elements = this.state.elements.filter((element) => element.id !== cardId)
    this.state.checkpoints = this.state.checkpoints.filter(
      (checkpoint) => checkpoint.id !== `checkpoint-${cardId}`,
    )
    this.undoStack = this.undoStack.filter((card) => card.id !== cardId)
  }

  addImportedAttachment(metadata: AttachmentMetadata, card: SourceCard): void {
    const checkpointId = `checkpoint-${card.id}`
    if (this.state.attachments.some((item) => item.id === metadata.id)) {
      throw new Error('duplicate-attachment-id')
    }
    if (this.state.sourceCards.some((item) => item.id === card.id)) {
      throw new Error('duplicate-source-card-id')
    }
    if (this.state.checkpoints.some((item) => item.id === checkpointId)) {
      throw new Error('duplicate-source-card-checkpoint-id')
    }

    const stagedMetadata = structuredClone(metadata)
    const stagedCard = structuredClone(card)
    const stagedCheckpoint = structuredClone<SemanticCheckpoint>({
      id: checkpointId,
      reason: 'source-card-created',
      eventTime: metadata.importedAt,
      writeTime: metadata.writtenAt,
    })

    this.state.attachments.push(stagedMetadata)
    this.state.sourceCards.push(stagedCard)
    this.state.checkpoints.push(stagedCheckpoint)
    this.importedAttachmentTransactions.add(`${metadata.id}\0${card.id}`)
  }

  rollbackImportedAttachment(attachmentId: string, sourceCardId: string): void {
    const transactionId = `${attachmentId}\0${sourceCardId}`
    if (!this.importedAttachmentTransactions.delete(transactionId)) return

    this.state.attachments = this.state.attachments.filter((item) => item.id !== attachmentId)
    this.state.sourceCards = this.state.sourceCards.filter((item) => item.id !== sourceCardId)
    this.state.checkpoints = this.state.checkpoints.filter(
      (item) => item.id !== `checkpoint-${sourceCardId}`,
    )
  }

  moveSourceCard(cardId: string, position: {x?: number; y?: number}): void {
    const card = this.state.sourceCards.find(item => item.id === cardId)
    if (!card) throw new Error('source-card-not-found')
    const next = {...card.position, ...position}
    if (![next.x, next.y].every(value => Number.isFinite(value) && Math.abs(value) <= 1e6)) throw new Error('invalid-source-position')
    card.position = next
  }

  /** A validated batch inverse may restore/remove cards, retaining all bytes,
   * metadata and provenance. References must be checked before this call. */
  applySourceCardInverse(cardIds: readonly string[], before: readonly SourceCard[]): void {
    const restored = new Map(before.map(card => [card.id, structuredClone(card)]))
    const removed = cardIds.filter(id => !restored.has(id))
    if (this.state.selections.some(s => removed.includes(s.sourceCardId)) ||
      this.state.elements.some(e => e.sourceIds.some(id => removed.includes(id)))) {
      throw new Error('source-card-inverse-conflict')
    }
    this.state.sourceCards = this.state.sourceCards.flatMap(card =>
      !cardIds.includes(card.id) ? [card] : restored.has(card.id) ? [restored.get(card.id)!] : [])
  }

  updateSourceCardPreview(cardId: string, preview: SourceCard['preview']): void {
    const card = this.state.sourceCards.find((item) => item.id === cardId)
    if (!card) throw new Error('source-card-not-found')
    card.preview = structuredClone(preview)
  }

  setSourceCardCollapsed(cardId: string, collapsed: boolean): void {
    const card = this.state.sourceCards.find((item) => item.id === cardId)
    if (!card) throw new Error('source-card-not-found')
    card.collapsed = collapsed
  }

  saveTextSelection(sourceCardId: string, text: string, start: number, end: number): TextSelection {
    const card = this.state.sourceCards.find((item) => item.id === sourceCardId)
    if (!card || card.preview.status !== 'ready') {
      throw new Error('source-card-preview-not-ready')
    }
    const selectedText = sliceTextSelection(text, { start, end })
    assertSelectionOutputLimit(selectedText)
    const selection: TextSelection = {
      id: `selection-${crypto.randomUUID()}`,
      sourceCardId,
      start,
      end,
      selectedText,
      createdAt: this.now().toISOString(),
    }
    this.state.selections.push(selection)
    this.createdTextSelectionTransactions.add(selection.id)
    return structuredClone(selection)
  }

  rollbackTextSelection(selectionId: string): void {
    if (!this.createdTextSelectionTransactions.delete(selectionId)) return
    this.state.selections = this.state.selections.filter((item) => item.id !== selectionId)
  }

  getSourceCard(id: string): SourceCard | null {
    const card = this.state.sourceCards.find((item) => item.id === id)
    return card ? structuredClone(card) : null
  }

  getAttachment(id: string): AttachmentMetadata | null {
    const attachment = this.state.attachments.find((item) => item.id === id)
    return attachment ? structuredClone(attachment) : null
  }

  getTextSelection(id: string): TextSelection | null {
    const selection = this.state.selections.find((item) => item.id === id)
    return selection ? structuredClone(selection) : null
  }

  undo(): void {
    const lastCreated = this.undoStack.pop()
    if (!lastCreated) return

    this.state.elements = this.state.elements.filter((element) => element.id !== lastCreated.id)
  }
}
