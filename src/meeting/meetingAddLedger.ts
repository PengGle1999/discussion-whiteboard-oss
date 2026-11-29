import type { AddLedger, AddReceipt } from './meetingAddController';

const MAX_BYTES = 256 * 1024;
const states = new Set(['prepared', 'unknown', 'saved', 'applied-unsaved', 'rejected']);
/** Separate bounded write-ahead receipts; no scene data, file bytes or credentials. */
export function createStoredAddLedger(storage: Pick<Storage, 'getItem' | 'setItem'>, scope: string): AddLedger {
  const key = `discussion-whiteboard:add-receipts:v1:${encodeURIComponent(scope)}`;
  const validate = (value: unknown): readonly AddReceipt[] => {
    if (!Array.isArray(value) || value.length > 128) throw new Error('add-ledger-invalid');
    const ids = new Set<string>();
    for (const item of value) {
      if (!item || typeof item !== 'object' || Array.isArray(item) ||
          Object.keys(item).some(k => !['operationId','status','digest','eventTime','writtenTime','elementIds','materialIds','snapshotId','reason'].includes(k)) ||
          typeof item.operationId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$(?![\s\S])/u.test(item.operationId) ||
          ids.has(item.operationId) || !states.has(item.status) || typeof item.digest !== 'string' || !/^[a-f0-9]{64}$(?![\s\S])/u.test(item.digest) ||
          !Number.isSafeInteger(item.eventTime) || item.eventTime < 0 || !Number.isSafeInteger(item.writtenTime) || item.writtenTime < item.eventTime) throw new Error('add-ledger-invalid');
      for (const field of ['elementIds','materialIds']) if (item[field] !== undefined && (!Array.isArray(item[field]) || item[field].length > 256 ||
        item[field].some((id: unknown) => typeof id !== 'string' || id.length === 0 || id.length > 256))) throw new Error('add-ledger-invalid');
      for (const field of ['snapshotId','reason']) if (item[field] !== undefined && (typeof item[field] !== 'string' || item[field].length > 256)) throw new Error('add-ledger-invalid');
      ids.add(item.operationId);
    }
    return value;
  };
  return {
    read() {
      const raw = storage.getItem(key);
      if (raw === null) return [];
      if (raw.length > MAX_BYTES || new TextEncoder().encode(raw).byteLength > MAX_BYTES) throw new Error('add-ledger-limit');
      return validate(JSON.parse(raw));
    },
    write(records) {
      validate(records);
      const raw = JSON.stringify(records);
      if (new TextEncoder().encode(raw).byteLength > MAX_BYTES) throw new Error('add-ledger-limit');
      storage.setItem(key, raw);
    },
  };
}

export async function digestAddition(input: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(input));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
}
