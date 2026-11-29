import type { MeetingProfileIdentity, MeetingProfileProvider } from "./meetingProfile";
import type { MeetingResumeStore } from "./meetingResumeStore";
import type { MeetingReconnectIntentStore } from "./meetingResumeStore";
import type { MeetingAdditionFence } from "./meetingAdditionFence";

export function meetingEntryErrorMessage(code?: string): string | null {
  switch (code) {
    case 'locator-expired': return '授權入口已過期（入口有效 10 分鐘）。請回到原 Codex 對話取得新入口；重新整理或重試不會延長期限。';
    case 'locator-invalid': return '授權入口已失效或不存在。請回到原 Codex 對話取得新入口；此舊入口無法重試。';
    case 'bridge-unavailable': return '無法連線至協作服務。請確認服務已啟動，並回到原 Codex 對話取得新入口。';
    default: return null;
  }
}

export const MEETING_BROWSER_PROTOCOL = "meeting-browser-v1";

const MAX_CHANNEL_BODY_BYTES = 8 * 1024 * 1024;
const MAX_STRUCTURED_BYTES = 256 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IDENTIFIER_LENGTH = 256;
const MAX_JSON_DEPTH = 64;
const MAX_JSON_NODES = 400_000;

const utf8 = new TextEncoder();

export class MeetingClientContractError extends Error {
  readonly code: "invalid-bootstrap" | "invalid-envelope" | "limit-exceeded";

  constructor(code: MeetingClientContractError["code"]) {
    super(code);
    this.name = "MeetingClientContractError";
    this.code = code;
  }
}

export type MeetingClientBootstrap = Readonly<{
  bridgeOrigin: string;
  locatorId?: string;
  meetingId?: string;
  workspaceId: string;
  pageInstanceId: string;
  generationId: string;
}>;

export type MeetingChannelOutcome = Readonly<{
  kind: "success" | "error";
  text?: string;
  structuredContent?: unknown;
  metadata?: unknown;
  image?: Readonly<{ mimeType: "image/png"; base64: string }>;
}>;

export type MeetingChannelEnvelope =
  | Readonly<{ type: "poll" | "heartbeat"; meetingId: string; workspaceId: string }>
  | Readonly<{ type: "cancel-ack"; meetingId: string; workspaceId: string; dispatchId: string }>
  | Readonly<{
    type: "result";
    meetingId: string;
    workspaceId: string;
    dispatchId: string;
    outcome: MeetingChannelOutcome;
  }>;

export type SerializedMeetingChannelEnvelope = Readonly<{
  body: string;
  wireBytes: number;
  structuredBytes: number;
}>;

const identifier = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_IDENTIFIER_LENGTH &&
  value.trim() === value && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);

const exactDataRecord = (
  value: unknown,
  allowed: readonly string[],
  required: readonly string[],
): Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new MeetingClientContractError("invalid-envelope");
  }
  let keys: readonly PropertyKey[];
  let descriptors: PropertyDescriptorMap;
  try {
    keys = Reflect.ownKeys(value);
    descriptors = Object.getOwnPropertyDescriptors(value);
  } catch {
    throw new MeetingClientContractError("invalid-envelope");
  }
  if (keys.some((key) => typeof key !== "string" || !allowed.includes(key))) {
    throw new MeetingClientContractError("invalid-envelope");
  }
  if (required.some((key) => !Object.hasOwn(descriptors, key))) {
    throw new MeetingClientContractError("invalid-envelope");
  }
  const output: Record<string, unknown> = Object.create(null);
  for (const key of keys as string[]) {
    const descriptor = descriptors[key];
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
      throw new MeetingClientContractError("invalid-envelope");
    }
    output[key] = descriptor.value;
  }
  return output;
};

const byteLength = (value: string) => utf8.encode(value).byteLength;

const cloneJson = (value: unknown, byteBudget: number): unknown => {
  let conservativeBytes = 0;
  let nodes = 0;
  const add = (amount: number) => {
    conservativeBytes += amount;
    if (!Number.isSafeInteger(conservativeBytes) || conservativeBytes > byteBudget) {
      throw new MeetingClientContractError("limit-exceeded");
    }
  };
  const visit = (current: unknown, depth: number): unknown => {
    nodes += 1;
    if (nodes > MAX_JSON_NODES || depth > MAX_JSON_DEPTH) {
      throw new MeetingClientContractError("limit-exceeded");
    }
    if (current === null) { add(4); return null; }
    if (typeof current === "boolean") { add(current ? 4 : 5); return current; }
    if (typeof current === "number") {
      if (!Number.isFinite(current) || Math.abs(current) > Number.MAX_SAFE_INTEGER) {
        throw new MeetingClientContractError("invalid-envelope");
      }
      const encoded = JSON.stringify(current);
      add(byteLength(encoded));
      return current;
    }
    if (typeof current === "string") {
      if (current.length > byteBudget) throw new MeetingClientContractError("limit-exceeded");
      const encoded = JSON.stringify(current);
      add(byteLength(encoded));
      return current;
    }
    if (typeof current !== "object") throw new MeetingClientContractError("invalid-envelope");

    let keys: readonly PropertyKey[];
    let descriptors: PropertyDescriptorMap;
    try {
      keys = Reflect.ownKeys(current);
      descriptors = Object.getOwnPropertyDescriptors(current);
    } catch {
      throw new MeetingClientContractError("invalid-envelope");
    }
    if (Array.isArray(current)) {
      const lengthDescriptor = descriptors.length;
      const length = lengthDescriptor && "value" in lengthDescriptor ? lengthDescriptor.value : null;
      if (!Number.isSafeInteger(length) || length < 0) {
        throw new MeetingClientContractError("invalid-envelope");
      }
      if (length > MAX_JSON_NODES) throw new MeetingClientContractError("limit-exceeded");
      if (keys.length !== length + 1) throw new MeetingClientContractError("invalid-envelope");
      add(2 + Math.max(0, length - 1));
      const output: unknown[] = [];
      for (let index = 0; index < length; index += 1) {
        const descriptor = descriptors[String(index)];
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
          throw new MeetingClientContractError("invalid-envelope");
        }
        output.push(visit(descriptor.value, depth + 1));
      }
      return Object.freeze(output);
    }
    let prototype: object | null;
    try { prototype = Object.getPrototypeOf(current); }
    catch { throw new MeetingClientContractError("invalid-envelope"); }
    if (prototype !== Object.prototype && prototype !== null) {
      throw new MeetingClientContractError("invalid-envelope");
    }
    if (keys.some((key) => typeof key !== "string")) {
      throw new MeetingClientContractError("invalid-envelope");
    }
    add(2 + Math.max(0, keys.length - 1));
    const output: Record<string, unknown> = Object.create(null);
    for (const key of keys as string[]) {
      const descriptor = descriptors[key];
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
        throw new MeetingClientContractError("invalid-envelope");
      }
      add(byteLength(JSON.stringify(key)) + 1);
      output[key] = visit(descriptor.value, depth + 1);
    }
    return Object.freeze(output);
  };
  const cloned = visit(value, 0);
  const encoded = JSON.stringify(cloned);
  if (byteLength(encoded) > byteBudget) throw new MeetingClientContractError("limit-exceeded");
  return cloned;
};

export const validateMeetingClientBootstrap = (value: unknown): MeetingClientBootstrap => {
  let record: Record<string, unknown>;
  try {
    record = exactDataRecord(value, ["bridgeOrigin", "locatorId", "meetingId", "workspaceId", "pageInstanceId", "generationId"],
      ["bridgeOrigin", "workspaceId", "pageInstanceId", "generationId"]);
  } catch {
    throw new MeetingClientContractError("invalid-bootstrap");
  }
  const hasLocator = Object.hasOwn(record, "locatorId");
  const hasMeeting = Object.hasOwn(record, "meetingId");
  if (hasLocator === hasMeeting || (hasLocator && !identifier(record.locatorId)) || (hasMeeting && !identifier(record.meetingId)) ||
      ![record.workspaceId, record.pageInstanceId, record.generationId].every(identifier) ||
      typeof record.bridgeOrigin !== "string") {
    throw new MeetingClientContractError("invalid-bootstrap");
  }
  let bridge: URL;
  try { bridge = new URL(record.bridgeOrigin); }
  catch { throw new MeetingClientContractError("invalid-bootstrap"); }
  if (bridge.protocol !== "http:" || bridge.hostname !== "127.0.0.1" || !bridge.port ||
      bridge.username || bridge.password || bridge.pathname !== "/" || bridge.search || bridge.hash ||
      bridge.origin !== record.bridgeOrigin) {
    throw new MeetingClientContractError("invalid-bootstrap");
  }
  return Object.freeze({
    bridgeOrigin: bridge.origin,
    ...(hasLocator ? { locatorId: record.locatorId as string } : { meetingId: record.meetingId as string }),
    workspaceId: record.workspaceId as string,
    pageInstanceId: record.pageInstanceId as string,
    generationId: record.generationId as string,
  });
};

const decodedBase64Bytes = (value: string): number => {
  if (value.length === 0 || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(value)) {
    throw new MeetingClientContractError("invalid-envelope");
  }
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  return value.length / 4 * 3 - padding;
};

const cloneOutcome = (value: unknown): MeetingChannelOutcome => {
  const record = exactDataRecord(value, ["kind", "text", "structuredContent", "metadata", "image"], ["kind"]);
  if (record.kind !== "success" && record.kind !== "error") {
    throw new MeetingClientContractError("invalid-envelope");
  }
  const output: Record<string, unknown> = { kind: record.kind };
  if (Object.hasOwn(record, "text")) {
    if (typeof record.text !== "string") throw new MeetingClientContractError("invalid-envelope");
    output.text = record.text;
  }
  if (Object.hasOwn(record, "structuredContent")) output.structuredContent = cloneJson(record.structuredContent, MAX_STRUCTURED_BYTES);
  if (Object.hasOwn(record, "metadata")) output.metadata = cloneJson(record.metadata, MAX_STRUCTURED_BYTES);
  if (Object.hasOwn(record, "image")) {
    const image = exactDataRecord(record.image, ["mimeType", "base64"], ["mimeType", "base64"]);
    if (image.mimeType !== "image/png" || typeof image.base64 !== "string" ||
        !image.base64.startsWith("iVBORw0KGgo")) {
      throw new MeetingClientContractError("invalid-envelope");
    }
    if (decodedBase64Bytes(image.base64) > MAX_IMAGE_BYTES) throw new MeetingClientContractError("limit-exceeded");
    output.image = Object.freeze({ mimeType: "image/png", base64: image.base64 });
  }
  const nonImage = Object.freeze(Object.fromEntries(Object.entries(output).filter(([key]) => key !== "image")));
  if (byteLength(JSON.stringify(nonImage)) > MAX_STRUCTURED_BYTES) {
    throw new MeetingClientContractError("limit-exceeded");
  }
  return Object.freeze(output) as MeetingChannelOutcome;
};

export const serializeMeetingChannelEnvelope = (value: unknown): SerializedMeetingChannelEnvelope => {
  const base = exactDataRecord(value, ["type", "meetingId", "workspaceId", "dispatchId", "outcome"],
    ["type", "meetingId", "workspaceId"]);
  if (!identifier(base.meetingId) || !identifier(base.workspaceId)) {
    throw new MeetingClientContractError("invalid-envelope");
  }
  let envelope: MeetingChannelEnvelope;
  let structuredBytes = 0;
  if (base.type === "poll" || base.type === "heartbeat") {
    if (Reflect.ownKeys(base).length !== 3) throw new MeetingClientContractError("invalid-envelope");
    envelope = Object.freeze({ type: base.type, meetingId: base.meetingId, workspaceId: base.workspaceId });
  } else if (base.type === "cancel-ack") {
    if (Reflect.ownKeys(base).length !== 4 || !identifier(base.dispatchId)) {
      throw new MeetingClientContractError("invalid-envelope");
    }
    envelope = Object.freeze({ type: "cancel-ack", meetingId: base.meetingId, workspaceId: base.workspaceId,
      dispatchId: base.dispatchId });
  } else if (base.type === "result") {
    if (Reflect.ownKeys(base).length !== 5 || !identifier(base.dispatchId)) {
      throw new MeetingClientContractError("invalid-envelope");
    }
    const outcome = cloneOutcome(base.outcome);
    const { image: _image, ...nonImage } = outcome;
    structuredBytes = byteLength(JSON.stringify(nonImage));
    envelope = Object.freeze({ type: "result", meetingId: base.meetingId, workspaceId: base.workspaceId,
      dispatchId: base.dispatchId, outcome });
  } else {
    throw new MeetingClientContractError("invalid-envelope");
  }
  const body = JSON.stringify(envelope);
  const wireBytes = byteLength(body);
  if (wireBytes > MAX_CHANNEL_BODY_BYTES) throw new MeetingClientContractError("limit-exceeded");
  return Object.freeze({ body, wireBytes, structuredBytes });
};

import type { MeetingConnectionAdapter, MeetingConnectionState, MeetingReadHostEndpoint } from "./meetingReadHost";

type ScheduleHandle = ReturnType<typeof setTimeout>;

export type MeetingBrowserClientState = Readonly<{
  status: "disconnected" | "awaiting-consent" | "connecting" | "active" | "paused" | "standby" | "revoked" | "expired" | "needs-pairing" | "error";
  connection: "disconnected" | "connected";
  remoteAckPending: boolean;
  error?: string;
}>;

export type MeetingProofRequest = Readonly<{
  purpose: "grant" | "attach";
  locatorId: string;
  workspaceId: string;
  pageInstanceId: string;
  generationId: string;
  challenge?: string;
}>;

export type MeetingBrowserClient = Readonly<{
  getState(): MeetingBrowserClientState;
  subscribe(listener: () => void): () => void;
  requestGrant(input: Readonly<{ ttlMs: number }>): Promise<MeetingConnectionAdapter | null>;
  cancelPendingGrant?(): Promise<void>;
  resumeStoredGrant?(): Promise<MeetingConnectionAdapter | null>;
  activateStandby?(): Promise<MeetingConnectionAdapter | null>;
  notifyWriteConsent?(permission: 'addition' | 'modification', enabled: boolean): Promise<void>;
  requestReview?(): Promise<void>;
  getAdapter(): MeetingConnectionAdapter | null;
  dispose(): void;
}>;

type GrantAttempt = Readonly<{
  grantRequestId: string;
  cancelCapability: string;
  remoteStarted: boolean;
}>;

type ProfileProof = Readonly<{ profileId: string; challengeId: string; signature: string }>;
type ProfileChallenge = Readonly<{
  purpose: string; challengeId: string; signingPayload: string; expiresAt: number;
  attemptsRemaining: number; profileFingerprint: string;
}>;

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

type ActiveGrant = Readonly<{
  meetingId: string;
  workspaceId: string;
  actorId: string;
  grantExpiresAt: number;
  ownerCredential: string;
  resumeTicket: string;
  hostControlCapability: string;
  grantEpoch: number;
  leaseEpoch: number;
  nextHeartbeatInMs: number;
  permission: "active" | "paused";
}>;

type ActiveDispatch = {
  readonly dispatchId: string;
  readonly meetingId: string;
  readonly workspaceId: string;
  readonly ownerCredential: string;
  cancelled: boolean;
};

const RECONNECT_DELAYS_MS = Object.freeze([1_000, 2_000, 4_000, 8_000, 15_000] as const);
const RECONNECT_WINDOW_MS = 60_000;

const finiteSafeNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;

const positiveSafeInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

const parseChallenge = (value: unknown) => {
  const record = exactDataRecord(value,
    ["status", "meetingId", "workspaceId", "actorId", "grantExpiresAt", "challenge", "challengeExpiresAt", "hostControlCapability", "profileChallenge"],
    ["status", "meetingId", "workspaceId", "actorId", "grantExpiresAt", "challenge", "challengeExpiresAt", "hostControlCapability"]);
  if (record.status !== "challenge" || !identifier(record.meetingId) || !identifier(record.workspaceId) ||
      !identifier(record.actorId) || !finiteSafeNumber(record.grantExpiresAt) || !identifier(record.challenge) || !finiteSafeNumber(record.challengeExpiresAt) ||
      !identifier(record.hostControlCapability)) throw new MeetingClientContractError("invalid-envelope");
  return Object.freeze({ status: "challenge" as const, meetingId: record.meetingId, workspaceId: record.workspaceId,
    actorId: record.actorId, grantExpiresAt: record.grantExpiresAt,
    challenge: record.challenge, challengeExpiresAt: record.challengeExpiresAt,
    hostControlCapability: record.hostControlCapability,
    ...(Object.hasOwn(record, "profileChallenge") ? { profileChallenge: record.profileChallenge } : {}) });
};

const parseProfileChallenge = (value: unknown, purpose: string): ProfileChallenge => {
  const record = exactDataRecord(value,
    ["status", "purpose", "challengeId", "signingPayload", "expiresAt", "attemptsRemaining", "profileFingerprint"],
    ["status", "purpose", "challengeId", "signingPayload", "expiresAt", "attemptsRemaining", "profileFingerprint"]);
  if (record.status !== "challenge" || record.purpose !== purpose || !identifier(record.challengeId) ||
      !identifier(record.profileFingerprint) || typeof record.signingPayload !== "string" || record.signingPayload.length > 8_192 ||
      !finiteSafeNumber(record.expiresAt) || !positiveSafeInteger(record.attemptsRemaining)) {
    throw new MeetingClientContractError("invalid-envelope");
  }
  return Object.freeze({ purpose, challengeId: record.challengeId, signingPayload: record.signingPayload,
    expiresAt: record.expiresAt, attemptsRemaining: record.attemptsRemaining, profileFingerprint: record.profileFingerprint });
};

const parseActive = (value: unknown): ActiveGrant => {
  const record = exactDataRecord(value,
    ["status", "meetingId", "workspaceId", "ownerCredential", "resumeTicket", "leaseEpoch", "grantEpoch",
      "nextHeartbeatInMs", "actorId", "grantExpiresAt", "hostControlCapability", "permission"],
    ["status", "meetingId", "workspaceId", "ownerCredential", "resumeTicket", "leaseEpoch", "grantEpoch",
      "nextHeartbeatInMs", "actorId", "grantExpiresAt", "hostControlCapability", "permission"]);
  const activeStatus = record.status === "active" && record.permission === "active";
  const pausedStatus = record.status === "attached" && record.permission === "paused";
  if ((!activeStatus && !pausedStatus) || !identifier(record.meetingId) || !identifier(record.workspaceId) ||
      !identifier(record.ownerCredential) || !identifier(record.resumeTicket) || !identifier(record.actorId) ||
      !positiveSafeInteger(record.leaseEpoch) || !positiveSafeInteger(record.grantEpoch) ||
      !positiveSafeInteger(record.nextHeartbeatInMs) || !finiteSafeNumber(record.grantExpiresAt) ||
      !identifier(record.hostControlCapability)) {
    throw new MeetingClientContractError("invalid-envelope");
  }
  return Object.freeze({
    meetingId: record.meetingId,
    workspaceId: record.workspaceId,
    ownerCredential: record.ownerCredential,
    resumeTicket: record.resumeTicket,
    actorId: record.actorId,
    leaseEpoch: record.leaseEpoch,
    grantEpoch: record.grantEpoch,
    nextHeartbeatInMs: record.nextHeartbeatInMs,
    grantExpiresAt: record.grantExpiresAt,
    hostControlCapability: record.hostControlCapability,
    permission: pausedStatus ? "paused" : "active",
  });
};

const parseStandby = (value: unknown) => {
  const record = exactDataRecord(value, ["status", "standbyId", "standbyActivationTicket", "standbyExpiresAt"],
    ["status", "standbyId", "standbyActivationTicket", "standbyExpiresAt"]);
  if (record.status !== "standby" || !identifier(record.standbyId) || !identifier(record.standbyActivationTicket) ||
      !finiteSafeNumber(record.standbyExpiresAt)) throw new MeetingClientContractError("invalid-envelope");
  return Object.freeze({ standbyId: record.standbyId, standbyActivationTicket: record.standbyActivationTicket,
    standbyExpiresAt: record.standbyExpiresAt });
};

const bytesToBase64 = (bytes: Uint8Array): string => {
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new MeetingClientContractError("limit-exceeded");
  let binary = "";
  for (let offset = 0; offset < bytes.byteLength; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.byteLength, offset + 0x8000)));
  }
  return btoa(binary);
};

const hostValueToOutcome = (value: unknown, addition = false): MeetingChannelOutcome => {
  const record = exactDataRecord(value, ["status", "snapshotId", "value", "error"], ["status"]);
  if (record.status === "error") {
    if (!identifier(record.error) || Reflect.ownKeys(record).some((key) => key !== "status" && key !== "error")) {
      throw new MeetingClientContractError("invalid-envelope");
    }
    return Object.freeze({ kind: "error", text: record.error });
  }
  if (record.status === 'success' && addition && Object.hasOwn(record,'value') && !Object.hasOwn(record,'error') && !Object.hasOwn(record,'snapshotId')) {
    return Object.freeze({kind:'success',structuredContent:Object.freeze({status:'success',value:record.value})});
  }
  if (record.status !== "success" || !identifier(record.snapshotId) || !Object.hasOwn(record, "value") || Object.hasOwn(record, "error")) {
    throw new MeetingClientContractError("invalid-envelope");
  }
  let structuredContent: unknown = record;
  let image: MeetingChannelOutcome["image"];
  if (typeof record.value === "object" && record.value !== null && !Array.isArray(record.value)) {
    let valueDescriptors: PropertyDescriptorMap;
    try { valueDescriptors = Object.getOwnPropertyDescriptors(record.value); }
    catch { throw new MeetingClientContractError("invalid-envelope"); }
    const png = valueDescriptors.pngBytes;
    if (png && "value" in png) {
      if (!(png.value instanceof Uint8Array)) throw new MeetingClientContractError("invalid-envelope");
      const projected: Record<string, unknown> = Object.create(null);
      for (const key of Reflect.ownKeys(record.value)) {
        if (typeof key !== "string") throw new MeetingClientContractError("invalid-envelope");
        const descriptor = valueDescriptors[key];
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new MeetingClientContractError("invalid-envelope");
        if (key !== "pngBytes") projected[key] = descriptor.value;
      }
      structuredContent = Object.freeze({ status: "success", snapshotId: record.snapshotId, value: Object.freeze(projected) });
      image = Object.freeze({ mimeType: "image/png", base64: bytesToBase64(png.value) });
    }
  }
  return Object.freeze({ kind: "success", structuredContent, ...(image ? { image } : {}) });
};

export const createMeetingBrowserClient = (options: Readonly<{
  bootstrap: unknown;
  fetch: FetchLike;
  now: () => number;
  proofProvider?: (request: MeetingProofRequest) => string | Promise<string>;
  profileProvider?: MeetingProfileProvider;
  resumeStore?: MeetingResumeStore;
  reconnectIntentStore?: MeetingReconnectIntentStore;
  additionFence?: MeetingAdditionFence;
  schedule?: (callback: () => void, delayMs: number) => ScheduleHandle;
  cancelSchedule?: (handle: ScheduleHandle) => void;
  createGrantAttempt?: () => Readonly<{ grantRequestId: string; cancelCapability: string }>;
  createReconnectIntentId?: () => string;
}>): MeetingBrowserClient => {
  const bootstrap = validateMeetingClientBootstrap(options.bootstrap);
  if (typeof options.fetch !== "function" || typeof options.now !== "function") throw new TypeError("meeting-client-dependency-invalid");
  const fetchImpl = options.fetch;
  const now = options.now;
  const schedule = options.schedule ?? ((callback, delayMs) => setTimeout(callback, delayMs));
  const cancelSchedule = options.cancelSchedule ?? ((handle) => clearTimeout(handle));
  const listeners = new Set<() => void>();
  let state: MeetingBrowserClientState = Object.freeze({ status: "awaiting-consent", connection: "disconnected", remoteAckPending: false });
  let active: ActiveGrant | null = null;
  let adapter: MeetingConnectionAdapter | null = null;
  let host: MeetingReadHostEndpoint | null = null;
  let disposed = false;
  let operationEpoch = 0;
  let adapterGeneration = 0;
  let transportEpoch = 0;
  let additionOwnerToken: string | null = null;
  let heartbeatTimer: ScheduleHandle | null = null;
  let idleTimer: ScheduleHandle | null = null;
  let lastContactAt = -Infinity;
  let grantPhase: "idle" | "proof" | "grant-post" | "attach" | "cancelling" = "idle";
  let pendingGrantAttempt: GrantAttempt | null = null;
  let grantCancellation: Promise<void> | null = null;
  let authorityOperation: "idle" | "resume" | "activate-standby" = "idle";
  let standby: Readonly<{ meetingId: string; workspaceId: string; grantExpiresAt?: number;
    standbyId: string; standbyActivationTicket: string; standbyExpiresAt: number;
    profile: MeetingProfileIdentity; actorId: string }> | null = null;
  let reconnectTimer: ScheduleHandle | null = null;
  let reconnectStartedAt: number | null = null;
  let reconnectAttempt = 0;
  let localGrantConfirmed = false;
  let writeConsentCapability: string | null = null;
  let writeConsents: Partial<Record<'addition' | 'modification', { enabled: boolean; revision: number }>> = {};
  const transportControllers = new Set<AbortController>();
  const cleanupControllers = new Set<AbortController>();
  const dispatches = new Map<string, ActiveDispatch>();

  const notify = () => { for (const listener of [...listeners]) { try { listener(); } catch { /* observers cannot mutate client */ } } };
  const setState = (next: MeetingBrowserClientState) => { state = Object.freeze(next); notify(); };
  const cancelTimer = (value: ScheduleHandle | null) => { if (value !== null) cancelSchedule(value); };
  const markDispatchesCancelled = () => { for (const dispatch of dispatches.values()) dispatch.cancelled = true; };
  const stopTransport = () => {
    transportEpoch += 1;
    cancelTimer(heartbeatTimer); heartbeatTimer = null;
    cancelTimer(idleTimer); idleTimer = null;
    for (const controller of transportControllers) controller.abort();
    transportControllers.clear();
    markDispatchesCancelled();
  };
  const stopReconnect = () => {
    cancelTimer(reconnectTimer); reconnectTimer = null;
    reconnectStartedAt = null; reconnectAttempt = 0;
  };
  const readNow = () => {
    let value: number;
    try { value = now(); } catch { throw new MeetingClientContractError("invalid-envelope"); }
    if (!finiteSafeNumber(value)) throw new MeetingClientContractError("invalid-envelope");
    return value;
  };
  const beforeDeadline = async <T>(operation: () => Promise<T>, deadline?: number): Promise<T> => {
    if (deadline === undefined) return operation();
    const remaining = deadline - readNow();
    if (!(remaining > 0)) throw new Error("meeting-reconnect-deadline");
    let timer: ScheduleHandle | null = null;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = schedule(() => reject(new Error("meeting-reconnect-deadline")), remaining);
    });
    try {
      const value = await Promise.race([operation(), timeout]);
      if (!(deadline - readNow() > 0)) throw new Error("meeting-reconnect-deadline");
      return value;
    } finally { cancelTimer(timer); }
  };
  const endpoint = (path: string) => `${bootstrap.bridgeOrigin}${path}`;
  const reconnectIntentFor = (meetingId: string) => {
    const intent = options.reconnectIntentStore?.read({ meetingId, workspaceId: bootstrap.workspaceId }) ?? null;
    if (!intent) return null;
    return intent.meetingId === meetingId && intent.workspaceId === bootstrap.workspaceId ? intent.intent : null;
  };
  const createReconnectIntent = (grant: ActiveGrant, intent: "pause" | "revoke") => {
    const intentId = options.createReconnectIntentId?.() ?? globalThis.crypto?.randomUUID?.();
    if (!identifier(intentId)) throw new Error("meeting-reconnect-intent-id-unavailable");
    return Object.freeze({ meetingId: grant.meetingId, workspaceId: grant.workspaceId, intent, intentId });
  };

  const readBoundedJson = async (response: Response): Promise<unknown> => {
    const declared = response.headers.get("Content-Length");
    if (declared !== null && (!/^\d+$/u.test(declared) || Number(declared) > MAX_CHANNEL_BODY_BYTES)) {
      throw new MeetingClientContractError("limit-exceeded");
    }
    if (!response.body) throw new MeetingClientContractError("invalid-envelope");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        total += part.value.byteLength;
        if (total > MAX_CHANNEL_BODY_BYTES) {
          await reader.cancel();
          throw new MeetingClientContractError("limit-exceeded");
        }
        chunks.push(part.value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { throw new MeetingClientContractError("invalid-envelope"); }
    try { return JSON.parse(text); }
    catch { throw new MeetingClientContractError("invalid-envelope"); }
  };

  const fetchJson = async (path: string, init: RequestInit, timeoutMs: number): Promise<unknown> => {
    const controller = new AbortController();
    const timeout = schedule(() => controller.abort(), timeoutMs);
    transportControllers.add(controller);
    try {
      let response: Response;
      try { response = await fetchImpl(endpoint(path), { ...init, redirect: "error", signal: controller.signal }); }
      catch (error) {
        if (path === '/v1/meeting/profile/enroll/challenge' || path === '/v1/meeting/profile/enroll/complete' ||
            (path === '/v1/meeting/profile/challenge' && state.status === 'connecting') || path === '/v1/meeting/control/grant') {
          throw new Error('bridge-unavailable');
        }
        throw error;
      }
      if (!response.ok) throw new Error("meeting-bridge-request-failed");
      const value = await readBoundedJson(response);
      if (value && typeof value === 'object' && 'status' in value && value.status === 'denied'
          && 'reason' in value && (value.reason === 'locator-expired' || value.reason === 'locator-invalid')) throw new Error(value.reason);
      return value;
    } finally {
      cancelSchedule(timeout);
      transportControllers.delete(controller);
    }
  };

  const post = async (path: string, body: unknown, credential?: string, timeoutMs = 15_000): Promise<unknown> => {
    const send = () => fetchJson(path, {
      method: "POST",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: {
        "Content-Type": "application/json",
        ...(credential ? { Authorization: `Meeting ${credential}` } : {}),
      },
      body: JSON.stringify(body),
    }, timeoutMs);
    const changesAuthority = ["/v1/meeting/control/grant", "/v1/meeting/attach", "/v1/meeting/resume",
      "/v1/meeting/reopen", "/v1/meeting/reattach", "/v1/meeting/control/activate-standby",
      "/v1/meeting/control/pause", "/v1/meeting/control/resume-grant", "/v1/meeting/control/revoke"].includes(path);
    if (changesAuthority && options.additionFence) {
      const result = await options.additionFence.transition(send);
      additionOwnerToken = result.token;
      return result.value;
    }
    // Legacy read-only clients have no addition fence and can never authorize board_add.
    return send();
  };

  const validateSigningPayload = (challenge: ProfileChallenge, expected: Readonly<{
    purpose: string; profileId?: string; actorId?: string; context: Readonly<Record<string, unknown>>;
  }>): string => {
    let payload: unknown;
    try { payload = JSON.parse(challenge.signingPayload); }
    catch { throw new MeetingClientContractError("invalid-envelope"); }
    if (!Array.isArray(payload) || payload.length !== 12 || payload[0] !== "discussion-whiteboard-profile-proof-v1" ||
        payload[1] !== expected.purpose || payload[2] !== challenge.challengeId || !identifier(payload[3]) ||
        payload[4] !== "http://localhost:4173" || !identifier(payload[5]) ||
        (expected.actorId !== undefined && payload[5] !== expected.actorId) || payload[6] !== bootstrap.workspaceId ||
        payload[7] !== bootstrap.pageInstanceId || payload[8] !== bootstrap.generationId ||
        (expected.profileId !== undefined && payload[9] !== expected.profileId) || payload[10] !== challenge.expiresAt ||
        JSON.stringify(payload[11]) !== JSON.stringify(expected.context)) throw new MeetingClientContractError("invalid-envelope");
    const current = readNow();
    if (challenge.expiresAt <= current || challenge.expiresAt > current + 60_000) throw new MeetingClientContractError("invalid-envelope");
    return payload[5];
  };

  const signProfileChallenge = async (provider: MeetingProfileProvider, profile: MeetingProfileIdentity,
    challengeValue: unknown, purpose: string, context: Readonly<Record<string, unknown>>, actorId?: string): Promise<Readonly<{
      profileProof: ProfileProof; actorId: string;
    }>> => {
    const challenge = parseProfileChallenge(challengeValue, purpose);
    if (challenge.profileFingerprint !== profile.profileFingerprint || challenge.expiresAt <= readNow()) {
      throw new MeetingClientContractError("invalid-envelope");
    }
    const verifiedActorId = validateSigningPayload(challenge, { purpose, profileId: profile.profileId, actorId, context });
    const signature = await provider.sign(challenge.signingPayload);
    if (!identifier(signature)) throw new MeetingClientContractError("invalid-envelope");
    return Object.freeze({ actorId: verifiedActorId, profileProof: Object.freeze({
      profileId: profile.profileId, challengeId: challenge.challengeId, signature,
    }) });
  };

  const loadProfile = async (deadline?: number) => {
    const provider = options.profileProvider;
    if (!provider) throw new Error("meeting-profile-unavailable");
    const profile = await beforeDeadline(() => provider.loadProfile(), deadline);
    if (!profile || profile.stableWorkspaceId !== bootstrap.workspaceId) {
      throw new Error(profile ? "meeting-profile-workspace-mismatch" : "meeting-profile-missing");
    }
    return Object.freeze({ provider, profile });
  };

  const profileProofFor = async (purpose: "resume" | "reattach" | "reopen" | "activate-standby",
    context: Readonly<Record<string, unknown>>, expectedActorId?: string, timeoutMs = 15_000, deadline?: number) => {
    const { provider, profile } = await loadProfile(deadline);
    const challengeTimeoutMs = deadline === undefined ? timeoutMs : Math.min(timeoutMs, deadline - readNow());
    if (!(challengeTimeoutMs > 0)) throw new Error("meeting-reconnect-deadline");
    const challenge = await beforeDeadline(() => post("/v1/meeting/profile/challenge", {
      purpose, profileId: profile.profileId, stableWorkspaceId: bootstrap.workspaceId,
      pageInstanceId: bootstrap.pageInstanceId, generationId: bootstrap.generationId, context,
    }, undefined, challengeTimeoutMs), deadline);
    const signed = await beforeDeadline(() => signProfileChallenge(provider, profile, challenge, purpose, context, expectedActorId), deadline);
    return Object.freeze({ ...signed, profile });
  };

  const getOrEnrollProfile = async (provider: MeetingProfileProvider): Promise<Readonly<{
    profile: MeetingProfileIdentity; actorId: string;
  }>> => {
    if (!bootstrap.locatorId) throw new Error("meeting-locator-unavailable");
    const existing = await provider.loadProfile();
    if (existing && existing.stableWorkspaceId !== bootstrap.workspaceId) throw new Error("meeting-profile-workspace-mismatch");
    const key = await provider.createProfileKey();
    const challenge = parseProfileChallenge(await post("/v1/meeting/profile/enroll/challenge", {
      locatorId: bootstrap.locatorId, stableWorkspaceId: bootstrap.workspaceId,
      pageInstanceId: bootstrap.pageInstanceId, generationId: bootstrap.generationId, publicKeyJwk: key.publicKeyJwk,
    }), "enroll");
    if (challenge.expiresAt <= readNow()) throw new MeetingClientContractError("invalid-envelope");
    const actorId = validateSigningPayload(challenge, { purpose: "enroll", context: { locatorId: bootstrap.locatorId } });
    const signature = await provider.sign(challenge.signingPayload);
    const paired = exactDataRecord(await post("/v1/meeting/profile/enroll/complete", {
      challengeId: challenge.challengeId, profileFingerprint: challenge.profileFingerprint, signature,
      consent: { action: "pair-and-authorize", scope: "whole-board" },
    }), ["status", "profileId", "profileFingerprint", "stableWorkspaceId", "locatorId", "actorId"],
    ["status", "profileId", "profileFingerprint", "stableWorkspaceId", "locatorId", "actorId"]);
    if (paired.status !== "paired" || !identifier(paired.profileId) || paired.profileFingerprint !== challenge.profileFingerprint ||
        paired.stableWorkspaceId !== bootstrap.workspaceId || paired.locatorId !== bootstrap.locatorId || paired.actorId !== actorId) {
      throw new MeetingClientContractError("invalid-envelope");
    }
    const identity = Object.freeze({ profileId: paired.profileId, profileFingerprint: challenge.profileFingerprint,
      stableWorkspaceId: bootstrap.workspaceId, publicKeyJwk: key.publicKeyJwk });
    await provider.persistProfile(identity);
    return Object.freeze({ profile: identity, actorId });
  };

  const parseControl = (value: unknown, expected: "paused" | "active" | "revoked") => {
    const record = exactDataRecord(value, ["status", "grantEpoch"], ["status", "grantEpoch"]);
    if (record.status !== expected || !positiveSafeInteger(record.grantEpoch)) {
      throw new MeetingClientContractError("invalid-envelope");
    }
    return Object.freeze({ status: expected, grantEpoch: record.grantEpoch });
  };

  const channel = async (envelope: MeetingChannelEnvelope, epoch: number, timeoutMs?: number): Promise<unknown> => {
    if (!active || epoch !== transportEpoch || disposed) throw new Error("meeting-client-inactive");
    const encoded = serializeMeetingChannelEnvelope(envelope);
    return fetchJson("/v1/meeting/channel", {
        method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json", Authorization: `Meeting ${active.ownerCredential}` },
        body: encoded.body,
      }, timeoutMs ?? (envelope.type === "poll" ? 30_000 : 15_000));
  };

  const disconnect = () => {
    if (disposed) return;
    stopTransport();
    const status = state.status === "paused" || state.status === "revoked" || state.status === "expired"
      ? state.status : "disconnected";
    setState(Object.freeze({ status, connection: "disconnected", remoteAckPending: state.remoteAckPending,
      ...(state.error ? { error: state.error } : {}) }));
    if ((status === "disconnected" || status === "paused") && active && host && localGrantConfirmed) scheduleReconnect();
  };

  function scheduleReconnect() {
    if (!active || disposed || (state.status !== "disconnected" && state.status !== "paused") ||
        state.connection !== "disconnected" || reconnectTimer !== null || !options.profileProvider) return;
    const current = readNow();
    if (current >= active.grantExpiresAt) {
      active = null; adapter = null; adapterGeneration += 1; host = null; options.resumeStore?.clear(); stopReconnect();
      setState(Object.freeze({ status: "expired", connection: "disconnected", remoteAckPending: false }));
      return;
    }
    if (reconnectStartedAt === null) reconnectStartedAt = current;
    if (current - reconnectStartedAt >= RECONNECT_WINDOW_MS) return;
    const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
    if (current + delay > active.grantExpiresAt || current + delay - reconnectStartedAt > RECONNECT_WINDOW_MS) return;
    const epoch = operationEpoch;
    reconnectTimer = schedule(() => {
      reconnectTimer = null;
      if (disposed || epoch !== operationEpoch || !active ||
          (state.status !== "disconnected" && state.status !== "paused") || state.connection !== "disconnected") return;
      const grant = active;
      void (async () => {
        try {
          const deadline = Math.min(grant.grantExpiresAt, reconnectStartedAt! + RECONNECT_WINDOW_MS);
          const remaining = () => deadline - readNow();
          if (!(remaining() > 0)) throw new Error("meeting-reconnect-deadline");
          const context = Object.freeze({ meetingId: grant.meetingId, leaseEpoch: grant.leaseEpoch });
          const signed = await profileProofFor("reattach", context, grant.actorId, Math.min(15_000, remaining()), deadline);
          if (!(remaining() > 0)) throw new Error("meeting-reconnect-deadline");
          if (disposed || epoch !== operationEpoch || active !== grant ||
              (state.status !== "disconnected" && state.status !== "paused") || state.connection !== "disconnected") return;
          const value = await beforeDeadline(() => post("/v1/meeting/reattach", {
            meetingId: grant.meetingId, workspaceId: grant.workspaceId,
            pageInstanceId: bootstrap.pageInstanceId, generationId: bootstrap.generationId,
            leaseEpoch: grant.leaseEpoch, ownerCredential: grant.ownerCredential,
            hostControlCapability: grant.hostControlCapability, profileProof: signed.profileProof,
          }, undefined, Math.min(15_000, remaining())), deadline);
          if (!(remaining() > 0)) throw new Error("meeting-reconnect-deadline");
          if (disposed || epoch !== operationEpoch || active !== grant ||
              (state.status !== "disconnected" && state.status !== "paused") || state.connection !== "disconnected") return;
          const pendingIntent = reconnectIntentFor(grant.meetingId);
          if (pendingIntent) {
            stopReconnect();
            setState(Object.freeze({ status: pendingIntent === "revoke" ? "revoked" : "paused",
              connection: "disconnected", remoteAckPending: true }));
            return;
          }
          let reattached: ActiveGrant;
          try { reattached = parseActive(value); }
          catch {
            stopReconnect();
            setState(Object.freeze({ status: "error", connection: "disconnected", remoteAckPending: false,
              error: "meeting-reattach-denied" }));
            return;
          }
          if (reattached.meetingId !== grant.meetingId || reattached.workspaceId !== grant.workspaceId ||
              reattached.actorId !== grant.actorId || reattached.grantExpiresAt !== grant.grantExpiresAt ||
              reattached.grantExpiresAt <= readNow()) throw new MeetingClientContractError("invalid-envelope");
          host?.invalidateForReconnect();
          active = reattached;
          options.resumeStore?.write({ meetingId: reattached.meetingId, workspaceId: reattached.workspaceId,
            resumeTicket: reattached.resumeTicket, actorId: reattached.actorId, grantExpiresAt: reattached.grantExpiresAt });
          stopReconnect();
          setState(Object.freeze({ status: reattached.permission, connection: host ? "connected" : "disconnected", remoteAckPending: false }));
          if (host && localGrantConfirmed) startTransport();
        } catch (error) {
          if (disposed || epoch !== operationEpoch || active !== grant ||
              (state.status !== "disconnected" && state.status !== "paused") || state.connection !== "disconnected") return;
          if (error instanceof MeetingClientContractError) {
            stopReconnect();
            setState(Object.freeze({ status: "error", connection: "disconnected", remoteAckPending: false, error: error.code }));
            return;
          }
          if (readNow() >= grant.grantExpiresAt) {
            active = null; adapter = null; adapterGeneration += 1; host = null; options.resumeStore?.clear(); stopReconnect();
            setState(Object.freeze({ status: "expired", connection: "disconnected", remoteAckPending: false }));
            return;
          }
          if (reconnectStartedAt !== null && readNow() - reconnectStartedAt >= RECONNECT_WINDOW_MS) { stopReconnect(); return; }
          reconnectAttempt += 1;
          scheduleReconnect();
        }
      })();
    }, delay);
  }

  const sendCancelAckAfterSettlement = async (dispatch: ActiveDispatch) => {
    if (disposed) return;
    const controller = new AbortController();
    const timeout = schedule(() => controller.abort(), 15_000);
    cleanupControllers.add(controller);
    try {
      const encoded = serializeMeetingChannelEnvelope({ type: "cancel-ack", meetingId: dispatch.meetingId,
        workspaceId: dispatch.workspaceId, dispatchId: dispatch.dispatchId });
      const response = await fetchImpl(endpoint("/v1/meeting/channel"), {
        method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json", Authorization: `Meeting ${dispatch.ownerCredential}` },
        body: encoded.body, redirect: "error", signal: controller.signal,
      });
      if (response.ok) await readBoundedJson(response);
    } catch { /* cleanup remains broker-owned when the channel is unavailable */ }
    finally { cancelSchedule(timeout); cleanupControllers.delete(controller); }
  };

  const executeDispatch = async (value: unknown, epoch: number) => {
    if (!active || !host || epoch !== transportEpoch || disposed || state.status !== "active") return;
    const response = exactDataRecord(value, ["type", "dispatch"], ["type", "dispatch"]);
    if (response.type !== "dispatch") throw new MeetingClientContractError("invalid-envelope");
    const dispatch = exactDataRecord(response.dispatch,
      ["dispatchId", "requestId", "toolName", "input", "deadline", "grantEpoch", "leaseEpoch"],
      ["dispatchId", "requestId", "toolName", "input", "deadline", "grantEpoch", "leaseEpoch"]);
    if (!identifier(dispatch.dispatchId) || !identifier(dispatch.requestId) || !identifier(dispatch.toolName) ||
        !finiteSafeNumber(dispatch.deadline) || !positiveSafeInteger(dispatch.grantEpoch) || !positiveSafeInteger(dispatch.leaseEpoch) ||
        dispatch.grantEpoch !== active.grantEpoch || dispatch.leaseEpoch !== active.leaseEpoch || dispatch.deadline <= readNow()) {
      throw new MeetingClientContractError("invalid-envelope");
    }
    const tracking: ActiveDispatch = { dispatchId: dispatch.dispatchId, meetingId: active.meetingId,
      workspaceId: active.workspaceId, ownerCredential: active.ownerCredential, cancelled: false };
    if (dispatches.size >= 2 || dispatches.has(tracking.dispatchId)) throw new MeetingClientContractError("limit-exceeded");
    dispatches.set(tracking.dispatchId, tracking);
    const dispatchOwnerToken = additionOwnerToken;
    let delivered: unknown = undefined;
    try {
      const beforeReadIntent = reconnectIntentFor(tracking.meetingId);
      if (beforeReadIntent) {
        tracking.cancelled = true; stopTransport();
        setState(Object.freeze({ status: beforeReadIntent === "revoke" ? "revoked" : "paused",
          connection: "disconnected", remoteAckPending: true }));
        return;
      }
      await host.handleBoardRequest({ tool: dispatch.toolName as never, input: dispatch.input, actorId: active.actorId,
        isCurrent: () => !tracking.cancelled && epoch === transportEpoch && !disposed && !!active &&
          active.meetingId === tracking.meetingId && active.ownerCredential === tracking.ownerCredential &&
          active.grantEpoch === dispatch.grantEpoch && active.leaseEpoch === dispatch.leaseEpoch &&
          (!["board_add","board_modify"].includes(dispatch.toolName as string) || (!!options.additionFence && options.additionFence.isCurrent(dispatchOwnerToken))) &&
          state.status === 'active' && readNow() < (dispatch.deadline as number) && !reconnectIntentFor(tracking.meetingId),
      }, (value) => {
        if (delivered === undefined) delivered = value;
      });
      const afterReadIntent = active ? reconnectIntentFor(tracking.meetingId) : null;
      if (afterReadIntent) {
        tracking.cancelled = true; stopTransport();
        setState(Object.freeze({ status: afterReadIntent === "revoke" ? "revoked" : "paused",
          connection: "disconnected", remoteAckPending: true }));
      }
      if (tracking.cancelled || epoch !== transportEpoch || disposed || !active) {
        await sendCancelAckAfterSettlement(tracking);
        return;
      }
      const outcome = delivered === undefined
        ? Object.freeze({ kind: "error" as const, text: "unsupported" })
        : hostValueToOutcome(delivered, ['board_add','board_add_status','board_modify','board_modify_status'].includes(dispatch.toolName as string));
      const ack = await channel({ type: "result", meetingId: active.meetingId, workspaceId: active.workspaceId,
        dispatchId: tracking.dispatchId, outcome }, epoch);
      const parsed = exactDataRecord(ack, ["type", "dispatchId", "status", "reason"], ["type", "dispatchId", "status"]);
      if (parsed.type !== "result-ack" || parsed.dispatchId !== tracking.dispatchId ||
          (parsed.status !== "deliver" && parsed.status !== "discarded") ||
          (Object.hasOwn(parsed, "reason") && typeof parsed.reason !== "string")) {
        throw new MeetingClientContractError("invalid-envelope");
      }
    } catch {
      if (!disposed && epoch === transportEpoch) disconnect();
    } finally { dispatches.delete(tracking.dispatchId); }
  };

  const handleCommands = (commands: unknown) => {
    if (!Array.isArray(commands) || commands.length > 128) throw new MeetingClientContractError("invalid-envelope");
    for (const commandValue of commands) {
      const command = exactDataRecord(commandValue, ["type", "dispatchId", "reason"], ["type", "dispatchId", "reason"]);
      if (command.type !== "cancel" || !identifier(command.dispatchId) || !identifier(command.reason)) {
        throw new MeetingClientContractError("invalid-envelope");
      }
      const dispatch = dispatches.get(command.dispatchId);
      if (dispatch) dispatch.cancelled = true;
    }
  };

  const heartbeat = async (epoch: number) => {
    if (!active || !host || disposed || epoch !== transportEpoch || (state.status !== "active" && state.status !== "paused")) return;
    try {
      const intent = reconnectIntentFor(active.meetingId);
      if (intent === "revoke" || (intent === "pause" && state.status === "active")) {
        stopTransport();
        setState(Object.freeze({ status: intent === "revoke" ? "revoked" : "paused",
          connection: "disconnected", remoteAckPending: true }));
        return;
      }
      const remaining = 15_000 - (readNow() - lastContactAt);
      if (!(remaining > 0)) { disconnect(); return; }
      const value = await channel({ type: "heartbeat", meetingId: active.meetingId, workspaceId: active.workspaceId }, epoch, remaining);
      if (!active || !host || disposed || epoch !== transportEpoch || (state.status !== "active" && state.status !== "paused")) return;
      const ack = exactDataRecord(value, ["type", "status", "permission", "leaseEpoch", "nextHeartbeatInMs", "commands"],
        ["type", "status", "permission", "leaseEpoch", "nextHeartbeatInMs", "commands"]);
      const activeAck = ack.status === "active" && ack.permission === "active";
      const pausedAck = ack.status === "attached" && ack.permission === "paused";
      if (ack.type !== "heartbeat-ack" || (!activeAck && !pausedAck) || ack.leaseEpoch !== active.leaseEpoch ||
          !positiveSafeInteger(ack.nextHeartbeatInMs)) throw new MeetingClientContractError("invalid-envelope");
      handleCommands(ack.commands);
      lastContactAt = readNow();
      if (pausedAck) {
        stopTransport();
        active = Object.freeze({ ...active, permission: "paused" });
        setState(Object.freeze({ status: "paused", connection: state.connection, remoteAckPending: false }));
        const pausedEpoch = transportEpoch;
        heartbeatTimer = schedule(() => { void heartbeat(pausedEpoch); }, Math.min(ack.nextHeartbeatInMs, 15_000));
        return;
      }
      heartbeatTimer = schedule(() => { void heartbeat(epoch); }, Math.min(ack.nextHeartbeatInMs, 15_000));
    } catch { if (!disposed && epoch === transportEpoch && (state.status === "active" || state.status === "paused")) disconnect(); }
  };

  const poll = async (epoch: number) => {
    if (!active || !host || disposed || epoch !== transportEpoch || state.status !== "active") return;
    try {
      const intent = reconnectIntentFor(active.meetingId);
      if (intent) {
        stopTransport();
        setState(Object.freeze({ status: intent === "revoke" ? "revoked" : "paused",
          connection: "disconnected", remoteAckPending: true }));
        return;
      }
      const value = await channel({ type: "poll", meetingId: active.meetingId, workspaceId: active.workspaceId }, epoch);
      if (!active || !host || disposed || epoch !== transportEpoch || state.status !== "active") return;
      const base = exactDataRecord(value, ["type", "dispatch", "retryAfterMs", "commands"], ["type"]);
      if (base.type === "dispatch") {
        if (Reflect.ownKeys(base).length !== 2) throw new MeetingClientContractError("invalid-envelope");
        void executeDispatch(value, epoch).catch(() => {
          if (!disposed && epoch === transportEpoch && state.status === "active") disconnect();
        });
        void poll(epoch);
        return;
      }
      if (base.type !== "idle" || (Reflect.ownKeys(base).length !== 2 && Reflect.ownKeys(base).length !== 3) ||
          !positiveSafeInteger(base.retryAfterMs) || (Object.hasOwn(base, "commands") && !Array.isArray(base.commands))) {
        throw new MeetingClientContractError("invalid-envelope");
      }
      if (Object.hasOwn(base, "commands")) handleCommands(base.commands);
      idleTimer = schedule(() => { void poll(epoch); }, base.retryAfterMs);
    } catch { if (!disposed && epoch === transportEpoch && state.status === "active") disconnect(); }
  };

  const startTransport = () => {
    if (!active || !host || disposed || (state.status !== "active" && state.status !== "paused")) return;
    let intent: "pause" | "revoke" | null;
    try { intent = reconnectIntentFor(active.meetingId); } catch { return; }
    if (intent === "revoke" || (intent === "pause" && state.status !== "paused")) return;
    stopTransport();
    const epoch = transportEpoch;
    const current = readNow();
    if (active.grantExpiresAt <= current) {
      active = null; adapter = null; adapterGeneration += 1; host = null;
      setState(Object.freeze({ status: "expired", connection: "disconnected", remoteAckPending: false }));
      return;
    }
    lastContactAt = current;
    setState(Object.freeze({ status: state.status, connection: "connected", remoteAckPending: false }));
    heartbeatTimer = schedule(() => { void heartbeat(epoch); }, active.nextHeartbeatInMs);
    if (state.status === "active") void poll(epoch);
  };

  const createAdapter = (): MeetingConnectionAdapter => {
    if (!active) throw new Error("meeting-client-inactive");
    const generation = ++adapterGeneration;
    localGrantConfirmed = false;
    const identity = Object.freeze({ workspaceId: active.workspaceId, meetingId: active.meetingId });
    const currentAdapter = () => !disposed && generation === adapterGeneration && adapter !== null && active !== null;
    const control = async (kind: "pause" | "resume-grant" | "revoke", grant: ActiveGrant) => {
      const expected = kind === "pause" ? "paused" : kind === "resume-grant" ? "active" : "revoked";
      return parseControl(await post(`/v1/meeting/control/${kind}`, {
        meetingId: grant.meetingId, hostControlCapability: grant.hostControlCapability,
      }), expected);
    };
    return Object.freeze({
      identity,
      getState(): MeetingConnectionState {
        const permission = state.status === "active" ? "active" : state.status === "paused" ? "paused" :
          state.status === "revoked" ? "revoked" : state.status === "expired" ? "expired" : active?.permission ?? "none";
        return Object.freeze({ connection: state.connection, permission, workspaceId: identity.workspaceId,
          meetingId: identity.meetingId, remoteAckPending: state.remoteAckPending });
      },
      subscribe(listener: () => void) {
        if (listeners.size >= 8) throw new Error("meeting-client-listener-capacity");
        listeners.add(listener); return () => listeners.delete(listener);
      },
      requestGrant() {
        if (!currentAdapter() || !active) return Promise.reject(new Error("meeting-client-inactive"));
        const ttlMs = active.grantExpiresAt - readNow();
        if (!(ttlMs > 0)) return Promise.reject(new Error("meeting-grant-expired"));
        return Object.freeze({ actorId: active.actorId, ttlMs, expiresAt: active.grantExpiresAt });
      },
      confirmLocalGrant() {
        if (!currentAdapter() || !active || (state.status !== "active" && state.status !== "paused")) throw new Error("meeting-client-inactive");
        localGrantConfirmed = true;
        pendingGrantAttempt = null;
        grantPhase = "idle";
        if (host) startTransport();
      },
      async requestPause() {
        if (!currentAdapter() || !active) throw new Error("meeting-client-inactive");
        const grant = active;
        const epoch = ++operationEpoch;
        stopReconnect();
        markDispatchesCancelled();
        setState(Object.freeze({ status: "paused", connection: state.connection, remoteAckPending: true }));
        stopTransport();
        try { options.resumeStore?.clear(); } catch { /* stop intent below remains authoritative */ }
        const pauseIntent = createReconnectIntent(grant, "pause");
        try { options.reconnectIntentStore?.write(pauseIntent); }
        catch (error) {
          setState(Object.freeze({ status: "paused", connection: "disconnected", remoteAckPending: true,
            error: "pause-intent-storage-failed" }));
          throw error;
        }
        if (reconnectIntentFor(grant.meetingId) === "revoke") {
          setState(Object.freeze({ status: "revoked", connection: "disconnected", remoteAckPending: true }));
          return;
        }
        try { const result = await control("pause", grant);
          if (!currentAdapter() || epoch !== operationEpoch || active !== grant) return;
          active = Object.freeze({ ...grant, grantEpoch: result.grantEpoch, permission: "paused" });
          options.resumeStore?.write({ meetingId: active.meetingId, workspaceId: active.workspaceId,
            resumeTicket: active.resumeTicket, actorId: active.actorId, grantExpiresAt: active.grantExpiresAt });
          options.reconnectIntentStore?.clear(pauseIntent);
          setState(Object.freeze({ status: "paused", connection: host ? "connected" : state.connection, remoteAckPending: false }));
          if (host && localGrantConfirmed) startTransport(); }
        catch (error) { if (currentAdapter() && epoch === operationEpoch && active === grant) setState(Object.freeze({ status: "paused",
          connection: state.connection, remoteAckPending: true, error: "pause-ack-failed" })); throw error; }
      },
      async requestResume() {
        if (!currentAdapter() || !active || state.status !== "paused") throw new Error("meeting-client-not-paused");
        const grant = active;
        const epoch = ++operationEpoch;
        const pauseIntents = options.reconnectIntentStore?.readAll({ meetingId: grant.meetingId, workspaceId: grant.workspaceId })
          .filter((intent) => intent.intent === "pause") ?? [];
        setState(Object.freeze({ status: "paused", connection: state.connection, remoteAckPending: true }));
        try { const result = await control("resume-grant", grant);
          if (!currentAdapter() || epoch !== operationEpoch || active !== grant) return;
          active = Object.freeze({ ...grant, grantEpoch: result.grantEpoch, permission: "active" });
          for (const pauseIntent of pauseIntents) options.reconnectIntentStore?.clear(pauseIntent);
          setState(Object.freeze({ status: "active", connection: host ? "connected" : "disconnected", remoteAckPending: false }));
          if (host && localGrantConfirmed) startTransport(); }
        catch (error) { if (currentAdapter() && epoch === operationEpoch && active === grant) setState(Object.freeze({ status: "paused",
          connection: state.connection, remoteAckPending: true, error: "resume-ack-failed" })); throw error; }
      },
      async requestRevoke() {
        if (!currentAdapter() || !active) throw new Error("meeting-client-inactive");
        const grant = active;
        const epoch = ++operationEpoch;
        stopReconnect(); standby = null;
        markDispatchesCancelled();
        setState(Object.freeze({ status: "revoked", connection: state.connection, remoteAckPending: true }));
        stopTransport();
        try { options.resumeStore?.clear(); } catch { /* revoke tombstone below remains authoritative */ }
        const revokeIntent = createReconnectIntent(grant, "revoke");
        try { options.reconnectIntentStore?.write(revokeIntent); }
        catch (error) {
          setState(Object.freeze({ status: "revoked", connection: "disconnected", remoteAckPending: true,
            error: "revoke-intent-storage-failed" }));
          throw error;
        }
        try { await control("revoke", grant);
          if (!currentAdapter() || epoch !== operationEpoch || active !== grant) return;
          active = null; adapter = null; adapterGeneration += 1; localGrantConfirmed = false;
          setState(Object.freeze({ status: "revoked", connection: "disconnected", remoteAckPending: false })); }
        catch (error) { if (currentAdapter() && epoch === operationEpoch && active === grant) setState(Object.freeze({ status: "revoked",
          connection: state.connection, remoteAckPending: true, error: "revoke-ack-failed" })); throw error; }
      },
      connectHost(nextHost: MeetingReadHostEndpoint) {
        if (!currentAdapter()) throw new Error("meeting-client-inactive");
        if (host) throw new Error("meeting-client-host-already-connected");
        host = nextHost;
        if ((state.status === "active" || state.status === "paused") && localGrantConfirmed) startTransport();
        return () => {
          if (host !== nextHost) return;
          host = null; stopTransport();
          if (!disposed && state.status !== "revoked") {
            const status = state.status === "paused" || state.status === "expired" ? state.status : "disconnected";
            setState(Object.freeze({ status, connection: "disconnected", remoteAckPending: state.remoteAckPending,
              ...(state.error ? { error: state.error } : {}) }));
          }
        };
      },
    });
  };

  const createGrantAttempt = (): GrantAttempt => {
    const supplied = options.createGrantAttempt?.();
    if (supplied) {
      if (!identifier(supplied.grantRequestId) || !identifier(supplied.cancelCapability)) {
        throw new Error("meeting-grant-attempt-invalid");
      }
      return Object.freeze({ ...supplied, remoteStarted: false });
    }
    const runtimeCrypto = globalThis.crypto;
    if (!runtimeCrypto?.randomUUID || !runtimeCrypto.getRandomValues) throw new Error("meeting-crypto-unavailable");
    const bytes = runtimeCrypto.getRandomValues(new Uint8Array(32));
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return Object.freeze({
      grantRequestId: runtimeCrypto.randomUUID(),
      cancelCapability: btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, ""),
      remoteStarted: false,
    });
  };

  const cancelAttemptBody = (attempt: GrantAttempt) => Object.freeze({
    grantRequestId: attempt.grantRequestId,
    cancelCapability: attempt.cancelCapability,
    locatorId: bootstrap.locatorId!,
    workspaceId: bootstrap.workspaceId,
    pageInstanceId: bootstrap.pageInstanceId,
    generationId: bootstrap.generationId,
  });

  const acknowledgeGrantCancellation = async (attempt: GrantAttempt): Promise<void> => {
    const value = await post("/v1/meeting/control/cancel-grant", cancelAttemptBody(attempt));
    const record = exactDataRecord(value, ["status"], ["status"]);
    if (record.status !== "cancelled") throw new MeetingClientContractError("invalid-envelope");
  };

  const acceptResumeResponse = (value: unknown, expected: Readonly<{
    meetingId: string; workspaceId: string; actorId: string; grantExpiresAt?: number;
    profile: MeetingProfileIdentity;
  }>): MeetingConnectionAdapter | null => {
    try {
      const waiting = parseStandby(value);
      if (waiting.standbyExpiresAt <= readNow() || (expected.grantExpiresAt !== undefined &&
          waiting.standbyExpiresAt > expected.grantExpiresAt)) throw new MeetingClientContractError("invalid-envelope");
      standby = Object.freeze({ ...expected, ...waiting });
      active = null; adapter = null; adapterGeneration += 1; localGrantConfirmed = false;
      setState(Object.freeze({ status: "standby", connection: "disconnected", remoteAckPending: false }));
      return null;
    } catch (error) {
      if (!(error instanceof MeetingClientContractError)) throw error;
    }
    const resumed = parseActive(value);
    if (resumed.meetingId !== expected.meetingId || resumed.workspaceId !== expected.workspaceId ||
        resumed.actorId !== expected.actorId || (expected.grantExpiresAt !== undefined &&
        resumed.grantExpiresAt !== expected.grantExpiresAt) || resumed.grantExpiresAt <= readNow()) {
      throw new MeetingClientContractError("invalid-envelope");
    }
    standby = null; active = resumed; localGrantConfirmed = false;
    options.resumeStore?.write({ meetingId: resumed.meetingId, workspaceId: resumed.workspaceId,
      resumeTicket: resumed.resumeTicket, actorId: resumed.actorId, grantExpiresAt: resumed.grantExpiresAt });
    adapter = createAdapter();
    setState(Object.freeze({ status: resumed.permission, connection: "disconnected", remoteAckPending: false }));
    return adapter;
  };

  let reviewRevision = 0;
  let reviewPending = false;
  const client: MeetingBrowserClient = Object.freeze({
    getState: () => state,
    async requestReview() {
      if (disposed || reviewPending || !active || state.status !== 'active' ||
          active.permission !== 'active' || active.grantExpiresAt <= readNow()) throw new Error('meeting-review-inactive');
      reviewPending = true;
      const session = active;
      try {
        // A reload may retain the same owner capability; do not restart its sequence at one.
        reviewRevision = Math.max(reviewRevision + 1, readNow());
        const value = await post('/v1/meeting/control/request-review', {
          meetingId: session.meetingId, hostControlCapability: session.hostControlCapability, revision: reviewRevision,
        });
        const result = value as { status?: string; continuation?: string } | null;
        if (disposed || active !== session || state.status !== 'active' || session.permission !== 'active' ||
            session.grantExpiresAt <= readNow() || result?.status !== 'accepted' || result.continuation !== 'queued') {
          throw new Error('meeting-review-not-queued');
        }
      } finally { reviewPending = false; }
    },
    async notifyWriteConsent(permission: 'addition' | 'modification', enabled: boolean) {
      if (disposed || !active || state.status !== 'active' || active.permission !== 'active' || active.grantExpiresAt <= readNow()) {
        throw new Error('meeting-write-consent-inactive');
      }
      if (writeConsentCapability !== active.hostControlCapability) {
        writeConsentCapability = active.hostControlCapability;
        writeConsents = {};
      }
      const previous = writeConsents[permission];
      if (previous?.enabled === enabled) return;
      const revision = (previous?.revision ?? 0) + 1;
      // Capture intent before sending; uncertain delivery is never automatically retried.
      writeConsents[permission] = { enabled, revision };
      const value = await post('/v1/meeting/control/write-consent', {
        meetingId: active.meetingId, hostControlCapability: active.hostControlCapability,
        permission, enabled, revision,
      });
      const result = value as { status?: string; continuation?: string } | null;
      if (!result || !['accepted', 'duplicate'].includes(result.status ?? '') ||
          (enabled && result.status === 'accepted' && result.continuation !== 'queued')) throw new Error('meeting-write-consent-not-delivered');
    },
    subscribe(listener: () => void) {
      if (listeners.size >= 8) throw new Error("meeting-client-listener-capacity");
      listeners.add(listener); return () => listeners.delete(listener);
    },
    async requestGrant(input: Readonly<{ ttlMs: number }>) {
      if (disposed) throw new Error("meeting-client-disposed");
      if (meetingEntryErrorMessage(state.error)) throw new Error(state.error);
      if (active && active.grantExpiresAt <= readNow()) {
        operationEpoch += 1; stopTransport(); adapterGeneration += 1;
        active = null; adapter = null; host = null; pendingGrantAttempt = null; grantPhase = "idle";
        setState(Object.freeze({ status: "expired", connection: "disconnected", remoteAckPending: false }));
      }
      if (!bootstrap.locatorId || !positiveSafeInteger(input.ttlMs) || active || standby || authorityOperation !== "idle" ||
          grantPhase !== "idle" || pendingGrantAttempt ||
          (!options.profileProvider && !options.proofProvider)) {
        if (!options.profileProvider && !options.proofProvider) setState(Object.freeze({ status: "needs-pairing", connection: "disconnected",
          remoteAckPending: false, error: "proof-unavailable" }));
        return null;
      }
      const epoch = ++operationEpoch;
      const attempt = createGrantAttempt();
      pendingGrantAttempt = attempt;
      grantPhase = "proof";
      setState(Object.freeze({ status: "connecting", connection: "disconnected", remoteAckPending: true }));
      try {
        let profile: MeetingProfileIdentity | null = null;
        let profileActorId: string | null = null;
        let grantAuthorization: Readonly<{ profileProof: ProfileProof }> | Readonly<{ proof: string }>;
        if (options.profileProvider) {
          const enrolled = await getOrEnrollProfile(options.profileProvider);
          profile = enrolled.profile; profileActorId = enrolled.actorId;
          if (disposed || epoch !== operationEpoch) return null;
          const context = Object.freeze({ locatorId: bootstrap.locatorId });
          const profileChallenge = await post("/v1/meeting/profile/challenge", {
            purpose: "grant", profileId: profile.profileId, stableWorkspaceId: bootstrap.workspaceId,
            pageInstanceId: bootstrap.pageInstanceId, generationId: bootstrap.generationId, context,
          });
          if (disposed || epoch !== operationEpoch) return null;
          grantAuthorization = Object.freeze({ profileProof: (await signProfileChallenge(options.profileProvider, profile,
            profileChallenge, "grant", context, profileActorId)).profileProof });
        } else {
          const grantProof = await options.proofProvider!({ purpose: "grant", locatorId: bootstrap.locatorId,
            workspaceId: bootstrap.workspaceId, pageInstanceId: bootstrap.pageInstanceId, generationId: bootstrap.generationId });
          if (!identifier(grantProof)) throw new Error("meeting-proof-invalid");
          grantAuthorization = Object.freeze({ proof: grantProof });
        }
        if (disposed || epoch !== operationEpoch) return null;
        grantPhase = "grant-post";
        const startedAttempt = Object.freeze({ ...attempt, remoteStarted: true });
        pendingGrantAttempt = startedAttempt;
        const challengeValue = await post("/v1/meeting/control/grant", {
          grantRequestId: attempt.grantRequestId, cancelCapability: attempt.cancelCapability,
          locatorId: bootstrap.locatorId, workspaceId: bootstrap.workspaceId, pageInstanceId: bootstrap.pageInstanceId,
          generationId: bootstrap.generationId, ttlMs: input.ttlMs, ...grantAuthorization,
          consent: profile ? { action: "pair-and-authorize", scope: "whole-board" } : { scope: "whole-board" },
        });
        if (disposed || epoch !== operationEpoch) return null;
        const challenge = parseChallenge(challengeValue);
        if (challenge.workspaceId !== bootstrap.workspaceId || challenge.grantExpiresAt <= readNow() ||
            challenge.challengeExpiresAt <= readNow()) throw new Error("meeting-grant-invalid");
        grantPhase = "attach";
        let attachAuthorization: Readonly<{ profileProof: ProfileProof }> | Readonly<{ proof: string }>;
        if (profile && options.profileProvider) {
          if (!("profileChallenge" in challenge)) throw new MeetingClientContractError("invalid-envelope");
          const context = Object.freeze({ meetingId: challenge.meetingId, challenge: challenge.challenge });
          attachAuthorization = Object.freeze({ profileProof: (await signProfileChallenge(options.profileProvider, profile,
            challenge.profileChallenge, "attach", context, challenge.actorId)).profileProof });
        } else {
          const attachProof = await options.proofProvider!({ purpose: "attach", locatorId: bootstrap.locatorId,
            workspaceId: bootstrap.workspaceId, pageInstanceId: bootstrap.pageInstanceId,
            generationId: bootstrap.generationId, challenge: challenge.challenge });
          if (!identifier(attachProof)) throw new Error("meeting-proof-invalid");
          attachAuthorization = Object.freeze({ proof: attachProof });
        }
        if (disposed || epoch !== operationEpoch) return null;
        const attachedValue = await post("/v1/meeting/attach", {
          meetingId: challenge.meetingId, workspaceId: bootstrap.workspaceId, pageInstanceId: bootstrap.pageInstanceId,
          generationId: bootstrap.generationId, challenge: challenge.challenge, ...attachAuthorization,
        });
        if (disposed || epoch !== operationEpoch) return null;
        const attached = parseActive(attachedValue);
        if (attached.workspaceId !== bootstrap.workspaceId ||
            attached.meetingId !== challenge.meetingId || attached.actorId !== challenge.actorId ||
            attached.grantExpiresAt !== challenge.grantExpiresAt ||
            attached.grantExpiresAt <= readNow()) throw new Error("meeting-grant-invalid");
        active = attached;
        options.resumeStore?.write({ meetingId: attached.meetingId, workspaceId: attached.workspaceId,
          resumeTicket: attached.resumeTicket, actorId: attached.actorId, grantExpiresAt: attached.grantExpiresAt });
        adapter = createAdapter();
        setState(Object.freeze({ status: attached.permission, connection: "disconnected", remoteAckPending: false }));
        return adapter;
      } catch (error) {
        if (disposed || epoch !== operationEpoch) return null;
        const currentAttempt = pendingGrantAttempt;
        let cancellationPending = false;
        if (currentAttempt?.remoteStarted) {
          grantPhase = "cancelling";
          try {
            await acknowledgeGrantCancellation(currentAttempt);
            if (!disposed && epoch === operationEpoch && pendingGrantAttempt === currentAttempt) {
              pendingGrantAttempt = null; grantPhase = "idle";
            }
          }
          catch { cancellationPending = pendingGrantAttempt === currentAttempt; }
        } else if (pendingGrantAttempt === attempt) {
          pendingGrantAttempt = null;
          grantPhase = "idle";
        }
        if (disposed || epoch !== operationEpoch) return null;
        setState(Object.freeze({ status: "error", connection: "disconnected",
          remoteAckPending: cancellationPending,
          error: cancellationPending ? "grant-cancel-ack-failed" :
            error instanceof Error && meetingEntryErrorMessage(error.message) ? error.message :
            error instanceof MeetingClientContractError ? error.code : "meeting-grant-failed" }));
        throw error;
      }
    },
    async cancelPendingGrant() {
      if (disposed) throw new Error("meeting-client-disposed");
      if (grantCancellation) return grantCancellation;
      const run = (async () => {
        const attempt = pendingGrantAttempt;
        const epoch = ++operationEpoch;
        stopTransport();
        adapterGeneration += 1;
        adapter = null;
        host = null;
        active = null;
        if (!attempt || !attempt.remoteStarted) {
          pendingGrantAttempt = null;
          grantPhase = "idle";
          setState(Object.freeze({ status: "awaiting-consent", connection: "disconnected", remoteAckPending: false }));
          return;
        }
        grantPhase = "cancelling";
        setState(Object.freeze({ status: "awaiting-consent", connection: "disconnected", remoteAckPending: true }));
        try {
          await acknowledgeGrantCancellation(attempt);
          if (disposed || epoch !== operationEpoch || pendingGrantAttempt !== attempt) return;
          pendingGrantAttempt = null; grantPhase = "idle";
          setState(Object.freeze({ status: "awaiting-consent", connection: "disconnected", remoteAckPending: false }));
        } catch (error) {
          if (!disposed && epoch === operationEpoch && pendingGrantAttempt === attempt) {
            setState(Object.freeze({ status: "error", connection: "disconnected", remoteAckPending: true,
              error: "grant-cancel-ack-failed" }));
          }
          throw error;
        }
      })();
      grantCancellation = run;
      try { await run; }
      finally { if (grantCancellation === run) grantCancellation = null; }
    },
    async resumeStoredGrant() {
      if (disposed) throw new Error("meeting-client-disposed");
      if (active || standby || authorityOperation !== "idle" || grantPhase !== "idle" || pendingGrantAttempt || !options.profileProvider) return null;
      if (!options.reconnectIntentStore) {
        setState(Object.freeze({ status: "error", connection: "disconnected", remoteAckPending: false,
          error: "meeting-reconnect-intent-unavailable" }));
        return null;
      }
      const current = readNow();
      const stored = options.resumeStore?.read(current) ?? null;
      if (stored && stored.workspaceId !== bootstrap.workspaceId) throw new Error("meeting-resume-workspace-mismatch");
      if (stored && bootstrap.meetingId && stored.meetingId !== bootstrap.meetingId) {
        throw new Error("meeting-resume-meeting-mismatch");
      }
      const meetingId = stored?.meetingId ?? bootstrap.meetingId;
      if (!meetingId) return null;
      let reconnectIntent: "pause" | "revoke" | null;
      try { reconnectIntent = reconnectIntentFor(meetingId); }
      catch (error) {
        setState(Object.freeze({ status: "error", connection: "disconnected", remoteAckPending: false,
          error: "meeting-reconnect-intent-invalid" }));
        throw error;
      }
      if (reconnectIntent === "revoke") {
        options.resumeStore?.clear();
        setState(Object.freeze({ status: "revoked", connection: "disconnected", remoteAckPending: false }));
        return null;
      }
      authorityOperation = "resume";
      const epoch = ++operationEpoch;
      setState(Object.freeze({ status: "connecting", connection: "disconnected", remoteAckPending: true }));
      try {
        const purpose = stored ? "resume" as const : "reopen" as const;
        const context = Object.freeze({ meetingId });
        const signed = await profileProofFor(purpose, context, stored?.actorId);
        if (disposed || epoch !== operationEpoch) return null;
        const value = await post(stored ? "/v1/meeting/resume" : "/v1/meeting/reopen", {
          meetingId, workspaceId: bootstrap.workspaceId, pageInstanceId: bootstrap.pageInstanceId,
          generationId: bootstrap.generationId,
          ...(stored ? { resumeTicket: stored.resumeTicket } : {}), profileProof: signed.profileProof,
        });
        if (disposed || epoch !== operationEpoch) return null;
        const latestIntent = reconnectIntentFor(meetingId);
        if (latestIntent === "revoke") {
          options.resumeStore?.clear();
          setState(Object.freeze({ status: "revoked", connection: "disconnected", remoteAckPending: false }));
          return null;
        }
        const resumed = acceptResumeResponse(value, { meetingId, workspaceId: bootstrap.workspaceId,
          actorId: stored?.actorId ?? signed.actorId, grantExpiresAt: stored?.grantExpiresAt, profile: signed.profile });
        if (resumed && latestIntent === "pause" && resumed.getState().permission === "active") {
          try { await resumed.requestPause(); } catch { /* local pause and tombstone remain authoritative */ }
        }
        return resumed;
      } catch (error) {
        if (disposed || epoch !== operationEpoch) return null;
        if (error instanceof MeetingClientContractError) options.resumeStore?.clear();
        setState(Object.freeze({ status: "error", connection: "disconnected", remoteAckPending: false,
          error: error instanceof MeetingClientContractError ? error.code : "meeting-resume-failed" }));
        throw error;
      } finally {
        if (authorityOperation === "resume") authorityOperation = "idle";
      }
    },
    async activateStandby() {
      if (disposed) throw new Error("meeting-client-disposed");
      if (!standby || state.status !== "standby" || state.remoteAckPending || authorityOperation !== "idle" || !options.profileProvider) return null;
      if (standby.grantExpiresAt !== undefined && standby.grantExpiresAt <= readNow()) {
        standby = null; options.resumeStore?.clear();
        setState(Object.freeze({ status: "expired", connection: "disconnected", remoteAckPending: false }));
        return null;
      }
      const waiting = standby;
      // Both short-lived tickets may have expired. Reopen using the bound
      // profile on this gesture, retaining the original grant/actor checks.
      const reopen = waiting.standbyExpiresAt <= readNow();
      let reconnectIntent: "pause" | "revoke" | null;
      try { reconnectIntent = reconnectIntentFor(waiting.meetingId); }
      catch { return null; }
      if (reconnectIntent === "revoke") return null;
      authorityOperation = "activate-standby";
      const epoch = ++operationEpoch;
      setState(Object.freeze({ status: "standby", connection: "disconnected", remoteAckPending: true }));
      try {
        const context = reopen ? Object.freeze({ meetingId: waiting.meetingId })
          : Object.freeze({ meetingId: waiting.meetingId, standbyId: waiting.standbyId });
        const signed = await profileProofFor(reopen ? "reopen" : "activate-standby", context, waiting.actorId);
        if (disposed || epoch !== operationEpoch || standby !== waiting) return null;
        const value = await post(reopen ? "/v1/meeting/reopen" : "/v1/meeting/control/activate-standby", reopen ? {
          meetingId: waiting.meetingId, workspaceId: waiting.workspaceId,
          pageInstanceId: bootstrap.pageInstanceId, generationId: bootstrap.generationId,
          profileProof: signed.profileProof,
        } : {
          meetingId: waiting.meetingId, standbyId: waiting.standbyId,
          standbyActivationTicket: waiting.standbyActivationTicket, profileProof: signed.profileProof,
        });
        if (disposed || epoch !== operationEpoch || standby !== waiting) return null;
        const latestIntent = reconnectIntentFor(waiting.meetingId);
        if (latestIntent === "revoke") {
          standby = null; options.resumeStore?.clear();
          setState(Object.freeze({ status: "revoked", connection: "disconnected", remoteAckPending: false }));
          return null;
        }
        const activated = acceptResumeResponse(value, waiting);
        if (activated && latestIntent === "pause" && activated.getState().permission === "active") {
          try { await activated.requestPause(); } catch { /* remain locally paused without polling */ }
        }
        return activated;
      } catch (error) {
        if (disposed || epoch !== operationEpoch || standby !== waiting) return null;
        setState(Object.freeze({ status: "standby", connection: "disconnected", remoteAckPending: false,
          error: error instanceof MeetingClientContractError ? error.code : "meeting-standby-activation-failed" }));
        throw error;
      } finally {
        if (authorityOperation === "activate-standby") authorityOperation = "idle";
      }
    },
    getAdapter: () => adapter,
    dispose() {
      if (disposed) return;
      disposed = true; operationEpoch += 1; stopTransport(); stopReconnect();
      for (const controller of cleanupControllers) controller.abort();
      cleanupControllers.clear();
      host = null; active = null; standby = null; adapter = null; pendingGrantAttempt = null; grantPhase = "idle"; authorityOperation = "idle";
      state = Object.freeze({ status: "disconnected", connection: "disconnected", remoteAckPending: false });
      listeners.clear();
    },
  });
  return client;
};
