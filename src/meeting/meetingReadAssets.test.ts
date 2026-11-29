import { describe, expect, it, vi } from "vitest";
import { MemoryAttachmentRepository } from "../attachments/attachmentRepository";
import { createMeetingReadSession } from "./meetingReadSession";
import { createMeetingReadSnapshotStore, type MeetingReadOwnerMarker } from "./meetingReadSnapshot";
import { createMeetingReadAssetReader, inspectMeetingRaster } from "./meetingReadAssets";

const makePngHeader = (width: number, height: number) => {
  const bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0, 0, 0, 0, 0]);
  new DataView(bytes.buffer).setUint32(16, width); new DataView(bytes.buffer).setUint32(20, height); return bytes;
};
const png = makePngHeader(2, 3);
const sha = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)), (byte) => byte.toString(16).padStart(2, "0")).join("");

const setup = async (blob: Blob, metadata: Partial<Record<string, unknown>> = {}) => {
  let time = 1_000;
  let marker: MeetingReadOwnerMarker = { workspaceId: "board-a", generationId: "generation-a", ownerEpoch: "owner-a", grantEpoch: "grant-a" };
  const session = createMeetingReadSession({ ownerInstanceId: "owner-a", now: () => time });
  session.host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 10_000 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const attachment = { id: "asset-a", fileName: "notes.txt", mimeType: blob.type, extension: "txt", size: blob.size,
    sha256: await sha(bytes), importedAt: "2026-09-21T00:00:00.000Z", writtenAt: "2026-09-21T00:00:01.000Z",
    storageRef: "indexeddb:attachments:asset-a", ...metadata };
  const store = createMeetingReadSnapshotStore({ reader: session.reader, now: () => time, createId: () => "nonce", currentOwner: () => marker });
  const captured = await store.capture({ workspaceId: "board-a", actorId: "actor-a", marker,
    draft: { boardState: { elements: [], attachments: [attachment], sourceCards: [], selections: [], checkpoints: [] }, elements: [],
      appState: { viewBackgroundColor: "#fff", gridSize: null, gridStep: 5, gridModeEnabled: false, zenModeEnabled: false,
        viewModeEnabled: false, scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: "light" }, files: {} }, elementBounds: {} });
  if (!captured.ok) throw new Error(captured.error);
  const repository = new MemoryAttachmentRepository(); await repository.put("asset-a", blob);
  return { store, snapshot: captured.snapshot, repository, session, setTime: (next: number) => { time = next; }, setMarker: (next: MeetingReadOwnerMarker) => { marker = next; }, marker: () => marker };
};

describe("meeting read assets", () => {
  it('reads a verified document page with continuation and drops delivery after pause', async () => {
    const env = await setup(new Blob(['%PDF-test'],{type:'application/pdf'}),{fileName:'test.pdf',extension:'pdf'});
    const readDocumentText = vi.fn().mockResolvedValue({text:'中'.repeat(16000)+'尾',format:'pdf',page:2,pageCount:3});
    const reader = createMeetingReadAssetReader({snapshotStore:env.store,repositoryForGeneration:()=>env.repository,readDocumentText});
    const input = {snapshotId:env.snapshot.snapshotId,workspaceId:'board-a',actorId:'actor-a',assetId:'asset-a',representation:'text' as const,page:2};
    expect(await reader.read(input)).toMatchObject({ok:true,value:{page:2,pageCount:3,complete:false,nextRange:{startUtf16:16000,lengthUtf16:1}}});
    expect(await reader.read({...input,range:{startUtf16:16000,lengthUtf16:1}})).toMatchObject({ok:true,value:{text:'尾',page:2,complete:true}});
    expect(await reader.read({...input,sheet:1})).toEqual({ok:false,error:'unsupported'});
    readDocumentText.mockImplementationOnce(async()=>{env.session.host.pause();return {text:'private',format:'pdf',page:2,pageCount:3};});
    expect(await reader.read(input)).toEqual({ok:false,error:'cancelled'});
  });
  it('does not invoke document parser on tampered bytes', async () => {
    const env = await setup(new Blob(['original'],{type:'application/pdf'}),{fileName:'test.pdf',extension:'pdf'});
    await env.repository.put('asset-a',new Blob(['tampered'],{type:'application/pdf'}));
    const readDocumentText = vi.fn();
    const reader = createMeetingReadAssetReader({snapshotStore:env.store,repositoryForGeneration:()=>env.repository,readDocumentText});
    expect(await reader.read({snapshotId:env.snapshot.snapshotId,workspaceId:'board-a',actorId:'actor-a',assetId:'asset-a',representation:'text',page:1})).toEqual({ok:false,error:'asset-integrity-failed'});
    expect(readDocumentText).not.toHaveBeenCalled();
  });
  it("preflights bounded JPEG, GIF, and WebP dimension headers and rejects truncated segments", () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 7, 8, 0, 3, 0, 2]);
    const gif = Uint8Array.from([...new TextEncoder().encode("GIF89a"), 2, 0, 3, 0]);
    const webpX = new Uint8Array(30); webpX.set(new TextEncoder().encode("RIFF"), 0); webpX.set(new TextEncoder().encode("WEBPVP8X"), 8); webpX.set([1, 0, 0, 2, 0, 0], 24);
    const webpL = new Uint8Array(30); webpL.set(new TextEncoder().encode("RIFF"), 0); webpL.set(new TextEncoder().encode("WEBPVP8L"), 8); webpL.set([0x2f, 1, 0x80, 0, 0], 20);
    const webp = new Uint8Array(30); webp.set(new TextEncoder().encode("RIFF"), 0); webp.set(new TextEncoder().encode("WEBPVP8 "), 8); webp.set([0x9d, 0x01, 0x2a, 2, 0, 3, 0], 23);
    expect(inspectMeetingRaster(jpeg, "image/jpeg")).toEqual({ width: 2, height: 3 });
    expect(inspectMeetingRaster(gif, "image/gif")).toEqual({ width: 2, height: 3 });
    expect(inspectMeetingRaster(webpX, "image/webp")).toEqual({ width: 2, height: 3 });
    expect(inspectMeetingRaster(webpL, "image/webp")).toEqual({ width: 2, height: 3 });
    expect(inspectMeetingRaster(webp, "image/webp")).toEqual({ width: 2, height: 3 });
    expect(inspectMeetingRaster(jpeg.slice(0, 9), "image/jpeg")).toBeNull();
  });
  it("returns bounded UTF-16 text chunks without splitting emoji and omits storage references", async () => {
    const text = `${"中".repeat(16_000)}😀尾`;
    const env = await setup(new Blob([text], { type: "text/plain" }));
    const reader = createMeetingReadAssetReader({ snapshotStore: env.store, repositoryForGeneration: () => env.repository });
    const result = await reader.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "text" });
    expect(result).toMatchObject({ ok: true, value: { kind: "text", startUtf16: 0, endUtf16: 16_000, complete: false, nextRange: { startUtf16: 16_000, lengthUtf16: 3 } } });
    expect((result as any).value.text).toBe("中".repeat(16_000));
    expect(JSON.stringify(result)).not.toContain("storageRef");
    const emoji = await reader.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "text", range: { startUtf16: 16_000, lengthUtf16: 3 } });
    expect((emoji as any).value).toMatchObject({ text: "😀尾", startUtf16: 16_000, endUtf16: 16_003, complete: true });
  });

  it("returns an empty text asset and distinguishes invalid UTF-8 from repository failure", async () => {
    const empty = await setup(new Blob([], { type: "text/plain" }));
    const emptyReader = createMeetingReadAssetReader({ snapshotStore: empty.store, repositoryForGeneration: () => empty.repository });
    expect(await emptyReader.read({ snapshotId: empty.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "text" }))
      .toMatchObject({ ok: true, value: { kind: "text", text: "", startUtf16: 0, endUtf16: 0, complete: true } });

    const invalid = await setup(new Blob([Uint8Array.from([0xff])], { type: "text/plain" }));
    const invalidReader = createMeetingReadAssetReader({ snapshotStore: invalid.store, repositoryForGeneration: () => invalid.repository });
    expect(await invalidReader.read({ snapshotId: invalid.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "text" }))
      .toEqual({ ok: false, error: "unsupported" });

    const failed = createMeetingReadAssetReader({ snapshotStore: invalid.store, repositoryForGeneration: () => ({ get: async () => { throw new Error("disk-down"); } } as any) });
    expect(await failed.read({ snapshotId: invalid.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "text" }))
      .toEqual({ ok: false, error: "asset-read-failed" });
  });

  it("returns sanitized metadata without loading bytes", async () => {
    const env = await setup(new Blob(["hello"], { type: "text/plain" }));
    const reader = createMeetingReadAssetReader({ snapshotStore: env.store, repositoryForGeneration: () => ({ get: async () => { throw new Error("must-not-load"); } } as any) });
    const result = await reader.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "metadata" });
    expect(result).toMatchObject({ ok: true, value: { kind: "metadata", assetId: "asset-a", size: 5 } });
    expect(JSON.stringify(result)).not.toContain("indexeddb");
  });

  it("fails closed for missing, unsupported, and SHA-mismatched assets", async () => {
    const env = await setup(new Blob(["hello"], { type: "text/plain" }));
    const missing = createMeetingReadAssetReader({ snapshotStore: env.store, repositoryForGeneration: () => ({ get: async () => null } as any) });
    expect(await missing.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "text" })).toEqual({ ok: false, error: "asset-missing" });
    const bad = new MemoryAttachmentRepository(); await bad.put("asset-a", new Blob(["changed"], { type: "text/plain" }));
    const mismatch = createMeetingReadAssetReader({ snapshotStore: env.store, repositoryForGeneration: () => bad });
    expect(await mismatch.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "text" })).toEqual({ ok: false, error: "asset-integrity-failed" });
    expect(await mismatch.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "image" })).toEqual({ ok: false, error: "unsupported" });
  });

  it("refuses reads after the fixed snapshot expires", async () => {
    const env = await setup(new Blob(["hello"], { type: "text/plain" }));
    env.setTime(env.snapshot.expiresAtMs);
    const reader = createMeetingReadAssetReader({ snapshotStore: env.store, repositoryForGeneration: () => env.repository });
    expect(await reader.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "text" }))
      .toEqual({ ok: false, error: "snapshot-expired" });
  });

  it("reports a paused grant before starting repository IO", async () => {
    const env = await setup(new Blob(["hello"], { type: "text/plain" }));
    env.session.host.pause();
    const reader = createMeetingReadAssetReader({ snapshotStore: env.store, repositoryForGeneration: () => ({ get: async () => { throw new Error("must-not-read"); } } as any) });
    expect(await reader.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "text" }))
      .toEqual({ ok: false, error: "paused" });
  });

  it("delivers validated PNG bytes and dimensions instead of an object URL", async () => {
    const env = await setup(new Blob([png], { type: "image/png" }), { fileName: "image.png", extension: "png" });
    const reader = createMeetingReadAssetReader({ snapshotStore: env.store, repositoryForGeneration: () => env.repository,
      decodeImage: async () => ({ pngBytes: png, width: 2, height: 3 }) });
    const result = await reader.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "image" });
    expect(result).toMatchObject({ ok: true, value: { kind: "image", mimeType: "image/png", width: 2, height: 3 } });
    expect(Array.from((result as any).value.pngBytes)).toEqual(Array.from(png));
    expect(JSON.stringify(result)).not.toContain("objectUrl");
  });

  it("uses the built-in browser raster decoder to produce PNG bytes", async () => {
    const env = await setup(new Blob([png], { type: "image/png" }), { fileName: "image.png", extension: "png" });
    const close = vi.fn(); const drawImage = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 2, height: 3, close })));
    vi.stubGlobal("OffscreenCanvas", class {
      constructor(public readonly width: number, public readonly height: number) {}
      getContext() { return { drawImage }; }
      async convertToBlob() { return new Blob([png], { type: "image/png" }); }
    });
    try {
      const reader = createMeetingReadAssetReader({ snapshotStore: env.store, repositoryForGeneration: () => env.repository });
      const result = await reader.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "image" });
      expect(result).toMatchObject({ ok: true, value: { kind: "image", width: 2, height: 3 } });
      expect(drawImage).toHaveBeenCalledTimes(1); expect(close).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });

  it("rejects oversized declared image dimensions before calling the decoder", async () => {
    const oversized = makePngHeader(10_000, 10_000);
    const env = await setup(new Blob([oversized], { type: "image/png" }), { fileName: "huge.png", extension: "png" });
    const decodeImage = vi.fn();
    const reader = createMeetingReadAssetReader({ snapshotStore: env.store, repositoryForGeneration: () => env.repository, decodeImage });
    expect(await reader.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "image" }))
      .toEqual({ ok: false, error: "limit-exceeded" });
    expect(decodeImage).not.toHaveBeenCalled();
  });

  it("drops an in-flight result after pause or owner generation change", async () => {
    const env = await setup(new Blob(["hello"], { type: "text/plain" }));
    let resolve!: (blob: Blob | null) => void;
    const delayed = new Promise<Blob | null>((done) => { resolve = done; });
    const reader = createMeetingReadAssetReader({ snapshotStore: env.store, repositoryForGeneration: () => ({ get: () => delayed } as any) });
    const pending = reader.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "text" });
    env.session.host.pause(); resolve(new Blob(["hello"], { type: "text/plain" }));
    expect(await pending).toEqual({ ok: false, error: "cancelled" });
    env.session.host.resume();
    const pendingOwner = reader.read({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", assetId: "asset-a", representation: "text" });
    env.setMarker({ ...env.marker(), generationId: "generation-b" });
    expect(await pendingOwner).toEqual({ ok: false, error: "cancelled" });
  });
});
