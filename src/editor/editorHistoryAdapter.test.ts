import { describe, expect, it, vi } from "vitest";
import type { HistoryImpact } from "./historyImpact";
import { createEditorHistoryAdapter } from "./editorHistoryAdapter";
import type {
  HistoryCommittedSourceEvent, HistoryRequestDecision, HistorySourceCursor,
  PublicHistoryApi, PublicHistoryPreview,
} from "./editorHistoryTypes";

const n = (value: number) => ({ type: "number" as const, value });
const impact = (id: string, path: string, before: number, after: number): HistoryImpact => ({
  elements: [{ id, kind: "updated", fields: [{ path, before: n(before), after: n(after) }] }],
  appState: [],
});
const makePreview = (candidate: HistoryImpact, options: Partial<PublicHistoryPreview> = {}): PublicHistoryPreview => ({
  token: {}, sessionId: "session-1", revision: 1, direction: "undo",
  consumedEntries: [{ entryId: "human-1", sequence: 1,
    source: { actor: "human", origin: "action" } }],
  hasUnknownSource: false, impact: candidate, impactDigest: "preview", ...options,
});
const aiEvent = (sequence: number, changed: HistoryImpact): HistoryCommittedSourceEvent => ({
  eventId: `session-1:${sequence}`, sessionId: "session-1", sequence, kind: "external",
  source: { actor: "ai", origin: "external", operationId: `op-${sequence}` },
  impact: changed, impactDigest: `event-${sequence}`,
});
const humanEvent = (sequence: number): HistoryCommittedSourceEvent => ({
  eventId: `session-1:${sequence}`, sessionId: "session-1", sequence, kind: "entry",
  entryId: `human-${sequence}`, source: { actor: "human", origin: "action" },
  impact: impact("A", "x", 0, 1), impactDigest: `human-${sequence}`,
});

class FakeApi implements PublicHistoryApi {
  cursor: HistorySourceCursor = { sessionId: "session-1", revision: 0, latestSequence: 0,
    oldestReachableEntrySequence: null, reachableCoverage: "complete" };
  committed = new Set<(event: HistoryCommittedSourceEvent) => void>();
  requests = new Set<(preview: PublicHistoryPreview) => HistoryRequestDecision>();
  nextPreview: PublicHistoryPreview | null = null;
  prepare = vi.fn<PublicHistoryApi["prepare"]>(() => this.nextPreview);
  cancel = vi.fn<PublicHistoryApi["cancel"]>(() => true);
  commit = vi.fn<PublicHistoryApi["commit"]>(() => undefined);
  onCommitted = (callback: (event: HistoryCommittedSourceEvent) => void) => {
    this.committed.add(callback); return () => { this.committed.delete(callback); };
  };
  onRequest = (handler: (preview: PublicHistoryPreview) => HistoryRequestDecision) => {
    this.requests.add(handler); return () => { this.requests.delete(handler); };
  };
  getCursor = () => this.cursor;
  emit(event: HistoryCommittedSourceEvent) {
    this.cursor = { ...this.cursor, revision: this.cursor.revision + 1, latestSequence: event.sequence };
    for (const callback of this.committed) callback(event);
  }
  request(preview: PublicHistoryPreview) {
    return [...this.requests][0](preview);
  }
}

describe("createEditorHistoryAdapter", () => {
  it("defers a same-field conflict and cancellation preserves the prepared entry", () => {
    const api = new FakeApi();
    const views: unknown[] = [];
    const adapter = createEditorHistoryAdapter(api, (view) => views.push(view));
    api.emit(humanEvent(1));
    api.cursor = { ...api.cursor, oldestReachableEntrySequence: 1 };
    api.emit(aiEvent(2, impact("A", "x", 30, 40)));
    const requested = makePreview(impact("A", "x", 40, 10));

    expect(api.request(requested)).toBe("defer");
    expect(adapter.getView()).toMatchObject({ result: { status: "conflict" }, stale: false });
    expect(adapter.cancel({ token: requested.token, revision: 1, direction: "undo" })).toBe(true);
    expect(api.cancel).toHaveBeenCalledWith(requested.token);
    expect(api.commit).not.toHaveBeenCalled();
    expect(views.length).toBeGreaterThan(0);
  });

  it("commits only a matching non-stale conflict confirmation, including redo", () => {
    const api = new FakeApi();
    const adapter = createEditorHistoryAdapter(api, vi.fn());
    api.emit(humanEvent(1));
    api.cursor = { ...api.cursor, oldestReachableEntrySequence: 1 };
    api.emit(aiEvent(2, impact("A", "x", 10, 40)));
    const requested = makePreview(impact("A", "x", 10, 30), { direction: "redo" });
    expect(api.request(requested)).toBe("defer");

    expect(adapter.confirm({ token: {}, revision: 1, direction: "redo" })).toBe(false);
    expect(adapter.confirm({ token: requested.token, revision: 1, direction: "redo" })).toBe(true);
    expect(api.commit).toHaveBeenCalledWith(requested.token);
  });

  it("keeps native flow for a newer human undo and unrelated AI changes", () => {
    const api = new FakeApi();
    const adapter = createEditorHistoryAdapter(api, vi.fn());
    api.emit(humanEvent(1));
    api.cursor = { ...api.cursor, oldestReachableEntrySequence: 1 };
    api.emit(aiEvent(2, impact("A", "x", 30, 40)));
    const newerHuman = makePreview(impact("A", "x", 50, 40), {
      consumedEntries: [{ entryId: "human-2", sequence: 3,
        source: { actor: "human", origin: "action" } }],
    });
    api.emit(humanEvent(3));
    expect(api.request(newerHuman)).toBe("commit");

    const different = makePreview(impact("B", "x", 2, 1));
    expect(api.request(different)).toBe("commit");
    const differentField = makePreview(impact("A", "y", 2, 1));
    expect(api.request(differentField)).toBe("commit");
  });

  it("never confirms unknown evidence", () => {
    const api = new FakeApi();
    const adapter = createEditorHistoryAdapter(api, vi.fn());
    const requested = makePreview(impact("A", "x", 40, 10), { hasUnknownSource: true });
    expect(api.request(requested)).toBe("defer");
    expect(adapter.getView()).toMatchObject({ result: { status: "unknown" } });
    expect(adapter.confirm({ token: requested.token, revision: 1, direction: "undo" })).toBe(false);
    expect(api.commit).not.toHaveBeenCalled();
  });

  it("marks a pending preview stale after edits and refreshes with a new token", () => {
    const api = new FakeApi();
    const adapter = createEditorHistoryAdapter(api, vi.fn());
    api.emit(humanEvent(1));
    api.cursor = { ...api.cursor, oldestReachableEntrySequence: 1 };
    api.emit(aiEvent(2, impact("A", "x", 30, 40)));
    const requested = makePreview(impact("A", "x", 40, 10));
    expect(api.request(requested)).toBe("defer");
    adapter.markSceneChanged();
    expect(adapter.getView()?.stale).toBe(true);
    expect(adapter.confirm({ token: requested.token, revision: 1, direction: "undo" })).toBe(false);

    const refreshed = makePreview(impact("A", "x", 40, 10), { token: {}, revision: 2 });
    api.nextPreview = refreshed;
    expect(adapter.refresh({ token: requested.token, revision: 1, direction: "undo" })).toBe(true);
    expect(api.cancel).toHaveBeenCalledWith(requested.token);
    expect(adapter.getView()).toMatchObject({ preview: { token: refreshed.token, revision: 2 }, stale: false });
  });

  it("cancels a deferred token and unsubscribes on unmount", () => {
    const api = new FakeApi();
    const adapter = createEditorHistoryAdapter(api, vi.fn());
    const requested = makePreview(impact("A", "x", 40, 10), { hasUnknownSource: true });
    api.request(requested);
    adapter.dispose();

    expect(api.cancel).toHaveBeenCalledWith(requested.token);
    expect(api.requests.size).toBe(0);
    expect(api.committed.size).toBe(0);
  });

  it("rejects controlled local AI writes at capacity or on busy overlap", async () => {
    const api = new FakeApi();
    const apply = vi.fn(() => undefined);
    const adapter = createEditorHistoryAdapter(api, vi.fn(), { maxAiEvents: 1 });
    api.emit(humanEvent(1));
    api.cursor = { ...api.cursor, oldestReachableEntrySequence: 1 };
    api.emit(aiEvent(2, impact("B", "x", 0, 1)));
    expect(await adapter.applyLocalAiChange(adapter.getAiWriteExpectation(), "op-cap", impact("C", "x", 0, 1), apply))
      .toEqual({ ok: false, reason: "ledger-capacity" });
    expect(apply).not.toHaveBeenCalled();

    api.cursor = { ...api.cursor, oldestReachableEntrySequence: 2 };
    adapter.setBusyElementIds(["A"]);
    expect(await adapter.applyLocalAiChange(adapter.getAiWriteExpectation(), "op-busy", impact("A", "x", 0, 1), apply))
      .toEqual({ ok: false, reason: "busy-overlap" });
    const committedApply = vi.fn((source: { actor: "human" | "ai" | "unknown";
      origin?: "action" | "external" | "native" | "load" | "unknown"; operationId?: string }) => {
      api.emit({ ...aiEvent(3, impact("B", "x", 0, 1)), source });
    });
    expect(await adapter.applyLocalAiChange(adapter.getAiWriteExpectation(), "op-other", impact("B", "x", 0, 1), committedApply))
      .toEqual({ ok: true, postCommitError: false });
    expect(committedApply).toHaveBeenCalledWith({ actor: "ai", origin: "external", operationId: "op-other" });
  });

  it("requires matching commit evidence and distinguishes a post-commit callback error", async () => {
    const api = new FakeApi();
    const adapter = createEditorHistoryAdapter(api, vi.fn(), {
      maxAiEvents: 128,
      commitEvidenceTimeoutMs: 0,
    });
    expect(await adapter.applyLocalAiChange(adapter.getAiWriteExpectation(), "op-missing", impact("B", "x", 0, 1), () => undefined))
      .toEqual({ ok: false, reason: "missing-commit-evidence" });

    const result = await adapter.applyLocalAiChange(adapter.getAiWriteExpectation(), "op-committed", impact("B", "x", 0, 1), (source) => {
      api.emit({ ...aiEvent(1, impact("B", "x", 0, 1)), source });
      throw new Error("renderer-callback-failed");
    });
    expect(result).toEqual({ ok: true, postCommitError: true });
  });

  it("captures the native state at matching deferred commit, before subsequent activity", async () => {
    const api = new FakeApi();
    const adapter = createEditorHistoryAdapter(api, vi.fn());
    let scene = 'before';
    const captured = vi.fn(() => scene);
    const pending = adapter.applyLocalAiChange(adapter.getAiWriteExpectation(), 'deferred', impact('B', 'x', 0, 1), source => {
      queueMicrotask(() => {
        scene = 'committed';
        api.emit({ ...aiEvent(1, impact('B', 'x', 0, 1)), source });
        scene = 'later-human-change';
      });
    }, captured);
    expect(captured).not.toHaveBeenCalled();
    expect(await pending).toEqual({ok:true,postCommitError:false});
    expect(captured).toHaveReturnedWith('committed');
  });

  it("reports a committed-state capture error without losing native commit evidence", async () => {
    const api = new FakeApi();
    const adapter = createEditorHistoryAdapter(api, vi.fn());
    expect(await adapter.applyLocalAiChange(adapter.getAiWriteExpectation(), 'capture-failed', impact('B', 'x', 0, 1), source => {
      api.emit({...aiEvent(1, impact('B', 'x', 0, 1)),source});
    }, () => {throw Error('capture-failed')})).toEqual({ok:true,postCommitError:true});
  });
  it("rejects a stale expected cursor before invoking the local AI write", async () => {
    const api = new FakeApi();
    const adapter = createEditorHistoryAdapter(api, vi.fn());
    const expected = adapter.getAiWriteExpectation();
    api.emit(humanEvent(1));
    const apply = vi.fn();
    expect(await adapter.applyLocalAiChange(expected, "op-stale", impact("B", "x", 0, 1), apply))
      .toEqual({ ok: false, reason: "missing-commit-evidence" });
    expect(apply).not.toHaveBeenCalled();
  });

  it("rejects an old expectation after Undo changes revision without advancing sequence", async () => {
    const api = new FakeApi();
    const adapter = createEditorHistoryAdapter(api, vi.fn());
    api.emit(humanEvent(1));
    const expected = adapter.getAiWriteExpectation();
    api.cursor = { ...api.cursor, revision: api.cursor.revision + 1 };
    const apply = vi.fn();
    expect(await adapter.applyLocalAiChange(expected, "op-after-undo", impact("B", "x", 0, 1), apply))
      .toEqual({ ok: false, reason: "missing-commit-evidence" });
    expect(api.cursor.latestSequence).toBe(expected.latestSequence);
    expect(apply).not.toHaveBeenCalled();
  });

  it("keeps a failed commit reviewable instead of dropping the pending token", () => {
    const api = new FakeApi();
    const adapter = createEditorHistoryAdapter(api, vi.fn());
    api.emit(humanEvent(1));
    api.cursor = { ...api.cursor, oldestReachableEntrySequence: 1 };
    api.emit(aiEvent(2, impact("A", "x", 30, 40)));
    const requested = makePreview(impact("A", "x", 40, 10));
    api.request(requested);
    api.commit.mockImplementationOnce(() => { throw new Error("stale-history-preview"); });

    expect(adapter.confirm({ token: requested.token, revision: 1, direction: "undo" })).toBe(false);
    expect(adapter.getView()).toMatchObject({ stale: true, failure: "history-commit-failed" });
  });

  it("invalidates a pending conflict at freeze and requires a fresh preview after resume", () => {
    const api = new FakeApi();
    let mutable = true;
    const adapter = createEditorHistoryAdapter(api, vi.fn(), {
      maxAiEvents: 128,
      canMutate: () => mutable,
    });
    api.emit(humanEvent(1));
    api.cursor = { ...api.cursor, oldestReachableEntrySequence: 1 };
    api.emit(aiEvent(2, impact("A", "x", 30, 40)));
    const requested = makePreview(impact("A", "x", 40, 10));
    expect(api.request(requested)).toBe("defer");
    adapter.markSceneChanged();

    mutable = false;
    adapter.invalidateForFreeze();
    expect(api.cancel).toHaveBeenCalledWith(requested.token);
    expect(adapter.getView()).toBeNull();
    expect(adapter.confirm({ token: requested.token, revision: 1, direction: "undo" })).toBe(false);
    expect(adapter.refresh({ token: requested.token, revision: 1, direction: "undo" })).toBe(false);
    expect(api.request(makePreview(impact("B", "x", 2, 1)))).toBe("cancel");
    expect(api.commit).not.toHaveBeenCalled();

    mutable = true;
    const fresh = makePreview(impact("B", "x", 2, 1), { token: {}, revision: 2 });
    expect(api.request(fresh)).toBe("commit");
  });
});
