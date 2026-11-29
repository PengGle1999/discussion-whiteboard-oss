import type { HistoryImpact } from "./historyImpact";
import type { HistoryConflictInput } from "./undoConflictController";
import type {
  HistoryCommittedSourceEvent, HistorySourceCursor, PublicHistoryApi, PublicHistoryPreview,
} from "./editorHistoryTypes";

export type AiWriteAvailability =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; reason: "busy-overlap" | "ledger-capacity" }>;

export interface EditorSession {
  classificationInput(preview: PublicHistoryPreview): HistoryConflictInput;
  canAcceptAiWrite(): boolean;
  getRetainedAiEventCount(): number;
  setBusyElementIds(ids: readonly string[]): void;
  canApplyAiImpact(impact: HistoryImpact): AiWriteAvailability;
  subscribeActivity(listener: () => void): () => void;
  subscribeCommitted(listener: (event: HistoryCommittedSourceEvent) => void): () => void;
  currentCursor(): HistorySourceCursor;
  dispose(): void;
}

export function createEditorSession(
  api: PublicHistoryApi,
  options: Readonly<{ maxAiEvents: number }>,
): EditorSession {
  if (!Number.isSafeInteger(options.maxAiEvents) || options.maxAiEvents < 1) {
    throw new Error("invalid-ai-ledger-capacity");
  }
  let cursor = api.getCursor();
  let sessionId = cursor.sessionId;
  let lastSequence = cursor.latestSequence;
  let sequenceCoverage = cursor.latestSequence === 0 || (
    cursor.oldestReachableEntrySequence === null && cursor.reachableCoverage === "complete"
  );
  let overflowed = false;
  let disposed = false;
  const aiEvents: HistoryCommittedSourceEvent[] = [];
  const busyElementIds = new Set<string>();
  const activityListeners = new Set<() => void>();
  const committedListeners = new Set<(event: HistoryCommittedSourceEvent) => void>();

  const resetForCursor = (next: HistorySourceCursor) => {
    sessionId = next.sessionId;
    lastSequence = next.latestSequence;
    sequenceCoverage = next.latestSequence === 0 || (
      next.oldestReachableEntrySequence === null && next.reachableCoverage === "complete"
    );
    overflowed = false;
    aiEvents.length = 0;
  };

  const prune = (next: HistorySourceCursor) => {
    if (next.oldestReachableEntrySequence === null && next.reachableCoverage === "complete") {
      aiEvents.length = 0;
      overflowed = false;
      return;
    }
    const cutoff = next.oldestReachableEntrySequence;
    if (cutoff === null) return;
    let removeCount = 0;
    while (removeCount < aiEvents.length &&
      aiEvents[removeCount].sequence <= cutoff) removeCount += 1;
    if (removeCount > 0) aiEvents.splice(0, removeCount);
  };

  const reconcileCursor = () => {
    const next = api.getCursor();
    if (next.sessionId !== sessionId) resetForCursor(next);
    else {
      // The source increments its cursor before flushing a queued committed event.
      // A cursor ahead of our listener is temporarily incomplete, not proof of a gap.
      if (next.latestSequence < lastSequence) sequenceCoverage = false;
      if (next.reachableCoverage !== "complete") sequenceCoverage = false;
      prune(next);
    }
    cursor = next;
    return next;
  };

  const receive = (event: HistoryCommittedSourceEvent) => {
    if (disposed) return;
    if (event.sessionId !== sessionId) {
      sessionId = event.sessionId;
      lastSequence = 0;
      sequenceCoverage = true;
      overflowed = false;
      aiEvents.length = 0;
    }
    if (event.sequence !== lastSequence + 1) sequenceCoverage = false;
    if (event.sequence > lastSequence) lastSequence = event.sequence;
    else sequenceCoverage = false;

    if (event.source.actor === "unknown") sequenceCoverage = false;
    if (event.source.actor === "ai") {
      if (aiEvents.length >= options.maxAiEvents) overflowed = true;
      else aiEvents.push(event);
    }
    for (const listener of committedListeners) listener(event);
    for (const listener of activityListeners) listener();
  };
  const unsubscribeCommitted = api.onCommitted(receive);

  return {
    classificationInput(preview): HistoryConflictInput {
      const current = reconcileCursor();
      const sameSession = preview.sessionId === sessionId && preview.sessionId === current.sessionId;
      return {
        preview,
        committedAiWrites: aiEvents,
        coverage: {
          previewImpact: preview.impactDigest ? "complete" : "incomplete",
          consumedEntries: !disposed && sameSession && current.reachableCoverage === "complete"
            ? "complete" : "incomplete",
          aiWrites: !disposed && sameSession && sequenceCoverage && !overflowed &&
            current.latestSequence === lastSequence ? "complete" : "incomplete",
        },
      };
    },
    canAcceptAiWrite(): boolean {
      const current = reconcileCursor();
      return !disposed && sequenceCoverage && !overflowed &&
        current.latestSequence === lastSequence && aiEvents.length < options.maxAiEvents;
    },
    getRetainedAiEventCount: () => aiEvents.length,
    setBusyElementIds(ids) {
      busyElementIds.clear();
      for (const id of ids) if (id) busyElementIds.add(id);
    },
    canApplyAiImpact(impact) {
      if (impact.elements.some((element) => busyElementIds.has(element.id))) {
        return { ok: false, reason: "busy-overlap" };
      }
      return { ok: true };
    },
    subscribeActivity(listener) {
      if (!disposed) activityListeners.add(listener);
      return () => activityListeners.delete(listener);
    },
    subscribeCommitted(listener) {
      if (!disposed) committedListeners.add(listener);
      return () => committedListeners.delete(listener);
    },
    currentCursor: reconcileCursor,
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribeCommitted();
      activityListeners.clear();
      committedListeners.clear();
      busyElementIds.clear();
      aiEvents.length = 0;
    },
  };
}
