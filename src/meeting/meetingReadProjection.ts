import type { PersistedExcalidrawElement, PersistedSceneFile } from "../board/workspaceCodec";
import { MeetingReadContractError, MEETING_READ_LIMITS } from "./meetingReadLimits";
import type { MeetingReadPage, createMeetingReadPaginator } from "./meetingReadPagination";
import type { MeetingReadSnapshot } from "./meetingReadSnapshot";
import type { BoardRegion } from "./meetingReadTypes";

export type MeetingReadProjectionKind = "scene" | "keypoint" | "source-card" | "selection" | "attachment" | "scene-file";

export type MeetingReadOverviewItem = Readonly<{
  objectId: string;
  kind: MeetingReadProjectionKind;
  nativeId: string;
  bounds?: Readonly<{ x: number; y: number; width: number; height: number }>;
  preview: Readonly<{
    value: string;
    truncated: boolean;
    readInput: Readonly<{ snapshotId: string; elementIds: readonly string[] }>;
  }>;
}>;

export type MeetingReadProjectionRecord =
  | Readonly<{ recordType: "object"; objectId: string; objectKind: MeetingReadProjectionKind; nativeId: string; value: unknown }>
  | Readonly<{ recordType: "text-chunk"; objectId: string; objectKind: MeetingReadProjectionKind; nativeId: string; field: string; rangeUtf16: Readonly<{ start: number; end: number }>; totalUtf16Units: number; totalCodePoints: number; value: string }>
  | Readonly<{ recordType: "points-segment"; objectId: string; objectKind: "scene"; nativeId: string; field: "points"; encoding: "flat-xy"; pointRange: Readonly<{ start: number; end: number }>; values: readonly number[] }>
  | Readonly<{ recordType: "pressures-segment"; objectId: string; objectKind: "scene"; nativeId: string; field: "pressures"; pointRange: Readonly<{ start: number; end: number }>; values: readonly number[] }>
  | Readonly<{ recordType: "missing"; objectId: string; nativeId?: undefined; objectKind?: undefined }>;

export type MeetingReadProjectionSubject = Readonly<{
  objectId: string;
  kind: MeetingReadProjectionKind | null;
  nativeId: string | null;
  missing: boolean;
}>;

export type MeetingReadOverviewPage = Readonly<{
  snapshotId: string;
  expiresAtMs: number;
  contentDigest: string;
  counts: Readonly<Record<"scene" | "keypoint" | "sourceCard" | "selection" | "attachment" | "sceneFile" | "total", number>>;
  boardBounds: Readonly<{ x: number; y: number; width: number; height: number }> | null;
  index: MeetingReadPage<MeetingReadOverviewItem>;
}>;

type Paginator = ReturnType<typeof createMeetingReadPaginator>;
type IndexedObject = Readonly<{
  objectId: string;
  kind: MeetingReadProjectionKind;
  nativeId: string;
  source: unknown;
  bounds?: readonly [number, number, number, number];
}>;

const PREVIEW_CODE_POINTS = 64;
const POINTS_PER_SEGMENT = 512;
const FORBIDDEN_WIRE_KEYS = new Set(["storageRef", "localPath", "path", "blob", "dataURL", "rawDataURL"]);
const BODY_TEXT_FIELDS = new Set(["text", "originalText", "selectedText"]);
export const MEETING_READ_PROJECTION_HOST_HEADROOM_BYTES = 8 * 1_024;
const OVERVIEW_WRAPPER_HEADROOM_BYTES = 4 * 1_024;
const DETAIL_PAGE_BYTES = MEETING_READ_LIMITS.jsonBytesPerPage - MEETING_READ_PROJECTION_HOST_HEADROOM_BYTES;
const OVERVIEW_INDEX_PAGE_BYTES = DETAIL_PAGE_BYTES - OVERVIEW_WRAPPER_HEADROOM_BYTES;
const utf8Bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

const contractError = (reason: string): never => {
  throw new MeetingReadContractError("protocol", reason);
};
const limitError = (): never => {
  throw new MeetingReadContractError("limit", "limit-exceeded");
};

const splitAtCodePoints = (value: string, maxCodePoints: number): Readonly<{ value: string; endUtf16: number; truncated: boolean }> => {
  let endUtf16 = 0;
  let count = 0;
  while (endUtf16 < value.length && count < maxCodePoints) {
    const codePoint = value.codePointAt(endUtf16);
    if (codePoint === undefined) break;
    endUtf16 += codePoint > 0xffff ? 2 : 1;
    count += 1;
  }
  return Object.freeze({ value: value.slice(0, endUtf16), endUtf16, truncated: endUtf16 < value.length });
};

const codePointCount = (value: string): number => {
  let count = 0;
  for (let offset = 0; offset < value.length; count += 1) {
    const codePoint = value.codePointAt(offset);
    if (codePoint === undefined) break;
    offset += codePoint > 0xffff ? 2 : 1;
  }
  return count;
};

const preview = (snapshotId: string, objectId: string, value: string) => {
  const projected = splitAtCodePoints(value, PREVIEW_CODE_POINTS);
  return Object.freeze({
    value: projected.value,
    truncated: projected.truncated,
    readInput: Object.freeze({ snapshotId, elementIds: Object.freeze([objectId]) }),
  });
};

const dataUrlBytes = (file: PersistedSceneFile): number | undefined => {
  const comma = file.dataURL.indexOf(",");
  if (comma < 0 || !file.dataURL.slice(0, comma).endsWith(";base64")) return undefined;
  const encoded = file.dataURL.slice(comma + 1);
  if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded) || encoded.length % 4 !== 0) return undefined;
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  return (encoded.length / 4) * 3 - padding;
};

const createIndex = (snapshot: MeetingReadSnapshot, namespace: string): readonly IndexedObject[] => {
  const result: IndexedObject[] = [];
  const add = (kind: MeetingReadProjectionKind, nativeId: string, source: unknown, bounds?: readonly [number, number, number, number]) => {
    result.push(Object.freeze({ objectId: `mro:${namespace}:${kind}:${result.length}`, kind, nativeId, source, ...(bounds ? { bounds } : {}) }));
  };
  for (const element of snapshot.content.sceneElements) {
    if (element.isDeleted) continue;
    add("scene", element.id, element, snapshot.elementBounds[element.id]);
  }
  for (const item of snapshot.content.boardState.elements) add("keypoint", item.id, item);
  for (const item of snapshot.content.boardState.sourceCards) add("source-card", item.id, item);
  for (const item of snapshot.content.boardState.selections) add("selection", item.id, item);
  for (const item of snapshot.content.boardState.attachments) add("attachment", item.id, item);
  for (const id of Object.keys(snapshot.content.sceneFiles).sort()) add("scene-file", id, snapshot.content.sceneFiles[id]);
  return Object.freeze(result);
};

const previewText = (item: IndexedObject): string => {
  if (item.kind === "scene") {
    const element = item.source as PersistedExcalidrawElement;
    return typeof element.text === "string" ? element.text : `${element.type} ${element.id}`;
  }
  if (item.kind === "keypoint") return String((item.source as { text: string }).text);
  if (item.kind === "selection") return String((item.source as { selectedText: string }).selectedText);
  if (item.kind === "attachment") return String((item.source as { fileName: string }).fileName);
  if (item.kind === "source-card") return `source card ${item.nativeId}`;
  return `scene file ${item.nativeId}`;
};

const overviewItem = (snapshotId: string, item: IndexedObject): MeetingReadOverviewItem => {
  const bounds = item.bounds ? Object.freeze({
    x: item.bounds[0], y: item.bounds[1],
    width: item.bounds[2] - item.bounds[0], height: item.bounds[3] - item.bounds[1],
  }) : undefined;
  return Object.freeze({
    objectId: item.objectId,
    kind: item.kind,
    nativeId: item.nativeId,
    ...(bounds ? { bounds } : {}),
    preview: preview(snapshotId, item.objectId, previewText(item)),
  });
};

const boardBounds = (index: readonly IndexedObject[]) => {
  const values = index.flatMap((item) => item.kind === "scene" && item.bounds ? [item.bounds] : []);
  if (values.length === 0) return null;
  const left = Math.min(...values.map((value) => value[0]));
  const top = Math.min(...values.map((value) => value[1]));
  const right = Math.max(...values.map((value) => value[2]));
  const bottom = Math.max(...values.map((value) => value[3]));
  return Object.freeze({ x: left, y: top, width: right - left, height: bottom - top });
};

const queryDigest = async (value: unknown): Promise<string> => {
  if (!globalThis.crypto?.subtle) return contractError("query-hash-unavailable");
  try {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return contractError("query-hash-failed");
  }
};

const snapshotNamespace = (snapshot: MeetingReadSnapshot) => queryDigest({
  snapshotId: snapshot.snapshotId,
  contentDigest: snapshot.contentDigest,
});

const intersects = (bounds: readonly [number, number, number, number], region: BoardRegion) =>
  bounds[2] >= region.x && bounds[0] <= region.x + region.width && bounds[3] >= region.y && bounds[1] <= region.y + region.height;

type TextPlan = Readonly<{ field: string; pathKey: string; value: string; totalCodePoints: number; boundaries: readonly number[] }>;
type ProjectionPlan = Readonly<{ length: number; itemAt: (index: number) => MeetingReadProjectionRecord }>;

const textPlan = (value: string, path: readonly string[], forceChunk: boolean): TextPlan | null => {
  const boundaries = [0];
  let utf16 = 0;
  let codePoints = 0;
  while (utf16 < value.length) {
    const codePoint = value.codePointAt(utf16);
    if (codePoint === undefined) break;
    utf16 += codePoint > 0xffff ? 2 : 1;
    codePoints += 1;
    if (codePoints % MEETING_READ_LIMITS.textCodePointsPerPage === 0) boundaries.push(utf16);
  }
  if (boundaries.at(-1) !== value.length) boundaries.push(value.length);
  if (!forceChunk && codePoints <= MEETING_READ_LIMITS.textCodePointsPerPage) return null;
  if (codePoints === 0) return null;
  return Object.freeze({ field: path.join("."), pathKey: JSON.stringify(path), value, totalCodePoints: codePoints, boundaries: Object.freeze(boundaries) });
};

const collectTextPlans = (value: unknown, path: readonly string[], plans: TextPlan[], sceneRoot = false): void => {
  if (typeof value === "string") {
    const plan = textPlan(value, path, BODY_TEXT_FIELDS.has(path.at(-1) ?? ""));
    if (plan) plans.push(plan);
    return;
  }
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) collectTextPlans(value[index], [...path, String(index)], plans);
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_WIRE_KEYS.has(key) || (sceneRoot && (key === "points" || key === "pressures"))) continue;
    collectTextPlans(child, [...path, key], plans);
  }
};

const sanitiseBase = (value: unknown, textByPath: ReadonlyMap<string, TextPlan>, path: readonly string[] = [], sceneRoot = false): unknown => {
  if (typeof value === "string") {
    const plan = textByPath.get(JSON.stringify(path));
    return plan ? Object.freeze({ chunked: true, field: plan.field, totalUtf16Units: value.length, totalCodePoints: plan.totalCodePoints, chunks: plan.boundaries.length - 1 }) : value;
  }
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return Object.freeze(value.map((child, index) => sanitiseBase(child, textByPath, [...path, String(index)])));
  if (typeof value !== "object") return contractError("unsupported-projection-value");
  const result: Record<string, unknown> = Object.create(null);
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_WIRE_KEYS.has(key)) continue;
    if (sceneRoot && key === "points" && Array.isArray(child)) {
      result.points = Object.freeze({ segmented: true, encoding: "flat-xy", points: child.length, segments: Math.ceil(child.length / POINTS_PER_SEGMENT) });
      continue;
    }
    if (sceneRoot && key === "pressures" && Array.isArray(child)) {
      result.pressures = Object.freeze({ segmented: true, points: child.length, segments: Math.ceil(child.length / POINTS_PER_SEGMENT) });
      continue;
    }
    result[key] = sanitiseBase(child, textByPath, [...path, key]);
  }
  return Object.freeze(result);
};

const createPlan = (item: IndexedObject): ProjectionPlan => {
  let source = item.source;
  if (item.kind === "scene-file") {
    const file = item.source as PersistedSceneFile;
    const bytes = dataUrlBytes(file);
    source = { id: file.id, mimeType: file.mimeType, ...(bytes === undefined ? {} : { bytes }) };
  }
  const texts: TextPlan[] = [];
  collectTextPlans(source, [], texts, item.kind === "scene");
  const textByPath = new Map(texts.map((plan) => [plan.pathKey, plan]));
  const scene = item.kind === "scene" ? source as PersistedExcalidrawElement : null;
  const points = scene && Array.isArray(scene.points) ? scene.points as unknown[] : [];
  const pressures = scene && Array.isArray(scene.pressures) ? scene.pressures as number[] : [];
  const textRecords = texts.reduce((sum, plan) => sum + plan.boundaries.length - 1, 0);
  const pointRecords = Math.ceil(points.length / POINTS_PER_SEGMENT);
  const pressureRecords = Math.ceil(pressures.length / POINTS_PER_SEGMENT);
  const length = 1 + textRecords + pointRecords + pressureRecords;
  return Object.freeze({
    length,
    itemAt(index: number): MeetingReadProjectionRecord {
      if (index === 0) return Object.freeze({ recordType: "object", objectId: item.objectId, objectKind: item.kind, nativeId: item.nativeId, value: sanitiseBase(source, textByPath, [], item.kind === "scene") });
      let offset = index - 1;
      for (const plan of texts) {
        const chunks = plan.boundaries.length - 1;
        if (offset < chunks) {
          const start = plan.boundaries[offset]!;
          const end = plan.boundaries[offset + 1]!;
          return Object.freeze({ recordType: "text-chunk", objectId: item.objectId, objectKind: item.kind, nativeId: item.nativeId, field: plan.field, rangeUtf16: Object.freeze({ start, end }), totalUtf16Units: plan.value.length, totalCodePoints: plan.totalCodePoints, value: plan.value.slice(start, end) });
        }
        offset -= chunks;
      }
      if (offset < pointRecords) {
        const start = offset * POINTS_PER_SEGMENT;
        const end = Math.min(points.length, start + POINTS_PER_SEGMENT);
        const values: number[] = [];
        for (let point = start; point < end; point += 1) {
          const pair = points[point];
          if (!Array.isArray(pair) || pair.length < 2) return contractError("unsupported-projection-value");
          values.push(pair[0] as number, pair[1] as number);
        }
        return Object.freeze({ recordType: "points-segment", objectId: item.objectId, objectKind: "scene", nativeId: item.nativeId, field: "points", encoding: "flat-xy", pointRange: Object.freeze({ start, end }), values: Object.freeze(values) });
      }
      offset -= pointRecords;
      if (offset < pressureRecords) {
        const start = offset * POINTS_PER_SEGMENT;
        const end = Math.min(pressures.length, start + POINTS_PER_SEGMENT);
        return Object.freeze({ recordType: "pressures-segment", objectId: item.objectId, objectKind: "scene", nativeId: item.nativeId, field: "pressures", pointRange: Object.freeze({ start, end }), values: Object.freeze(pressures.slice(start, end)) });
      }
      return contractError("invalid-sequence-index");
    },
  });
};

const missingPlan = (objectId: string): ProjectionPlan => Object.freeze({
  length: 1,
  itemAt: () => Object.freeze({ recordType: "missing", objectId }),
});

const sequence = (plans: readonly ProjectionPlan[]) => {
  const ends: number[] = [];
  let length = 0;
  for (const plan of plans) {
    length += plan.length;
    if (!Number.isSafeInteger(length)) return limitError();
    ends.push(length);
  }
  return Object.freeze({
    length,
    itemAt(index: number): MeetingReadProjectionRecord {
      if (!Number.isSafeInteger(index) || index < 0 || index >= length) return contractError("invalid-sequence-index");
      let low = 0;
      let high = ends.length - 1;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (index < ends[middle]!) high = middle;
        else low = middle + 1;
      }
      const start = low === 0 ? 0 : ends[low - 1]!;
      return plans[low]!.itemAt(index - start);
    },
  });
};

export const createMeetingReadProjection = (options: Readonly<{ paginator: Paginator }>) => {
  if (!options?.paginator) return contractError("invalid-options");
  return Object.freeze({
    async overview(snapshot: MeetingReadSnapshot, input: Readonly<{ cursor?: string }> = {}): Promise<MeetingReadOverviewPage> {
      const index = createIndex(snapshot, await snapshotNamespace(snapshot));
      const counts = Object.freeze({
        scene: index.filter((item) => item.kind === "scene").length,
        keypoint: snapshot.content.boardState.elements.length,
        sourceCard: snapshot.content.boardState.sourceCards.length,
        selection: snapshot.content.boardState.selections.length,
        attachment: snapshot.content.boardState.attachments.length,
        sceneFile: Object.keys(snapshot.content.sceneFiles).length,
        total: index.length,
      });
      const page = options.paginator.paginateJsonSequence<MeetingReadOverviewItem>({
        snapshotId: snapshot.snapshotId,
        queryKey: "overview:index:v1",
        length: index.length,
        itemAt: (position: number) => overviewItem(snapshot.snapshotId, index[position]!),
        maxPageBytes: OVERVIEW_INDEX_PAGE_BYTES,
        ...(input.cursor ? { cursor: input.cursor } : {}),
      });
      const result = Object.freeze({ snapshotId: snapshot.snapshotId, expiresAtMs: snapshot.expiresAtMs, contentDigest: snapshot.contentDigest, counts, boardBounds: boardBounds(index), index: page });
      if (utf8Bytes(result) > DETAIL_PAGE_BYTES) return limitError();
      return result;
    },

    async readObjects(
      snapshot: MeetingReadSnapshot,
      input: Readonly<{ elementIds: readonly string[]; cursor?: string }> | Readonly<{ region: BoardRegion; cursor?: string }>,
    ): Promise<MeetingReadPage<MeetingReadProjectionRecord>> {
      const index = createIndex(snapshot, await snapshotNamespace(snapshot));
      const byId = new Map(index.map((item) => [item.objectId, item]));
      let selected: readonly (IndexedObject | null)[];
      let query: unknown;
      if ("elementIds" in input) {
        selected = input.elementIds.map((id) => byId.get(id) ?? null);
        query = { kind: "elementIds", elementIds: input.elementIds };
      } else {
        selected = index.filter((item) => item.kind === "scene" && item.bounds && intersects(item.bounds, input.region));
        query = { kind: "region", region: input.region };
      }
      const queryKey = `objects:${await queryDigest(query)}`;
      const plans = selected.map((item, position) => item ? createPlan(item) : missingPlan("elementIds" in input ? input.elementIds[position]! : "unknown"));
      const records = sequence(plans);
      return options.paginator.paginateJsonSequence<MeetingReadProjectionRecord>({
        snapshotId: snapshot.snapshotId,
        queryKey,
        length: records.length,
        itemAt: records.itemAt,
        maxPageBytes: DETAIL_PAGE_BYTES,
        itemCost: (record: MeetingReadProjectionRecord) => record.recordType === "text-chunk" ? codePointCount(record.value) : 0,
        maxPageCost: MEETING_READ_LIMITS.textCodePointsPerPage,
        ...(input.cursor ? { cursor: input.cursor } : {}),
      });
    },

    async resolveSubjects(snapshot: MeetingReadSnapshot, typedIds: readonly string[]): Promise<readonly MeetingReadProjectionSubject[]> {
      const index = createIndex(snapshot, await snapshotNamespace(snapshot));
      const byId = new Map(index.map((item) => [item.objectId, item]));
      return Object.freeze(typedIds.map((objectId) => {
        const item = byId.get(objectId);
        return Object.freeze(item
          ? { objectId, kind: item.kind, nativeId: item.nativeId, missing: false }
          : { objectId, kind: null, nativeId: null, missing: true });
      }));
    },

    releaseSnapshot(snapshotId: string): number {
      return options.paginator.releaseSnapshot(snapshotId);
    },
  });
};
