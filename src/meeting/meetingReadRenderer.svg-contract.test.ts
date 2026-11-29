import { afterEach, describe, expect, it, vi } from "vitest";
import { exportToSvg } from "@excalidraw/excalidraw";
import { createMeetingReadSession } from "./meetingReadSession";
import { createMeetingReadSnapshotStore } from "./meetingReadSnapshot";
import { createMeetingReadRenderer } from "./meetingReadRenderer";

const rectangle = (id: string, x: number, overrides: Record<string, unknown> = {}) => ({
  id, type: "rectangle", x, y: 0, width: 20, height: 10, angle: 0, strokeColor: "#1b1b1f", backgroundColor: "transparent",
  fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 1, opacity: 100, roundness: null, seed: 1,
  version: 1, versionNonce: 2, index: `a${id}`, isDeleted: false, groupIds: [], frameId: null, boundElements: null,
  updated: 1, link: null, locked: false, ...overrides,
});

describe("installed Excalidraw public SVG frame contract", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  it("documents the installed exporter namespace on a frame child clip", async () => {
    const frame = rectangle("frame-contract", 12.5, { type: "frame", width: 40, height: 30, name: "Contract frame" });
    const child = rectangle("child-contract", 45, { frameId: frame.id });
    const svg = await exportToSvg({
      elements: [frame, child] as never,
      appState: { viewBackgroundColor: "#ffffff", exportBackground: false, exportWithDarkMode: false,
        frameRendering: { enabled: true, clip: true, name: true, outline: true } } as never,
      files: {}, exportPadding: 0, skipInliningFonts: true,
    }) as unknown as SVGSVGElement;
    const clip = Array.from(svg.querySelectorAll<SVGClipPathElement>("clipPath")).find((value) => value.id === frame.id);
    const transform = clip?.querySelector("rect")?.getAttribute("transform") ?? "";
    const match = /^translate\(\s*([^\s,)]+)[\s,]+([^\s,)]+)/.exec(transform);
    expect(match).not.toBeNull();
    expect(Number.isFinite(Number(match?.[1]))).toBe(true);
    expect(Number.isFinite(Number(match?.[2]))).toBe(true);
    expect(Number.isFinite(Number(match?.[1]) - frame.x)).toBe(true);
    expect(Number.isFinite(Number(match?.[2]) - frame.y)).toBe(true);
    expect(svg.querySelector(`[clip-path="url(#${frame.id})"]`)).not.toBeNull();
    const serialized = new XMLSerializer().serializeToString(svg);
    expect(serialized.match(/(?:[A-Za-z][A-Za-z0-9_-]*:)?clip-path/g)).toEqual(["ns1:clip-path"]);
    const reparsed = new DOMParser().parseFromString(serialized, "image/svg+xml");
    expect(reparsed.querySelector("parsererror")?.textContent).toContain("duplicate attribute: xmlns");
    const parsedAttributes = Array.from(reparsed.querySelectorAll("*")).flatMap((node) =>
      Array.from(node.attributes).filter((attribute) => attribute.name.includes("clip") || attribute.value.includes(frame.id)));
    expect(parsedAttributes).toEqual([]);
  });

  it("uses the installed frame offset to align the renderer crop viewBox", async () => {
    const frame = rectangle("frame-contract", 12.5, { type: "frame", width: 40, height: 30, name: "Contract frame" });
    const child = rectangle("child-contract", 45, { frameId: frame.id });
    const session = createMeetingReadSession({ ownerInstanceId: "owner-contract", now: () => 1_000 });
    session.host.grant({ workspaceId: "board-contract", actorId: "actor-contract", ttlMs: 10_000 });
    const marker = { workspaceId: "board-contract", generationId: "generation-contract", ownerEpoch: "owner-contract", grantEpoch: "grant-contract" };
    const store = createMeetingReadSnapshotStore({ reader: session.reader, now: () => 1_000, createId: () => "contract", currentOwner: () => marker });
    const captured = await store.capture({ workspaceId: "board-contract", actorId: "actor-contract", marker,
      draft: { boardState: { elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [] }, elements: [frame, child],
        appState: { viewBackgroundColor: "#fff", gridSize: null, gridStep: 5, gridModeEnabled: false, zenModeEnabled: false,
          viewModeEnabled: false, scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: "light" }, files: {} },
      elementBounds: { [frame.id]: [12.5, 0, 52.5, 30], [child.id]: [45, 0, 65, 10] } });
    if (!captured.ok) throw new Error(captured.error);
    let svgBlob: Blob | undefined; const close = vi.fn();
    const NativeURL = URL; class TestURL extends NativeURL {}
    Object.defineProperties(TestURL, {
      createObjectURL: { value: vi.fn((blob: Blob) => { svgBlob = blob; return "blob:contract"; }) },
      revokeObjectURL: { value: vi.fn() },
    });
    vi.stubGlobal("URL", TestURL);
    class TestImage { onload: (() => void) | null = null; onerror: (() => void) | null = null; set src(_value: string) { queueMicrotask(() => this.onload?.()); } }
    vi.stubGlobal("Image", TestImage); vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ close })));
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, callback) {
      const bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, this.width, 0, 0, 0, this.height, 8, 6, 0, 0, 0, 0, 0, 0, 0]);
      callback(new Blob([bytes], { type: "image/png" }));
    });
    const region = { x: 10, y: -5, width: 50, height: 40 };
    const result = await createMeetingReadRenderer({ snapshotStore: store }).render({ snapshotId: captured.snapshot.snapshotId,
      workspaceId: "board-contract", actorId: "actor-contract", region, targetPixels: { width: 100, height: 80 } });
    expect(result.ok).toBe(true); expect(svgBlob).toBeDefined();
    const rendered = await svgBlob!.text();
    expect(rendered.match(/(?:[A-Za-z][A-Za-z0-9_-]*:)?clip-path/g)).toEqual(["clip-path"]);
    const reparsed = new DOMParser().parseFromString(rendered, "image/svg+xml");
    expect(reparsed.querySelector("parsererror")?.textContent ?? null).toBeNull();
    expect(reparsed.querySelector(`[clip-path="url(#${frame.id})"]`)).not.toBeNull();
    const clipStart = rendered.indexOf(`id="${frame.id}"`); expect(clipStart).toBeGreaterThan(-1);
    const transform = /transform="([^"]+)"/.exec(rendered.slice(clipStart))?.[1] ?? "";
    const match = /^translate\(\s*([^\s,)]+)[\s,]+([^\s,)]+)/.exec(transform)!;
    const offsetX = Number(match[1]) - frame.x; const offsetY = Number(match[2]) - frame.y;
    expect(rendered).toContain(`viewBox="${region.x + offsetX} ${region.y + offsetY} 50 40"`);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
