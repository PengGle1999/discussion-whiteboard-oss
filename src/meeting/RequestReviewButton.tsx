import { useUiLanguage } from '../i18n/language'
import { useEffect, useRef, useState } from 'react';

export function RequestReviewButton({ ready, onRequest }: Readonly<{
  ready: boolean;
  onRequest?: () => Promise<void>;
}>) {
  const { t } = useUiLanguage()
  const [status, setStatus] = useState<'idle' | 'pending' | 'queued' | 'failed'>('idle');
  const inFlight = useRef(false);
  const epoch = useRef(0);
  useEffect(() => {
    epoch.current++;
    setStatus('idle');
    return () => { epoch.current++; };
  }, [ready, onRequest]);
  const request = async () => {
    if (!ready || !onRequest || inFlight.current) return;
    const current = epoch.current;
    inFlight.current = true;
    setStatus('pending');
    try {
      await onRequest();
      if (current === epoch.current) setStatus('queued');
    } catch {
      if (current === epoch.current) setStatus('failed');
    } finally { inFlight.current = false; }
  };
  return <div className="meeting-review-action">
    <button type="button" disabled={!ready || !onRequest || status === 'pending'} onClick={() => { void request(); }}
      title={t("通知原對話查看最新白板，不變更新增或修改權限")}>{status === 'pending' ? t("正在送出…") : t("請 AI 查看")}</button>
    {!ready && <small>{t("需先連線並開啟讀取授權。")}</small>}
    {ready && status === 'queued' && <small role="status">{t("通知已排入佇列，不代表 AI 已讀取。")}</small>}
    {ready && status === 'failed' && <small role="alert">{t("未能送出通知；請確認連線與授權。不會自動重試。")}</small>}
  </div>;
}
