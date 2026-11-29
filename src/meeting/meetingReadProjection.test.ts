import { describe, expect, it } from "vitest";
import type { MeetingReadSnapshot } from "./meetingReadSnapshot";
import { MeetingReadContractError, MEETING_READ_LIMITS } from "./meetingReadLimits";
import { createMeetingReadPaginator } from "./meetingReadPagination";
import { createMeetingReadProjection, MEETING_READ_PROJECTION_HOST_HEADROOM_BYTES } from "./meetingReadProjection";

const utf8Bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
const pageTextCodePoints = (items: readonly unknown[]) => items.reduce<number>((total, item) => {
  if (item && typeof item === "object" && (item as { recordType?: string }).recordType === "text-chunk") {
    return total + Array.from((item as { value: string }).value).length;
  }
  return total;
}, 0);

const makePaginator = () => {
  let id = 0;
  return createMeetingReadPaginator({ createCursorId: () => `projection-${++id}`, now: () => 1_000 });
};

const makeSnapshot = (overrides: Partial<MeetingReadSnapshot> = {}): MeetingReadSnapshot => ({
  snapshotId: "snapshot-a",
  workspaceId: "workspace-a",
  generationId: "generation-a",
  ownerEpoch: "owner-a",
  grantEpoch: "grant-a",
  capturedAtMs: 100,
  expiresAtMs: 600_000,
  contentDigest: "digest-a",
  logicalBytes: 1_000,
  elementBounds: { sceneA: [10, 20, 110, 70] },
  content: {
    boardState: {
      elements: [{ id: "keypoint-a", kind: "decision", text: "Decision text", sourceIds: ["source-a"], createdAt: "2026-09-21T00:00:00.000Z" }],
      attachments: [{ id: "attachment-a", fileName: "notes.txt", mimeType: "text/plain", extension: "txt", size: 42, sha256: "sha-a", importedAt: "2026-09-21T00:00:00.000Z", writtenAt: "2026-09-21T00:00:01.000Z", storageRef: "indexeddb:attachments:attachment-a" }],
      sourceCards: [{ id: "source-a", attachmentId: "attachment-a", collapsed: false, position: { x: 999, y: 999 }, annotationIds: [], preview: { status: "ready", adapterId: "text", adapterVersion: "1", errorCode: null } }],
      selections: [{ id: "selection-a", sourceCardId: "source-a", start: 0, end: 9, selectedText: "selection", createdAt: "2026-09-21T00:00:02.000Z" }],
      checkpoints: [],
    },
    sceneElements: [{ id: "sceneA", type: "text", isDeleted: false, text: "Scene text", originalText: "Scene text", points: [[0, 0]], customData: { dataURL: "data:image/png;base64,secret", localPath: "C:/secret" } }],
    sceneFiles: { fileA: { id: "fileA", mimeType: "image/png", dataURL: "data:image/png;base64,AQIDBA==", created: 1 } },
    attachmentReferences: [{ attachmentId: "attachment-a", storageRef: "indexeddb:attachments:attachment-a", size: 42, mimeType: "text/plain", sha256: "sha-a" }],
    renderState: { viewBackgroundColor: "#fff", gridSize: null, gridStep: 5, gridModeEnabled: false, zenModeEnabled: false, viewModeEnabled: false, theme: "light" },
  },
  ...overrides,
});

describe("createMeetingReadProjection", () => {
  it("returns a bounded typed overview index with complete counts and continuation", async () => {
    const keypoints = Array.from({ length: 201 }, (_, index) => ({
      id: `keypoint-${index}`, kind: "question" as const,
      text: index === 0 ? "😀".repeat(200) : `Question ${index}`,
      sourceIds: [], createdAt: "2026-09-21T00:00:00.000Z",
    }));
    const snapshot = makeSnapshot({
      content: { ...makeSnapshot().content, boardState: { ...makeSnapshot().content.boardState, elements: keypoints } },
    });
    const projection = createMeetingReadProjection({ paginator: makePaginator() });
    const first = await projection.overview(snapshot);

    expect(first.counts).toEqual({ scene: 1, keypoint: 201, sourceCard: 1, selection: 1, attachment: 1, sceneFile: 1, total: 206 });
    expect(first.boardBounds).toEqual({ x: 10, y: 20, width: 100, height: 50 });
    expect(first.index.items).toHaveLength(200);
    expect(first.index.hasMore).toBe(true);
    expect(utf8Bytes(first)).toBeLessThanOrEqual(MEETING_READ_LIMITS.jsonBytesPerPage - MEETING_READ_PROJECTION_HOST_HEADROOM_BYTES);
    const truncated = first.index.items.find((item) => item.nativeId === "keypoint-0")!;
    expect(truncated.preview).toMatchObject({ truncated: true, readInput: { snapshotId: "snapshot-a", elementIds: [truncated.objectId] } });

    await expect(projection.overview(makeSnapshot({ snapshotId: "snapshot-b" }), { cursor: first.index.nextCursor! })).rejects.toBeInstanceOf(MeetingReadContractError);
    const second = await projection.overview(snapshot, { cursor: first.index.nextCursor! });
    expect(second.index.items).toHaveLength(6);
    expect(second.index.hasMore).toBe(false);
    await expect(projection.overview(snapshot, { cursor: first.index.nextCursor! })).rejects.toBeInstanceOf(MeetingReadContractError);
  });

  it("reserves a fixed 8 KiB host envelope even for a near-cap overview index", async () => {
    const keypoints = Array.from({ length: 220 }, (_, index) => ({
      id: `k${index}-${"😀".repeat(120)}`,
      kind: "proposal" as const,
      text: `${"\"中😀".repeat(80)}-${index}`,
      sourceIds: [], createdAt: "2026-09-21T00:00:00.000Z",
    }));
    const base = makeSnapshot();
    const snapshot = makeSnapshot({ content: { ...base.content, boardState: { ...base.content.boardState, elements: keypoints } } });
    const page = await createMeetingReadProjection({ paginator: makePaginator() }).overview(snapshot);
    expect(page.index.hasMore).toBe(true);
    expect(utf8Bytes(page)).toBeLessThanOrEqual(MEETING_READ_LIMITS.jsonBytesPerPage - MEETING_READ_PROJECTION_HOST_HEADROOM_BYTES);
  });

  it("reads every overview-discoverable kind and never emits local storage or binary fields", async () => {
    const snapshot = makeSnapshot();
    const projection = createMeetingReadProjection({ paginator: makePaginator() });
    const overview = await projection.overview(snapshot);
    const objectIds = overview.index.items.map((item) => item.objectId);
    const page = await projection.readObjects(snapshot, { elementIds: objectIds });
    const kinds = page.items.filter((item) => item.recordType === "object").map((item) => item.objectKind);

    expect(new Set(kinds)).toEqual(new Set(["scene", "keypoint", "source-card", "selection", "attachment", "scene-file"]));
    expect(JSON.stringify(page)).not.toMatch(/storageRef|localPath|dataURL|indexeddb:|C:\/secret/u);
    const sceneFile = page.items.find((item) => item.recordType === "object" && item.objectKind === "scene-file") as any;
    expect(sceneFile.value).toEqual({ id: "fileA", mimeType: "image/png", bytes: 4 });
    expect(Object.isFrozen(page)).toBe(true);
    expect(Object.isFrozen(page.items)).toBe(true);

    const region = await projection.readObjects(snapshot, { region: { x: 0, y: 0, width: 200, height: 200 } });
    expect(region.items.filter((item) => item.recordType === "object").map((item) => item.objectKind)).toEqual(["scene"]);
    expect(region.items.some((item) => item.nativeId === "source-a")).toBe(false);
  });

  it("chunks the maximum legal UTF-16 text on code-point boundaries without omission", async () => {
    const text = "😀".repeat(100_000);
    const snapshot = makeSnapshot({
      content: { ...makeSnapshot().content, sceneElements: [{ id: "sceneA", type: "text", isDeleted: false, text, originalText: "short" }] },
    });
    const projection = createMeetingReadProjection({ paginator: makePaginator() });
    const sceneId = (await projection.overview(snapshot)).index.items.find((item) => item.kind === "scene")!.objectId;
    let cursor: string | undefined;
    const chunks: string[] = [];
    do {
      const page = await projection.readObjects(snapshot, { elementIds: [sceneId], ...(cursor ? { cursor } : {}) });
      expect(utf8Bytes(page)).toBeLessThanOrEqual(MEETING_READ_LIMITS.jsonBytesPerPage - MEETING_READ_PROJECTION_HOST_HEADROOM_BYTES);
      expect(pageTextCodePoints(page.items)).toBeLessThanOrEqual(MEETING_READ_LIMITS.textCodePointsPerPage);
      for (const item of page.items) {
        if (item.recordType === "text-chunk" && item.field === "text") {
          expect(Array.from(item.value)).toHaveLength(Math.min(16_000, 100_000 - chunks.reduce((sum, value) => sum + Array.from(value).length, 0)));
          expect(/^[😀]*$/u.test(item.value)).toBe(true);
          chunks.push(item.value);
        }
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(chunks.join("")).toBe(text);
  });

  it("caps aggregate text per page and reconstructs 100k ASCII plus two short bodies without omission", async () => {
    const ascii = "a".repeat(100_000);
    const shortA = "b".repeat(10_000);
    const shortB = "c".repeat(10_000);
    const base = makeSnapshot();
    const snapshot = makeSnapshot({
      content: {
        ...base.content,
        sceneElements: [{ id: "sceneA", type: "text", isDeleted: false, text: ascii }],
        boardState: {
          ...base.content.boardState,
          elements: [
            { id: "keypoint-a", kind: "decision", text: shortA, sourceIds: [], createdAt: "2026-09-21T00:00:00.000Z" },
            { id: "keypoint-b", kind: "question", text: shortB, sourceIds: [], createdAt: "2026-09-21T00:00:00.000Z" },
          ],
        },
      },
    });
    const projection = createMeetingReadProjection({ paginator: makePaginator() });
    const overview = await projection.overview(snapshot);
    const ids = overview.index.items
      .filter((item) => item.kind === "scene" || item.kind === "keypoint")
      .map((item) => item.objectId);
    const reconstructed = new Map<string, string>();
    let cursor: string | undefined;
    do {
      const page = await projection.readObjects(snapshot, { elementIds: ids, ...(cursor ? { cursor } : {}) });
      expect(pageTextCodePoints(page.items)).toBeLessThanOrEqual(MEETING_READ_LIMITS.textCodePointsPerPage);
      for (const item of page.items) {
        if (item.recordType === "text-chunk" && (item.field === "text" || item.field === "selectedText")) {
          reconstructed.set(item.nativeId, (reconstructed.get(item.nativeId) ?? "") + item.value);
        }
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(reconstructed.get("sceneA")).toBe(ascii);
    expect(reconstructed.get("keypoint-a")).toBe(shortA);
    expect(reconstructed.get("keypoint-b")).toBe(shortB);
  });

  it("counts astral text by code point and emits exactly two pages for 20k characters", async () => {
    const text = "😀".repeat(20_000);
    const base = makeSnapshot();
    const snapshot = makeSnapshot({
      content: { ...base.content, sceneElements: [{ id: "sceneA", type: "text", isDeleted: false, text }] },
    });
    const projection = createMeetingReadProjection({ paginator: makePaginator() });
    const sceneId = (await projection.overview(snapshot)).index.items.find((item) => item.kind === "scene")!.objectId;
    const chunks: string[] = [];
    let pages = 0;
    let cursor: string | undefined;
    do {
      const page = await projection.readObjects(snapshot, { elementIds: [sceneId], ...(cursor ? { cursor } : {}) });
      pages += 1;
      expect(pageTextCodePoints(page.items)).toBeLessThanOrEqual(MEETING_READ_LIMITS.textCodePointsPerPage);
      for (const item of page.items) if (item.recordType === "text-chunk" && item.field === "text") chunks.push(item.value);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(pages).toBe(2);
    expect(chunks.join("")).toBe(text);
  });

  it("segments 100k points and pressures, binds cursors to the exact query, and releases them", async () => {
    const points = Array.from({ length: 100_000 }, (_, index) => [index, index + 0.5]);
    const pressures = Array.from({ length: 100_000 }, (_, index) => index / 100_000);
    const snapshot = makeSnapshot({
      content: { ...makeSnapshot().content, sceneElements: [{ id: "sceneA", type: "freedraw", isDeleted: false, points, pressures, simulatePressure: false }] },
    });
    const projection = createMeetingReadProjection({ paginator: makePaginator() });
    const sceneId = (await projection.overview(snapshot)).index.items.find((item) => item.kind === "scene")!.objectId;
    const first = await projection.readObjects(snapshot, { elementIds: [sceneId] });
    expect(first.hasMore).toBe(true);
    await expect(projection.readObjects(snapshot, { elementIds: ["missing:0"], cursor: first.nextCursor! })).rejects.toBeInstanceOf(MeetingReadContractError);

    let page = first;
    let pointNumbers = 0;
    let pressureNumbers = 0;
    while (true) {
      expect(utf8Bytes(page)).toBeLessThanOrEqual(MEETING_READ_LIMITS.jsonBytesPerPage - MEETING_READ_PROJECTION_HOST_HEADROOM_BYTES);
      for (const item of page.items) {
        if (item.recordType === "points-segment") pointNumbers += item.values.length;
        if (item.recordType === "pressures-segment") pressureNumbers += item.values.length;
      }
      if (!page.nextCursor) break;
      page = await projection.readObjects(snapshot, { elementIds: [sceneId], cursor: page.nextCursor });
    }
    expect(pointNumbers).toBe(200_000);
    expect(pressureNumbers).toBe(100_000);

    const replacement = await projection.readObjects(snapshot, { elementIds: [sceneId] });
    expect(replacement.nextCursor).not.toBeNull();
    expect(projection.releaseSnapshot(snapshot.snapshotId)).toBeGreaterThan(0);
    await expect(projection.readObjects(snapshot, { elementIds: [sceneId], cursor: replacement.nextCursor! })).rejects.toBeInstanceOf(MeetingReadContractError);
  }, 15_000);

  it("returns an explicit missing record instead of silently omitting an unknown object id", async () => {
    const snapshot = makeSnapshot();
    const projection = createMeetingReadProjection({ paginator: makePaginator() });
    const page = await projection.readObjects(snapshot, { elementIds: ["scene:999"] });
    expect(page.items).toEqual([{ recordType: "missing", objectId: "scene:999" }]);
  });

  it("resolves the complete requested subject set and rejects typed ids from another snapshot", async () => {
    const snapshot = makeSnapshot();
    const projection = createMeetingReadProjection({ paginator: makePaginator() });
    const overview = await projection.overview(snapshot);
    const requested = [overview.index.items[2]!.objectId, "missing:0", overview.index.items[0]!.objectId];
    expect(await projection.resolveSubjects(snapshot, requested)).toEqual([
      { objectId: requested[0], kind: overview.index.items[2]!.kind, nativeId: overview.index.items[2]!.nativeId, missing: false },
      { objectId: "missing:0", kind: null, nativeId: null, missing: true },
      { objectId: requested[2], kind: overview.index.items[0]!.kind, nativeId: overview.index.items[0]!.nativeId, missing: false },
    ]);

    const other = makeSnapshot({ snapshotId: "snapshot-b", contentDigest: "digest-b" });
    expect(await projection.resolveSubjects(other, [overview.index.items[0]!.objectId])).toEqual([
      { objectId: overview.index.items[0]!.objectId, kind: null, nativeId: null, missing: true },
    ]);
  });
});
