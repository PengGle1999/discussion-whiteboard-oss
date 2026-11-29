import { describe, expect, it } from "vitest";
import { MeetingReadContractError, MEETING_READ_LIMITS } from "./meetingReadLimits";
import { createMeetingReadPaginator } from "./meetingReadPagination";

const utf8Bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

const setup = (overrides: Parameters<typeof createMeetingReadPaginator>[0] = {}) => {
  let nextId = 0;
  return createMeetingReadPaginator({ createCursorId: () => `cursor-${++nextId}`, ...overrides });
};

describe("createMeetingReadPaginator", () => {
  it("chunks text by Unicode code points while reporting UTF-16 offsets", () => {
    const paginator = setup();
    const text = `${"中".repeat(15_999)}😀尾`;
    const first = paginator.paginateText({ snapshotId: "snap-a", queryKey: "asset:a:v1", text });
    expect(Array.from(first.items[0])).toHaveLength(16_000);
    expect(first.items[0].endsWith("😀")).toBe(true);
    expect(first.rangeUtf16).toEqual({ start: 0, end: 16_001 });
    expect(first.hasMore).toBe(true);
    expect(utf8Bytes(first)).toBeLessThanOrEqual(MEETING_READ_LIMITS.jsonBytesPerPage);

    const second = paginator.paginateText({ snapshotId: "snap-a", queryKey: "asset:a:v1", text, cursor: first.nextCursor! });
    expect(second.items).toEqual(["尾"]);
    expect(second.rangeUtf16).toEqual({ start: 16_001, end: 16_002 });
    expect(second.nextCursor).toBeNull();
  });

  it("binds opaque one-use cursors to the original snapshot and query", () => {
    const paginator = setup();
    const text = "x".repeat(16_001);
    const first = paginator.paginateText({ snapshotId: "snap-a", queryKey: "asset-a", text });
    expect(() => paginator.paginateText({ snapshotId: "snap-b", queryKey: "asset-a", text, cursor: first.nextCursor! })).toThrowError(MeetingReadContractError);
    expect(() => paginator.paginateText({ snapshotId: "snap-a", queryKey: "asset-b", text, cursor: first.nextCursor! })).toThrowError(MeetingReadContractError);

    const second = paginator.paginateText({ snapshotId: "snap-a", queryKey: "asset-a", text, cursor: first.nextCursor! });
    expect(second.nextCursor).toBeNull();
    expect(() => paginator.paginateText({ snapshotId: "snap-a", queryKey: "asset-a", text, cursor: first.nextCursor! })).toThrowError(MeetingReadContractError);
    const replacement = paginator.paginateText({ snapshotId: "snap-a", queryKey: "asset-a", text });
    expect(replacement.nextCursor).not.toBe(first.nextCursor);
    expect(() => paginator.paginateText({ snapshotId: "snap-a", queryKey: "asset-a", text, cursor: first.nextCursor! })).toThrowError(MeetingReadContractError);
    expect(() => paginator.paginateText({ snapshotId: "snap-a", queryKey: "asset-a", text, cursor: "forged" })).toThrowError(MeetingReadContractError);
  });

  it("bounds total text and serialised UTF-8 output", () => {
    const paginator = setup();
    expect(() => paginator.paginateText({ snapshotId: "snap-a", queryKey: "asset-a", text: "x".repeat(200_001) })).toThrowError(MeetingReadContractError);
    const page = paginator.paginateText({ snapshotId: "snap-a", queryKey: "asset-a", text: "\\\"中😀".repeat(4_000) });
    expect(Array.from(page.items[0]).length).toBeLessThanOrEqual(16_000);
    expect(utf8Bytes(page)).toBeLessThanOrEqual(MEETING_READ_LIMITS.jsonBytesPerPage);
  });

  it("paginates structured objects by count and actual UTF-8 JSON bytes", () => {
    const paginator = setup();
    const objects = Array.from({ length: 201 }, (_, index) => ({ id: `物件-${index}`, label: "中😀" }));
    const first = paginator.paginateJsonItems({ snapshotId: "snap-a", queryKey: "region:a", items: objects });
    expect(first.items).toHaveLength(200);
    expect(first.hasMore).toBe(true);
    expect(utf8Bytes(first)).toBeLessThanOrEqual(MEETING_READ_LIMITS.jsonBytesPerPage);
    const second = paginator.paginateJsonItems({ snapshotId: "snap-a", queryKey: "region:a", items: objects, cursor: first.nextCursor! });
    expect(second.items).toEqual([objects[200]]);
  });

  it("rejects an oversized item and hostile structured values", () => {
    const paginator = setup();
    expect(() => paginator.paginateJsonItems({ snapshotId: "snap-a", queryKey: "region:a", items: [{ text: "中".repeat(100_000) }] })).toThrowError(MeetingReadContractError);
    const accessor = Object.defineProperty({}, "id", { enumerable: true, get: () => "a" });
    expect(() => paginator.paginateJsonItems({ snapshotId: "snap-a", queryKey: "region:a", items: [accessor] })).toThrowError(MeetingReadContractError);
    expect(() => paginator.paginateJsonItems({ snapshotId: "snap-a", queryKey: "region:a", items: [{ id: "a", [Symbol("hidden")]: true }] })).toThrowError(MeetingReadContractError);
    expect(() => paginator.paginateJsonItems({ snapshotId: "snap-a", queryKey: "region:a", items: [new Proxy({}, { ownKeys: () => { throw new Error("hostile"); } })] })).toThrowError(MeetingReadContractError);
    expect(() => paginator.paginateJsonItems({ snapshotId: "snap-a", queryKey: "region:a", items: [{ ["x".repeat(257)]: true }] })).toThrowError(MeetingReadContractError);

    let laterOwnKeys = 0;
    const later = new Proxy({}, { ownKeys: () => { laterOwnKeys += 1; return []; } });
    expect(() => setup({ maxSourceBytes: 80 }).paginateJsonItems({
      snapshotId: "snap-a", queryKey: "region:a",
      items: [{ text: "x".repeat(35) }, { text: "y".repeat(35) }, later],
    })).toThrowError(MeetingReadContractError);
    expect(laterOwnKeys).toBe(0);

    const extraIndex = [{ id: "a" }];
    Object.defineProperty(extraIndex, "4294967295", { enumerable: true, value: { id: "hidden" } });
    expect(() => paginator.paginateJsonItems({ snapshotId: "snap-a", queryKey: "region:a", items: extraIndex })).toThrowError(MeetingReadContractError);
  });

  it("bounds cursor state and releases it on expiry, snapshot release, and disposal", () => {
    let time = 1_000;
    const paginator = setup({ now: () => time, maxCursors: 2, cursorTtlMs: 100 });
    const longText = "x".repeat(16_001);
    const a = paginator.paginateText({ snapshotId: "snap-a", queryKey: "a", text: longText });
    paginator.paginateText({ snapshotId: "snap-b", queryKey: "b", text: longText });
    expect(() => paginator.paginateText({ snapshotId: "snap-c", queryKey: "c", text: longText })).toThrowError(MeetingReadContractError);
    expect(paginator.releaseSnapshot("snap-b")).toBe(1);
    expect(paginator.paginateText({ snapshotId: "snap-c", queryKey: "c", text: longText }).hasMore).toBe(true);
    time = 1_100;
    expect(() => paginator.paginateText({ snapshotId: "snap-a", queryKey: "a", text: longText, cursor: a.nextCursor! })).toThrowError(MeetingReadContractError);
    paginator.dispose();
    expect(() => paginator.paginateText({ snapshotId: "snap-z", queryKey: "z", text: "ok" })).toThrowError(MeetingReadContractError);
  });

  it("paginates a lazy sequence within a caller byte budget and consumes cursors only after a successful page", () => {
    const paginator = setup();
    const calls: number[] = [];
    const itemAt = (index: number) => {
      calls.push(index);
      return { index, text: "x".repeat(2_000) };
    };
    const first = paginator.paginateJsonSequence({
      snapshotId: "snap-a", queryKey: "lazy-a", length: 1_000, itemAt, maxPageBytes: 10_000,
    });
    expect(first.items.length).toBeGreaterThan(0);
    expect(first.items.length).toBeLessThan(200);
    expect(calls.length).toBeLessThan(10);
    expect(utf8Bytes(first)).toBeLessThanOrEqual(10_000);

    let fail = true;
    const retryingItemAt = (index: number) => {
      if (fail) throw new Error("temporary projection failure");
      return { index, text: "x".repeat(2_000) };
    };
    expect(() => paginator.paginateJsonSequence({
      snapshotId: "snap-a", queryKey: "lazy-a", length: 1_000,
      itemAt: retryingItemAt, cursor: first.nextCursor!, maxPageBytes: 10_000,
    })).toThrowError(MeetingReadContractError);
    fail = false;
    const retried = paginator.paginateJsonSequence({
      snapshotId: "snap-a", queryKey: "lazy-a", length: 1_000,
      itemAt: retryingItemAt, cursor: first.nextCursor!, maxPageBytes: 10_000,
    });
    expect(retried.items[0]).toMatchObject({ index: first.items.length });
    expect(() => paginator.paginateJsonSequence({
      snapshotId: "snap-a", queryKey: "lazy-a", length: 1_000,
      itemAt: retryingItemAt, cursor: first.nextCursor!, maxPageBytes: 10_000,
    })).toThrowError(MeetingReadContractError);
    expect(() => paginator.paginateJsonSequence({
      snapshotId: "snap-a", queryKey: "lazy-a", length: 1, itemAt, maxPageBytes: MEETING_READ_LIMITS.jsonBytesPerPage + 1,
    })).toThrowError(MeetingReadContractError);
  });

  it("bounds aggregate semantic cost and preserves a cursor when the trusted cost callback fails", () => {
    const paginator = setup();
    const itemAt = (index: number) => ({ index, textCost: 10_000 });
    const first = paginator.paginateJsonSequence({
      snapshotId: "snap-a", queryKey: "cost-a", length: 2, itemAt,
      maxPageBytes: MEETING_READ_LIMITS.jsonBytesPerPage,
      itemCost: (item: unknown) => (item as { textCost: number }).textCost,
      maxPageCost: MEETING_READ_LIMITS.textCodePointsPerPage,
    });
    expect(first.items).toHaveLength(1);
    expect(first.hasMore).toBe(true);

    expect(() => paginator.paginateJsonSequence({
      snapshotId: "snap-a", queryKey: "cost-a", length: 2, itemAt,
      cursor: first.nextCursor!, maxPageBytes: MEETING_READ_LIMITS.jsonBytesPerPage,
      itemCost: () => { throw new Error("temporary cost failure"); },
      maxPageCost: MEETING_READ_LIMITS.textCodePointsPerPage,
    })).toThrowError(MeetingReadContractError);
    const retried = paginator.paginateJsonSequence({
      snapshotId: "snap-a", queryKey: "cost-a", length: 2, itemAt,
      cursor: first.nextCursor!, maxPageBytes: MEETING_READ_LIMITS.jsonBytesPerPage,
      itemCost: (item: unknown) => (item as { textCost: number }).textCost,
      maxPageCost: MEETING_READ_LIMITS.textCodePointsPerPage,
    });
    expect(retried.items).toEqual([{ index: 1, textCost: 10_000 }]);

    expect(() => paginator.paginateJsonSequence({
      snapshotId: "snap-a", queryKey: "cost-b", length: 1, itemAt,
      maxPageBytes: MEETING_READ_LIMITS.jsonBytesPerPage,
      itemCost: () => -1, maxPageCost: MEETING_READ_LIMITS.textCodePointsPerPage,
    })).toThrowError(MeetingReadContractError);
    expect(() => paginator.paginateJsonSequence({
      snapshotId: "snap-a", queryKey: "cost-c", length: 1, itemAt,
      maxPageBytes: MEETING_READ_LIMITS.jsonBytesPerPage,
      itemCost: () => 1,
    })).toThrowError(MeetingReadContractError);
  });
});
