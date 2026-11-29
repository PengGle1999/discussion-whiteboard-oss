import type { createMeetingModifyRuntime } from './meetingModifyRuntime';
import type { BoardModifyInput } from './meetingModifyTypes';
import type { WorkspaceDraft } from "../board/workspaceCodec";
import type { AttachmentRepository } from "../attachments/attachmentRepository";
import { createMeetingReadAssetReader } from "./meetingReadAssets";
import { createMeetingReadDependencySet, validateMeetingReadDependency, type MeetingReadDependencySet } from "./meetingReadDependencies";
import { MEETING_READ_LIMITS, MeetingReadContractError, type MeetingReadErrorCode } from "./meetingReadLimits";
import { createMeetingReadPaginator } from "./meetingReadPagination";
import { createMeetingReadProjection } from "./meetingReadProjection";
import { createMeetingReadRenderer } from "./meetingReadRenderer";
import { createMeetingReadSession, type MeetingReadPermissionView } from "./meetingReadSession";
import { createMeetingReadSnapshotStore, type MeetingElementBounds, type MeetingReadCaptureResult, type MeetingReadSnapshotHandle } from "./meetingReadSnapshot";
import { parseMeetingReadToolInput, type DiscussionAnchor, type MeetingReadToolName } from "./meetingReadTypes";
import { parseMeetingToolInput } from './meetingTools';
import type { BoardAddInput } from './meetingAddTypes';

export type MeetingAdditionHandler = Readonly<{
  setEnabled(enabled: boolean): boolean;
  status(operationId?: string): unknown;
  captureGuard(): () => boolean;
  execute(input: BoardAddInput, context: { authorize(): boolean; validate(): Promise<() => boolean> }): Promise<unknown>;
}>;

type CapturedCommittedState = Readonly<{
  draft: Pick<WorkspaceDraft, "boardState" | "elements" | "appState" | "files">;
  elementBounds: MeetingElementBounds;
}>;

export type MeetingConnectionState = Readonly<{
  connection: "disconnected" | "connected";
  permission: MeetingReadPermissionView["permission"];
  workspaceId?: string;
  meetingId?: string;
  remoteAckPending?: boolean;
}>;

export type MeetingConnectionAdapter = Readonly<{
  identity: Readonly<{ workspaceId: string; meetingId: string }>;
  getState(): MeetingConnectionState;
  subscribe(listener: () => void): () => void;
  requestGrant(): Readonly<{ actorId: string; ttlMs: number; expiresAt?: number }> | Promise<Readonly<{ actorId: string; ttlMs: number; expiresAt?: number }>>;
  requestPause(): void | Promise<void>;
  requestResume(): void | Promise<void>;
  requestRevoke(): void | Promise<void>;
  confirmLocalGrant?(): void;
  connectHost?(host: MeetingReadHostEndpoint): () => void;
}>;

export type MeetingReadHostEndpoint = ReturnType<typeof createMeetingReadHost>;

export const createMeetingReadHost = (options: Readonly<{
  workspaceId: string;
  meetingId: string | (() => string);
  generationId: string | (() => string);
  ownerInstanceId: string;
  now: () => number;
  createId: () => string;
  captureCommitted: () => CapturedCommittedState;
  repositoryForGeneration?: (generationId: string) => AttachmentRepository;
  decodeImage?: (blob: Blob, signal: AbortSignal, verifiedBytes: Uint8Array) => Promise<Readonly<{ pngBytes: Uint8Array; width: number; height: number }>>;
}>) => {
  const generationId = () => typeof options.generationId === "function" ? options.generationId() : options.generationId;
  const meetingId = () => typeof options.meetingId === "function" ? options.meetingId() : options.meetingId;
  const session = createMeetingReadSession({ ownerInstanceId: options.ownerInstanceId, now: options.now });
  let grantEpoch = 0;
  let ownerEpoch = 0;
  let mutations = 0;
  let disposed = false;
  let modification: ReturnType<typeof createMeetingModifyRuntime>['handler'] | null = null;
  let modificationEnabled=false; let modificationEpoch=0;
  let addition: MeetingAdditionHandler | null = null;
  let additionEnabled = false;
  let additionEpoch = 0;
  let actorId: string | null = null;
  let pendingLocate: DiscussionAnchor | null = null;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of [...listeners]) { try { listener(); } catch { /* observers cannot change host state */ } } };
  let releaseAuxiliary = (_snapshotId: string) => {};
  const marker = () => Object.freeze({ workspaceId: options.workspaceId, generationId: generationId(),
    ownerEpoch: `${options.ownerInstanceId}:${ownerEpoch}`, grantEpoch: `${options.ownerInstanceId}:grant:${grantEpoch}` });
  const snapshots = createMeetingReadSnapshotStore({ reader: session.reader, now: options.now, createId: options.createId, currentOwner: marker,
    onReleaseSnapshot: (snapshotId) => releaseAuxiliary(snapshotId) });
  const snapshotIds = new Set<string>();
  const paginator = createMeetingReadPaginator({ createCursorId: options.createId, now: options.now });
  const projection = createMeetingReadProjection({ paginator });
  const assetReader = options.repositoryForGeneration ? createMeetingReadAssetReader({ snapshotStore: snapshots,
    repositoryForGeneration: options.repositoryForGeneration, ...(options.decodeImage ? { decodeImage: options.decodeImage } : {}) }) : null;
  const renderer = createMeetingReadRenderer({ snapshotStore: snapshots });
  const dependencies = new Map<string, MeetingReadDependencySet>();
  const maxDependencies = 128;
  let dependencySequence = 0;
  releaseAuxiliary = (snapshotId: string) => {
    snapshotIds.delete(snapshotId);
    projection.releaseSnapshot(snapshotId);
    for (const [dependencySetId, dependency] of dependencies) if (dependency.snapshotId === snapshotId) dependencies.delete(dependencySetId);
    if (pendingLocate?.snapshotId === snapshotId) {
      pendingLocate = null;
      queueMicrotask(notify);
    }
  };
  const releaseSnapshot = (snapshotId: string) => {
    return snapshots.release(snapshotId);
  };
  const clearSnapshots = () => {
    for (const snapshotId of snapshotIds) { snapshots.release(snapshotId); projection.releaseSnapshot(snapshotId); }
    snapshotIds.clear(); dependencies.clear();
  };
  const revoked = (): MeetingReadCaptureResult => Object.freeze({ ok: false, error: "revoked" });
  const errorOutcome = (error: MeetingReadErrorCode) => Object.freeze({ status: "error" as const, error });
  const caughtOutcome = (error: unknown) => errorOutcome(error instanceof MeetingReadContractError && error.category === "limit"
    ? "limit-exceeded" : "unsupported");
  const wireBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const finalDelivery = (handle: MeetingReadSnapshotHandle, value: unknown, deliver: (value: unknown) => void, beforeDelivery?: () => void): boolean => {
    const snapshotId = handle.snapshot.snapshotId;
    const outcome = Object.freeze({ status: "success" as const, snapshotId, value });
    try {
      const image = value && typeof value === "object" && (value as { kind?: unknown }).kind === "image"
        ? value as { pngBytes?: unknown } : null;
      if (image?.pngBytes instanceof Uint8Array) {
        const metadata = Object.freeze({ ...outcome, value: { ...(value as Record<string, unknown>), pngBytes: undefined } });
        if (wireBytes(metadata) > MEETING_READ_LIMITS.jsonBytesPerPage ||
          wireBytes(metadata) + Math.ceil(image.pngBytes.byteLength / 3) * 4 > MEETING_READ_LIMITS.wireBytes) {
          deliver(errorOutcome("limit-exceeded")); return false;
        }
      } else if (wireBytes(outcome) > MEETING_READ_LIMITS.jsonBytesPerPage) {
        deliver(errorOutcome("limit-exceeded")); return false;
      }
    }
    catch { deliver(errorOutcome("unsupported")); return false; }
    if (!snapshots.authorizeDelivery(handle)) { deliver(errorOutcome("cancelled")); return false; }
    beforeDelivery?.();
    deliver(outcome);
    return true;
  };
  const registerDependency = (dependency: MeetingReadDependencySet) => {
    if (dependencies.size >= maxDependencies) throw new Error("dependency-limit");
    dependencies.set(dependency.dependencySetId, dependency);
  };
  const allDependency = async (snapshot: MeetingReadSnapshotHandle["snapshot"]) => {
    const existing = [...dependencies.values()].find((dependency) => dependency.snapshotId === snapshot.snapshotId && dependency.query.kind === "all");
    if (existing) return Object.freeze({ dependency: existing, fresh: false });
    if (dependencies.size >= maxDependencies) throw new Error("dependency-limit");
    const dependency = await createMeetingReadDependencySet({ dependencySetId: `overview:${++dependencySequence}`, snapshot, query: { kind: "all" } });
    return Object.freeze({ dependency, fresh: true });
  };
  const capture = async (requestActorId: string): Promise<MeetingReadCaptureResult> => {
    if (disposed) return revoked();
    let captured: CapturedCommittedState;
    try { captured = options.captureCommitted(); } catch { return Object.freeze({ ok: false, error: "busy" }); }
    const result = await snapshots.capture({ workspaceId: options.workspaceId, actorId: requestActorId, marker: marker(),
      draft: captured.draft, elementBounds: captured.elementBounds, busy: mutations > 0 });
    if (result.ok) snapshotIds.add(result.snapshot.snapshotId);
    return result;
  };
  return Object.freeze({
    permission: () => session.reader.permission(),
    subscribe(listener: () => void) {
      if (disposed || typeof listener !== "function" || listeners.size >= 8) return () => undefined;
      listeners.add(listener); return () => { listeners.delete(listener); };
    },
    grant(input: Readonly<{ actorId: string; ttlMs: number }>) {
      if (disposed) return null;
      additionEnabled = false; additionEpoch += 1; addition?.setEnabled(false); modificationEnabled=false; modificationEpoch++; modification?.setEnabled(false);
      grantEpoch += 1; actorId = input.actorId;
      const result = session.host.grant({ workspaceId: options.workspaceId, actorId: input.actorId, ttlMs: input.ttlMs }); notify(); return result;
    },
    pause() { modificationEpoch++; modificationEnabled=false; modification?.setEnabled(false);
      additionEpoch += 1;
      const result = session.host.pause();
      // The broker discards snapshot bindings on pause; reclaim their host capacity too.
      if (result) { pendingLocate = null; clearSnapshots(); }
      notify(); return result;
    },
    resume() { const result = session.host.resume(); notify(); return result; },
    revoke() { additionEnabled = false; additionEpoch += 1; addition?.setEnabled(false); modificationEnabled=false; modificationEpoch++; modification?.setEnabled(false); grantEpoch += 1; actorId = null; pendingLocate = null; clearSnapshots(); const result = session.host.revoke(); notify(); return result; },
    invalidateForReconnect() { additionEnabled = false; additionEpoch += 1; addition?.setEnabled(false); modificationEnabled=false; modificationEpoch++; modification?.setEnabled(false); ownerEpoch += 1; pendingLocate = null; clearSnapshots(); notify(); },
    capture,
    beginSnapshotRead(snapshotId: string, requestActorId: string) {
      return snapshots.beginReadResult(snapshotId, { workspaceId: options.workspaceId, actorId: requestActorId });
    },
    authorizeSnapshotDelivery: (handle: Parameters<typeof snapshots.authorizeDelivery>[0]) => snapshots.authorizeDelivery(handle),
    releaseSnapshot,
    runBoardMutation<T>(operation: () => Promise<T>): Promise<T> {
      if (disposed) throw new Error("meeting-read-host-disposed");
      mutations += 1;
      let pending: Promise<T>;
      try { pending = operation(); } catch (error) { mutations -= 1; throw error; }
      return pending.finally(() => { mutations -= 1; });
    },
    isBoardMutationPending: () => mutations > 0,
    offerLocate(anchor: DiscussionAnchor, requestActorId: string) {
      if (disposed || anchor.workspaceId !== options.workspaceId) return false;
      const handle = snapshots.beginReadResult(anchor.snapshotId, { workspaceId: options.workspaceId, actorId: requestActorId });
      if (!handle.ok) return false;
      const content = handle.handle.snapshot.content;
      const valid = (() => {
        if (anchor.kind === "board-region") return true;
        if (anchor.kind === "element") return anchor.elementIds.every((id) => content.sceneElements.some((element) => element.id === id && !element.isDeleted));
        if (anchor.kind === "text-range" && "elementId" in anchor) {
          const element = content.sceneElements.find((candidate) => candidate.id === anchor.elementId && !candidate.isDeleted);
          return element?.type === "text" && typeof element.text === "string" && anchor.endUtf16 <= element.text.length;
        }
        // Asset text/image regions require decoded content dimensions or text
        // bounds. The host refuses them until the asset reader supplies that
        // verified locate projection.
        return false;
      })();
      if (!valid || !snapshots.authorizeDelivery(handle.handle)) return false;
      pendingLocate = structuredClone(anchor); notify(); return true;
    },
    peekLocate: () => pendingLocate ? structuredClone(pendingLocate) : null,
    consumeLocate(expected?: DiscussionAnchor) {
      const value = pendingLocate;
      if (!value || (expected && JSON.stringify(value) !== JSON.stringify(expected))) return null;
      pendingLocate = null; notify(); return structuredClone(value);
    },
    invalidateForRestore() { additionEnabled = false; additionEpoch += 1; addition?.setEnabled(false); modificationEnabled=false; modificationEpoch++; modification?.setEnabled(false); ownerEpoch += 1; pendingLocate = null; clearSnapshots(); session.host.revoke(); actorId = null; notify(); },
    dispose() { if (disposed) return; disposed = true; additionEnabled = false; additionEpoch += 1; addition?.setEnabled(false); modificationEnabled=false; modificationEpoch++; modification?.setEnabled(false); ownerEpoch += 1; actorId = null; pendingLocate = null; clearSnapshots(); snapshots.dispose(); paginator.dispose(); session.host.dispose(); notify(); listeners.clear(); },
    actor: () => actorId,
    registerModification(handler: ReturnType<typeof createMeetingModifyRuntime>['handler']) {
      modification=handler;modificationEnabled=false;modificationEpoch++;
      return ()=>{if(modification===handler){handler.setEnabled(false);modification=null;modificationEnabled=false;modificationEpoch++}};
    },
    setModificationEnabled(enabled:boolean){
      if(!modification||disposed||(enabled&&session.reader.permission().permission!=='active'))return false;
      modificationEpoch++;modificationEnabled=modification.setEnabled(enabled)&&enabled;notify();return modificationEnabled===enabled;
    },
    modificationEnabled:()=>modificationEnabled&&session.reader.permission().permission==='active',
    registerAddition(handler: MeetingAdditionHandler) {
      addition = handler; additionEnabled = false; additionEpoch += 1;
      return () => { if (addition === handler) { handler.setEnabled(false); addition = null; additionEnabled = false; additionEpoch += 1; } };
    },
    setAdditionEnabled(enabled: boolean) {
      if (!addition || disposed || (enabled && session.reader.permission().permission !== 'active')) return false;
      additionEpoch += 1;
      additionEnabled = addition.setEnabled(enabled) && enabled;
      notify(); return additionEnabled === enabled;
    },
    additionEnabled: () => additionEnabled && session.reader.permission().permission === 'active',
    async handleBoardRequest(request: Readonly<{ tool: MeetingReadToolName | 'board_add' | 'board_add_status' | 'board_modify' | 'board_modify_status'; input: unknown; actorId: string; isCurrent?: () => boolean }>, deliver: (value: unknown) => void): Promise<void> {
      if (!request.tool.startsWith("board_")) { deliver(errorOutcome("unsupported")); return; }
      let input: any;
      try { input = parseMeetingToolInput(request.tool, request.input); }
      catch { deliver(errorOutcome("unsupported")); return; }
      if (request.tool === 'board_modify_status' || request.tool === 'board_modify') {
        const epoch = modificationEpoch;
        const currentOwner = marker();
        const handler = modification;
        const readAllowed = () => {
          const permission = session.reader.permission();
          return !disposed && permission.permission === 'active' && permission.actorId === request.actorId &&
            input.meetingId === meetingId() && currentOwner.generationId === marker().generationId &&
            currentOwner.ownerEpoch === marker().ownerEpoch && currentOwner.grantEpoch === marker().grantEpoch;
        };
        if (!handler || !readAllowed()) { deliver(errorOutcome('needs-consent')); return; }
        if (request.tool === 'board_modify_status') {
          try { deliver({status:'success',value:{enabled:modificationEnabled,...handler.status(input.operationId) as object}}); }
          catch { deliver(errorOutcome('unsupported')); }
          return;
        }
        const authorize = () => readAllowed() && modificationEnabled && epoch === modificationEpoch && modification === handler && request.isCurrent?.() === true;
        if (!authorize()) { deliver(errorOutcome('needs-consent')); return; }
        const validate = async () => {
          for (let attempt=0; attempt<2; attempt++) {
            if (!authorize()) throw new Error('not-authorized');
            const initial = snapshots.beginReadResult(input.snapshotId,{workspaceId:options.workspaceId,actorId:request.actorId});
            if (!initial.ok) throw new Error(initial.error);
            const expected = input.dependencySetIds.map((id:string)=>dependencies.get(id));
            if (expected.some((d:MeetingReadDependencySet|undefined)=>!d || d.snapshotId!==input.snapshotId)) throw new Error('missing-dependency');
            const targetIds=(input as BoardModifyInput).changes.flatMap(c=>[c.id,c.patch.startId,c.patch.endId].filter((id):id is string=>typeof id==='string'));
            const targetDependency=await createMeetingReadDependencySet({dependencySetId:'modify-targets',snapshot:initial.handle.snapshot,query:{kind:'objects',objectIds:[...new Set(targetIds)]}});
            expected.push(targetDependency);
            const guard=handler.captureGuard(input as BoardModifyInput);
            const captured=options.captureCommitted();
            const result=await snapshots.withTransientSnapshot({workspaceId:options.workspaceId,actorId:request.actorId,marker:marker(),
              draft:captured.draft,elementBounds:captured.elementBounds,busy:mutations>0}, async candidate =>
              Promise.all(expected.map((dependency:MeetingReadDependencySet)=>validateMeetingReadDependency({dependency,current:candidate}))));
            if (!result.ok || result.value.some((v:{status:string})=>v.status!=='current')) throw new Error('dependency-changed');
            if (guard() && authorize()) return () => guard() && authorize();
          }
          throw new Error('busy');
        };
        try { const value=await handler.execute(input,{authorize,validate}); if(readAllowed()) deliver({status:'success',value}); else deliver(errorOutcome('cancelled')); }
        catch { deliver(errorOutcome('unsupported')); }
        return;
      }
      if (request.tool === 'board_add_status' || request.tool === 'board_add') {
        const epoch = additionEpoch;
        const currentOwner = marker();
        const handler = addition;
        const readAllowed = () => {
          const permission = session.reader.permission();
          return !disposed && permission.permission === 'active' && permission.actorId === request.actorId &&
            input.meetingId === meetingId() && currentOwner.generationId === marker().generationId &&
            currentOwner.ownerEpoch === marker().ownerEpoch && currentOwner.grantEpoch === marker().grantEpoch;
        };
        if (!handler || !readAllowed()) { deliver(errorOutcome('needs-consent')); return; }
        if (request.tool === 'board_add_status') {
          try { deliver({status:'success',value:{enabled:additionEnabled,...handler.status(input.operationId) as object}}); }
          catch { deliver(errorOutcome('unsupported')); }
          return;
        }
        const authorize = () => readAllowed() && additionEnabled && epoch === additionEpoch && addition === handler && request.isCurrent?.() === true;
        if (!authorize()) { deliver(errorOutcome('needs-consent')); return; }
        const validate = async () => {
          for (let attempt=0; attempt<2; attempt++) {
            if (!authorize()) throw new Error('not-authorized');
            const initial = snapshots.beginReadResult(input.snapshotId,{workspaceId:options.workspaceId,actorId:request.actorId});
            if (!initial.ok) throw new Error(initial.error);
            const expected = input.dependencySetIds.map((id:string)=>dependencies.get(id));
            if (expected.some((d:MeetingReadDependencySet|undefined)=>!d || d.snapshotId!==input.snapshotId)) throw new Error('missing-dependency');
            const guard=handler.captureGuard();
            const captured=options.captureCommitted();
            const result=await snapshots.withTransientSnapshot({workspaceId:options.workspaceId,actorId:request.actorId,marker:marker(),
              draft:captured.draft,elementBounds:captured.elementBounds,busy:mutations>0}, async candidate =>
              Promise.all(expected.map((dependency:MeetingReadDependencySet)=>validateMeetingReadDependency({dependency,current:candidate}))));
            if (!result.ok || result.value.some((v:{status:string})=>v.status!=='current')) throw new Error('dependency-changed');
            if (guard() && authorize()) return () => guard() && authorize();
          }
          throw new Error('busy');
        };
        try { const value=await handler.execute(input,{authorize,validate}); if(readAllowed()) deliver({status:'success',value}); else deliver(errorOutcome('cancelled')); }
        catch { deliver(errorOutcome('unsupported')); }
        return;
      }
      if (request.tool === "board_overview") {
        if (input.meetingId !== meetingId()) { deliver(errorOutcome("unsupported")); return; }
        let snapshot;
        if (input.cursor) {
          const continuation = snapshots.beginReadResult(input.snapshotId, { workspaceId: options.workspaceId, actorId: request.actorId });
          if (!continuation.ok) { deliver(errorOutcome(continuation.error)); return; }
          snapshot = continuation.handle.snapshot;
          try {
            const tracked = await allDependency(snapshot);
            const page = await projection.overview(snapshot, { cursor: input.cursor });
            finalDelivery(continuation.handle, Object.freeze({ ...page, dependencySetId: tracked.dependency.dependencySetId }), deliver,
              tracked.fresh ? () => registerDependency(tracked.dependency) : undefined);
          } catch (error) { deliver(caughtOutcome(error)); }
          finally { if (!snapshotIds.has(snapshot.snapshotId)) releaseAuxiliary(snapshot.snapshotId); }
          return;
        } else {
          const captured = await capture(request.actorId);
          if (!captured.ok) { deliver(errorOutcome(captured.error)); return; }
          snapshot = captured.snapshot;
        }
        const initial = snapshots.beginReadResult(snapshot.snapshotId, { workspaceId: options.workspaceId, actorId: request.actorId });
        if (!initial.ok) { deliver(errorOutcome(initial.error)); return; }
        try {
          const tracked = await allDependency(snapshot);
          const page = await projection.overview(snapshot);
          finalDelivery(initial.handle, Object.freeze({ ...page, dependencySetId: tracked.dependency.dependencySetId }), deliver,
            tracked.fresh ? () => registerDependency(tracked.dependency) : undefined);
        } catch (error) { deliver(caughtOutcome(error)); }
        finally { if (!snapshotIds.has(snapshot.snapshotId)) releaseAuxiliary(snapshot.snapshotId); }
        return;
      }
      if (request.tool === "board_release_snapshot") {
        const initial = snapshots.beginReadResult(input.snapshotId, { workspaceId: options.workspaceId, actorId: request.actorId });
        if (!initial.ok) { deliver(errorOutcome(initial.error)); return; }
        if (!snapshots.authorizeDelivery(initial.handle)) { deliver(errorOutcome("cancelled")); return; }
        const released = releaseSnapshot(input.snapshotId);
        deliver(Object.freeze({ status: "success", snapshotId: input.snapshotId, value: Object.freeze({ released }) })); return;
      }
      const initial = snapshots.beginReadResult(input.snapshotId, { workspaceId: options.workspaceId, actorId: request.actorId });
      if (!initial.ok) { deliver(errorOutcome(initial.error)); return; }
      const snapshot = initial.handle.snapshot;
      if (request.tool === "board_read_objects") {
        try {
          const page = await projection.readObjects(snapshot, input);
          const subjects = "elementIds" in input ? await projection.resolveSubjects(snapshot, input.elementIds) : null;
          const dependency = await createMeetingReadDependencySet({ dependencySetId: `read:${++dependencySequence}`,
            snapshot, query: subjects ? { kind: "subjects", subjects } : { kind: "region", region: input.region } });
          if (dependencies.size >= maxDependencies) { deliver(errorOutcome("limit-exceeded")); return; }
          finalDelivery(initial.handle, Object.freeze({ ...page, dependencySetId: dependency.dependencySetId }), deliver, () => dependencies.set(dependency.dependencySetId, dependency));
        } catch (error) { deliver(caughtOutcome(error)); }
        // A released snapshot's pending projection may have created a cursor after pause.
        finally { if (!snapshotIds.has(snapshot.snapshotId)) releaseAuxiliary(snapshot.snapshotId); }
        return;
      }
      if (request.tool === "board_read_asset") {
        if (!assetReader) { deliver(errorOutcome("unsupported")); return; }
        const result = await assetReader.read({ ...input, workspaceId: options.workspaceId, actorId: request.actorId });
        if (!result.ok) { deliver(errorOutcome(result.error)); return; }
        try {
          const dependency = await createMeetingReadDependencySet({ dependencySetId: `asset:${++dependencySequence}`, snapshot,
            query: { kind: "subjects", subjects: Object.freeze([{ objectId: `attachment:${input.assetId}`, kind: "attachment", nativeId: input.assetId, missing: false }]) } });
          if (dependencies.size >= maxDependencies) { deliver(errorOutcome("limit-exceeded")); return; }
          const value = Object.freeze({ ...(result.value as Record<string, unknown>), dependencySetId: dependency.dependencySetId });
          finalDelivery(initial.handle, value, deliver, () => dependencies.set(dependency.dependencySetId, dependency));
        } catch (error) { deliver(caughtOutcome(error)); }
        return;
      }
      if (request.tool === "board_render_region") {
        let renderInput = input;
        if ("elementIds" in input) {
          const subjects = await projection.resolveSubjects(snapshot, input.elementIds);
          if (subjects.some((subject) => subject.missing || subject.kind !== "scene" || subject.nativeId === null)) { deliver(errorOutcome("unsupported")); return; }
          renderInput = Object.freeze({ ...input, elementIds: Object.freeze(subjects.map((subject) => subject.nativeId!)) });
        }
        const result = await renderer.render({ ...renderInput, workspaceId: options.workspaceId, actorId: request.actorId });
        if (!result.ok) { deliver(errorOutcome(result.error)); return; }
        const dependency = (result.value as { dependency?: MeetingReadDependencySet }).dependency;
        if (!dependency || dependencies.size >= maxDependencies) { deliver(errorOutcome("limit-exceeded")); return; }
        const { dependency: _dependency, ...rendered } = result.value as Record<string, unknown> & { dependency: MeetingReadDependencySet };
        finalDelivery(initial.handle, Object.freeze({ ...rendered, dependencySetId: dependency.dependencySetId }), deliver,
          () => dependencies.set(dependency.dependencySetId, dependency)); return;
      }
      if (request.tool === "board_validate_read") {
        const dependency = dependencies.get(input.dependencySetId);
        if (!dependency || dependency.snapshotId !== input.snapshotId) { deliver(errorOutcome("unsupported")); return; }
        let captured: CapturedCommittedState;
        try { captured = options.captureCommitted(); } catch { deliver(errorOutcome("busy")); return; }
        const current = await snapshots.withTransientSnapshot({ workspaceId: options.workspaceId, actorId: request.actorId, marker: marker(),
          draft: captured.draft, elementBounds: captured.elementBounds, busy: mutations > 0 },
        async (candidate) => validateMeetingReadDependency({ dependency, current: candidate }));
        if (!current.ok) { deliver(errorOutcome(current.error)); return; }
        try {
          finalDelivery(initial.handle, current.value, deliver);
        } catch (error) { deliver(caughtOutcome(error)); }
        return;
      }
      if (request.tool === "board_locate") {
        let anchor: DiscussionAnchor = input.anchor;
        if (anchor.kind === "element") {
          const subjects = await projection.resolveSubjects(snapshot, anchor.elementIds);
          if (subjects.some((subject) => subject.missing || subject.kind !== "scene" || subject.nativeId === null)) { deliver(errorOutcome("unsupported")); return; }
          anchor = Object.freeze({ ...anchor, elementIds: Object.freeze(subjects.map((subject) => subject.nativeId!)) });
        } else if (anchor.kind === "text-range" && "elementId" in anchor) {
          const [subject] = await projection.resolveSubjects(snapshot, [anchor.elementId]);
          if (!subject || subject.missing || subject.kind !== "scene" || subject.nativeId === null) { deliver(errorOutcome("unsupported")); return; }
          anchor = Object.freeze({ ...anchor, elementId: subject.nativeId });
        }
        const content = snapshot.content;
        let valid = anchor.kind === "board-region";
        if (anchor.kind === "element") valid = anchor.elementIds.every((id) => content.sceneElements.some((element) => element.id === id && !element.isDeleted));
        else if (anchor.kind === "text-range" && "elementId" in anchor) {
          const element = content.sceneElements.find((candidate) => candidate.id === anchor.elementId && !candidate.isDeleted);
          valid = element?.type === "text" && typeof element.text === "string" && anchor.endUtf16 <= element.text.length;
        } else if ((anchor.kind === "text-range" || anchor.kind === "image-region") && "assetId" in anchor && assetReader) {
          const metadata = content.boardState.attachments.find((asset) => asset.id === anchor.assetId);
          if (metadata?.sha256 === anchor.assetVersion) {
            const asset = await assetReader.read({ snapshotId: snapshot.snapshotId, workspaceId: options.workspaceId, actorId: request.actorId,
              assetId: anchor.assetId, representation: anchor.kind === "text-range" ? "text" : "image",
              ...(anchor.kind === "text-range" ? { range: { startUtf16: anchor.startUtf16, lengthUtf16: anchor.endUtf16 - anchor.startUtf16 } } : {}) });
            if (asset.ok && anchor.kind === "text-range") valid = (asset.value as { totalUtf16Units?: number }).totalUtf16Units! >= anchor.endUtf16;
            else if (asset.ok && anchor.kind === "image-region") {
              const image = asset.value as { width?: number; height?: number };
              valid = anchor.region.x >= 0 && anchor.region.y >= 0 && anchor.region.x + anchor.region.width <= (image.width ?? -1) && anchor.region.y + anchor.region.height <= (image.height ?? -1);
            }
          }
        }
        if (!valid) { deliver(errorOutcome("unsupported")); return; }
        if (finalDelivery(initial.handle, Object.freeze({ accepted: true }), deliver, () => { pendingLocate = structuredClone(anchor); })) notify();
        return;
      }
      deliver(errorOutcome("unsupported"));
    },
  });
};
