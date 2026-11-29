import { exportToCanvas, exportToSvg } from "@excalidraw/excalidraw";
import { MEETING_READ_LIMITS, type MeetingReadErrorCode } from "./meetingReadLimits";
import { inspectMeetingRaster } from "./meetingReadAssets";
import { createMeetingReadDependencySet } from "./meetingReadDependencies";
import type { createMeetingReadSnapshotStore, MeetingReadSnapshot } from "./meetingReadSnapshot";
import type { BoardRegion } from "./meetingReadTypes";

type SnapshotStore = ReturnType<typeof createMeetingReadSnapshotStore>;
type TargetPixels = Readonly<{ width: number; height: number }>;
type RenderInput = Readonly<{ snapshotId: string; workspaceId: string; actorId: string; targetPixels: TargetPixels; signal?: AbortSignal }> &
  (Readonly<{ region: BoardRegion; elementIds?: never }> | Readonly<{ elementIds: readonly string[]; region?: never }>);
type Result<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: MeetingReadErrorCode }>;

const fail = (error: MeetingReadErrorCode): Result<never> => Object.freeze({ ok: false, error });
const validRegion = (region: BoardRegion) => [region.x, region.y, region.width, region.height, region.x + region.width, region.y + region.height]
  .every((value) => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) && region.width > 0 && region.height > 0;
const validTarget = (target: TargetPixels) => Number.isSafeInteger(target.width) && Number.isSafeInteger(target.height) && target.width > 0 && target.height > 0 &&
  target.width <= MEETING_READ_LIMITS.imageLongSidePixels && target.height <= MEETING_READ_LIMITS.imageLongSidePixels && target.width * target.height <= MEETING_READ_LIMITS.imagePixels;
const pngSignature = (bytes: Uint8Array) => bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte);
const frame = (snapshotId: string, region: BoardRegion) => ({
  id: `meeting-render:${snapshotId}`, type: "frame", x: region.x, y: region.y, width: region.width, height: region.height,
  angle: 0, strokeColor: "transparent", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid",
  roughness: 0, opacity: 100, roundness: null, seed: 1, version: 1, versionNonce: 1, index: null, isDeleted: false,
  groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: true, name: null,
});
const unionBounds = (snapshot: MeetingReadSnapshot, ids: readonly string[]): BoardRegion | null => {
  const values = ids.map((id) => snapshot.elementBounds[id]).filter((value): value is readonly [number, number, number, number] => value !== undefined);
  if (values.length === 0) return null;
  const x = Math.min(...values.map((value) => value[0]));
  const y = Math.min(...values.map((value) => value[1]));
  const right = Math.max(...values.map((value) => value[2]));
  const bottom = Math.max(...values.map((value) => value[3]));
  return Object.freeze({ x, y, width: right - x, height: bottom - y });
};
const canvasBlob = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => {
  try { canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("render-failed")), "image/png"); }
  catch { reject(new Error("render-failed")); }
});
const finiteTranslate = (transform: string | null) => {
  if (!transform) return null;
  const match = /^\s*translate\(\s*([^\s,)]+)[\s,]+([^\s,)]+)\s*\)/.exec(transform);
  if (!match) return null;
  const x = Number(match[1]); const y = Number(match[2]);
  return Number.isFinite(x) && Number.isFinite(y) ? Object.freeze({ x, y }) : null;
};
const findFrameClipRect = (svg: SVGSVGElement, frameId: string) => Array.from(svg.querySelectorAll("clipPath"))
  .find((clip) => clip.id === frameId)?.querySelector("rect") ?? null;
const normalizeFrameClipPathAttributes = (svg: SVGSVGElement) => {
  const namespaceDeclaration = Array.from(svg.attributes).find((attribute) => attribute.name === "xmlns");
  if (namespaceDeclaration) {
    if (namespaceDeclaration.value !== svg.namespaceURI) throw new Error("render-failed");
    svg.removeAttributeNode(namespaceDeclaration);
  }
  for (const node of [svg, ...Array.from(svg.querySelectorAll("*"))]) {
    const attributes = Array.from(node.attributes).filter((attribute) => attribute.localName === "clip-path");
    if (attributes.length > 1) throw new Error("render-failed");
    const [attribute] = attributes;
    if (!attribute || attribute.namespaceURI === null) continue;
    if (attribute.namespaceURI !== svg.namespaceURI || attribute.prefix !== null || attribute.name !== "clip-path") {
      throw new Error("render-failed");
    }
    const value = attribute.value;
    node.removeAttributeNS(attribute.namespaceURI, attribute.localName);
    node.setAttribute("clip-path", value);
  }
};
const safeSvgResources = (svg: SVGSVGElement) => {
  if (svg.querySelector("foreignObject, script")) return false;
  for (const anchor of Array.from(svg.querySelectorAll("a[href], a[xlink\\:href]"))) {
    anchor.removeAttribute("href"); anchor.removeAttribute("xlink:href");
  }
  const safeData = (value: string) => /^data:(?:image\/(?:png|jpeg|gif|webp)|font\/woff2);base64,/i.test(value);
  const safeUrl = (value: string) => value.startsWith("#") || safeData(value);
  if (!Array.from(svg.querySelectorAll("[href], [xlink\\:href]")).every((node) => {
    const href = node.getAttribute("href") ?? node.getAttribute("xlink:href") ?? "";
    return safeUrl(href);
  })) return false;
  const safeCss = (css: string) => {
    if (/@import|\\|\/\*|\*\//i.test(css)) return false;
    let valid = true;
    const remainder = css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (_match, _quote: string, target: string) => {
      if (!safeUrl(target)) valid = false;
      return "";
    });
    return valid && !/url\s*\(/i.test(remainder);
  };
  if (!Array.from(svg.querySelectorAll("style")).every((style) => safeCss(style.textContent ?? ""))) return false;
  const resourceAttributes = new Set(["color", "fill", "stroke", "filter", "clip-path", "mask", "style", "marker-start", "marker-mid", "marker-end", "cursor"]);
  return [svg, ...Array.from(svg.querySelectorAll("*"))].every((node) => Array.from(node.attributes).every((attribute) => {
    return !resourceAttributes.has(attribute.name.toLowerCase()) || safeCss(attribute.value);
  }));
};
const prepareFrameSvg = (svg: SVGSVGElement, frameIds: readonly string[], frameById: ReadonlyMap<string, { x: number; y: number }>,
  sceneRegion: BoardRegion, width: number, height: number, scale: number, background: string) => {
  if (frameIds.length === 0) throw new Error("render-failed");
  let offset: Readonly<{ x: number; y: number }> | null = null;
  for (const frameId of frameIds) {
    const frameElement = frameById.get(frameId);
    const translated = finiteTranslate(findFrameClipRect(svg, frameId)?.getAttribute("transform") ?? null);
    if (!frameElement || !translated) throw new Error("render-failed");
    const candidate = Object.freeze({ x: translated.x - frameElement.x, y: translated.y - frameElement.y });
    if (!offset) offset = candidate;
    else if (Math.abs(offset.x - candidate.x) > 1e-6 || Math.abs(offset.y - candidate.y) > 1e-6) throw new Error("render-failed");
  }
  if (!offset) throw new Error("render-failed");
  const viewWidth = width / scale; const viewHeight = height / scale;
  const viewX = sceneRegion.x + offset.x; const viewY = sceneRegion.y + offset.y;
  if (![viewX, viewY, viewWidth, viewHeight].every(Number.isFinite)) throw new Error("render-failed");
  svg.setAttribute("viewBox", `${viewX} ${viewY} ${viewWidth} ${viewHeight}`);
  svg.setAttribute("width", String(width)); svg.setAttribute("height", String(height));
  svg.setAttribute("preserveAspectRatio", "xMinYMin meet");
  normalizeFrameClipPathAttributes(svg);
  const backdrop = document.createElementNS(svg.namespaceURI, "rect");
  backdrop.setAttribute("x", String(viewX)); backdrop.setAttribute("y", String(viewY));
  backdrop.setAttribute("width", String(viewWidth)); backdrop.setAttribute("height", String(viewHeight)); backdrop.setAttribute("fill", background);
  svg.insertBefore(backdrop, svg.firstChild);
  if (!safeSvgResources(svg)) throw new Error("render-failed");
  return svg;
};
const rasterizeSvg = async (svg: SVGSVGElement, width: number, height: number) => {
  const text = new XMLSerializer().serializeToString(svg);
  if (new TextEncoder().encode(text).byteLength > MEETING_READ_LIMITS.wireBytes) throw new Error("render-failed");
  const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml;charset=utf-8" }));
  let bitmap: ImageBitmap | undefined;
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const value = new Image(); value.onload = () => resolve(value); value.onerror = () => reject(new Error("render-failed")); value.src = url;
    });
    bitmap = await createImageBitmap(image);
    const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
    const context = canvas.getContext("2d"); if (!context) throw new Error("render-failed");
    context.drawImage(bitmap, 0, 0, width, height);
    return canvas;
  } finally { bitmap?.close(); URL.revokeObjectURL(url); }
};
const withSettledDeadline = async <T>(operation: () => Promise<T>, signal: AbortSignal | undefined, timeoutMs: number) => {
  if (signal?.aborted) throw new Error("render-cancelled");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  timer = setTimeout(() => { timedOut = true; }, timeoutMs);
  try {
    const result = await operation();
    if (timedOut) throw new Error("render-timeout");
    if (signal?.aborted) throw new Error("render-cancelled");
    return result;
  }
  finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

export const createMeetingReadRenderer = (options: Readonly<{ snapshotStore: SnapshotStore; timeoutMs?: number }>) => {
  const timeoutMs = options.timeoutMs ?? MEETING_READ_LIMITS.renderTimeoutMs;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MEETING_READ_LIMITS.renderTimeoutMs) throw new Error("invalid-render-timeout");
  let rendering = false;
  let dependencySequence = 0;
  return Object.freeze({
    async render(input: RenderInput): Promise<Result<unknown>> {
      if (rendering) return fail("busy");
      if (!validTarget(input.targetPixels) || (input.region ? !validRegion(input.region) : !input.elementIds || input.elementIds.length === 0 || input.elementIds.length > MEETING_READ_LIMITS.objectsPerPage)) return fail("limit-exceeded");
      const handleResult = options.snapshotStore.beginReadResult(input.snapshotId, input);
      if (!handleResult.ok) return fail(handleResult.error);
      const handle = handleResult.handle;
      rendering = true;
      try {
        dependencySequence += 1;
        const query = input.region ? { kind: "region" as const, region: input.region } : { kind: "objects" as const, objectIds: Object.freeze([...input.elementIds!]) };
        const dependency = await createMeetingReadDependencySet({ dependencySetId: `render:${dependencySequence}`, snapshot: handle.snapshot, query, includeRenderState: true });
        const sceneIds = Object.keys(dependency.objectDigests).filter((id) => handle.snapshot.elementBounds[id] !== undefined);
        const selectedElements = handle.snapshot.content.sceneElements
          .filter((element) => !element.isDeleted && sceneIds.includes(element.id));
        if (selectedElements.length === 0) return fail("unsupported");
        const sceneRegion = input.region ? Object.freeze({ ...input.region }) : unionBounds(handle.snapshot, sceneIds);
        if (!sceneRegion || sceneRegion.width <= 0 || sceneRegion.height <= 0) return fail("unsupported");
        const scale = Math.min(input.targetPixels.width / sceneRegion.width, input.targetPixels.height / sceneRegion.height);
        const renderedWidth = sceneRegion.width * scale;
        const renderedHeight = sceneRegion.height * scale;
        const width = Math.max(1, Math.ceil(renderedWidth));
        const height = Math.max(1, Math.ceil(renderedHeight));
        if (width * height > MEETING_READ_LIMITS.imagePixels) return fail("limit-exceeded");
        const frameIds = [...new Set(selectedElements.flatMap((element) => [element.type === "frame" ? element.id : null, element.frameId]).filter((id): id is string => id !== null))];
        const canvas = frameIds.length === 0
          ? await withSettledDeadline<HTMLCanvasElement>(() => exportToCanvas({
            elements: selectedElements as never,
            appState: { ...handle.snapshot.content.renderState, exportBackground: true, exportWithDarkMode: handle.snapshot.content.renderState.theme === "dark" },
            files: handle.snapshot.content.sceneFiles as never,
            exportPadding: 0,
            // A fixed export frame pins pixel (0,0) to sceneRegion (x,y) for both
            // region and element-id reads. Without it the exporter may derive a
            // different root-element origin than the dependency bounds.
            exportingFrame: frame(handle.snapshot.snapshotId, sceneRegion) as never,
            getDimensions: () => ({ width, height, scale }),
          }), input.signal, timeoutMs)
          : await withSettledDeadline(async () => {
            const svg = await exportToSvg({ elements: selectedElements as never,
              appState: { ...handle.snapshot.content.renderState, exportBackground: false,
                exportWithDarkMode: handle.snapshot.content.renderState.theme === "dark",
                frameRendering: { enabled: true, clip: true, name: true, outline: true } },
              files: handle.snapshot.content.sceneFiles as never, exportPadding: 0, skipInliningFonts: false });
            const frames = new Map<string, { x: number; y: number }>();
            for (const element of handle.snapshot.content.sceneElements) {
              if (element.type === "frame" && typeof element.x === "number" && Number.isFinite(element.x) &&
                typeof element.y === "number" && Number.isFinite(element.y)) frames.set(element.id, { x: element.x, y: element.y });
            }
            prepareFrameSvg(svg, frameIds, frames, sceneRegion, width, height, scale, handle.snapshot.content.renderState.viewBackgroundColor);
            return rasterizeSvg(svg, width, height);
          }, input.signal, timeoutMs);
        if (canvas.width !== width || canvas.height !== height) return fail("render-failed");
        const blob = await withSettledDeadline(() => canvasBlob(canvas), input.signal, timeoutMs);
        if (blob.type !== "image/png" || blob.size === 0 || blob.size > MEETING_READ_LIMITS.pngBytes || Math.ceil(blob.size / 3) * 4 > MEETING_READ_LIMITS.wireBytes) return fail("limit-exceeded");
        const pngBytes = new Uint8Array(await blob.arrayBuffer());
        const raster = inspectMeetingRaster(pngBytes, "image/png");
        if (!pngSignature(pngBytes) || !raster || raster.width !== width || raster.height !== height) return fail("render-failed");
        if (!options.snapshotStore.authorizeDelivery(handle)) return fail("cancelled");
        return Object.freeze({ ok: true, value: Object.freeze({ kind: "image", mimeType: "image/png", snapshotId: handle.snapshot.snapshotId,
          width, height, pngBytes, mapping: Object.freeze({ sceneRegion, scaleX: scale, scaleY: scale,
            renderedPixelExtent: Object.freeze({ x: 0, y: 0, width: renderedWidth, height: renderedHeight }),
            rasterPadding: Object.freeze({ right: width - renderedWidth, bottom: height - renderedHeight }) }), dependency }) });
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        return fail(message.includes("cancel") || message.includes("timeout") ? "cancelled" : "render-failed");
      } finally { rendering = false; }
    },
  });
};
