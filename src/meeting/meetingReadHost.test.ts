import { describe, expect, it, vi } from "vitest";

const rendererHarness = vi.hoisted(() => ({ render: vi.fn(async () => Object.freeze({ ok: false, error: "unsupported" })) }));
vi.mock("./meetingReadRenderer", () => ({
  createMeetingReadRenderer: () => Object.freeze({ render: rendererHarness.render }),
}));
import { createMeetingReadHost } from "./meetingReadHost";
import { MemoryAttachmentRepository } from "../attachments/attachmentRepository";

const rectangle = (id: string, x = 0, version = 1) => ({
  id, type: "rectangle", x, y: 0, width: 10, height: 10, angle: 0, strokeColor: "#111", backgroundColor: "transparent",
  fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 1, opacity: 100, roundness: null, seed: 1,
  version, versionNonce: version, index: `a${x}`, isDeleted: false, groupIds: [], frameId: null, boundElements: null,
  updated: version, link: null, locked: false,
});

const draft = (elements: readonly unknown[] = []) => ({
  boardState: { elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [] },
  elements, files: {},
  appState: { viewBackgroundColor: "#fff", gridSize: null, gridStep: 5, gridModeEnabled: false,
    zenModeEnabled: false, viewModeEnabled: false, scrollX: 50, scrollY: 60, zoom: { value: 2 }, theme: "light" },
});

describe("meeting read host", () => {
  it.each(['unrelated','target','related','missing'] as const)('modification automatically validates its target closure: %s',async scenario=>{
    let elements=[{...rectangle('a'),boundElements:[{id:'label',type:'text'}]}, {...rectangle('label',20),type:'text',containerId:'a',text:'label',originalText:'label',fontSize:20,fontFamily:1,textAlign:'center',verticalAlign:'middle',autoResize:true,lineHeight:1.25},rectangle('b',40)];
    let n=0;
    const host=createMeetingReadHost({workspaceId:'w',meetingId:'m',generationId:'g',ownerInstanceId:'p',now:()=>1000,createId:()=>`id-${++n}`,
      captureCommitted:()=>({draft:draft(elements),elementBounds:Object.fromEntries(elements.map(e=>[e.id,[e.x,0,e.x+10,10] as const]))})});
    host.grant({actorId:'actor',ttlMs:10000});
    const replies:any[]=[];
    await host.handleBoardRequest({tool:'board_overview',input:{meetingId:'m'},actorId:'actor'},v=>replies.push(v));
    const overview=replies.pop();
    expect(overview.status).toBe('success');
    // Only b is supplied by the caller; a and its label must be checked automatically.
    await host.handleBoardRequest({tool:'board_read_objects',input:{snapshotId:overview.snapshotId,elementIds:[overview.value.index.items[2].objectId]},actorId:'actor'},v=>replies.push(v));
    const dep=replies.pop().value.dependencySetId;
    let authorized=false;
    host.registerModification({setEnabled:v=>{authorized=v;return true},status:()=>({enabled:authorized,waiting:[],lastResult:null}),captureGuard:()=>()=>true,
      execute:async(_input,context)=>{try{return {operationId:'op',status:'saved' as const,valid:(await context.validate())()&&context.authorize()}}catch{return {operationId:'op',status:'rejected' as const,valid:false}}}});
    const request:any={tool:'board_modify',actorId:'actor',isCurrent:()=>true,input:{meetingId:'m',operationId:'op',snapshotId:overview.snapshotId,dependencySetIds:[dep],changes:[{id:scenario==='missing'?'missing':'a',type:'scene',patch:{x:50}}]}};
    await host.handleBoardRequest(request,v=>replies.push(v));expect(replies.pop()).toMatchObject({error:'needs-consent'});
    host.setModificationEnabled(true);
    if(scenario==='target'||scenario==='related'){const id=scenario==='target'?'a':'label';elements=elements.map(e=>e.id===id?{...e,version:2}:e)}
    if(scenario==='unrelated')elements=[...elements,rectangle('new-unrelated',80)];
    await host.handleBoardRequest(request,v=>replies.push(v));
    expect(replies.pop()).toMatchObject({status:'success',value:{valid:scenario==='unrelated'}});
    host.pause();expect(authorized).toBe(false);host.dispose();
  });
  it("does not exhaust cursor capacity when paginated reads settle after pause", async () => {
    let nextId = 0;
    const elements = [{ ...rectangle("long-text"), type: "text", text: "x".repeat(18_000), originalText: "x".repeat(18_000),
      fontSize: 20, fontFamily: 1, textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true, lineHeight: 1.25 }];
    const bounds = Object.fromEntries(elements.map((element) => [element.id, [element.x, 0, element.x + 10, 10] as const]));
    const host = createMeetingReadHost({ workspaceId: "board-a", meetingId: "meeting-a", generationId: "generation-a", ownerInstanceId: "page-a",
      now: () => 1_000, createId: () => `cursor-${++nextId}`, captureCommitted: () => ({ draft: draft(elements), elementBounds: bounds }) });
    host.grant({ actorId: "actor-a", ttlMs: 10_000 });
    // More than the 128-cursor budget, without advancing time to hide leaked cursors.
    for (let cycle = 0; cycle < 129; cycle += 1) {
      const captured = await host.capture("actor-a"); if (!captured.ok) throw new Error(captured.error);
      const delivered: any[] = [];
      const pending = host.handleBoardRequest({ tool: "board_read_objects", actorId: "actor-a", input: {
        snapshotId: captured.snapshot.snapshotId, region: { x: 0, y: 0, width: 5_000, height: 20 },
      } }, (value) => delivered.push(value));
      host.pause(); host.resume();
      await pending;
      expect(delivered, `cycle ${cycle}`).toEqual([{ status: "error", error: "cancelled" }]);
    }
    const captured = await host.capture("actor-a"); if (!captured.ok) throw new Error(captured.error);
    const delivered: any[] = [];
    await host.handleBoardRequest({ tool: "board_read_objects", actorId: "actor-a", input: {
      snapshotId: captured.snapshot.snapshotId, region: { x: 0, y: 0, width: 5_000, height: 20 },
    } }, (value) => delivered.push(value));
    expect(delivered[0]).toMatchObject({ status: "success", value: { hasMore: true, nextCursor: expect.any(String) } });
  }, 15_000);

  it("reclaims full snapshot capacity on pause and never revives old snapshots after resume", async () => {
    let nextId = 0;
    const host = createMeetingReadHost({ workspaceId: "board-a", meetingId: "meeting-a", generationId: "generation-a", ownerInstanceId: "page-a",
      now: () => 1_000, createId: () => `pause-${++nextId}`, captureCommitted: () => ({ draft: draft(), elementBounds: {} }) });
    host.grant({ actorId: "actor-a", ttlMs: 10_000 });
    const first = await host.capture("actor-a");
    const second = await host.capture("actor-a");
    if (!first.ok || !second.ok) throw new Error("capture failed");
    expect(await host.capture("actor-a")).toEqual({ ok: false, error: "limit-exceeded" });
    expect(host.offerLocate({ kind: "board-region", snapshotId: first.snapshot.snapshotId, workspaceId: "board-a",
      region: { x: 0, y: 0, width: 10, height: 10 } }, "actor-a")).toBe(true);
    host.pause();
    expect(await host.capture("actor-a")).toEqual({ ok: false, error: "paused" });
    host.resume();
    expect((await host.capture("actor-a")).ok).toBe(true);
    expect((await host.capture("actor-a")).ok).toBe(true);
    expect(host.beginSnapshotRead(first.snapshot.snapshotId, "actor-a")).toEqual({ ok: false, error: "snapshot-expired" });
    expect(host.beginSnapshotRead(second.snapshot.snapshotId, "actor-a")).toEqual({ ok: false, error: "snapshot-expired" });
    expect(host.peekLocate()).toBeNull();
  });

  it("requires a trusted grant and blocks capture for the full lifetime of a board mutation", async () => {
    let release!: () => void;
    const host = createMeetingReadHost({ workspaceId: "board-a", meetingId: "meeting-a", generationId: "generation-a", ownerInstanceId: "page-a",
      now: () => 1_000, createId: () => "nonce", captureCommitted: () => ({ draft: draft(), elementBounds: {} }) });
    expect(await host.capture("actor-a")).toEqual({ ok: false, error: "needs-consent" });
    host.grant({ actorId: "actor-a", ttlMs: 10_000 });
    const pending = host.runBoardMutation(() => new Promise<void>((done) => { release = done; }));
    expect(await host.capture("actor-a")).toEqual({ ok: false, error: "busy" });
    release(); await pending;
    expect((await host.capture("actor-a")).ok).toBe(true);
  });

  it("invalidates snapshots across restore generation changes and permanent owner disposal", async () => {
    let generation = "generation-a";
    const host = createMeetingReadHost({ workspaceId: "board-a", meetingId: "meeting-a", generationId: () => generation, ownerInstanceId: "page-a",
      now: () => 1_000, createId: () => "nonce", captureCommitted: () => ({ draft: draft(), elementBounds: {} }) });
    host.grant({ actorId: "actor-a", ttlMs: 10_000 });
    const captured = await host.capture("actor-a"); if (!captured.ok) throw new Error(captured.error);
    generation = "generation-b"; host.invalidateForRestore();
    expect(host.beginSnapshotRead(captured.snapshot.snapshotId, "actor-a")).toEqual({ ok: false, error: "snapshot-expired" });
    host.dispose();
    expect(await host.capture("actor-a")).toEqual({ ok: false, error: "revoked" });
  });

  it("validates a fresh snapshot before keeping locate passive until explicit UI action", async () => {
    const host = createMeetingReadHost({ workspaceId: "board-a", meetingId: "meeting-a", generationId: "generation-a", ownerInstanceId: "page-a",
      now: () => 1_000, createId: () => "nonce", captureCommitted: () => ({ draft: { ...draft(), elements: [{ id: "a", type: "rectangle", x: 0, y: 0,
        width: 10, height: 10, angle: 0, strokeColor: "#111", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1,
        strokeStyle: "solid", roughness: 1, opacity: 100, roundness: null, seed: 1, version: 1, versionNonce: 1, index: "a0",
        isDeleted: false, groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: false }] }, elementBounds: { a: [0, 0, 10, 10] } }) });
    host.grant({ actorId: "actor-a", ttlMs: 10_000 });
    const captured = await host.capture("actor-a"); if (!captured.ok) throw new Error(captured.error);
    const anchor = { kind: "element", snapshotId: captured.snapshot.snapshotId, workspaceId: "board-a", elementIds: ["a"] } as const;
    expect(host.offerLocate(anchor, "actor-a")).toBe(true);
    expect(host.offerLocate({ ...anchor, elementIds: ["missing"] }, "actor-a")).toBe(false);
    expect(host.offerLocate({ ...anchor, snapshotId: "other-snapshot" }, "actor-a")).toBe(false);
    expect(host.peekLocate()).toEqual(anchor);
    expect(host.consumeLocate()).toEqual(anchor);
    expect(host.peekLocate()).toBeNull();
    expect(host.offerLocate(anchor, "actor-a")).toBe(true);
    const newer = { ...anchor, elementIds: ["a", "a"] };
    expect(host.offerLocate(newer, "actor-a")).toBe(true);
    expect(host.consumeLocate(anchor)).toBeNull();
    expect(host.peekLocate()).toEqual(newer);
  });

  it("binds overview to the trusted meeting and carries a reusable all-board dependency into validation", async () => {
    let current = draft([rectangle("a", 0), rectangle("b", 20)]);
    let currentBounds: Readonly<Record<string, readonly [number, number, number, number]>> = Object.freeze({ a: [0, 0, 10, 10], b: [20, 0, 30, 10] });
    let nextId = 0;
    const host = createMeetingReadHost({ workspaceId: "board-a", meetingId: "meeting-a", generationId: "generation-a", ownerInstanceId: "page-a",
      now: () => 1_000, createId: () => `nonce-${++nextId}`,
      captureCommitted: () => ({ draft: current, elementBounds: currentBounds }) });
    host.grant({ actorId: "actor-a", ttlMs: 10_000 });
    const wrong: any[] = [];
    await host.handleBoardRequest({ tool: "board_overview", actorId: "actor-a", input: { meetingId: "meeting-b" } }, (value) => wrong.push(value));
    expect(wrong).toEqual([{ status: "error", error: "unsupported" }]);
    const delivered: any[] = [];
    await host.handleBoardRequest({ tool: "board_overview", actorId: "actor-a", input: { meetingId: "meeting-a" } }, (value) => delivered.push(value));
    expect(delivered[0].status).toBe("success");
    const overview = delivered[0].value;
    expect(overview.dependencySetId).toMatch(/^overview:/);
    expect(overview.index.items).toHaveLength(2);
    const aObjectId = overview.index.items.find((item: any) => item.nativeId === "a").objectId;
    const read: any[] = [];
    await host.handleBoardRequest({ tool: "board_read_objects", actorId: "actor-a", input: {
      snapshotId: delivered[0].snapshotId, elementIds: [aObjectId],
    } }, (value) => read.push(value));
    expect(read[0].status).toBe("success");
    current = draft([rectangle("a", 0), rectangle("b", 20, 2)]);
    const aValidation: any[] = [];
    await host.handleBoardRequest({ tool: "board_validate_read", actorId: "actor-a", input: {
      snapshotId: delivered[0].snapshotId, dependencySetId: read[0].value.dependencySetId,
    } }, (value) => aValidation.push(value));
    expect(aValidation[0]).toMatchObject({ status: "success", value: { status: "current", changedIds: [] } });
    current = draft([rectangle("a", 0), rectangle("b", 20), rectangle("c", 40)]);
    currentBounds = Object.freeze({ a: [0, 0, 10, 10], b: [20, 0, 30, 10], c: [40, 0, 50, 10] });
    const validation: any[] = [];
    await host.handleBoardRequest({ tool: "board_validate_read", actorId: "actor-a", input: {
      snapshotId: delivered[0].snapshotId, dependencySetId: overview.dependencySetId,
    } }, (value) => validation.push(value));
    expect(validation[0]).toMatchObject({ status: "success", value: { status: "changed" } });
    expect(validation[0].value.changedIds).toContain("c");
  });

  it("keeps typed object ids snapshot-scoped, resolves them for locate/render, and rejects stale async delivery after pause-resume", async () => {
    let nextId = 0;
    const host = createMeetingReadHost({ workspaceId: "board-a", meetingId: "meeting-a", generationId: "generation-a", ownerInstanceId: "page-a",
      now: () => 1_000, createId: () => `nonce-${++nextId}`,
      captureCommitted: () => ({ draft: draft([rectangle("a")]), elementBounds: Object.freeze({ a: [0, 0, 10, 10] }) }) });
    host.grant({ actorId: "actor-a", ttlMs: 10_000 });
    const overviewOut: any[] = [];
    await host.handleBoardRequest({ tool: "board_overview", actorId: "actor-a", input: { meetingId: "meeting-a" } }, (value) => overviewOut.push(value));
    const snapshotId = overviewOut[0].snapshotId;
    const typedId = overviewOut[0].value.index.items[0].objectId;
    expect(typedId).not.toBe("a");
    const locateOut: any[] = [];
    await host.handleBoardRequest({ tool: "board_locate", actorId: "actor-a", input: { snapshotId, anchor: {
      kind: "element", snapshotId, workspaceId: "board-a", elementIds: [typedId],
    } } }, (value) => locateOut.push(value));
    expect(locateOut[0].status).toBe("success");
    expect(host.consumeLocate()).toMatchObject({ kind: "element", elementIds: ["a"] });
    rendererHarness.render.mockClear();
    const renderOut: any[] = [];
    await host.handleBoardRequest({ tool: "board_render_region", actorId: "actor-a", input: {
      snapshotId, elementIds: [typedId], targetPixels: { width: 64, height: 64 },
    } }, (value) => renderOut.push(value));
    expect(rendererHarness.render).toHaveBeenCalledWith(expect.objectContaining({ elementIds: ["a"] }));
    expect(renderOut[0]).toEqual({ status: "error", error: "unsupported" });
    const readOut: any[] = [];
    const pending = host.handleBoardRequest({ tool: "board_read_objects", actorId: "actor-a", input: { snapshotId, elementIds: [typedId] } }, (value) => readOut.push(value));
    host.pause(); host.resume();
    await pending;
    expect(readOut).toEqual([{ status: "error", error: "cancelled" }]);
    const resumedOverview: any[] = [];
    await host.handleBoardRequest({ tool: "board_overview", actorId: "actor-a", input: { meetingId: "meeting-a" } }, (value) => resumedOverview.push(value));
    const resumedSnapshotId = resumedOverview[0].snapshotId;
    const resumedTypedId = resumedOverview[0].value.index.items[0].objectId;
    const revokeAfterNotification = host.subscribe(() => { if (host.peekLocate()) host.revoke(); });
    const notifiedLocate: any[] = [];
    await host.handleBoardRequest({ tool: "board_locate", actorId: "actor-a", input: { snapshotId: resumedSnapshotId, anchor: {
      kind: "element", snapshotId: resumedSnapshotId, workspaceId: "board-a", elementIds: [resumedTypedId],
    } } }, (value) => notifiedLocate.push(value));
    expect(notifiedLocate[0].status).toBe("success");
    expect(host.peekLocate()).toBeNull();
    expect(host.permission().permission).toBe("revoked");
    revokeAfterNotification();
  });

  it("requires current authorization before releasing a snapshot", async () => {
    let nextId = 0;
    const host = createMeetingReadHost({ workspaceId: "board-a", meetingId: "meeting-a", generationId: "generation-a", ownerInstanceId: "page-a",
      now: () => 1_000, createId: () => `nonce-${++nextId}`, captureCommitted: () => ({ draft: draft(), elementBounds: {} }) });
    host.grant({ actorId: "actor-a", ttlMs: 10_000 });
    const captured = await host.capture("actor-a"); if (!captured.ok) throw new Error(captured.error);
    const denied: any[] = [];
    await host.handleBoardRequest({ tool: "board_release_snapshot", actorId: "actor-b", input: { snapshotId: captured.snapshot.snapshotId } }, (value) => denied.push(value));
    expect(denied[0].status).toBe("error");
    expect(host.beginSnapshotRead(captured.snapshot.snapshotId, "actor-a").ok).toBe(true);
    const released: any[] = [];
    await host.handleBoardRequest({ tool: "board_release_snapshot", actorId: "actor-a", input: { snapshotId: captured.snapshot.snapshotId } }, (value) => released.push(value));
    expect(released).toEqual([{ status: "success", snapshotId: captured.snapshot.snapshotId, value: { released: true } }]);
  });

  it("verifies asset version and actual text/image bounds before offering an asset locate", async () => {
    const repository = new MemoryAttachmentRepository();
    const textBytes = new TextEncoder().encode("hello😀");
    const pngBytes = new Uint8Array(24);
    pngBytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    new DataView(pngBytes.buffer).setUint32(16, 10); new DataView(pngBytes.buffer).setUint32(20, 10);
    const hex = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer as ArrayBuffer)),
      (byte) => byte.toString(16).padStart(2, "0")).join("");
    const textSha = await hex(textBytes); const imageSha = await hex(pngBytes);
    await repository.put("text-a", new Blob([textBytes], { type: "text/plain" }));
    await repository.put("image-a", new Blob([pngBytes], { type: "image/png" }));
    const attachment = (id: string, sha256: string, size: number, mimeType: string) => ({ id, fileName: `${id}.bin`, mimeType,
      extension: "bin", size, sha256, importedAt: "2026-09-21T00:00:00.000Z", writtenAt: "2026-09-21T00:00:00.000Z",
      storageRef: `indexeddb:attachments:${id}` });
    const assetDraft = { ...draft(), boardState: { ...draft().boardState,
      attachments: [attachment("text-a", textSha, textBytes.byteLength, "text/plain"), attachment("image-a", imageSha, pngBytes.byteLength, "image/png")] } };
    let nextId = 0;
    const host = createMeetingReadHost({ workspaceId: "board-a", meetingId: "meeting-a", generationId: "generation-a", ownerInstanceId: "page-a",
      now: () => 1_000, createId: () => `nonce-${++nextId}`, captureCommitted: () => ({ draft: assetDraft, elementBounds: {} }),
      repositoryForGeneration: () => repository,
      decodeImage: async () => ({ pngBytes, width: 10, height: 10 }) });
    host.grant({ actorId: "actor-a", ttlMs: 10_000 });
    const captured = await host.capture("actor-a"); if (!captured.ok) throw new Error(captured.error);
    const metadataRead: any[] = [];
    await host.handleBoardRequest({ tool: "board_read_asset", actorId: "actor-a", input: {
      snapshotId: captured.snapshot.snapshotId, assetId: "text-a", representation: "metadata",
    } }, (value) => metadataRead.push(value));
    expect(metadataRead[0]).toMatchObject({ status: "success", value: { kind: "metadata", assetId: "text-a" } });
    expect(metadataRead[0].value.dependencySetId).toMatch(/^asset:/);
    expect(JSON.stringify(metadataRead[0])).not.toContain("storageRef");
    const request = async (anchor: unknown) => {
      const values: any[] = [];
      await host.handleBoardRequest({ tool: "board_locate", actorId: "actor-a", input: { snapshotId: captured.snapshot.snapshotId, anchor } },
        (value) => values.push(value));
      return values[0];
    };
    expect((await request({ kind: "text-range", snapshotId: captured.snapshot.snapshotId, workspaceId: "board-a", assetId: "text-a",
      assetVersion: "0".repeat(64), startUtf16: 0, endUtf16: 1 })).status).toBe("error");
    expect((await request({ kind: "text-range", snapshotId: captured.snapshot.snapshotId, workspaceId: "board-a", assetId: "text-a",
      assetVersion: textSha, startUtf16: 0, endUtf16: 99 })).status).toBe("error");
    expect((await request({ kind: "image-region", snapshotId: captured.snapshot.snapshotId, workspaceId: "board-a", assetId: "image-a",
      assetVersion: imageSha, region: { x: 9, y: 0, width: 2, height: 1 } })).status).toBe("error");
    expect((await request({ kind: "text-range", snapshotId: captured.snapshot.snapshotId, workspaceId: "board-a", assetId: "text-a",
      assetVersion: textSha, startUtf16: 0, endUtf16: 5 })).status).toBe("success");
    expect(host.consumeLocate()).toMatchObject({ assetId: "text-a", startUtf16: 0, endUtf16: 5 });
  });
});
