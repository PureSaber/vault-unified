import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";

export type DraftActions = { stop: () => Promise<void>; resume: () => void; discard: () => Promise<void> };

/** Serialize writes so slow attachment encoding cannot replace a newer edit. */
export function useEncryptedDraft(id: string, enabled: boolean, dirty: boolean, snapshot: () => Promise<unknown>, onActions?: (actions: DraftActions | null) => void) {
  const [status, setStatus] = useState<"saving" | "saved" | "error" | "">("");
  const [attempt, setAttempt] = useState(0);
  const active = useRef(true);
  const stopped = useRef(false);
  const queue = useRef(Promise.resolve());
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const revision = useRef(0);
  useEffect(() => {
    active.current = true;
    stopped.current = false;
    const stop = async () => { stopped.current = true; ++revision.current; await queue.current; };
    const resume = () => { stopped.current = false; if (active.current) setAttempt(value => value + 1); };
    onActions?.({ stop, resume, discard: async () => {
      await stop();
      try { await api.deleteEditorDraft(id); }
      catch (error) { resume(); throw error; }
    } });
    return () => { active.current = false; stopped.current = true; ++revision.current; onActions?.(null); };
  }, [id, onActions]);
  useEffect(() => {
    if (!enabled || stopped.current) return;
    const stamp = ++revision.current;
    setStatus(dirty ? "saving" : "");
    const timer = window.setTimeout(() => {
      queue.current = queue.current.then(async () => {
        if (!active.current || stopped.current || stamp !== revision.current) return;
        if (!dirty) { await api.deleteEditorDraft(id); if (active.current) setStatus(""); return; }
        const content = await latest.current();
        if (!active.current || stopped.current || stamp !== revision.current) return;
        await api.saveEditorDraft(id, content);
        if (active.current && stamp === revision.current) setStatus("saved");
      }).catch(() => { if (active.current) setStatus("error"); });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [id, enabled, dirty, snapshot, attempt]);
  return status;
}
