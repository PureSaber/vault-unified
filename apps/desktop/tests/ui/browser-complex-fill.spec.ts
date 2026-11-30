import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./journey-test";
import { testData } from "./test-data";

const script = readFileSync(new URL("../../../browser-extension/fill.js", import.meta.url), "utf8");
async function setup(page: Page, html: string) {
  await page.goto("/");
  await page.setContent(html);
  await page.addScriptTag({ content: script });
  await page.evaluate(() => {
    (window as any).submits = 0;
    document.addEventListener("submit", event => { event.preventDefault(); (window as any).submits++; });
  });
}
async function fill(page: Page, overrides: Record<string, unknown> = {}) {
  const result = await page.evaluate(values => (window as any).vaultUnifiedFillInputs({ pageOrigin: location.origin, ...values }), {
    username: "generated-user", password: testData.entryPassword, ...overrides,
  });
  expect(await page.evaluate(() => (window as any).submits)).toBe(0);
  return result;
}

test("login next to registration chooses the current password and excludes confirmation fields", async ({ page }) => {
  await setup(page, '<form><input id="login-user" autocomplete="section-login username"><input id="current" type="password" autocomplete="section-login current-password"></form><form><input id="signup-user" autocomplete="username"><input id="new" type="password" autocomplete="new-password"><input id="confirm" type="password" autocomplete="new-password"></form>');
  expect((await fill(page)).reason).toBe("filled");
  await expect(page.locator("#login-user")).toHaveValue("generated-user");
  await expect(page.locator("#current")).toHaveValue(testData.entryPassword);
  for (const id of ["signup-user", "new", "confirm"]) await expect(page.locator(`#${id}`)).toHaveValue("");
});

test("a chosen form receives credentials and capture reads only the chosen form", async ({ page }) => {
  await setup(page, '<form aria-label="Customer"><input id="a-user"><input id="a-pass" type="password"></form><form aria-label="Staff"><input id="b-user"><input id="b-pass" type="password"></form>');
  const choices = await fill(page);
  expect(choices.reason).toBe("choose-target");
  expect(choices.targets).toHaveLength(2);
  expect(choices.targets[1].label).toContain("Staff");
  expect((await fill(page, { targetId: choices.targets[1].id })).reason).toBe("filled");
  await expect(page.locator("#a-user")).toHaveValue("");
  await expect(page.locator("#a-pass")).toHaveValue("");
  await expect(page.locator("#b-user")).toHaveValue("generated-user");
  await expect(page.locator("#b-pass")).toHaveValue(testData.entryPassword);
  const capture = await fill(page, { capture: true });
  const captured = await fill(page, { capture: true, targetId: capture.targets[1].id });
  expect(captured).toEqual({ reason: "captured", username: "generated-user", password: testData.entryPassword });
});

test("multiple password fields in one form offer a location instead of rejecting the page", async ({ page }) => {
  await setup(page, '<form><input id="user" autocomplete="username"><label>Personal password<input id="a" type="password"></label><label>Work password<input id="b" type="password"></label></form>');
  const choices = await fill(page);
  expect(choices.targets.map((target: any) => target.label)).toEqual(["1. Personal password", "2. Work password"]);
  expect((await fill(page, { targetId: choices.targets[1].id })).reason).toBe("filled");
  await expect(page.locator("#a")).toHaveValue("");
  await expect(page.locator("#b")).toHaveValue(testData.entryPassword);
});

test("focused password selects its form without another choice", async ({ page }) => {
  await setup(page, '<form><input id="a-user"><input id="a-pass" type="password"></form><form><input id="b-user"><input id="b-pass" type="password"></form>');
  await page.locator("#b-pass").focus();
  expect((await fill(page)).reason).toBe("filled");
  await expect(page.locator("#b-user")).toHaveValue("generated-user");
  await expect(page.locator("#a-pass")).toHaveValue("");
});

test("username-only and password-only steps fill without confusing search or OTP fields", async ({ page }) => {
  await setup(page, '<form><input id="search" type="search"></form><form><input id="user" autocomplete="username"><input id="otp" autocomplete="one-time-code"></form>');
  expect((await fill(page)).reason).toBe("filled");
  await expect(page.locator("#user")).toHaveValue("generated-user");
  await expect(page.locator("#otp")).toHaveValue("");
  await expect(page.locator("#search")).toHaveValue("");
  await page.evaluate(() => { document.body.innerHTML = '<input id="pass" type="password">'; });
  expect((await fill(page)).reason).toBe("filled");
  await expect(page.locator("#pass")).toHaveValue(testData.entryPassword);
});

test("form associations and formless sections keep companion fields in their own login", async ({ page }) => {
  await setup(page, '<form id="first"></form><form id="second"></form><input id="a-user" form="first"><input id="a-pass" type="password" form="first"><input id="b-user" form="second"><input id="b-pass" type="password" form="second">');
  let choices = await fill(page);
  await fill(page, { targetId: choices.targets[1].id });
  await expect(page.locator("#b-user")).toHaveValue("generated-user");
  await expect(page.locator("#a-user")).toHaveValue("");
  await page.evaluate(() => { document.body.innerHTML = '<section><input id="a-user"><input type="password"></section><section><input id="b-user"><input type="password"></section>'; });
  choices = await fill(page);
  await fill(page, { targetId: choices.targets[1].id });
  await expect(page.locator("#b-user")).toHaveValue("generated-user");
  await expect(page.locator("#a-user")).toHaveValue("");
});

test("new-password filling and capture stay in the selected change form", async ({ page }) => {
  await setup(page, '<form aria-label="Customer"><input id="current-a" type="password" autocomplete="current-password"><input id="new-a" type="password" autocomplete="new-password"><input id="confirm-a" type="password" autocomplete="new-password"></form><form aria-label="Staff"><input id="current-b" type="password" autocomplete="current-password"><input id="new-b" type="password" autocomplete="new-password"><input id="confirm-b" type="password" autocomplete="new-password"></form>');
  const choices = await fill(page, { newPassword: true });
  expect((await fill(page, { newPassword: true, targetId: choices.targets[1].id })).reason).toBe("new-filled");
  await expect(page.locator("#new-b")).toHaveValue(testData.entryPassword);
  await expect(page.locator("#confirm-b")).toHaveValue(testData.entryPassword);
  for (const id of ["current-a", "new-a", "confirm-a", "current-b"]) await expect(page.locator(`#${id}`)).toHaveValue("");
  await page.locator("#confirm-b").fill("generated-mismatch");
  await page.locator("#confirm-b").blur();
  const capture = await fill(page, { capture: true });
  expect((await fill(page, { capture: true, targetId: capture.targets[1].id })).reason).toBe("password-mismatch");
});

test("TOTP choices affect only the chosen code input and respect expiry and length", async ({ page }) => {
  await setup(page, '<form><input id="a" autocomplete="one-time-code"><input id="pass" type="password"></form><form><input id="b" autocomplete="section-verify one-time-code"></form>');
  const otp = { otp: "123456", expiresAt: Date.now() + 30_000 };
  const choices = await fill(page, otp);
  expect(choices.reason).toBe("choose-target");
  expect((await fill(page, { ...otp, targetId: choices.targets[1].id })).reason).toBe("otp-filled");
  await expect(page.locator("#a")).toHaveValue("");
  await expect(page.locator("#b")).toHaveValue(otp.otp);
  await expect(page.locator("#pass")).toHaveValue("");
  await page.locator("#b").focus();
  expect((await fill(page, { ...otp, expiresAt: 0 })).reason).toBe("otp-expired");
  expect((await fill(page, { ...otp, expiresAt: undefined })).reason).toBe("otp-expired");
  await page.locator("#b").evaluate(input => { input.maxLength = 1; });
  expect((await fill(page, otp)).reason).toBe("otp-target-too-short");
});

for (const mutation of ["replace", "move", "new-password", "hidden"]) test(`chosen targets are rechecked after ${mutation}`, async ({ page }) => {
  await setup(page, '<form><input id="a" type="password"></form><form><input id="b" type="password"></form>');
  const choices = await fill(page);
  await page.evaluate(mutation => {
    const input = document.querySelector<HTMLInputElement>("#b")!;
    if (mutation === "replace") input.replaceWith(input.cloneNode());
    if (mutation === "move") document.querySelector("form")!.append(input);
    if (mutation === "new-password") input.autocomplete = "new-password";
    if (mutation === "hidden") input.style.visibility = "hidden";
  }, mutation);
  expect((await fill(page, { targetId: choices.targets[1].id })).reason).toBe("target-changed");
  await expect(page.locator("#a")).toHaveValue("");
  await expect(page.locator("#b")).toHaveValue("");
});

test("page identity and synchronous field replacement stop password writes", async ({ page }) => {
  await setup(page, '<form><input id="user" autocomplete="username"><input id="pass" type="password"></form>');
  expect((await fill(page, { pageOrigin: "https://other.invalid" })).reason).toBe("page-changed");
  await expect(page.locator("#user")).toHaveValue("");
  await page.locator("#user").evaluate(input => input.addEventListener("input", () => document.querySelector("#pass")!.replaceWith(document.querySelector("#pass")!.cloneNode())));
  expect((await fill(page)).reason).toBe("target-changed");
  await expect(page.locator("#pass")).toHaveValue("");
});

test("dynamic inputs can be retried after replacement", async ({ page }) => {
  await setup(page, '<div id="mount"></div>');
  expect((await fill(page)).reason).toBe("no-password-field");
  await page.locator("#mount").evaluate(mount => { mount.innerHTML = '<form><input id="user"><input id="pass" type="password"></form>'; });
  expect((await fill(page)).reason).toBe("filled");
  await expect(page.locator("#pass")).toHaveValue(testData.entryPassword);
});
