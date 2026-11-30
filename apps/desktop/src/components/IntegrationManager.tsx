import { useCallback, useEffect, useMemo, useState } from "react";
import {
  api,
  type Integration,
  type IntegrationTestResult,
  type SyncPrefs,
  type SyncPreview,
} from "../api/client";
import { useI18n } from "../i18n";
import { useToast } from "./Toast";
import ConfirmDialog from "./ConfirmDialog";
import PathPicker from "./PathPicker";
import { useTaskLifetime } from "./useTaskLifetime";
import { SyncPreviewDetails } from "../pages/SyncPanel";
import SyncResultSummary, { type SyncResultData } from "./SyncResultSummary";

const copy = {
  zh: {
    title: "可选的密码服务",
    hint: "不连接也可以使用。选择一个服务后，再按步骤完成设置。",
    loading: "加载连接…",
    notSet: "未设置",
    readyToEnable: "待确认启用",
    enabled: "已启用",
    select: "设置此连接",
    change: "继续设置",
    close: "收起",
    steps: ["配置并测试", "查看变更", "确认导入并启用"],
    toolReady: "已找到官方连接工具",
    toolMissing: "缺少官方连接工具。请先按该服务的官方说明安装。",
    save: "保存配置",
    configure: "配置并查看变更",
    saving: "正在保存…",
    preview: "预览首次导入",
    previewing: "正在生成预览…",
    enable: "确认导入并启用",
    enabling: "正在启用…",
    clear: "清除连接",
    clearTitle: "清除这个连接？",
    clearMessage: "将清除这台设备保存的连接配置。保险库中的密码不会被删除。",
    stored: "已安全保存；留空则保持不变",
    required: "必填",
    saved: "连接配置已保存",
    cleared: "连接配置已清除",
    enabledDone: "连接已启用。",
    enableOnly: "仅启用，暂不导入",
    confirmChanges: "确认导入",
    reviewDeletes: "我已查看这些删除操作",
    stale: "变更已更新，请核对后再次确认。",
    importIncomplete: "连接已启用，但部分账号未导入。请检查结果并重新预览。",
    previewSummary: "只读预览",
    noChanges: "没有需要导入的条目。",
    technical: "连接高级设置",
    hideTechnical: "隐藏连接高级设置",
    technicalSource: "配置来源",
    advancedSaved: "高级连接设置已保存",
    defaultLocation: "默认同步位置",
    thisDevice: "这台设备",
    conflictHandling: "两处修改时",
    askEveryTime: "每次让我选择",
    followDefault: "使用默认同步位置",
    autoPush: "保存密码后在后台同步",
    autoPull: "检查连接时获取更新",
  },
  en: {
    title: "Optional password services",
    hint: "You can use the app without a connection. Choose one service, then follow the setup steps.",
    loading: "Loading connections…",
    notSet: "Not set up",
    readyToEnable: "Ready to enable",
    enabled: "Enabled",
    select: "Set up this connection",
    change: "Continue setup",
    close: "Collapse",
    steps: ["Configure and test", "Review changes", "Import and enable"],
    toolReady: "Official connection tool found",
    toolMissing: "The official connection tool is missing. Install it using the service's official instructions.",
    save: "Save configuration",
    configure: "Configure and review changes",
    saving: "Saving…",
    preview: "Preview first import",
    previewing: "Building preview…",
    enable: "Confirm import and enable",
    enabling: "Enabling…",
    clear: "Clear connection",
    clearTitle: "Clear this connection?",
    clearMessage: "This clears connection settings saved on this device. Passwords in the vault are not deleted.",
    stored: "Stored securely; leave blank to keep it",
    required: "required",
    saved: "Connection configuration saved",
    cleared: "Connection configuration cleared",
    enabledDone: "Connection enabled.",
    enableOnly: "Enable without importing",
    confirmChanges: "Confirm import",
    reviewDeletes: "I reviewed these deletion operations",
    stale: "The changes were refreshed. Review them before confirming again.",
    importIncomplete: "The connection is enabled, but some accounts were not imported. Check the results and preview again.",
    previewSummary: "Read-only preview",
    noChanges: "No entries need to be imported.",
    technical: "Connection advanced settings",
    hideTechnical: "Hide connection advanced settings",
    technicalSource: "Configuration source",
    advancedSaved: "Advanced connection settings saved",
    defaultLocation: "Default sync location",
    thisDevice: "This device",
    conflictHandling: "When both locations changed",
    askEveryTime: "Ask me each time",
    followDefault: "Use the default sync location",
    autoPush: "Sync in the background after saving a password",
    autoPull: "Check for updates when reviewing connections",
  },
} as const;

function initialDrafts(items: Integration[]) {
  return Object.fromEntries(items.map((item) => [
    item.source,
    Object.fromEntries(item.fields.map((field) => [field.key, field.secret ? "" : field.value])),
  ]));
}

function enabledSources(prefs: SyncPrefs, items: Integration[]): string[] {
  if (prefs.enabled_sources == null) {
    return items.filter((item) => item.configured).map((item) => item.source);
  }
  return prefs.enabled_sources;
}

export default function IntegrationManager({ onDirtyChange, onSavingChange, onSyncDone }: { onDirtyChange?: (value: boolean) => void; onSavingChange?: (value: boolean) => void; onSyncDone?: () => void }) {
  const alive = useTaskLifetime();
  const { locale } = useI18n();
  const text = copy[locale];
  const { showToast } = useToast();
  const [items, setItems] = useState<Integration[]>([]);
  const [savedPrefs, setSavedPrefs] = useState<SyncPrefs | null>(null);
  const [prefs, setPrefs] = useState<SyncPrefs | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, IntegrationTestResult>>({});
  const [preview, setPreview] = useState<SyncPreview | null>(null);
  const [result, setResult] = useState<SyncResultData | null>(null);
  const [deletionsReviewed, setDeletionsReviewed] = useState(false);
  const [showSelectedTechnical, setShowSelectedTechnical] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [clearSource, setClearSource] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [connections, syncPrefs] = await Promise.all([api.integrations(), api.getPrefs()]);
      if (!alive.current) return;
      setItems(connections);
      setDrafts(initialDrafts(connections));
      setPrefs(syncPrefs); setSavedPrefs(syncPrefs);
    } catch (loadError) {
      if (!alive.current) return;
      setError(String(loadError).replace(/^Error:\s*/, ""));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const bySource = useMemo(
    () => Object.fromEntries(items.map((item) => [item.source, item])),
    [items],
  );
  const dirty = JSON.stringify(drafts) !== JSON.stringify(initialDrafts(items)) || JSON.stringify(prefs) !== JSON.stringify(savedPrefs);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => { onSavingChange?.(busy !== null); }, [busy, onSavingChange]);
  useEffect(() => () => { onDirtyChange?.(false); onSavingChange?.(false); }, [onDirtyChange, onSavingChange]);
  const selectedItem = selected ? bySource[selected] : undefined;
  const enabled = new Set(prefs ? enabledSources(prefs, items) : []);

  function updateDraft(source: string, key: string, value: string) {
    setPreview(null); setResult(null); setDeletionsReviewed(false);
    setTests(previous => { const next = { ...previous }; delete next[source]; return next; });
    setDrafts((previous) => ({
      ...previous,
      [source]: { ...(previous[source] || {}), [key]: value },
    }));
  }

  function replaceItem(updated: Integration) {
    setItems((previous) => previous.map((item) => item.source === updated.source ? updated : item));
    setDrafts((previous) => ({
      ...previous,
      [updated.source]: Object.fromEntries(
        updated.fields.map((field) => [field.key, field.secret ? "" : field.value]),
      ),
    }));
  }

  async function save(source: string) {
    const item = bySource[source];
    if (!item) return;
    setBusy(`save:${source}`);
    setError("");
    try {
      const values: Record<string, string> = {};
      for (const field of item.fields) {
        const value = drafts[source]?.[field.key] ?? "";
        if (!field.secret || value) values[field.key] = value;
      }
      const updated = await api.saveIntegration(source, values);
      if (!alive.current) return;
      replaceItem(updated);
      setPreview(null); setResult(null); setDeletionsReviewed(false);
      const tested = await api.testIntegration(source);
      if (!alive.current) return;
      setTests(previous => ({ ...previous, [source]: tested }));
      if (!tested.available) return;
      const plan = await api.previewSync(true, false, [source]);
      if (alive.current) setPreview(plan);
    } catch (saveError) {
      if (!alive.current) return;
      const message = String(saveError).replace(/^Error:\s*/, "");
      setError(message);
      showToast(message, "error");
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  async function previewImport(source: string) {
    setBusy(`preview:${source}`);
    setError("");
    try {
      const result = await api.previewSync(true, false, [source]);
      if (!alive.current) return;
      setPreview(result); setDeletionsReviewed(false); setResult(null);
    } catch (previewError) {
      if (!alive.current) return;
      const message = String(previewError).replace(/^Error:\s*/, "");
      setError(message);
      showToast(message, "error");
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  async function enableConnection(source: string, importChanges: boolean) {
    if (!savedPrefs || (importChanges && (!preview || (preview.destructive_count > 0 && !deletionsReviewed)))) return;
    setBusy(`enable:${source}`); setError("");
    try {
      if (importChanges) {
        const outcome = await api.executeSync(preview!.preview_token, true) as SyncResultData;
        if (!alive.current) return;
        setResult(outcome);
        if (outcome.errors?.length || outcome.operations?.some(operation => operation.status === "failed" || operation.status === "pending_verification")) {
          setError(text.importIncomplete);
        }
        onSyncDone?.();
      } else {
        const nextEnabled = Array.from(new Set([...enabledSources(savedPrefs, items), source]));
        await api.savePrefs({ enabled_sources: nextEnabled });
      }
      if (!alive.current) return;
      const saved = await api.getPrefs();
      if (!alive.current) return;
      setPrefs(saved); setSavedPrefs(saved); setPreview(null);
      if (!importChanges) showToast(text.enabledDone);
    } catch (enableError) {
      if (!alive.current) return;
      setPreview(null);
      const message = String(enableError).replace(/^Error:\s*/, "");
      // An unexpected error can happen after the server has enabled the source.
      // Read back the persisted preference instead of leaving the status stale.
      let connectionEnabled = false;
      if (importChanges) {
        try {
          const current = await api.getPrefs();
          if (!alive.current) return;
          setPrefs(current); setSavedPrefs(current);
          connectionEnabled = enabledSources(current, items).includes(source);
        } catch { /* Preserve the original failure and allow a later refresh. */ }
      }
      const stalePreview = /preview|state changed|became unavailable/i.test(message);
      setError(connectionEnabled && !stalePreview ? `${text.importIncomplete} ${message}` : message);
      if (importChanges && stalePreview) {
        try {
          const fresh = await api.previewSync(true, false, [source]);
          if (alive.current) { setPreview(fresh); setDeletionsReviewed(false); setError(text.stale); }
        } catch (refreshError) { if (alive.current) setError(String(refreshError).replace(/^Error:\s*/, "")); }
      }
    } finally { if (alive.current) setBusy(null); }
  }

  async function clearConnection() {
    if (!clearSource) return;
    const source = clearSource;
    setClearSource(null);
    setBusy(`clear:${source}`);
    try {
      const updated = await api.clearIntegration(source);
      if (!alive.current) return;
      replaceItem(updated);
      setPreview(null);
      setTests((previous) => {
        const next = { ...previous };
        delete next[source];
        return next;
      });
      showToast(text.cleared);
    } catch (clearError) {
      if (!alive.current) return;
      const message = String(clearError).replace(/^Error:\s*/, "");
      setError(message);
      showToast(message, "error");
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  async function saveAdvanced() {
    if (!prefs) return;
    setBusy("advanced");
    try {
      const saved = await api.savePrefs(prefs);
      if (!alive.current) return;
      setPrefs(saved); setSavedPrefs(saved);
      showToast(text.advancedSaved);
    } catch (advancedError) {
      if (!alive.current) return;
      const message = String(advancedError).replace(/^Error:\s*/, "");
      setError(message);
      showToast(message, "error");
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  function toggleEnabled(source: string, checked: boolean) {
    if (!prefs) return;
    const next = new Set(enabledSources(prefs, items));
    if (checked) next.add(source);
    else next.delete(source);
    setPrefs({
      ...prefs,
      enabled_sources: Array.from(next),
      primary: prefs.primary !== "local" && !next.has(prefs.primary) ? "local" : prefs.primary,
    });
  }

  return (
    <section className="settings-section" aria-labelledby="integration-heading">
      <ConfirmDialog
        open={clearSource !== null}
        title={text.clearTitle}
        message={text.clearMessage}
        confirmLabel={text.clear}
        variant="danger"
        onConfirm={clearConnection}
        onCancel={() => setClearSource(null)}
      />
      <fieldset className="form-controls" disabled={busy !== null}>
      <h3 id="integration-heading" className="section-title">{text.title}</h3>
      <p className="field-hint">{text.hint}</p>

      {loading ? (
        <div className="loading-state">{text.loading}</div>
      ) : (
        <div className="connection-card-grid">
          {items.map((item) => {
            const isEnabled = enabled.has(item.source);
            const status = isEnabled ? text.enabled : item.configured ? text.readyToEnable : text.notSet;
            return (
              <article className={`connection-card${selected === item.source ? " selected" : ""}`} key={item.source}>
                <h4>{item.label}</h4>
                <p>{status}</p>
                <button
                  type="button"
                  className={selected === item.source ? "secondary" : "primary"}
                  aria-pressed={selected === item.source}
                  onClick={() => {
                    setSelected(selected === item.source ? null : item.source);
                    setShowSelectedTechnical(false); setPreview(null); setResult(null); setDeletionsReviewed(false);
                  }}
                >
                  {selected === item.source ? text.close : item.configured ? text.change : text.select}
                </button>
              </article>
            );
          })}
        </div>
      )}

      {selectedItem && (
        <section className="connection-wizard" aria-labelledby="connection-wizard-heading">
          <h4 id="connection-wizard-heading">{selectedItem.label}</h4>
          <ol className="connection-steps">
            {text.steps.map((step, index) => <li key={step}><span>{index + 1}</span>{step}</li>)}
          </ol>

          <div className={selectedItem.cli_installed ? "success" : "context-notice context-notice-warning"} role="status">
            {selectedItem.cli_installed ? text.toolReady : text.toolMissing}
          </div>

          {selectedItem.fields.map((field) => {
            const pathMode = field.key === "database_path"
              ? "file"
              : field.key.endsWith("_path")
                ? "directory"
                : null;
            if (pathMode) {
              return (
                <PathPicker
                  key={field.key}
                  id={`${selectedItem.source}-${field.key}`}
                  label={`${field.label} ${field.required ? `(${text.required})` : ""}`.trim()}
                  mode={pathMode}
                  value={drafts[selectedItem.source]?.[field.key] ?? ""}
                  onChange={(value) => updateDraft(selectedItem.source, field.key, value)}
                  extensions={field.key === "database_path" ? ["kdbx"] : undefined}
                  required={field.required}
                  hint={showSelectedTechnical && field.origin ? `${text.technicalSource}: ${field.origin}` : undefined}
                />
              );
            }
            return (
              <div className="field" key={field.key}>
                <label className="field-label" htmlFor={`${selectedItem.source}-${field.key}`}>
                  {field.label} {field.required ? `(${text.required})` : ""}
                </label>
                <input
                  id={`${selectedItem.source}-${field.key}`}
                  type={field.secret ? "password" : "text"}
                  value={drafts[selectedItem.source]?.[field.key] ?? ""}
                  onChange={(event) => updateDraft(selectedItem.source, field.key, event.target.value)}
                  placeholder={field.secret && field.present ? text.stored : ""}
                  autoComplete="off"
                />
                {showSelectedTechnical && field.origin && (
                  <p className="field-hint">{text.technicalSource}: {field.origin}</p>
                )}
              </div>
            );
          })}

          <div className="button-row">
            <button type="button" className="secondary" disabled={busy !== null} onClick={() => save(selectedItem.source)}>
              {busy === `save:${selectedItem.source}` ? text.saving : text.configure}
            </button>
            {tests[selectedItem.source]?.available && !preview && <button type="button" className="secondary" onClick={() => previewImport(selectedItem.source)}>{text.preview}</button>}
          </div>

          {tests[selectedItem.source] && (
            <div className={tests[selectedItem.source].available ? "success" : "error"} role="status">
              {tests[selectedItem.source].message}
            </div>
          )}

          {preview && preview.sources.includes(selectedItem.source) && (
            <section className="connection-import-preview" aria-label={text.previewSummary}>
              <SyncPreviewDetails preview={preview} />
              {preview.operations.length === 0 && <p>{text.noChanges}</p>}
              {preview.destructive_count > 0 && <label className="checkbox-field"><input type="checkbox" checked={deletionsReviewed} onChange={event => setDeletionsReviewed(event.target.checked)} />{text.reviewDeletes}</label>}
              <button type="button" className="primary" disabled={busy !== null || preview.totals.unavailable_sources > 0 || (preview.destructive_count > 0 && !deletionsReviewed)} onClick={() => enableConnection(selectedItem.source, true)}>
                {busy === `enable:${selectedItem.source}` ? text.enabling : enabled.has(selectedItem.source) ? text.confirmChanges : text.enable}
              </button>
            </section>
          )}
          {!enabled.has(selectedItem.source) && tests[selectedItem.source]?.configured && <button type="button" className="secondary" onClick={() => enableConnection(selectedItem.source, false)}>{text.enableOnly}</button>}
          {result && <SyncResultSummary result={result} />}

          <div className="button-row">
            <button type="button" className="ghost" onClick={() => setShowSelectedTechnical((value) => !value)} aria-expanded={showSelectedTechnical}>
              {showSelectedTechnical ? text.hideTechnical : text.technical}
            </button>
            {selectedItem.configured && (
              <button type="button" className="danger" disabled={busy !== null} onClick={() => setClearSource(selectedItem.source)}>
                {text.clear}
              </button>
            )}
          </div>
          {showSelectedTechnical && (
            <div className="result-panel">
              <div>Source ID: {selectedItem.source}</div>
              <div>CLI: {selectedItem.cli_installed ? "available" : "missing"}</div>
            </div>
          )}
        </section>
      )}

      <button type="button" className="ghost" onClick={() => setShowAdvanced((value) => !value)} aria-expanded={showAdvanced}>
        {showAdvanced ? text.hideTechnical : text.technical}
      </button>
      {showAdvanced && prefs && (
        <section className="connection-advanced" aria-label={text.technical}>
          {items.map((item) => (
            <label className="checkbox-field" key={`enabled-${item.source}`}>
              <input type="checkbox" checked={enabled.has(item.source)} onChange={(event) => toggleEnabled(item.source, event.target.checked)} />
              <span>{item.label}</span>
            </label>
          ))}
          <div className="field">
            <label className="field-label" htmlFor="connection-primary">{text.defaultLocation}</label>
            <select id="connection-primary" value={prefs.primary} onChange={(event) => setPrefs({ ...prefs, primary: event.target.value })}>
              <option value="local">{text.thisDevice}</option>
              {items.filter((item) => enabled.has(item.source)).map((item) => <option value={item.source} key={item.source}>{item.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="connection-conflict">{text.conflictHandling}</label>
            <select id="connection-conflict" value={prefs.conflict_default} onChange={(event) => setPrefs({ ...prefs, conflict_default: event.target.value })}>
              <option value="manual">{text.askEveryTime}</option>
              <option value="primary">{text.followDefault}</option>
            </select>
          </div>
          <label className="checkbox-field">
            <input type="checkbox" checked={prefs.auto_push_on_edit} onChange={(event) => setPrefs({ ...prefs, auto_push_on_edit: event.target.checked })} />
            <span>{text.autoPush}</span>
          </label>
          <label className="checkbox-field">
            <input type="checkbox" checked={prefs.auto_pull_on_sync} onChange={(event) => setPrefs({ ...prefs, auto_pull_on_sync: event.target.checked })} />
            <span>{text.autoPull}</span>
          </label>
          <button type="button" className="secondary" disabled={busy !== null} onClick={saveAdvanced}>{text.save}</button>
        </section>
      )}

      {error && <div className="error" role="alert">{error}</div>}
      </fieldset>
    </section>
  );
}
