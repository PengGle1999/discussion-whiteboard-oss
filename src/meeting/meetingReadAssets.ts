import type { AttachmentRepository } from "../attachments/attachmentRepository";
import { DEFAULT_PREVIEW_LIMITS } from "../preview/previewTypes";
import { textPreviewAdapter } from "../preview/textPreviewAdapter";
import { MEETING_READ_LIMITS, type MeetingReadErrorCode } from "./meetingReadLimits";
import type { createMeetingReadSnapshotStore } from "./meetingReadSnapshot";
import { meetingDocumentFormat, readMeetingDocumentText, type DocumentTextLocation } from './meetingDocumentText';

type SnapshotStore = ReturnType<typeof createMeetingReadSnapshotStore>;
type Identity = Readonly<{ workspaceId: string; actorId: string }>;
type TextRange = Readonly<{ startUtf16: number; lengthUtf16: number }>;
type ReadInput = Identity & DocumentTextLocation & Readonly<{ snapshotId: string; assetId: string; representation: "metadata" | "text" | "image"; range?: TextRange; signal?: AbortSignal }>;
type ImageDecodeResult = Readonly<{ pngBytes: Uint8Array; width: number; height: number }>;
type Result<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: MeetingReadErrorCode }>;

const ok = <T>(value: T): Result<T> => Object.freeze({ ok: true, value });
const fail = (error: MeetingReadErrorCode): Result<never> => Object.freeze({ ok: false, error });
const isBoundary = (text: string, offset: number) => !(offset > 0 && offset < text.length && text.charCodeAt(offset) >= 0xdc00 && text.charCodeAt(offset) <= 0xdfff && text.charCodeAt(offset - 1) >= 0xd800 && text.charCodeAt(offset - 1) <= 0xdbff);
const pngSignature = (bytes: Uint8Array) => bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte);
const be16 = (bytes: Uint8Array, offset: number) => bytes[offset]! * 256 + bytes[offset + 1]!;
const be32 = (bytes: Uint8Array, offset: number) => bytes[offset]! * 0x1000000 + bytes[offset + 1]! * 0x10000 + bytes[offset + 2]! * 0x100 + bytes[offset + 3]!;
const le16 = (bytes: Uint8Array, offset: number) => bytes[offset]! + bytes[offset + 1]! * 256;
const fourCC = (bytes: Uint8Array, offset: number, value: string) => [...value].every((character, index) => bytes[offset + index] === character.charCodeAt(0));
export const inspectMeetingRaster = (bytes: Uint8Array, mimeType: string): Readonly<{ width: number; height: number }> | null => {
  let width = 0; let height = 0;
  if (mimeType === "image/png") {
    if (!pngSignature(bytes) || bytes.length < 33 || be32(bytes, 8) !== 13 || !fourCC(bytes, 12, "IHDR")) return null;
    width = be32(bytes, 16); height = be32(bytes, 20);
  } else if (mimeType === "image/gif") {
    if (bytes.length < 10 || !(fourCC(bytes, 0, "GIF87a") || fourCC(bytes, 0, "GIF89a"))) return null;
    width = le16(bytes, 6); height = le16(bytes, 8);
  } else if (mimeType === "image/jpeg") {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let offset = 2;
    const sof = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
    while (offset + 3 < bytes.length) {
      while (offset < bytes.length && bytes[offset] !== 0xff) offset += 1;
      while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.length) return null;
      const marker = bytes[offset++]!;
      if (marker === 0xd9 || marker === 0xda) return null;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 1 >= bytes.length) return null;
      const length = be16(bytes, offset);
      if (length < 2 || offset + length > bytes.length) return null;
      if (sof.has(marker)) {
        if (length < 7) return null;
        height = be16(bytes, offset + 3); width = be16(bytes, offset + 5); break;
      }
      offset += length;
    }
  } else if (mimeType === "image/webp") {
    if (bytes.length < 30 || !fourCC(bytes, 0, "RIFF") || !fourCC(bytes, 8, "WEBP")) return null;
    if (fourCC(bytes, 12, "VP8X")) {
      width = 1 + bytes[24]! + bytes[25]! * 256 + bytes[26]! * 65536;
      height = 1 + bytes[27]! + bytes[28]! * 256 + bytes[29]! * 65536;
    } else if (fourCC(bytes, 12, "VP8L") && bytes[20] === 0x2f) {
      width = 1 + bytes[21]! + ((bytes[22]! & 0x3f) << 8);
      height = 1 + ((bytes[22]! & 0xc0) >> 6) + (bytes[23]! << 2) + ((bytes[24]! & 0x0f) << 10);
    } else if (fourCC(bytes, 12, "VP8 ") && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      width = le16(bytes, 26) & 0x3fff; height = le16(bytes, 28) & 0x3fff;
    } else return null;
  } else return null;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  return Object.freeze({ width, height });
};
const sha256 = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)), (byte) => byte.toString(16).padStart(2, "0")).join("");
const blobFromCanvas = (canvas: HTMLCanvasElement | OffscreenCanvas) => {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type: "image/png" });
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("asset-unsupported")), "image/png"));
};
const decodeImageToPng = async (blob: Blob, signal: AbortSignal): Promise<ImageDecodeResult> => {
  if (typeof createImageBitmap !== "function") throw new Error("asset-unsupported");
  const bitmap = await createImageBitmap(blob);
  try {
    if (signal.aborted) throw new Error("asset-cancelled");
    if (!Number.isSafeInteger(bitmap.width) || !Number.isSafeInteger(bitmap.height) || bitmap.width < 1 || bitmap.height < 1 ||
      bitmap.width > MEETING_READ_LIMITS.imageLongSidePixels || bitmap.height > MEETING_READ_LIMITS.imageLongSidePixels ||
      bitmap.width * bitmap.height > MEETING_READ_LIMITS.imagePixels) throw new Error("asset-limit");
    const canvas = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(bitmap.width, bitmap.height) : (() => {
      if (typeof document === "undefined") throw new Error("asset-unsupported");
      const value = document.createElement("canvas"); value.width = bitmap.width; value.height = bitmap.height; return value;
    })();
    const context = canvas.getContext("2d");
    if (!context) throw new Error("asset-unsupported");
    context.drawImage(bitmap, 0, 0);
    const pngBlob = await blobFromCanvas(canvas);
    if (signal.aborted) throw new Error("asset-cancelled");
    return Object.freeze({ pngBytes: new Uint8Array(await pngBlob.arrayBuffer()), width: bitmap.width, height: bitmap.height });
  } finally { bitmap.close(); }
};

const withDeadline = async <T>(operation: (signal: AbortSignal) => Promise<T>, external: AbortSignal | undefined, timeoutMs: number): Promise<T> => {
  const controller = new AbortController();
  const abort = () => controller.abort();
  external?.addEventListener("abort", abort, { once: true });
  if (external?.aborted) controller.abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    if (controller.signal.aborted) throw new Error("asset-cancelled");
    const result = await operation(controller.signal);
    if (timedOut) throw new Error("asset-timeout");
    if (controller.signal.aborted) throw new Error("asset-cancelled");
    return result;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    external?.removeEventListener("abort", abort);
  }
};

const textChunk = (text: string, range?: TextRange) => {
  const start = range?.startUtf16 ?? 0;
  const requestedEnd = range ? start + range.lengthUtf16 : text.length;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd) || start < 0 || requestedEnd < start || (range !== undefined && requestedEnd === start) || requestedEnd > text.length || !isBoundary(text, start) || !isBoundary(text, requestedEnd)) throw new Error("asset-unsupported");
  let end = start;
  let points = 0;
  for (const point of text.slice(start, requestedEnd)) {
    if (points >= MEETING_READ_LIMITS.textCodePointsPerPage) break;
    end += point.length;
    points += 1;
  }
  const value = text.slice(start, end);
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > MEETING_READ_LIMITS.jsonBytesPerPage) throw new Error("asset-limit");
  return Object.freeze({ kind: "text" as const, text: value, startUtf16: start, endUtf16: end, totalUtf16Units: text.length,
    totalCodePoints: Array.from(text).length, complete: end === text.length,
    ...(end < text.length ? { nextRange: Object.freeze({ startUtf16: end, lengthUtf16: text.length - end }) } : {}) });
};

export const createMeetingReadAssetReader = (options: Readonly<{
  snapshotStore: SnapshotStore;
  repositoryForGeneration: (generationId: string) => AttachmentRepository;
  decodeImage?: (blob: Blob, signal: AbortSignal, verifiedBytes: Uint8Array) => Promise<ImageDecodeResult>;
  readDocumentText?: typeof readMeetingDocumentText;
  timeoutMs?: number;
}>) => {
  const timeoutMs = options.timeoutMs ?? MEETING_READ_LIMITS.assetTimeoutMs;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MEETING_READ_LIMITS.assetTimeoutMs) throw new Error("invalid-asset-timeout");
  return Object.freeze({
    async read(input: ReadInput): Promise<Result<unknown>> {
      if (input.signal?.aborted) return fail("cancelled");
      const handleResult = options.snapshotStore.beginReadResult(input.snapshotId, input);
      if (!handleResult.ok) return fail(handleResult.error);
      const handle = handleResult.handle;
      const metadata = handle.snapshot.content.boardState.attachments.find((asset) => asset.id === input.assetId);
      if (!metadata) return fail("asset-missing");
      const format = meetingDocumentFormat(metadata);
      if ((input.page !== undefined && input.sheet !== undefined) ||
          [input.page, input.sheet].some(value => value !== undefined && (!Number.isSafeInteger(value) || value < 1)) ||
          ((input.page !== undefined || input.sheet !== undefined) && input.representation !== 'text') ||
          (input.page !== undefined && (!format || format === 'xlsx')) ||
          (input.sheet !== undefined && format !== 'xlsx')) return fail('unsupported');
      if (input.representation === "metadata") {
        if (!options.snapshotStore.authorizeDelivery(handle)) return fail("cancelled");
        return ok(Object.freeze({ kind: "metadata", assetId: metadata.id, version: metadata.sha256, fileName: metadata.fileName,
          mimeType: metadata.mimeType, extension: metadata.extension, size: metadata.size, importedAt: metadata.importedAt, writtenAt: metadata.writtenAt }));
      }
      if (input.representation === "text" && !format && !textPreviewAdapter.supports(metadata, new Uint8Array())) return fail("unsupported");
      if (input.representation === "image" && !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(metadata.mimeType)) return fail("unsupported");
      try {
        const value = await withDeadline(async (signal) => {
          let blob: Blob | null;
          try { blob = await options.repositoryForGeneration(handle.snapshot.generationId).get(metadata.id); }
          catch { throw new Error("asset-read-failed"); }
          if (signal.aborted) throw new Error("asset-cancelled");
          if (!blob) throw new Error("asset-missing");
          if (blob.size !== metadata.size || (blob.type !== "" && blob.type !== metadata.mimeType)) throw new Error("asset-integrity-failed");
          if (blob.size > DEFAULT_PREVIEW_LIMITS.maxInputBytes) throw new Error("asset-limit");
          const bytes = new Uint8Array(await blob.arrayBuffer());
          if (signal.aborted) throw new Error("asset-cancelled");
          if (await sha256(bytes) !== metadata.sha256) throw new Error("asset-integrity-failed");
          if (input.representation === "text") {
            if (format) {
              let document;
              try {
                document = await (options.readDocumentText ?? readMeetingDocumentText)(blob, format,
                  {page: input.page, sheet: input.sheet}, signal);
              } catch (error) {
                const message = error instanceof Error ? error.message : '';
                if (signal.aborted || /aborted|cancelled|timeout/.test(message)) throw new Error('asset-cancelled');
                if (/limit|too-large/.test(message)) throw new Error('asset-limit');
                throw new Error('asset-unsupported');
              }
              const {text, ...location} = document;
              if (text.length > 100_000) throw new Error('asset-limit');
              return Object.freeze({...textChunk(text, input.range), ...location, assetId: metadata.id, version: metadata.sha256});
            }
            let preview;
            try { preview = await textPreviewAdapter.createPreview(blob, metadata, DEFAULT_PREVIEW_LIMITS, signal); }
            catch (error) {
              if (signal.aborted) throw new Error("asset-cancelled");
              if (error instanceof Error && (error.message.includes("too-large") || error.message.includes("aborted"))) throw error;
              throw new Error("asset-unsupported");
            }
            if (preview.kind !== "text") throw new Error("asset-unsupported");
            return textChunk(preview.text, input.range);
          }
          const declaredDimensions = inspectMeetingRaster(bytes, metadata.mimeType);
          if (!declaredDimensions) throw new Error("asset-integrity-failed");
          if (declaredDimensions.width > MEETING_READ_LIMITS.imageLongSidePixels || declaredDimensions.height > MEETING_READ_LIMITS.imageLongSidePixels ||
            declaredDimensions.width * declaredDimensions.height > MEETING_READ_LIMITS.imagePixels) throw new Error("asset-limit");
          const decoded = await (options.decodeImage ?? decodeImageToPng)(blob, signal, bytes);
          if (!(decoded.pngBytes instanceof Uint8Array) || !pngSignature(decoded.pngBytes) || !Number.isSafeInteger(decoded.width) || !Number.isSafeInteger(decoded.height) || decoded.width < 1 || decoded.height < 1 || decoded.width > MEETING_READ_LIMITS.imageLongSidePixels || decoded.height > MEETING_READ_LIMITS.imageLongSidePixels || decoded.width * decoded.height > MEETING_READ_LIMITS.imagePixels || decoded.pngBytes.byteLength > MEETING_READ_LIMITS.pngBytes || Math.ceil(decoded.pngBytes.byteLength / 3) * 4 > MEETING_READ_LIMITS.wireBytes) throw new Error("asset-limit");
          return Object.freeze({ kind: "image" as const, assetId: metadata.id, version: metadata.sha256, mimeType: "image/png",
            width: decoded.width, height: decoded.height, pngBytes: decoded.pngBytes.slice() });
        }, input.signal, timeoutMs);
        if (!options.snapshotStore.authorizeDelivery(handle)) return fail("cancelled");
        return ok(value);
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (message === "asset-missing") return fail("asset-missing");
        if (message === "asset-integrity-failed") return fail("asset-integrity-failed");
        if (message === "asset-read-failed") return fail("asset-read-failed");
        if (message.includes("limit") || message.includes("too-large")) return fail("limit-exceeded");
        if (message.includes("unsupported") || message === "suspicious-binary-text") return fail("unsupported");
        return fail("cancelled");
      }
    },
  });
};
