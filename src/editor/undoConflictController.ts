import type { HistoryImpact, HistoryImpactValue } from "./historyImpact";

export type HistorySource = Readonly<{
  actor: "human" | "ai" | "unknown";
  origin?: "action" | "external" | "native" | "load" | "unknown";
  operationId?: string;
}>;

export type PreviewIdentity = Readonly<{
  token: object;
  revision: number;
  direction: "undo" | "redo";
}>;

export type HistoryConflictInput = Readonly<{
  preview: Readonly<{
    token: object;
    sessionId: string;
    revision: number;
    direction: "undo" | "redo";
    impact: HistoryImpact;
    impactDigest: string;
    hasUnknownSource: boolean;
    consumedEntries: ReadonlyArray<Readonly<{
      entryId: string;
      sequence: number | null;
      source: HistorySource;
    }>>;
  }>;
  committedAiWrites: ReadonlyArray<Readonly<{
    eventId: string;
    sessionId: string;
    sequence: number;
    kind: "entry" | "external";
    entryId?: string;
    source: HistorySource;
    impact: HistoryImpact;
    impactDigest: string;
  }>>;
  coverage: Readonly<{
    previewImpact: "complete" | "incomplete";
    consumedEntries: "complete" | "incomplete";
    aiWrites: "complete" | "incomplete";
  }>;
}>;

export type AffectedHistoryObject = Readonly<{
  objectType: "element" | "appState";
  objectId?: string;
  fields: readonly string[];
}>;

export type HistoryConflictResult = Readonly<{
  status: "ready" | "conflict" | "unknown";
  affected: readonly AffectedHistoryObject[];
  truncated: boolean;
}>;

const MAX_AFFECTED_OBJECTS = 20;
const MAX_FIELDS_PER_OBJECT = 8;

const validValue = (value: HistoryImpactValue, ancestors = new Set<object>()): boolean => {
  if (!value || typeof value !== "object" || ancestors.has(value)) return false;
  const next = new Set(ancestors).add(value);
  switch (value.type) {
    case "missing":
    case "undefined":
    case "null":
      return true;
    case "boolean":
      return typeof value.value === "boolean";
    case "number":
      return typeof value.value === "number" && Number.isFinite(value.value);
    case "string":
      return typeof value.value === "string";
    case "array":
      return Array.isArray(value.items) && value.items.every((item) => validValue(item, next));
    case "object": {
      if (!Array.isArray(value.entries)) return false;
      const keys = value.entries.map((entry) => entry.key);
      return keys.every((key) => typeof key === "string") &&
        new Set(keys).size === keys.length &&
        value.entries.every((entry) => validValue(entry.value, next));
    }
    default:
      return false;
  }
};

const equalValue = (left: HistoryImpactValue, right: HistoryImpactValue): boolean => {
  if (left.type !== right.type) return false;
  switch (left.type) {
    case "missing":
    case "undefined":
    case "null":
      return true;
    case "boolean":
    case "number":
    case "string":
      return left.value === (right as typeof left).value;
    case "array": {
      const rightItems = (right as Extract<HistoryImpactValue, { type: "array" }>).items;
      return left.items.length === rightItems.length &&
        left.items.every((item, index) => equalValue(item, rightItems[index]));
    }
    case "object": {
      const rightEntries = (right as Extract<HistoryImpactValue, { type: "object" }>).entries;
      if (left.entries.length !== rightEntries.length) return false;
      const rightByKey = new Map(rightEntries.map((entry) => [entry.key, entry.value]));
      return left.entries.every((entry) => {
        const rightValue = rightByKey.get(entry.key);
        return rightValue !== undefined && equalValue(entry.value, rightValue);
      });
    }
  }
};

const validImpact = (impact: HistoryImpact): boolean => {
  try {
    if (!impact || !Array.isArray(impact.elements) || !Array.isArray(impact.appState)) return false;
    const elements = impact.elements as HistoryImpact["elements"];
    const appState = impact.appState as HistoryImpact["appState"];
    const elementIds = elements.map((element) => element.id);
    if (elementIds.some((id) => typeof id !== "string" || !id) ||
        new Set(elementIds).size !== elementIds.length) return false;
    for (const element of elements) {
      if (!["added", "removed", "updated"].includes(element.kind) || !Array.isArray(element.fields)) return false;
      const fields = element.fields as HistoryImpact["elements"][number]["fields"];
      const paths = fields.map((field) => field.path);
      if (paths.some((path) => typeof path !== "string" || !path) || new Set(paths).size !== paths.length ||
          fields.some((field) => !validValue(field.before) || !validValue(field.after))) return false;
    }
    const appPaths = appState.map((field) => field.path);
    return !appPaths.some((path) => typeof path !== "string" || !path) &&
      new Set(appPaths).size === appPaths.length &&
      appState.every((field) => validValue(field.before) && validValue(field.after));
  } catch {
    return false;
  }
};

const result = (status: HistoryConflictResult["status"],
  affected: AffectedHistoryObject[] = [], truncated = false): HistoryConflictResult => ({
  status, affected, truncated,
});

type MutableAffected = { objectType: "element" | "appState"; objectId?: string; fields: Set<string> };

const addAffected = (map: Map<string, MutableAffected>, objectType: "element" | "appState",
  objectId: string | undefined, fields: readonly string[]) => {
  const key = `${objectType}\0${objectId ?? ""}`;
  let item = map.get(key);
  if (!item) {
    item = { objectType, objectId, fields: new Set() };
    map.set(key, item);
  }
  for (const field of fields) item.fields.add(field);
};

const finalizeAffected = (map: Map<string, MutableAffected>) => {
  let truncated = map.size > MAX_AFFECTED_OBJECTS;
  const affected = [...map.values()].slice(0, MAX_AFFECTED_OBJECTS).map((item) => {
    const fields = [...item.fields].sort();
    if (fields.length > MAX_FIELDS_PER_OBJECT) truncated = true;
    return {
      objectType: item.objectType,
      ...(item.objectId === undefined ? {} : { objectId: item.objectId }),
      fields: fields.slice(0, MAX_FIELDS_PER_OBJECT),
    } satisfies AffectedHistoryObject;
  });
  return { affected, truncated };
};

/** Classifies a trusted snapshot of committed events. It stores no history or source ledger. */
export const classifyHistoryConflict = (input: HistoryConflictInput): HistoryConflictResult => {
  const { preview, committedAiWrites, coverage } = input;
  if (coverage.previewImpact !== "complete" || coverage.consumedEntries !== "complete" ||
      coverage.aiWrites !== "complete" || preview.hasUnknownSource ||
      !preview.token || !preview.sessionId || !Number.isSafeInteger(preview.revision) || preview.revision < 0 ||
      !preview.impactDigest || !validImpact(preview.impact) || preview.consumedEntries.length !== 1) {
    return result("unknown");
  }
  const target = preview.consumedEntries[0];
  if (!target.entryId || !Number.isSafeInteger(target.sequence) || (target.sequence ?? -1) < 0 ||
      target.source.actor !== "human") return result("unknown");

  const eventIds = new Set<string>();
  let priorSequence = -1;
  for (const event of committedAiWrites) {
    if (!event.eventId || eventIds.has(event.eventId) || !Number.isSafeInteger(event.sequence) ||
        event.sequence <= priorSequence || event.sequence === target.sequence || event.sessionId !== preview.sessionId ||
        event.source.actor !== "ai" || !event.source.operationId || !event.impactDigest ||
        (event.kind === "entry" && !event.entryId) || !validImpact(event.impact)) {
      return result("unknown");
    }
    eventIds.add(event.eventId);
    priorSequence = event.sequence;
  }

  const laterEvents = committedAiWrites.filter((event) => event.sequence > target.sequence!);
  const affected = new Map<string, MutableAffected>();

  for (const candidate of preview.impact.elements) {
    const related = laterEvents.flatMap((event) =>
      event.impact.elements.filter((element) => element.id === candidate.id)
        .map((element) => ({ sequence: event.sequence, element })),
    );
    if (!related.length) continue;

    if (candidate.kind !== "updated") {
      const latest = related[related.length - 1].element;
      const candidateByPath = new Map(candidate.fields.map((field) => [field.path, field.after]));
      const restoresLatest = latest.kind === candidate.kind && latest.fields.length > 0 &&
        latest.fields.every((field) => {
          const candidateAfter = candidateByPath.get(field.path);
          return candidateAfter !== undefined && equalValue(candidateAfter, field.after);
        });
      if (!restoresLatest) addAffected(affected, "element", candidate.id,
        candidate.fields.length ? candidate.fields.map((field) => field.path) : ["*"]);
      continue;
    }

    for (const field of candidate.fields) {
      let latestAfter: HistoryImpactValue | undefined;
      let wildcardWithoutField = false;
      for (let index = related.length - 1; index >= 0; index -= 1) {
        const aiElement = related[index].element;
        const aiField = aiElement.fields.find((item) => item.path === field.path);
        if (aiField) {
          latestAfter = aiField.after;
          break;
        }
        if (aiElement.kind !== "updated") {
          wildcardWithoutField = true;
          break;
        }
      }
      if (wildcardWithoutField || (latestAfter !== undefined && !equalValue(field.after, latestAfter))) {
        addAffected(affected, "element", candidate.id, [field.path]);
      }
    }
  }

  for (const field of preview.impact.appState) {
    let latestAfter: HistoryImpactValue | undefined;
    for (let eventIndex = laterEvents.length - 1; eventIndex >= 0; eventIndex -= 1) {
      const aiField = laterEvents[eventIndex].impact.appState.find((item) => item.path === field.path);
      if (aiField) {
        latestAfter = aiField.after;
        break;
      }
    }
    if (latestAfter !== undefined && !equalValue(field.after, latestAfter)) {
      addAffected(affected, "appState", undefined, [field.path]);
    }
  }

  if (!affected.size) return result("ready");
  const bounded = finalizeAffected(affected);
  return result("conflict", bounded.affected, bounded.truncated);
};
