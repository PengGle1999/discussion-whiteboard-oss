export type MeetingLaunchBootstrap = Readonly<{
  bridgeOrigin: string;
  locatorId?: string;
  meetingId?: string;
}>;

const identifier = (value: string | null): value is string => value !== null && value.length > 0 && value.length <= 256 &&
  value.trim() === value && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);

export const parseMeetingLaunchBootstrap = (href: string): MeetingLaunchBootstrap | null => {
  let url: URL;
  try { url = new URL(href); } catch { return null; }
  if (url.origin !== "http://localhost:4173" || url.pathname !== "/" || url.hash || url.username || url.password) return null;
  const locatorId = url.searchParams.get("meetingLocator");
  const meetingId = url.searchParams.get("meetingId");
  const portText = url.searchParams.get("brokerPort");
  if (locatorId === null && meetingId === null && portText === null) return null;
  const keys = [...url.searchParams.keys()];
  if (keys.some((key) => key !== "meetingLocator" && key !== "meetingId" && key !== "brokerPort") ||
      keys.filter((key) => key === "brokerPort").length !== 1 ||
      keys.filter((key) => key === "meetingLocator").length > 1 || keys.filter((key) => key === "meetingId").length > 1 ||
      (locatorId === null) === (meetingId === null) || !identifier(locatorId ?? meetingId) ||
      portText === null || !/^[1-9]\d{0,4}$/u.test(portText)) return null;
  const port = Number(portText);
  if (!Number.isSafeInteger(port) || port > 65_535) return null;
  return Object.freeze({ bridgeOrigin: `http://127.0.0.1:${port}`,
    ...(locatorId !== null ? { locatorId } : { meetingId: meetingId! }) });
};
