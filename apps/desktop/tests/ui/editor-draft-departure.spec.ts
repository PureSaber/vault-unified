import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./journey-test";
import { startGeneratedSidecar } from "./live-sidecar";
import { testData } from "./test-data";

test.use({ trace: "off", screenshot: "off" });
const emit = (page: Page, event: string) => page.evaluate(value => (window as unknown as { nativeHarness: { emit: (event: string) => void } }).nativeHarness.emit(value), event);
const exits = (page: Page) => page.evaluate(() => (window as unknown as { nativeHarness: { exits: number } }).nativeHarness.exits);
async function begin(page: Page) {
  await page.addInitScript(() => { localStorage.setItem("vault_locale", "en"); localStorage.setItem("vault_hello_prompt", "off"); });
  await page.goto("/");
  await page.getByLabel("Master password", { exact: true }).fill(testData.masterPassword);
  await page.getByLabel("Confirm master password").fill(testData.masterPassword);
  const created = page.waitForResponse(response => response.url().endsWith("/auth/create"));
  await page.getByRole("button", { name: "Create and unlock", exact: true }).click();
  const token = (await (await created).json()).token as string;
  await page.getByRole("button", { name: "Add password", exact: true }).click();
  await page.getByLabel("Website or app name", { exact: true }).fill("Generated departure draft");
  await page.getByLabel("Password", { exact: true }).fill(testData.entryPassword);
  await page.getByLabel("Notes", { exact: true }).fill("Generated prior checkpoint");
  await expect(page.getByText("Draft saved encrypted; resume after unlocking", { exact: true })).toBeVisible();
  return { "X-Vault-Bootstrap": testData.bootstrapSecret, Authorization: `Bearer ${token}` };
}
async function unlock(page: Page) {
  await page.getByLabel("Master password", { exact: true }).fill(testData.masterPassword);
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
}

for (const action of ["lock", "exit"] as const) test(`${action} flushes the latest fields and attachment without deleting the checkpoint`, async ({ page }) => {
  const sidecar = await startGeneratedSidecar(page, { nativeHarness: true });
  let release = () => {};
  try {
    await begin(page);
    await page.getByRole("button", { name: "More options", exact: true }).click();
    await page.locator("#entry-attachments").setInputFiles({ name: "generated-latest.txt", mimeType: "text/plain", buffer: Buffer.from("Generated pending attachment") });
    const held = new Promise<void>(resolve => { release = resolve; });
    let ready = () => {};
    const started = new Promise<void>(resolve => { ready = resolve; });
    let deletions = 0;
    await page.route("**/api/personal/drafts/*", async route => {
      if (route.request().method() === "DELETE") ++deletions;
      if (route.request().method() === "PUT") { ready(); await held; }
      await route.continue();
    });
    await page.getByLabel("Notes", { exact: true }).fill("Generated latest unsaved revision");
    if (action === "lock") await page.getByRole("button", { name: "Lock now", exact: true }).click();
    else await emit(page, "desktop-exit-requested");
    await started;
    await expect(page.getByLabel("Notes", { exact: true })).toBeDisabled();
    expect(await exits(page)).toBe(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    release();
    if (action === "lock") await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
    else { await expect.poll(() => exits(page)).toBe(1); await page.reload(); }
    expect(deletions).toBe(0);
    await unlock(page);
    await page.getByRole("button", { name: "Resume editing", exact: true }).click();
    await expect(page.getByLabel("Notes", { exact: true })).toHaveValue("Generated latest unsaved revision");
    expect((await page.getByLabel("Password", { exact: true }).inputValue()) === testData.entryPassword).toBe(true);
    await page.getByRole("button", { name: "More options", exact: true }).click();
    await expect(page.getByText(/generated-latest.txt/)).toBeVisible();
    expect((await readFile(join(sidecar.directory, "generated.vault"))).includes(Buffer.from(testData.entryPassword))).toBe(false);
  } finally { release(); await sidecar.stop(); }
});

test("failed checkpoint flush keeps the latest edit open and supports a direct retry", async ({ page }, testInfo) => {
  const sidecar = await startGeneratedSidecar(page, { nativeHarness: true });
  try {
    await begin(page);
    testInfo.annotations.push({ type: "expected-request-failures", description: "1" });
    await page.route("**/api/personal/drafts/*", route => route.request().method() === "PUT"
      ? route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ detail: "Generated checkpoint failure" }) }) : route.continue());
    await page.getByLabel("Notes", { exact: true }).fill("Generated edit retained after failure");
    await emit(page, "desktop-exit-requested");
    await expect(page.getByRole("alert").filter({ hasText: "Your edit is still open" })).toBeVisible();
    await page.unroute("**/api/personal/drafts/*");
    await expect(page.getByLabel("Notes", { exact: true })).toBeEnabled();
    await expect(page.getByLabel("Notes", { exact: true })).toHaveValue("Generated edit retained after failure");
    expect(await exits(page)).toBe(0);
    await page.getByRole("button", { name: "Lock now", exact: true }).click();
    await unlock(page);
    await page.getByRole("button", { name: "Resume editing", exact: true }).click();
    await expect(page.getByLabel("Notes", { exact: true })).toHaveValue("Generated edit retained after failure");
  } finally { await sidecar.stop(); }
});

test("system lock preempts an unresolved exit checkpoint and its late response cannot exit a new session", async ({ page }, testInfo) => {
  const sidecar = await startGeneratedSidecar(page, { nativeHarness: true });
  let release = () => {};
  try {
    const headers = await begin(page);
    const held = new Promise<void>(resolve => { release = resolve; });
    let ready = () => {};
    const started = new Promise<void>(resolve => { ready = resolve; });
    await page.route("**/api/personal/drafts/*", async route => { if (route.request().method() === "PUT") { ready(); await held; } await route.continue(); });
    await page.getByLabel("Notes", { exact: true }).fill("Generated pending exit revision");
    await emit(page, "desktop-exit-requested");
    await started;
    expect((await page.request.post(`${sidecar.apiUrl}/auth/lock`, { headers })).ok()).toBe(true);
    await emit(page, "desktop-system-locked");
    await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
    expect(await exits(page)).toBe(0);
    await unlock(page);
    testInfo.annotations.push({ type: "expected-request-failures", description: "1" });
    release();
    await sidecar.drain();
    await expect(page.getByRole("button", { name: "Lock now", exact: true })).toBeVisible();
    expect(await exits(page)).toBe(0);
    await page.getByRole("button", { name: "Resume editing", exact: true }).click();
    await expect(page.getByLabel("Notes", { exact: true })).toHaveValue("Generated prior checkpoint");
  } finally { release(); await sidecar.stop(); }
});
