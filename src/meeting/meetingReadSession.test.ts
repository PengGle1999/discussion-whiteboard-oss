import { describe, expect, it } from "vitest";
import { createMeetingReadSession } from "./meetingReadSession";

const createClock = (initial = 1_000) => {
  let value = initial;
  return {
    now: () => value,
    set: (next: number) => { value = next; },
  };
};

const setup = (ownerInstanceId = "owner-1", initial = 1_000) => {
  const clock = createClock(initial);
  const session = createMeetingReadSession({ ownerInstanceId, now: clock.now });
  return { ...session, clock };
};

describe("createMeetingReadSession", () => {
  it("starts without permission and anchors grants to explicit board and actor identities", () => {
    const { host, reader } = setup();
    expect(reader.permission()).toEqual({ permission: "none" });
    expect(reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" })).toBeNull();
    const mutable = { workspaceId: "board-a", actorId: "actor-a", ttlMs: 500 };
    expect(host.grant(mutable)).toEqual({
      permission: "active", workspaceId: "board-a", actorId: "actor-a", expiresAtMs: 1_500,
    });

    mutable.workspaceId = "board-b";
    expect(reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" })).not.toBeNull();
    expect(reader.beginRead({ workspaceId: "board-b", actorId: "actor-a" })).toBeNull();
    expect(reader.permission()).toEqual({
      permission: "active", workspaceId: "board-a", actorId: "actor-a", expiresAtMs: 1_500,
    });
  });

  it("uses the host TTL and rejects both new and in-flight reads at expiry", () => {
    const { host, reader, clock } = setup();
    host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 25 });
    const ticket = reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" });
    expect(ticket).not.toBeNull();

    clock.set(1_025);
    expect(reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" })).toBeNull();
    expect(reader.authorizeDelivery(ticket!)).toBe(false);
    expect(reader.permission().permission).toBe("expired");
  });

  it("requires an explicit host resume and never revives a pre-pause ticket", () => {
    const { host, reader } = setup();
    host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 500 });
    const oldTicket = reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" });

    expect(host.pause()).toBe(true);
    expect(reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" })).toBeNull();
    expect((reader as unknown as Record<string, unknown>).resume).toBeUndefined();
    expect(host.resume()).toBe(true);
    expect(reader.authorizeDelivery(oldTicket!)).toBe(false);
    const freshTicket = reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" });
    expect(reader.authorizeDelivery(freshTicket!)).toBe(true);
    expect(reader.authorizeDelivery(freshTicket!)).toBe(false);
  });

  it("cannot resume a paused grant after it expires", () => {
    const { host, reader, clock } = setup();
    host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 25 });
    expect(host.pause()).toBe(true);
    clock.set(1_025);
    expect(host.resume()).toBe(false);
    expect(reader.permission().permission).toBe("expired");
  });

  it("revocation blocks in-flight delivery and cannot be resumed", () => {
    const { host, reader } = setup();
    host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 500 });
    const ticket = reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" });

    expect(host.revoke()).toBe(true);
    expect(reader.authorizeDelivery(ticket!)).toBe(false);
    expect(reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" })).toBeNull();
    expect(host.resume()).toBe(false);
  });

  it("invalidates tickets across re-grants and owner instances", () => {
    const first = setup("owner-1");
    first.host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 500 });
    const oldTicket = first.reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" });

    first.host.grant({ workspaceId: "board-b", actorId: "actor-a", ttlMs: 500 });
    expect(first.reader.authorizeDelivery(oldTicket!)).toBe(false);
    expect(first.reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" })).toBeNull();
    expect(first.reader.beginRead({ workspaceId: "board-b", actorId: "actor-b" })).toBeNull();

    const workspaceTicket = first.reader.beginRead({ workspaceId: "board-b", actorId: "actor-a" });
    first.host.grant({ workspaceId: "board-b", actorId: "actor-b", ttlMs: 500 });
    expect(first.reader.authorizeDelivery(workspaceTicket!)).toBe(false);
    expect(first.reader.beginRead({ workspaceId: "board-b", actorId: "actor-a" })).toBeNull();

    const second = setup("owner-2");
    second.host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 500 });
    expect(second.reader.authorizeDelivery(oldTicket!)).toBe(false);

    const currentTicket = first.reader.beginRead({ workspaceId: "board-b", actorId: "actor-b" });
    expect(first.host.dispose()).toBe(true);
    expect(first.reader.authorizeDelivery(currentTicket!)).toBe(false);
    expect(first.host.grant({ workspaceId: "board-b", actorId: "actor-b", ttlMs: 500 })).toBeNull();
  });

  it("rejects cloned or caller-created tickets without exposing secret material", () => {
    const { host, reader } = setup();
    host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 500 });
    const ticket = reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" });
    expect(ticket).not.toBeNull();
    expect(Object.keys(ticket!)).toEqual(["workspaceId", "actorId", "issuedAtMs"]);
    expect(Object.isFrozen(ticket!)).toBe(true);

    const forged = { ...ticket! } as unknown as NonNullable<typeof ticket>;
    expect(reader.authorizeDelivery(forged)).toBe(false);
    expect(reader.authorizeDelivery(ticket!)).toBe(true);
  });

  it("fails the current grant closed when the injected clock reverses or is non-finite", () => {
    const reversed = setup();
    reversed.host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 500 });
    const reversedTicket = reversed.reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" });
    reversed.clock.set(999);
    expect(reversed.reader.authorizeDelivery(reversedTicket!)).toBe(false);
    expect(reversed.reader.permission().permission).toBe("invalid");
    reversed.clock.set(1_001);
    expect(reversed.reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" })).toBeNull();

    const nonFinite = setup();
    nonFinite.host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 500 });
    nonFinite.clock.set(Number.NaN);
    expect(nonFinite.reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" })).toBeNull();
    expect(nonFinite.reader.permission().permission).toBe("invalid");
  });

  it("captures the host clock and remains invalid after that clock throws", () => {
    const clock = createClock();
    const options = { ownerInstanceId: "owner-1", now: clock.now };
    const captured = createMeetingReadSession(options);
    options.now = () => Number.NaN;
    expect(captured.host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 500 }))
      .toMatchObject({ permission: "active" });

    let shouldThrow = false;
    const throwing = createMeetingReadSession({
      ownerInstanceId: "owner-2",
      now: () => {
        if (shouldThrow) throw new Error("clock-failed");
        return 1_000;
      },
    });
    throwing.host.grant({ workspaceId: "board-a", actorId: "actor-a", ttlMs: 500 });
    const ticket = throwing.reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" });
    shouldThrow = true;
    expect(throwing.reader.authorizeDelivery(ticket!)).toBe(false);
    shouldThrow = false;
    expect(throwing.reader.permission().permission).toBe("invalid");
    expect(throwing.reader.beginRead({ workspaceId: "board-a", actorId: "actor-a" })).toBeNull();
  });
});
