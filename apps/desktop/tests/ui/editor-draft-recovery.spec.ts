import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./journey-test";
import { startGeneratedSidecar } from "./live-sidecar";
import { testData } from "./test-data";

test.use({ trace: "off", screenshot: "off" });

test("idle lock keeps an encrypted edit recoverable; saving consumes it once", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const sidecar = await startGeneratedSidecar(page);
  try {
    await page.addInitScript(() => localStorage.setItem("vault_locale", "en"));
    await page.clock.install();
    await page.goto("/");
    await page.getByLabel("Master password", { exact: true }).fill(testData.masterPassword);
    await page.getByLabel("Confirm master password").fill(testData.masterPassword);
    await page.getByRole("button", { name: "Create and unlock", exact: true }).click();
    await page.getByRole("button", { name: "Add password", exact: true }).click();
    await page.getByLabel("Website or app name", { exact: true }).fill("Generated recoverable edit");
    await page.getByLabel("Password", { exact: true }).fill(testData.entryPassword);
    await page.getByLabel("Notes", { exact: true }).fill("Generated unfinished note");
    await page.getByRole("button", { name: "More options", exact: true }).click();
    await page.locator("#entry-attachments").setInputFiles({ name: "generated-recovery.txt", mimeType: "text/plain", buffer: Buffer.from("Generated attachment for draft recovery") });
    await expect(page.getByText("Draft saved encrypted; resume after unlocking", { exact: true })).toBeVisible();
    const beforeLock = await new AxeBuilder({ page }).analyze();
    expect(beforeLock.violations.filter(item => ["serious", "critical"].includes(item.impact || "")).map(item => item.id)).toEqual([]);
    await page.clock.fastForward(15 * 60 * 1000 + 1000);
    await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
    await expect(page.locator("#entry-password")).toHaveCount(0);
    await page.clock.resume();
    await page.getByLabel("Master password", { exact: true }).fill(testData.masterPassword);
    await page.getByRole("button", { name: "Unlock", exact: true }).click();
    const recovery = page.getByRole("region", { name: "Unfinished edits" });
    await expect(recovery).toBeVisible();
    const recoveryAccessibility = await new AxeBuilder({ page }).analyze();
    expect(recoveryAccessibility.violations.filter(item => ["serious", "critical"].includes(item.impact || "")).map(item => item.id)).toEqual([]);
    const storage = await page.evaluate(() => JSON.stringify({ local: localStorage, session: sessionStorage }));
    expect(storage.includes(testData.entryPassword)).toBe(false);
    await recovery.screenshot({ path: testInfo.outputPath("encrypted-draft-recovery-en.png") });
    await recovery.getByRole("button", { name: "Resume editing" }).click();
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue(testData.entryPassword);
    await expect(page.getByLabel("Notes", { exact: true })).toHaveValue("Generated unfinished note");
    await page.getByRole("button", { name: "More options", exact: true }).click();
    await expect(page.getByText(/generated-recovery.txt/)).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", { name: "Open Generated recoverable edit", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Unfinished edits" })).toHaveCount(0);
    await page.reload();
    await page.getByLabel("Master password", { exact: true }).fill(testData.masterPassword);
    await page.getByRole("button", { name: "Unlock", exact: true }).click();
    await expect(page.getByRole("button", { name: "Open Generated recoverable edit", exact: true })).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Unfinished edits" })).toHaveCount(0);
  } finally { await sidecar.stop(); }
});

test("explicitly discarding an edit removes its encrypted recovery checkpoint", async ({ page }) => {
  test.setTimeout(60_000);
  const sidecar = await startGeneratedSidecar(page);
  try {
    await page.addInitScript(() => localStorage.setItem("vault_locale", "zh"));
    await page.goto("/");
    await page.getByLabel("主密码", { exact: true }).fill(testData.masterPassword);
    await page.getByLabel("再次输入主密码").fill(testData.masterPassword);
    await page.getByRole("button", { name: "创建并解锁", exact: true }).click();
    await page.getByRole("button", { name: "添加密码", exact: true }).click();
    await page.getByLabel("网站或应用名称", { exact: true }).fill("Generated discardable edit");
    await expect(page.getByText("草稿已加密保存，解锁后可继续编辑", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: /放弃/ }).click();
    await expect(page.getByRole("region", { name: "未完成的编辑" })).toHaveCount(0);
    await page.getByRole("button", { name: "立即锁定", exact: true }).click();
    await page.getByLabel("主密码", { exact: true }).fill(testData.masterPassword);
    await page.getByRole("button", { name: "解锁", exact: true }).click();
    await expect(page.getByRole("region", { name: "未完成的编辑" })).toHaveCount(0);
    await page.getByRole("button", { name: "添加密码", exact: true }).click();
    await page.getByLabel("网站或应用名称", { exact: true }).fill("Generated checkpoint to discard");
    await expect(page.getByText("草稿已加密保存，解锁后可继续编辑", { exact: true })).toBeVisible();
    await page.reload();
    await page.getByLabel("主密码", { exact: true }).fill(testData.masterPassword);
    await page.getByRole("button", { name: "解锁", exact: true }).click();
    const recovery = page.getByRole("region", { name: "未完成的编辑" });
    await recovery.getByRole("button", { name: "丢弃草稿", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "丢弃此草稿？" });
    await confirmation.getByRole("button", { name: "取消", exact: true }).click();
    await expect(recovery).toBeVisible();
    await recovery.getByRole("button", { name: "丢弃草稿", exact: true }).click();
    await confirmation.getByRole("button", { name: "丢弃草稿", exact: true }).click();
    await expect(recovery).toHaveCount(0);
  } finally { await sidecar.stop(); }
});

test("a failed draft deletion still allows immediate manual locking", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const sidecar = await startGeneratedSidecar(page);
  try {
    await page.addInitScript(() => localStorage.setItem("vault_locale", "en"));
    await page.goto("/");
    await page.getByLabel("Master password", { exact: true }).fill(testData.masterPassword);
    await page.getByLabel("Confirm master password").fill(testData.masterPassword);
    await page.getByRole("button", { name: "Create and unlock", exact: true }).click();
    await page.getByRole("button", { name: "Add password", exact: true }).click();
    await page.getByLabel("Website or app name", { exact: true }).fill("Generated retained checkpoint");
    await expect(page.getByText("Draft saved encrypted; resume after unlocking", { exact: true })).toBeVisible();
    testInfo.annotations.push({ type: "expected-request-failures", description: "1" });
    await page.route("**/api/personal/drafts/*", route => route.request().method() === "DELETE"
      ? route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ detail: "Generated draft deletion failure" }) })
      : route.continue());
    await page.getByRole("button", { name: "Lock now", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes", exact: true }).click();
    await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
    await page.unroute("**/api/personal/drafts/*");
    await page.getByLabel("Master password", { exact: true }).fill(testData.masterPassword);
    await page.getByRole("button", { name: "Unlock", exact: true }).click();
    await expect(page.getByRole("region", { name: "Unfinished edits" })).toBeVisible();
  } finally { await sidecar.stop(); }
});
