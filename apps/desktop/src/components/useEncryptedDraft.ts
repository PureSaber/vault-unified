import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";

export type DraftActions = { stop: () => Promise<void>; flush: () => Promise<boolean>; canPreserve: () => boolean | null; resume: () => void; discard: () => Promise<void> };

/** Serialize writes so slow attachment encoding cannot replace a newer edit. */
export function useEncryptedDraft(id: string, enabled: boolean | null, dirty: boolean, snapshot: () => Promise<unknown>, onActions?: (actions: DraftActions | null) => void) {
  const [status, setStatus] = useState<"saving" | "saved" | "error" | "">("");
  const [attempt, setAttempt] = useState(0);
  const active = useRef(true);
  const stopped = useRef(false);
  const queue = useRef(Promise.resolve());
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const state = useRef({ enabled, dirty });
  state.current = { enabled, dirty };
  const revision = useRef(0);
  useEffect(() => {
    active.current = true;
    stopped.current = false;
    const stop = async () => { stopped.current = true; ++revision.current; await queue.current; };
    const resume = () => { stopped.current = false; if (active.current) setAttempt(value => value + 1); };
    const locked = () => { active.current = false; stopped.current = true; ++revision.current; };
    window.addEventListener("vault-ui-locked", locked);
    const flush = async () => {
      await stop();
      if (!active.current) throw new Error("The editor was locked");
      if (!state.current.enabled) {
        if (!state.current.dirty) return true;
        // The format probe may still be loading when the user immediately locks.
        if ((await api.payloadFormat()).version < 3) return false;
        if (!active.current) throw new Error("The editor was locked");
      }
      const stamp = revision.current;
      setStatus("saving");
      try {
        if (state.current.dirty) {
          const content = await latest.current();
          if (!active.current || stamp !== revision.current) throw new Error("The editor was locked");
          await api.saveEditorDraft(id, content);
        } else {
          await api.deleteEditorDraft(id);
        }
        if (!active.current || stamp !== revision.current) throw new Error("The editor was locked");
        setStatus("saved");
        return true;
      } catch (error) { if (active.current) setStatus("error"); throw error; }
    };
    onActions?.({ stop, flush, resume, canPreserve: () => state.current.enabled, discard: async () => {
      await stop();
      try { await api.deleteEditorDraft(id); }
      catch (error) { resume(); throw error; }
    } });
    return () => { locked(); window.removeEventListener("vault-ui-locked", locked); onActions?.(null); };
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
