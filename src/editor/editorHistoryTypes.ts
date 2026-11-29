import type { HistoryImpact } from "./historyImpact";

export type HistorySource = Readonly<{
  actor: "human" | "ai" | "unknown";
  origin?: "action" | "external" | "native" | "load" | "unknown";
  operationId?: string;
}>;

export type PublicHistoryPreview = Readonly<{
  token: object;
  sessionId: string;
  revision: number;
  direction: "undo" | "redo";
  consumedEntries: ReadonlyArray<Readonly<{
    entryId: string;
    sequence: number | null;
    source: HistorySource;
  }>>;
  hasUnknownSource: boolean;
  impact: HistoryImpact;
  impactDigest: string;
}>;

type CommittedEventBase = Readonly<{
  eventId: string;
  sessionId: string;
  sequence: number;
  source: HistorySource;
  impact: HistoryImpact;
  impactDigest: string;
}>;

export type HistoryCommittedSourceEvent =
  | (CommittedEventBase & Readonly<{ kind: "entry"; entryId: string }>)
  | (CommittedEventBase & Readonly<{ kind: "external" }>);

export type HistorySourceCursor = Readonly<{
  sessionId: string;
  revision: number;
  latestSequence: number;
  oldestReachableEntrySequence: number | null;
  reachableCoverage: "complete" | "incomplete";
}>;

export type HistoryRequestDecision = "commit" | "cancel" | "defer";

export interface PublicHistoryApi {
  prepare(direction: "undo" | "redo"): PublicHistoryPreview | null;
  cancel(token: object): boolean;
  commit(token: object): void;
  onCommitted(callback: (event: HistoryCommittedSourceEvent) => void): () => void;
  onRequest(handler: (preview: PublicHistoryPreview) => HistoryRequestDecision): () => void;
  getCursor(): HistorySourceCursor;
}
