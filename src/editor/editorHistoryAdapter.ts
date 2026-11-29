import type { HistoryImpact } from "./historyImpact";
import {
  classifyHistoryConflict,
  type HistoryConflictResult,
  type PreviewIdentity,
} from "./undoConflictController";
import { createEditorSession } from "./editorSession";
import type { HistorySource, PublicHistoryApi, PublicHistoryPreview } from "./editorHistoryTypes";
import type { HistorySourceCursor } from "./editorHistoryTypes";

export type UndoConflictView = Readonly<{
  preview: PublicHistoryPreview;
  result: HistoryConflictResult;
  stale: boolean;
  failure: "history-commit-failed" | "history-refresh-failed" | null;
}>;

export type LocalAiWriteResult =
  | Readonly<{ ok: true; postCommitError: boolean }>
  | Readonly<{ ok: false; reason: "busy-overlap" | "ledger-capacity" | "write-failed" |
      "missing-commit-evidence" | "workspace-frozen" }>;

export type LocalAiWriteExpectation = Pick<HistorySourceCursor, "sessionId" | "revision" | "latestSequence">;

export function createEditorHistoryAdapter(
  api: PublicHistoryApi,
  publish: (view: UndoConflictView | null) => void,
  options: Readonly<{
    maxAiEvents: number;
    canMutate?: () => boolean;
    commitEvidenceTimeoutMs?: number;
  }> = { maxAiEvents: 128 },
) {
  const session = createEditorSession(api, options);
  let pending: UndoConflictView | null = null;
  let disposed = false;

  const setPending = (next: UndoConflictView | null) => {
    pending = next;
    publish(next);
  };
  const sameIdentity = (identity: PreviewIdentity) => Boolean(pending &&
    pending.preview.token === identity.token &&
    pending.preview.revision === identity.revision &&
    pending.preview.direction === identity.direction);
  const evaluate = (preview: PublicHistoryPreview) =>
    classifyHistoryConflict(session.classificationInput(preview));
  const unsubscribeActivity = session.subscribeActivity(() => {
    if (pending && !pending.stale) setPending({ ...pending, stale: true });
  });
  const unsubscribeRequest = api.onRequest((preview) => {
    if (disposed || pending || options.canMutate?.() === false) return "cancel";
    const result = evaluate(preview);
    if (result.status === "ready") return "commit";
    setPending({ preview, result, stale: false, failure: null });
    return "defer";
  });

  return {
    getView: () => pending,
    cancel(identity: PreviewIdentity) {
      if (!sameIdentity(identity) || !pending) return false;
      const token = pending.preview.token;
      setPending(null);
      return api.cancel(token);
    },
    confirm(identity: PreviewIdentity) {
      if (options.canMutate?.() === false || !sameIdentity(identity) || !pending || pending.stale ||
          pending.result.status !== "conflict") {
        return false;
      }
      const refreshedResult = evaluate(pending.preview);
      if (refreshedResult.status !== "conflict") {
        setPending({ ...pending, result: refreshedResult, stale: true });
        return false;
      }
      const token = pending.preview.token;
      try {
        api.commit(token);
        setPending(null);
        return true;
      } catch {
        setPending({ ...pending, stale: true, failure: "history-commit-failed" });
        return false;
      }
    },
    refresh(identity: PreviewIdentity) {
      if (options.canMutate?.() === false || !sameIdentity(identity) || !pending || !pending.stale) return false;
      const direction = pending.preview.direction;
      const oldToken = pending.preview.token;
      try {
        api.cancel(oldToken);
      } catch {
        setPending({ ...pending, failure: "history-refresh-failed" });
        return false;
      }
      let preview: PublicHistoryPreview | null;
      try {
        preview = api.prepare(direction);
      } catch {
        setPending({ ...pending, failure: "history-refresh-failed" });
        return false;
      }
      if (!preview) return false;
      const result = evaluate(preview);
      if (result.status === "ready") {
        try {
          api.commit(preview.token);
          setPending(null);
          return true;
        } catch {
          setPending({ preview, result: { status: "unknown", affected: [], truncated: false },
            stale: true, failure: "history-commit-failed" });
          return false;
        }
      }
      setPending({ preview, result, stale: false, failure: null });
      return true;
    },
    markSceneChanged() {
      if (!pending || pending.stale) return;
      try {
        const cursor = session.currentCursor();
        if (cursor.sessionId === pending.preview.sessionId &&
            cursor.revision === pending.preview.revision) return;
      } catch {
        // Missing cursor evidence invalidates the old confirmation.
      }
      setPending({ ...pending, stale: true });
    },
    invalidateForFreeze() {
      if (!pending) return;
      const token = pending.preview.token;
      setPending(null);
      try { api.cancel(token); } catch { /* frozen state remains fail-closed */ }
    },
    setBusyElementIds: (ids: readonly string[]) => session.setBusyElementIds(ids),
    getAiWriteExpectation(): LocalAiWriteExpectation {
      const { sessionId, revision, latestSequence } = session.currentCursor();
      return { sessionId, revision, latestSequence };
    },
    async applyLocalAiChange(expected: LocalAiWriteExpectation, operationId: string, intendedImpact: HistoryImpact,
      apply: (source: HistorySource) => void, onCommitted?: () => void): Promise<LocalAiWriteResult> {
      if (options.canMutate?.() === false) return { ok: false, reason: "workspace-frozen" };
      if (!session.canAcceptAiWrite()) return { ok: false, reason: "ledger-capacity" };
      const availability = session.canApplyAiImpact(intendedImpact);
      if (!availability.ok) return availability;
      const before = session.currentCursor();
      if (before.sessionId !== expected.sessionId || before.revision !== expected.revision ||
          before.latestSequence !== expected.latestSequence) {
        return { ok: false, reason: "missing-commit-evidence" };
      }
      if (options.canMutate?.() === false) return { ok: false, reason: "workspace-frozen" };
      let committed = false;
      let failed = false;
      let acknowledge: ((value: boolean) => void) | null = null;
      const evidence = new Promise<boolean>((resolve) => { acknowledge = resolve; });
      const unsubscribe = session.subscribeCommitted((event) => {
        if (event.sessionId === before.sessionId && event.sequence === before.latestSequence + 1 &&
            event.source.actor === "ai" && event.source.operationId === operationId) {
          committed = true;
          // updateScene may return before React has installed the scene. Capture
          // inverses here, before later human activity, never at a timed delay.
          try { onCommitted?.(); } catch { failed = true; }
          acknowledge?.(true);
        }
      });
      try {
        apply({ actor: "ai", origin: "external", operationId });
      } catch {
        failed = true;
      }
      if (!committed) {
        const timeoutMs = options.commitEvidenceTimeoutMs ?? 1_000;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          evidence,
          new Promise<boolean>((resolve) => {
            timeout = setTimeout(() => resolve(false), timeoutMs);
          }),
        ]);
        if (timeout) clearTimeout(timeout);
      }
      unsubscribe();
      if (committed) return { ok: true, postCommitError: failed };
      return { ok: false, reason: failed ? "write-failed" : "missing-commit-evidence" };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (pending) api.cancel(pending.preview.token);
      pending = null;
      unsubscribeRequest();
      unsubscribeActivity();
      session.dispose();
    },
  };
}
