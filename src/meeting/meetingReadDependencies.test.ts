import { describe, expect, it } from "vitest";
import { createMeetingReadSession } from "./meetingReadSession";
import { createMeetingReadSnapshotStore, type MeetingReadOwnerMarker } from "./meetingReadSnapshot";
import { createMeetingReadDependencySet, validateMeetingReadDependency } from "./meetingReadDependencies";

const element = (id: string, x: number, text = id, overrides: Record<string, unknown> = {}) => ({
  id, type: "text", x, y: 0, strokeColor: "#111", backgroundColor: "transparent", fillStyle: "solid",
  strokeWidth: 1, strokeStyle: "solid", roundness: null, roughness: 1, opacity: 100, width: 10,
  height: 10, angle: 0, seed: 1, version: 1, versionNonce: 2, index: `a${id}`, isDeleted: false,
  groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: false,
  fontSize: 20, fontFamily: 1, text, textAlign: "left", verticalAlign: "top", containerId: null,
  originalText: text, autoResize: true, lineHeight: 1.25, ...overrides,
});

const shape = (id: string, x: number, overrides: Record<string, unknown> = {}) => ({
  id, type: "rectangle", x, y: 0, strokeColor: "#111", backgroundColor: "transparent", fillStyle: "solid",
  strokeWidth: 1, strokeStyle: "solid", roundness: null, roughness: 1, opacity: 100, width: 10,
  height: 10, angle: 0, seed: 1, version: 1, versionNonce: 2, index: `s${id}`, isDeleted: false,
  groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: false, ...overrides,
});

const emptyBoard = () => ({ elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [] });

const capture = async (input: {
  elements: readonly Record<string, unknown>[];
  bounds: Record<string, readonly [number, number, number, number]>;
  boardState?: ReturnType<typeof emptyBoard> | any;
  generationId?: string;
  files?: Record<string, unknown>;
  background?: string;
}) => {
  const marker: MeetingReadOwnerMarker = { workspaceId: "board-a", generationId: input.generationId ?? "generation-a", ownerEpoch: "owner-a", grantEpoch: "grant-a" };
  const session = createMeetingReadSession({ ownerInstanceId: "owner-a", now: () => 1_000 });
  session.host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 10_000 });
  let id = 0;
  const store = createMeetingReadSnapshotStore({ reader: session.reader, now: () => 1_000, createId: () => `nonce-${++id}`, currentOwner: () => marker });
  const result = await store.capture({
    workspaceId: "board-a", actorId: "actor-a", marker,
    draft: { boardState: input.boardState ?? emptyBoard(), elements: input.elements,
      appState: { viewBackgroundColor: input.background ?? "#fff", gridSize: null, gridStep: 5, gridModeEnabled: false,
        zenModeEnabled: false, viewModeEnabled: false, scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: "light" }, files: input.files ?? {} },
    elementBounds: input.bounds,
  });
  if (!result.ok) throw new Error(result.error);
  return result.snapshot;
};

describe("meeting read dependencies", () => {
  it("tracks typed subjects without widening an A read to unrelated B or collapsing asset and file namespaces", async () => {
    const boardState = { ...emptyBoard(), attachments: [{ id: "shared", fileName: "a.png", mimeType: "image/png", extension: "png", size: 1,
      sha256: "a".repeat(64), importedAt: "2026-09-21T00:00:00.000Z", writtenAt: "2026-09-21T00:00:01.000Z", storageRef: "indexeddb:attachments:shared" }] };
    const image = shape("image", 200, { type: "image", fileId: "shared", status: "saved", scale: [1, 1], crop: null });
    const original = await capture({ elements: [element("a", 0, "A"), element("b", 100, "B"), image], bounds: { a: [0, 0, 10, 10], b: [100, 0, 110, 10], image: [200, 0, 210, 10] }, boardState,
      files: { shared: { id: "shared", mimeType: "image/png", dataURL: "data:image/png;base64,AA==", created: 1 } } });
    const dependency = await createMeetingReadDependencySet({ dependencySetId: "typed-a", snapshot: original, query: { kind: "subjects", subjects: [
      { objectId: "scene:opaque-a", kind: "scene", nativeId: "a", missing: false },
      { objectId: "attachment:opaque", kind: "attachment", nativeId: "shared", missing: false },
      { objectId: "scene-file:opaque", kind: "scene-file", nativeId: "shared", missing: false },
    ] } });
    expect(Object.keys(dependency.objectDigests)).toEqual(["a"]);
    expect(dependency.assetDigests).toEqual({ shared: "a".repeat(64) });
    expect(dependency.sceneFileDigests.shared).toMatch(/^[a-f0-9]{64}$/u);
    const changedB = await capture({ elements: [element("a", 0, "A"), element("b", 100, "changed B"), image], bounds: { a: [0, 0, 10, 10], b: [100, 0, 110, 10], image: [200, 0, 210, 10] }, boardState,
      files: original.content.sceneFiles });
    expect(await validateMeetingReadDependency({ dependency, current: changedB })).toEqual({ status: "current", changedIds: [] });
    const changedMetadata = structuredClone(boardState); changedMetadata.attachments[0].fileName = "renamed.png";
    const metadataSnapshot = await capture({ elements: [element("a", 0, "A"), element("b", 100, "B"), image],
      bounds: { a: [0, 0, 10, 10], b: [100, 0, 110, 10], image: [200, 0, 210, 10] }, boardState: changedMetadata,
      files: original.content.sceneFiles });
    expect(await validateMeetingReadDependency({ dependency, current: metadataSnapshot })).toEqual({ status: "changed", changedIds: ["shared"] });
    const changedAsset = structuredClone(boardState); changedAsset.attachments[0].sha256 = "b".repeat(64);
    const changedA = await capture({ elements: [element("a", 0, "changed A"), element("b", 100, "B"), image], bounds: { a: [0, 0, 10, 10], b: [100, 0, 110, 10], image: [200, 0, 210, 10] }, boardState: changedAsset,
      files: { shared: { id: "shared", mimeType: "image/png", dataURL: "data:image/png;base64,AQ==", created: 1 } } });
    expect(await validateMeetingReadDependency({ dependency, current: changedA })).toEqual({ status: "changed", changedIds: ["a", "file:shared", "shared"] });
  });
  it("tracks a typed selection through its source card and attachment without widening to other sources", async () => {
    const boardState = { ...emptyBoard(),
      attachments: [
        { id: "asset-a", fileName: "a.txt", mimeType: "text/plain", extension: "txt", size: 1, sha256: "a".repeat(64), importedAt: "2026-09-21T00:00:00.000Z", writtenAt: "2026-09-21T00:00:01.000Z", storageRef: "indexeddb:attachments:asset-a" },
        { id: "asset-b", fileName: "b.txt", mimeType: "text/plain", extension: "txt", size: 1, sha256: "b".repeat(64), importedAt: "2026-09-21T00:00:00.000Z", writtenAt: "2026-09-21T00:00:01.000Z", storageRef: "indexeddb:attachments:asset-b" },
      ],
      sourceCards: [
        { id: "source-a", attachmentId: "asset-a", collapsed: false, position: { x: 1, y: 2 }, annotationIds: [], preview: { status: "unavailable", adapterId: null, adapterVersion: null, errorCode: null } },
        { id: "source-b", attachmentId: "asset-b", collapsed: false, position: { x: 3, y: 4 }, annotationIds: [], preview: { status: "unavailable", adapterId: null, adapterVersion: null, errorCode: null } },
      ],
      selections: [{ id: "selection-a", sourceCardId: "source-a", start: 0, end: 1, selectedText: "x", createdAt: "2026-09-21T00:00:02.000Z" }],
    };
    const original = await capture({ elements: [], bounds: {}, boardState });
    const dependency = await createMeetingReadDependencySet({ dependencySetId: "selection-a", snapshot: original, query: { kind: "subjects", subjects: [
      { objectId: "selection:opaque", kind: "selection", nativeId: "selection-a", missing: false },
    ] } });
    expect(Object.keys(dependency.sourceCardDigests)).toEqual(["source-a"]);
    expect(Object.keys(dependency.assetDigests)).toEqual(["asset-a"]);
    const unrelated = structuredClone(boardState); unrelated.attachments[1].fileName = "unrelated.txt";
    expect(await validateMeetingReadDependency({ dependency, current: await capture({ elements: [], bounds: {}, boardState: unrelated }) }))
      .toEqual({ status: "current", changedIds: [] });
    const changed = structuredClone(boardState); changed.attachments[0].mimeType = "text/markdown";
    expect(await validateMeetingReadDependency({ dependency, current: await capture({ elements: [], bounds: {}, boardState: changed }) }))
      .toEqual({ status: "changed", changedIds: ["asset-a"] });
  });
  it("keeps an object read current across unrelated changes and reports changed or missing targets", async () => {
    const original = await capture({ elements: [element("a", 0, "A"), element("b", 100, "B")], bounds: { a: [0, 0, 10, 10], b: [100, 0, 110, 10] } });
    const dependency = await createMeetingReadDependencySet({ dependencySetId: "dep-a", snapshot: original, query: { kind: "objects", objectIds: ["a"] } });
    const unrelated = await capture({ elements: [element("a", 0, "A"), element("b", 100, "changed B")], bounds: { a: [0, 0, 10, 10], b: [100, 0, 110, 10] } });
    expect(await validateMeetingReadDependency({ dependency, current: unrelated })).toEqual({ status: "current", changedIds: [] });
    const changed = await capture({ elements: [element("a", 0, "changed A"), element("b", 100, "B")], bounds: { a: [0, 0, 10, 10], b: [100, 0, 110, 10] } });
    expect(await validateMeetingReadDependency({ dependency, current: changed })).toEqual({ status: "changed", changedIds: ["a"] });
    const missing = await capture({ elements: [element("b", 100, "B")], bounds: { b: [100, 0, 110, 10] } });
    expect(await validateMeetingReadDependency({ dependency, current: missing })).toEqual({ status: "missing", changedIds: ["a"] });
  });

  it("tracks region membership, movement into the region, and z-order", async () => {
    const original = await capture({ elements: [element("a", 0), element("b", 100)], bounds: { a: [0, 0, 10, 10], b: [100, 0, 110, 10] } });
    const dependency = await createMeetingReadDependencySet({ dependencySetId: "dep-region", snapshot: original, query: { kind: "region", region: { x: -1, y: -1, width: 20, height: 20 } } });
    expect(dependency.membershipIds).toEqual(["a"]);
    const movedIn = await capture({ elements: [element("a", 0), element("b", 5)], bounds: { a: [0, 0, 10, 10], b: [5, 0, 15, 10] } });
    expect(await validateMeetingReadDependency({ dependency, current: movedIn })).toEqual({ status: "changed", changedIds: ["b"] });

    const both = await capture({ elements: [element("a", 0), element("b", 5)], bounds: { a: [0, 0, 10, 10], b: [5, 0, 15, 10] } });
    const bothDependency = await createMeetingReadDependencySet({ dependencySetId: "dep-both", snapshot: both, query: { kind: "region", region: { x: -1, y: -1, width: 20, height: 20 } } });
    const reordered = await capture({ elements: [element("b", 5), element("a", 0)], bounds: { a: [0, 0, 10, 10], b: [5, 0, 15, 10] } });
    expect((await validateMeetingReadDependency({ dependency: bothDependency, current: reordered })).status).toBe("changed");
  });

  it("includes binding relations, whole-board membership, source cards, and asset SHA", async () => {
    const boardState = {
      ...emptyBoard(),
      attachments: [{ id: "asset-a", fileName: "a.txt", mimeType: "text/plain", extension: "txt", size: 1,
        sha256: "a".repeat(64), importedAt: "2026-09-21T00:00:00.000Z", writtenAt: "2026-09-21T00:00:01.000Z", storageRef: "indexeddb:attachments:asset-a" }],
      sourceCards: [{ id: "source-a", attachmentId: "asset-a", collapsed: false, position: { x: 1, y: 2 }, annotationIds: [],
        preview: { status: "unavailable", adapterId: null, adapterVersion: null, errorCode: null } }],
      selections: [{ id: "selection-a", sourceCardId: "source-a", start: 0, end: 1, selectedText: "x", createdAt: "2026-09-21T00:00:02.000Z" }],
      elements: [{ id: "card-a", kind: "proposal", text: "card", sourceIds: ["source-a"], createdAt: "2026-09-21T00:00:00.000Z" }],
    };
    const original = await capture({
      elements: [shape("a", 0, { boundElements: [{ id: "label", type: "text" }] }), element("label", 50, "label", { containerId: "a" })],
      bounds: { a: [0, 0, 10, 10], label: [50, 0, 60, 10] }, boardState,
    });
    const dependency = await createMeetingReadDependencySet({ dependencySetId: "dep-all", snapshot: original, query: { kind: "objects", objectIds: ["a", "card-a"] } });
    expect(Object.keys(dependency.objectDigests).sort()).toEqual(["a", "card-a", "label"]);
    expect(Object.keys(dependency.sourceCardDigests)).toEqual(["source-a"]);
    expect(Object.keys(dependency.selectionDigests)).toEqual(["selection-a"]);
    expect(dependency.assetDigests).toEqual({ "asset-a": "a".repeat(64) });

    const changedBoard = structuredClone(boardState);
    changedBoard.attachments[0].sha256 = "b".repeat(64);
    const changed = await capture({
      elements: [shape("a", 0, { boundElements: [{ id: "label", type: "text" }] }), element("label", 50, "changed label", { containerId: "a" })],
      bounds: { a: [0, 0, 10, 10], label: [50, 0, 60, 10] }, boardState: changedBoard,
    });
    expect(await validateMeetingReadDependency({ dependency, current: changed })).toEqual({ status: "changed", changedIds: ["asset-a", "label"] });

    const changedSelectionBoard = structuredClone(boardState);
    changedSelectionBoard.selections[0].selectedText = "y";
    const changedSelection = await capture({
      elements: [shape("a", 0, { boundElements: [{ id: "label", type: "text" }] }), element("label", 50, "label", { containerId: "a" })],
      bounds: { a: [0, 0, 10, 10], label: [50, 0, 60, 10] }, boardState: changedSelectionBoard,
    });
    expect(await validateMeetingReadDependency({ dependency, current: changedSelection })).toEqual({ status: "changed", changedIds: ["selection:selection-a"] });

    const addedSelectionBoard = structuredClone(boardState);
    addedSelectionBoard.selections.push({ id: "selection-b", sourceCardId: "source-a", start: 1, end: 2, selectedText: "y", createdAt: "2026-09-21T00:00:03.000Z" });
    const addedSelection = await capture({
      elements: [shape("a", 0, { boundElements: [{ id: "label", type: "text" }] }), element("label", 50, "label", { containerId: "a" })],
      bounds: { a: [0, 0, 10, 10], label: [50, 0, 60, 10] }, boardState: addedSelectionBoard,
    });
    expect(await validateMeetingReadDependency({ dependency, current: addedSelection })).toEqual({ status: "changed", changedIds: ["selection:selection-b"] });

    const unrelatedSourceBoard = structuredClone(boardState);
    unrelatedSourceBoard.attachments.push({ ...unrelatedSourceBoard.attachments[0], id: "asset-b", storageRef: "indexeddb:attachments:asset-b" });
    unrelatedSourceBoard.sourceCards.push({ ...unrelatedSourceBoard.sourceCards[0], id: "source-b", attachmentId: "asset-b" });
    unrelatedSourceBoard.selections.push({ id: "selection-b", sourceCardId: "source-b", start: 0, end: 1, selectedText: "z", createdAt: "2026-09-21T00:00:03.000Z" });
    const unrelatedSelection = await capture({
      elements: [shape("a", 0, { boundElements: [{ id: "label", type: "text" }] }), element("label", 50, "label", { containerId: "a" })],
      bounds: { a: [0, 0, 10, 10], label: [50, 0, 60, 10] }, boardState: unrelatedSourceBoard,
    });
    expect(await validateMeetingReadDependency({ dependency, current: unrelatedSelection })).toEqual({ status: "current", changedIds: [] });

    const all = await createMeetingReadDependencySet({ dependencySetId: "dep-board", snapshot: original, query: { kind: "all" } });
    const withNew = await capture({ elements: [...original.content.sceneElements, element("new", 200)], bounds: { ...original.elementBounds, new: [200, 0, 210, 10] }, boardState });
    expect(await validateMeetingReadDependency({ dependency: all, current: withNew })).toEqual({ status: "changed", changedIds: ["new"] });
  });

  it("resolves key-point sourceIds through scene objects and retains dangling relations as missing evidence", async () => {
    const boardState = { ...emptyBoard(), elements: [
      { id: "card-a", kind: "proposal", text: "from shape", sourceIds: ["shape-a"], createdAt: "2026-09-21T00:00:00.000Z" },
      { id: "card-b", kind: "question", text: "dangling", sourceIds: ["gone"], createdAt: "2026-09-21T00:00:01.000Z" },
    ] };
    const snapshot = await capture({ elements: [shape("shape-a", 0)], bounds: { "shape-a": [0, 0, 10, 10] }, boardState });
    const linked = await createMeetingReadDependencySet({ dependencySetId: "dep-linked", snapshot, query: { kind: "objects", objectIds: ["card-a"] } });
    expect(Object.keys(linked.objectDigests).sort()).toEqual(["card-a", "shape-a"]);
    const dangling = await createMeetingReadDependencySet({ dependencySetId: "dep-dangling", snapshot, query: { kind: "objects", objectIds: ["card-b"] } });
    expect(dangling.missingIds).toEqual(["gone"]);
    expect(await validateMeetingReadDependency({ dependency: dangling, current: snapshot })).toEqual({ status: "missing", changedIds: ["gone"] });
  });

  it("invalidates dependencies across workspace generation changes", async () => {
    const original = await capture({ elements: [element("a", 0)], bounds: { a: [0, 0, 10, 10] } });
    const dependency = await createMeetingReadDependencySet({ dependencySetId: "dep-a", snapshot: original, query: { kind: "objects", objectIds: ["a"] } });
    const otherGeneration = await capture({ elements: [element("a", 0)], bounds: { a: [0, 0, 10, 10] }, generationId: "generation-b" });
    expect(await validateMeetingReadDependency({ dependency, current: otherGeneration })).toEqual({ status: "invalidated", changedIds: [] });
  });

  it("tracks the fixed snapshot bytes behind inline image elements", async () => {
    const image = shape("image-a", 0, { type: "image", fileId: "file-a", status: "saved", scale: [1, 1], crop: null });
    const original = await capture({ elements: [image], bounds: { "image-a": [0, 0, 10, 10] }, files: {
      "file-a": { id: "file-a", mimeType: "image/png", dataURL: "data:image/png;base64,AA==", created: 1 },
    } });
    const dependency = await createMeetingReadDependencySet({ dependencySetId: "dep-image", snapshot: original, query: { kind: "objects", objectIds: ["image-a"] } });
    expect(dependency.sceneFileDigests["file-a"]).toMatch(/^[a-f0-9]{64}$/u);
    const changed = await capture({ elements: [image], bounds: { "image-a": [0, 0, 10, 10] }, files: {
      "file-a": { id: "file-a", mimeType: "image/png", dataURL: "data:image/png;base64,AQ==", created: 1 },
    } });
    expect(await validateMeetingReadDependency({ dependency, current: changed })).toEqual({ status: "changed", changedIds: ["file:file-a"] });
  });

  it("keeps attachment and scene-file namespaces separate and tracks all membership", async () => {
    const boardState = { ...emptyBoard(), attachments: [{ id: "file-a", fileName: "a.png", mimeType: "image/png", extension: "png", size: 1,
      sha256: "a".repeat(64), importedAt: "2026-09-21T00:00:00.000Z", writtenAt: "2026-09-21T00:00:01.000Z", storageRef: "indexeddb:attachments:file-a" }] };
    const image = shape("image-a", 0, { type: "image", fileId: "file-a", status: "saved", scale: [1, 1], crop: null });
    const files = { "file-a": { id: "file-a", mimeType: "image/png", dataURL: "data:image/png;base64,AA==", created: 1 } };
    const original = await capture({ elements: [image], bounds: { "image-a": [0, 0, 10, 10] }, files, boardState });
    const dependency = await createMeetingReadDependencySet({ dependencySetId: "dep-all-assets", snapshot: original, query: { kind: "all" } });
    expect(dependency.assetDigests["file-a"]).toBe("a".repeat(64));
    expect(dependency.sceneFileDigests["file-a"]).toMatch(/^[a-f0-9]{64}$/u);
    const changedBoard = structuredClone(boardState); changedBoard.attachments[0].sha256 = "b".repeat(64);
    const changed = await capture({ elements: [image], bounds: { "image-a": [0, 0, 10, 10] }, files, boardState: changedBoard });
    expect(await validateMeetingReadDependency({ dependency, current: changed })).toEqual({ status: "changed", changedIds: ["file-a"] });

    const addedBoard = structuredClone(boardState);
    addedBoard.attachments.push({ ...addedBoard.attachments[0], id: "new-asset", storageRef: "indexeddb:attachments:new-asset" });
    const added = await capture({ elements: [image], bounds: { "image-a": [0, 0, 10, 10] }, files, boardState: addedBoard });
    expect(await validateMeetingReadDependency({ dependency, current: added })).toEqual({ status: "changed", changedIds: ["attachment:new-asset"] });
  });

  it("treats render state as a dependency for region reads without using viewport state", async () => {
    const original = await capture({ elements: [shape("a", 0)], bounds: { a: [0, 0, 10, 10] }, background: "#fff" });
    const dependency = await createMeetingReadDependencySet({ dependencySetId: "dep-render", snapshot: original, query: { kind: "region", region: { x: -1, y: -1, width: 20, height: 20 } } });
    const changed = await capture({ elements: [shape("a", 0)], bounds: { a: [0, 0, 10, 10] }, background: "#000" });
    expect(await validateMeetingReadDependency({ dependency, current: changed })).toEqual({ status: "changed", changedIds: ["render-state"] });
  });
});
