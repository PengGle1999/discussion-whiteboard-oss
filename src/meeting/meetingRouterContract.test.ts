import { describe, expect, it } from "vitest";

// The broker remains plain ESM; this integration test verifies its required parser injection.
// @ts-expect-error The service module intentionally has no TypeScript declaration in this increment.
import { createRequestRouter } from "../../services/meeting/requestRouter.mjs";
import { parseMeetingReadToolInput, type MeetingReadToolName } from "./meetingReadTypes";

const cases: readonly Readonly<{ tool: MeetingReadToolName; input: unknown }>[] = [
  { tool: "meeting_open", input: { workspaceId: "workspace-a" } },
  { tool: "meeting_status", input: { meetingId: "meeting-a" } },
  { tool: "board_overview", input: { meetingId: "meeting-a" } },
  { tool: "board_read_objects", input: { snapshotId: "snap-a", elementIds: ["element-a"] } },
  { tool: "board_read_asset", input: { snapshotId: "snap-a", assetId: "asset-a", representation: "metadata" } },
  { tool: "board_render_region", input: { snapshotId: "snap-a", elementIds: ["element-a"], targetPixels: { width: 800, height: 600 } } },
  { tool: "board_validate_read", input: { snapshotId: "snap-a", dependencySetId: "deps-a" } },
  { tool: "board_locate", input: { snapshotId: "snap-a", anchor: { kind: "element", snapshotId: "snap-a", workspaceId: "workspace-a", elementIds: ["element-a"] } } },
  { tool: "board_release_snapshot", input: { snapshotId: "snap-a" } },
];

const makeRouter = () => createRequestRouter({
  registry: {
    inspectOwner: () => ({ allowed: true, actorId: "actor-a", grantEpoch: 1, leaseEpoch: 1, expiresAt: 60_000 }),
    inspectRoute: () => ({ allowed: true, actorId: "actor-a", grantEpoch: 1, leaseEpoch: 1, expiresAt: 60_000 }),
    inspectDelivery: () => ({ allowed: true }),
    beginDelivery: () => ({ allowed: true, ticket: Object.freeze({}) }),
    commitDelivery: () => ({ allowed: true }),
  },
  meetingId: "meeting-a",
  workspaceId: "workspace-a",
  parseToolInput: parseMeetingReadToolInput,
  now: () => 1_000,
  createDispatchId: () => "dispatch-a",
  limits: {
    maxActive: 2, maxRender: 1, maxQueued: 4,
    queueTimeoutMs: 30_000, readTimeoutMs: 10_000, longTimeoutMs: 30_000,
    maxTombstones: 4, tombstoneTtlMs: 60_000,
    maxWireBytes: 8 * 1_024 * 1_024, maxStructuredBytes: 256 * 1_024,
  },
});

describe("meeting router canonical parser integration", () => {
  it("routes seven browser tools while keeping two canonical control tools in the broker", () => {
    for (const [index, { tool, input }] of cases.entries()) {
      const result = makeRouter().enqueue({ requestId: `request-${index}`, toolName: tool, input });
      expect(result).toMatchObject(index < 2 ? { reason: "broker-control-tool" } : { status: "queued" });
    }
  });

  it("inherits exact-schema and bound-context rejection from the canonical parser", () => {
    expect(makeRouter().enqueue({
      requestId: "request-extra", toolName: "board_overview",
      input: { meetingId: "meeting-a", extra: true },
    })).toMatchObject({ reason: "invalid-request" });
    expect(makeRouter().enqueue({
      requestId: "request-other", toolName: "meeting_open",
      input: { workspaceId: "workspace-b" },
    })).toMatchObject({ reason: "wrong-workspace" });
  });
});
