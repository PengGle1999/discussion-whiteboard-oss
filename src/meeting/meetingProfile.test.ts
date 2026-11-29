import { describe, expect, it } from "vitest";
import { createMeetingProfileProvider, createMemoryMeetingProfileStore } from "./meetingProfile";

describe("meeting profile provider", () => {
  it("creates a non-extractable P-256 key only on explicit request and reloads it from the injected store", async () => {
    const store = createMemoryMeetingProfileStore();
    const first = createMeetingProfileProvider({ store });
    expect(await first.loadProfile()).toBeNull();
    const key = await first.createProfileKey();
    expect(key.publicKeyJwk).toMatchObject({ kty: "EC", crv: "P-256", ext: true, key_ops: ["verify"] });
    const identity = { profileId: "profile-a", profileFingerprint: "fingerprint-a", stableWorkspaceId: "workspace-a",
      publicKeyJwk: key.publicKeyJwk };
    const before = await first.sign("payload-a");
    expect(before).toMatch(/^[A-Za-z0-9_-]{86}$/u);
    await first.persistProfile(identity);
    const reloaded = createMeetingProfileProvider({ store });
    expect(await reloaded.loadProfile()).toEqual(identity);
    expect(await reloaded.sign("payload-b")).toMatch(/^[A-Za-z0-9_-]{86}$/u);
    expect((await reloaded.createProfileKey()).publicKeyJwk).toEqual(key.publicKeyJwk);
  });

  it("keeps the first key when two pages race to persist different initial profiles", async () => {
    const store = createMemoryMeetingProfileStore();
    const first = createMeetingProfileProvider({ store });
    const second = createMeetingProfileProvider({ store });
    const firstKey = await first.createProfileKey();
    const secondKey = await second.createProfileKey();
    await first.persistProfile({ profileId: "profile-a", profileFingerprint: "fingerprint-a",
      stableWorkspaceId: "workspace-a", publicKeyJwk: firstKey.publicKeyJwk });
    await expect(second.persistProfile({ profileId: "profile-b", profileFingerprint: "fingerprint-b",
      stableWorkspaceId: "workspace-a", publicKeyJwk: secondKey.publicKeyJwk })).rejects.toThrow("meeting-profile-conflict");
    expect(await first.loadProfile()).toMatchObject({ profileId: "profile-a" });
    expect(await second.loadProfile()).toMatchObject({ profileId: "profile-a" });
    expect((await second.createProfileKey()).publicKeyJwk).toEqual(firstKey.publicKeyJwk);
  });

  it("fails closed on malformed stored key material without deleting or replacing it", async () => {
    let writes = 0;
    const provider = createMeetingProfileProvider({ store: {
      load: async () => ({ profileId: "profile-a" } as never),
      save: async () => { writes += 1; },
    } });
    await expect(provider.loadProfile()).rejects.toThrow("meeting-profile-storage-invalid");
    expect(writes).toBe(0);
  });
});
