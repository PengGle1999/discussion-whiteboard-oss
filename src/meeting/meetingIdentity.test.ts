import { describe, expect, it, vi } from "vitest";
import { createMemoryMeetingIdentityStore, createPageInstanceId, getOrCreateStableWorkspaceId } from "./meetingIdentity";

describe("meeting browser identity", () => {
  it("persists one workspace UUID independently from fresh in-memory page UUIDs", async () => {
    const storage = createMemoryMeetingIdentityStore();
    const workspaceId = "11111111-1111-4111-8111-111111111111";
    const createWorkspace = vi.fn(() => workspaceId);
    expect(await getOrCreateStableWorkspaceId(storage, createWorkspace)).toBe(workspaceId);
    expect(await getOrCreateStableWorkspaceId(storage, createWorkspace)).toBe(workspaceId);
    expect(createWorkspace).toHaveBeenCalledOnce();
    expect(createPageInstanceId(() => "22222222-2222-4222-8222-222222222222")).not.toBe(workspaceId);
  });
});
