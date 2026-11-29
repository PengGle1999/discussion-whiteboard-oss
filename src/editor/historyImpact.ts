// Structural copy of the public HistoryImpact contract proposed in
// packages/excalidraw/change.ts. Keeping the tagged values intact prevents
// missing, undefined and null from being collapsed during classification.
export type HistoryImpactValue =
  | Readonly<{ type: "missing" }>
  | Readonly<{ type: "undefined" }>
  | Readonly<{ type: "null" }>
  | Readonly<{ type: "boolean"; value: boolean }>
  | Readonly<{ type: "number"; value: number }>
  | Readonly<{ type: "string"; value: string }>
  | Readonly<{ type: "array"; items: readonly HistoryImpactValue[] }>
  | Readonly<{
      type: "object";
      entries: readonly Readonly<{ key: string; value: HistoryImpactValue }>[];
    }>;

export type HistoryImpact = Readonly<{
  elements: readonly Readonly<{
    id: string;
    kind: "added" | "removed" | "updated";
    fields: readonly Readonly<{
      path: string;
      before: HistoryImpactValue;
      after: HistoryImpactValue;
    }>[];
  }>[];
  appState: readonly Readonly<{
    path: string;
    before: HistoryImpactValue;
    after: HistoryImpactValue;
  }>[];
}>;
