import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { Frame, Page, Request, Response } from "@playwright/test";
import { testData } from "./test-data";

/** Real isolated API, with only Tauri's runtime-config handoff substituted. */
export async function startGeneratedSidecar(page: Page, options: { oldPayload?: boolean; personalSync?: boolean; sharing?: boolean; nativeHarness?: boolean; integrations?: boolean } = {}) {
  const root = resolve(process.cwd(), "../..");
  const directory = await mkdtemp(join(tmpdir(), "vault-renderer-generated-"));
  let child: ChildProcess | undefined;
  let apiOrigin = "";
  const pending = new Set<Request>();
  let changed = () => {};
  const started = (request: Request) => { pending.add(request); changed(); };
  const finished = (request: Request) => { pending.delete(request); changed(); };
  // A reload can detach the old document before its page-level finished event.
  // Observe the response completion too; both paths require the request to finish.
  const responded = (response: Response) => { void response.finished().then(() => finished(response.request()), () => finished(response.request())); };
  // A request still waiting for its response when a new document commits (for
  // example the reload after a format upgrade) is cancelled by the browser,
  // sometimes without any finished event. Forget the previous document's requests.
  // Only a main-frame document request starts a new document; hash changes and
  // history.replaceState keep the same document and its requests.
  let generation = 0;
  let committed = 0;
  const generations = new WeakMap<Request, number>();
  const mainDocument = (request: Request) => {
    try { return request.isNavigationRequest() && request.frame() === page.mainFrame(); } catch { return false; }
  };
  const tracked = (request: Request) => {
    if (mainDocument(request)) generation += 1;
    generations.set(request, generation);
    started(request);
  };
  const navigated = (frame: Frame) => {
    if (frame !== page.mainFrame() || committed === generation) return;
    committed = generation;
    for (const request of [...pending]) {
      if ((generations.get(request) ?? generation) < generation) pending.delete(request);
    }
    changed();
  };
  page.on("framenavigated", navigated);
  page.on("request", tracked);
  page.on("requestfinished", finished);
  page.on("requestfailed", finished);
  page.on("response", responded);
  const drain = async () => {
    // waitForLoadState can reuse an earlier idle state. Observe a fresh quiet
    // interval instead, so cancellation and unlock effects finish before exit.
    if (!page.isClosed()) await new Promise<void>((accept, reject) => {
      let quiet: ReturnType<typeof setTimeout> | undefined;
      const deadline = setTimeout(() => {
        clearTimeout(quiet);
        changed = () => {};
        const requests = [...pending].map(request => `${request.method()} ${new URL(request.url()).pathname} (end=${request.timing().responseEnd}, failed=${Boolean(request.failure())})`).join(", ");
        reject(new Error(`Generated API still has pending renderer requests: ${requests}`));
      }, 5000);
      changed = () => {
        clearTimeout(quiet);
        if (!pending.size) quiet = setTimeout(() => {
          clearTimeout(deadline);
          changed = () => {};
          accept();
        }, 500);
      };
      changed();
    });
  };
  const stop = async () => {
    let stopError: unknown;
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((accept) => child!.once("exit", () => accept()));
      try {
        await drain();
        // Background polls (passkey and browser-connect approvals) can start right
        // after the final quiet period. Hold them unanswered instead of letting
        // them reach the exiting process, where a reset would read as an app error.
        if (!page.isClosed() && apiOrigin) await page.route(`${apiOrigin}/**`, () => {}).catch(() => {});
      } catch (error) {
        stopError = error;
      } finally {
        child.kill();
        await exited;
        page.off("request", tracked);
        page.off("framenavigated", navigated);
        page.off("requestfinished", finished);
        page.off("requestfailed", finished);
        page.off("response", responded);
      }
    }
    const target = resolve(directory);
    if (dirname(target) !== resolve(tmpdir()) || !basename(target).startsWith("vault-renderer-generated-")) {
      throw new Error("Generated test directory is outside its cleanup boundary");
    }
    if (options.personalSync || options.sharing) {
      await new Promise<void>((accept, reject) => {
        const cleanup = spawn(join(root, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python"), [join(root, "apps/desktop/tests/live/cleanup-generated-sync.py"), directory], {
          cwd: directory, windowsHide: true, stdio: "ignore", env: { ...process.env, PYTHONPATH: join(root, "src"), UI_GENERATED_SYNC_MASTER: testData.masterPassword },
        });
        cleanup.once("error", () => reject(new Error("Generated sync credential cleanup could not start")));
        cleanup.once("exit", code => code === 0 ? accept() : reject(new Error("Generated sync credential cleanup failed; isolated files retained")));
      });
    }
    if (stopError) throw stopError;
    await rm(target, { recursive: true, force: true, maxRetries: 3 });
  };
  try {
    child = spawn(join(root, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python"),
      options.oldPayload ? ["-c", "import os; from pathlib import Path; from vault_unified.v3_crypto import create_v3_file; create_v3_file(Path(os.environ['VAULT_FILE']), os.environ['UI_TEST_MASTER_PASSWORD'], {'version': 2, 'entries': {}}); from vault_unified.api.app import main; main()"] : options.integrations ? ["-c", "import runpy,sys; runpy.run_path(sys.argv[1], run_name='__main__')", join(root, "tests/helpers/integration_setup_fixture.py")] : ["-m", "vault_unified.api.app"], {
        cwd: directory, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env, PYTHONPATH: join(root, "src"), PYTHONUNBUFFERED: "1",
          VAULT_API_BOOTSTRAP_SECRET: testData.bootstrapSecret, VAULT_API_PORT: "0",
          VAULT_API_HOST: "127.0.0.1", VAULT_DATA_DIR: directory, VAULT_BROWSER_DISCOVERY_DIR: join(directory, "bridge"),
          VAULT_FILE: join(directory, "generated.vault"), VAULT_CONFIG_DIR: join(directory, "config"),
        },
      });
    child.stderr!.on("data", () => {});
    const port = await new Promise<number>((accept, reject) => {
      let output = "";
      const timeout = setTimeout(() => reject(new Error("Generated API startup timed out")), 20_000);
      child!.once("error", () => { clearTimeout(timeout); reject(new Error("Generated API could not start")); });
      child!.once("exit", () => { clearTimeout(timeout); reject(new Error("Generated API exited")); });
      child!.stdout!.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        const ready = output.split("\n").find((line) => line.startsWith("VAULT_API_READY "));
        if (ready) {
          clearTimeout(timeout);
          const value = JSON.parse(ready.slice(16)) as { port: number };
          output = "";
          accept(value.port);
        }
      });
    });
    apiOrigin = `http://127.0.0.1:${port}`;
    await page.addInitScript((config) => {
      const callbacks = new Map<number, (event: unknown) => void>();
      const events = new Map<string, number>();
      let counter = 0;
      const nativeHarness = { exits: 0, emit: (event: string) => callbacks.get(events.get(event)!)?.({ event, payload: null }) };
      if (config.nativeHarness) Object.assign(window, { isTauri: true, nativeHarness, __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} } });
      Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {
        transformCallback: (callback: (event: unknown) => void) => { callbacks.set(++counter, callback); return counter; },
        invoke: async (command: string, args?: { event?: string; handler?: number }) => {
          if (config.nativeHarness) {
            if (command === "plugin:event|listen") { events.set(args!.event!, args!.handler!); return args!.handler; }
            if (command === "plugin:event|unlisten") { events.delete(args!.event!); return; }
            if (command === "get_desktop_status") return { preferences: { close_to_tray: false, shortcut: "", locale: "en", check_updates: false }, tray_available: true, shortcut_registered: false };
            if (command === "desktop_ready") return false;
            if (command === "exit_desktop") { ++nativeHarness.exits; return; }
            if (command === "windows_hello_status") return { supported: false, ready: false, busy: false };
            if (command === "cancel_windows_hello" || command === "cancel_auto_type") return;
          }
          if (command === "get_api_runtime_config") return config;
          throw new Error("Native commands are outside this renderer journey");
        },
      } });
    }, { base_url: `http://127.0.0.1:${port}/api`, bootstrap_secret: testData.bootstrapSecret, instance_id: "generated-renderer-api", nativeHarness: Boolean(options.nativeHarness) });
    return { stop, drain, directory, apiUrl: `http://127.0.0.1:${port}/api` };
  } catch (error) {
    await stop();
    throw error;
  }
}
