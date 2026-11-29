const reconnectBackoffMs = Object.freeze([1_000, 2_000, 4_000, 8_000, 15_000] as const);

export const MEETING_READ_LIMITS = Object.freeze({
  grantTtlMs: 8 * 60 * 60 * 1_000,
  snapshotsPerMeeting: 2,
  snapshotTtlMs: 10 * 60 * 1_000,
  maxElements: 10_000,
  maxFiles: 256,
  maxFileBytes: 25 * 1_024 * 1_024,
  maxAggregateFileBytes: 100 * 1_024 * 1_024,
  maxSnapshotBytes: 128 * 1_024 * 1_024,
  maxTextUtf16Units: 200_000,
  maxPoints: 100_000,
  maxIdentifierUtf16Units: 256,
  maxRelationItems: 64,
  maxDepth: 64,
  maxTraversalNodes: 400_000,
  maxContainerProperties: 200_000,
  maxNonBinaryStringBytes: 1 * 1_024 * 1_024,
  readCacheBytes: 160 * 1_024 * 1_024,
  objectsPerPage: 200,
  textCodePointsPerPage: 16_000,
  jsonBytesPerPage: 256 * 1_024,
  cursorsPerPaginator: 128,
  imageLongSidePixels: 2_048,
  imagePixels: 4_000_000,
  pngBytes: 4 * 1_024 * 1_024,
  wireBytes: 8 * 1_024 * 1_024,
  concurrentReads: 2,
  concurrentRenders: 1,
  queuedReads: 4,
  readTimeoutMs: 10_000,
  renderTimeoutMs: 30_000,
  assetTimeoutMs: 30_000,
  pollTimeoutMs: 25_000,
  heartbeatMs: 5_000,
  disconnectAfterMs: 15_000,
  ownerResumeGraceMs: 60_000,
  reconnectBackoffMs,
  reconnectStopAfterMs: 60_000,
  auditEntries: 200,
} as const);

export const MEETING_READ_ERROR_CODES = Object.freeze([
  "needs-consent",
  "paused",
  "revoked",
  "expired",
  "wrong-workspace",
  "owner-changed",
  "disconnected",
  "busy",
  "snapshot-expired",
  "stale-generation",
  "asset-missing",
  "asset-integrity-failed",
  "asset-read-failed",
  "unsupported",
  "limit-exceeded",
  "cancelled",
  "render-failed",
] as const);

export type MeetingReadErrorCode = (typeof MEETING_READ_ERROR_CODES)[number];

export class MeetingReadContractError extends Error {
  constructor(
    public readonly category: "protocol" | "limit",
    public readonly reason: string,
  ) {
    super("Meeting read request was rejected");
    this.name = "MeetingReadContractError";
  }
}
