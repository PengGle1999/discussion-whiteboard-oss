import { describe, expect, it } from "vitest";
import { createMeetingReconnectIntentStore, createMeetingResumeStore } from "./meetingResumeStore";

describe("meeting resume store", () => {
  it("persists only the short resume ticket and preserves the broker expiry", () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) };
    const store = createMeetingResumeStore(storage);
    store.write({ meetingId: "meeting-a", workspaceId: "workspace-a", resumeTicket: "resume-a", actorId: "actor-a", grantExpiresAt: 9_000 });
    expect([...values.values()][0]).not.toContain("ownerCredential");
    expect(store.read(1_000)).toEqual({ meetingId: "meeting-a", workspaceId: "workspace-a",
      resumeTicket: "resume-a", actorId: "actor-a", grantExpiresAt: 9_000 });
    expect(store.read(9_000)).toBeNull();
  });

  it("keeps only a non-secret pause or revoke intent across tabs", () => {
    const values = new Map<string, string>();
    const storage = { get length() { return values.size; }, key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) };
    const store = createMeetingReconnectIntentStore(storage);
    store.write({ meetingId: "meeting-a", workspaceId: "workspace-a", intent: "pause", intentId: "pause-a" });
    expect(store.read({ meetingId: "meeting-a", workspaceId: "workspace-a" })).toEqual({ meetingId: "meeting-a", workspaceId: "workspace-a", intent: "pause", intentId: "pause-a" });
    expect(store.read({ meetingId: "meeting-b", workspaceId: "workspace-a" })).toBeNull();
    expect([...values.values()][0]).not.toMatch(/credential|capability|ticket|snapshot|board/iu);
    store.write({ meetingId: "meeting-a", workspaceId: "workspace-a", intent: "revoke", intentId: "revoke-a" });
    expect(store.read({ meetingId: "meeting-a", workspaceId: "workspace-a" })?.intent).toBe("revoke");
    expect(store.clear({ meetingId: "meeting-a", workspaceId: "workspace-a", intent: "pause", intentId: "pause-a" })).toBe(true);
    expect(store.read({ meetingId: "meeting-a", workspaceId: "workspace-a" })?.intent).toBe("revoke");
    expect(store.clear({ meetingId: "meeting-a", workspaceId: "workspace-a", intent: "revoke", intentId: "revoke-a" })).toBe(true);
    expect(store.read({ meetingId: "meeting-a", workspaceId: "workspace-a" })).toBeNull();
  });

  it("removes only the exact pause marker and preserves a newer revoke written during cleanup", () => {
    const values = new Map<string, string>();
    let injectRevoke = false;
    const revoke = { meetingId: "meeting-a", workspaceId: "workspace-a", intent: "revoke" as const, intentId: "revoke-new" };
    const storage = { get length() { return values.size; }, key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => {
        if (injectRevoke) {
          injectRevoke = false;
          const revokeKey = `discussion-whiteboard.meeting.reconnect-intent.v1:workspace-a:meeting-a:${revoke.intentId}`;
          values.set(revokeKey, JSON.stringify(revoke));
        }
        values.delete(key);
      } };
    const store = createMeetingReconnectIntentStore(storage);
    const pause = { meetingId: "meeting-a", workspaceId: "workspace-a", intent: "pause" as const, intentId: "pause-old" };
    store.write(pause);
    injectRevoke = true;
    expect(store.clear(pause)).toBe(true);
    expect(store.read({ meetingId: "meeting-a", workspaceId: "workspace-a" })).toEqual(revoke);
  });

  it("rejects a scoped key whose stored identity does not match its key", () => {
    const key = "discussion-whiteboard.meeting.reconnect-intent.v1:workspace-a:meeting-a:pause-a";
    const values = new Map([[key, JSON.stringify({ meetingId: "meeting-b", workspaceId: "workspace-a",
      intent: "pause", intentId: "pause-a" })]]);
    const storage = { get length() { return values.size; }, key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (name: string) => values.get(name) ?? null, setItem: (name: string, value: string) => values.set(name, value),
      removeItem: (name: string) => values.delete(name) };
    const store = createMeetingReconnectIntentStore(storage);
    expect(() => store.read({ meetingId: "meeting-a", workspaceId: "workspace-a" }))
      .toThrow("meeting-reconnect-intent-invalid");
  });
});
