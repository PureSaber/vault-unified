import { expect, test } from "./journey-test";
import { MockAuthenticatedSidecar } from "./mock-sidecar";
import { testData } from "./test-data";

async function createVault(page: Parameters<MockAuthenticatedSidecar["install"]>[0]) {
  await page.addInitScript(() => localStorage.setItem("vault_locale", "en"));
  await page.goto("/");
  await page.getByLabel("Master password", { exact: true }).fill(testData.masterPassword);
  await page.getByLabel("Confirm master password").fill(testData.masterPassword);
  await page.getByRole("button", { name: "Create and unlock" }).click();
  await expect(page.getByLabel("Search vault")).toBeVisible();
}

async function addGeneratedEntry(page: Parameters<MockAuthenticatedSidecar["install"]>[0], title: string) {
  await page.getByRole("button", { name: "Add password", exact: true }).click();
  await page.getByLabel("Website or app name", { exact: true }).fill(title);
  await page.getByLabel("Password", { exact: true }).fill(testData.entryPassword);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".list-pane").getByText(title, { exact: true })).toBeVisible();
}

for (const failedRead of ["entry", "history"] as const) {
  test(`failed ${failedRead} read blocks editing until a complete retry loads the saved values`, async ({ page }) => {
    test.info().annotations.push({ type: "expected-request-failures", description: "1" });
    const sidecar = new MockAuthenticatedSidecar();
    await sidecar.install(page);
    await createVault(page);
    const title = "Generated load failure account";
    await addGeneratedEntry(page, title);
    await page.getByRole("button", { name: `Open ${title}`, exact: true }).click();
    await expect(page.getByRole("article")).toBeVisible();
    const before = sidecar.persistedEntries;
    const id = before[0].id;
    const path = failedRead === "history" ? `/entries/${id}/history` : `/entries/${id}`;
    let failNext = true;
    await page.route(url => url.pathname === path, async route => {
      if (failNext) {
        failNext = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ detail: "Generated read failure" }) });
      } else {
        await route.fallback();
      }
    });
    await page.getByRole("article").getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Generated read failure", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Website or app name", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("alert").filter({ hasText: "Could not load this entry" })).toBeVisible();
    expect(sidecar.persistedEntries).toEqual(before);
    expect(sidecar.writes.update).toBe(0);

    await page.getByRole("button", { name: "Retry loading", exact: true }).click();
    await expect(page.getByLabel("Website or app name", { exact: true })).toHaveValue(title);
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue(testData.entryPassword);
    await page.getByLabel("Website or app name", { exact: true }).fill("Generated recovered draft");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator(".list-pane").getByText("Generated recovered draft", { exact: true })).toBeVisible();
    expect(sidecar.persistedEntries[0].password).toBe(before[0].password);
    expect(sidecar.writes.update).toBe(1);
  });
}

test("legacy navigation keeps custom-field focus and explicit discard; current-format manual lock checkpoints", async ({ page }) => {
  const sidecar = new MockAuthenticatedSidecar();
  await sidecar.install(page);
  await page.route("**/personal/format", route => route.fulfill({ json: { version: 2, current_version: 3 } }));
  await createVault(page);

  await page.getByRole("button", { name: "Add password", exact: true }).click();
  await page.getByLabel("Website or app name", { exact: true }).fill("Generated unsaved draft");
  await page.getByRole("button", { name: "More options", exact: true }).click();
  await page.getByRole("button", { name: "Add custom field", exact: true }).click();
  const label = page.getByLabel("Field name", { exact: true });
  const hundredCharacters = "x".repeat(100);
  await label.click();
  await page.keyboard.type(hundredCharacters);
  await expect(label).toHaveValue(hundredCharacters);
  await expect(label).toBeFocused();

  const duplicateIds = await page.locator("[id]").evaluateAll((elements) => {
    const counts = new Map<string, number>();
    for (const element of elements) counts.set(element.id, (counts.get(element.id) || 0) + 1);
    return Array.from(counts.entries()).filter(([, count]) => count > 1);
  });
  expect(duplicateIds).toEqual([]);

  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await expect(page.getByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeVisible();
  await page.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(page.getByLabel("Website or app name", { exact: true })).toHaveValue("Generated unsaved draft");
  await expect(page.getByRole("button", { name: "Connections", exact: true })).toBeFocused();

  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect(page.getByLabel("Search vault")).toBeVisible();
  await page.unroute("**/personal/format");
  await page.route("**/personal/format", route => route.fulfill({ json: { version: 3, current_version: 3 } }));
  await page.getByRole("button", { name: "Add password", exact: true }).click();
  await page.getByLabel("Website or app name", { exact: true }).fill("Generated checkpoint on lock");
  await page.getByRole("button", { name: "Lock now", exact: true }).click();
  await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(sidecar.persistedEntries).toEqual([]);
  expect(sidecar.writes).toEqual({ create: 0, update: 0, delete: 0 });
});

test("a failed attachment batch leaves the persisted entry unchanged", async ({ page }) => {
  test.info().annotations.push({ type: "expected-request-failures", description: "1" });
  const sidecar = new MockAuthenticatedSidecar();
  await sidecar.install(page);
  await createVault(page);
  const title = "Generated attachment account";
  await addGeneratedEntry(page, title);

  await page.getByRole("button", { name: `Open ${title}`, exact: true }).click();
  await page.getByRole("article").getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Website or app name", { exact: true }).fill("Must not partially save");
  await page.getByRole("button", { name: "More options", exact: true }).click();
  await page.getByLabel("Choose attachments").setInputFiles([
    { name: "generated-one.txt", mimeType: "text/plain", buffer: Buffer.from("generated-one") },
    { name: "generated-two.txt", mimeType: "text/plain", buffer: Buffer.from("generated-two") },
    { name: "generated-fail-third.txt", mimeType: "text/plain", buffer: Buffer.from("generated-three") },
  ]);
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(page.getByRole("alert").filter({ hasText: "no changes were committed" }).first()).toBeVisible();
  expect(sidecar.writes).toEqual({ create: 1, update: 0, delete: 0 });
  expect(sidecar.persistedEntries).toHaveLength(1);
  expect(sidecar.persistedEntries[0].title).toBe(title);
  expect(sidecar.persistedEntries[0].attachments).toEqual([]);
});

test("removing an attachment and then cancelling performs zero writes", async ({ page }) => {
  const sidecar = new MockAuthenticatedSidecar();
  await sidecar.install(page);
  await createVault(page);
  const title = "Generated retained attachment";
  await page.getByRole("button", { name: "Add password", exact: true }).click();
  await page.getByLabel("Website or app name", { exact: true }).fill(title);
  await page.getByRole("button", { name: "More options", exact: true }).click();
  await page.getByLabel("Choose attachments").setInputFiles({
    name: "generated-retained.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("generated retained content"),
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".list-pane").getByText(title, { exact: true })).toBeVisible();
  expect(sidecar.persistedEntries[0].attachments).toHaveLength(1);

  await page.getByRole("button", { name: `Open ${title}`, exact: true }).click();
  await page.getByRole("article").getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "More options", exact: true }).click();
  await page.getByRole("button", { name: "Remove on save", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Discard changes", exact: true }).click();

  expect(sidecar.writes).toEqual({ create: 1, update: 0, delete: 0 });
  expect(sidecar.persistedEntries[0].attachments).toHaveLength(1);
  expect(sidecar.persistedEntries[0].attachments[0].filename).toBe("generated-retained.txt");
});

test("history restore stays in the draft and cancel preserves the current version", async ({ page }) => {
  const sidecar = new MockAuthenticatedSidecar();
  await sidecar.install(page);
  await createVault(page);
  const originalTitle = "Generated original history";
  const currentTitle = "Generated current history";
  await addGeneratedEntry(page, originalTitle);
  await page.getByRole("button", { name: `Open ${originalTitle}`, exact: true }).click();
  await page.getByRole("article").getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Website or app name", { exact: true }).fill(currentTitle);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".list-pane").getByText(currentTitle, { exact: true })).toBeVisible();

  await page.getByRole("button", { name: `Open ${currentTitle}`, exact: true }).click();
  await page.getByRole("article").getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "More options", exact: true }).click();
  await page.getByRole("button", { name: "Preview in draft", exact: true }).click();
  await page.getByRole("button", { name: "Load draft", exact: true }).click();
  await expect(page.getByLabel("Website or app name", { exact: true })).toHaveValue(originalTitle);
  expect(sidecar.persistedEntries[0].title).toBe(currentTitle);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Discard changes", exact: true }).click();

  expect(sidecar.writes).toEqual({ create: 1, update: 1, delete: 0 });
  expect(sidecar.persistedEntries[0].title).toBe(currentTitle);
});

test("navigation is blocked during save and a double click commits only once", async ({ page }) => {
  const sidecar = new MockAuthenticatedSidecar(900, 750);
  await sidecar.install(page);
  await createVault(page);
  const title = "Generated single transaction";
  await page.getByRole("button", { name: "Add password", exact: true }).click();
  await page.getByLabel("Website or app name", { exact: true }).fill(title);
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.evaluate((element) => {
    (element as HTMLButtonElement).click();
    (element as HTMLButtonElement).click();
  });
  await expect(page.getByRole("button", { name: "Saving…", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await expect(page.getByText("Save in progress; please wait", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Website or app name", { exact: true })).toHaveValue(title);
  await expect(page.locator(".list-pane").getByText(title, { exact: true })).toBeVisible({ timeout: 3_000 });
  expect(sidecar.writes).toEqual({ create: 1, update: 0, delete: 0 });
  expect(sidecar.persistedEntries).toHaveLength(1);
});

test("automatic lock warns and clears plaintext without committing an account", async ({ page }) => {
  const sidecar = new MockAuthenticatedSidecar(2);
  await sidecar.install(page);
  await createVault(page);
  await page.getByRole("button", { name: "Add password", exact: true }).click();
  await page.getByLabel("Website or app name", { exact: true }).fill("Generated auto-lock draft");
  await page.getByLabel("Password", { exact: true }).fill(testData.entryPassword);

  await expect(page.getByRole("alert").filter({ hasText: "Locking in" })).toBeVisible({ timeout: 2_000 });
  await expect(page.getByRole("button", { name: "Unlock", exact: true })).toBeVisible({ timeout: 4_000 });
  expect(sidecar.writes).toEqual({ create: 0, update: 0, delete: 0 });
  const storage = await page.evaluate(() => JSON.stringify({ local: localStorage, session: sessionStorage }));
  expect(storage).not.toContain(testData.entryPassword);
});
