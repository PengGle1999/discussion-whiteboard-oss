import { describe, expect, it } from "vitest";
import { createMeetingReadSession } from "./meetingReadSession";
import {
  createMeetingReadSnapshotStore,
  createMeetingReadWireOverview,
  type MeetingElementBounds,
  type MeetingReadOwnerMarker,
} from "./meetingReadSnapshot";

const rectangle = (id: string, overrides: Record<string, unknown> = {}) => ({
  id, type: "rectangle", x: 1, y: 2, strokeColor: "#1b1b1f", backgroundColor: "transparent",
  fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roundness: null, roughness: 1,
  opacity: 100, width: 100, height: 50, angle: 0, seed: 1, version: 1, versionNonce: 2,
  index: "a0", isDeleted: false, groupIds: [], frameId: null, boundElements: null,
  updated: 1, link: null, locked: false, ...overrides,
});

const textElement = (id: string, text: string) => ({
  ...rectangle(id, { type: "text", width: 200, height: 30 }),
  fontSize: 20, fontFamily: 1, text, textAlign: "left", verticalAlign: "top",
  containerId: null, originalText: text, autoResize: true, lineHeight: 1.25,
});

const board = () => ({
  elements: [],
  attachments: [{
    id: "asset-a", fileName: "notes.txt", mimeType: "text/plain", extension: "txt", size: 5,
    sha256: "a".repeat(64), importedAt: "2026-09-21T00:00:00.000Z",
    writtenAt: "2026-09-21T00:00:01.000Z", storageRef: "indexeddb:attachments:asset-a",
  }],
  sourceCards: [{
    id: "source-a", attachmentId: "asset-a", collapsed: false, position: { x: 10, y: 20 },
    annotationIds: [], preview: { status: "unavailable", adapterId: null, adapterVersion: null, errorCode: null },
  }],
  selections: [], checkpoints: [],
});

const draft = (elements: readonly unknown[] = [rectangle("a")], scrollX = 0) => ({
  boardState: board(), elements,
  appState: { viewBackgroundColor: "#fff", gridSize: null, gridStep: 5, gridModeEnabled: false,
    zenModeEnabled: false, viewModeEnabled: false, scrollX, scrollY: 0,
    zoom: { value: scrollX === 0 ? 1 : 2 }, theme: "light" },
  files: {},
});

const setup = (overrides: Record<string, unknown> = {}) => {
  let time = 1_000;
  let id = 0;
  let marker: MeetingReadOwnerMarker = { workspaceId: "board-a", generationId: "generation-a", ownerEpoch: "owner-a", grantEpoch: "grant-a" };
  const session = createMeetingReadSession({ ownerInstanceId: "page-a", now: () => time });
  const released: string[] = [];
  const store = createMeetingReadSnapshotStore({
    reader: session.reader, now: () => time, createId: () => `nonce-${++id}`,
    currentOwner: () => marker, onReleaseSnapshot: (snapshotId) => released.push(snapshotId),
    ...overrides,
  });
  return {
    ...session, store, released,
    grant: () => session.host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 10_000 }),
    setTime: (value: number) => { time = value; },
    setMarker: (value: MeetingReadOwnerMarker) => { marker = value; },
    marker: () => marker,
  };
};

const bounds = (entries: Record<string, readonly [number, number, number, number]>): MeetingElementBounds => entries;

describe("createMeetingReadSnapshotStore", () => {
  it("captures through the real codec synchronously and isolates later caller mutation", async () => {
    const env = setup(); env.grant();
    const input = draft([rectangle("a")]);
    const elementBounds = bounds({ a: [1, 2, 101, 52] });
    const pending = env.store.capture({ workspaceId: "board-a", actorId: "actor-a", marker: env.marker(), draft: input, elementBounds });
    (input.boardState.attachments[0] as { fileName: string; storageRef: string }).fileName = "changed.txt";
    (input.elements[0] as { x: number }).x = 999;
    (elementBounds as Record<string, [number, number, number, number]>).a[0] = 999;
    const result = await pending;
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshot.content.sceneElements[0]).toMatchObject({ id: "a", x: 1 });
    expect(result.snapshot.content.boardState.attachments[0]).toMatchObject({ id: "asset-a", fileName: "notes.txt" });
    expect(result.snapshot.elementBounds.a).toEqual([1, 2, 101, 52]);
    expect(result.snapshot.content.boardState.attachments[0].storageRef).toBe("indexeddb:attachments:asset-a");
    expect(Object.isFrozen(result.snapshot.content)).toBe(true);
  });

  it("excludes viewport state from the content digest", async () => {
    const env = setup(); env.grant();
    const first = await env.store.capture({ workspaceId: "board-a", actorId: "actor-a", marker: env.marker(), draft: draft([rectangle("a")], 0), elementBounds: bounds({ a: [1, 2, 101, 52] }) });
    const second = await env.store.capture({ workspaceId: "board-a", actorId: "actor-a", marker: env.marker(), draft: draft([rectangle("a")], 500), elementBounds: bounds({ a: [1, 2, 101, 52] }) });
    expect(first.ok && second.ok && first.snapshot.contentDigest).toBe(second.ok ? second.snapshot.contentDigest : null);
  });

  it("fails closed without permission and drops late results after pause or owner change", async () => {
    const env = setup();
    expect(await env.store.capture({ workspaceId: "board-a", actorId: "actor-a", marker: env.marker(), draft: draft(), elementBounds: bounds({ a: [1, 2, 101, 52] }) })).toEqual({ ok: false, error: "needs-consent" });
    env.grant();
    const paused = env.store.capture({ workspaceId: "board-a", actorId: "actor-a", marker: env.marker(), draft: draft(), elementBounds: bounds({ a: [1, 2, 101, 52] }) });
    env.host.pause();
    expect(await paused).toEqual({ ok: false, error: "paused" });
    env.host.resume();
    const changedOwner = env.store.capture({ workspaceId: "board-a", actorId: "actor-a", marker: env.marker(), draft: draft(), elementBounds: bounds({ a: [1, 2, 101, 52] }) });
    env.setMarker({ ...env.marker(), ownerEpoch: "owner-b" });
    expect(await changedOwner).toEqual({ ok: false, error: "owner-changed" });
  });

  it("does not let in-place marker mutation relabel an older captured scene", async () => {
    const env = setup(); env.grant();
    const shared = env.marker() as { workspaceId: string; generationId: string; ownerEpoch: string; grantEpoch: string };
    const pending = env.store.capture({ workspaceId: "board-a", actorId: "actor-a", marker: shared, draft: draft(), elementBounds: bounds({ a: [1, 2, 101, 52] }) });
    shared.generationId = "generation-b";
    expect(await pending).toEqual({ ok: false, error: "stale-generation" });
  });

  it("reserves exact concurrent capacity and releases snapshots on explicit release and TTL", async () => {
    const env = setup({ maxSnapshots: 2, snapshotTtlMs: 100 }); env.grant();
    const input = { workspaceId: "board-a", actorId: "actor-a", marker: env.marker(), draft: draft(), elementBounds: bounds({ a: [1, 2, 101, 52] }) };
    const first = env.store.capture(input);
    const second = env.store.capture(input);
    expect(await env.store.capture(input)).toEqual({ ok: false, error: "limit-exceeded" });
    const a = await first;
    const b = await second;
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(env.store.release(a.snapshot.snapshotId)).toBe(true);
    expect(env.store.release(a.snapshot.snapshotId)).toBe(false);
    env.setTime(1_100);
    expect(env.store.get(b.snapshot.snapshotId)).toBeNull();
    expect(env.released).toEqual([a.snapshot.snapshotId, b.snapshot.snapshotId]);
  });

  it("accepts a second small capture when an existing snapshot exceeds one fifth of a tight cache", async () => {
    const env = setup({ maxSnapshots: 2, maxCacheBytes: 8_000 }); env.grant();
    const input = { workspaceId: "board-a", actorId: "actor-a", marker: env.marker(), draft: draft([textElement("a", "中".repeat(250))]), elementBounds: bounds({ a: [1, 2, 201, 32] }) };
    const first = await env.store.capture(input);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.snapshot.logicalBytes).toBeGreaterThan(1_600);
    const second = await env.store.capture(input);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(first.snapshot.logicalBytes + second.snapshot.logicalBytes).toBeLessThanOrEqual(8_000);
  });

  it("rejects a new snapshot when the logical cache budget is exceeded", async () => {
    const env = setup({ maxCacheBytes: 64 }); env.grant();
    expect(await env.store.capture({ workspaceId: "board-a", actorId: "actor-a", marker: env.marker(), draft: draft(), elementBounds: bounds({ a: [1, 2, 101, 52] }) }))
      .toEqual({ ok: false, error: "limit-exceeded" });
  });

  it("requires a fresh one-shot permission ticket for every later snapshot delivery", async () => {
    const env = setup(); env.grant();
    const result = await env.store.capture({ workspaceId: "board-a", actorId: "actor-a", marker: env.marker(), draft: draft(), elementBounds: bounds({ a: [1, 2, 101, 52] }) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const handle = env.store.beginRead(result.snapshot.snapshotId, { workspaceId: "board-a", actorId: "actor-a" });
    expect(handle).not.toBeNull();
    env.host.pause();
    expect(env.store.authorizeDelivery(handle!)).toBe(false);
    env.host.resume();
    expect(env.store.authorizeDelivery(handle!)).toBe(false);
    const fresh = env.store.beginRead(result.snapshot.snapshotId, { workspaceId: "board-a", actorId: "actor-a" });
    expect(env.store.authorizeDelivery(fresh!)).toBe(true);
    expect(env.store.authorizeDelivery(fresh!)).toBe(false);
    expect(env.store.authorizeDelivery({ ...fresh! })).toBe(false);
  });

  it("validates through one transient immutable snapshot while two retained snapshots stay owned", async () => {
    const env = setup({ maxSnapshots: 2 }); env.grant();
    const input = { workspaceId: "board-a", actorId: "actor-a", marker: env.marker(), draft: draft(), elementBounds: bounds({ a: [1, 2, 101, 52] }) };
    expect((await env.store.capture(input)).ok).toBe(true);
    expect((await env.store.capture(input)).ok).toBe(true);
    let finish!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const transient = env.store.withTransientSnapshot(input, async (snapshot) => {
      expect(Object.isFrozen(snapshot.content)).toBe(true);
      markStarted();
      await new Promise<void>((resolve) => { finish = resolve; });
      return snapshot.contentDigest;
    });
    await started;
    expect(await env.store.withTransientSnapshot(input, async () => "unexpected")).toEqual({ ok: false, error: "limit-exceeded" });
    env.host.pause(); finish();
    expect(await transient).toEqual({ ok: false, error: "paused" });
    env.host.resume();
    const current = await env.store.withTransientSnapshot(input, async (snapshot) => snapshot.contentDigest);
    expect(current.ok).toBe(true);
  });

  it("counts a transient validation candidate against the same logical byte budget", async () => {
    const env = setup({ maxSnapshots: 2, maxCacheBytes: 5_000 }); env.grant();
    const input = { workspaceId: "board-a", actorId: "actor-a", marker: env.marker(),
      draft: draft([textElement("a", "中".repeat(250))]), elementBounds: bounds({ a: [1, 2, 201, 32] }) };
    const retained = await env.store.capture(input);
    expect(retained.ok).toBe(true);
    if (!retained.ok) return;
    expect(await env.store.withTransientSnapshot(input, async () => "should-not-run")).toEqual({ ok: false, error: "limit-exceeded" });
  });
});

describe("createMeetingReadWireOverview", () => {
  it("summarises long text with an explicit chunk entry and never exposes storage references", async () => {
    const env = setup(); env.grant();
    const longText = `${"中".repeat(16_000)}😀尾`;
    const result = await env.store.capture({ workspaceId: "board-a", actorId: "actor-a", marker: env.marker(), draft: draft([textElement("text-a", longText)]), elementBounds: bounds({ "text-a": [1, 2, 201, 32] }) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const overview = createMeetingReadWireOverview(result.snapshot) as any;
    expect(overview.objects[0].text).toEqual({
      kind: "chunked", complete: false, totalUtf16Units: longText.length, totalCodePoints: Array.from(longText).length,
      chunk: { tool: "board_read_objects", input: { snapshotId: result.snapshot.snapshotId, elementIds: ["text-a"] } },
    });
    expect(JSON.stringify(overview)).not.toContain(longText);
    expect(JSON.stringify(overview)).not.toContain("storageRef");
  });
});
