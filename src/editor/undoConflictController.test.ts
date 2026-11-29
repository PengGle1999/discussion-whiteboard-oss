import { describe, expect, it } from "vitest";
import type { HistoryImpact, HistoryImpactValue } from "./historyImpact";
import { classifyHistoryConflict, type HistoryConflictInput } from "./undoConflictController";

const n = (value: number): HistoryImpactValue => ({ type: "number", value });
const s = (value: string): HistoryImpactValue => ({ type: "string", value });
const obj = (...entries: Array<[string, HistoryImpactValue]>): HistoryImpactValue => ({
  type: "object",
  entries: entries.map(([key, value]) => ({ key, value })),
});
const impact = (id: string, path: string, before: HistoryImpactValue,
  after: HistoryImpactValue, kind: "added" | "removed" | "updated" = "updated"): HistoryImpact => ({
  elements: [{ id, kind, fields: [{ path, before, after }] }],
  appState: [],
});
const appImpact = (path: string, before: HistoryImpactValue,
  after: HistoryImpactValue): HistoryImpact => ({
  elements: [], appState: [{ path, before, after }],
});
const ai = (sequence: number, eventImpact: HistoryImpact,
  eventId = `ai-${sequence}`): HistoryConflictInput["committedAiWrites"][number] => ({
  eventId, sessionId: "session-1", sequence, kind: "external",
  source: { actor: "ai", origin: "external", operationId: `operation-${sequence}` },
  impact: eventImpact, impactDigest: `impact-${sequence}`,
});
type PreviewEntry = HistoryConflictInput["preview"]["consumedEntries"][number];
type MutablePreviewEntry = { -readonly [Key in keyof PreviewEntry]: PreviewEntry[Key] };
type Preview = HistoryConflictInput["preview"];
type MutablePreview = Omit<Preview, "direction" | "consumedEntries"> & {
  direction: Preview["direction"];
  consumedEntries: MutablePreviewEntry[];
};
type Coverage = HistoryConflictInput["coverage"];
type MutableInput = Omit<HistoryConflictInput, "preview" | "committedAiWrites" | "coverage"> & {
  preview: MutablePreview;
  committedAiWrites: Array<HistoryConflictInput["committedAiWrites"][number]>;
  coverage: { -readonly [Key in keyof Coverage]: Coverage[Key] };
};
const base = (previewImpact: HistoryImpact): MutableInput => ({
  preview: {
    token: { id: "preview-token" }, sessionId: "session-1", revision: 7, direction: "undo",
    impact: previewImpact, impactDigest: "preview-impact", hasUnknownSource: false,
    consumedEntries: [{
      entryId: "human-1", sequence: 1,
      source: { actor: "human", origin: "action" },
    }],
  },
  committedAiWrites: [],
  coverage: { previewImpact: "complete", consumedEntries: "complete", aiWrites: "complete" },
});

describe("classifyHistoryConflict", () => {
  it("detects human 10 to 30 followed by AI 40 from actual candidate impact", () => {
    const input = base(impact("A", "x", n(40), n(10)));
    input.committedAiWrites = [ai(2, impact("A", "x", n(30), n(40)))];

    expect(classifyHistoryConflict(input)).toEqual({
      status: "conflict",
      affected: [{ objectType: "element", objectId: "A", fields: ["x"] }],
      truncated: false,
    });
  });

  it("allows undoing a newer human change to the latest related AI result", () => {
    const input = base(impact("A", "x", n(50), n(40)));
    input.preview.consumedEntries[0] = { entryId: "human-2", sequence: 3,
      source: { actor: "human", origin: "action" } };
    input.committedAiWrites = [ai(2, impact("A", "x", n(30), n(40)))];

    expect(classifyHistoryConflict(input).status).toBe("ready");
  });

  it("ignores unrelated objects and different fields", () => {
    const input = base(impact("A", "x", n(30), n(10)));
    input.committedAiWrites = [
      ai(2, impact("B", "x", n(1), n(2))),
      ai(3, impact("A", "strokeColor", s("red"), s("blue"))),
    ];

    expect(classifyHistoryConflict(input).status).toBe("ready");
  });

  it("uses the latest related AI after value and allows restoring that result", () => {
    const input = base(impact("A", "x", n(10), n(40)));
    input.preview.direction = "redo";
    input.committedAiWrites = [
      ai(2, impact("A", "x", n(30), n(35))),
      ai(3, impact("A", "x", n(35), n(40))),
    ];

    expect(classifyHistoryConflict(input).status).toBe("ready");
  });

  it("marks redo that overwrites the latest AI result as conflict", () => {
    const input = base(impact("A", "x", n(10), n(30)));
    input.preview.direction = "redo";
    input.committedAiWrites = [ai(2, impact("A", "x", n(10), n(40)))];

    expect(classifyHistoryConflict(input).status).toBe("conflict");
  });

  it("treats additions and removals as object wildcards", () => {
    const input = base(impact("A", "isDeleted", { type: "boolean", value: false },
      { type: "boolean", value: true }, "removed"));
    input.committedAiWrites = [ai(2, impact("A", "text", s(""), s("AI")))];

    expect(classifyHistoryConflict(input)).toMatchObject({
      status: "conflict",
      affected: [{ objectType: "element", objectId: "A", fields: ["isDeleted"] }],
    });
  });

  it("detects derived binding fields present in the actual impacts", () => {
    const input = base(impact("text-1", "containerId", s("box-1"), { type: "null" }));
    input.committedAiWrites = [ai(2,
      impact("text-1", "containerId", { type: "null" }, s("box-1")))];

    expect(classifyHistoryConflict(input)).toMatchObject({ status: "conflict",
      affected: [{ objectType: "element", objectId: "text-1", fields: ["containerId"] }] });
  });

  it("handles app state fields without treating them as element IDs", () => {
    const input = base(appImpact("viewBackgroundColor", s("white"), s("black")));
    input.committedAiWrites = [ai(2,
      appImpact("viewBackgroundColor", s("blue"), s("white")))];

    expect(classifyHistoryConflict(input)).toMatchObject({ status: "conflict",
      affected: [{ objectType: "appState", fields: ["viewBackgroundColor"] }] });
  });

  it("returns unknown for incomplete coverage, missing source, or multi-entry alignment", () => {
    const incomplete = base(impact("A", "x", n(30), n(10)));
    incomplete.coverage.aiWrites = "incomplete";
    expect(classifyHistoryConflict(incomplete).status).toBe("unknown");

    const missingSource = base(impact("A", "x", n(30), n(10)));
    missingSource.preview.consumedEntries[0] = { entryId: "human-1", sequence: 1,
      source: { actor: "unknown" } };
    expect(classifyHistoryConflict(missingSource).status).toBe("unknown");

    const multiple = base(impact("A", "x", n(30), n(10)));
    multiple.preview.consumedEntries.push({ entryId: "hidden-1", sequence: 2,
      source: { actor: "human", origin: "native" } });
    expect(classifyHistoryConflict(multiple).status).toBe("unknown");
  });

  it("returns unknown for duplicate IDs or non-monotonic AI sequences", () => {
    const duplicate = base(impact("A", "x", n(30), n(10)));
    duplicate.committedAiWrites = [
      ai(2, impact("A", "x", n(30), n(35)), "ai-1"),
      ai(3, impact("A", "x", n(35), n(40)), "ai-1"),
    ];
    expect(classifyHistoryConflict(duplicate).status).toBe("unknown");

    const unordered = base(impact("A", "x", n(30), n(10)));
    unordered.committedAiWrites = [
      ai(3, impact("A", "x", n(35), n(40)), "ai-2"),
      ai(2, impact("A", "x", n(30), n(35)), "ai-1"),
    ];
    expect(classifyHistoryConflict(unordered).status).toBe("unknown");

    const collidingSequence = base(impact("A", "x", n(30), n(10)));
    collidingSequence.committedAiWrites = [ai(1, impact("A", "x", n(30), n(40)))];
    expect(classifyHistoryConflict(collidingSequence).status).toBe("unknown");
  });

  it("returns unknown when session or committed AI attribution cannot be trusted", () => {
    const wrongSession = base(impact("A", "x", n(30), n(10)));
    wrongSession.committedAiWrites = [
      { ...ai(2, impact("A", "x", n(30), n(40))), sessionId: "other-session" },
    ];
    expect(classifyHistoryConflict(wrongSession).status).toBe("unknown");

    const missingOperation = base(impact("A", "x", n(30), n(10)));
    missingOperation.committedAiWrites = [{
      ...ai(2, impact("A", "x", n(30), n(40))), source: { actor: "ai", origin: "external" },
    }];
    expect(classifyHistoryConflict(missingOperation).status).toBe("unknown");

    const missingSequence = base(impact("A", "x", n(30), n(10)));
    missingSequence.preview.consumedEntries[0].sequence = null;
    expect(classifyHistoryConflict(missingSequence).status).toBe("unknown");
  });

  it("bounds classifier output and reports truncation", () => {
    const previewImpact: HistoryImpact = {
      elements: Array.from({ length: 21 }, (_, index) => ({
        id: `element-${index}`, kind: "updated" as const,
        fields: Array.from({ length: 9 }, (_unused, field) => ({
          path: `field-${field}`, before: n(2), after: n(0),
        })),
      })),
      appState: [],
    };
    const aiImpact: HistoryImpact = {
      elements: previewImpact.elements.map((element) => ({ ...element,
        fields: element.fields.map((field) => ({ ...field, before: n(0), after: n(1) })) })),
      appState: [],
    };
    const input = base(previewImpact);
    input.committedAiWrites = [ai(2, aiImpact)];

    const classified = classifyHistoryConflict(input);
    expect(classified.status).toBe("conflict");
    expect(classified.affected).toHaveLength(20);
    expect(classified.affected[0].fields).toHaveLength(8);
    expect(classified.truncated).toBe(true);
  });

  it("fails closed instead of throwing for malformed runtime impact data", () => {
    const malformed = base(impact("A", "x", n(30), n(10)));
    (malformed.preview as unknown as { impact: unknown }).impact = { elements: null, appState: [] };

    expect(() => classifyHistoryConflict(malformed)).not.toThrow();
    expect(classifyHistoryConflict(malformed).status).toBe("unknown");
  });

  it("compares tagged object values structurally without relying on entry order", () => {
    const candidate = obj(["a", n(1)], ["b", s("two")]);
    const aiAfter = obj(["b", s("two")], ["a", n(1)]);
    const input = base(impact("A", "customData", obj(["a", n(0)]), candidate));
    input.committedAiWrites = [ai(2,
      impact("A", "customData", obj(["a", n(0)]), aiAfter))];

    expect(classifyHistoryConflict(input).status).toBe("ready");
  });
});
