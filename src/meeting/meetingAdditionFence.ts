/** Shared with the addition transaction: owner changes cannot cross its commit/save. */
export const meetingAdditionLockName = (workspaceId: string): string => `whiteboard:add:${workspaceId}`;

export type MeetingAdditionFence = Readonly<{
  transition<T>(operation: () => Promise<T>): Promise<Readonly<{ value: T; token: string }>>;
  isCurrent(token: string | null): boolean;
}>;

export const createMeetingAdditionFence = (options: Readonly<{
  workspaceId: string;
  storage: Pick<Storage, "getItem" | "setItem">;
  locks?: Pick<LockManager, "request">;
  createToken?: () => string;
}>): MeetingAdditionFence => {
  const key = `discussion-whiteboard:meeting-addition-fence:v1:${encodeURIComponent(options.workspaceId)}`;
  return Object.freeze({
    async transition<T>(operation: () => Promise<T>) {
      if (!options.locks) throw new Error("workspace-lock-unavailable");
      return options.locks.request(meetingAdditionLockName(options.workspaceId), { ifAvailable: true }, async lock => {
        if (!lock) throw new Error("workspace-lock-unavailable");
        const token = options.createToken?.() ?? globalThis.crypto?.randomUUID?.();
        if (typeof token !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(token)) throw new Error("addition-fence-token-invalid");
        // Persist before changing broker authority. Never roll back after an unknown ack.
        options.storage.setItem(key, token);
        if (options.storage.getItem(key) !== token) throw new Error("addition-fence-storage-failed");
        const value = await operation();
        if (options.storage.getItem(key) !== token) throw new Error("addition-fence-changed");
        return Object.freeze({ value, token });
      });
    },
    isCurrent(token: string | null) {
      if (!token) return false;
      try { return options.storage.getItem(key) === token; } catch { return false; }
    },
  });
};
