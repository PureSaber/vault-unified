import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./journey-test";
import { startGeneratedSidecar } from "./live-sidecar";
import { testData } from "./test-data";

test.use({ trace: "off", screenshot: "off" });
async function begin(page: Page) {
  await page.addInitScript(() => { localStorage.setItem("vault_locale", "en"); localStorage.setItem("vault_hello_prompt", "off"); });
  await page.goto("/");
  await page.getByLabel("Master password", { exact: true }).fill(testData.masterPassword);
  await page.getByLabel("Confirm master password").fill(testData.masterPassword);
  const reply = page.waitForResponse(response => response.url().endsWith("/auth/create"));
  await page.getByRole("button", { name: "Create and unlock", exact: true }).click();
  const headers = { "X-Vault-Bootstrap": testData.bootstrapSecret, "X-Vault-Client": "vault-unified-desktop", Authorization: `Bearer ${(await (await reply).json()).token}` };
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Bitwarden", exact: true }) }).getByRole("button").click();
  await page.locator("#bitwarden-BW_CLIENTID").fill("generated-service-client");
  await page.locator("#bitwarden-BW_CLIENTSECRET").fill(testData.entryPassword);
  await page.locator("#bitwarden-BW_PASSWORD").fill(testData.masterPassword);
  return headers;
}
const configure = (page: Page) => page.getByRole("button", { name: "Configure and review changes", exact: true }).click();

for (const mode of ["import", "empty", "enable-only"] as const) test(`connection setup ${mode} completes in place with the real API`, async ({ page }) => {
  test.setTimeout(90000);
  const sidecar = await startGeneratedSidecar(page, { integrations: true });
  try {
    const headers = await begin(page);
    if (mode === "empty") await writeFile(join(sidecar.directory, "integration-control.json"), JSON.stringify({ empty: true }));
    await configure(page);
    const review = page.getByRole("region", { name: "Read-only preview", exact: true });
    await expect(review).toBeVisible();
    expect((await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json()).length).toBe(0);
    expect((await (await page.request.get(`${sidecar.apiUrl}/sync/preferences`, { headers })).json()).enabled_sources).toEqual([]);
    if (mode === "import") await expect(review.getByText("Generated service account", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: mode === "enable-only" ? "Enable without importing" : "Confirm import and enable", exact: true }).click();
    await expect(review).toHaveCount(0);
    const entries = await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json();
    expect(entries).toHaveLength(mode === "import" ? 1 : 0);
    expect((await (await page.request.get(`${sidecar.apiUrl}/sync/preferences`, { headers })).json()).enabled_sources).toEqual(["bitwarden"]);
    await configure(page);
    await expect(review).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm import", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Confirm import", exact: true }).click();
    await expect(review).toHaveCount(0);
    expect(await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json()).toHaveLength(mode === "empty" ? 0 : 1);
  } finally { await sidecar.stop(); }
});

test("expired setup preview refreshes in place and waits for confirmation of the changed content", async ({ page }, testInfo) => {
  const sidecar = await startGeneratedSidecar(page, { integrations: true });
  try {
    const headers = await begin(page);
    await configure(page);
    const review = page.getByRole("region", { name: "Read-only preview", exact: true });
    await expect(review.getByText("Generated service account", { exact: true })).toBeVisible();
    await writeFile(join(sidecar.directory, "integration-control.json"), JSON.stringify({ title: "Generated refreshed service account", revision: 2, clock_offset: 600 }));
    testInfo.annotations.push({ type: "expected-request-failures", description: "1" });
    await page.getByRole("button", { name: "Confirm import and enable", exact: true }).click();
    await expect(review.getByText("Generated refreshed service account", { exact: true })).toBeVisible();
    expect(await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json()).toEqual([]);
    expect((await (await page.request.get(`${sidecar.apiUrl}/sync/preferences`, { headers })).json()).enabled_sources).toEqual([]);
    await page.getByRole("button", { name: "Confirm import and enable", exact: true }).click();
    await expect(review).toHaveCount(0);
    const entries = await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json();
    expect(entries).toHaveLength(1); expect(entries[0].title).toBe("Generated refreshed service account");
  } finally { await sidecar.stop(); }
});

test("failed automatic connection test preserves configuration and retries without importing", async ({ page }) => {
  const sidecar = await startGeneratedSidecar(page, { integrations: true });
  try {
    const headers = await begin(page);
    await writeFile(join(sidecar.directory, "integration-control.json"), JSON.stringify({ available: false }));
    await configure(page);
    await expect(page.getByText("Generated connection unavailable", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm import and enable", exact: true })).toHaveCount(0);
    expect((await (await page.request.get(`${sidecar.apiUrl}/sync/preferences`, { headers })).json()).enabled_sources).toEqual([]);
    await writeFile(join(sidecar.directory, "integration-control.json"), JSON.stringify({ available: true }));
    await configure(page);
    await expect(page.getByRole("region", { name: "Read-only preview", exact: true })).toBeVisible();
    expect(await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json()).toEqual([]);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  } finally { await sidecar.stop(); }
});

test("existing connection shows conflicts and keeps both versions until resolution", async ({ page }) => {
  test.setTimeout(90000);
  const sidecar = await startGeneratedSidecar(page, { integrations: true });
  try {
    const headers = await begin(page);
    await configure(page);
    await page.getByRole("button", { name: "Confirm import and enable", exact: true }).click();
    await expect(page.getByRole("region", { name: "Read-only preview", exact: true })).toHaveCount(0);
    const item = (await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json())[0];
    expect((await page.request.patch(`${sidecar.apiUrl}/entries/${item.id}`, { headers, data: { password: `${testData.entryPassword}-local` } })).ok()).toBe(true);
    await writeFile(join(sidecar.directory, "integration-control.json"), JSON.stringify({ password: `${testData.entryPassword}-remote`, revision: 2 }));
    await configure(page);
    const review = page.getByRole("region", { name: "Read-only preview", exact: true });
    await expect(review.getByRole("heading", { name: "Changed in both locations (1)", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Confirm import", exact: true }).click();
    await expect(review).toHaveCount(0);
    expect((await (await page.request.get(`${sidecar.apiUrl}/entries/${item.id}?reveal=true`, { headers })).json()).password).toBe(`${testData.entryPassword}-local`);
    await expect(page.getByRole("button", { name: "Review changes", exact: true })).toBeVisible();
  } finally { await sidecar.stop(); }
});

test("a failed first import still shows the enabled connection and supports retry", async ({ page }) => {
  test.setTimeout(90000);
  const sidecar = await startGeneratedSidecar(page, { integrations: true });
  try {
    const headers = await begin(page);
    // One read builds the initial preview; another revalidates it; the third is the import.
    await writeFile(join(sidecar.directory, "integration-control.json"), JSON.stringify({ fail_on_list_read: 3 }));
    await configure(page);
    const review = page.getByRole("region", { name: "Read-only preview", exact: true });
    await expect(review).toBeVisible();
    await page.getByRole("button", { name: "Confirm import and enable", exact: true }).click();
    await expect(review).toHaveCount(0);
    await expect(page.getByText("The connection is enabled, but some accounts were not imported. Check the results and preview again.", { exact: true })).toBeVisible();
    await expect(page.getByText(/pull bitwarden: ConnectionError/)).toBeVisible();
    await expect(page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Bitwarden", exact: true }) }).getByText("Enabled", { exact: true })).toBeVisible();
    expect((await (await page.request.get(`${sidecar.apiUrl}/sync/preferences`, { headers })).json()).enabled_sources).toEqual(["bitwarden"]);
    expect(await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json()).toEqual([]);

    await writeFile(join(sidecar.directory, "integration-control.json"), JSON.stringify({}));
    await configure(page);
    await expect(review).toBeVisible();
    await page.getByRole("button", { name: "Confirm import", exact: true }).click();
    await expect(review).toHaveCount(0);
    expect(await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json()).toHaveLength(1);
  } finally { await sidecar.stop(); }
});

test("unexpected apply failure refreshes the persisted connection state", async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const sidecar = await startGeneratedSidecar(page, { integrations: true });
  try {
    const headers = await begin(page);
    await configure(page);
    const review = page.getByRole("region", { name: "Read-only preview", exact: true });
    await expect(review).toBeVisible();
    testInfo.annotations.push({ type: "expected-request-failures", description: "1" });
    await page.route("**/sync/execute", async route => {
      // Model an exception after the server commits the enable preference.
      const saved = await page.request.put(`${sidecar.apiUrl}/sync/preferences`, {
        headers, data: { enabled_sources: ["bitwarden"] },
      });
      expect(saved.ok()).toBe(true);
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ detail: "Generated apply failure after enable" }) });
    });
    await page.getByRole("button", { name: "Confirm import and enable", exact: true }).click();
    await expect(review).toHaveCount(0);
    await expect(page.getByText(/The connection is enabled, but some accounts were not imported/)).toBeVisible();
    await expect(page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Bitwarden", exact: true }) }).getByText("Enabled", { exact: true })).toBeVisible();
    expect((await (await page.request.get(`${sidecar.apiUrl}/sync/preferences`, { headers })).json()).enabled_sources).toEqual(["bitwarden"]);
    expect(await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json()).toEqual([]);

    await page.unroute("**/sync/execute");
    await configure(page);
    await expect(review).toBeVisible();
    await page.getByRole("button", { name: "Confirm import", exact: true }).click();
    await expect(review).toHaveCount(0);
    expect(await (await page.request.get(`${sidecar.apiUrl}/entries`, { headers })).json()).toHaveLength(1);
  } finally { await sidecar.stop(); }
});
