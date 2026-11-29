import { MEETING_READ_LIMITS, MeetingReadContractError } from "./meetingReadLimits";
import type { BoardRegion } from "./meetingReadTypes";
import type { MeetingReadSnapshot } from "./meetingReadSnapshot";

export type MeetingReadDependencyQuery =
  | Readonly<{ kind: "objects"; objectIds: readonly string[] }>
  | Readonly<{ kind: "subjects"; subjects: readonly MeetingReadSubject[] }>
  | Readonly<{ kind: "region"; region: BoardRegion }>
  | Readonly<{ kind: "all" }>;

export type MeetingReadSubject = Readonly<{
  objectId: string;
  kind: "scene" | "keypoint" | "source-card" | "selection" | "attachment" | "scene-file" | null;
  nativeId: string | null;
  missing: boolean;
}>;

export type MeetingReadDependencySet = Readonly<{
  dependencySetId: string;
  snapshotId: string;
  workspaceId: string;
  generationId: string;
  query: MeetingReadDependencyQuery;
  includeRenderState: boolean;
  membershipIds: readonly string[];
  membershipEntries: readonly MeetingReadMembership[];
  membershipDigest: string | null;
  objectDigests: Readonly<Record<string, string>>;
  sourceCardDigests: Readonly<Record<string, string>>;
  sourceSelectionIds: Readonly<Record<string, readonly string[]>>;
  selectionDigests: Readonly<Record<string, string>>;
  assetDigests: Readonly<Record<string, string>>;
  assetMetadataDigests: Readonly<Record<string, string>>;
  sceneFileDigests: Readonly<Record<string, string>>;
  renderStateDigest: string | null;
  missingIds: readonly string[];
}>;

type MeetingReadMembership = Readonly<{
  kind: "object" | "attachment" | "scene-file" | "selection";
  id: string;
}>;

const encoder = new TextEncoder();
const sha256 = async (value: unknown): Promise<string> => {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(value)) as BufferSource);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
};
const invalid = (): never => { throw new MeetingReadContractError("protocol", "invalid-dependency-query"); };
const frozenRecord = (entries: readonly (readonly [string, string])[]) => Object.freeze(Object.fromEntries(entries));
const intersects = (bounds: readonly [number, number, number, number], region: BoardRegion) => {
  const right = region.x + region.width;
  const bottom = region.y + region.height;
  return bounds[0] <= right && bounds[2] >= region.x && bounds[1] <= bottom && bounds[3] >= region.y;
};
const validateRegion = (region: BoardRegion): BoardRegion => {
  const values = [region.x, region.y, region.width, region.height];
  if (values.some((value) => !Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) || region.width <= 0 || region.height <= 0 || Math.abs(region.x + region.width) > Number.MAX_SAFE_INTEGER || Math.abs(region.y + region.height) > Number.MAX_SAFE_INTEGER) return invalid();
  return Object.freeze({ ...region });
};
const cloneQuery = (query: MeetingReadDependencyQuery): MeetingReadDependencyQuery => {
  if (query.kind === "all") return Object.freeze({ kind: "all" });
  if (query.kind === "region") return Object.freeze({ kind: "region", region: validateRegion(query.region) });
  if (query.kind === "subjects") {
    if (query.subjects.length === 0 || query.subjects.length > MEETING_READ_LIMITS.objectsPerPage) return invalid();
    const subjects = query.subjects.map((subject) => {
      if (typeof subject.objectId !== "string" || subject.objectId.length === 0 || subject.objectId.length > MEETING_READ_LIMITS.maxIdentifierUtf16Units ||
        subject.missing !== (subject.kind === null || subject.nativeId === null) || (subject.nativeId !== null && (subject.nativeId.length === 0 || subject.nativeId.length > MEETING_READ_LIMITS.maxIdentifierUtf16Units))) return invalid();
      return Object.freeze({ ...subject });
    });
    if (new Set(subjects.map((subject) => subject.objectId)).size !== subjects.length) return invalid();
    return Object.freeze({ kind: "subjects", subjects: Object.freeze(subjects) });
  }
  if (query.objectIds.length === 0 || query.objectIds.length > MEETING_READ_LIMITS.objectsPerPage || new Set(query.objectIds).size !== query.objectIds.length || query.objectIds.some((id) => typeof id !== "string" || id.length === 0 || id.length > MEETING_READ_LIMITS.maxIdentifierUtf16Units)) return invalid();
  return Object.freeze({ kind: "objects", objectIds: Object.freeze([...query.objectIds]) });
};

type ObjectSubject = Readonly<{ kind: "scene" | "board"; value: unknown }>;
const indexes = (snapshot: MeetingReadSnapshot) => {
  const objects = new Map<string, ObjectSubject>();
  const scene = new Map<string, Readonly<Record<string, unknown>>>();
  for (const element of snapshot.content.sceneElements) {
    if (element.isDeleted) continue;
    if (objects.has(element.id)) invalid();
    objects.set(element.id, { kind: "scene", value: element });
    scene.set(element.id, element);
  }
  for (const card of snapshot.content.boardState.elements) {
    if (objects.has(card.id)) invalid();
    objects.set(card.id, { kind: "board", value: card });
  }
  const sourceCards = new Map(snapshot.content.boardState.sourceCards.map((card) => [card.id, card] as const));
  const assets = new Map(snapshot.content.boardState.attachments.map((asset) => [asset.id, asset] as const));
  if ([...sourceCards.keys()].some((id) => objects.has(id))) invalid();
  const files = new Map(Object.entries(snapshot.content.sceneFiles));
  const selections = new Map(snapshot.content.boardState.selections.map((selection) => [selection.id, selection] as const));
  return { objects, scene, sourceCards, assets, files, selections };
};
const relationIds = (element: Readonly<Record<string, unknown>>): string[] => {
  const result: string[] = [];
  for (const key of ["containerId", "frameId"] as const) if (typeof element[key] === "string") result.push(element[key] as string);
  for (const key of ["startBinding", "endBinding"] as const) {
    const binding = element[key];
    if (binding && typeof binding === "object" && typeof (binding as { elementId?: unknown }).elementId === "string") result.push((binding as { elementId: string }).elementId);
  }
  if (Array.isArray(element.boundElements)) for (const relation of element.boundElements) {
    if (relation && typeof relation === "object" && typeof (relation as { id?: unknown }).id === "string") result.push((relation as { id: string }).id);
  }
  return result;
};
const membership = (snapshot: MeetingReadSnapshot, query: MeetingReadDependencyQuery): MeetingReadMembership[] => {
  const index = indexes(snapshot);
  if (query.kind === "objects" || query.kind === "subjects") return [];
  if (query.kind === "all") return [
    ...snapshot.content.sceneElements.filter((element) => !element.isDeleted).map((element) => Object.freeze({ kind: "object" as const, id: element.id })),
    ...snapshot.content.boardState.elements.map((card) => Object.freeze({ kind: "object" as const, id: card.id })),
    ...snapshot.content.boardState.sourceCards.map((card) => Object.freeze({ kind: "object" as const, id: card.id })),
    ...snapshot.content.boardState.attachments.map((asset) => Object.freeze({ kind: "attachment" as const, id: asset.id })),
    ...Object.keys(snapshot.content.sceneFiles).map((id) => Object.freeze({ kind: "scene-file" as const, id })),
    ...snapshot.content.boardState.selections.map((selection) => Object.freeze({ kind: "selection" as const, id: selection.id })),
  ];
  const region = validateRegion(query.region);
  return snapshot.content.sceneElements.filter((element) => !element.isDeleted && intersects(snapshot.elementBounds[element.id]!, region)).map((element) => Object.freeze({ kind: "object" as const, id: element.id }));
};

const compute = async (snapshot: MeetingReadSnapshot, query: MeetingReadDependencyQuery, includeRenderState: boolean) => {
  const index = indexes(snapshot);
  const membershipEntries = membership(snapshot, query);
  const memberIds = membershipEntries.filter((entry) => entry.kind === "object").map((entry) => entry.id);
  const roots = query.kind === "objects" ? [...query.objectIds] : query.kind === "subjects" ? [] : [...memberIds];
  const objectIds = new Set<string>();
  const sourceIds = new Set<string>();
  const assetIds = new Set<string>();
  const fileIds = new Set<string>();
  const selectionIds = new Set<string>();
  const missingIds = new Set<string>();
  const rootIds = new Set(roots);
  if (query.kind === "subjects") for (const subject of query.subjects) {
    if (subject.missing || subject.kind === null || subject.nativeId === null) { missingIds.add(subject.objectId); continue; }
    if (subject.kind === "scene" || subject.kind === "keypoint") { roots.push(subject.nativeId); rootIds.add(subject.nativeId); }
    else if (subject.kind === "source-card") sourceIds.add(subject.nativeId);
    else if (subject.kind === "selection") selectionIds.add(subject.nativeId);
    else if (subject.kind === "attachment") assetIds.add(subject.nativeId);
    else fileIds.add(subject.nativeId);
  }
  if (query.kind === "all") {
    for (const id of index.assets.keys()) assetIds.add(id);
    for (const id of index.files.keys()) fileIds.add(id);
    for (const id of index.selections.keys()) selectionIds.add(id);
  }
  const queue = [...roots];
  while (queue.length > 0) {
    const id = queue.shift()!;
    const subject = index.objects.get(id);
    if (subject) {
      if (objectIds.has(id)) continue;
      objectIds.add(id);
      if (subject.kind === "scene") {
        const element = subject.value as Readonly<Record<string, unknown>>;
        for (const relation of relationIds(element)) queue.push(relation);
        for (const [candidateId, candidate] of index.scene) if (relationIds(candidate).includes(id)) queue.push(candidateId);
        if (typeof element.fileId === "string") fileIds.add(element.fileId);
      }
      else for (const sourceId of (subject.value as { sourceIds: readonly string[] }).sourceIds) queue.push(sourceId);
      continue;
    }
    if (index.sourceCards.has(id)) { sourceIds.add(id); continue; }
    if (rootIds.has(id)) return invalid();
    missingIds.add(id);
  }
  for (const selectionId of selectionIds) {
    const selection = index.selections.get(selectionId);
    if (!selection) return invalid();
    sourceIds.add(selection.sourceCardId);
  }
  for (const sourceId of sourceIds) {
    const source = index.sourceCards.get(sourceId);
    if (!source) return invalid();
    assetIds.add(source.attachmentId);
    for (const selection of index.selections.values()) if (selection.sourceCardId === sourceId) selectionIds.add(selection.id);
  }
  const objectDigests = await Promise.all([...objectIds].sort().map(async (id) => [id, await sha256(index.objects.get(id)!.value)] as const));
  const sourceCardDigests = await Promise.all([...sourceIds].sort().map(async (id) => [id, await sha256(index.sourceCards.get(id)!)] as const));
  const sourceSelectionIds = Object.freeze(Object.fromEntries([...sourceIds].sort().map((id) => [id, Object.freeze(
    [...index.selections.values()].filter((selection) => selection.sourceCardId === id).map((selection) => selection.id).sort(),
  )])));
  const selectionDigests = await Promise.all([...selectionIds].sort().map(async (id) => [id, await sha256(index.selections.get(id)!)] as const));
  const attachmentDigests = [...assetIds].sort().map((id) => {
    const asset = index.assets.get(id);
    if (!asset) return invalid();
    return [id, asset.sha256] as const;
  });
  const attachmentMetadataDigests = await Promise.all([...assetIds].sort().map(async (id) => {
    const asset = index.assets.get(id);
    if (!asset) return invalid();
    const { storageRef: _storageRef, ...wireMetadata } = asset;
    return [id, await sha256(wireMetadata)] as const;
  }));
  const fileDigests = await Promise.all([...fileIds].sort().map(async (id) => {
    const file = index.files.get(id);
    if (!file) return invalid();
    return [id, await sha256(file)] as const;
  }));
  return {
    membershipIds: Object.freeze(memberIds),
    membershipEntries: Object.freeze(membershipEntries),
    membershipDigest: query.kind === "objects" || query.kind === "subjects" ? null : await sha256(membershipEntries),
    objectDigests: frozenRecord(objectDigests),
    sourceCardDigests: frozenRecord(sourceCardDigests),
    sourceSelectionIds,
    selectionDigests: frozenRecord(selectionDigests),
    assetDigests: frozenRecord(attachmentDigests),
    assetMetadataDigests: frozenRecord(attachmentMetadataDigests),
    sceneFileDigests: frozenRecord(fileDigests),
    renderStateDigest: (query.kind === "objects" || query.kind === "subjects") && !includeRenderState ? null : await sha256(snapshot.content.renderState),
    missingIds: Object.freeze([...missingIds].sort()),
  };
};

export const createMeetingReadDependencySet = async (input: Readonly<{
  dependencySetId: string;
  snapshot: MeetingReadSnapshot;
  query: MeetingReadDependencyQuery;
  includeRenderState?: boolean;
}>): Promise<MeetingReadDependencySet> => {
  if (typeof input.dependencySetId !== "string" || input.dependencySetId.length === 0) return invalid();
  const query = cloneQuery(input.query);
  const includeRenderState = input.includeRenderState === true;
  const computed = await compute(input.snapshot, query, includeRenderState);
  return Object.freeze({ dependencySetId: input.dependencySetId, snapshotId: input.snapshot.snapshotId, workspaceId: input.snapshot.workspaceId, generationId: input.snapshot.generationId, query, includeRenderState, ...computed });
};

const digestObjects = async (snapshot: MeetingReadSnapshot, ids: readonly string[]) => {
  const index = indexes(snapshot);
  const output = new Map<string, string>();
  const missing: string[] = [];
  for (const id of ids) {
    const subject = index.objects.get(id);
    if (!subject) missing.push(id);
    else output.set(id, await sha256(subject.value));
  }
  return { output, missing, index };
};

export const validateMeetingReadDependency = async (input: Readonly<{
  dependency: MeetingReadDependencySet;
  current: MeetingReadSnapshot;
}>): Promise<Readonly<{ status: "current" | "changed" | "missing" | "invalidated"; changedIds: readonly string[] }>> => {
  const { dependency, current } = input;
  if (dependency.workspaceId !== current.workspaceId || dependency.generationId !== current.generationId) return Object.freeze({ status: "invalidated", changedIds: Object.freeze([]) });
  const changed = new Set<string>();
  const missing = new Set<string>();
  const objectState = await digestObjects(current, Object.keys(dependency.objectDigests));
  for (const id of objectState.missing) missing.add(id);
  for (const [id, digest] of objectState.output) if (dependency.objectDigests[id] !== digest) changed.add(id);
  for (const [id, digest] of Object.entries(dependency.sourceCardDigests)) {
    const source = objectState.index.sourceCards.get(id);
    if (!source) missing.add(id);
    else if (await sha256(source) !== digest) changed.add(id);
  }
  for (const [sourceId, oldSelectionIds] of Object.entries(dependency.sourceSelectionIds)) {
    const currentSelectionIds = [...objectState.index.selections.values()]
      .filter((selection) => selection.sourceCardId === sourceId)
      .map((selection) => selection.id)
      .sort();
    const old = new Set(oldSelectionIds);
    const currentIds = new Set(currentSelectionIds);
    for (const id of oldSelectionIds) if (!currentIds.has(id)) missing.add(`selection:${id}`);
    for (const id of currentSelectionIds) if (!old.has(id)) changed.add(`selection:${id}`);
  }
  for (const [id, digest] of Object.entries(dependency.selectionDigests)) {
    const selection = objectState.index.selections.get(id);
    if (!selection) missing.add(`selection:${id}`);
    else if (await sha256(selection) !== digest) changed.add(`selection:${id}`);
  }
  for (const [id, digest] of Object.entries(dependency.assetDigests)) {
    const asset = objectState.index.assets.get(id);
    if (!asset) missing.add(id);
    else if (asset.sha256 !== digest) changed.add(id);
  }
  for (const [id, digest] of Object.entries(dependency.assetMetadataDigests)) {
    const asset = objectState.index.assets.get(id);
    if (!asset) missing.add(id);
    else {
      const { storageRef: _storageRef, ...wireMetadata } = asset;
      if (await sha256(wireMetadata) !== digest) changed.add(id);
    }
  }
  for (const [id, digest] of Object.entries(dependency.sceneFileDigests)) {
    const file = objectState.index.files.get(id);
    if (!file) missing.add(`file:${id}`);
    else if (await sha256(file) !== digest) changed.add(`file:${id}`);
  }
  for (const id of dependency.missingIds) {
    if (!objectState.index.objects.has(id) && !objectState.index.sourceCards.has(id)) missing.add(id);
    else changed.add(id);
  }
  if (dependency.renderStateDigest !== null && await sha256(current.content.renderState) !== dependency.renderStateDigest) changed.add("render-state");
  if (dependency.query.kind !== "objects" && dependency.query.kind !== "subjects") {
    const currentMembers = membership(current, dependency.query);
    const oldMembers = dependency.membershipEntries;
    const key = (entry: MeetingReadMembership) => `${entry.kind}\0${entry.id}`;
    const label = (entry: MeetingReadMembership) => entry.kind === "object" ? entry.id : `${entry.kind}:${entry.id}`;
    const currentKeys = new Set(currentMembers.map(key));
    const oldKeys = new Set(oldMembers.map(key));
    for (const entry of oldMembers) if (!currentKeys.has(key(entry))) changed.add(label(entry));
    for (const entry of currentMembers) if (!oldKeys.has(key(entry))) changed.add(label(entry));
    if (changed.size === 0 && JSON.stringify(currentMembers) !== JSON.stringify(oldMembers)) for (const entry of currentMembers) changed.add(label(entry));
  }
  const ids = Object.freeze([...(missing.size > 0 ? missing : changed)].sort());
  return Object.freeze({ status: missing.size > 0 ? "missing" : changed.size > 0 ? "changed" : "current", changedIds: ids });
};
