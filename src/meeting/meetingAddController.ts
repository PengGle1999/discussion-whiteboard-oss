/** A write receipt is historical evidence, not a claim that its objects are still unchanged. */
export type AddReceipt = Readonly<{
  operationId: string;
  status: 'prepared' | 'unknown' | 'saved' | 'applied-unsaved' | 'rejected';
  digest: string;
  eventTime: number;
  writtenTime: number;
  elementIds?: readonly string[];
  materialIds?: readonly string[];
  snapshotId?: string;
  reason?: string;
}>;
export interface AddLedger {
  read(): readonly AddReceipt[];
  write(records: readonly AddReceipt[]): void;
}
export type AddCommit = Readonly<{ status: 'applied'; elementIds: readonly string[]; materialIds: readonly string[] }>;
export type PreparedAddition = Readonly<{
  /** Called synchronously after the final guard; may await acknowledgement, never before mutation. */
  commit(): Promise<AddCommit>;
  /** Only pre-commit resources owned by this preparation may be compensated. */
  rollback(): Promise<void>;
}>;
export function createMemoryAddLedger(): AddLedger {
  let records: readonly AddReceipt[] = [];
  return { read: () => structuredClone(records), write: next => { records = structuredClone(next); } };
}

export function createMeetingAddController<T extends { operationId: string }>(options: Readonly<{
  ledger: AddLedger;
  authorize(): boolean;
  prepare(input: T): Promise<PreparedAddition>;
  validate(input: T): Promise<() => boolean>;
  save(): Promise<string>;
  now(): number;
  digest(input: T): Promise<string>;
  /** Must serialize the whole transaction, including ledger read, across workspace owners. */
  exclusive<R>(operation: () => Promise<R>): Promise<R>;
  maxRecords: number;
}>) {
  if (!Number.isSafeInteger(options.maxRecords) || options.maxRecords < 1 || options.maxRecords > 128) throw new Error('invalid-add-capacity');
  return {
    async execute(input: T): Promise<AddReceipt> {
      const eventTime = options.now();
      const reject = (reason: string, digest = ''): AddReceipt => ({ operationId: input.operationId,
        status: 'rejected', digest, eventTime, writtenTime: options.now(), reason });
      if (!options.authorize()) return reject('not-authorized');
      const digest = await options.digest(input);
      return options.exclusive(async () => {
        if (!options.authorize()) return reject('not-authorized', digest);
        let records: readonly AddReceipt[];
        try { records = options.ledger.read(); } catch { return reject('ledger-unavailable', digest); }
        const previous = records.find(record => record.operationId === input.operationId);
        if (previous) {
          if (previous.digest !== digest) return reject('operation-id-conflict', digest);
          return previous.status === 'prepared' ? { ...previous, status: 'unknown', reason: 'interrupted-operation' } : previous;
        }
        if (records.length >= options.maxRecords) return reject('ledger-capacity', digest);
        let prepared: PreparedAddition;
        try { prepared = await options.prepare(input); }
        catch { return reject('preparation-failed', digest); }
        let started = false;
        let receipt: AddReceipt = { operationId: input.operationId, digest, eventTime, writtenTime: options.now(), status: 'prepared' };
        const remember = (next: AddReceipt) => {
          options.ledger.write([...records, next]);
          receipt = next;
        };
        try {
          const valid = await options.validate(input);
          if (!options.authorize()) return reject('not-authorized', digest);
          if (!valid()) return reject('dependency-changed', digest);
          // Write-ahead receipt survives reload or a lost acknowledgement.
          remember(receipt);
          if (!options.authorize() || !valid()) {
            remember({ ...receipt, status: 'rejected', reason: 'commit-cancelled', writtenTime: options.now() });
            return receipt;
          }
          started = true;
          let applied: AddCommit;
          try { applied = await prepared.commit(); }
          catch {
            const unknown: AddReceipt = { ...receipt, status: 'unknown', reason: 'commit-unconfirmed', writtenTime: options.now() };
            try { remember(unknown); } catch { /* The prepared record already blocks a replay. */ }
            return unknown;
          }
          const appliedReceipt: AddReceipt = { ...receipt, ...applied, status: 'applied-unsaved', writtenTime: options.now() };
          // Persistence of the board and receipt are separate. Never undo an applied
          // scene just because acknowledgement/receipt storage failed.
          try { remember(appliedReceipt); }
          catch { return { ...appliedReceipt, status: 'unknown', reason: 'receipt-storage-failed' }; }
          try {
            const snapshotId = await options.save();
            remember({ ...appliedReceipt, status: 'saved', snapshotId, writtenTime: options.now() });
          } catch { return { ...appliedReceipt, reason: 'save-or-receipt-failed' }; }
          return receipt;
        } catch { return reject('validation-or-ledger-failed', digest); }
        finally {
          if (!started) {
            try { await prepared.rollback(); }
            catch { throw new Error('preparation-cleanup-failed'); }
          }
        }
      });
    },
  };
}
