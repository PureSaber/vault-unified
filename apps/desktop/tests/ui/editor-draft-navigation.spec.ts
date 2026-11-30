import { expect, test } from "./journey-test";
import { startGeneratedSidecar } from "./live-sidecar";
import { testData } from "./test-data";

test.use({ trace: "off", screenshot: "off" });
async function create(page: import("@playwright/test").Page) {
  await page.addInitScript(() => { localStorage.setItem("vault_locale", "en"); localStorage.setItem("vault_hello_prompt", "off"); });
  await page.goto("/");
  await page.getByLabel("Master password", { exact: true }).fill(testData.masterPassword);
  await page.getByLabel("Confirm master password").fill(testData.masterPassword);
  const reply = page.waitForResponse(response => response.url().endsWith("/auth/create"));
  await page.getByRole("button", { name: "Create and unlock", exact: true }).click();
  return { "X-Vault-Bootstrap": testData.bootstrapSecret, "X-Vault-Client": "vault-unified-desktop", Authorization: `Bearer ${(await (await reply).json()).token}` };
}

for (const editing of [false, true]) test(`${editing ? "existing" : "new"} account navigates through an encrypted draft without committing fields or attachments`, async ({ page }) => {
  test.setTimeout(90000);
  const sidecar = await startGeneratedSidecar(page);
  try {
    const headers = await create(page);
    await page.getByRole("button", { name: "Add password", exact: true }).click();
    if (editing) {
      await page.getByLabel("Website or app name", { exact: true }).fill("Generated saved account");
      await page.getByLabel("Password", { exact: true }).fill(testData.entryPassword);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole("button", { name: "Open Generated saved account", exact: true }).click();
      await page.getByRole("article").getByRole("button", { name: "Edit", exact: true }).click();
    }
    const before = await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json();
    await page.getByLabel("Website or app name", { exact: true }).fill("Generated navigation draft");
    await page.getByLabel("Password", { exact: true }).fill(testData.entryPassword);
    await page.getByLabel("Username", { exact: true }).fill("generated-navigation-user");
    await page.getByRole("button", { name: "More options", exact: true }).click();
    const bytes = Buffer.from("Generated navigation attachment");
    await page.locator("#entry-attachments").setInputFiles({ name: "generated-navigation.txt", mimeType: "text/plain", buffer: bytes });
    await page.getByLabel("Notes", { exact: true }).fill("Generated latest navigation note");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByLabel("Website or app name", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json()).toEqual(before);
    const list = await (await page.request.get(`${sidecar.apiUrl}/personal/drafts`, { headers })).json();
    expect(list.items).toHaveLength(1);
    const draft = await (await page.request.get(`${sidecar.apiUrl}/personal/drafts/${list.items[0].id}`, { headers })).json();
    expect(draft.draft.notes).toBe("Generated latest navigation note");
    expect(draft.draft.pendingAttachments[0].data).toBe(bytes.toString("base64"));
    expect(Boolean(draft.entry)).toBe(editing);
    await page.getByRole("button", { name: "Passwords", exact: true }).click();
    await page.getByRole("button", { name: "Resume editing", exact: true }).click();
    await expect(page.getByLabel("Notes", { exact: true })).toHaveValue("Generated latest navigation note");
    await expect(page.getByLabel("Username", { exact: true })).toHaveValue("generated-navigation-user");
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue(testData.entryPassword);
    await page.getByRole("button", { name: "More options", exact: true }).click();
    await expect(page.getByText(/generated-navigation.txt/)).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", { name: "Open Generated navigation draft", exact: true })).toBeVisible();
    const after = await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json();
    expect(after).toHaveLength(1);
    if (editing) expect(after[0].id).toBe(before[0].id);
    expect((await (await page.request.get(`${sidecar.apiUrl}/personal/drafts`, { headers })).json()).items).toHaveLength(0);
  } finally { await sidecar.stop(); }
});


for (const editing of [false, true]) test(`reverting an autosaved ${editing ? "existing" : "new"} account edit leaves no stale recovery draft`, async ({ page }) => {
  const sidecar = await startGeneratedSidecar(page);
  try {
    const headers = await create(page);
    await page.getByRole("button", { name: "Add password", exact: true }).click();
    if (editing) {
      await page.getByLabel("Website or app name", { exact: true }).fill("Generated unchanged account");
      await page.getByLabel("Password", { exact: true }).fill(testData.entryPassword);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole("button", { name: "Open Generated unchanged account", exact: true }).click();
      await page.getByRole("article").getByRole("button", { name: "Edit", exact: true }).click();
    }
    await page.getByLabel("Notes", { exact: true }).fill("Generated edit to undo");
    await expect(page.getByText("Draft saved encrypted; resume after unlocking", { exact: true })).toBeVisible();
    expect((await (await page.request.get(`${sidecar.apiUrl}/personal/drafts`, { headers })).json()).items).toHaveLength(1);

    // The editor is clean again, but the earlier encrypted checkpoint still exists.
    // Navigate before the normal delayed checkpoint deletion runs.
    await page.getByLabel("Notes", { exact: true }).fill("");
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect((await (await page.request.get(`${sidecar.apiUrl}/personal/drafts`, { headers })).json()).items).toHaveLength(0);
    await page.getByRole("button", { name: "Passwords", exact: true }).click();
    await expect(page.getByRole("button", { name: "Resume editing", exact: true })).toHaveCount(0);
  } finally { await sidecar.stop(); }
});

test("failed navigation checkpoint retains the edit and retries the same navigation", async ({ page }, testInfo) => {
  const sidecar = await startGeneratedSidecar(page);
  try {
    await create(page);
    await page.getByRole("button", { name: "Add password", exact: true }).click();
    await page.getByLabel("Website or app name", { exact: true }).fill("Generated retained navigation edit");
    testInfo.annotations.push({ type: "expected-request-failures", description: "1" });
    await page.route("**/personal/drafts/*", route => route.request().method() === "PUT" ? route.fulfill({ status: 409, json: { detail: "Generated write failure" } }) : route.continue());
    await page.getByRole("button", { name: "Connections", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Your edit is still open" })).toBeVisible();
    await expect(page.getByLabel("Website or app name", { exact: true })).toBeEnabled();
    await expect(page.getByLabel("Website or app name", { exact: true })).toHaveValue("Generated retained navigation edit");
    await page.unroute("**/personal/drafts/*");
    await page.getByRole("button", { name: "Connections", exact: true }).click();
    await expect(page.getByLabel("Website or app name", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  } finally { await sidecar.stop(); }
});

test("old payload navigation retains explicit discard protection", async ({ page }) => {
  const sidecar = await startGeneratedSidecar(page, { oldPayload: true });
  try {
    await page.addInitScript(() => localStorage.setItem("vault_locale", "en"));
    await page.goto("/");
    await page.getByLabel("Master password", { exact: true }).fill(testData.masterPassword);
    await page.getByRole("button", { name: "Unlock", exact: true }).click();
    await page.getByRole("button", { name: "Add password", exact: true }).click();
    await page.getByLabel("Website or app name", { exact: true }).fill("Generated old-format edit");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep editing", exact: true }).click();
    await expect(page.getByLabel("Website or app name", { exact: true })).toHaveValue("Generated old-format edit");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes", exact: true }).click();
    await expect(page.getByLabel("Website or app name", { exact: true })).toHaveCount(0);
  } finally { await sidecar.stop(); }
});

test("system lock preempts a pending navigation and its acknowledgement cannot navigate the new session", async ({ page }, testInfo) => {
  const sidecar = await startGeneratedSidecar(page, { nativeHarness: true });
  let release = () => {};
  try {
    const headers = await create(page);
    await page.getByRole("button", { name: "Add password", exact: true }).click();
    await page.getByLabel("Website or app name", { exact: true }).fill("Generated navigation before system lock");
    await expect(page.getByText("Draft saved encrypted; resume after unlocking", { exact: true })).toBeVisible();
    const held = new Promise<void>(done => { release = done; });
    let ready = () => {};
    const started = new Promise<void>(done => { ready = done; });
    await page.route("**/personal/drafts/*", async route => { if (route.request().method() === "PUT") { ready(); await held; } await route.continue(); });
    await page.getByLabel("Notes", { exact: true }).fill("Generated pending navigation note");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await started;
    await expect(page.getByLabel("Notes", { exact: true })).toBeDisabled();
    expect((await page.request.post(`${sidecar.apiUrl}/auth/lock`, { headers })).ok()).toBe(true);
    await page.evaluate(() => (window as unknown as { nativeHarness: { emit: (event: string) => void } }).nativeHarness.emit("desktop-system-locked"));
    await page.getByLabel("Master password", { exact: true }).fill(testData.masterPassword);
    await page.getByRole("button", { name: "Unlock", exact: true }).click();
    testInfo.annotations.push({ type: "expected-request-failures", description: "1" });
    release(); await sidecar.drain();
    await expect(page.getByLabel("Search vault")).toBeVisible();
    await page.getByRole("button", { name: "Resume editing", exact: true }).click();
    await expect(page.getByLabel("Website or app name", { exact: true })).toHaveValue("Generated navigation before system lock");
    await expect(page.getByLabel("Notes", { exact: true })).toHaveValue("");
  } finally { release(); await sidecar.stop(); }
});

test("connection settings without encrypted recovery keep their discard guard", async ({ page }) => {
  const sidecar = await startGeneratedSidecar(page);
  try {
    await create(page);
    await page.getByRole("button", { name: "Connections", exact: true }).click();
    await page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Bitwarden", exact: true }) }).getByRole("button").click();
    await page.locator("#bitwarden-BW_CLIENTID").fill("generated-unsaved-settings");
    await page.getByRole("button", { name: "Passwords", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep editing", exact: true }).click();
    await expect(page.locator("#bitwarden-BW_CLIENTID")).toHaveValue("generated-unsaved-settings");
    await expect(page.getByRole("button", { name: "Resume editing", exact: true })).toHaveCount(0);
  } finally { await sidecar.stop(); }
});
