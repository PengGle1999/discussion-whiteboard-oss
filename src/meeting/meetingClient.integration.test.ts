// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const pngBytes = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82,
  0, 0, 0, 1, 0, 0, 0, 1, 8, 4, 0, 0, 0, 181, 28, 12, 2,
  0, 0, 0, 11, 73, 68, 65, 84, 120, 218, 99, 252, 255, 31, 0, 2,
  235, 1, 245, 105, 118, 103, 155, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

vi.mock("./meetingReadRenderer", () => ({
  createMeetingReadRenderer: () => Object.freeze({
    render: async (input: any) => Object.freeze({ ok: true, value: Object.freeze({
      kind: "image", mimeType: "image/png", snapshotId: input.snapshotId,
      width: 1, height: 1, pngBytes,
      mapping: Object.freeze({ sceneRegion: Object.freeze({ x: 0, y: 0, width: 10, height: 10 }),
        scaleX: 0.1, scaleY: 0.1, renderedPixelExtent: Object.freeze({ x: 0, y: 0, width: 1, height: 1 }),
        rasterPadding: Object.freeze({ right: 0, bottom: 0 }) }),
      dependency: Object.freeze({ dependencySetId: "render:wire", snapshotId: input.snapshotId,
        query: Object.freeze({ kind: "objects", objectIds: Object.freeze(["rect-a"]) }), objectDigests: Object.freeze({}),
        attachmentDigests: Object.freeze({}), renderStateDigest: "synthetic-wire-render" }),
    }) }),
  }),
}));

import { createMeetingBrowserClient } from "./meetingClient";
import { createMeetingProfileProvider, createMemoryMeetingProfileStore } from "./meetingProfile";
import { createMeetingReadHost } from "./meetingReadHost";
// @ts-expect-error Vitest executes the canonical JavaScript service source with its TypeScript imports.
import { createMeetingMcpRuntime } from "../../services/meeting/mcpServer.mjs";

const rectangle = {
  id: "rect-a", type: "rectangle", x: 0, y: 0, width: 10, height: 10, angle: 0,
  strokeColor: "#111", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1,
  strokeStyle: "solid", roughness: 1, opacity: 100, roundness: null, seed: 1, version: 1,
  versionNonce: 1, index: "a0", isDeleted: false, groupIds: [], frameId: null,
  boundElements: null, updated: 1, link: null, locked: false,
};

const draft = {
  boardState: { elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [] },
  elements: [rectangle], files: {},
  appState: { viewBackgroundColor: "#fff", gridSize: null, gridStep: 5, gridModeEnabled: false,
    zenModeEnabled: false, viewModeEnabled: false, scrollX: 0, scrollY: 0,
    zoom: { value: 1 }, theme: "light" },
};

const deferred = <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

describe("meeting client true HTTP wire", () => {
  const close: Array<() => void | Promise<void>> = [];
  afterEach(async () => {
    while (close.length > 0) await close.pop()?.();
  });

  it("authorizes a true host, carries overview/read/render, and discards paused or revoked late work", async () => {
    const runtime = createMeetingMcpRuntime({
      actorId: "actor-wire",
      verifyProof: async ({ proof }: { proof: unknown }) => proof === "synthetic-proof",
    });
    await runtime.start();
    close.push(() => runtime.close());

    const opened = await runtime.handleToolCall("meeting_open", { workspaceId: "workspace-wire" });
    const locatorId = opened.structuredContent.locatorId as string;
    const idleTimers: Array<{ callback: () => void; cancelled: boolean }> = [];
    const fetchWithOrigin = (input: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set("Origin", "http://localhost:4173");
      return fetch(input, { ...init, headers });
    };
    const client = createMeetingBrowserClient({
      bootstrap: { bridgeOrigin: runtime.address.origin, locatorId, workspaceId: "workspace-wire",
        pageInstanceId: "page-wire", generationId: "generation-wire" },
      fetch: fetchWithOrigin,
      now: Date.now,
      proofProvider: () => "synthetic-proof",
      schedule: (callback, delayMs) => {
        if (delayMs === 25_000) {
          const timer = { callback, cancelled: false };
          idleTimers.push(timer);
          return timer as unknown as ReturnType<typeof setTimeout>;
        }
        return setTimeout(callback, delayMs);
      },
      cancelSchedule: (handle) => {
        if (typeof handle === "object" && handle !== null && "cancelled" in handle) {
          (handle as unknown as { cancelled: boolean }).cancelled = true;
        } else clearTimeout(handle);
      },
    });
    close.push(() => client.dispose());
    const adapter = await client.requestGrant({ ttlMs: 60_000 });
    expect(adapter).not.toBeNull();

    let nextId = 0;
    const trueHost = createMeetingReadHost({
      workspaceId: "workspace-wire", meetingId: adapter!.identity.meetingId,
      generationId: "generation-wire", ownerInstanceId: "page-wire", now: Date.now,
      createId: () => `wire-${++nextId}`,
      captureCommitted: () => ({ draft, elementBounds: Object.freeze({ "rect-a": [0, 0, 10, 10] as const }) }),
    });
    close.push(() => trueHost.dispose());
    let blocked: ReturnType<typeof deferred<void>> | null = null;
    let entered: ReturnType<typeof deferred<void>> | null = null;
    const host = Object.freeze({ ...trueHost,
      async handleBoardRequest(request: Parameters<typeof trueHost.handleBoardRequest>[0],
        deliver: Parameters<typeof trueHost.handleBoardRequest>[1]) {
        if (blocked && request.tool === "board_read_objects") {
          entered?.resolve();
          const gate = blocked;
          blocked = null;
          await gate.promise;
        }
        return trueHost.handleBoardRequest(request, deliver);
      },
    });
    const disconnectHost = adapter!.connectHost!(host);
    close.push(disconnectHost);
    trueHost.grant(await adapter!.requestGrant());

    const overviewCall = runtime.handleToolCall("board_overview", { meetingId: adapter!.identity.meetingId });
    adapter!.confirmLocalGrant!();
    const overview = await overviewCall;
    expect(overview.isError).toBeUndefined();
    expect(overview.structuredContent).toMatchObject({ status: "success", value: { index: { items: [{ nativeId: "rect-a" }] } } });
    const snapshotId = overview.structuredContent.snapshotId as string;
    const objectId = overview.structuredContent.value.index.items[0].objectId as string;

    const wakeIdlePoll = () => {
      const timer = idleTimers.find((candidate) => !candidate.cancelled);
      if (!timer) return;
      timer.cancelled = true;
      timer.callback();
    };
    const readCall = runtime.handleToolCall("board_read_objects", { snapshotId, elementIds: [objectId] });
    wakeIdlePoll();
    const read = await readCall;
    expect(read.isError).toBeUndefined();
    expect(read.structuredContent).toMatchObject({ status: "success", snapshotId, value: { items: [{ nativeId: "rect-a" }] } });

    const renderCall = runtime.handleToolCall("board_render_region", {
      snapshotId, elementIds: [objectId], targetPixels: { width: 1, height: 1 },
    });
    wakeIdlePoll();
    const rendered = await renderCall;
    expect(rendered.isError).toBeUndefined();
    expect(rendered.content).toEqual(expect.arrayContaining([expect.objectContaining({ type: "image", mimeType: "image/png" })]));

    const pauseGate = deferred<void>();
    blocked = pauseGate; entered = deferred<void>();
    const pausedLate = runtime.handleToolCall("board_read_objects", { snapshotId, elementIds: [objectId] });
    wakeIdlePoll();
    await entered.promise;
    trueHost.pause();
    await adapter!.requestPause();
    pauseGate.resolve();
    expect((await pausedLate).isError).toBe(true);

    await adapter!.requestResume();
    trueHost.resume();
    const recovered = runtime.handleToolCall("board_overview", { meetingId: adapter!.identity.meetingId });
    wakeIdlePoll();
    const recoveredOverview = await recovered;
    expect(recoveredOverview.isError).toBeUndefined();
    const recoveredSnapshotId = recoveredOverview.structuredContent.snapshotId as string;
    const recoveredObjectId = recoveredOverview.structuredContent.value.index.items[0].objectId as string;

    const revokeGate = deferred<void>();
    blocked = revokeGate; entered = deferred<void>();
    const revokedLate = runtime.handleToolCall("board_read_objects", {
      snapshotId: recoveredSnapshotId, elementIds: [recoveredObjectId],
    });
    wakeIdlePoll();
    await entered.promise;
    trueHost.revoke();
    await adapter!.requestRevoke();
    revokeGate.resolve();
    expect((await revokedLate).isError).toBe(true);
    expect((await runtime.handleToolCall("board_overview", { meetingId: adapter!.identity.meetingId })).isError).toBe(true);
  }, 15_000);

  it("keeps the true HTTP channel active across heartbeat and then serves overview and render", async () => {
    const runtime = createMeetingMcpRuntime({
      actorId: "actor-heartbeat-wire",
      verifyProof: async ({ proof }: { proof: unknown }) => proof === "synthetic-proof",
    });
    await runtime.start(); close.push(() => runtime.close());
    const opened = await runtime.handleToolCall("meeting_open", { workspaceId: "workspace-heartbeat-wire" });
    const idleTimers: Array<{ callback: () => void; cancelled: boolean }> = [];
    const heartbeatTimers: Array<{ callback: () => void; cancelled: boolean }> = [];
    const heartbeatSeen = deferred<void>();
    const fetchWithOrigin = async (input: string, init: RequestInit) => {
      const headers = new Headers(init.headers); headers.set("Origin", "http://localhost:4173");
      const response = await fetch(input, { ...init, headers });
      if (input.endsWith("/v1/meeting/channel") && JSON.parse(String(init.body)).type === "heartbeat") heartbeatSeen.resolve();
      return response;
    };
    const client = createMeetingBrowserClient({
      bootstrap: { bridgeOrigin: runtime.address.origin, locatorId: opened.structuredContent.locatorId,
        workspaceId: "workspace-heartbeat-wire", pageInstanceId: "page-heartbeat-wire", generationId: "generation-heartbeat-wire" },
      fetch: fetchWithOrigin, now: Date.now, proofProvider: () => "synthetic-proof",
      schedule: (callback, delayMs) => {
        if (delayMs === 25_000 || delayMs === 5_000) {
          const timer = { callback, cancelled: false };
          (delayMs === 25_000 ? idleTimers : heartbeatTimers).push(timer);
          return timer as unknown as ReturnType<typeof setTimeout>;
        }
        return setTimeout(callback, delayMs);
      },
      cancelSchedule: (handle) => {
        if (typeof handle === "object" && handle !== null && "cancelled" in handle) {
          (handle as unknown as { cancelled: boolean }).cancelled = true;
        } else clearTimeout(handle);
      },
    });
    close.push(() => client.dispose());
    const adapter = (await client.requestGrant({ ttlMs: 60_000 }))!;
    let nextId = 0;
    const host = createMeetingReadHost({
      workspaceId: "workspace-heartbeat-wire", meetingId: adapter.identity.meetingId,
      generationId: "generation-heartbeat-wire", ownerInstanceId: "page-heartbeat-wire", now: Date.now,
      createId: () => `heartbeat-wire-${++nextId}`,
      captureCommitted: () => ({ draft, elementBounds: Object.freeze({ "rect-a": [0, 0, 10, 10] as const }) }),
    });
    close.push(() => host.dispose()); close.push(adapter.connectHost!(host));
    host.grant(await adapter.requestGrant()); adapter.confirmLocalGrant!();
    const heartbeatTimer = heartbeatTimers.find((timer) => !timer.cancelled);
    expect(heartbeatTimer).toBeDefined(); heartbeatTimer!.cancelled = true; heartbeatTimer!.callback();
    await heartbeatSeen.promise;
    await vi.waitFor(() => expect(heartbeatTimers.some((timer) => !timer.cancelled)).toBe(true));
    expect(client.getState()).toMatchObject({ status: "active", connection: "connected" });
    const wakeIdlePoll = () => {
      const timer = idleTimers.find((candidate) => !candidate.cancelled);
      if (timer) { timer.cancelled = true; timer.callback(); }
    };
    const overviewCall = runtime.handleToolCall("board_overview", { meetingId: adapter.identity.meetingId });
    wakeIdlePoll(); const overview = await overviewCall;
    expect(overview.isError).toBeUndefined();
    const snapshotId = overview.structuredContent.snapshotId as string;
    const objectId = overview.structuredContent.value.index.items[0].objectId as string;
    const renderCall = runtime.handleToolCall("board_render_region", {
      snapshotId, elementIds: [objectId], targetPixels: { width: 1, height: 1 },
    });
    wakeIdlePoll(); const rendered = await renderCall;
    expect(rendered.isError).toBeUndefined();
    expect(rendered.content).toEqual(expect.arrayContaining([expect.objectContaining({ type: "image", mimeType: "image/png" })]));
  }, 15_000);

  it("tombstones cancellation before the delayed grant reaches the real broker", async () => {
    const runtime = createMeetingMcpRuntime({
      actorId: "actor-cancel-before",
      verifyProof: async ({ proof }: { proof: unknown }) => proof === "synthetic-proof",
    });
    await runtime.start();
    close.push(() => runtime.close());
    const opened = await runtime.handleToolCall("meeting_open", { workspaceId: "workspace-cancel-before" });
    const releaseGrant = deferred<void>();
    const grantEntered = deferred<void>();
    let grantReply: any = null;
    const fetchWithDelayedGrant = async (input: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set("Origin", "http://localhost:4173");
      if (input.endsWith("/v1/meeting/control/grant")) {
        grantEntered.resolve();
        await releaseGrant.promise;
        const response = await fetch(input, { ...init, headers, signal: undefined });
        grantReply = await response.clone().json();
        return response;
      }
      return fetch(input, { ...init, headers });
    };
    const client = createMeetingBrowserClient({
      bootstrap: { bridgeOrigin: runtime.address.origin, locatorId: opened.structuredContent.locatorId,
        workspaceId: "workspace-cancel-before", pageInstanceId: "page-cancel-before", generationId: "generation-cancel-before" },
      fetch: fetchWithDelayedGrant, now: Date.now, proofProvider: () => "synthetic-proof",
      createGrantAttempt: () => ({ grantRequestId: "request-cancel-before", cancelCapability: "cancel-before-secret" }),
    });
    close.push(() => client.dispose());
    const pending = client.requestGrant({ ttlMs: 60_000 });
    await grantEntered.promise;
    await client.cancelPendingGrant!();
    releaseGrant.resolve();
    await expect(pending).resolves.toBeNull();
    expect(grantReply).toEqual({ status: "denied", reason: "grant-cancelled" });
    expect(client.getState()).toMatchObject({ status: "awaiting-consent", remoteAckPending: false });
  }, 15_000);

  it("revokes a real grant whose HTTP response is withheld from the client", async () => {
    const runtime = createMeetingMcpRuntime({
      actorId: "actor-lost-response",
      verifyProof: async ({ proof }: { proof: unknown }) => proof === "synthetic-proof",
    });
    await runtime.start();
    close.push(() => runtime.close());
    const opened = await runtime.handleToolCall("meeting_open", { workspaceId: "workspace-lost-response" });
    const withheld = deferred<Response>();
    const grantCreated = deferred<void>();
    let meetingId = "";
    const fetchWithLostGrantResponse = async (input: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set("Origin", "http://localhost:4173");
      if (input.endsWith("/v1/meeting/control/grant")) {
        const response = await fetch(input, { ...init, headers, signal: undefined });
        meetingId = String((await response.clone().json()).meetingId);
        grantCreated.resolve();
        return withheld.promise;
      }
      return fetch(input, { ...init, headers });
    };
    const client = createMeetingBrowserClient({
      bootstrap: { bridgeOrigin: runtime.address.origin, locatorId: opened.structuredContent.locatorId,
        workspaceId: "workspace-lost-response", pageInstanceId: "page-lost-response", generationId: "generation-lost-response" },
      fetch: fetchWithLostGrantResponse, now: Date.now, proofProvider: () => "synthetic-proof",
      createGrantAttempt: () => ({ grantRequestId: "request-lost-response", cancelCapability: "lost-response-secret" }),
    });
    close.push(() => client.dispose());
    const pending = client.requestGrant({ ttlMs: 60_000 });
    await grantCreated.promise;
    await client.cancelPendingGrant!();
    expect((await runtime.handleToolCall("board_overview", { meetingId })).isError).toBe(true);
    withheld.resolve(new Response(JSON.stringify({ status: "denied", reason: "response-withheld" }), {
      status: 200, headers: { "Content-Type": "application/json" },
    }));
    await expect(pending).resolves.toBeNull();
    expect(client.getAdapter()).toBeNull();
  }, 15_000);

  it("pairs a synthetic non-extractable profile and authorizes over the production HTTP wire", async () => {
    const runtime = createMeetingMcpRuntime({ actorId: "actor-profile-wire" });
    await runtime.start();
    close.push(() => runtime.close());
    const opened = await runtime.handleToolCall("meeting_open", { workspaceId: "workspace-profile-wire" });
    const fetchWithOrigin = (input: string, init: RequestInit) => {
      const headers = new Headers(init.headers); headers.set("Origin", "http://localhost:4173");
      return fetch(input, { ...init, headers });
    };
    const profileProvider = createMeetingProfileProvider({ store: createMemoryMeetingProfileStore() });
    const client = createMeetingBrowserClient({
      bootstrap: { bridgeOrigin: runtime.address.origin, locatorId: opened.structuredContent.locatorId,
        workspaceId: "workspace-profile-wire", pageInstanceId: "page-profile-wire", generationId: "generation-profile-wire" },
      fetch: fetchWithOrigin, now: Date.now, profileProvider,
      createGrantAttempt: () => ({ grantRequestId: "request-profile-wire", cancelCapability: "cancel-profile-wire" }),
    });
    close.push(() => client.dispose());
    expect(await profileProvider.loadProfile()).toBeNull();
    const adapter = await client.requestGrant({ ttlMs: 60_000 });
    expect(adapter?.identity).toMatchObject({ workspaceId: "workspace-profile-wire", meetingId: expect.any(String) });
    expect(await profileProvider.loadProfile()).toMatchObject({ stableWorkspaceId: "workspace-profile-wire",
      profileId: expect.any(String), profileFingerprint: expect.any(String) });
    adapter!.confirmLocalGrant!();
    await runtime.close();
    const restarted = createMeetingMcpRuntime({ actorId: "actor-profile-wire" });
    await restarted.start();
    close.push(() => restarted.close());
    const reopened = await restarted.handleToolCall("meeting_open", { workspaceId: "workspace-profile-wire" });
    const afterRestart = createMeetingBrowserClient({
      bootstrap: { bridgeOrigin: restarted.address.origin, locatorId: reopened.structuredContent.locatorId,
        workspaceId: "workspace-profile-wire", pageInstanceId: "page-profile-restart", generationId: "generation-profile-wire" },
      fetch: fetchWithOrigin, now: Date.now, profileProvider,
      createGrantAttempt: () => ({ grantRequestId: "request-profile-restart", cancelCapability: "cancel-profile-restart" }),
    });
    close.push(() => afterRestart.dispose());
    expect(await afterRestart.requestGrant({ ttlMs: 30_000 })).not.toBeNull();
  }, 15_000);
});
