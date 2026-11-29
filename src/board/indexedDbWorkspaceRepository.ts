import type { WorkspaceRepository } from './workspaceRepository'
import {
  WORKSPACE_DB_NAME,
  WORKSPACE_DB_VERSION,
  type StoredWorkspaceSnapshot,
} from './workspaceTypes'

const STORE_NAME = 'workspace-snapshots'
const LATEST_KEY = 'latest'
const PREVIOUS_KNOWN_GOOD_KEY = 'previous-known-good'

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('indexeddb-request-failed'))
  })
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    let transactionError: DOMException | null = null
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => { transactionError = transaction.error }
    transaction.onabort = () => reject(
      transaction.error ?? transactionError ?? new Error('indexeddb-transaction-aborted'),
    )
  })
}

export class IndexedDbWorkspaceRepository implements WorkspaceRepository {
  private databasePromise: Promise<IDBDatabase> | null = null
  private commitQueue: Promise<void> = Promise.resolve()

  constructor(private readonly indexedDbFactory: IDBFactory = indexedDB) {}

  private database(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise
    const open = this.indexedDbFactory.open(WORKSPACE_DB_NAME, WORKSPACE_DB_VERSION)
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(STORE_NAME)) open.result.createObjectStore(STORE_NAME)
    }
    const databasePromise = requestResult(open)
    this.databasePromise = databasePromise
    void databasePromise.then(
      (database) => {
        database.onversionchange = () => {
          database.close()
          if (this.databasePromise === databasePromise) this.databasePromise = null
        }
      },
      () => {
        if (this.databasePromise === databasePromise) this.databasePromise = null
      },
    )
    return databasePromise
  }

  private async read(key: string): Promise<StoredWorkspaceSnapshot | null> {
    const transaction = (await this.database()).transaction(STORE_NAME, 'readonly')
    const value = await requestResult(transaction.objectStore(STORE_NAME).get(key))
    return (value as StoredWorkspaceSnapshot | undefined) ?? null
  }

  readLatest(): Promise<StoredWorkspaceSnapshot | null> {
    return this.read(LATEST_KEY)
  }

  readPreviousKnownGood(): Promise<StoredWorkspaceSnapshot | null> {
    return this.read(PREVIOUS_KNOWN_GOOD_KEY)
  }

  commit(snapshot: StoredWorkspaceSnapshot): Promise<void> {
    const operation = this.commitQueue.then(() => this.commitInTransaction(snapshot))
    this.commitQueue = operation.catch(() => undefined)
    return operation
  }

  private async commitInTransaction(snapshot: StoredWorkspaceSnapshot): Promise<void> {
    const transaction = (await this.database()).transaction(STORE_NAME, 'readwrite')
    const done = transactionDone(transaction)
    const store = transaction.objectStore(STORE_NAME)
    const current = await requestResult(store.get(LATEST_KEY)) as StoredWorkspaceSnapshot | undefined

    if (current !== undefined && snapshot.body.sequence <= current.body.sequence) {
      await done
      throw new Error('workspace-sequence-conflict')
    }

    try {
      if (current !== undefined) store.put(current, PREVIOUS_KNOWN_GOOD_KEY)
      store.put(snapshot, LATEST_KEY)
    } catch (error) {
      try {
        transaction.abort()
      } catch {
        // An already-terminal transaction still settles `done` through its registered handlers.
      }
      await done.catch(() => undefined)
      throw error
    }
    await done
  }
}
