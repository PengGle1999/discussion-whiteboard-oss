import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MeetingPanel } from "./MeetingPanel";

describe("MeetingPanel", () => {
  afterEach(() => { cleanup(); localStorage.clear(); });
  it('shows the proposed duration only before consent and the same deadline while paused or disconnected', () => {
    const deadline = new Date(2026, 9, 24, 15, 30).getTime();
    const view = render(<MeetingPanel state={{ connection: 'disconnected', permission: 'none' }}
      grantTtlMs={900000} onGrant={() => {}} />);
    expect(screen.getByText('授權成功後有效 15 分鐘')).toBeTruthy();
    view.rerender(<MeetingPanel state={{ connection: 'connected', permission: 'active' }}
      grantTtlMs={900000} expiresAtMs={deadline} />);
    expect(screen.queryByText('授權成功後有效 15 分鐘')).toBeNull();
    expect(screen.getByText(/授權到期：/).querySelector('time')).toHaveAttribute('dateTime', new Date(deadline).toISOString());
    view.rerender(<MeetingPanel state={{ connection: 'disconnected', permission: 'paused' }} expiresAtMs={deadline} />);
    expect(screen.getByText(/授權到期：/).querySelector('time')).toHaveAttribute('dateTime', new Date(deadline).toISOString());
    expect(screen.getByText('暫停或重新連線不會延長授權。')).toBeTruthy();
    view.rerender(<MeetingPanel state={{ connection: 'disconnected', permission: 'revoked' }} expiresAtMs={deadline} />);
    expect(screen.queryByText(/授權到期：/)).toBeNull();
  });

  it('labels expiration explicitly and does not invent a missing deadline', () => {
    const view = render(<MeetingPanel state={{ connection: 'disconnected', permission: 'expired' }} />);
    expect(screen.getByText('讀取授權已到期')).toBeTruthy();
    expect(screen.queryByText(/授權到期：/)).toBeNull();
    view.rerender(<MeetingPanel state={{ connection: 'connected', permission: 'active' }} expiresAtMs={NaN} />);
    expect(screen.queryByText(/授權到期：/)).toBeNull();
  });
  it("truthfully shows disconnected and unauthorized states", () => {
    render(<MeetingPanel state={{ connection: "disconnected", permission: "none" }} />);
    expect(screen.getByText("未連線")).toBeTruthy();
    expect(screen.getByText("尚未授權 AI 協作")).toBeTruthy();
    const info = screen.getByRole('button', { name: '協作授權範圍說明' });
    expect(info).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(info);
    expect(screen.getByRole('note')).toHaveTextContent('瀏覽器工具不受此開關控制');
    fireEvent.keyDown(info, { key: 'Escape' });
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "授權讀取" })).toBeDisabled();
  });

  it("allows an explicitly configured client to start grant while truthfully disconnected", () => {
    const onGrant = vi.fn();
    render(<MeetingPanel state={{ connection: "disconnected", permission: "none" }} onGrant={onGrant} />);
    expect(screen.getByText("未連線")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "授權讀取" }));
    expect(onGrant).toHaveBeenCalledOnce();
  });

  it("offers only cancellation while a grant acknowledgement is pending", () => {
    const onGrant = vi.fn(); const onRevoke = vi.fn();
    render(<MeetingPanel state={{ connection: "disconnected", permission: "none", remoteAckPending: true }}
      pendingAction="cancel" onGrant={onGrant} onRevoke={onRevoke} />);
    expect(screen.getByRole("status").textContent).toBe("正在確認取消…");
    expect(screen.getByRole("button", { name: "授權讀取" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "取消授權請求" }));
    expect(onRevoke).toHaveBeenCalledOnce();
    expect(onGrant).not.toHaveBeenCalled();
  });

  it("exposes explicit grant, pause, resume, and revoke controls", () => {
    const actions = { onGrant: vi.fn(), onPause: vi.fn(), onResume: vi.fn(), onRevoke: vi.fn() };
    const view = render(<MeetingPanel state={{ connection: "connected", permission: "none" }} {...actions} />);
    fireEvent.click(screen.getByRole("button", { name: "授權讀取" })); expect(actions.onGrant).toHaveBeenCalledOnce();
    view.rerender(<MeetingPanel state={{ connection: "connected", permission: "active" }} {...actions} />);
    fireEvent.click(screen.getByRole("button", { name: "暫停讀取" })); fireEvent.click(screen.getByRole("button", { name: "撤銷授權" }));
    expect(actions.onPause).toHaveBeenCalledOnce(); expect(actions.onRevoke).toHaveBeenCalledOnce();
    view.rerender(<MeetingPanel state={{ connection: "connected", permission: "paused" }} {...actions} />);
    fireEvent.click(screen.getByRole("button", { name: "恢復讀取" })); expect(actions.onResume).toHaveBeenCalledOnce();
  });

  it("moves the viewport only after the user accepts a pending locate request", () => {
    const onLocate = vi.fn();
    render(<MeetingPanel state={{ connection: "connected", permission: "active" }} pendingLocateLabel="物件 a" onLocate={onLocate} />);
    expect(onLocate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "前往查看" }));
    expect(onLocate).toHaveBeenCalledOnce();
  });

  it("keeps local pause and revoke available while remote acknowledgement is disconnected", () => {
    const onPause = vi.fn(); const onRevoke = vi.fn();
    render(<MeetingPanel state={{ connection: "disconnected", permission: "active", remoteAckPending: true }} onPause={onPause} onRevoke={onRevoke} />);
    expect(screen.getByRole("status").textContent).toBe("正在確認權限變更…");
    fireEvent.click(screen.getByRole("button", { name: "暫停讀取" }));
    fireEvent.click(screen.getByRole("button", { name: "撤銷授權" }));
    expect(onPause).toHaveBeenCalledOnce(); expect(onRevoke).toHaveBeenCalledOnce();
  });
});

it('uses English without authorizing a disconnected or expired session', () => {
 localStorage.setItem('discussion-whiteboard.canvas-language.v1', 'en');
 const grant = vi.fn(); const request = vi.fn();
 const view = render(<MeetingPanel state={{connection:'disconnected',permission:'none'}} grantLabel="配對並授權" onGrant={grant} onRequestReview={request}/>);
 expect(screen.getByRole('heading',{name:'Meeting collaboration'})).toBeVisible();
 expect(screen.getByRole('button',{name:'Ask AI to review'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Pair and authorize'}));
 expect(grant).toHaveBeenCalledTimes(1);
 view.rerender(<MeetingPanel state={{connection:'connected',permission:'expired'}} onGrant={grant} onRequestReview={request}/>);
 expect(screen.getByText('Read permission expired')).toBeVisible();
 expect(screen.getByRole('button',{name:'Authorize reading'})).toBeDisabled();
 expect(request).not.toHaveBeenCalled();
});
