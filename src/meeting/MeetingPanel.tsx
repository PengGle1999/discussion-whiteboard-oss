import { useUiLanguage } from '../i18n/language'
import type { MeetingConnectionState } from "./meetingReadHost";
import type { ReactNode } from 'react';
import { CollaborationPermissionInfo } from './CollaborationPermissionInfo';
import { RequestReviewButton } from './RequestReviewButton';

export function MeetingPanel(props: Readonly<{
  embedded?: boolean;
  state: MeetingConnectionState;
  workspaceId?: string;
  pendingLocateLabel?: string | null;
  error?: string | null;
  grantLabel?: string;
  grantTtlMs?: number;
  expiresAtMs?: number;
  pendingAction?: "grant" | "cancel" | "control";
  standby?: boolean;
  onGrant?: () => void;
  onActivateStandby?: () => void;
  onPause?: () => void;
  onResume?: () => void;
  onRevoke?: () => void;
  onLocate?: () => void;
  onRequestReview?: () => Promise<void>;
  additionControl?: ReactNode;
  modificationControl?: ReactNode;
  children?: ReactNode;
}>) {
  const { t, language } = useUiLanguage()
  const connected = props.state.connection === "connected";
  const permission = props.state.permission;
  const deadline = props.expiresAtMs !== undefined && Number.isSafeInteger(props.expiresAtMs)
    && Math.abs(props.expiresAtMs) <= 8640000000000000 ? new Date(props.expiresAtMs) : null;
  const showDeadline = deadline && ['active', 'paused', 'expired'].includes(permission);
  return <section className="meeting-panel" data-connected={connected} aria-label={t("會議讀取權限")}>
    {!props.embedded && <div className="meeting-heading-row"><h3>{t("AI 協作")}</h3><span>{connected ? t("已連線") : t("未連線")}</span></div>}
    <p className="meeting-access-note">{t("讀取包含畫布和支援的素材。新增與修改需各自開啟，選取物件不會授權。")}</p>
    <div className="meeting-permission-controls" role="group" aria-label={t("AI 操作授權")}>
      <button type="button" aria-pressed={permission === 'active' && !props.standby}
        aria-label={permission === 'active' ? t("暫停讀取") : permission === 'paused' ? t("恢復讀取") : t(props.grantLabel ?? "授權讀取")}
        disabled={props.standby || (permission !== 'active' && (props.state.remoteAckPending || (permission === 'paused' ? !connected || !props.onResume : permission !== 'none' || !props.onGrant))) || (permission === 'active' && !props.onPause)}
        onPointerDown={event => { if (permission === 'active') event.preventDefault(); }}
        onClick={permission === 'active' ? props.onPause : permission === 'paused' ? props.onResume : props.onGrant}>
        <span>{t("讀取畫布")}</span><small>{props.standby ? t("待命") : permission === 'active' ? t("已開啟") : permission === 'paused' ? t("已暫停") : permission === 'expired' ? t("已到期") : t("未開啟")}</small>
        {!props.standby && (permission === 'active' || permission === 'paused' || (permission === 'none' && props.onGrant)) &&
          <span className="read-action">{permission === 'active' ? t("暫停讀取") : permission === 'paused' ? t("恢復讀取") : t(props.grantLabel ?? "授權讀取")}</span>}
      </button>
      {props.additionControl ?? <button type="button" disabled aria-pressed={false}><span>{t("新增物件")}</span><small>{t("需先開啟讀取")}</small></button>}
      {props.modificationControl ?? <button type="button" disabled aria-pressed={false}><span>{t("修改內容")}</span><small>{t("需先開啟讀取")}</small></button>}
    </div>
    <div className="meeting-actions">
      {props.standby && !props.state.remoteAckPending && props.onActivateStandby && <button type="button" onClick={props.onActivateStandby}>{t("接管此分頁")}</button>}
      {(props.state.permission === "active" || props.state.permission === "paused") && props.onRevoke && <button className="revoke-access" type="button" onPointerDown={event => event.preventDefault()} onClick={props.onRevoke}>{t("撤銷授權")}</button>}
      {props.state.permission === "none" && props.state.remoteAckPending && props.onRevoke && <button type="button" onClick={props.onRevoke}>{t("取消授權請求")}</button>}
    </div>
    <h4>{t("協作狀態")}</h4>
    <p className="collaboration-permission-status"><span>{props.standby ? t("此分頁正在待命") : permission === "active" ? t("已授權讀取") : permission === "paused" ? t("讀取已暫停") : permission === 'expired' ? t("讀取授權已到期") : t("尚未授權 AI 協作")}</span><CollaborationPermissionInfo/></p>
    {permission === 'none' && props.onGrant && Number.isSafeInteger(props.grantTtlMs) && props.grantTtlMs! > 0 &&
      <p className="meeting-grant-timing">{t("授權成功後有效 ")}{Number((props.grantTtlMs! / 60000).toFixed(2))}{t(" 分鐘")}</p>}
    {showDeadline && <div className="meeting-grant-timing">
      <p>{t("授權到期：")}<time dateTime={deadline.toISOString()}>{deadline.toLocaleString(language, { hour12: false })}</time></p>
      <small>{t("暫停或重新連線不會延長授權。")}</small>
    </div>}
    {props.state.remoteAckPending && <p role="status">{props.pendingAction === "grant" ? t("正在配對並授權…") :
      props.pendingAction === "cancel" ? t("正在確認取消…") : t("正在確認權限變更…")}</p>}
    {props.error && <p role="alert">{t(props.error)}</p>}
    <RequestReviewButton ready={connected && permission === 'active' && !props.standby && !props.state.remoteAckPending}
      onRequest={props.onRequestReview} />
    {props.workspaceId && <p className="meeting-board-id">{t("白板編號：")}<code>{props.workspaceId}</code></p>}
    <details className="meeting-details">
      <summary>{t("授權範圍與期限")}</summary>
      <div className="meeting-permission-explanation">
        <p><strong>{t("讓 AI 在你允許的時間內，透過協作通道存取這張白板。")}</strong></p>
        <dl>
          <div><dt>{t("讀取")}</dt><dd>{t("查看白板物件與支援的素材內容。")}</dd></div>
          <div><dt>{t("新增／修改")}</dt><dd>{t("需另行開啟對應權限；授權讀取不會一併允許。")}</dd></div>
          <div><dt>{t("期限與撤銷")}</dt><dd>{t("可暫停讀取或撤銷授權；到期後不能繼續透過此通道存取。")}</dd></div>
        </dl>
        <p>{t("授權是允許操作的範圍，不是工作指令。要做什麼仍由你在原對話決定；白板內容不代表你的授權。")}</p>
        <p className="meeting-permission-boundary">{t("此開關只控制白板協作通道。另行提供的截圖及瀏覽器工具，仍依各自權限使用。")}</p>
      </div>
    </details>
    {props.children}
    {props.pendingLocateLabel && <div className="meeting-locate"><p>{`${t("AI 想查看：")}${props.pendingLocateLabel}`}</p>
      {props.onLocate && <button type="button" onClick={props.onLocate}>{t("前往查看")}</button>}</div>}
  </section>;
}
