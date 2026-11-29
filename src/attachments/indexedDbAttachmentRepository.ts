import type { AttachmentRepository } from './attachmentRepository'

const DB_NAME = 'discussion-whiteboard'
const DB_VERSION = 1
const STORE_NAME = 'attachments'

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

function isConstraintError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'ConstraintError'
}

export class IndexedDbAttachmentRepository implements AttachmentRepository {
  private databasePromise: Promise<IDBDatabase> | null = null

  constructor(private readonly indexedDbFactory: IDBFactory = indexedDB) {}

  private database(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise
    const open = this.indexedDbFactory.open(DB_NAME, DB_VERSION)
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

  async put(id: string, blob: Blob): Promise<void> {
    const transaction = (await this.database()).transaction(STORE_NAME, 'readwrite')
    const done = transactionDone(transaction)
    transaction.objectStore(STORE_NAME).put(blob, id)
    await done
  }

  async putIfAbsent(id: string, blob: Blob): Promise<boolean> {
    const transaction = (await this.database()).transaction(STORE_NAME, 'readwrite')
    const done = transactionDone(transaction)
    const request = requestResult(transaction.objectStore(STORE_NAME).add(blob, id))
    const [requestOutcome, transactionOutcome] = await Promise.allSettled([request, done])

    if (requestOutcome.status === 'fulfilled' && transactionOutcome.status === 'fulfilled') {
      return true
    }
    const requestError = requestOutcome.status === 'rejected' ? requestOutcome.reason : null
    const transactionError = transactionOutcome.status === 'rejected' ? transactionOutcome.reason : null
    if (isConstraintError(requestError) || isConstraintError(transactionError)) return false
    throw requestError ?? transactionError
  }

  async get(id: string): Promise<Blob | null> {
    const transaction = (await this.database()).transaction(STORE_NAME, 'readonly')
    const value = await requestResult(transaction.objectStore(STORE_NAME).get(id)) as Blob | undefined
    return value ?? null
  }

  async has(id: string): Promise<boolean> {
    const transaction = (await this.database()).transaction(STORE_NAME, 'readonly')
    return (await requestResult(transaction.objectStore(STORE_NAME).count(id))) === 1
  }

  async delete(id: string): Promise<void> {
    const transaction = (await this.database()).transaction(STORE_NAME, 'readwrite')
    const done = transactionDone(transaction)
    transaction.objectStore(STORE_NAME).delete(id)
    await done
  }
}
