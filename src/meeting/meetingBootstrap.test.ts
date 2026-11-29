import { describe, expect, it } from "vitest";
import { parseMeetingLaunchBootstrap } from "./meetingBootstrap";

describe("meeting launch bootstrap", () => {
  it("accepts only the public locator and loopback broker port from the trusted app origin", () => {
    expect(parseMeetingLaunchBootstrap("http://localhost:4173/?meetingLocator=locator-a&brokerPort=43123")).toEqual({
      bridgeOrigin: "http://127.0.0.1:43123", locatorId: "locator-a",
    });
    expect(parseMeetingLaunchBootstrap("http://evil.test/?meetingLocator=locator-a&brokerPort=43123")).toBeNull();
    expect(parseMeetingLaunchBootstrap("http://localhost:4173/?meetingLocator=locator-a&brokerPort=0")).toBeNull();
    expect(parseMeetingLaunchBootstrap("http://localhost:4173/?meetingLocator=locator-a&brokerPort=43123&ownerCredential=secret"))
      .toBeNull();
  });

  it("accepts an existing non-secret meeting id for an explicit reopen and rejects ambiguous duplicates", () => {
    expect(parseMeetingLaunchBootstrap("http://localhost:4173/?meetingId=meeting-a&brokerPort=43123")).toEqual({
      bridgeOrigin: "http://127.0.0.1:43123", meetingId: "meeting-a",
    });
    expect(parseMeetingLaunchBootstrap("http://localhost:4173/?meetingId=meeting-a&meetingLocator=locator-a&brokerPort=43123"))
      .toBeNull();
    expect(parseMeetingLaunchBootstrap("http://localhost:4173/?meetingId=meeting-a&meetingId=meeting-b&brokerPort=43123"))
      .toBeNull();
    expect(parseMeetingLaunchBootstrap("http://localhost:4173/?meetingId=meeting-a&brokerPort=43123&brokerPort=43124"))
      .toBeNull();
    expect(parseMeetingLaunchBootstrap("http://localhost:4173/board?meetingId=meeting-a&brokerPort=43123")).toBeNull();
    expect(parseMeetingLaunchBootstrap("http://localhost:4173/?meetingId=meeting-a&brokerPort=43123#fragment")).toBeNull();
  });
});
