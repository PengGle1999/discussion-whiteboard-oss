import { describe, expect, it, vi } from "vitest";
import {
  createMeetingBrowserClient,
  MeetingClientContractError,
  serializeMeetingChannelEnvelope,
  validateMeetingClientBootstrap,
} from "./meetingClient";
import type { MeetingReadHostEndpoint } from "./meetingReadHost";
import type { MeetingProfileIdentity, MeetingProfileProvider } from "./meetingProfile";
import type { MeetingReconnectIntentStore, MeetingResumeStore } from "./meetingResumeStore";
import { createMeetingAdditionFence } from "./meetingAdditionFence";

const expectContractError = (run: () => unknown, code: MeetingClientContractError["code"]) => {
  expect(run).toThrowError(MeetingClientContractError);
  try { run(); } catch (error) { expect(error).toMatchObject({ code }); }
};

describe("meeting browser wire serializer", () => {
  it("serializes only the four exact browser-to-broker envelopes", () => {
    const values = [
      { type: "poll", meetingId: "meeting-a", workspaceId: "workspace-a" },
      { type: "heartbeat", meetingId: "meeting-a", workspaceId: "workspace-a" },
      { type: "cancel-ack", meetingId: "meeting-a", workspaceId: "workspace-a", dispatchId: "dispatch-a" },
      {
        type: "result", meetingId: "meeting-a", workspaceId: "workspace-a", dispatchId: "dispatch-a",
        outcome: { kind: "success", text: "完成", structuredContent: { x: -1.25, zoom: 0.625 } },
      },
    ] as const;
    for (const value of values) {
      const encoded = serializeMeetingChannelEnvelope(value);
      expect(JSON.parse(encoded.body)).toEqual(value);
      expect(encoded.wireBytes).toBe(new TextEncoder().encode(encoded.body).byteLength);
    }
  });

  it("rejects extra keys, symbols, accessors, and proxies without invoking getters", () => {
    let getterCalls = 0;
    const accessor = Object.defineProperty({
      type: "poll", meetingId: "meeting-a", workspaceId: "workspace-a",
    }, "extra", { enumerable: true, get: () => { getterCalls += 1; return true; } });
    expectContractError(() => serializeMeetingChannelEnvelope(accessor), "invalid-envelope");
    expect(getterCalls).toBe(0);

    expectContractError(() => serializeMeetingChannelEnvelope({
      type: "poll", meetingId: "meeting-a", workspaceId: "workspace-a", extra: true,
    }), "invalid-envelope");
    expectContractError(() => serializeMeetingChannelEnvelope(Object.assign({
      type: "poll", meetingId: "meeting-a", workspaceId: "workspace-a",
    }, { [Symbol("authority")]: "forged" })), "invalid-envelope");
    expectContractError(() => serializeMeetingChannelEnvelope(new Proxy({}, {
      ownKeys() { throw new Error("hostile"); },
    })), "invalid-envelope");
  });

  it("enforces aggregate structured JSON and image wire limits before fetch", () => {
    expectContractError(() => serializeMeetingChannelEnvelope({
      type: "result", meetingId: "meeting-a", workspaceId: "workspace-a", dispatchId: "dispatch-a",
      outcome: { kind: "success", structuredContent: { a: "x".repeat(140_000), b: "y".repeat(140_000) } },
    }), "limit-exceeded");

    const oversizedImage = "iVBORw0KGgo" + "A".repeat(Math.ceil((4 * 1024 * 1024 + 1) / 3) * 4 - 11);
    expectContractError(() => serializeMeetingChannelEnvelope({
      type: "result", meetingId: "meeting-a", workspaceId: "workspace-a", dispatchId: "dispatch-a",
      outcome: { kind: "success", image: { mimeType: "image/png", base64: oversizedImage } },
    }), "limit-exceeded");
  });

  it("rejects a huge sparse array before iterating its declared length", () => {
    const sparse: unknown[] = [];
    sparse.length = 10_000_000;
    expectContractError(() => serializeMeetingChannelEnvelope({
      type: "result", meetingId: "meeting-a", workspaceId: "workspace-a", dispatchId: "dispatch-a",
      outcome: { kind: "success", structuredContent: sparse },
    }), "limit-exceeded");
  });

  it("does not traverse data after the aggregate byte budget is exhausted", () => {
    let getterCalls = 0;
    const late = Object.defineProperty({}, "secret", {
      enumerable: true,
      get: () => { getterCalls += 1; return "should-not-run"; },
    });
    expectContractError(() => serializeMeetingChannelEnvelope({
      type: "result", meetingId: "meeting-a", workspaceId: "workspace-a", dispatchId: "dispatch-a",
      outcome: { kind: "success", structuredContent: { first: "x".repeat(256 * 1024), late } },
    }), "limit-exceeded");
    expect(getterCalls).toBe(0);
  });
});

describe("meeting browser bootstrap", () => {
  const valid = {
    bridgeOrigin: "http://127.0.0.1:43123",
    locatorId: "locator-a",
    workspaceId: "workspace-a",
    pageInstanceId: "page-a",
    generationId: "generation-a",
  };

  it("accepts a secret-free exact loopback bootstrap", () => {
    expect(validateMeetingClientBootstrap(valid)).toEqual(valid);
    const reopen = { ...valid, locatorId: undefined, meetingId: "meeting-a" };
    delete (reopen as { locatorId?: string }).locatorId;
    expect(validateMeetingClientBootstrap(reopen)).toEqual(reopen);
  });

  it.each([
    { ...valid, bridgeOrigin: "https://127.0.0.1:43123" },
    { ...valid, bridgeOrigin: "http://localhost:43123" },
    { ...valid, bridgeOrigin: "http://127.0.0.1:43123/path" },
    { ...valid, bridgeOrigin: "http://127.0.0.1:43123/?ownerCredential=secret" },
    { ...valid, ownerCredential: "secret" },
    { ...valid, meetingId: "meeting-a" },
  ])("rejects bootstrap authority or a non-exact bridge origin", (value) => {
    expectContractError(() => validateMeetingClientBootstrap(value), "invalid-bootstrap");
  });
});

const jsonResponse = (value: unknown, init?: ResponseInit) => new Response(JSON.stringify(value), {
  status: 200,
  headers: { "Content-Type": "application/json" },
  ...init,
});

const deferred = <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const profileIdentity: MeetingProfileIdentity = Object.freeze({
  profileId: "profile-a", profileFingerprint: "fingerprint-a", stableWorkspaceId: "workspace-a",
  publicKeyJwk: Object.freeze({ kty: "EC", crv: "P-256", x: "x", y: "y", ext: true, key_ops: ["verify"] }),
});

const profileProvider: MeetingProfileProvider = Object.freeze({
  loadProfile: async () => profileIdentity,
  createProfileKey: async () => ({ publicKeyJwk: profileIdentity.publicKeyJwk }),
  persistProfile: async () => undefined,
  sign: async () => "signature-a",
});

const profileChallenge = (purpose: string, context: unknown, actorId = "actor-a", expiresAt = 2_000) => ({
  status: "challenge", purpose, challengeId: `challenge-${purpose}`, expiresAt, attemptsRemaining: 5,
  profileFingerprint: profileIdentity.profileFingerprint,
  signingPayload: JSON.stringify(["discussion-whiteboard-profile-proof-v1", purpose, `challenge-${purpose}`,
    "broker-a", "http://localhost:4173", actorId, "workspace-a", "page-a", "generation-a",
    profileIdentity.profileId, expiresAt, context]),
});

const resumeStoreFixture = (initial: ReturnType<MeetingResumeStore["read"]>): MeetingResumeStore & { value: typeof initial } => {
  const store = {
    value: initial,
    read: () => store.value,
    write: (value: NonNullable<typeof initial>) => { store.value = value; },
    clear: () => { store.value = null; },
  };
  return store;
};

const intentStoreFixture = (): MeetingReconnectIntentStore & { value: ReturnType<MeetingReconnectIntentStore["read"]> } => {
  const store: MeetingReconnectIntentStore & { value: ReturnType<MeetingReconnectIntentStore["read"]> } = {
    value: null as ReturnType<MeetingReconnectIntentStore["read"]>,
    read: ({ meetingId, workspaceId }) => store.value?.meetingId === meetingId && store.value.workspaceId === workspaceId ? store.value : null,
    readAll: ({ meetingId, workspaceId }) => store.value?.meetingId === meetingId && store.value.workspaceId === workspaceId ? [store.value] : [],
    write: (value: NonNullable<typeof store.value>) => { store.value = value; },
    clear: (expected) => {
      if (!store.value || store.value.meetingId !== expected.meetingId || store.value.workspaceId !== expected.workspaceId ||
          store.value.intent !== expected.intent || store.value.intentId !== expected.intentId) return false;
      store.value = null; return true;
    },
  };
  return store;
};

describe("meeting browser client lifecycle", () => {
  const bootstrap = {
    bridgeOrigin: "http://127.0.0.1:43123",
    locatorId: "locator-a",
    workspaceId: "workspace-a",
    pageInstanceId: "page-a",
    generationId: "generation-a",
  };

  it('requests review only under current read consent, blocks concurrent sends and sends no board content', async () => {
    let clock = 1_000;
    let finish!: (value: Response) => void;
    const calls: unknown[] = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/control/grant')) return jsonResponse({ status: 'challenge', meetingId: 'meeting-a', workspaceId: 'workspace-a', actorId: 'actor-a', grantExpiresAt: 9_000, challenge: 'challenge-a', challengeExpiresAt: 2_000, hostControlCapability: 'control-a' });
      if (url.endsWith('/attach')) return jsonResponse({ status: 'active', permission: 'active', meetingId: 'meeting-a', workspaceId: 'workspace-a', ownerCredential: 'owner-a', hostControlCapability: 'control-a', resumeTicket: 'resume-a', leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000, actorId: 'actor-a', grantExpiresAt: 9_000 });
      expect(url).toContain('/control/request-review');
      calls.push(JSON.parse(String(init.body)));
      return new Promise<Response>(resolve => { finish = resolve; });
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => clock, proofProvider: () => 'proof' });
    await expect(client.requestReview!()).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    await client.requestGrant({ ttlMs: 8_000 });
    const request = client.requestReview!();
    await expect(client.requestReview!()).rejects.toThrow();
    finish(jsonResponse({ status: 'accepted', continuation: 'queued' }));
    await request;
    expect(calls).toEqual([{ meetingId: 'meeting-a', hostControlCapability: 'control-a', revision: 1_000 }]);
    const second = client.requestReview!();
    finish(jsonResponse({ status: 'denied' }));
    await expect(second).rejects.toThrow();
    expect(calls).toHaveLength(2);
    clock = 9_000;
    await expect(client.requestReview!()).rejects.toThrow();
    expect(calls).toHaveLength(2);
    client.dispose();
  });

  it('notifies write-consent only after grant and never repeats unchanged toggles or retries a failed send', async () => {
    const calls: unknown[] = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/control/grant')) return jsonResponse({ status: 'challenge', meetingId: 'meeting-a', workspaceId: 'workspace-a', actorId: 'actor-a', grantExpiresAt: 9_000, challenge: 'challenge-a', challengeExpiresAt: 2_000, hostControlCapability: 'control-a' });
      if (url.endsWith('/attach')) return jsonResponse({ status: 'active', permission: 'active', meetingId: 'meeting-a', workspaceId: 'workspace-a', ownerCredential: 'owner-a', hostControlCapability: 'control-a', resumeTicket: 'resume-a', leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000, actorId: 'actor-a', grantExpiresAt: 9_000 });
      calls.push(JSON.parse(String(init.body)));
      return jsonResponse({ status: 'accepted', continuation: 'queued' });
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, proofProvider: () => 'proof' });
    await expect(client.notifyWriteConsent!('addition', true)).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    await client.requestGrant({ ttlMs: 8_000 });
    await client.notifyWriteConsent!('addition', true);
    await client.notifyWriteConsent!('addition', true);
    await client.notifyWriteConsent!('modification', true);
    await client.notifyWriteConsent!('addition', false);
    expect(calls).toEqual([
      { meetingId: 'meeting-a', hostControlCapability: 'control-a', permission: 'addition', enabled: true, revision: 1 },
      { meetingId: 'meeting-a', hostControlCapability: 'control-a', permission: 'modification', enabled: true, revision: 1 },
      { meetingId: 'meeting-a', hostControlCapability: 'control-a', permission: 'addition', enabled: false, revision: 2 },
    ]);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(client.notifyWriteConsent!('addition', true)).rejects.toThrow('offline');
    const count = fetchMock.mock.calls.length;
    await client.notifyWriteConsent!('addition', true);
    expect(fetchMock.mock.calls.length).toBe(count);
    client.dispose();
    await expect(client.notifyWriteConsent!('addition', false)).rejects.toThrow();
  });

  it("fails closed without an explicit proof provider and sends no request", async () => {
    const fetchMock = vi.fn();
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000 });
    await expect(client.requestGrant({ ttlMs: 10_000 })).resolves.toBeNull();
    expect(client.getState()).toMatchObject({ status: "needs-pairing", connection: "disconnected", error: "proof-unavailable" });
    expect(client.getAdapter()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["lock-busy", "storage-failed"])("does not send owner-changing requests when the fence is %s", async failure => {
    const storage = { getItem: () => null, setItem: () => { if (failure === "storage-failed") throw new Error("storage-failed"); } };
    const locks = { request: async (_name: string, _options: LockOptions, callback: (lock: Lock | null) => unknown) => callback(failure === "lock-busy" ? null : {} as Lock) } as Pick<LockManager, "request">;
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => jsonResponse({ status: "cancelled" }));
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, proofProvider: () => "proof",
      additionFence: createMeetingAdditionFence({ workspaceId: bootstrap.workspaceId, storage, locks }) });
    await expect(client.requestGrant({ ttlMs: 8_000 })).rejects.toThrow();
    expect(fetchMock.mock.calls.every(call => String(call[0]).endsWith("/cancel-grant"))).toBe(true);
    expect(client.getAdapter()).toBeNull();
    client.dispose();
  });

  it.each([true, false])("uses the shared owner fence for addition dispatches (fence=%s)", async withFence => {
    const entries = new Map<string, string>(); let sequence = 0;
    const storage = { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => { entries.set(key, value); } };
    const locks = { request: async (_name: string, _options: LockOptions, callback: (lock: Lock | null) => unknown) => callback({} as Lock) } as Pick<LockManager, "request">;
    const fence = () => createMeetingAdditionFence({ workspaceId: bootstrap.workspaceId, storage, locks, createToken: () => `token-${++sequence}` });
    const boardWork = deferred<void>(); let dispatched = false; let commitGuard: (() => boolean) | undefined;
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/control/grant")) return jsonResponse({ status: "challenge", meetingId: "meeting-a", workspaceId: "workspace-a", actorId: "actor-a", grantExpiresAt: 9_000, challenge: "challenge-a", challengeExpiresAt: 2_000, hostControlCapability: "control-a" });
      if (url.endsWith("/attach")) return jsonResponse({ status: "active", permission: "active", meetingId: "meeting-a", workspaceId: "workspace-a", ownerCredential: "owner-a", hostControlCapability: "control-a", resumeTicket: "resume-a", leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000, actorId: "actor-a", grantExpiresAt: 9_000 });
      const body = JSON.parse(String(init.body));
      if (body.type === "poll") {
        if (dispatched) return jsonResponse({ type: "idle", retryAfterMs: 250 });
        dispatched = true;
        return jsonResponse({ type: "dispatch", dispatch: { dispatchId: "dispatch-a", requestId: "request-a", toolName: "board_add", input: {}, deadline: 5_000, grantEpoch: 2, leaseEpoch: 3 } });
      }
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, proofProvider: () => "proof", ...(withFence ? { additionFence: fence() } : {}) });
    const adapter = (await client.requestGrant({ ttlMs: 8_000 }))!;
    adapter.requestGrant(); adapter.confirmLocalGrant!();
    adapter.connectHost!({ handleBoardRequest: async (request: { isCurrent?: () => boolean }) => { commitGuard = request.isCurrent; await boardWork.promise; } } as unknown as MeetingReadHostEndpoint);
    await vi.waitFor(() => expect(commitGuard).toBeTypeOf("function"));
    expect(commitGuard!()).toBe(withFence);
    if (withFence) {
      const nextPage = createMeetingBrowserClient({ bootstrap: { ...bootstrap, pageInstanceId: "page-b" }, fetch: fetchMock, now: () => 1_000, proofProvider: () => "proof", additionFence: fence() });
      const requestCount = fetchMock.mock.calls.length;
      await nextPage.requestGrant({ ttlMs: 8_000 });
      expect(commitGuard!()).toBe(false);
      expect(nextPage.getState()).toMatchObject({ status: "active", connection: "disconnected" });
      // Establishing read authority does not confirm a local grant or dispatch additions.
      expect(fetchMock.mock.calls.slice(requestCount).map(call => call[0])).toEqual([
        `${bootstrap.bridgeOrigin}/v1/meeting/control/grant`, `${bootstrap.bridgeOrigin}/v1/meeting/attach`,
      ]);
      nextPage.dispose();
    }
    client.dispose(); boardWork.resolve(); await flush();
  });

  it("resumes one matching stored grant without creating or extending a grant", async () => {
    const requests: Array<{ url: string; body: any }> = [];
    const store = resumeStoreFixture({ meetingId: "meeting-a", workspaceId: "workspace-a", resumeTicket: "resume-old",
      actorId: "actor-a", grantExpiresAt: 9_000 });
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)); requests.push({ url, body });
      if (url.endsWith("/profile/challenge")) return jsonResponse(profileChallenge("resume", { meetingId: "meeting-a" }));
      if (url.endsWith("/resume")) return jsonResponse({ status: "active", permission: "active", meetingId: "meeting-a", workspaceId: "workspace-a",
        ownerCredential: "owner-new", hostControlCapability: "control-new", resumeTicket: "resume-new",
        leaseEpoch: 4, grantEpoch: 3, nextHeartbeatInMs: 5_000, actorId: "actor-a", grantExpiresAt: 9_000 });
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, profileProvider,
      resumeStore: store, reconnectIntentStore: intentStoreFixture() });
    const adapter = await client.resumeStoredGrant!();
    expect(adapter?.identity).toEqual({ meetingId: "meeting-a", workspaceId: "workspace-a" });
    expect(store.value).toMatchObject({ resumeTicket: "resume-new", grantExpiresAt: 9_000 });
    expect(requests.map(({ url }) => url.split("/v1/meeting/")[1])).toEqual(["profile/challenge", "resume"]);
    expect(requests.some(({ url }) => url.endsWith("/control/grant"))).toBe(false);
  });

  it('refreshes an expired standby ticket on a user gesture without expiring the still-valid grant or polling', async () => {
    let current = 1_000; let resumes = 0; let reopens = 0;
    const store = resumeStoreFixture({ meetingId: 'meeting-a', workspaceId: 'workspace-a', resumeTicket: 'resume-old', actorId: 'actor-a', grantExpiresAt: 9_000 });
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith('/profile/challenge')) return jsonResponse(profileChallenge(body.purpose, body.context));
      if (url.endsWith('/resume')) { resumes++; if (resumes > 1) throw new Error('resume-expired'); return jsonResponse({ status: 'standby', standbyId: 'standby-a', standbyActivationTicket: 'activate-a', standbyExpiresAt: current + 200 }); }
      if (url.endsWith('/reopen')) { reopens++; expect(body.resumeTicket).toBeUndefined(); return jsonResponse({ status: 'standby', standbyId: 'standby-b', standbyActivationTicket: 'activate-b', standbyExpiresAt: current + 200 }); }
      throw new Error('unexpected-request');
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => current, profileProvider, resumeStore: store, reconnectIntentStore: intentStoreFixture() });
    await client.resumeStoredGrant!();
    current = 1_500;
    await client.activateStandby!();
    expect(client.getState().status).toBe('standby');
    expect(store.value?.grantExpiresAt).toBe(9_000);
    expect(resumes).toBe(1);
    expect(reopens).toBe(1);
    await flush();
    expect(resumes).toBe(1);
    expect(reopens).toBe(1);
    current = 9_001;
    await client.activateStandby!();
    expect(client.getState().status).toBe('expired');
    expect(store.value).toBeNull();
    client.dispose();
  });

  it.each(['success', 'network', 'extended-grant', 'wrong-actor'])("reopens expired standby with original authority preserved (%s)", async outcome => {
    let current = 1_000;
    const store = resumeStoreFixture({ meetingId: 'meeting-a', workspaceId: 'workspace-a', resumeTicket: 'resume-old', actorId: 'actor-a', grantExpiresAt: 9_000 });
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith('/profile/challenge')) return jsonResponse(profileChallenge(body.purpose, body.context));
      if (url.endsWith('/resume')) return jsonResponse({ status: 'standby', standbyId: 'standby-a', standbyActivationTicket: 'activate-a', standbyExpiresAt: 1_200 });
      if (url.endsWith('/reopen')) {
        expect(body).toMatchObject({ meetingId: 'meeting-a', workspaceId: 'workspace-a' });
        expect(body.resumeTicket).toBeUndefined();
        if (outcome === 'network') throw new Error('offline');
        return jsonResponse({ status: 'active', permission: 'active', meetingId: 'meeting-a', workspaceId: 'workspace-a',
          ownerCredential: 'owner-new', hostControlCapability: 'control-new', resumeTicket: 'resume-new',
          leaseEpoch: 4, grantEpoch: 3, nextHeartbeatInMs: 5_000,
          actorId: outcome === 'wrong-actor' ? 'actor-other' : 'actor-a', grantExpiresAt: outcome === 'extended-grant' ? 10_000 : 9_000 });
      }
      throw new Error('unexpected-request');
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => current, profileProvider,
      resumeStore: store, reconnectIntentStore: intentStoreFixture() });
    await client.resumeStoredGrant!(); current = 1_500;
    if (outcome === 'success') {
      expect((await client.activateStandby!())?.identity.meetingId).toBe('meeting-a');
      expect(store.value?.grantExpiresAt).toBe(9_000);
    } else {
      await expect(client.activateStandby!()).rejects.toThrow();
      expect(client.getState()).toMatchObject({ status: 'standby', remoteAckPending: false });
      expect(client.getAdapter()).toBeNull();
    }
    const count = fetchMock.mock.calls.length; await flush();
    expect(fetchMock.mock.calls).toHaveLength(count);
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/control/grant'))).toBe(false);
    client.dispose();
  });

  it("keeps a concurrent page in standby until one explicit activation and preserves paused permission", async () => {
    const requests: string[] = [];
    const store = resumeStoreFixture({ meetingId: "meeting-a", workspaceId: "workspace-a", resumeTicket: "resume-old",
      actorId: "actor-a", grantExpiresAt: 9_000 });
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)); requests.push(url);
      if (url.endsWith("/profile/challenge")) return jsonResponse(profileChallenge(body.purpose, body.context));
      if (url.endsWith("/resume")) return jsonResponse({ status: "standby", standbyId: "standby-a",
        standbyActivationTicket: "activate-a", standbyExpiresAt: 8_000 });
      if (url.endsWith("/activate-standby")) return jsonResponse({ status: "attached", permission: "paused",
        meetingId: "meeting-a", workspaceId: "workspace-a", ownerCredential: "owner-new",
        hostControlCapability: "control-new", resumeTicket: "resume-new", leaseEpoch: 4, grantEpoch: 3,
        nextHeartbeatInMs: 5_000, actorId: "actor-a", grantExpiresAt: 9_000 });
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, profileProvider,
      resumeStore: store, reconnectIntentStore: intentStoreFixture() });
    expect(await client.resumeStoredGrant!()).toBeNull();
    expect(client.getState()).toMatchObject({ status: "standby", connection: "disconnected", remoteAckPending: false });
    expect(requests.some((url) => url.endsWith("/channel"))).toBe(false);
    const first = client.activateStandby!();
    expect(await client.activateStandby!()).toBeNull();
    const adapter = await first;
    expect(adapter?.getState().permission).toBe("paused");
    expect(requests.filter((url) => url.endsWith("/activate-standby"))).toHaveLength(1);
  });

  it("blocks reopen after a lost revoke acknowledgement without storing control secrets", async () => {
    const intents = intentStoreFixture();
    const store = resumeStoreFixture({ meetingId: "meeting-a", workspaceId: "workspace-a", resumeTicket: "resume-old",
      actorId: "actor-a", grantExpiresAt: 9_000 });
    const firstFetch = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith("/profile/challenge")) return jsonResponse(profileChallenge(body.purpose, body.context));
      if (url.endsWith("/resume")) return jsonResponse({ status: "active", permission: "active", meetingId: "meeting-a",
        workspaceId: "workspace-a", ownerCredential: "owner-a", hostControlCapability: "control-a",
        resumeTicket: "resume-new", leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000,
        actorId: "actor-a", grantExpiresAt: 9_000 });
      if (url.endsWith("/control/revoke")) throw new Error("lost-response");
      throw new Error("unexpected-request");
    });
    const first = createMeetingBrowserClient({ bootstrap, fetch: firstFetch, now: () => 1_000,
      profileProvider, resumeStore: store, reconnectIntentStore: intents });
    const adapter = (await first.resumeStoredGrant!())!;
    await expect(adapter.requestRevoke()).rejects.toThrow("lost-response");
    expect(intents.value).toMatchObject({ meetingId: "meeting-a", workspaceId: "workspace-a", intent: "revoke" });

    const reopenFetch = vi.fn();
    const second = createMeetingBrowserClient({ bootstrap: { bridgeOrigin: bootstrap.bridgeOrigin, meetingId: "meeting-a",
      workspaceId: bootstrap.workspaceId, pageInstanceId: bootstrap.pageInstanceId, generationId: bootstrap.generationId },
      fetch: reopenFetch, now: () => 1_000, profileProvider, resumeStore: store, reconnectIntentStore: intents });
    await expect(second.resumeStoredGrant!()).resolves.toBeNull();
    expect(second.getState().status).toBe("revoked");
    expect(reopenFetch).not.toHaveBeenCalled();
  });

  it("creates an immutable adapter only from verified active authority and uses remaining broker TTL", async () => {
    let current = 1_000;
    const requests: Array<{ url: string; init: RequestInit; body: any }> = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      requests.push({ url, init, body });
      if (url.endsWith("/control/grant")) return jsonResponse({
        status: "challenge", meetingId: "meeting-a", workspaceId: "workspace-a", actorId: "actor-from-broker", grantExpiresAt: 9_000,
        challenge: "challenge-a", challengeExpiresAt: 2_000, hostControlCapability: "control-a",
      });
      if (url.endsWith("/attach")) return jsonResponse({
        status: "active", permission: "active", meetingId: "meeting-a", workspaceId: "workspace-a", ownerCredential: "owner-a",
        hostControlCapability: "control-rotated",
        resumeTicket: "resume-a", leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000,
        actorId: "actor-from-broker", grantExpiresAt: 9_000,
      });
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({
      bootstrap, fetch: fetchMock, now: () => current,
      proofProvider: ({ purpose }) => purpose === "grant" ? "grant-proof" : "attach-proof",
      createGrantAttempt: () => ({ grantRequestId: "request-a", cancelCapability: "cancel-a" }),
    });
    const adapter = await client.requestGrant({ ttlMs: 8_000 });
    expect(adapter?.identity).toEqual({ workspaceId: "workspace-a", meetingId: "meeting-a" });
    expect(client.getAdapter()).toBe(adapter);
    expect(requests).toHaveLength(2);
    expect(requests[0].body).toEqual({
      grantRequestId: "request-a", cancelCapability: "cancel-a",
      locatorId: "locator-a", workspaceId: "workspace-a", pageInstanceId: "page-a",
      generationId: "generation-a", ttlMs: 8_000, proof: "grant-proof", consent: { scope: "whole-board" },
    });
    expect(requests[1].body).toEqual({
      meetingId: "meeting-a", workspaceId: "workspace-a", pageInstanceId: "page-a",
      generationId: "generation-a", challenge: "challenge-a", proof: "attach-proof",
    });
    for (const request of requests) {
      expect(request.url).not.toContain("proof");
      expect(request.url).not.toContain("owner-a");
      expect(request.init.credentials).toBe("omit");
      expect(request.init.referrerPolicy).toBe("no-referrer");
    }
    current = 1_250;
    expect(adapter?.requestGrant()).toEqual({ actorId: "actor-from-broker", ttlMs: 7_750, expiresAt: 9_000 });
  });

  it("discards a late attach after dispose without publishing an adapter", async () => {
    const attach = deferred<Response>();
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/control/grant")) return jsonResponse({
        status: "challenge", meetingId: "meeting-a", workspaceId: "workspace-a", actorId: "actor-a", grantExpiresAt: 9_000,
        challenge: "challenge-a", challengeExpiresAt: 2_000, hostControlCapability: "control-a",
      });
      return attach.promise;
    });
    const client = createMeetingBrowserClient({
      bootstrap, fetch: fetchMock, now: () => 1_000, proofProvider: () => "fixture-proof",
    });
    const pending = client.requestGrant({ ttlMs: 8_000 });
    await flush();
    client.dispose();
    attach.resolve(jsonResponse({
      status: "active", permission: "active", meetingId: "meeting-a", workspaceId: "workspace-a", ownerCredential: "owner-a",
      hostControlCapability: "control-rotated",
      resumeTicket: "resume-a", leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000,
      actorId: "actor-a", grantExpiresAt: 9_000,
    }));
    await expect(pending).resolves.toBeNull();
    expect(client.getAdapter()).toBeNull();
  });

  it("rejects an oversized response from Content-Length before reading its body", async () => {
    let bodyReads = 0;
    const oversizedResponse = {
      ok: true,
      headers: new Headers({ "Content-Length": String(8 * 1024 * 1024 + 1) }),
      get body() { bodyReads += 1; throw new Error("body-must-not-be-read"); },
    } as unknown as Response;
    const fetchMock = vi.fn(async () => oversizedResponse);
    const client = createMeetingBrowserClient({
      bootstrap, fetch: fetchMock, now: () => 1_000, proofProvider: () => "fixture-proof",
    });
    await expect(client.requestGrant({ ttlMs: 8_000 })).rejects.toMatchObject({ code: "limit-exceeded" });
    expect(bodyReads).toBe(0);
    expect(client.getAdapter()).toBeNull();
  });

  it("waits for host settlement before acknowledging a heartbeat cancellation", async () => {
    const hostSettled = deferred<void>();
    const requests: Array<{ url: string; body: any }> = [];
    const scheduled: Array<{ callback: () => void; delay: number; cancelled: boolean }> = [];
    let pollCount = 0;
    let heartbeatCount = 0;
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      requests.push({ url, body });
      if (url.endsWith("/control/grant")) return jsonResponse({
        status: "challenge", meetingId: "meeting-a", workspaceId: "workspace-a", actorId: "actor-a", grantExpiresAt: 9_000,
        challenge: "challenge-a", challengeExpiresAt: 2_000, hostControlCapability: "control-a",
      });
      if (url.endsWith("/attach")) return jsonResponse({
        status: "active", permission: "active", meetingId: "meeting-a", workspaceId: "workspace-a", ownerCredential: "owner-a",
        hostControlCapability: "control-rotated",
        resumeTicket: "resume-a", leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000,
        actorId: "actor-a", grantExpiresAt: 9_000,
      });
      if (body.type === "poll") {
        pollCount += 1;
        return pollCount === 1 ? jsonResponse({ type: "dispatch", dispatch: {
          dispatchId: "dispatch-a", requestId: "request-a", toolName: "board_overview",
          input: { meetingId: "meeting-a" }, deadline: 5_000, grantEpoch: 2, leaseEpoch: 3,
        } }) : jsonResponse({ type: "idle", retryAfterMs: 25_000 });
      }
      if (body.type === "heartbeat") {
        heartbeatCount += 1;
        return heartbeatCount === 1 ? jsonResponse({
          type: "heartbeat-ack", status: "active", permission: "active", leaseEpoch: 3, nextHeartbeatInMs: 5_000,
          commands: [{ type: "cancel", dispatchId: "dispatch-a", reason: "cancelled" }],
        }) : jsonResponse({
          type: "heartbeat-ack", status: "attached", permission: "paused", leaseEpoch: 3, nextHeartbeatInMs: 5_000,
          commands: [],
        });
      }
      if (body.type === "cancel-ack") return jsonResponse({
        type: "cancel-acknowledged", dispatchId: "dispatch-a", status: "discarded", reason: "cancelled",
      });
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({
      bootstrap, fetch: fetchMock, now: () => 1_000, proofProvider: () => "fixture-proof",
      schedule: (callback, delay) => {
        const timer = { callback, delay, cancelled: false };
        scheduled.push(timer);
        return timer as any;
      },
      cancelSchedule: (handle) => { (handle as any).cancelled = true; },
    });
    const adapter = await client.requestGrant({ ttlMs: 8_000 });
    const host = { handleBoardRequest: async (_request: unknown, deliver: (value: unknown) => void) => {
      await hostSettled.promise;
      deliver({ status: "success", snapshotId: "snapshot-a", value: { ok: true } });
    } } as MeetingReadHostEndpoint;
    const disconnect = adapter!.connectHost!(host);
    await flush();
    expect(requests.filter((request) => request.body.type === "poll")).toHaveLength(0);
    adapter!.requestGrant();
    adapter!.confirmLocalGrant!();
    await flush();
    const heartbeatTimer = scheduled.find((timer) => !timer.cancelled && timer.delay === 5_000)!;
    expect(heartbeatTimer).toBeDefined();
    heartbeatTimer.cancelled = true; heartbeatTimer.callback();
    await flush();
    expect(client.getState()).toMatchObject({ status: "active", connection: "connected" });
    expect(requests.filter((request) => request.body.type === "cancel-ack")).toHaveLength(0);
    hostSettled.resolve();
    await flush();
    expect(requests.filter((request) => request.body.type === "cancel-ack")).toHaveLength(1);
    expect(requests.filter((request) => request.body.type === "result")).toHaveLength(0);
    const pausedHeartbeatTimer = scheduled.find((timer) => !timer.cancelled && timer.delay === 5_000)!;
    pausedHeartbeatTimer.cancelled = true; pausedHeartbeatTimer.callback();
    await vi.waitFor(() => expect(client.getState()).toMatchObject({
      status: "paused", connection: "connected", remoteAckPending: false,
    }));
    expect(scheduled.filter((timer) => !timer.cancelled && timer.delay === 25_000)).toHaveLength(0);
    expect(scheduled.filter((timer) => !timer.cancelled && timer.delay === 5_000)).toHaveLength(1);
    expect(heartbeatCount).toBe(2);
    disconnect();
  });

  it("keeps a late resume acknowledgement from overriding a later revoke", async () => {
    const resumeAck = deferred<Response>();
    const controlBodies: unknown[] = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/control/grant")) return jsonResponse({
        status: "challenge", meetingId: "meeting-a", workspaceId: "workspace-a", actorId: "actor-a", grantExpiresAt: 9_000,
        challenge: "challenge-a", challengeExpiresAt: 2_000, hostControlCapability: "control-a",
      });
      if (url.endsWith("/attach")) return jsonResponse({
        status: "active", permission: "active", meetingId: "meeting-a", workspaceId: "workspace-a", ownerCredential: "owner-a",
        hostControlCapability: "control-rotated",
        resumeTicket: "resume-a", leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000,
        actorId: "actor-a", grantExpiresAt: 9_000,
      });
      if (url.includes("/control/")) controlBodies.push(JSON.parse(String(init.body)));
      if (url.endsWith("/control/pause")) return jsonResponse({ status: "paused", grantEpoch: 3 });
      if (url.endsWith("/control/resume-grant")) return resumeAck.promise;
      if (url.endsWith("/control/revoke")) return jsonResponse({ status: "revoked", grantEpoch: 5 });
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({
      bootstrap, fetch: fetchMock, now: () => 1_000, proofProvider: () => "fixture-proof",
    });
    const adapter = (await client.requestGrant({ ttlMs: 8_000 }))!;
    await adapter.requestPause();
    expect(controlBodies[0]).toEqual({ meetingId: "meeting-a", hostControlCapability: "control-rotated" });
    const resume = adapter.requestResume();
    await flush();
    await adapter.requestRevoke();
    expect(client.getState()).toMatchObject({ status: "revoked", connection: "disconnected", remoteAckPending: false });
    expect(client.getAdapter()).toBeNull();
    resumeAck.resolve(jsonResponse({ status: "active", grantEpoch: 4 }));
    await expect(resume).resolves.toBeUndefined();
    expect(client.getState().status).toBe("revoked");
    expect(client.getAdapter()).toBeNull();
  });

  it("does not dispatch an old poll response after local pause", async () => {
    const oldPoll = deferred<Response>();
    let hostCalls = 0;
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/control/grant")) return jsonResponse({
        status: "challenge", meetingId: "meeting-a", workspaceId: "workspace-a", actorId: "actor-a", grantExpiresAt: 9_000,
        challenge: "challenge-a", challengeExpiresAt: 2_000, hostControlCapability: "control-a",
      });
      if (url.endsWith("/attach")) return jsonResponse({
        status: "active", permission: "active", meetingId: "meeting-a", workspaceId: "workspace-a", ownerCredential: "owner-a",
        hostControlCapability: "control-rotated",
        resumeTicket: "resume-a", leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000,
        actorId: "actor-a", grantExpiresAt: 9_000,
      });
      if (url.endsWith("/control/pause")) return jsonResponse({ status: "paused", grantEpoch: 3 });
      const body = JSON.parse(String(init.body));
      if (body.type === "poll") return oldPoll.promise;
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({
      bootstrap, fetch: fetchMock, now: () => 1_000, proofProvider: () => "fixture-proof",
    });
    const adapter = (await client.requestGrant({ ttlMs: 8_000 }))!;
    adapter.requestGrant(); adapter.confirmLocalGrant!();
    adapter.connectHost!({ handleBoardRequest: async () => { hostCalls += 1; } } as unknown as MeetingReadHostEndpoint);
    await flush();
    await adapter.requestPause();
    oldPoll.resolve(jsonResponse({ type: "dispatch", dispatch: {
      dispatchId: "dispatch-old", requestId: "request-old", toolName: "board_overview",
      input: { meetingId: "meeting-a" }, deadline: 5_000, grantEpoch: 2, leaseEpoch: 3,
    } }));
    await flush();
    expect(hostCalls).toBe(0);
    expect(client.getState().status).toBe("paused");
  });

  it("marks the channel disconnected when a heartbeat exceeds the 15 second watchdog", async () => {
    let current = 1_000;
    const scheduled: Array<{ callback: () => void; delay: number; cancelled: boolean }> = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/control/grant")) return jsonResponse({
        status: "challenge", meetingId: "meeting-a", workspaceId: "workspace-a", actorId: "actor-a", grantExpiresAt: 30_000,
        challenge: "challenge-a", challengeExpiresAt: 2_000, hostControlCapability: "control-a",
      });
      if (url.endsWith("/attach")) return jsonResponse({
        status: "active", permission: "active", meetingId: "meeting-a", workspaceId: "workspace-a", ownerCredential: "owner-a",
        hostControlCapability: "control-rotated",
        resumeTicket: "resume-a", leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000,
        actorId: "actor-a", grantExpiresAt: 30_000,
      });
      const body = JSON.parse(String(init.body));
      if (body.type === "poll") return jsonResponse({ type: "idle", retryAfterMs: 25_000 });
      if (body.type === "heartbeat") return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
      });
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({
      bootstrap, fetch: fetchMock, now: () => current, proofProvider: () => "fixture-proof",
      schedule: (callback, delay) => { const timer = { callback, delay, cancelled: false }; scheduled.push(timer); return timer as any; },
      cancelSchedule: (handle) => { (handle as any).cancelled = true; },
    });
    const adapter = (await client.requestGrant({ ttlMs: 29_000 }))!;
    adapter.requestGrant(); adapter.confirmLocalGrant!();
    adapter.connectHost!({ handleBoardRequest: async () => {} } as unknown as MeetingReadHostEndpoint);
    await flush();
    current = 6_000;
    scheduled.find((timer) => !timer.cancelled && timer.delay === 5_000)!.callback();
    await flush();
    scheduled.find((timer) => !timer.cancelled && timer.delay === 10_000)!.callback();
    await flush();
    expect(client.getState()).toMatchObject({ status: "disconnected", connection: "disconnected" });
  });

  it("keeps a paused adapter paused across host remount and starts no new poll", async () => {
    let polls = 0;
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/control/grant")) return jsonResponse({
        status: "challenge", meetingId: "meeting-a", workspaceId: "workspace-a", actorId: "actor-a", grantExpiresAt: 9_000,
        challenge: "challenge-a", challengeExpiresAt: 2_000, hostControlCapability: "control-a",
      });
      if (url.endsWith("/attach")) return jsonResponse({
        status: "active", permission: "active", meetingId: "meeting-a", workspaceId: "workspace-a", ownerCredential: "owner-a",
        hostControlCapability: "control-rotated",
        resumeTicket: "resume-a", leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000,
        actorId: "actor-a", grantExpiresAt: 9_000,
      });
      if (url.endsWith("/control/pause")) return jsonResponse({ status: "paused", grantEpoch: 3 });
      const body = JSON.parse(String(init.body));
      if (body.type === "poll") { polls += 1; return jsonResponse({ type: "idle", retryAfterMs: 25_000 }); }
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, proofProvider: () => "fixture-proof" });
    const adapter = (await client.requestGrant({ ttlMs: 8_000 }))!;
    adapter.requestGrant(); adapter.confirmLocalGrant!();
    const firstDisconnect = adapter.connectHost!({ handleBoardRequest: async () => {} } as unknown as MeetingReadHostEndpoint);
    await flush();
    expect(polls).toBe(1);
    await adapter.requestPause();
    firstDisconnect();
    const secondDisconnect = adapter.connectHost!({ handleBoardRequest: async () => {} } as unknown as MeetingReadHostEndpoint);
    await flush();
    expect(client.getState().status).toBe("paused");
    expect(polls).toBe(1);
    secondDisconnect();
  });

  it("invalidates the old adapter and permits a fresh explicit grant after expiry", async () => {
    let current = 1_000;
    let grants = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/control/grant")) {
        grants += 1;
        return jsonResponse({ status: "challenge", meetingId: `meeting-${grants}`, workspaceId: "workspace-a", actorId: "actor-a",
          grantExpiresAt: grants === 1 ? 2_000 : 10_000, challenge: `challenge-${grants}`, challengeExpiresAt: current + 500,
          hostControlCapability: `control-${grants}` });
      }
      if (url.endsWith("/attach")) return jsonResponse({
        status: "active", permission: "active", meetingId: `meeting-${grants}`, workspaceId: "workspace-a", ownerCredential: `owner-${grants}`,
        hostControlCapability: `control-rotated-${grants}`,
        resumeTicket: `resume-${grants}`, leaseEpoch: grants, grantEpoch: grants, nextHeartbeatInMs: 500,
        actorId: "actor-a", grantExpiresAt: grants === 1 ? 2_000 : 10_000,
      });
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => current, proofProvider: () => "fixture-proof" });
    const oldAdapter = (await client.requestGrant({ ttlMs: 1_000 }))!;
    current = 2_000;
    const newAdapter = (await client.requestGrant({ ttlMs: 8_000 }))!;
    expect(newAdapter.identity.meetingId).toBe("meeting-2");
    expect(() => oldAdapter.connectHost!({} as MeetingReadHostEndpoint)).toThrow("meeting-client-inactive");
    expect(client.getAdapter()).toBe(newAdapter);
  });

  it("does not post a grant after disposal while proof generation is pending", async () => {
    const proof = deferred<string>();
    const fetchMock = vi.fn();
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, proofProvider: () => proof.promise });
    const pending = client.requestGrant({ ttlMs: 8_000 });
    client.dispose();
    proof.resolve("late-proof");
    await expect(pending).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(client.getAdapter()).toBeNull();
  });

  it("cancels a grant attempt while attach is pending with its browser-held cancellation capability", async () => {
    const attach = deferred<Response>();
    const requests: Array<{ url: string; body: any }> = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      requests.push({ url, body });
      if (url.endsWith("/control/grant")) return jsonResponse({
        status: "challenge", meetingId: "meeting-a", workspaceId: "workspace-a", actorId: "actor-a", grantExpiresAt: 9_000,
        challenge: "challenge-a", challengeExpiresAt: 2_000, hostControlCapability: "control-a",
      });
      if (url.endsWith("/attach")) return attach.promise;
      if (url.endsWith("/control/cancel-grant")) return jsonResponse({ status: "cancelled" });
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000,
      proofProvider: () => "fixture-proof",
      createGrantAttempt: () => ({ grantRequestId: "request-a", cancelCapability: "cancel-a" }) });
    const pending = client.requestGrant({ ttlMs: 8_000 });
    await vi.waitFor(() => expect(requests.some((request) => request.url.endsWith("/attach"))).toBe(true));
    await client.cancelPendingGrant!();
    expect(requests.at(-1)).toEqual({ url: "http://127.0.0.1:43123/v1/meeting/control/cancel-grant",
      body: { grantRequestId: "request-a", cancelCapability: "cancel-a", locatorId: "locator-a",
        workspaceId: "workspace-a", pageInstanceId: "page-a", generationId: "generation-a" } });
    attach.resolve(jsonResponse({
      status: "active", permission: "active", meetingId: "meeting-a", workspaceId: "workspace-a", ownerCredential: "owner-a",
      hostControlCapability: "control-rotated", resumeTicket: "resume-a", leaseEpoch: 3, grantEpoch: 2,
      nextHeartbeatInMs: 5_000, actorId: "actor-a", grantExpiresAt: 9_000,
    }));
    await expect(pending).resolves.toBeNull();
    expect(client.getState()).toMatchObject({ status: "awaiting-consent", connection: "disconnected", remoteAckPending: false });
    expect(client.getAdapter()).toBeNull();
  });

  it("keeps one grant in flight and cancels it even when the grant response is lost", async () => {
    const grant = deferred<Response>();
    const requests: Array<{ url: string; init: RequestInit; body: any }> = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      requests.push({ url, init, body });
      if (url.endsWith("/control/grant")) return grant.promise;
      if (url.endsWith("/control/cancel-grant")) return jsonResponse({ status: "cancelled" });
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000,
      proofProvider: () => "fixture-proof",
      createGrantAttempt: () => ({ grantRequestId: "request-a", cancelCapability: "cancel-a" }) });
    const pending = client.requestGrant({ ttlMs: 8_000 });
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    await expect(client.requestGrant({ ttlMs: 8_000 })).resolves.toBeNull();
    await client.cancelPendingGrant!();
    expect(requests[0].body).toMatchObject({ grantRequestId: "request-a", cancelCapability: "cancel-a" });
    expect(requests[1].body).toEqual({ grantRequestId: "request-a", cancelCapability: "cancel-a",
      locatorId: "locator-a", workspaceId: "workspace-a", pageInstanceId: "page-a", generationId: "generation-a" });
    expect(requests.every(({ init }) => init.redirect === "error")).toBe(true);
    grant.resolve(jsonResponse({ status: "denied", reason: "grant-cancelled" }));
    await expect(pending).resolves.toBeNull();
    expect(client.getAdapter()).toBeNull();
  });

  it("retains a failed cancellation for retry and blocks a replacement grant", async () => {
    const grant = deferred<Response>();
    const cancelBodies: any[] = [];
    let cancelCount = 0;
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/control/grant")) return grant.promise;
      if (url.endsWith("/control/cancel-grant")) {
        cancelBodies.push(JSON.parse(String(init.body)));
        cancelCount += 1;
        if (cancelCount === 1) throw new Error("offline");
        return jsonResponse({ status: "cancelled" });
      }
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000,
      proofProvider: () => "fixture-proof",
      createGrantAttempt: () => ({ grantRequestId: "request-a", cancelCapability: "cancel-a" }) });
    const pending = client.requestGrant({ ttlMs: 8_000 });
    await flush();
    await expect(client.cancelPendingGrant!()).rejects.toThrow("offline");
    expect(client.getState()).toMatchObject({ status: "error", remoteAckPending: true, error: "grant-cancel-ack-failed" });
    await expect(client.requestGrant({ ttlMs: 8_000 })).resolves.toBeNull();
    await client.cancelPendingGrant!();
    expect(cancelBodies).toHaveLength(2);
    expect(cancelBodies[1]).toEqual(cancelBodies[0]);
    grant.resolve(jsonResponse({ status: "denied", reason: "grant-cancelled" }));
    await expect(pending).resolves.toBeNull();
  });

  it("shares one remote cancellation acknowledgement across concurrent cancel requests", async () => {
    const grant = deferred<Response>();
    const cancel = deferred<Response>();
    let cancelPosts = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/control/grant")) return grant.promise;
      if (url.endsWith("/control/cancel-grant")) { cancelPosts += 1; return cancel.promise; }
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000,
      proofProvider: () => "fixture-proof",
      createGrantAttempt: () => ({ grantRequestId: "request-a", cancelCapability: "cancel-a" }) });
    const pending = client.requestGrant({ ttlMs: 8_000 });
    await flush();
    const first = client.cancelPendingGrant!();
    const second = client.cancelPendingGrant!();
    await flush();
    expect(cancelPosts).toBe(1);
    cancel.resolve(jsonResponse({ status: "cancelled" }));
    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
    grant.resolve(jsonResponse({ status: "denied", reason: "grant-cancelled" }));
    await expect(pending).resolves.toBeNull();
    expect(client.getState()).toMatchObject({ status: "awaiting-consent", remoteAckPending: false });
  });

  it.each(["proof", "post"] as const)("cancels an unused remote grant after attach %s failure", async (failure) => {
    const requests: Array<{ url: string; body: any }> = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      requests.push({ url, body });
      if (url.endsWith("/control/grant")) return jsonResponse({
        status: "challenge", meetingId: "meeting-a", workspaceId: "workspace-a", actorId: "actor-a", grantExpiresAt: 9_000,
        challenge: "challenge-a", challengeExpiresAt: 2_000, hostControlCapability: "control-a",
      });
      if (url.endsWith("/attach")) throw new Error("attach-offline");
      if (url.endsWith("/control/cancel-grant")) return jsonResponse({ status: "cancelled" });
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000,
      proofProvider: ({ purpose }) => {
        if (failure === "proof" && purpose === "attach") throw new Error("attach-proof-failed");
        return "fixture-proof";
      },
      createGrantAttempt: () => ({ grantRequestId: `request-${failure}`, cancelCapability: `cancel-${failure}` }) });
    await expect(client.requestGrant({ ttlMs: 8_000 })).rejects.toThrow(failure === "proof" ? "attach-proof-failed" : "attach-offline");
    expect(requests.at(-1)).toEqual({ url: "http://127.0.0.1:43123/v1/meeting/control/cancel-grant",
      body: { grantRequestId: `request-${failure}`, cancelCapability: `cancel-${failure}`, locatorId: "locator-a",
        workspaceId: "workspace-a", pageInstanceId: "page-a", generationId: "generation-a" } });
    expect(client.getState()).toMatchObject({ status: "error", remoteAckPending: false });
  });

  it("fails closed before resume when reconnect intent storage is unavailable", async () => {
    const store = resumeStoreFixture({ meetingId: "meeting-a", workspaceId: "workspace-a", resumeTicket: "resume-old",
      actorId: "actor-a", grantExpiresAt: 9_000 });
    const fetchMock = vi.fn();
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, profileProvider, resumeStore: store });

    await expect(client.resumeStoredGrant!()).resolves.toBeNull();
    expect(client.getState()).toMatchObject({ status: "error", error: "meeting-reconnect-intent-unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stops locally and sends no pause control when the stop intent cannot be persisted", async () => {
    const store = resumeStoreFixture({ meetingId: "meeting-a", workspaceId: "workspace-a", resumeTicket: "resume-old",
      actorId: "actor-a", grantExpiresAt: 9_000 });
    const intentStore: MeetingReconnectIntentStore = {
      read: () => null,
      readAll: () => [],
      write: () => { throw new Error("quota-exceeded"); },
      clear: () => false,
    };
    const requests: string[] = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)); requests.push(url);
      if (url.endsWith("/profile/challenge")) return jsonResponse(profileChallenge(body.purpose, body.context));
      if (url.endsWith("/resume")) return jsonResponse({ status: "active", permission: "active", meetingId: "meeting-a",
        workspaceId: "workspace-a", ownerCredential: "owner-a", hostControlCapability: "control-a", resumeTicket: "resume-new",
        leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000, actorId: "actor-a", grantExpiresAt: 9_000 });
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, profileProvider,
      resumeStore: store, reconnectIntentStore: intentStore });
    const adapter = (await client.resumeStoredGrant!())!;

    await expect(adapter.requestPause()).rejects.toThrow("quota-exceeded");
    expect(client.getState()).toMatchObject({ status: "paused", connection: "disconnected", remoteAckPending: true,
      error: "pause-intent-storage-failed" });
    expect(requests.some((url) => url.endsWith("/control/pause"))).toBe(false);
  });

  it("does not let a late pause acknowledgement clear a newer revoke intent", async () => {
    const pauseAck = deferred<Response>();
    const revokeAck = deferred<Response>();
    const intents = intentStoreFixture();
    const store = resumeStoreFixture({ meetingId: "meeting-a", workspaceId: "workspace-a", resumeTicket: "resume-old",
      actorId: "actor-a", grantExpiresAt: 9_000 });
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith("/profile/challenge")) return jsonResponse(profileChallenge(body.purpose, body.context));
      if (url.endsWith("/resume")) return jsonResponse({ status: "active", permission: "active", meetingId: "meeting-a",
        workspaceId: "workspace-a", ownerCredential: "owner-a", hostControlCapability: "control-a", resumeTicket: "resume-new",
        leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000, actorId: "actor-a", grantExpiresAt: 9_000 });
      if (url.endsWith("/control/pause")) return pauseAck.promise;
      if (url.endsWith("/control/revoke")) return revokeAck.promise;
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, profileProvider,
      resumeStore: store, reconnectIntentStore: intents });
    const adapter = (await client.resumeStoredGrant!())!;

    const pause = adapter.requestPause();
    await vi.waitFor(() => expect(intents.value?.intent).toBe("pause"));
    const revoke = adapter.requestRevoke();
    await vi.waitFor(() => expect(intents.value?.intent).toBe("revoke"));
    pauseAck.resolve(jsonResponse({ status: "paused", grantEpoch: 3 }));
    await expect(pause).resolves.toBeUndefined();
    expect(intents.value).toMatchObject({ meetingId: "meeting-a", workspaceId: "workspace-a", intent: "revoke" });
    revokeAck.resolve(jsonResponse({ status: "revoked", grantEpoch: 4 }));
    await expect(revoke).resolves.toBeUndefined();
    expect(intents.value?.intent).toBe("revoke");
  });

  it("does not let an old resume acknowledgement clear a newer pause intent from another page", async () => {
    const resumeAck = deferred<Response>();
    const intents = intentStoreFixture();
    intents.value = { meetingId: "meeting-a", workspaceId: "workspace-a", intent: "pause", intentId: "pause-old" };
    const store = resumeStoreFixture({ meetingId: "meeting-a", workspaceId: "workspace-a", resumeTicket: "resume-old",
      actorId: "actor-a", grantExpiresAt: 9_000 });
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith("/profile/challenge")) return jsonResponse(profileChallenge(body.purpose, body.context));
      if (url.endsWith("/resume")) return jsonResponse({ status: "attached", permission: "paused", meetingId: "meeting-a",
        workspaceId: "workspace-a", ownerCredential: "owner-a", hostControlCapability: "control-a", resumeTicket: "resume-new",
        leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000, actorId: "actor-a", grantExpiresAt: 9_000 });
      if (url.endsWith("/control/resume-grant")) return resumeAck.promise;
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, profileProvider,
      resumeStore: store, reconnectIntentStore: intents });
    const adapter = (await client.resumeStoredGrant!())!;

    const resume = adapter.requestResume();
    await flush();
    intents.value = { meetingId: "meeting-a", workspaceId: "workspace-a", intent: "pause", intentId: "pause-new" };
    resumeAck.resolve(jsonResponse({ status: "active", grantEpoch: 3 }));
    await expect(resume).resolves.toBeUndefined();
    expect(intents.value).toEqual({ meetingId: "meeting-a", workspaceId: "workspace-a", intent: "pause", intentId: "pause-new" });
  });

  it("reattaches a paused meeting with heartbeat only and never starts a board poll", async () => {
    const scheduled: Array<{ callback: () => void; delay: number; cancelled: boolean }> = [];
    const intents = intentStoreFixture();
    const store = resumeStoreFixture({ meetingId: "meeting-a", workspaceId: "workspace-a", resumeTicket: "resume-old",
      actorId: "actor-a", grantExpiresAt: 9_000 });
    let heartbeatPosts = 0;
    let pollPosts = 0;
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith("/profile/challenge")) return jsonResponse(profileChallenge(body.purpose, body.context));
      if (url.endsWith("/resume") || url.endsWith("/reattach")) return jsonResponse({ status: "attached", permission: "paused",
        meetingId: "meeting-a", workspaceId: "workspace-a", ownerCredential: "owner-a", hostControlCapability: "control-a",
        resumeTicket: url.endsWith("/resume") ? "resume-new" : "resume-reattached", leaseEpoch: 3, grantEpoch: 2,
        nextHeartbeatInMs: 5_000, actorId: "actor-a", grantExpiresAt: 9_000 });
      if (url.endsWith("/channel") && body.type === "heartbeat") {
        heartbeatPosts += 1;
        if (heartbeatPosts === 1) throw new Error("offline");
        return jsonResponse({ type: "heartbeat-ack", status: "attached", permission: "paused", leaseEpoch: 3,
          nextHeartbeatInMs: 5_000, commands: [] });
      }
      if (url.endsWith("/channel") && body.type === "poll") { pollPosts += 1; throw new Error("unexpected-poll"); }
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, profileProvider,
      resumeStore: store, reconnectIntentStore: intents,
      schedule: (callback, delay) => { const timer = { callback, delay, cancelled: false }; scheduled.push(timer); return timer as any; },
      cancelSchedule: (handle) => { (handle as any).cancelled = true; } });
    const adapter = (await client.resumeStoredGrant!())!;
    adapter.requestGrant(); adapter.confirmLocalGrant!();
    adapter.connectHost!({ handleBoardRequest: async () => {}, invalidateForReconnect: () => undefined } as unknown as MeetingReadHostEndpoint);

    scheduled.find((timer) => !timer.cancelled && timer.delay === 5_000)!.callback();
    await flush();
    expect(client.getState()).toMatchObject({ status: "paused", connection: "disconnected" });
    scheduled.find((timer) => !timer.cancelled && timer.delay === 1_000)!.callback();
    await vi.waitFor(() => expect(client.getState()).toMatchObject({ status: "paused", connection: "connected", remoteAckPending: false }));
    expect(pollPosts).toBe(0);
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/reattach"))).toBe(true);
  });

  it("recomputes the reconnect HTTP timeout after slow profile loading and aborts at the absolute deadline", async () => {
    let current = 1_000;
    let profileLoads = 0;
    const lateProfile = deferred<MeetingProfileIdentity | null>();
    const hangingProvider: MeetingProfileProvider = Object.freeze({
      ...profileProvider,
      loadProfile: async () => {
        profileLoads += 1;
        return profileLoads === 1 ? profileIdentity : lateProfile.promise;
      },
    });
    const scheduled: Array<{ callback: () => void; delay: number; cancelled: boolean }> = [];
    const store = resumeStoreFixture({ meetingId: "meeting-a", workspaceId: "workspace-a", resumeTicket: "resume-old",
      actorId: "actor-a", grantExpiresAt: 70_000 });
    let profileChallenges = 0;
    let reattachPosts = 0;
    let challengeSignal: AbortSignal | undefined;
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith("/profile/challenge")) {
        profileChallenges += 1;
        if (profileChallenges === 2) return new Promise<Response>((_resolve, reject) => {
          challengeSignal = init.signal ?? undefined;
          challengeSignal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
        });
        return jsonResponse(profileChallenge(body.purpose, body.context, "actor-a", current + 1_000));
      }
      if (url.endsWith("/resume")) return jsonResponse({ status: "active", permission: "active", meetingId: "meeting-a",
        workspaceId: "workspace-a", ownerCredential: "owner-a", hostControlCapability: "control-a", resumeTicket: "resume-new",
        leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000, actorId: "actor-a", grantExpiresAt: 70_000 });
      if (url.endsWith("/reattach")) { reattachPosts += 1; throw new Error("late-reattach"); }
      if (url.endsWith("/channel")) throw new Error("offline");
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => current, profileProvider: hangingProvider,
      resumeStore: store, reconnectIntentStore: intentStoreFixture(),
      schedule: (callback, delay) => { const timer = { callback, delay, cancelled: false }; scheduled.push(timer); return timer as any; },
      cancelSchedule: (handle) => { (handle as any).cancelled = true; } });
    const adapter = (await client.resumeStoredGrant!())!;
    adapter.requestGrant(); adapter.confirmLocalGrant!();
    adapter.connectHost!({ handleBoardRequest: async () => {}, invalidateForReconnect: () => undefined } as unknown as MeetingReadHostEndpoint);
    await flush();
    expect(client.getState().status).toBe("disconnected");

    current = 2_000;
    scheduled.find((timer) => !timer.cancelled && timer.delay === 1_000)!.callback();
    await flush();
    current = 60_000;
    lateProfile.resolve(profileIdentity);
    await vi.waitFor(() => expect(profileChallenges).toBe(2));
    const deadlineTimers = scheduled.filter((timer) => !timer.cancelled && timer.delay === 1_000);
    current = 61_000;
    deadlineTimers.at(-1)!.callback();
    await flush();
    expect(challengeSignal?.aborted).toBe(true);
    expect(profileChallenges).toBe(2);
    expect(reattachPosts).toBe(0);
    expect(client.getState()).toMatchObject({ status: "disconnected", connection: "disconnected" });
  });

  it("rejects a resume response when another page revokes during the request", async () => {
    const response = deferred<Response>();
    const intents = intentStoreFixture();
    const store = resumeStoreFixture({ meetingId: "meeting-a", workspaceId: "workspace-a", resumeTicket: "resume-old",
      actorId: "actor-a", grantExpiresAt: 9_000 });
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith("/profile/challenge")) return jsonResponse(profileChallenge(body.purpose, body.context));
      if (url.endsWith("/resume")) return response.promise;
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000, profileProvider,
      resumeStore: store, reconnectIntentStore: intents });
    const pending = client.resumeStoredGrant!();
    await flush();
    intents.value = { meetingId: "meeting-a", workspaceId: "workspace-a", intent: "revoke", intentId: "revoke-new" };
    response.resolve(jsonResponse({ status: "active", permission: "active", meetingId: "meeting-a", workspaceId: "workspace-a",
      ownerCredential: "owner-a", hostControlCapability: "control-a", resumeTicket: "resume-new", leaseEpoch: 3, grantEpoch: 2,
      nextHeartbeatInMs: 5_000, actorId: "actor-a", grantExpiresAt: 9_000 }));
    await expect(pending).resolves.toBeNull();
    expect(client.getState()).toMatchObject({ status: "revoked", connection: "disconnected" });
    expect(client.getAdapter()).toBeNull();
  });

  it("does not read or return a dispatch after another page records revoke", async () => {
    const boardRead = deferred<void>();
    const intents = intentStoreFixture();
    const resultBodies: any[] = [];
    let dispatched = false;
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/control/grant")) return jsonResponse({ status: "challenge", meetingId: "meeting-a",
        workspaceId: "workspace-a", actorId: "actor-a", grantExpiresAt: 9_000, challenge: "challenge-a",
        challengeExpiresAt: 2_000, hostControlCapability: "control-a" });
      if (url.endsWith("/attach")) return jsonResponse({ status: "active", permission: "active", meetingId: "meeting-a",
        workspaceId: "workspace-a", ownerCredential: "owner-a", hostControlCapability: "control-a", resumeTicket: "resume-a",
        leaseEpoch: 3, grantEpoch: 2, nextHeartbeatInMs: 5_000, actorId: "actor-a", grantExpiresAt: 9_000 });
      const body = JSON.parse(String(init.body));
      if (body.type === "poll") {
        if (dispatched) return jsonResponse({type:'idle',retryAfterMs:250});
        dispatched = true;
        return jsonResponse({ type: "dispatch", dispatch: { dispatchId: "dispatch-a", requestId: "request-a",
          toolName: "board_overview", input: { meetingId: "meeting-a" }, deadline: 5_000, grantEpoch: 2, leaseEpoch: 3 } });
      }
      if (body.type === 'heartbeat') return jsonResponse({type:'heartbeat-ack',status:'active',permission:'active',leaseEpoch:3,nextHeartbeatInMs:5000,commands:[]});
      if (body.type === "result") { resultBodies.push(body); return jsonResponse({ type: "result-ack", dispatchId: body.dispatchId, status: "deliver" }); }
      if (body.type === "cancel-ack") return jsonResponse({ type: "cancel-ack", dispatchId: body.dispatchId, status: "accepted" });
      throw new Error("unexpected-request");
    });
    const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1_000,
      proofProvider: () => "fixture-proof", reconnectIntentStore: intents });
    const adapter = (await client.requestGrant({ ttlMs: 8_000 }))!;
    adapter.requestGrant(); adapter.confirmLocalGrant!();
    let commitGuard: (() => boolean) | undefined;
    const endpoint = { handleBoardRequest: async (request: {isCurrent?: () => boolean}, deliver: (value: never) => void) => {
      commitGuard = request.isCurrent;
      await boardRead.promise; deliver({ items: [] } as never);
    } } as unknown as MeetingReadHostEndpoint;
    adapter.connectHost!(endpoint);
    await vi.waitFor(() => expect(commitGuard?.()).toBe(true));
    intents.value = { meetingId: "meeting-a", workspaceId: "workspace-a", intent: "revoke", intentId: "revoke-other" };
    expect(commitGuard?.()).toBe(false);
    boardRead.resolve();
    await flush(); await flush();
    expect(resultBodies).toHaveLength(0);
    expect(client.getState()).toMatchObject({ status: "revoked", connection: "disconnected" });
    client.dispose();
  });
});

it('keeps locator expiry explicit and prevents another grant request', async () => {
  const bootstrap = { bridgeOrigin: 'http://127.0.0.1:43123', locatorId: 'locator-a', workspaceId: 'workspace-a', pageInstanceId: 'page-a', generationId: 'generation-a' };
  const fetchMock = vi.fn(async () => jsonResponse({ status: 'denied', reason: 'locator-expired' }));
  const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1000, profileProvider });
  await expect(client.requestGrant({ ttlMs: 60000 })).rejects.toThrow('locator-expired');
  expect(client.getState()).toMatchObject({ error: 'locator-expired', remoteAckPending: false });
  const count = fetchMock.mock.calls.length;
  await expect(client.requestGrant({ ttlMs: 60000 })).rejects.toThrow('locator-expired');
  expect(fetchMock).toHaveBeenCalledTimes(count);
  client.dispose();
});

it.each(['locator-invalid', 'bridge-unavailable'])('reports %s without offering repeat grant attempts', async (reason) => {
  const bootstrap = { bridgeOrigin: 'http://127.0.0.1:43123', locatorId: 'missing-entry', workspaceId: 'workspace-a', pageInstanceId: 'page-a', generationId: 'generation-a' };
  const fetchMock = vi.fn(async () => {
    if (reason === 'bridge-unavailable') throw new TypeError('Failed to fetch');
    return jsonResponse({ status: 'denied', reason });
  });
  const client = createMeetingBrowserClient({ bootstrap, fetch: fetchMock, now: () => 1000, profileProvider });
  await expect(client.requestGrant({ ttlMs: 60000 })).rejects.toThrow(reason);
  expect(client.getState()).toMatchObject({ error: reason, remoteAckPending: false });
  const count = fetchMock.mock.calls.length;
  await expect(client.requestGrant({ ttlMs: 60000 })).rejects.toThrow(reason);
  expect(fetchMock).toHaveBeenCalledTimes(count);
  client.dispose();
});
