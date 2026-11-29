import { useEffect, useId, useRef } from "react";
import type { HistoryConflictResult, PreviewIdentity } from "./undoConflictController";

const MAX_VISIBLE_OBJECTS = 5;
const MAX_VISIBLE_FIELDS = 4;

export function UndoConflictDialog({ result, preview, stale, error, onCancel, onConfirm, onRefresh }: {
  readonly result: HistoryConflictResult;
  readonly preview: PreviewIdentity;
  readonly stale: boolean;
  readonly error?: string | null;
  readonly onCancel: (preview: PreviewIdentity) => void;
  readonly onConfirm: (preview: PreviewIdentity) => void;
  readonly onRefresh: (preview: PreviewIdentity) => void;
}) {
  const headingId = useId();
  const copyId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const focusLeftPanelRef = useRef(false);
  useEffect(() => {
    if (result.status === "ready") return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    focusLeftPanelRef.current = false;
    cancelRef.current?.focus();
    return () => {
      if (!focusLeftPanelRef.current) previousFocus?.focus();
    };
  }, [result.status, preview.token, preview.revision]);
  if (result.status === "ready") return null;

  const unknown = result.status === "unknown";
  const actionLabel = preview.direction === "undo" ? "撤銷" : "重做";
  const heading = unknown ? `無法安全判斷${actionLabel}影響` : `${actionLabel}會影響 AI 修改`;
  const visible = result.affected.slice(0, MAX_VISIBLE_OBJECTS);
  const listTruncated = result.truncated || result.affected.length > MAX_VISIBLE_OBJECTS;
  const cancelLabel = unknown ? "關閉" : "取消";
  return (
    <div className="undo-conflict-panel">
      <section className="history-modal undo-conflict-dialog" role="dialog"
        aria-labelledby={headingId} aria-describedby={copyId}
        onBlurCapture={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
            focusLeftPanelRef.current = true;
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel(preview);
          }
        }}>
        <h4 id={headingId}>{heading}</h4>
        <p id={copyId}>
          {unknown
            ? "來源或影響範圍不完整，這次操作不會執行。請關閉後重新建立預覽。"
            : "這次操作會覆蓋下列較晚的 AI 修改。預設先取消；只有本次預覽仍有效時才能確認。"}
        </p>
        {!unknown && visible.length > 0 && <ul aria-label="實際受影響內容">
          {visible.map((item, index) => {
            const fields = item.fields.slice(0, MAX_VISIBLE_FIELDS);
            const omitted = item.fields.length - fields.length;
            return <li key={`${item.objectType}:${item.objectId ?? "appState"}:${index}`}>
              <strong>{item.objectType === "element" ? `物件 ${item.objectId}` : "畫布狀態"}</strong>
              {`：${fields.join("、")}`}
              {omitted > 0 ? `（另有 ${omitted} 個欄位）` : ""}
            </li>;
          })}
        </ul>}
        {!unknown && listTruncated && <p>顯示內容已限制；尚有其他受影響項目或欄位。</p>}
        {stale && <p role="alert">畫面或歷史已變更，舊確認不能使用。</p>}
        {error && <p role="alert">{error}</p>}
        <div className="history-modal-actions">
          <button ref={cancelRef} type="button" onClick={() => onCancel(preview)}>{cancelLabel}</button>
          {stale && !unknown
            ? <button ref={actionRef} type="button" onClick={() => onRefresh(preview)}>重新預覽</button>
            : !unknown && <button ref={actionRef} type="button" onClick={() => onConfirm(preview)}>仍要覆蓋</button>}
        </div>
      </section>
    </div>
  );
}
