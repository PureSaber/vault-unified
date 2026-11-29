// Generated-data acceptance against the compiled Windows WebView and bundled API.
import { chromium } from '../../node_modules/playwright/index.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { randomBytes, createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve, join, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'vault-pr121-generated-'));
const output = resolve(root, '.codex-tmp/native-draft-acceptance');
await mkdir(output, { recursive: true });
await mkdir(join(directory, 'config'));
await writeFile(join(directory, 'config/desktop-preferences.json'), JSON.stringify({ close_to_tray: false, shortcut: '', locale: 'en', check_updates: false }));
const installed = process.argv[2];
const production = process.argv[3] === '--production-installed';
if (production && !installed) throw new Error('Production acceptance requires an installed EXE');
const executable = installed ? resolve(installed) : join(directory, 'vault-pr121-acceptance.exe');
if (installed && !(production && process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_TEMP)) {
  const installDirectory = dirname(executable);
  if (dirname(installDirectory) !== resolve(tmpdir()) || !basename(installDirectory).startsWith('vault-pr121-generated-install-')) throw new Error('Installed acceptance requires an isolated generated installation');
} else if (!installed) {
  await copyFile(join(root, 'apps/desktop/src-tauri/target/debug/vault-unified-desktop.exe'), executable);
  await copyFile(join(root, 'apps/desktop/src-tauri/binaries/vault-api-sidecar.exe'), join(directory, 'vault-api-sidecar.exe'));
}
const helper = join(directory, 'native-window.ps1');
await writeFile(helper, (await readFile(join(root, 'apps/desktop/tests/live/native-window.ps1'), 'utf8')).replaceAll('"Vault Unified generated test"', production ? '"Vault Unified"' : '"Vault Unified PR121 acceptance"'));
const master = randomBytes(32).toString('hex'), password = randomBytes(24).toString('hex');
const markers = new Set([master, password]);
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const delay = ms => new Promise(done => setTimeout(done, ms));
async function wait(predicate, message, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await predicate()) return; await delay(100); }
  throw new Error(message);
}
let child, browser, page, runtime, token, stage = 'start', release = () => {};
const env = { ...process.env, VAULT_DATA_DIR: directory, VAULT_FILE: join(directory, 'generated.vault'),
  VAULT_CONFIG_DIR: join(directory, 'config'), VAULT_BROWSER_DISCOVERY_DIR: join(directory, 'bridge'),
  WEBVIEW2_USER_DATA_FOLDER: join(directory, 'webview'), VAULT_API_SIDECAR: '' };
async function start() {
  const socket = createServer(); await new Promise(done => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port; await new Promise(done => socket.close(done));
  env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
  child = spawn(executable, [], { cwd: directory, env, windowsHide: true, stdio: 'ignore' });
  await wait(async () => { assert(child.exitCode === null, 'Native process exited before readiness'); try { return (await fetch(`http://127.0.0.1:${port}/json/version`)).ok; } catch { return false; } }, 'Native WebView did not start', 60000);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  await wait(() => browser.contexts().some(context => context.pages().length), 'Native page did not start');
  page = browser.contexts()[0].pages()[0]; page.setDefaultTimeout(20000);
  await page.waitForFunction(() => Boolean(window.__TAURI_INTERNALS__));
  await page.clock.install();
  assert(await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:app|identifier')) === (production ? 'com.puresaber.vault-unified' : 'com.puresaber.vault-unified.generated-test'), 'Acceptance build has the wrong application identifier');
  await page.evaluate(() => { localStorage.setItem('vault_locale', 'en'); localStorage.setItem('vault_hello_prompt', 'off'); });
  await page.reload();
  await page.getByLabel('Master password', { exact: true }).waitFor();
  runtime = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('get_api_runtime_config'));
  markers.add(runtime.bootstrap_secret);
}
async function authenticate(create = false) {
  await page.getByLabel('Master password', { exact: true }).fill(master);
  if (create) await page.getByLabel('Confirm master password').fill(master);
  const reply = page.waitForResponse(response => response.url().endsWith(create ? '/auth/create' : '/auth/unlock'));
  await page.getByRole('button', { name: create ? 'Create and unlock' : 'Unlock', exact: true }).click();
  token = (await (await reply).json()).token; markers.add(token);
  await page.getByRole('button', { name: 'Lock now', exact: true }).waitFor();
}
async function api(path) {
  const reply = await fetch(runtime.base_url + path, { headers: { 'X-Vault-Bootstrap': runtime.bootstrap_secret, 'X-Vault-Client': 'vault-unified-desktop', Authorization: `Bearer ${token}` } });
  assert(reply.ok, `Generated API request failed: ${path}`); return reply.json();
}
const native = action => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helper, '-TargetProcessId', String(child.pid), '-Action', action], { windowsHide: true, encoding: 'utf8' }));
async function resume(expectedNotes) {
  const drafts = (await api('/personal/drafts')).items;
  assert(drafts.length === 1, 'Acceptance must recover its exact single checkpoint');
  const path = `/personal/drafts/${drafts[0].id}`;
  const persisted = await api(path);
  assert(persisted.draft.notes === expectedNotes, 'Encrypted checkpoint did not retain the expected latest notes');
  const read = page.waitForResponse(response => response.url().endsWith(path) && response.request().method() === 'GET');
  await page.getByRole('region', { name: 'Unfinished edits' }).getByRole('button', { name: 'Resume editing' }).click();
  const response = await read;
  assert(response.ok() && (await response.json()).draft.notes === expectedNotes, 'Renderer received a different recovery checkpoint');
  await wait(async () => await page.getByLabel('Notes', { exact: true }).inputValue() === expectedNotes, 'Recovered notes did not initialize to the persisted checkpoint');
}
async function assertEncrypted() {
  const bytes = await readFile(join(directory, 'generated.vault'));
  assert(!bytes.includes(Buffer.from(master)) && !bytes.includes(Buffer.from(password)), 'Generated plaintext was present in the vault file');
  const storage = await page.evaluate(() => JSON.stringify({ local: localStorage, session: sessionStorage }));
  for (const marker of markers) assert(!storage.includes(marker), 'Generated secret entered browser storage');
}
async function discard() {
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard changes', exact: true }).click();
  await wait(async () => (await api('/personal/drafts')).items.length === 0, 'Explicit discard retained the active checkpoint');
}
try {
  await start(); await authenticate(true);
  stage = 'saved account integrity';
  await page.getByRole('button', { name: 'Add password', exact: true }).click();
  await page.getByLabel('Website or app name', { exact: true }).fill('Generated baseline account');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Notes', { exact: true }).fill('Generated saved account note');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Open Generated baseline account', exact: true }).waitFor();
  const baselineId = (await api('/entries'))[0].id;
  const baseline = JSON.stringify(await api(`/entries/${baselineId}?reveal=true`));
  stage = 'Chrome and Edge import with duplicates and undo';
  for (const source of ['chrome', 'edge']) {
    await page.getByRole('button', { name: 'Import from browser', exact: true }).click();
    await page.getByLabel('Import source').selectOption(source);
    const row = ['Generated native import', 'https://example.invalid/login', 'generated-user', password, 'Generated import note'].join(',');
    await page.getByLabel('Choose browser CSV file').setInputFiles({ name: `generated-${source}.csv`, mimeType: 'text/csv', buffer: Buffer.from(`name,url,username,password,note\r\n${row}\r\n${row}`) });
    await page.getByText('Identical, skipped by default', { exact: true }).waitFor();
    assert((await api('/entries')).length === 1, 'Import preview wrote an account');
    await page.getByRole('button', { name: 'Import 1, update 0', exact: true }).click();
    await page.getByText('1 added, 0 updated, 1 skipped.', { exact: true }).waitFor();
    assert((await api('/entries')).length === 2, 'Import did not add exactly one account');
    await page.getByRole('button', { name: 'Undo this import', exact: true }).click();
    await page.getByText('This import has been undone.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    assert((await api('/entries')).length === 1 && JSON.stringify(await api(`/entries/${baselineId}?reveal=true`)) === baseline, 'Import undo changed the saved account');
  }
  stage = 'manual lock flush';
  await page.getByRole('button', { name: 'Add password', exact: true }).click();
  await page.getByLabel('Website or app name', { exact: true }).fill('Generated native checkpoint');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.locator('#entry-attachments').setInputFiles({ name: 'generated-native.txt', mimeType: 'text/plain', buffer: Buffer.from('Generated native attachment') });
  await page.getByLabel('Notes', { exact: true }).fill('Generated latest manual lock note');
  await page.getByRole('button', { name: 'Lock now', exact: true }).click();
  await page.getByLabel('Master password', { exact: true }).waitFor();
  assert(await page.getByRole('alertdialog').count() === 0, 'Manual locking requested draft deletion');
  await authenticate();
  await page.getByRole('region', { name: 'Unfinished edits' }).screenshot({ path: join(output, 'native-encrypted-draft-recovery.png') });
  await resume('Generated latest manual lock note');
  assert(await page.getByLabel('Notes', { exact: true }).inputValue() === 'Generated latest manual lock note', 'Manual lock lost the latest note');
  assert(await page.getByLabel('Password', { exact: true }).inputValue() === password, 'Manual lock lost the password');
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByText(/generated-native.txt/).waitFor();
  await assertEncrypted();
  stage = 'native close and process restart';
  await page.getByLabel('Notes', { exact: true }).fill('Generated latest process exit note');
  const stoppedAddress = runtime.base_url;
  native('close');
  await wait(() => child.exitCode !== null, 'Normal close did not finish after flushing'); browser = undefined;
  await wait(async () => { try { await fetch(stoppedAddress + '/browser/discovery'); return false; } catch { return true; } }, 'Bundled sidecar remained running after exit');
  await start(); await authenticate(); await resume('Generated latest process exit note');
  assert(await page.getByLabel('Notes', { exact: true }).inputValue() === 'Generated latest process exit note', 'Process restart lost the exit checkpoint');
  await page.getByRole('button', { name: 'More options', exact: true }).click(); await page.getByText(/generated-native.txt/).waitFor();
  assert((await api('/entries')).length === 1 && JSON.stringify(await api(`/entries/${baselineId}?reveal=true`)) === baseline, 'Draft operations changed saved account data');
  await discard();
  stage = 'idle lock recovery';
  await page.getByRole('button', { name: 'Add password', exact: true }).click();
  await page.getByLabel('Website or app name', { exact: true }).fill('Generated native idle checkpoint');
  await page.getByLabel('Notes', { exact: true }).fill('Generated native idle note');
  await page.getByText('Draft saved encrypted; resume after unlocking', { exact: true }).waitFor();
  await page.clock.fastForward(15 * 60 * 1000 + 1000);
  await page.getByLabel('Master password', { exact: true }).waitFor(); await page.clock.resume();
  await authenticate(); await resume('Generated native idle note');
  assert(await page.getByLabel('Notes', { exact: true }).inputValue() === 'Generated native idle note', 'Idle lock lost the committed checkpoint');
  await discard();
  stage = 'system lock preempts pending exit';
  await page.getByRole('button', { name: 'Add password', exact: true }).click();
  await page.getByLabel('Website or app name', { exact: true }).fill('Generated system lock checkpoint');
  await page.getByText('Draft saved encrypted; resume after unlocking', { exact: true }).waitFor();
  const hold = new Promise(done => { release = done; }); let ready;
  const pending = new Promise(done => { ready = done; });
  let acknowledgementDone;
  const acknowledged = new Promise(done => { acknowledgementDone = done; });
  let systemPreempted = false;
  await page.route('**/api/personal/drafts/*', async route => {
    if (route.request().method() === 'PUT') {
      try {
        const response = await route.fetch(); assert(response.ok(), 'Checkpoint failed before system lock'); ready(); await hold;
        await route.fulfill({ response });
      } catch (error) {
        if (!systemPreempted || !/already handled|Target.*closed|interception.*not found/i.test(String(error.message))) throw error;
      } finally { acknowledgementDone(); }
    }
    else await route.continue();
  });
  await page.getByLabel('Notes', { exact: true }).fill('Generated committed checkpoint with pending acknowledgement');
  native('close'); await pending;
  const lockStarted = Date.now(); native('session-lock');
  await page.getByLabel('Master password', { exact: true }).waitFor({ timeout: 5000 });
  assert(Date.now() - lockStarted < 7000 && child.exitCode === null, 'System lock waited for the exit checkpoint');
  systemPreempted = true;
  native('session-unlock'); await authenticate(); release(); await acknowledged;
  await page.unroute('**/api/personal/drafts/*');
  await page.getByRole('button', { name: 'Lock now', exact: true }).waitFor();
  await resume('Generated committed checkpoint with pending acknowledgement');
  assert(child.exitCode === null, 'Late checkpoint acknowledgement exited the new session');
  assert(await page.getByLabel('Notes', { exact: true }).inputValue() === 'Generated committed checkpoint with pending acknowledgement', 'System lock damaged the committed checkpoint');
  await discard();
  assert(JSON.stringify(await api(`/entries/${baselineId}?reveal=true`)) === baseline, 'Acceptance changed the baseline account');
  await assertEncrypted();
  stage = 'final exit'; native('close'); await wait(() => child.exitCode !== null, 'Final native close did not exit'); browser = undefined;
  const receipt = { manualLockLatest: true, idleLockRecovery: true, nativeCloseLatest: true, processRestartRecovery: true, attachmentsRecovered: true, explicitDiscard: true, chromeAndEdgeImportUndo: true, systemLockPreemptedPendingExit: true, lateAcknowledgementIgnored: true, savedAccountUnchanged: true, plaintextStorageAbsent: true,
    installedBundle: Boolean(installed), desktopSha256: createHash('sha256').update(await readFile(executable)).digest('hex'), sidecarSha256: createHash('sha256').update(await readFile(join(dirname(executable), 'vault-api-sidecar.exe'))).digest('hex') };
  await writeFile(join(output, 'receipt.json'), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(receipt));
} catch (error) {
  let message = String(error.message); for (const marker of markers) message = message.split(marker).join('[generated]');
  console.error(`Native draft acceptance failed at ${stage}: ${message}`); process.exitCode = 1;
} finally {
  release(); await browser?.close().catch(() => {});
  if (child && child.exitCode === null) { const exited = new Promise(done => child.once('exit', done)); child.kill(); await exited; }
  await writeFile(join(output, 'secret-markers.txt'), [...markers].join('\n'));
  const target = resolve(directory);
  assert(dirname(target) === resolve(tmpdir()) && basename(target).startsWith('vault-pr121-generated-'), 'Cleanup target escaped the generated test directory');
  await rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
