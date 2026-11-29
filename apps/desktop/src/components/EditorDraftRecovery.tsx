import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { useI18n } from "../i18n";
import { useTaskLifetime } from "./useTaskLifetime";
import ConfirmDialog from "./ConfirmDialog";

export default function EditorDraftRecovery({ onResume }: { onResume: (id: string, content: unknown) => void }) {
  const { locale } = useI18n();
  const zh = locale === "zh";
  const [items, setItems] = useState<Array<{ id: string; saved_at: number }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [discardId, setDiscardId] = useState<string | null>(null);
  const alive = useTaskLifetime();
  const actionRequest = useRef<AbortController | null>(null);
  useEffect(() => () => actionRequest.current?.abort(), []);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    void api.editorDrafts(controller.signal).then(result => { if (active) { setItems(result.items); setError(false); } }).catch(() => { if (active) setError(true); });
    return () => { active = false; controller.abort(); };
  }, [attempt]);
  async function act(id: string, resume: boolean) {
    setBusy(true); setError(false);
    try {
      if (resume) { actionRequest.current = new AbortController(); const content = await api.editorDraft(id, actionRequest.current.signal); if (alive.current) onResume(id, content); }
      else { await api.deleteEditorDraft(id); if (alive.current) { setItems(current => current.filter(item => item.id !== id)); setDiscardId(null); } }
    } catch { if (alive.current) setError(true); }
    finally { if (alive.current) setBusy(false); }
  }
  if (!items.length && !error) return null;
  return <section className="context-notice editor-draft-recovery" aria-label={zh ? "未完成的编辑" : "Unfinished edits"}>
    {items.length > 0 && <strong>{zh ? "你有未完成的编辑" : "You have unfinished edits"}</strong>}
    {items.map(item => <div className="button-row" key={item.id}>
      <span>{new Date(item.saved_at * 1000).toLocaleString()}</span>
      <button type="button" className="secondary" disabled={busy} onClick={() => void act(item.id, true)}>{zh ? "继续编辑" : "Resume editing"}</button>
      <button type="button" className="secondary" disabled={busy} onClick={() => setDiscardId(item.id)}>{zh ? "丢弃草稿" : "Discard draft"}</button>
    </div>)}
    {error && <div><p role="alert">{zh ? "未能读取或清除草稿，请重试。" : "Could not read or discard the draft. Try again."}</p><button className="secondary" type="button" disabled={busy} onClick={() => setAttempt(value => value + 1)}>{zh ? "重试" : "Retry"}</button></div>}
    <ConfirmDialog open={discardId !== null} busy={busy} idPrefix="discard-editor-checkpoint"
      title={zh ? "丢弃此草稿？" : "Discard this draft?"} message={zh ? "此草稿中未完成的编辑将被删除。" : "The unfinished edits in this draft will be deleted."}
      confirmLabel={zh ? "丢弃草稿" : "Discard draft"} variant="danger"
      onConfirm={() => { if (discardId) void act(discardId, false); }} onCancel={() => setDiscardId(null)} />
  </section>;
}
