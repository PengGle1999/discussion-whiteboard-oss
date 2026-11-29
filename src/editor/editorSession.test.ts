import { describe, expect, it, vi } from "vitest";
import type { HistoryImpact } from "./historyImpact";
import { createEditorSession } from "./editorSession";
import type {
  HistoryCommittedSourceEvent, HistorySourceCursor, PublicHistoryApi, PublicHistoryPreview,
} from "./editorHistoryTypes";

const n = (value: number) => ({ type: "number" as const, value });
const impact = (id: string, path = "x", before = 0, after = 1): HistoryImpact => ({
  elements: [{ id, kind: "updated", fields: [{ path, before: n(before), after: n(after) }] }],
  appState: [],
});
const preview = (sequence = 1, sessionId = "session-1"): PublicHistoryPreview => ({
  token: {}, sessionId, revision: 1, direction: "undo", hasUnknownSource: false,
  consumedEntries: [{ entryId: "human-1", sequence, source: { actor: "human", origin: "action" } }],
  impact: impact("A", "x", 40, 10), impactDigest: "preview",
});
const event = (sequence: number, id = "A", sessionId = "session-1"): HistoryCommittedSourceEvent => ({
  eventId: `${sessionId}:${sequence}`, sessionId, sequence, kind: "external",
  source: { actor: "ai", origin: "external", operationId: `op-${sequence}` },
  impact: impact(id, "x", 30, 40), impactDigest: `event-${sequence}`,
});
const humanEvent = (sequence: number, sessionId = "session-1"): HistoryCommittedSourceEvent => ({
  eventId: `${sessionId}:${sequence}`, sessionId, sequence, kind: "entry", entryId: `human-${sequence}`,
  source: { actor: "human", origin: "action" }, impact: impact("A"),
  impactDigest: `human-${sequence}`,
});

class FakeHistoryApi implements PublicHistoryApi {
  cursor: HistorySourceCursor = { sessionId: "session-1", revision: 0, latestSequence: 0,
    oldestReachableEntrySequence: null, reachableCoverage: "complete" };
  committed = new Set<(value: HistoryCommittedSourceEvent) => void>();
  request = new Set<(value: PublicHistoryPreview) => "commit" | "cancel" | "defer">();
  prepare = vi.fn<PublicHistoryApi["prepare"]>(() => null);
  cancel = vi.fn<PublicHistoryApi["cancel"]>(() => true);
  commit = vi.fn<PublicHistoryApi["commit"]>(() => undefined);
  onCommitted = (callback: (value: HistoryCommittedSourceEvent) => void) => {
    this.committed.add(callback); return () => { this.committed.delete(callback); };
  };
  onRequest = (handler: (value: PublicHistoryPreview) => "commit" | "cancel" | "defer") => {
    this.request.add(handler); return () => { this.request.delete(handler); };
  };
  getCursor = () => this.cursor;
  emit(value: HistoryCommittedSourceEvent) {
    this.cursor = { ...this.cursor, sessionId: value.sessionId,
      revision: this.cursor.revision + 1, latestSequence: value.sequence };
    for (const callback of this.committed) callback(value);
  }
  deliver(value: HistoryCommittedSourceEvent) {
    for (const callback of this.committed) callback(value);
  }
}

describe("createEditorSession", () => {
  it("records complete contiguous committed AI events for the requested preview", () => {
    const api = new FakeHistoryApi();
    const session = createEditorSession(api, { maxAiEvents: 3 });
    api.emit(humanEvent(1));
    api.cursor = { ...api.cursor, oldestReachableEntrySequence: 1 };
    api.emit(event(2));

    expect(session.classificationInput(preview())).toMatchObject({
      coverage: { previewImpact: "complete", consumedEntries: "complete", aiWrites: "complete" },
      committedAiWrites: [{ eventId: "session-1:2" }],
    });
  });

  it("fails coverage closed for a sequence gap or an undelivered tail event", () => {
    const api = new FakeHistoryApi();
    const session = createEditorSession(api, { maxAiEvents: 3 });
    api.emit(event(2));
    expect(session.classificationInput(preview()).coverage.aiWrites).toBe("incomplete");

    const secondApi = new FakeHistoryApi();
    const second = createEditorSession(secondApi, { maxAiEvents: 3 });
    secondApi.cursor = { ...secondApi.cursor, latestSequence: 1 };
    expect(second.classificationInput(preview()).coverage.aiWrites).toBe("incomplete");
  });

  it("recovers after an in-order queued event catches up with the cursor", () => {
    const api = new FakeHistoryApi();
    const session = createEditorSession(api, { maxAiEvents: 3 });
    api.cursor = { ...api.cursor, revision: 1, latestSequence: 1 };
    expect(session.canAcceptAiWrite()).toBe(false);
    expect(session.classificationInput(preview()).coverage.aiWrites).toBe("incomplete");

    api.deliver(humanEvent(1));
    expect(session.canAcceptAiWrite()).toBe(true);
    expect(session.classificationInput(preview()).coverage.aiWrites).toBe("complete");
  });

  it("resets the ledger on a fresh session and rejects a mismatched old preview", () => {
    const api = new FakeHistoryApi();
    const session = createEditorSession(api, { maxAiEvents: 3 });
    api.emit(event(1));
    api.cursor = { sessionId: "session-2", revision: 0, latestSequence: 0,
      oldestReachableEntrySequence: null, reachableCoverage: "complete" };

    expect(session.classificationInput(preview(1, "session-1")).coverage.aiWrites).toBe("incomplete");
    expect(session.classificationInput(preview(1, "session-2")).committedAiWrites).toEqual([]);
  });

  it("prunes events older than every reachable entry and rejects AI before overflow", () => {
    const api = new FakeHistoryApi();
    const session = createEditorSession(api, { maxAiEvents: 2 });
    api.emit(humanEvent(1));
    api.emit(event(2));
    api.emit(event(3));
    api.cursor = { ...api.cursor, oldestReachableEntrySequence: 1 };
    expect(session.canAcceptAiWrite()).toBe(false);
    api.cursor = { ...api.cursor, oldestReachableEntrySequence: 2 };
    expect(session.canAcceptAiWrite()).toBe(true);
    expect(session.getRetainedAiEventCount()).toBe(1);
  });

  it("does not prune when null reachability is incomplete", () => {
    const api = new FakeHistoryApi();
    const session = createEditorSession(api, { maxAiEvents: 1 });
    api.emit(event(1));
    api.cursor = { ...api.cursor, oldestReachableEntrySequence: null,
      reachableCoverage: "incomplete" };
    expect(session.canAcceptAiWrite()).toBe(false);
    expect(session.getRetainedAiEventCount()).toBe(1);
  });

  it("allows AI on a different object while blocking the actively edited object", () => {
    const api = new FakeHistoryApi();
    const session = createEditorSession(api, { maxAiEvents: 3 });
    session.setBusyElementIds(["A"]);

    expect(session.canApplyAiImpact(impact("B"))).toEqual({ ok: true });
    expect(session.canApplyAiImpact(impact("A"))).toEqual({ ok: false, reason: "busy-overlap" });
  });

  it("unsubscribes without changing history", () => {
    const api = new FakeHistoryApi();
    const session = createEditorSession(api, { maxAiEvents: 3 });
    expect(api.committed.size).toBe(1);
    session.dispose();
    expect(api.committed.size).toBe(0);
    expect(api.cancel).not.toHaveBeenCalled();
    expect(api.commit).not.toHaveBeenCalled();
    expect(session.classificationInput(preview()).coverage.aiWrites).toBe("incomplete");
  });
});
