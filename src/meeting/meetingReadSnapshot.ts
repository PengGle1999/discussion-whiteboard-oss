import { prepareWorkspaceSnapshot, type PersistedExcalidrawElement, type PersistedSceneFile, type WorkspaceDraft, type WorkspaceSnapshotBody } from "../board/workspaceCodec";
import type { BoardState } from "../board/boardStore";
import { MEETING_READ_LIMITS, type MeetingReadErrorCode } from "./meetingReadLimits";
import type { MeetingReader, MeetingReadTicket } from "./meetingReadSession";

export type MeetingReadOwnerMarker = Readonly<{
  workspaceId: string;
  generationId: string;
  ownerEpoch: string;
  grantEpoch: string;
}>;

export type MeetingElementBounds = Readonly<Record<string, readonly [number, number, number, number]>>;
export type MeetingReadSnapshotContent = Readonly<{
  boardState: BoardState;
  sceneElements: readonly PersistedExcalidrawElement[];
  sceneFiles: Readonly<Record<string, PersistedSceneFile>>;
  attachmentReferences: readonly Readonly<{ attachmentId: string; storageRef: string; size: number; mimeType: string; sha256: string }>[];
  renderState: Readonly<{ viewBackgroundColor: string; gridSize: number | null; gridStep: number; gridModeEnabled: boolean; zenModeEnabled: boolean; viewModeEnabled: boolean; theme: "light" | "dark" }>;
}>;
export type MeetingReadSnapshot = Readonly<{
  snapshotId: string;
  workspaceId: string;
  generationId: string;
  ownerEpoch: string;
  grantEpoch: string;
  capturedAtMs: number;
  expiresAtMs: number;
  contentDigest: string;
  logicalBytes: number;
  elementBounds: MeetingElementBounds;
  content: MeetingReadSnapshotContent;
}>;
export type MeetingReadCaptureResult = Readonly<{ ok: true; snapshot: MeetingReadSnapshot }> | Readonly<{ ok: false; error: MeetingReadErrorCode }>;
export type MeetingReadTransientResult<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: MeetingReadErrorCode }>;
export type MeetingReadSnapshotHandle = Readonly<{ snapshot: MeetingReadSnapshot }>;
export type MeetingReadSnapshotHandleResult = Readonly<{ ok: true; handle: MeetingReadSnapshotHandle }> | Readonly<{ ok: false; error: MeetingReadErrorCode }>;

type CaptureInput = Readonly<{
  workspaceId: string;
  actorId: string;
  marker: MeetingReadOwnerMarker;
  draft: Pick<WorkspaceDraft, "boardState" | "elements" | "appState" | "files">;
  elementBounds: MeetingElementBounds;
  busy?: boolean;
}>;

const failure = (error: MeetingReadErrorCode): MeetingReadCaptureResult => Object.freeze({ ok: false, error });
const encoder = new TextEncoder();
const validId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= MEETING_READ_LIMITS.maxIdentifierUtf16Units && value.trim() === value;
const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
};
const cloneBounds = (value: MeetingElementBounds): MeetingElementBounds | null => {
  try {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;
    const keys = Reflect.ownKeys(value);
    if (keys.some((key) => typeof key === "symbol")) return null;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const result: Record<string, readonly [number, number, number, number]> = Object.create(null);
    for (const key of keys) {
      if (typeof key !== "string" || !validId(key)) return null;
      const descriptor = descriptors[key];
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable || !Array.isArray(descriptor.value)) return null;
      const source = descriptor.value;
      const sourceKeys = Reflect.ownKeys(source);
      const sourceDescriptors = Object.getOwnPropertyDescriptors(source);
      if (Object.getPrototypeOf(source) !== Array.prototype || sourceKeys.length !== 5 || source.length !== 4 ||
        sourceKeys.some((sourceKey) => typeof sourceKey === "symbol" || !["0", "1", "2", "3", "length"].includes(sourceKey))) return null;
      const numbers = [0, 1, 2, 3].map((index) => {
        const item = sourceDescriptors[String(index)];
        if (!item || !("value" in item) || !item.enumerable) return Number.NaN;
        return typeof item.value === "number" && Number.isFinite(item.value) && Math.abs(item.value) <= Number.MAX_SAFE_INTEGER ? item.value : Number.NaN;
      });
      if (numbers.some((item: number) => !Number.isFinite(item)) || numbers[2]! < numbers[0]! || numbers[3]! < numbers[1]!) return null;
      result[key] = Object.freeze(numbers) as unknown as readonly [number, number, number, number];
    }
    return Object.freeze(result);
  } catch { return null; }
};
const markerEquals = (left: MeetingReadOwnerMarker, right: MeetingReadOwnerMarker) => left.workspaceId === right.workspaceId && left.generationId === right.generationId && left.ownerEpoch === right.ownerEpoch && left.grantEpoch === right.grantEpoch;
const permissionError = (reader: MeetingReader): MeetingReadErrorCode => {
  const permission = reader.permission().permission;
  if (permission === "paused") return "paused";
  if (permission === "expired") return "expired";
  if (permission === "revoked" || permission === "disposed" || permission === "invalid") return "revoked";
  return "needs-consent";
};
const sha256 = async (value: unknown): Promise<string> => {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(value)) as BufferSource);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
};
const contentProjection = (body: WorkspaceSnapshotBody): MeetingReadSnapshotContent => {
  const appState = body.scene.appState;
  return deepFreeze(structuredClone({
    boardState: body.boardState,
    sceneElements: body.scene.elements,
    sceneFiles: body.scene.files,
    attachmentReferences: body.scene.attachmentReferences,
    renderState: {
      viewBackgroundColor: appState.viewBackgroundColor,
      gridSize: appState.gridSize,
      gridStep: appState.gridStep,
      gridModeEnabled: appState.gridModeEnabled,
      zenModeEnabled: appState.zenModeEnabled,
      viewModeEnabled: appState.viewModeEnabled,
      theme: appState.theme,
    },
  })) as MeetingReadSnapshotContent;
};
const digestProjection = (content: MeetingReadSnapshotContent) => ({
  boardState: { ...content.boardState, attachments: content.boardState.attachments.map(({ storageRef: _storageRef, ...attachment }) => attachment) },
  sceneElements: content.sceneElements,
  sceneFiles: content.sceneFiles,
  attachmentReferences: content.attachmentReferences.map(({ storageRef: _storageRef, ...reference }) => reference),
  renderState: content.renderState,
});

export const createMeetingReadSnapshotStore = (options: Readonly<{
  reader: MeetingReader;
  now: () => number;
  createId: () => string;
  currentOwner: () => MeetingReadOwnerMarker;
  onReleaseSnapshot?: (snapshotId: string) => void;
  maxSnapshots?: number;
  snapshotTtlMs?: number;
  maxCacheBytes?: number;
}>) => {
  const maxSnapshots = options.maxSnapshots ?? MEETING_READ_LIMITS.snapshotsPerMeeting;
  const snapshotTtlMs = options.snapshotTtlMs ?? MEETING_READ_LIMITS.snapshotTtlMs;
  const maxCacheBytes = options.maxCacheBytes ?? MEETING_READ_LIMITS.readCacheBytes;
  if (!Number.isSafeInteger(maxSnapshots) || maxSnapshots < 1 || maxSnapshots > MEETING_READ_LIMITS.snapshotsPerMeeting || !Number.isSafeInteger(snapshotTtlMs) || snapshotTtlMs < 1 || snapshotTtlMs > MEETING_READ_LIMITS.snapshotTtlMs || !Number.isSafeInteger(maxCacheBytes) || maxCacheBytes < 1 || maxCacheBytes > MEETING_READ_LIMITS.readCacheBytes) throw new Error("invalid-meeting-read-snapshot-options");
  const now = options.now;
  const currentOwner = options.currentOwner;
  let nonce: string;
  try { nonce = options.createId(); } catch { throw new Error("invalid-meeting-read-snapshot-id-source"); }
  if (!validId(nonce) || nonce.length > MEETING_READ_LIMITS.maxIdentifierUtf16Units - 32) throw new Error("invalid-meeting-read-snapshot-id-source");
  const snapshots = new Map<string, MeetingReadSnapshot>();
  const readHandles = new WeakMap<object, { ticket: MeetingReadTicket; delivered: boolean }>();
  let logicalBytes = 0;
  let pendingRetainedCaptures = 0;
  let transientCapturePending = false;
  let reservedBytes = 0;
  let sequence = 0;
  let lastNow = Number.NEGATIVE_INFINITY;
  let disposed = false;
  const observeNow = (): number | null => {
    if (disposed) return null;
    let value: number;
    try { value = now(); } catch { value = Number.NaN; }
    if (!Number.isSafeInteger(value) || value < 0 || value < lastNow) { disposed = true; return null; }
    lastNow = value;
    return value;
  };
  const notifyRelease = (snapshotId: string) => { try { options.onReleaseSnapshot?.(snapshotId); } catch { /* cleanup is authoritative */ } };
  const remove = (snapshotId: string): boolean => {
    const snapshot = snapshots.get(snapshotId);
    if (!snapshot) return false;
    snapshots.delete(snapshotId);
    logicalBytes -= snapshot.logicalBytes;
    notifyRelease(snapshotId);
    return true;
  };
  const prune = (time: number) => { for (const snapshot of snapshots.values()) if (snapshot.expiresAtMs <= time) remove(snapshot.snapshotId); };
  const clear = () => { for (const snapshotId of [...snapshots.keys()]) remove(snapshotId); };
  const performCapture = async <T>(input: CaptureInput, retain: boolean, consume?: (snapshot: MeetingReadSnapshot) => Promise<T>): Promise<MeetingReadCaptureResult | MeetingReadTransientResult<T>> => {
    const workspaceId = input.workspaceId;
    const actorId = input.actorId;
    const capturedMarker = Object.freeze({
      workspaceId: input.marker.workspaceId,
      generationId: input.marker.generationId,
      ownerEpoch: input.marker.ownerEpoch,
      grantEpoch: input.marker.grantEpoch,
    });
    const capturedAtMs = observeNow();
    if (capturedAtMs === null) { clear(); return failure("revoked"); }
    prune(capturedAtMs);
    if (input.busy) return failure("busy");
    let liveMarker: MeetingReadOwnerMarker;
    try { liveMarker = currentOwner(); } catch { return failure("owner-changed"); }
    if (workspaceId !== capturedMarker.workspaceId || workspaceId !== liveMarker.workspaceId) return failure("wrong-workspace");
    if (!markerEquals(capturedMarker, liveMarker)) return failure("owner-changed");
    const ticket = options.reader.beginRead({ workspaceId, actorId });
    if (!ticket) return failure(permissionError(options.reader));
    if (retain ? snapshots.size + pendingRetainedCaptures >= maxSnapshots : transientCapturePending) return failure("limit-exceeded");
    const capturedBounds = cloneBounds(input.elementBounds);
    if (!capturedBounds) return failure("unsupported");
    if (sequence >= Number.MAX_SAFE_INTEGER) return failure("limit-exceeded");
    sequence += 1;
    const snapshotId = `mrs:${sequence}:${nonce}`;
    let prepared: ReturnType<typeof prepareWorkspaceSnapshot> | null = null;
    let reservationBytes = 0;
    try {
      prepared = prepareWorkspaceSnapshot({ ...input.draft, reason: "autosave", parentSnapshotId: null, sequence, now: new Date(capturedAtMs), snapshotId });
      if (logicalBytes + reservedBytes + prepared.canonicalByteLength > maxCacheBytes) return failure("limit-exceeded");
      if (retain) pendingRetainedCaptures += 1;
      else transientCapturePending = true;
      reservationBytes = prepared.canonicalByteLength;
      reservedBytes += reservationBytes;
      const visibleIds = prepared.body.scene.elements.filter((element) => !element.isDeleted).map((element) => element.id).sort();
      if (JSON.stringify(visibleIds) !== JSON.stringify(Object.keys(capturedBounds).sort())) return failure("unsupported");
      const content = contentProjection(prepared.body);
      const contentDigest = await sha256(digestProjection(content));
      const completedAtMs = observeNow();
      if (completedAtMs === null) { clear(); return failure("revoked"); }
      const expiresAtMs = capturedAtMs + snapshotTtlMs;
      if (!Number.isSafeInteger(expiresAtMs) || completedAtMs >= expiresAtMs) return failure("snapshot-expired");
      let completedMarker: MeetingReadOwnerMarker;
      try { completedMarker = currentOwner(); } catch { return failure("owner-changed"); }
      if (completedMarker.workspaceId !== capturedMarker.workspaceId || completedMarker.ownerEpoch !== capturedMarker.ownerEpoch) return failure("owner-changed");
      if (completedMarker.generationId !== capturedMarker.generationId) return failure("stale-generation");
      if (completedMarker.grantEpoch !== capturedMarker.grantEpoch) return failure("revoked");
      const snapshot = deepFreeze({ snapshotId, workspaceId, generationId: capturedMarker.generationId, ownerEpoch: capturedMarker.ownerEpoch, grantEpoch: capturedMarker.grantEpoch, capturedAtMs, expiresAtMs, contentDigest, logicalBytes: prepared.canonicalByteLength, elementBounds: capturedBounds, content }) as MeetingReadSnapshot;
      if (!retain) {
        if (!consume) return failure("unsupported");
        const value = await consume(snapshot);
        const deliveredAtMs = observeNow();
        if (deliveredAtMs === null) { clear(); return failure("revoked"); }
        if (deliveredAtMs >= expiresAtMs) return failure("snapshot-expired");
        let deliveredMarker: MeetingReadOwnerMarker;
        try { deliveredMarker = currentOwner(); } catch { return failure("owner-changed"); }
        if (deliveredMarker.workspaceId !== capturedMarker.workspaceId || deliveredMarker.ownerEpoch !== capturedMarker.ownerEpoch) return failure("owner-changed");
        if (deliveredMarker.generationId !== capturedMarker.generationId) return failure("stale-generation");
        if (deliveredMarker.grantEpoch !== capturedMarker.grantEpoch) return failure("revoked");
        if (!options.reader.authorizeDelivery(ticket)) return failure(permissionError(options.reader));
        return Object.freeze({ ok: true, value });
      }
      if (!options.reader.authorizeDelivery(ticket)) return failure(permissionError(options.reader));
      snapshots.set(snapshotId, snapshot); logicalBytes += prepared.canonicalByteLength;
      return Object.freeze({ ok: true, snapshot });
    } catch (error) {
      if (error instanceof Error && error.message === "workspace-too-large") return failure("limit-exceeded");
      return failure("unsupported");
    } finally {
      if (reservationBytes > 0) {
        if (retain) pendingRetainedCaptures -= 1;
        else transientCapturePending = false;
        reservedBytes -= reservationBytes;
      }
    }
  };
  const capture = (input: CaptureInput): Promise<MeetingReadCaptureResult> => performCapture(input, true) as Promise<MeetingReadCaptureResult>;
  const get = (snapshotId: string): MeetingReadSnapshot | null => {
    const time = observeNow();
    if (time === null) { clear(); return null; }
    prune(time);
    return snapshots.get(snapshotId) ?? null;
  };
  return Object.freeze({
    capture,
    withTransientSnapshot<T>(input: CaptureInput, consume: (snapshot: MeetingReadSnapshot) => Promise<T>): Promise<MeetingReadTransientResult<T>> {
      if (typeof consume !== "function") return Promise.resolve(Object.freeze({ ok: false as const, error: "unsupported" as const }));
      return performCapture(input, false, consume) as Promise<MeetingReadTransientResult<T>>;
    },
    get,
    beginReadResult(snapshotId: string, identity: Readonly<{ workspaceId: string; actorId: string }>): MeetingReadSnapshotHandleResult {
      const snapshot = get(snapshotId);
      if (!snapshot) return Object.freeze({ ok: false, error: "snapshot-expired" });
      if (snapshot.workspaceId !== identity.workspaceId) return Object.freeze({ ok: false, error: "wrong-workspace" });
      let marker: MeetingReadOwnerMarker;
      try { marker = currentOwner(); } catch { return Object.freeze({ ok: false, error: "owner-changed" }); }
      if (marker.workspaceId !== snapshot.workspaceId) return Object.freeze({ ok: false, error: "wrong-workspace" });
      if (marker.ownerEpoch !== snapshot.ownerEpoch) return Object.freeze({ ok: false, error: "owner-changed" });
      if (marker.generationId !== snapshot.generationId) return Object.freeze({ ok: false, error: "stale-generation" });
      if (marker.grantEpoch !== snapshot.grantEpoch) return Object.freeze({ ok: false, error: "revoked" });
      const ticket = options.reader.beginRead(identity);
      if (!ticket) return Object.freeze({ ok: false, error: permissionError(options.reader) });
      const handle = Object.freeze({ snapshot });
      readHandles.set(handle, { ticket, delivered: false });
      return Object.freeze({ ok: true, handle });
    },
    beginRead(snapshotId: string, identity: Readonly<{ workspaceId: string; actorId: string }>): MeetingReadSnapshotHandle | null {
      const result = this.beginReadResult(snapshotId, identity);
      return result.ok ? result.handle : null;
    },
    authorizeDelivery(handle: MeetingReadSnapshotHandle): boolean {
      const record = readHandles.get(handle);
      if (!record || record.delivered) return false;
      record.delivered = true;
      const snapshot = get(handle.snapshot.snapshotId);
      if (snapshot !== handle.snapshot) return false;
      let marker: MeetingReadOwnerMarker;
      try { marker = currentOwner(); } catch { return false; }
      if (!markerEquals(marker, { workspaceId: snapshot.workspaceId, generationId: snapshot.generationId, ownerEpoch: snapshot.ownerEpoch, grantEpoch: snapshot.grantEpoch })) return false;
      return options.reader.authorizeDelivery(record.ticket);
    },
    release(snapshotId: string): boolean { return remove(snapshotId); },
    dispose(): void { if (!disposed) disposed = true; clear(); },
  });
};

const textSummary = (snapshotId: string, element: PersistedExcalidrawElement) => {
  if (element.type !== "text" || typeof element.text !== "string") return undefined;
  const codePoints = Array.from(element.text).length;
  if (codePoints <= MEETING_READ_LIMITS.textCodePointsPerPage) return Object.freeze({ kind: "inline", complete: true, value: element.text });
  return Object.freeze({ kind: "chunked", complete: false, totalUtf16Units: element.text.length, totalCodePoints: codePoints, chunk: Object.freeze({ tool: "board_read_objects", input: Object.freeze({ snapshotId, elementIds: Object.freeze([element.id]) }) }) });
};
export const createMeetingReadWireOverview = (snapshot: MeetingReadSnapshot) => {
  const objects = snapshot.content.sceneElements.filter((element) => !element.isDeleted).map((element) => Object.freeze({ id: element.id, type: element.type, bounds: snapshot.elementBounds[element.id], ...(element.type === "text" ? { text: textSummary(snapshot.snapshotId, element) } : {}) }));
  const allBounds = Object.values(snapshot.elementBounds);
  const boardBounds = allBounds.length === 0 ? null : Object.freeze({ x: Math.min(...allBounds.map((bounds) => bounds[0])), y: Math.min(...allBounds.map((bounds) => bounds[1])), width: Math.max(...allBounds.map((bounds) => bounds[2])) - Math.min(...allBounds.map((bounds) => bounds[0])), height: Math.max(...allBounds.map((bounds) => bounds[3])) - Math.min(...allBounds.map((bounds) => bounds[1])) });
  return deepFreeze({
    snapshotId: snapshot.snapshotId,
    expiresAtMs: snapshot.expiresAtMs,
    contentDigest: snapshot.contentDigest,
    counts: { objects: objects.length, sourceCards: snapshot.content.boardState.sourceCards.length, assets: snapshot.content.boardState.attachments.length },
    boardBounds,
    objects,
    assets: snapshot.content.boardState.attachments.map(({ storageRef: _storageRef, ...attachment }) => attachment),
    sourceCards: snapshot.content.boardState.sourceCards.map((card) => ({ id: card.id, attachmentId: card.attachmentId, collapsed: card.collapsed, preview: card.preview })),
  });
};
