export type MeetingResumeRecord = Readonly<{
  meetingId: string;
  workspaceId: string;
  resumeTicket: string;
  actorId: string;
  grantExpiresAt: number;
}>;

export type MeetingResumeStore = Readonly<{
  read(now: number): MeetingResumeRecord | null;
  write(record: MeetingResumeRecord): void;
  clear(): void;
}>;

export type MeetingReconnectIntent = Readonly<{
  meetingId: string;
  workspaceId: string;
  intent: "pause" | "revoke";
  intentId: string;
}>;

export type MeetingReconnectIntentStore = Readonly<{
  read(scope: Readonly<{ meetingId: string; workspaceId: string }>): MeetingReconnectIntent | null;
  readAll(scope: Readonly<{ meetingId: string; workspaceId: string }>): readonly MeetingReconnectIntent[];
  write(intent: MeetingReconnectIntent): void;
  clear(expected: MeetingReconnectIntent): boolean;
}>;

const KEY = "discussion-whiteboard.meeting.resume.v1";
const INTENT_PREFIX = "discussion-whiteboard.meeting.reconnect-intent.v1:";
const identifier = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 256 &&
  value.trim() === value && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);

export const createMeetingResumeStore = (storage: Pick<Storage, "getItem" | "setItem" | "removeItem">): MeetingResumeStore =>
  Object.freeze({
    read(now) {
      if (!Number.isFinite(now)) throw new Error("meeting-resume-clock-invalid");
      const raw = storage.getItem(KEY);
      if (raw === null) return null;
      let value: unknown;
      try { value = JSON.parse(raw); } catch { throw new Error("meeting-resume-storage-invalid"); }
      if (typeof value !== "object" || value === null || Array.isArray(value) || Reflect.ownKeys(value).length !== 5) {
        throw new Error("meeting-resume-storage-invalid");
      }
      const record = value as Record<string, unknown>;
      if (!identifier(record.meetingId) || !identifier(record.workspaceId) || !identifier(record.resumeTicket) || !identifier(record.actorId) ||
          !Number.isFinite(record.grantExpiresAt)) throw new Error("meeting-resume-storage-invalid");
      if ((record.grantExpiresAt as number) <= now) { storage.removeItem(KEY); return null; }
      return Object.freeze({ meetingId: record.meetingId, workspaceId: record.workspaceId,
        resumeTicket: record.resumeTicket, actorId: record.actorId, grantExpiresAt: record.grantExpiresAt as number });
    },
    write(record) {
      if (!identifier(record.meetingId) || !identifier(record.workspaceId) || !identifier(record.resumeTicket) || !identifier(record.actorId) ||
          !Number.isFinite(record.grantExpiresAt)) throw new Error("meeting-resume-record-invalid");
      storage.setItem(KEY, JSON.stringify(record));
    },
    clear: () => storage.removeItem(KEY),
  });

export const createMeetingReconnectIntentStore = (
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">,
): MeetingReconnectIntentStore => Object.freeze({
  readAll(scope) {
    if (!identifier(scope.meetingId) || !identifier(scope.workspaceId)) throw new Error("meeting-reconnect-intent-invalid");
    const scopePrefix = `${INTENT_PREFIX}${encodeURIComponent(scope.workspaceId)}:${encodeURIComponent(scope.meetingId)}:`;
    if (!Number.isSafeInteger(storage.length) || storage.length < 0 || storage.length > 4_096) {
      throw new Error("meeting-reconnect-intent-invalid");
    }
    const found: MeetingReconnectIntent[] = [];
    let matching = 0;
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (typeof key !== "string" || !key.startsWith(scopePrefix)) continue;
      matching += 1;
      if (matching > 32) throw new Error("meeting-reconnect-intent-invalid");
      const raw = storage.getItem(key);
      if (raw === null) continue;
      let value: unknown;
      try { value = JSON.parse(raw); } catch { throw new Error("meeting-reconnect-intent-invalid"); }
      if (typeof value !== "object" || value === null || Array.isArray(value) || Reflect.ownKeys(value).length !== 4) {
        throw new Error("meeting-reconnect-intent-invalid");
      }
      const record = value as Record<string, unknown>;
      if (!identifier(record.meetingId) || !identifier(record.workspaceId) || !identifier(record.intentId) ||
          (record.intent !== "pause" && record.intent !== "revoke") || record.meetingId !== scope.meetingId ||
          record.workspaceId !== scope.workspaceId || key !== `${scopePrefix}${encodeURIComponent(record.intentId)}`) {
        throw new Error("meeting-reconnect-intent-invalid");
      }
      const parsed = Object.freeze({ meetingId: record.meetingId, workspaceId: record.workspaceId, intent: record.intent,
        intentId: record.intentId });
      found.push(parsed);
    }
    return Object.freeze(found);
  },
  read(scope) {
    const found = this.readAll(scope);
    return found.find((intent) => intent.intent === "revoke") ?? found[0] ?? null;
  },
  write(value) {
    if (!identifier(value.meetingId) || !identifier(value.workspaceId) || !identifier(value.intentId) ||
        (value.intent !== "pause" && value.intent !== "revoke")) throw new Error("meeting-reconnect-intent-invalid");
    const key = `${INTENT_PREFIX}${encodeURIComponent(value.workspaceId)}:${encodeURIComponent(value.meetingId)}:${encodeURIComponent(value.intentId)}`;
    const current = this.read(value);
    if (current?.intent === "revoke" && value.intent === "pause") return;
    storage.setItem(key, JSON.stringify(value));
  },
  clear(expected) {
    if (!identifier(expected.meetingId) || !identifier(expected.workspaceId) || !identifier(expected.intentId) ||
        (expected.intent !== "pause" && expected.intent !== "revoke")) throw new Error("meeting-reconnect-intent-invalid");
    const key = `${INTENT_PREFIX}${encodeURIComponent(expected.workspaceId)}:${encodeURIComponent(expected.meetingId)}:${encodeURIComponent(expected.intentId)}`;
    const raw = storage.getItem(key);
    if (raw === null) return false;
    let current: unknown;
    try { current = JSON.parse(raw); } catch { throw new Error("meeting-reconnect-intent-invalid"); }
    if (typeof current !== "object" || current === null || Array.isArray(current)) throw new Error("meeting-reconnect-intent-invalid");
    const record = current as Record<string, unknown>;
    if (record.meetingId !== expected.meetingId || record.workspaceId !== expected.workspaceId ||
        record.intent !== expected.intent || record.intentId !== expected.intentId) return false;
    storage.removeItem(key);
    return true;
  },
});
