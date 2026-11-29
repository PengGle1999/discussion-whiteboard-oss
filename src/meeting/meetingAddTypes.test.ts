import { describe, expect, it, vi } from "vitest";
import { MEETING_ADD_TOOL_DEFINITION, parseBoardAddInput } from "./meetingAddTypes";

const input = () => ({ meetingId: "meeting_A", operationId: "op_1", snapshotId: "snapshot:a.1", dependencySetIds: ["dep:a.1"], items: [{ key: "a", type: "rectangle", x: 0, y: -1, width: 100, height: 50 }] });
describe("board_add contract", () => {
  it("accepts a detached deeply frozen mixed batch and forward shape bindings", () => {
    const value = { ...input(), items: [
      { key: "arrow", type: "arrow", x: 0, y: 0, points: [[0, 0], [10, 20]], endKey: "a" },
      ...input().items,
      { key: "text", type: "text", x: 2, y: 3, text: "Hello 中文 😀", fontSize: 96 },
      { key: "image", type: "image", x: 0, y: 0, materialId: "image:1", width: 1, height: 1 },
      { key: "source", type: "source-card", x: 0, y: 0, materialId: "doc:1" },
      { key: "diamond", type: "diamond", x: 0, y: 0, width: 1, height: 1, label: "" },
      { key: "ellipse", type: "ellipse", x: 0, y: 0, width: 1, height: 1 },
    ] };
    const parsed = parseBoardAddInput(value);
    expect(parsed).toEqual(value);
    expect(parsed.items).not.toBe(value.items);
    expect(Object.isFrozen(parsed.items[0])).toBe(true);
    if (parsed.items[0].type === "arrow") expect(Object.isFrozen(parsed.items[0].points[0])).toBe(true);
    expect(Object.isFrozen(parsed.dependencySetIds)).toBe(true);
  });
  it.each([
    { meetingId: "bad:id" }, { meetingId: "good\n" }, { operationId: "a".repeat(65) }, { snapshotId: "x\n" },
    { dependencySetIds: [] }, { dependencySetIds: ["a", "a"] }, { items: [] },
    { items: Array.from({ length: 65 }, (_, i) => ({ ...input().items[0], key: String(i) })) },
    { items: [input().items[0], input().items[0]] },
    ...[{ x: Infinity }, { y: 1_000_001 }, { width: 0 }, { height: 100_001 }, { unknown: true }, { label: "\ud800" }].map(patch => ({ items: [{ ...input().items[0], ...patch }] })),
    { items: [{ key: "t", type: "text", x: 0, y: 0, text: "" }] },
    { items: [{ key: "t", type: "text", x: 0, y: 0, text: "ok", fontSize: 11 }] },
    { items: [{ key: "r", type: "arrow", x: 0, y: 0, points: [[0, 0], [1, 1]], endKey: "missing" }] },
    { items: [{ key: "r", type: "arrow", x: 0, y: 0, points: [[0, 0], [1, 1]], endKey: "r" }] },
    { items: Array.from({ length: 5 }, (_, i) => ({ key: String(i), type: "text", x: 0, y: 0, text: "a".repeat(4096) })) },
  ])("rejects invalid fields %j", patch => expect(() => parseBoardAddInput({ ...input(), ...patch })).toThrow("invalid-add-input"));
  it("rejects accessors without invoking them, symbols, exotic prototypes and sparse arrays", () => {
    const getter = vi.fn(() => "meeting_A");
    const accessor = Object.defineProperty(input(), "meetingId", { enumerable: true, get: getter });
    for (const value of [accessor, { ...input(), [Symbol()]: 1 }, Object.assign(Object.create({}), input()), { ...input(), items: new Array(1) }]) {
      expect(() => parseBoardAddInput(value)).toThrow("invalid-add-input");
    }
    expect(getter).not.toHaveBeenCalled();
  });
  it("rejects huge input without invoking serialization hooks", () => {
    const toJSON = vi.fn();
    expect(() => parseBoardAddInput({ ...input(), toJSON, extra: "x".repeat(150_000) })).toThrow("invalid-add-input");
    expect(toJSON).not.toHaveBeenCalled();
  });
  it("rejects nested accessors and array decorations without reading them", () => {
    const getter = vi.fn(() => 0);
    const points = [[0, 0], [1, 1]];
    Object.defineProperty(points[0], "0", { get: getter, enumerable: true });
    expect(() => parseBoardAddInput({ ...input(), items: [{ key: "r", type: "arrow", x: 0, y: 0, points }] })).toThrow("invalid-add-input");
    expect(getter).not.toHaveBeenCalled();
    const dependencies = Object.assign(["dep"], { extra: true });
    expect(() => parseBoardAddInput({ ...input(), dependencySetIds: dependencies })).toThrow("invalid-add-input");
  });
  it("accepts a large bounded Unicode material batch and rejects oversized text", () => {
    const items = Array.from({ length: 64 }, (_, i) => ({ key: String(i), type: "source-card", x: 0, y: 0, materialId: "😀".repeat(128) }));
    // Material IDs count toward input bytes but not the text aggregate.
    expect(parseBoardAddInput({ ...input(), items }).items).toHaveLength(64);
    expect(() => parseBoardAddInput({ ...input(), items: [{ key: "t", type: "text", x: 0, y: 0, text: "x".repeat(4097) }] })).toThrow("invalid-add-input");
  });
  it("exposes a closed board_add schema", () => {
    expect(MEETING_ADD_TOOL_DEFINITION.name).toBe("board_add");
    expect(MEETING_ADD_TOOL_DEFINITION.inputSchema.additionalProperties).toBe(false);
  });
  it("rejects trailing newlines in material IDs in both parser and schema", () => {
    const schema = MEETING_ADD_TOOL_DEFINITION.inputSchema as unknown as { properties: { items: { items: { oneOf: { properties: Record<string, { pattern?: string }> }[] } } } };
    const materialSchemas = schema.properties.items.items.oneOf.filter(variant => variant.properties.materialId);
    expect(materialSchemas).toHaveLength(2);
    for (const variant of materialSchemas) {
      expect(new RegExp(variant.properties.materialId.pattern!, "u").test("material\n")).toBe(false);
      expect(new RegExp(variant.properties.materialId.pattern!, "u").test("material:😀")).toBe(true);
    }
    expect(() => parseBoardAddInput({ ...input(), items: [{ key: "s", type: "source-card", x: 0, y: 0, materialId: "material\n" }] })).toThrow("invalid-add-input");
  });
});
