import { describe, expect, it, vi } from "vitest";
import { createMeetingAdditionFence, meetingAdditionLockName } from "./meetingAdditionFence";

const fixture = () => {
  const entries = new Map<string, string>();
  let held = false;
  let sequence = 0;
  const storage = { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => { entries.set(key, value); } };
  const locks = { request: vi.fn(async (_name: string, _options: LockOptions, callback: (lock: Lock | null) => unknown) => {
    if (held) return callback(null);
    held = true;
    try { return await callback({ name: _name } as Lock); } finally { held = false; }
  }) } as unknown as Pick<LockManager, "request">;
  const create = () => createMeetingAdditionFence({ workspaceId: "workspace", storage, locks, createToken: () => `token-${++sequence}` });
  return { create, storage, locks, entries };
};

describe("meeting addition owner fence", () => {
  it("invalidates old ownership synchronously before owner-changing I/O", async () => {
    const f = fixture();
    const first = f.create(); const second = f.create();
    const old = await first.transition(async () => "first");
    expect(first.isCurrent(old.token)).toBe(true);
    await second.transition(async () => {
      expect(first.isCurrent(old.token)).toBe(false);
      return "second";
    });
    expect(first.isCurrent(old.token)).toBe(false);
    expect(f.locks.request).toHaveBeenCalledWith(meetingAdditionLockName("workspace"), { ifAvailable: true }, expect.any(Function));
  });
  it("does not start an owner transition while an addition holds the same lock", async () => {
    const f = fixture(); const operation = vi.fn(async () => "changed");
    await f.locks.request(meetingAdditionLockName("workspace"), { ifAvailable: true }, async () => {
      await expect(f.create().transition(operation)).rejects.toThrow("workspace-lock-unavailable");
    });
    expect(operation).not.toHaveBeenCalled(); expect(f.entries.size).toBe(0);
  });
  it("keeps the prior owner invalid after unknown remote acknowledgement", async () => {
    const f = fixture(); const owner = f.create();
    const old = await owner.transition(async () => 1);
    await expect(f.create().transition(async () => { throw new Error("lost-ack"); })).rejects.toThrow("lost-ack");
    expect(owner.isCurrent(old.token)).toBe(false);
  });
  it("fails closed before network I/O when storage or locks are unavailable", async () => {
    const operation = vi.fn(async () => 1);
    const badStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    const f = fixture();
    const blocked = createMeetingAdditionFence({ workspaceId: "workspace", storage: badStorage, locks: f.locks });
    await expect(blocked.transition(operation)).rejects.toThrow();
    expect(blocked.isCurrent("old")).toBe(false);
    const noLocks = createMeetingAdditionFence({ workspaceId: "workspace", storage: f.storage });
    await expect(noLocks.transition(operation)).rejects.toThrow("workspace-lock-unavailable");
    expect(operation).not.toHaveBeenCalled();
  });
});
