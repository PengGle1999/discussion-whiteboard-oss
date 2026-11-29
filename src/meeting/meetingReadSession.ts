declare const meetingReadTicketBrand: unique symbol;

export type MeetingReadTicket = Readonly<{
  workspaceId: string;
  actorId: string;
  issuedAtMs: number;
  readonly [meetingReadTicketBrand]: true;
}>;

export type MeetingReadPermission = "none" | "active" | "paused" | "expired" | "revoked" | "invalid" | "disposed";

export type MeetingReadPermissionView = Readonly<
  | { permission: "none" | "revoked" | "invalid" | "disposed" }
  | {
    permission: "active" | "paused" | "expired";
    workspaceId: string;
    actorId: string;
    expiresAtMs: number;
  }
>;

export interface MeetingReadHost {
  grant(input: Readonly<{ workspaceId: string; actorId: string; ttlMs: number }>): MeetingReadPermissionView | null;
  pause(): boolean;
  resume(): boolean;
  revoke(): boolean;
  dispose(): boolean;
}

export interface MeetingReader {
  beginRead(input: Readonly<{ workspaceId: string; actorId: string }>): MeetingReadTicket | null;
  /**
   * One-shot synchronous final check. The caller must deliver immediately after
   * `true`; it must not await and then deliver. Async work requires a new ticket
   * and another check because this core is not the transport's atomic send.
   */
  authorizeDelivery(ticket: MeetingReadTicket): boolean;
  permission(): MeetingReadPermissionView;
}

type Grant = Readonly<{ workspaceId: string; actorId: string; expiresAtMs: number }>;
type GrantEpoch = object;
type TicketRecord = { readonly epoch: GrantEpoch; delivered: boolean };

const validIdentity = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

/**
 * Local host-owned permission core. `actorId` is the subject selected by the
 * trusted host; it is not proof of a remote caller's identity. Focus and
 * connection state deliberately stay outside this object. A future transport
 * must validate hostile MCP input and must receive only `reader`, never `host`.
 */
export function createMeetingReadSession(options: Readonly<{
  ownerInstanceId: string;
  now: () => number;
}>): Readonly<{ host: MeetingReadHost; reader: MeetingReader }> {
  if (!validIdentity(options.ownerInstanceId) || typeof options.now !== "function") {
    throw new Error("invalid-meeting-read-owner");
  }
  const now = options.now;

  let permission: MeetingReadPermission = "none";
  let grant: Grant | null = null;
  let epoch: GrantEpoch = {};
  let lastObservedMs: number | null = null;
  let clockInvalid = false;
  let disposed = false;
  const tickets = new WeakMap<object, TicketRecord>();

  const rotateEpoch = () => { epoch = {}; };

  const failClock = () => {
    clockInvalid = true;
    permission = "invalid";
    grant = null;
    rotateEpoch();
  };

  const observeNow = (): number | null => {
    if (clockInvalid || disposed) return null;
    let current: number;
    try {
      current = now();
    } catch {
      failClock();
      return null;
    }
    if (!Number.isFinite(current) || current < 0 ||
      (lastObservedMs !== null && current < lastObservedMs)) {
      failClock();
      return null;
    }
    lastObservedMs = current;
    return current;
  };

  const expireIfNeeded = (current: number) => {
    if (grant !== null && (permission === "active" || permission === "paused") &&
      current >= grant.expiresAtMs) {
      permission = "expired";
      rotateEpoch();
    }
  };

  const currentGrant = (): Readonly<{ grant: Grant; current: number }> | null => {
    const current = observeNow();
    if (current === null) return null;
    expireIfNeeded(current);
    if (grant === null) return null;
    return { grant, current };
  };

  const view = (): MeetingReadPermissionView => {
    if (permission === "active" || permission === "paused" || permission === "expired") {
      if (grant === null) return Object.freeze({ permission: "invalid" });
      return Object.freeze({
        permission,
        workspaceId: grant.workspaceId,
        actorId: grant.actorId,
        expiresAtMs: grant.expiresAtMs,
      });
    }
    return Object.freeze({ permission });
  };

  const host: MeetingReadHost = Object.freeze({
    grant(input: Readonly<{ workspaceId: string; actorId: string; ttlMs: number }>) {
      const current = observeNow();
      if (current === null || !validIdentity(input.workspaceId) || !validIdentity(input.actorId) ||
        !Number.isFinite(input.ttlMs) || input.ttlMs <= 0) return null;
      const expiresAtMs = current + input.ttlMs;
      if (!Number.isFinite(expiresAtMs) || expiresAtMs <= current) return null;
      grant = Object.freeze({
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        expiresAtMs,
      });
      permission = "active";
      rotateEpoch();
      return view();
    },
    pause() {
      const active = currentGrant();
      if (active === null || permission !== "active") return false;
      permission = "paused";
      rotateEpoch();
      return true;
    },
    resume() {
      const paused = currentGrant();
      if (paused === null || permission !== "paused") return false;
      permission = "active";
      rotateEpoch();
      return true;
    },
    revoke() {
      if (disposed || permission === "revoked" || permission === "none") return false;
      permission = "revoked";
      grant = null;
      rotateEpoch();
      return true;
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      permission = "disposed";
      grant = null;
      rotateEpoch();
      return true;
    },
  });

  const reader: MeetingReader = Object.freeze({
    beginRead(input: Readonly<{ workspaceId: string; actorId: string }>) {
      const active = currentGrant();
      if (active === null || permission !== "active" ||
        input.workspaceId !== active.grant.workspaceId || input.actorId !== active.grant.actorId) return null;
      const ticket = Object.freeze({
        workspaceId: active.grant.workspaceId,
        actorId: active.grant.actorId,
        issuedAtMs: active.current,
      }) as MeetingReadTicket;
      tickets.set(ticket, { epoch, delivered: false });
      return ticket;
    },
    authorizeDelivery(ticket: MeetingReadTicket) {
      const active = currentGrant();
      if (active === null || permission !== "active" || typeof ticket !== "object" || ticket === null) return false;
      const record = tickets.get(ticket);
      if (record === undefined || record.delivered || record.epoch !== epoch ||
        ticket.workspaceId !== active.grant.workspaceId || ticket.actorId !== active.grant.actorId) return false;
      record.delivered = true;
      return true;
    },
    permission() {
      const current = observeNow();
      if (current !== null) expireIfNeeded(current);
      return view();
    },
  });

  return Object.freeze({ host, reader });
}
