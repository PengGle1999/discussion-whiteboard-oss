import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportToCanvas, exportToSvg } from "@excalidraw/excalidraw";
import { createMeetingReadSession } from "./meetingReadSession";
import { createMeetingReadSnapshotStore, type MeetingReadOwnerMarker } from "./meetingReadSnapshot";
import { createMeetingReadRenderer } from "./meetingReadRenderer";

vi.mock("@excalidraw/excalidraw", () => ({ exportToCanvas: vi.fn(), exportToSvg: vi.fn() }));
const mockedExport = vi.mocked(exportToCanvas);
const mockedSvgExport = vi.mocked(exportToSvg);
const pngFor = (width: number, height: number) => {
  const bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0, 0, 0, 0, 0]);
  const view = new DataView(bytes.buffer); view.setUint32(16, width); view.setUint32(20, height); return bytes;
};
const element = (id: string, x: number, overrides: Record<string, unknown> = {}) => ({ id, type: "rectangle", x, y: 0,
  strokeColor: "#111", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid",
  roundness: null, roughness: 1, opacity: 100, width: 10, height: 10, angle: 0, seed: 1, version: 1, versionNonce: 2,
  index: `a${id}`, isDeleted: false, groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: false, ...overrides });

const setup = async (viewBackgroundColor = "#fff") => {
  let marker: MeetingReadOwnerMarker = { workspaceId: "board-a", generationId: "generation-a", ownerEpoch: "owner-a", grantEpoch: "grant-a" };
  const session = createMeetingReadSession({ ownerInstanceId: "owner-a", now: () => 1_000 });
  session.host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 10_000 });
  const store = createMeetingReadSnapshotStore({ reader: session.reader, now: () => 1_000, createId: () => "nonce", currentOwner: () => marker });
  const elements = [element("frame", 0, { type: "frame", width: 20, height: 20, name: "Frame label" }), element("child", 15, { frameId: "frame" }), element("other", 100), element("negative", -22)];
  const captured = await store.capture({ workspaceId: "board-a", actorId: "actor-a", marker,
    draft: { boardState: { elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [] }, elements,
      appState: { viewBackgroundColor, gridSize: null, gridStep: 5, gridModeEnabled: false, zenModeEnabled: false,
        viewModeEnabled: false, scrollX: 99, scrollY: 88, zoom: { value: 2 }, theme: "light" }, files: {} },
    elementBounds: { frame: [0, 0, 20, 20], child: [15, 0, 25, 10], other: [100, 0, 110, 10], negative: [-22, 0, -12, 10] } });
  if (!captured.ok) throw new Error(captured.error);
  return { store, snapshot: captured.snapshot, session, marker: () => marker, setMarker: (next: MeetingReadOwnerMarker) => { marker = next; } };
};
const canvas = (width: number, height: number, bytes = pngFor(width, height)) => ({ width, height, toBlob: (callback: (blob: Blob | null) => void) => callback(new Blob([bytes], { type: "image/png" })) }) as HTMLCanvasElement;
let createElementSpy: ReturnType<typeof vi.spyOn> | undefined;
let lastSvg: SVGSVGElement | undefined;
const frameSvg = (transform: string | null) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const defs = document.createElementNS(svg.namespaceURI, "defs");
  const clip = document.createElementNS(svg.namespaceURI, "clipPath"); clip.id = "frame";
  const rect = document.createElementNS(svg.namespaceURI, "rect");
  if (transform !== null) rect.setAttribute("transform", transform);
  clip.append(rect); defs.append(clip); svg.append(defs); lastSvg = svg;
  return svg;
};
const installSvgRaster = (width: number, height: number) => {
  const revoke = vi.fn(); const close = vi.fn();
  vi.stubGlobal("URL", { createObjectURL: vi.fn(() => "blob:test"), revokeObjectURL: revoke });
  class TestImage { onload: (() => void) | null = null; onerror: (() => void) | null = null; set src(_value: string) { queueMicrotask(() => this.onload?.()); } }
  vi.stubGlobal("Image", TestImage);
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ close })));
  const original = document.createElement.bind(document);
  createElementSpy = vi.spyOn(document, "createElement").mockImplementation(((name: string) => name === "canvas"
    ? ({ width, height, getContext: () => ({ drawImage: vi.fn() }), toBlob: (callback: (blob: Blob | null) => void) => callback(new Blob([pngFor(width, height)], { type: "image/png" })) } as unknown as HTMLCanvasElement)
    : original(name)) as typeof document.createElement);
  return { revoke, close };
};

describe("meeting read renderer", () => {
  beforeEach(() => { mockedExport.mockReset(); mockedSvgExport.mockReset(); });
  afterEach(() => { createElementSpy?.mockRestore(); createElementSpy = undefined; lastSvg = undefined; vi.unstubAllGlobals(); });

  it("renders an exact region with bounded public exportToCanvas options and coordinate mapping", async () => {
    const env = await setup();
    mockedSvgExport.mockResolvedValue(frameSvg("translate(12 8) rotate(0 10 10)"));
    installSvgRaster(200, 100);
    const renderer = createMeetingReadRenderer({ snapshotStore: env.store });
    const result = await renderer.render({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a",
      region: { x: 0, y: 0, width: 40, height: 20 }, targetPixels: { width: 200, height: 100 } });
    expect(result).toMatchObject({ ok: true, value: { width: 200, height: 100,
      mapping: { sceneRegion: { x: 0, y: 0, width: 40, height: 20 }, scaleX: 5, scaleY: 5 } } });
    expect(mockedExport).not.toHaveBeenCalled();
    const svg = lastSvg!;
    expect(svg.getAttribute("viewBox")).toBe("12 8 40 20");
    expect(svg.getAttribute("width")).toBe("200");
    expect(svg.getAttribute("height")).toBe("100");
    expect(svg.getAttribute("preserveAspectRatio")).toBe("xMinYMin meet");
    expect(svg.firstElementChild).toMatchObject({ tagName: "rect" });
  });

  it("renders an exact frame-free region with bounded public exportToCanvas options and coordinate mapping", async () => {
    const env = await setup(); mockedExport.mockResolvedValue(canvas(200, 100));
    const result = await createMeetingReadRenderer({ snapshotStore: env.store }).render({ snapshotId: env.snapshot.snapshotId,
      workspaceId: "board-a", actorId: "actor-a", region: { x: 90, y: 0, width: 40, height: 20 }, targetPixels: { width: 200, height: 100 } });
    expect(result).toMatchObject({ ok: true, value: { kind: "image", width: 200, height: 100,
      mapping: { sceneRegion: { x: 90, y: 0, width: 40, height: 20 }, scaleX: 5, scaleY: 5 } } });
    const options = mockedExport.mock.calls[0]![0] as any;
    expect(options.elements.map((item: any) => item.id)).toEqual(["other"]);
    expect(options.exportPadding).toBe(0);
    expect(options.exportingFrame).toMatchObject({ x: 90, y: 0, width: 40, height: 20, type: "frame" });
    expect(options.getDimensions(40, 20)).toEqual({ width: 200, height: 100, scale: 5 });
    expect(options.appState).not.toHaveProperty("scrollX");
  });

  it("renders an element-id frame selection while preserving its clip and label geometry", async () => {
    const env = await setup(); mockedSvgExport.mockResolvedValue(frameSvg("translate(7.5 -3.25) rotate(0 10 10)"));
    installSvgRaster(100, 80);
    const result = await createMeetingReadRenderer({ snapshotStore: env.store }).render({ snapshotId: env.snapshot.snapshotId,
      workspaceId: "board-a", actorId: "actor-a", elementIds: ["frame"], targetPixels: { width: 100, height: 100 } });
    expect(result.ok).toBe(true);
    expect(mockedExport).not.toHaveBeenCalled();
    expect(mockedSvgExport).toHaveBeenCalledTimes(1);
  });

  it.each([null, "translate(Infinity 0)"])("fails closed when the public SVG frame transform is missing or non-finite (%s)", async (transform) => {
    const env = await setup(); mockedSvgExport.mockResolvedValue(frameSvg(transform));
    const result = await createMeetingReadRenderer({ snapshotStore: env.store }).render({ snapshotId: env.snapshot.snapshotId,
      workspaceId: "board-a", actorId: "actor-a", elementIds: ["frame"], targetPixels: { width: 100, height: 100 } });
    expect(result).toEqual({ ok: false, error: "render-failed" });
  });

  it("rejects active or external SVG resources before browser decoding", async () => {
    const env = await setup(); const svg = frameSvg("translate(0 0)");
    const image = document.createElementNS(svg.namespaceURI, "image"); image.setAttribute("href", "https://example.invalid/tracker.png"); svg.append(image);
    const foreign = document.createElementNS(svg.namespaceURI, "foreignObject"); svg.append(foreign);
    mockedSvgExport.mockResolvedValue(svg);
    const result = await createMeetingReadRenderer({ snapshotStore: env.store }).render({ snapshotId: env.snapshot.snapshotId,
      workspaceId: "board-a", actorId: "actor-a", elementIds: ["frame"], targetPixels: { width: 100, height: 100 } });
    expect(result).toEqual({ ok: false, error: "render-failed" });
  });

  it.each([
    ["fill", "url(https://example.invalid/fill)"],
    ["stroke", "url(https://example.invalid/stroke)"],
    ["style", "filter:url(https://example.invalid/filter)"],
  ])("rejects external presentation resource %s before decoding", async (attribute, value) => {
    const env = await setup(); const svg = frameSvg("translate(0 0)");
    const path = document.createElementNS(svg.namespaceURI, "path"); path.setAttribute(attribute, value); svg.append(path); mockedSvgExport.mockResolvedValue(svg);
    const createObjectURL = vi.fn(); vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    const result = await createMeetingReadRenderer({ snapshotStore: env.store }).render({ snapshotId: env.snapshot.snapshotId,
      workspaceId: "board-a", actorId: "actor-a", elementIds: ["frame"], targetPixels: { width: 100, height: 100 } });
    expect(result).toEqual({ ok: false, error: "render-failed" }); expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("rejects an external background resource after inserting the complete crop backdrop", async () => {
    const env = await setup("url(https://example.invalid/background)"); mockedSvgExport.mockResolvedValue(frameSvg("translate(0 0)"));
    const createObjectURL = vi.fn(); vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    const result = await createMeetingReadRenderer({ snapshotStore: env.store }).render({ snapshotId: env.snapshot.snapshotId,
      workspaceId: "board-a", actorId: "actor-a", elementIds: ["frame"], targetPixels: { width: 100, height: 100 } });
    expect(result).toEqual({ ok: false, error: "render-failed" }); expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("rejects an escaped background URL before browser decoding", async () => {
    const env = await setup("u\\72l(https://example.invalid/background)"); mockedSvgExport.mockResolvedValue(frameSvg("translate(0 0)"));
    const createObjectURL = vi.fn(); vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    const result = await createMeetingReadRenderer({ snapshotStore: env.store }).render({ snapshotId: env.snapshot.snapshotId,
      workspaceId: "board-a", actorId: "actor-a", elementIds: ["frame"], targetPixels: { width: 100, height: 100 } });
    expect(result).toEqual({ ok: false, error: "render-failed" }); expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("rejects an oversized serialized SVG before allocating browser decode resources", async () => {
    const env = await setup(); const svg = frameSvg("translate(0 0)");
    const style = document.createElementNS(svg.namespaceURI, "style"); style.textContent = "x".repeat(8 * 1024 * 1024 + 1); svg.append(style);
    mockedSvgExport.mockResolvedValue(svg); const createObjectURL = vi.fn(); vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    const result = await createMeetingReadRenderer({ snapshotStore: env.store }).render({ snapshotId: env.snapshot.snapshotId,
      workspaceId: "board-a", actorId: "actor-a", elementIds: ["frame"], targetPixels: { width: 100, height: 100 } });
    expect(result).toEqual({ ok: false, error: "render-failed" }); expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("keeps linked element graphics while stripping navigation from the raster-only SVG", async () => {
    const env = await setup(); const svg = frameSvg("translate(0 0)");
    const anchor = document.createElementNS(svg.namespaceURI, "a"); anchor.setAttribute("href", "https://example.invalid/navigation");
    anchor.append(document.createElementNS(svg.namespaceURI, "path")); svg.append(anchor); mockedSvgExport.mockResolvedValue(svg);
    installSvgRaster(100, 80);
    const result = await createMeetingReadRenderer({ snapshotStore: env.store }).render({ snapshotId: env.snapshot.snapshotId,
      workspaceId: "board-a", actorId: "actor-a", elementIds: ["frame"], targetPixels: { width: 100, height: 100 } });
    expect(result.ok).toBe(true); expect(anchor.hasAttribute("href")).toBe(false); expect(anchor.querySelector("path")).not.toBeNull();
  });

  it("keeps the SVG render slot until cancelled bitmap work settles and releases browser resources", async () => {
    const env = await setup(); mockedSvgExport.mockResolvedValue(frameSvg("translate(0 0)"));
    const cleanup = installSvgRaster(100, 80); let resolveBitmap!: (value: ImageBitmap) => void;
    const close = vi.fn(); vi.mocked(createImageBitmap).mockReturnValue(new Promise((done) => { resolveBitmap = done; }));
    const renderer = createMeetingReadRenderer({ snapshotStore: env.store }); const controller = new AbortController();
    const input = { snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", elementIds: ["frame"], targetPixels: { width: 100, height: 100 } } as const;
    const pending = renderer.render({ ...input, signal: controller.signal });
    await vi.waitFor(() => expect(createImageBitmap).toHaveBeenCalledTimes(1)); controller.abort();
    expect(await renderer.render(input)).toEqual({ ok: false, error: "busy" });
    resolveBitmap({ close } as unknown as ImageBitmap);
    expect(await pending).toEqual({ ok: false, error: "cancelled" });
    expect(close).toHaveBeenCalledTimes(1); expect(cleanup.revoke).toHaveBeenCalledWith("blob:test");
  });

  it("reports uniform-scale mapping and fractional raster padding for a negative, non-integer-aspect region", async () => {
    const env = await setup(); mockedExport.mockResolvedValue(canvas(10, 7));
    const result = await createMeetingReadRenderer({ snapshotStore: env.store }).render({ snapshotId: env.snapshot.snapshotId,
      workspaceId: "board-a", actorId: "actor-a", region: { x: -23, y: -1, width: 3, height: 2 }, targetPixels: { width: 10, height: 10 } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const mapping = (result.value as any).mapping;
    expect(mapping.sceneRegion).toEqual({ x: -23, y: -1, width: 3, height: 2 });
    expect(mapping.scaleX).toBeCloseTo(10 / 3);
    expect(mapping.scaleY).toBeCloseTo(10 / 3);
    expect(mapping.renderedPixelExtent).toEqual({ x: 0, y: 0, width: 10, height: 20 / 3 });
    expect(mapping.rasterPadding.right).toBeCloseTo(0);
    expect(mapping.rasterPadding.bottom).toBeCloseTo(1 / 3);
  });

  it("rejects oversized PNG output and does not return late work after pause", async () => {
    const env = await setup();
    mockedExport.mockResolvedValueOnce(canvas(10, 10, new Uint8Array(4 * 1024 * 1024 + 1).fill(1)));
    const renderer = createMeetingReadRenderer({ snapshotStore: env.store });
    expect(await renderer.render({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a",
      elementIds: ["other"], targetPixels: { width: 10, height: 10 } })).toEqual({ ok: false, error: "limit-exceeded" });
    let resolve!: (value: HTMLCanvasElement) => void;
    mockedExport.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const pending = renderer.render({ snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a",
      elementIds: ["other"], targetPixels: { width: 10, height: 10 } });
    env.session.host.pause(); resolve(canvas(10, 10));
    expect(await pending).toEqual({ ok: false, error: "cancelled" });
  });

  it("allows only one render in flight", async () => {
    const env = await setup(); let resolve!: (value: HTMLCanvasElement) => void;
    mockedExport.mockReturnValue(new Promise((done) => { resolve = done; }));
    const renderer = createMeetingReadRenderer({ snapshotStore: env.store });
    const input = { snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", elementIds: ["other"], targetPixels: { width: 10, height: 10 } } as const;
    const controller = new AbortController();
    const first = renderer.render({ ...input, signal: controller.signal });
    await vi.waitFor(() => expect(mockedExport).toHaveBeenCalledTimes(1));
    controller.abort();
    expect(await renderer.render(input)).toEqual({ ok: false, error: "busy" });
    resolve(canvas(10, 5)); expect(await first).toEqual({ ok: false, error: "cancelled" });
  });

  it("keeps a timed-out render active until the public exporter actually settles", async () => {
    const env = await setup(); let resolve!: (value: HTMLCanvasElement) => void;
    mockedExport.mockReturnValue(new Promise((done) => { resolve = done; }));
    const renderer = createMeetingReadRenderer({ snapshotStore: env.store, timeoutMs: 1 });
    const input = { snapshotId: env.snapshot.snapshotId, workspaceId: "board-a", actorId: "actor-a", elementIds: ["other"], targetPixels: { width: 10, height: 10 } } as const;
    const first = renderer.render(input);
    await vi.waitFor(() => expect(mockedExport).toHaveBeenCalledTimes(1));
    await new Promise((done) => setTimeout(done, 5));
    expect(await renderer.render(input)).toEqual({ ok: false, error: "busy" });
    resolve(canvas(10, 5));
    expect(await first).toEqual({ ok: false, error: "cancelled" });
  });
});
