import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UndoConflictDialog } from "./UndoConflictDialog";
import type { HistoryConflictResult, PreviewIdentity } from "./undoConflictController";

afterEach(() => cleanup());
const identity: PreviewIdentity = { token: { id: "token-7" }, revision: 7, direction: "undo" };
const conflict: HistoryConflictResult = {
  status: "conflict", truncated: false,
  affected: [{ objectType: "element", objectId: "A", fields: ["x", "y"] }],
};

describe("UndoConflictDialog", () => {
  it("does not render for a ready result", () => {
    const { container } = render(<UndoConflictDialog result={{ status: "ready", affected: [], truncated: false }}
      preview={identity} stale={false} onCancel={vi.fn()} onConfirm={vi.fn()} onRefresh={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("defaults to cancel, supports Escape, and confirms only the displayed preview", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    const { rerender } = render(<UndoConflictDialog result={conflict} preview={identity} stale={false}
      onCancel={onCancel} onConfirm={onConfirm} onRefresh={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "撤銷會影響 AI 修改" });
    expect(screen.getByRole("button", { name: "取消" })).toHaveFocus();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledWith(identity);

    rerender(<UndoConflictDialog result={conflict} preview={identity} stale={false}
      onCancel={onCancel} onConfirm={onConfirm} onRefresh={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "仍要覆蓋" }));
    expect(onConfirm).toHaveBeenCalledWith(identity);
  });

  it("labels redo accurately, stays modeless, and restores focus when closed from the panel", () => {
    const background = document.createElement("button");
    document.body.append(background);
    background.focus();
    const redo = { ...identity, direction: "redo" as const };
    const rendered = render(<UndoConflictDialog result={conflict} preview={redo} stale={false}
      onCancel={vi.fn()} onConfirm={vi.fn()} onRefresh={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "重做會影響 AI 修改" });
    const cancel = screen.getByRole("button", { name: "取消" });
    expect(dialog).not.toHaveAttribute("aria-modal");
    expect(cancel).toHaveFocus();
    const tab = createEvent.keyDown(dialog, { key: "Tab" });
    fireEvent(dialog, tab);
    expect(tab.defaultPrevented).toBe(false);
    rendered.unmount();
    expect(background).toHaveFocus();
    background.remove();
  });

  it("does not reclaim focus after the user moves from the panel to the canvas", () => {
    const before = document.createElement("button");
    const canvas = document.createElement("button");
    document.body.append(before, canvas);
    before.focus();
    const rendered = render(<UndoConflictDialog result={conflict} preview={identity} stale={false}
      onCancel={vi.fn()} onConfirm={vi.fn()} onRefresh={vi.fn()} />);
    canvas.focus();
    rendered.unmount();
    expect(canvas).toHaveFocus();
    before.remove();
    canvas.remove();
  });

  it("does not restore stale focus after blur has no related target", () => {
    const before = document.createElement("button");
    document.body.append(before);
    before.focus();
    const rendered = render(<UndoConflictDialog result={conflict} preview={identity} stale={false}
      onCancel={vi.fn()} onConfirm={vi.fn()} onRefresh={vi.fn()} />);
    fireEvent.blur(screen.getByRole("button", { name: "取消" }), { relatedTarget: null });
    rendered.unmount();
    expect(before).not.toHaveFocus();
    before.remove();
  });

  it("offers only cancellation when evidence is unknown", () => {
    render(<UndoConflictDialog result={{ status: "unknown", affected: [], truncated: false }}
      preview={identity} stale onCancel={vi.fn()} onConfirm={vi.fn()} onRefresh={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "無法安全判斷撤銷影響" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "仍要覆蓋" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重新預覽" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "關閉" })).toBeInTheDocument();
  });

  it("replaces confirmation with refresh when the preview is stale", () => {
    const onRefresh = vi.fn();
    render(<UndoConflictDialog result={conflict} preview={identity} stale
      onCancel={vi.fn()} onConfirm={vi.fn()} onRefresh={onRefresh} />);
    expect(screen.queryByRole("button", { name: "仍要覆蓋" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重新預覽" }));
    expect(onRefresh).toHaveBeenCalledWith(identity);
  });

  it("bounds visible objects and fields while disclosing omitted items", () => {
    const affected = Array.from({ length: 7 }, (_, index) => ({
      objectType: "element" as const,
      objectId: `element-${index}`,
      fields: ["a", "b", "c", "d", "e"],
    }));
    render(<UndoConflictDialog result={{ status: "conflict", affected, truncated: true }}
      preview={identity} stale={false} onCancel={vi.fn()} onConfirm={vi.fn()} onRefresh={vi.fn()} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getAllByText(/另有 1 個欄位/)).toHaveLength(5);
    expect(screen.getByText("顯示內容已限制；尚有其他受影響項目或欄位。")).toBeInTheDocument();
  });
});
