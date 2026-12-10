import { test } from "@playwright/test";
import { BASE_URL } from "./base-url";
import { contextFor, expect, finding, matrix, paintStats, looksBlank } from "./matrix/helpers";

/**
 * FORM MATRIX · sign in, forgot password, sign up (signed out) and My account (signed in).
 * Plain-language messages, Enter submits, no technical text, no blank paint.
 */
test.setTimeout(180_000);
const TECH = /ZodError|invalid_type|\[object Object\]|undefined|NaN|stack|TypeError|INVALID_EMAIL_OR_PASSWORD/;

test.describe("signed out", () => {
  test("Sign in: empty, bad email, wrong password; Enter submits; messages are plain", async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await page.goto("/login");
    const email = page.locator('input[name="email"]');
    const pw = page.locator('input[name="password"]');
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    expect(await page.locator("form :invalid").count(), "empty fields are flagged").toBeGreaterThan(0);
    await email.fill("not-an-email");
    await pw.fill("x");
    await pw.press("Enter");
    expect(await page.locator("form :invalid").count(), "bad email is flagged").toBeGreaterThan(0);
    await email.fill("nobody-matrix@example.com");
    await pw.fill("WrongPassword1!");
    await pw.press("Enter");
    const msg = page.locator('[role="alert"]').first();
    await expect(msg).toBeVisible({ timeout: 15_000 });
    await expect(msg).not.toHaveText(TECH);
    expect(page.url()).toContain("/login");
    await ctx.close();
  });

  test("Forgot password: bad email refused, good email gets the same neutral answer", async ({ browser }, info) => {
    const ctx = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await page.goto("/forgot-password");
    const email = page.locator('input[type="email"], input[name="email"]').first();
    await email.fill("bad");
    await email.press("Enter");
    expect(await page.locator("form :invalid").count()).toBeGreaterThan(0);
    await email.fill("nobody-matrix@example.com");
    await email.press("Enter");
    await page.waitForTimeout(2000);
    const body = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    if (TECH.test(body)) finding(info, { area: "forgot password", severity: "S3", title: "technical text", detail: body.slice(0, 200) });
    expect(body).not.toMatch(/no account|not found|doesn't exist/i); // no account enumeration
    await ctx.close();
  });

  test("Sign up: first step refuses empty and bad values in plain words", async ({ browser }, info) => {
    const ctx = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await page.goto("/signup");
    await page.waitForLoadState("networkidle").catch(() => undefined);
    expect(looksBlank(paintStats(await page.screenshot())), "signup paints").toBe(false);
    const next = page.getByRole("button", { name: /continue|next|get started|sign up/i }).first();
    await expect(next).toBeVisible({ timeout: 15_000 });
    await next.click();
    await page.waitForTimeout(600);
    const invalid = await page.locator("form :invalid").count();
    const alerts = await page.locator('[role="alert"]').allInnerTexts();
    expect(invalid + alerts.length).toBeGreaterThan(0);
    for (const a of alerts) if (TECH.test(a)) finding(info, { area: "sign up", severity: "S3", title: "technical text", detail: a });
    await ctx.close();
  });
});

test.describe("signed in · My account", () => {
  test("change password: wrong current, too short, mismatch are refused in plain words; nothing changes", async ({ browser }, info) => {
    const ctx = await contextFor(browser, matrix("viewer"));
    const page = await ctx.newPage();
    await page.goto("/settings/account");
    const cur = page.locator('input[name="currentPassword"]');
    if (!(await cur.isVisible({ timeout: 5_000 }).catch(() => false))) await page.getByRole("button", { name: /change password|password/i }).first().click();
    await expect(cur).toBeVisible({ timeout: 15_000 });
    const form = page.locator("form", { has: cur });
    const submit = form.getByRole("button").last();
    const msgs: string[] = [];
    for (const [c, n, k, why] of [["Demo@2026", "short", "short", "too short"], ["Demo@2026", "LongEnough#2027", "Different#2027", "mismatch"], ["WrongPass#1", "LongEnough#2027", "LongEnough#2027", "wrong current"]] as const) {
      await cur.fill(c);
      await page.locator('input[name="newPassword"]').fill(n);
      await page.locator('input[name="confirm"]').fill(k);
      await submit.click();
      await page.waitForTimeout(1200);
      const t = [...(await form.locator('[role="alert"], .text-danger').allInnerTexts()), ...(await page.locator("[data-sonner-toast]").allInnerTexts())].join(" ").trim();
      const invalid = await form.locator(":invalid").count();
      msgs.push(`${why}: ${t || (invalid ? "(browser check)" : "NO MESSAGE")}`);
      if (!t && !invalid) finding(info, { area: "My account · password", severity: "S3", title: `${why}: no message`, detail: "nothing tells the user what is wrong" });
      if (TECH.test(t)) finding(info, { area: "My account · password", severity: "S3", title: `${why}: technical text`, detail: t.slice(0, 150) });
    }
    info.annotations.push({ type: "messages", description: msgs.join(" · ") });
    await ctx.close();
    // The password still works.
    const api = await (await import("@playwright/test")).request.newContext({ baseURL: BASE_URL });
    const r = await api.post("/api/auth/sign-in/email", { headers: { Origin: BASE_URL }, data: { email: matrix("viewer"), password: "Demo@2026" } });
    expect([200, 429]).toContain(r.status());
    await api.dispose();
  });
});
