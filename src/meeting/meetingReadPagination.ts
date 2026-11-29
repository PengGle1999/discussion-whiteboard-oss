import { MEETING_READ_LIMITS, MeetingReadContractError } from "./meetingReadLimits";

export type MeetingReadPage<T> = Readonly<{
  items: readonly T[];
  nextCursor: string | null;
  hasMore: boolean;
}>;

export type MeetingReadTextPage = MeetingReadPage<string> & Readonly<{
  rangeUtf16: Readonly<{ start: number; end: number }>;
}>;

type CursorState = Readonly<{
  kind: "text" | "json";
  snapshotId: string;
  queryKey: string;
  offset: number;
  expiresAtMs: number;
}>;

const utf8Bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
const utf8StringBytes = (value: string) => new TextEncoder().encode(value).byteLength;

const contractError = (category: "protocol" | "limit", reason: string): never => {
  throw new MeetingReadContractError(category, reason);
};

const safeId = (value: unknown): string => {
  if (typeof value !== "string" || value.length === 0 || value.length > MEETING_READ_LIMITS.maxIdentifierUtf16Units || value.trim() !== value || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) {
    return contractError("protocol", "invalid-request");
  }
  return value;
};

const exactInput = (value: unknown, allowed: readonly string[], required: readonly string[]): Readonly<Record<string, unknown>> => {
  try {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return contractError("protocol", "invalid-request");
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return contractError("protocol", "invalid-request");
    const keys = Reflect.ownKeys(value);
    if (keys.some((key) => typeof key === "symbol" || !allowed.includes(key))) return contractError("protocol", "invalid-request");
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (required.some((key) => !Object.prototype.hasOwnProperty.call(descriptors, key))) return contractError("protocol", "invalid-request");
    const result: Record<string, unknown> = Object.create(null);
    for (const key of keys) {
      if (typeof key !== "string") return contractError("protocol", "invalid-request");
      const descriptor = descriptors[key];
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) return contractError("protocol", "invalid-request");
      result[key] = descriptor.value;
    }
    return result;
  } catch (error) {
    if (error instanceof MeetingReadContractError) throw error;
    return contractError("protocol", "invalid-request");
  }
};

const cloneJson = (root: unknown, maxSourceBytes: number): unknown => {
  const ancestors = new WeakSet<object>();
  let nodes = 0;
  let properties = 0;
  let sourceBytes = 0;
  const addSourceBytes = (bytes: number) => {
    sourceBytes += bytes;
    if (sourceBytes > maxSourceBytes) return contractError("limit", "limit-exceeded");
  };
  const addSerializedScalar = (value: string | number | boolean | null) => {
    const serialized = JSON.stringify(value);
    if (typeof serialized !== "string") return contractError("protocol", "invalid-request");
    addSourceBytes(utf8StringBytes(serialized));
  };
  const visit = (value: unknown, depth: number): unknown => {
    nodes += 1;
    if (nodes > MEETING_READ_LIMITS.maxTraversalNodes || depth > MEETING_READ_LIMITS.maxDepth) return contractError("limit", "limit-exceeded");
    if (value === null || typeof value === "boolean") {
      addSerializedScalar(value);
      return value;
    }
    if (typeof value === "string") {
      if (utf8StringBytes(value) > MEETING_READ_LIMITS.maxNonBinaryStringBytes) return contractError("limit", "limit-exceeded");
      addSerializedScalar(value);
      return value;
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return contractError("protocol", "invalid-request");
      addSerializedScalar(value);
      return value;
    }
    if (typeof value !== "object") return contractError("protocol", "invalid-request");
    try {
      if (ancestors.has(value)) return contractError("protocol", "invalid-request");
      ancestors.add(value);
      const isArray = Array.isArray(value);
      const prototype = Object.getPrototypeOf(value);
      if (isArray ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) return contractError("protocol", "invalid-request");
      const keys = Reflect.ownKeys(value);
      if (keys.some((key) => typeof key === "symbol")) return contractError("protocol", "invalid-request");
      const descriptors = Object.getOwnPropertyDescriptors(value);
      if (isArray) {
        const length = descriptors.length?.value;
        if (!Number.isSafeInteger(length) || length < 0 || length > MEETING_READ_LIMITS.maxElements) return contractError("limit", "limit-exceeded");
        if (keys.length !== length + 1 || keys.some((key) => {
          if (typeof key === "symbol") return true;
          if (key === "length") return false;
          const index = Number(key);
          return !Number.isSafeInteger(index) || index < 0 || index >= length || String(index) !== key;
        })) return contractError("protocol", "invalid-request");
        addSourceBytes(2);
        const output: unknown[] = [];
        for (let index = 0; index < length; index += 1) {
          if (index > 0) addSourceBytes(1);
          const descriptor = descriptors[String(index)];
          if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) return contractError("protocol", "invalid-request");
          output.push(visit(descriptor.value, depth + 1));
        }
        ancestors.delete(value);
        return Object.freeze(output);
      }
      properties += keys.length;
      if (properties > MEETING_READ_LIMITS.maxContainerProperties) return contractError("limit", "limit-exceeded");
      addSourceBytes(2);
      const output: Record<string, unknown> = Object.create(null);
      for (let index = 0; index < keys.length; index += 1) {
        const key = keys[index];
        if (typeof key !== "string") return contractError("protocol", "invalid-request");
        if (key.length > MEETING_READ_LIMITS.maxIdentifierUtf16Units) return contractError("limit", "limit-exceeded");
        if (index > 0) addSourceBytes(1);
        addSerializedScalar(key);
        addSourceBytes(1);
        const descriptor = descriptors[key];
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) return contractError("protocol", "invalid-request");
        output[key] = visit(descriptor.value, depth + 1);
      }
      ancestors.delete(value);
      return Object.freeze(output);
    } catch (error) {
      if (error instanceof MeetingReadContractError) throw error;
      return contractError("protocol", "invalid-request");
    }
  };
  const cloned = visit(root, 0);
  if (utf8Bytes(cloned) > maxSourceBytes) return contractError("limit", "limit-exceeded");
  return cloned;
};

const defaultCursorId = () => {
  if (!globalThis.crypto?.randomUUID) return contractError("protocol", "cursor-source-unavailable");
  return globalThis.crypto.randomUUID();
};

export const createMeetingReadPaginator = (options?: {
  createCursorId?: () => string;
  now?: () => number;
  maxCursors?: number;
  cursorTtlMs?: number;
  maxSourceBytes?: number;
}) => {
  const createCursorId = options?.createCursorId ?? defaultCursorId;
  const now = options?.now ?? Date.now;
  const maxCursors = options?.maxCursors ?? MEETING_READ_LIMITS.cursorsPerPaginator;
  const cursorTtlMs = options?.cursorTtlMs ?? MEETING_READ_LIMITS.snapshotTtlMs;
  const maxSourceBytes = options?.maxSourceBytes ?? MEETING_READ_LIMITS.maxSnapshotBytes;
  if (!Number.isSafeInteger(maxCursors) || maxCursors < 1 || maxCursors > MEETING_READ_LIMITS.cursorsPerPaginator) return contractError("protocol", "invalid-options");
  if (!Number.isSafeInteger(cursorTtlMs) || cursorTtlMs < 1 || cursorTtlMs > MEETING_READ_LIMITS.snapshotTtlMs) return contractError("protocol", "invalid-options");
  if (!Number.isSafeInteger(maxSourceBytes) || maxSourceBytes < 1 || maxSourceBytes > MEETING_READ_LIMITS.maxSnapshotBytes) return contractError("protocol", "invalid-options");
  const cursors = new Map<string, CursorState>();
  let disposed = false;
  let lastNow = Number.NEGATIVE_INFINITY;
  let sequence = 0;
  let nonce: string;
  try { nonce = safeId(createCursorId()); } catch (error) {
    if (error instanceof MeetingReadContractError) throw error;
    return contractError("protocol", "cursor-source-failed");
  }
  if (nonce.length > MEETING_READ_LIMITS.maxIdentifierUtf16Units - 32) return contractError("protocol", "cursor-source-too-long");

  const currentTime = (): number => {
    if (disposed) return contractError("protocol", "paginator-disposed");
    let value: number;
    try { value = now(); } catch { disposed = true; cursors.clear(); return contractError("protocol", "clock-failed"); }
    if (!Number.isSafeInteger(value) || value < 0 || value < lastNow) {
      disposed = true;
      cursors.clear();
      return contractError("protocol", "clock-failed");
    }
    lastNow = value;
    return value;
  };

  const purgeExpired = (time: number) => {
    for (const [id, state] of cursors) if (state.expiresAtMs <= time) cursors.delete(id);
  };

  const inspectCursor = (kind: CursorState["kind"], snapshotId: string, queryKey: string, cursor: unknown): Readonly<{ offset: number; cursorId: string | null }> => {
    if (cursor === undefined) return Object.freeze({ offset: 0, cursorId: null });
    const time = currentTime();
    purgeExpired(time);
    const cursorId = safeId(cursor);
    const state = cursors.get(cursorId);
    if (!state || state.kind !== kind || state.snapshotId !== snapshotId || state.queryKey !== queryKey) return contractError("protocol", "invalid-cursor");
    return Object.freeze({ offset: state.offset, cursorId });
  };

  const begin = (kind: CursorState["kind"], snapshotId: string, queryKey: string, cursor: unknown): number => {
    const inspected = inspectCursor(kind, snapshotId, queryKey, cursor);
    if (!inspected.cursorId) return inspected.offset;
    const cursorId = inspected.cursorId;
    cursors.delete(cursorId);
    return inspected.offset;
  };

  const nextId = (): string => {
    if (sequence >= Number.MAX_SAFE_INTEGER) return contractError("limit", "limit-exceeded");
    sequence += 1;
    return `mrc:${sequence}:${nonce}`;
  };

  const remember = (id: string, state: Omit<CursorState, "expiresAtMs">) => {
    const time = currentTime();
    purgeExpired(time);
    if (cursors.size >= maxCursors) return contractError("limit", "limit-exceeded");
    if (cursors.has(id)) return contractError("protocol", "duplicate-cursor");
    const expiresAtMs = time + cursorTtlMs;
    if (!Number.isSafeInteger(expiresAtMs)) {
      disposed = true;
      cursors.clear();
      return contractError("protocol", "clock-failed");
    }
    cursors.set(id, Object.freeze({ ...state, expiresAtMs }));
  };

  return Object.freeze({
    paginateText: (value: unknown): MeetingReadTextPage => {
      purgeExpired(currentTime());
      const input = exactInput(value, ["snapshotId", "queryKey", "text", "cursor"], ["snapshotId", "queryKey", "text"]);
      const snapshotId = safeId(input.snapshotId);
      const queryKey = safeId(input.queryKey);
      if (typeof input.text !== "string") return contractError("protocol", "invalid-request");
      const text = input.text;
      if (text.length > MEETING_READ_LIMITS.maxTextUtf16Units) return contractError("limit", "limit-exceeded");
      const start = begin("text", snapshotId, queryKey, input.cursor);
      if (start < 0 || start > text.length || (start > 0 && /[\uD800-\uDBFF]/u.test(text[start - 1]!) && /[\uDC00-\uDFFF]/u.test(text[start]!))) return contractError("protocol", "invalid-cursor");
      let end = start;
      let codePoints = 0;
      while (end < text.length && codePoints < MEETING_READ_LIMITS.textCodePointsPerPage) {
        const codePoint = text.codePointAt(end);
        if (codePoint === undefined) break;
        end += codePoint > 0xffff ? 2 : 1;
        codePoints += 1;
      }
      const hasMore = end < text.length;
      const cursorId = hasMore ? nextId() : null;
      const page = Object.freeze({
        items: Object.freeze([text.slice(start, end)]),
        nextCursor: cursorId,
        hasMore,
        rangeUtf16: Object.freeze({ start, end }),
      });
      if (utf8Bytes(page) > MEETING_READ_LIMITS.jsonBytesPerPage) return contractError("limit", "limit-exceeded");
      if (cursorId) remember(cursorId, { kind: "text", snapshotId, queryKey, offset: end });
      return page;
    },
    paginateJsonItems: <T>(value: unknown): MeetingReadPage<T> => {
      purgeExpired(currentTime());
      const input = exactInput(value, ["snapshotId", "queryKey", "items", "cursor"], ["snapshotId", "queryKey", "items"]);
      const snapshotId = safeId(input.snapshotId);
      const queryKey = safeId(input.queryKey);
      let source: unknown[];
      try {
        if (!Array.isArray(input.items)) return contractError("protocol", "invalid-request");
        const cloned = cloneJson(input.items, maxSourceBytes);
        if (!Array.isArray(cloned)) return contractError("protocol", "invalid-request");
        source = cloned;
      } catch (error) {
        if (error instanceof MeetingReadContractError) throw error;
        return contractError("protocol", "invalid-request");
      }
      const start = begin("json", snapshotId, queryKey, input.cursor);
      if (start < 0 || start > source.length) return contractError("protocol", "invalid-cursor");
      const candidate = start < source.length ? nextId() : null;
      const items: unknown[] = [];
      let end = start;
      while (end < source.length && items.length < MEETING_READ_LIMITS.objectsPerPage) {
        const trialItems = [...items, source[end]];
        const trialHasMore = end + 1 < source.length;
        const trial = { items: trialItems, nextCursor: trialHasMore ? candidate : null, hasMore: trialHasMore };
        if (utf8Bytes(trial) > MEETING_READ_LIMITS.jsonBytesPerPage) break;
        items.push(source[end]);
        end += 1;
      }
      if (end < source.length && items.length === 0) return contractError("limit", "limit-exceeded");
      const hasMore = end < source.length;
      const cursorId = hasMore ? candidate! : null;
      const page = Object.freeze({ items: Object.freeze(items) as readonly T[], nextCursor: cursorId, hasMore });
      if (cursorId) remember(cursorId, { kind: "json", snapshotId, queryKey, offset: end });
      return page;
    },
    paginateJsonSequence: <T>(value: unknown): MeetingReadPage<T> => {
      purgeExpired(currentTime());
      const input = exactInput(value, ["snapshotId", "queryKey", "length", "itemAt", "cursor", "maxPageBytes", "itemCost", "maxPageCost"], ["snapshotId", "queryKey", "length", "itemAt", "maxPageBytes"]);
      const snapshotId = safeId(input.snapshotId);
      const queryKey = safeId(input.queryKey);
      if (!Number.isSafeInteger(input.length) || (input.length as number) < 0) return contractError("protocol", "invalid-request");
      if (typeof input.itemAt !== "function") return contractError("protocol", "invalid-request");
      if (!Number.isSafeInteger(input.maxPageBytes) || (input.maxPageBytes as number) < 1 || (input.maxPageBytes as number) > MEETING_READ_LIMITS.jsonBytesPerPage) return contractError("protocol", "invalid-request");
      const length = input.length as number;
      const maxPageBytes = input.maxPageBytes as number;
      const itemAt = input.itemAt as (index: number) => unknown;
      const hasItemCost = Object.prototype.hasOwnProperty.call(input, "itemCost");
      const hasMaxPageCost = Object.prototype.hasOwnProperty.call(input, "maxPageCost");
      if (hasItemCost !== hasMaxPageCost) return contractError("protocol", "invalid-request");
      if (hasItemCost && typeof input.itemCost !== "function") return contractError("protocol", "invalid-request");
      if (hasMaxPageCost && (!Number.isSafeInteger(input.maxPageCost) || (input.maxPageCost as number) < 1)) return contractError("protocol", "invalid-request");
      const itemCost = hasItemCost ? input.itemCost as (item: unknown, index: number) => unknown : null;
      const maxPageCost = hasMaxPageCost ? input.maxPageCost as number : null;
      const inspected = inspectCursor("json", snapshotId, queryKey, input.cursor);
      if (inspected.offset < 0 || inspected.offset > length) return contractError("protocol", "invalid-cursor");
      const items: unknown[] = [];
      let end = inspected.offset;
      let pageCost = 0;
      const conservativeCursor = "x".repeat(MEETING_READ_LIMITS.maxIdentifierUtf16Units);
      try {
        while (end < length && items.length < MEETING_READ_LIMITS.objectsPerPage) {
          const candidate = cloneJson(itemAt(end), Math.min(maxSourceBytes, maxPageBytes));
          const costValue = itemCost ? itemCost(candidate, end) : 0;
          if (!Number.isSafeInteger(costValue) || (costValue as number) < 0) return contractError("protocol", "sequence-cost-failed");
          const candidateCost = costValue as number;
          if (pageCost > Number.MAX_SAFE_INTEGER - candidateCost) return contractError("limit", "limit-exceeded");
          if (maxPageCost !== null && pageCost + candidateCost > maxPageCost) break;
          const trialItems = [...items, candidate];
          const trialHasMore = end + 1 < length;
          const trial = { items: trialItems, nextCursor: trialHasMore ? conservativeCursor : null, hasMore: trialHasMore };
          if (utf8Bytes(trial) > maxPageBytes) break;
          items.push(candidate);
          pageCost += candidateCost;
          end += 1;
        }
      } catch (error) {
        if (error instanceof MeetingReadContractError) throw error;
        return contractError("protocol", "sequence-item-failed");
      }
      if (end < length && items.length === 0) return contractError("limit", "limit-exceeded");
      const hasMore = end < length;
      let cursorId: string | null = null;
      if (hasMore) {
        const time = currentTime();
        purgeExpired(time);
        if (inspected.cursorId) {
          const current = cursors.get(inspected.cursorId);
          if (!current || current.kind !== "json" || current.snapshotId !== snapshotId || current.queryKey !== queryKey || current.offset !== inspected.offset) return contractError("protocol", "invalid-cursor");
        }
        const occupied = cursors.size - (inspected.cursorId && cursors.has(inspected.cursorId) ? 1 : 0);
        if (occupied >= maxCursors) return contractError("limit", "limit-exceeded");
        const expiresAtMs = time + cursorTtlMs;
        if (!Number.isSafeInteger(expiresAtMs)) {
          disposed = true;
          cursors.clear();
          return contractError("protocol", "clock-failed");
        }
        cursorId = nextId();
        if (inspected.cursorId) cursors.delete(inspected.cursorId);
        cursors.set(cursorId, Object.freeze({ kind: "json", snapshotId, queryKey, offset: end, expiresAtMs }));
      } else if (inspected.cursorId) {
        cursors.delete(inspected.cursorId);
      }
      const page = Object.freeze({ items: Object.freeze(items) as readonly T[], nextCursor: cursorId, hasMore });
      if (utf8Bytes(page) > maxPageBytes) return contractError("limit", "limit-exceeded");
      return page;
    },
    releaseSnapshot: (value: unknown): number => {
      const snapshotId = safeId(value);
      let released = 0;
      for (const [id, state] of cursors) {
        if (state.snapshotId === snapshotId) {
          cursors.delete(id);
          released += 1;
        }
      }
      return released;
    },
    dispose: () => {
      disposed = true;
      cursors.clear();
    },
  });
};
