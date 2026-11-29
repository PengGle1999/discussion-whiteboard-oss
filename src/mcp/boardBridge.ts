import { BoardStore, type KeyPointCard, type KeyPointKind } from '../board/boardStore'

type CreateKeyPointInput = {
  kind: KeyPointKind
  text: string
}

export class BoardBridge {
  constructor(private readonly store: BoardStore) {}

  getCurrentFocus(): string[] {
    return this.store.getFocus()
  }

  createKeyPointCard(input: CreateKeyPointInput): KeyPointCard {
    return this.store.createKeyPointCard({
      ...input,
      sourceIds: this.store.getFocus(),
    })
  }
}
