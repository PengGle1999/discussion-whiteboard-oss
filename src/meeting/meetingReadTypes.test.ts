import { describe, expect, it } from "vitest";
import { MeetingReadContractError } from "./meetingReadLimits";
import { MEETING_READ_TOOL_DEFINITIONS, parseMeetingReadToolInput } from "./meetingReadTypes";

const expectProtocolRejection = (run: () => unknown) => {
  expect(run).toThrowError(MeetingReadContractError);
  try { run(); } catch (error) {
    expect(error).toMatchObject({ category: "protocol" });
  }
};

describe("parseMeetingReadToolInput", () => {
  it('accepts one positive document selector only on text requests', () => {
    const base = {snapshotId:'snap-a',assetId:'asset-a',representation:'text'};
    for (const selector of [{page:2},{sheet:2}]) expect(parseMeetingReadToolInput('board_read_asset',{...base,...selector})).toEqual({...base,...selector});
    for (const selector of [{page:0},{page:-1},{page:1.5},{page:1,sheet:1},{sheet:0}]) expectProtocolRejection(()=>parseMeetingReadToolInput('board_read_asset',{...base,...selector}));
    for (const representation of ['metadata','image']) expectProtocolRejection(()=>parseMeetingReadToolInput('board_read_asset',{...base,representation,page:1}));
  });
  it("exports one canonical strict input schema for each parser tool", () => {
    expect(MEETING_READ_TOOL_DEFINITIONS.map((definition) => definition.name)).toEqual([
      "meeting_open", "meeting_status", "board_overview", "board_read_objects", "board_read_asset",
      "board_render_region", "board_validate_read", "board_locate", "board_release_snapshot",
    ]);
    expect(new Set(MEETING_READ_TOOL_DEFINITIONS.map((definition) => definition.name)).size).toBe(9);
    for (const definition of MEETING_READ_TOOL_DEFINITIONS) {
      expect(definition.description.length).toBeGreaterThan(0);
      const schema = definition.inputSchema as { additionalProperties?: unknown; oneOf?: Array<{ additionalProperties?: unknown }> };
      if (schema.oneOf) expect(schema.oneOf.every((branch) => branch.additionalProperties === false)).toBe(true);
      else expect(schema.additionalProperties).toBe(false);
      expect(() => parseMeetingReadToolInput(definition.name, { unexpected: true })).toThrowError(MeetingReadContractError);
    }
  });
  it("accepts each current tool with a canonical exact input", () => {
    const cases = [
      ["meeting_open", { workspaceId: "board-a" }],
      ["meeting_status", { meetingId: "meeting-a" }],
      ["board_overview", { meetingId: "meeting-a" }],
      ["board_read_objects", { snapshotId: "snap-a", elementIds: ["a", "b"] }],
      ["board_read_objects", { snapshotId: "snap-a", region: { x: -1.5, y: 2, width: 30, height: 40 }, cursor: "cursor-a" }],
      ["board_read_asset", { snapshotId: "snap-a", assetId: "asset-a", representation: "text", range: { startUtf16: 1, lengthUtf16: 5 } }],
      ["board_render_region", { snapshotId: "snap-a", elementIds: ["a"], targetPixels: { width: 800, height: 600 } }],
      ["board_validate_read", { snapshotId: "snap-a", dependencySetId: "deps-a" }],
      ["board_locate", { snapshotId: "snap-a", anchor: { kind: "text-range", snapshotId: "snap-a", workspaceId: "board-a", elementId: "text-a", startUtf16: 1, endUtf16: 3 } }],
      ["board_release_snapshot", { snapshotId: "snap-a" }],
    ] as const;

    for (const [tool, input] of cases) {
      expect(parseMeetingReadToolInput(tool, input)).toEqual(input);
    }
  });

  it("accepts an exact overview continuation only when snapshot and cursor are paired", () => {
    expect(parseMeetingReadToolInput("board_overview", {
      meetingId: "meeting-a", snapshotId: "snapshot-a", cursor: "cursor-a",
    })).toEqual({ meetingId: "meeting-a", snapshotId: "snapshot-a", cursor: "cursor-a" });
    expectProtocolRejection(() => parseMeetingReadToolInput("board_overview", { meetingId: "meeting-a", cursor: "cursor-a" }));
    expectProtocolRejection(() => parseMeetingReadToolInput("board_overview", { meetingId: "meeting-a", snapshotId: "snapshot-a" }));
    expectProtocolRejection(() => parseMeetingReadToolInput("board_overview", {
      meetingId: "meeting-a", snapshotId: "snapshot-a", cursor: "cursor-a", extra: true,
    }));
  });

  it("rejects caller-supplied authority and every extra key", () => {
    expectProtocolRejection(() => parseMeetingReadToolInput("meeting_open", {
      workspaceId: "board-a", actorId: "caller-picked",
    }));
    expectProtocolRejection(() => parseMeetingReadToolInput("meeting_status", {
      meetingId: "meeting-a", extra: true,
    }));
  });

  it("rejects accessors, symbols, and proxies without invoking getters", () => {
    let getterCalls = 0;
    const accessor = Object.defineProperty({}, "workspaceId", {
      enumerable: true,
      get: () => { getterCalls += 1; return "board-a"; },
    });
    expectProtocolRejection(() => parseMeetingReadToolInput("meeting_open", accessor));
    expect(getterCalls).toBe(0);

    expectProtocolRejection(() => parseMeetingReadToolInput("meeting_open", {
      workspaceId: "board-a", [Symbol("hidden")]: true,
    }));
    expectProtocolRejection(() => parseMeetingReadToolInput("meeting_open", new Proxy({}, {
      ownKeys: () => { throw new Error("hostile"); },
    })));

    const ids = ["a"];
    Object.defineProperty(ids, "4294967295", {
      enumerable: true,
      get: () => { getterCalls += 1; return "hidden"; },
    });
    expectProtocolRejection(() => parseMeetingReadToolInput("board_read_objects", { snapshotId: "snap-a", elementIds: ids }));
    expect(getterCalls).toBe(0);
  });

  it("rejects unsafe numbers, malformed IDs, and ambiguous selectors", () => {
    expectProtocolRejection(() => parseMeetingReadToolInput("meeting_open", { workspaceId: "" }));
    expectProtocolRejection(() => parseMeetingReadToolInput("meeting_open", { workspaceId: "x".repeat(257) }));
    expectProtocolRejection(() => parseMeetingReadToolInput("board_read_objects", {
      snapshotId: "snap-a", elementIds: ["a"], region: { x: 0, y: 0, width: 1, height: 1 },
    }));
    expectProtocolRejection(() => parseMeetingReadToolInput("board_render_region", {
      snapshotId: "snap-a", region: { x: Number.MAX_VALUE, y: 0, width: 1, height: 1 }, targetPixels: { width: 10, height: 10 },
    }));
    expectProtocolRejection(() => parseMeetingReadToolInput("board_render_region", {
      snapshotId: "snap-a", region: { x: Number.MAX_SAFE_INTEGER, y: 0, width: 1, height: 1 }, targetPixels: { width: 10, height: 10 },
    }));
    expectProtocolRejection(() => parseMeetingReadToolInput("board_read_asset", {
      snapshotId: "snap-a", assetId: "asset-a", representation: "text", range: { startUtf16: Number.MAX_SAFE_INTEGER + 1, lengthUtf16: 1 },
    }));
  });

  it("copies and freezes accepted input instead of retaining caller objects", () => {
    const elementIds = ["a", "b"];
    const parsed = parseMeetingReadToolInput("board_read_objects", {
      snapshotId: "snap-a", elementIds,
    }) as { snapshotId: string; elementIds: readonly string[] };
    elementIds[0] = "changed";
    expect(parsed.elementIds).toEqual(["a", "b"]);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.elementIds)).toBe(true);
  });

  it("accepts only current anchor capabilities and keeps UTF-16 text offsets explicit", () => {
    const anchors = [
      { kind: "element", snapshotId: "snap-a", workspaceId: "board-a", elementIds: ["a"] },
      { kind: "board-region", snapshotId: "snap-a", workspaceId: "board-a", region: { x: 0, y: 0, width: 10, height: 20 } },
      { kind: "text-range", snapshotId: "snap-a", workspaceId: "board-a", elementId: "text-a", startUtf16: 1, endUtf16: 3 },
      { kind: "text-range", snapshotId: "snap-a", workspaceId: "board-a", assetId: "asset-a", assetVersion: "v1", startUtf16: 1, endUtf16: 3 },
      { kind: "image-region", snapshotId: "snap-a", workspaceId: "board-a", assetId: "asset-a", assetVersion: "v1", region: { x: 0, y: 0, width: 1, height: 1 } },
    ];
    for (const anchor of anchors) {
      expect(parseMeetingReadToolInput("board_locate", { snapshotId: "snap-a", anchor })).toEqual({ snapshotId: "snap-a", anchor });
    }
    expectProtocolRejection(() => parseMeetingReadToolInput("board_locate", {
      snapshotId: "snap-a", anchor: { kind: "page", snapshotId: "snap-a", workspaceId: "board-a", page: 1 },
    }));
    expectProtocolRejection(() => parseMeetingReadToolInput("board_locate", {
      snapshotId: "snap-a", anchor: { kind: "element", snapshotId: "snap-b", workspaceId: "board-a", elementIds: ["a"] },
    }));
    expectProtocolRejection(() => parseMeetingReadToolInput("board_locate", {
      snapshotId: "snap-a", anchor: { kind: "text-range", snapshotId: "snap-a", workspaceId: "board-a", elementId: "text-a", assetId: "asset-a", assetVersion: "v1", startUtf16: 0, endUtf16: 1 },
    }));
  });
});
