import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryAttachmentRepository } from "./attachments/attachmentRepository";
import { MemoryWorkspaceRepository } from "./board/workspaceRepository";
import type { HistoryImpact } from "./editor/historyImpact";
import type {
  HistoryCommittedSourceEvent, HistoryRequestDecision, HistorySourceCursor,
  PublicHistoryApi, PublicHistoryPreview,
} from "./editor/editorHistoryTypes";

const canvasHarness = vi.hoisted(() => ({
  api: null as unknown,
  onChange: null as null | ((elements: readonly unknown[], appState: {
    selectedElementIds: Record<string, boolean>;
    newElement?: { id: string } | null;
  }, files: unknown) => void),
}));

vi.mock("@excalidraw/excalidraw", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    Excalidraw: (props: {
      excalidrawAPI?: (api: unknown) => void;
      onChange?: typeof canvasHarness.onChange;
      viewModeEnabled?: boolean;
    }) => {
      canvasHarness.onChange = props.onChange ?? null;
      React.useEffect(() => {
        if (canvasHarness.api) props.excalidrawAPI?.(canvasHarness.api);
      }, [props.excalidrawAPI]);
      return <div data-testid="canvas" data-view-mode={String(Boolean(props.viewModeEnabled))} />;
    },
    convertToExcalidrawElements: () => [],
  };
});

import WorkspaceApp from "./App";

const n = (value: number) => ({ type: "number" as const, value });
const impact = (id: string, path: string, before: number, after: number): HistoryImpact => ({
  elements: [{ id, kind: "updated", fields: [{ path, before: n(before), after: n(after) }] }],
  appState: [],
});
const preview = (candidate: HistoryImpact, options: Partial<PublicHistoryPreview> = {}): PublicHistoryPreview => ({
  token: {}, sessionId: "session-1", revision: 1, direction: "undo",
  consumedEntries: [{ entryId: "human-1", sequence: 1,
    source: { actor: "human", origin: "action" } }],
  hasUnknownSource: false, impact: candidate, impactDigest: "preview", ...options,
});
const event = (sequence: number, source: "human" | "ai", changed: HistoryImpact): HistoryCommittedSourceEvent => (
  source === "human" ? {
    eventId: `session-1:${sequence}`, sessionId: "session-1", sequence,
    kind: "entry", entryId: `human-${sequence}`, source: { actor: "human", origin: "action" },
    impact: changed, impactDigest: `event-${sequence}`,
  } : {
    eventId: `session-1:${sequence}`, sessionId: "session-1", sequence,
    kind: "external", source: { actor: "ai", origin: "external", operationId: `op-${sequence}` },
    impact: changed, impactDigest: `event-${sequence}`,
  }
);

class FakeHistoryApi implements PublicHistoryApi {
  cursor: HistorySourceCursor = { sessionId: "session-1", revision: 0, latestSequence: 0,
    oldestReachableEntrySequence: null, reachableCoverage: "complete" };
  committed = new Set<(event: HistoryCommittedSourceEvent) => void>();
  requests = new Set<(preview: PublicHistoryPreview) => HistoryRequestDecision>();
  prepare = vi.fn<PublicHistoryApi["prepare"]>(() => null);
  cancel = vi.fn<PublicHistoryApi["cancel"]>(() => true);
  commit = vi.fn<PublicHistoryApi["commit"]>(() => undefined);
  onCommitted = (callback: (event: HistoryCommittedSourceEvent) => void) => {
    this.committed.add(callback); return () => { this.committed.delete(callback); };
  };
  onRequest = (handler: (preview: PublicHistoryPreview) => HistoryRequestDecision) => {
    this.requests.add(handler); return () => { this.requests.delete(handler); };
  };
  getCursor = () => this.cursor;
  emit(value: HistoryCommittedSourceEvent) {
    this.cursor = { ...this.cursor, revision: this.cursor.revision + 1, latestSequence: value.sequence,
      oldestReachableEntrySequence: this.cursor.oldestReachableEntrySequence ??
        (value.kind === "entry" ? value.sequence : null) };
    for (const callback of this.committed) callback(value);
  }
  request(value: PublicHistoryPreview) { return [...this.requests][0](value); }
}

const renderApp = async (history: FakeHistoryApi) => {
  canvasHarness.api = { history };
  const result = render(<WorkspaceApp storage={new Map<string, string>()}
    attachmentRepository={new MemoryAttachmentRepository()}
    workspaceRepository={new MemoryWorkspaceRepository()} />);
  await screen.findByTestId("canvas");
  await waitFor(() => expect(history.requests.size).toBe(1));
  return result;
};

beforeEach(() => { canvasHarness.api = null; canvasHarness.onChange = null; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("App Undo conflict integration", () => {
  it("keeps the board interactive while a same-field conflict waits for cancel", async () => {
    const api = new FakeHistoryApi();
    await renderApp(api);
    act(() => {
      api.emit(event(1, "human", impact("A", "x", 10, 30)));
      api.emit(event(2, "ai", impact("A", "x", 30, 40)));
    });
    const requested = preview(impact("A", "x", 40, 10));
    expect(api.request(requested)).toBe("defer");
    expect(await screen.findByRole("dialog", { name: "撤銷會影響 AI 修改" })).not.toHaveAttribute("aria-modal");
    expect(screen.getByTestId("canvas")).toHaveAttribute("data-view-mode", "false");
    expect(screen.getByRole("button", { name: "新增暫定結論" })).not.toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(api.cancel).toHaveBeenCalledWith(requested.token);
    expect(api.commit).not.toHaveBeenCalled();
  });

  it("marks the pending preview stale on a later canvas edit", async () => {
    const api = new FakeHistoryApi();
    await renderApp(api);
    act(() => {
      api.emit(event(1, "human", impact("A", "x", 10, 30)));
      api.emit(event(2, "ai", impact("A", "x", 30, 40)));
    });
    api.request(preview(impact("A", "x", 40, 10), { revision: 2 }));
    api.cursor = { ...api.cursor, revision: 3 };
    act(() => canvasHarness.onChange?.([], {
      selectedElementIds: {}, newElement: { id: "B" },
    }, {}));

    expect(await screen.findByRole("button", { name: "重新預覽" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "仍要覆蓋" })).not.toBeInTheDocument();
  });

  it("keeps the initial conflict current across an onChange with the same history revision", async () => {
    const api = new FakeHistoryApi();
    await renderApp(api);
    act(() => {
      api.emit(event(1, "human", impact("A", "x", 10, 30)));
      api.emit(event(2, "ai", impact("A", "x", 30, 40)));
    });
    api.request(preview(impact("A", "x", 40, 10), { revision: 2 }));
    act(() => canvasHarness.onChange?.([], { selectedElementIds: {} }, {}));

    expect(await screen.findByRole("button", { name: "仍要覆蓋" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重新預覽" })).not.toBeInTheDocument();
  });

  it("shows unknown evidence without a force-confirm path", async () => {
    const api = new FakeHistoryApi();
    await renderApp(api);
    const requested = preview(impact("A", "x", 40, 10), { hasUnknownSource: true });
    expect(api.request(requested)).toBe("defer");

    expect(await screen.findByRole("dialog", { name: "無法安全判斷撤銷影響" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "仍要覆蓋" })).not.toBeInTheDocument();
  });

  it("cancels a deferred preview and releases subscriptions on unmount", async () => {
    const api = new FakeHistoryApi();
    const rendered = await renderApp(api);
    const requested = preview(impact("A", "x", 40, 10), { hasUnknownSource: true });
    api.request(requested);
    rendered.unmount();

    expect(api.cancel).toHaveBeenCalledWith(requested.token);
    expect(api.requests.size).toBe(0);
    expect(api.committed.size).toBe(0);
  });

  it("keeps one request handler after the StrictMode setup-cleanup-setup cycle", async () => {
    const api = new FakeHistoryApi();
    canvasHarness.api = { history: api };
    render(<StrictMode><WorkspaceApp storage={new Map<string, string>()}
      attachmentRepository={new MemoryAttachmentRepository()}
      workspaceRepository={new MemoryWorkspaceRepository()} /></StrictMode>);
    await screen.findByTestId("canvas");
    await waitFor(() => expect(api.requests.size).toBe(1));

    const requested = preview(impact("A", "x", 40, 10), { hasUnknownSource: true });
    expect(api.request(requested)).toBe("defer");
    expect(await screen.findByRole("dialog", { name: "無法安全判斷撤銷影響" })).toBeInTheDocument();
  });
});
