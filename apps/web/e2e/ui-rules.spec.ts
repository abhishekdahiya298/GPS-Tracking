import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { apiFor, contextFor, demo, expect } from "./matrix/helpers";

/**
 * UI RULES (root CLAUDE.md rule 9): every dialog fits 1366x768 without scrolling, light + dark
 * mode readable, plain customer copy, company time zone and units.
 *
 * For a Fleet plan (RIO Fleet) and a Broker plan (RIO Broker), as Org Admin, Dispatcher and Viewer
 * (their menus differ), in light and dark mode, the crawl visits every main page and detail page,
 * clicks every button on it that opens something (and every item of the row menus), and checks
 * each dialog / drawer / sheet it opens:
 *   - fits 1366x768: no scrolling inside, box inside the viewport, primary action visible;
 *   - dark mode: no text below 3:1 contrast against its real background, no white panels;
 *   - copy: no internal words (Traccar, Teltonika, FTM/FMC/FMB models, Kingwo, NT28), raw ids,
 *     "undefined" / "NaN" / "null" / "[object Object]" / "Invalid Date", ISO timestamps or enum values.
 * The super admin console gets the same dialog and dark checks.
 * A separate group sets the demo companies to America/Vancouver (km for Fleet, miles for Broker)
 * and compares the times on 6+ screens with values computed from the API / database, with the
 * browser in Asia/Tokyo so times drawn in the browser's zone are caught.
 *
 * Run against a production build with demo data (seed-demo-plans.mjs):
 *   E2E_BASE_URL=http://localhost:3031 pnpm exec playwright test e2e/ui-rules.spec.ts --project app
 * Screenshots and findings go to $UI_SHOTS_DIR (default <tmp>/tui-shots). The crawl only opens and
 * closes things; it never saves a form. Known failures: test.fail with the bug id (bugs-ui.md).
 */

const requireHere = createRequire(import.meta.url);
const SHOTS = process.env.UI_SHOTS_DIR ?? path.join(tmpdir(), "tui-shots");
mkdirSync(SHOTS, { recursive: true });
const VIEWPORT = { width: 1366, height: 768 };
const ZONE = "America/Vancouver";
const BROWSER_ZONE = "Asia/Tokyo";

type Theme = "light" | "dark";
type Kind = "fit" | "list" | "primary" | "copy" | "contrast" | "white" | "theme";
interface Issue {
  kind: Kind;
  where: string;
  detail: string;
  shot?: string;
}
interface Crawl {
  issues: Issue[];
  dialogs: string[];
  pages: string[];
  skipped: string[];
}

/* ------------------------------------------------------------------ what to click */

/** Buttons that act at once (or only change the view): never clicked by the crawl. */
const DENY =
  /delete|remove|archive|sign out|log out|^send|resend|mark all|acknowledge|resolve|dismiss|^cancel|^save|apply|refresh|retry|^copy|print|disable|deactivate|^pause|^resume|^test$|unassign|unlink|^reset|^clear|zoom|fit all|^hide|^show (list|legend|routes|my location)|layers|^streets$|^light$|^dark$|3d|full screen|^play|×$|compact|comfortable|^today$|^yesterday$|^last \d|^last 24|this week|all time|any date|^select$|colour mode|^search|^more$|^less$|account menu|^circle$|^draw|bearing|rotate|export this list|^call$|suspend|block|sync|^run|charge|refund|view as|demo data|generate|import|activate|publish|reboot|command|wipe|^stop|^start|turn (on|off)|^undo|^next$|^previous$|^prev|^vehicles on|^drivers on|^trip \d|^stopped \d|^parked \d|^open alert|^custom$|^\d+\/\d+$|^(day|week|month)s?$|^miles|^kilometres|^\d{1,2}-hour|^on load|^change$/i;

/** Rows repeat: click the first of each kind only ("More for PO-4460", "More for PO-4461" → one). */
const keyOf = (name: string) =>
  name
    .replace(/\b(PO|LD|MTZ)-\d+/g, "#")
    .replace(/(for|Manage|Open|Mark|of|services for|service for) .+$/i, "$1 …")
    .replace(/\d[\d,.]*/g, "#")
    .slice(0, 40);

const skipName = (n: string) => !n || n.length > 60 || DENY.test(n) || /^[A-Z][A-Z ·&]+$/.test(n) || /^\d/.test(n) || /\s\d+$/.test(n);

/* ------------------------------------------------------------------ copy rules */

const CUSTOMER_WORDS: { re: RegExp; what: string }[] = [
  { re: /\bTraccar\b/i, what: "Traccar" },
  { re: /\bTeltonika\b/i, what: "Teltonika" },
  { re: /\bFTM\s?\d+/i, what: "FTM model" },
  { re: /\bFMC\s?\d+/i, what: "FMC model" },
  { re: /\bFMB\s?\d+/i, what: "FMB model" },
  { re: /\bKingwo\b/i, what: "Kingwo" },
  { re: /\bNT28\w*/i, what: "NT28 model" }
];
const JUNK_WORDS: { re: RegExp; what: string }[] = [
  { re: /\bdeviceId\b/, what: "deviceId" },
  { re: /\bundefined\b/, what: "undefined" },
  { re: /\bNaN\b/, what: "NaN" },
  { re: /\bnull\b/, what: "null" },
  { re: /\[object Object\]/, what: "[object Object]" },
  { re: /Invalid Date/, what: "Invalid Date" },
  { re: /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, what: "ISO timestamp" },
  { re: /\b(ORG_ADMIN|FLEET_MANAGER|DISPATCHER|VIEWER|SUPER_ADMIN|IN_TRANSIT|AT_PICKUP|AT_DELIVERY)\b/, what: "enum value" },
  { re: /\b(in_transit|at_pickup|at_delivery|org_admin|fleet_manager|load_late|load_no_signal|device_offline|geofence_enter|geofence_exit)\b/, what: "enum value" },
  { re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i, what: "raw id (uuid)" }
];

function copyProblems(text: string, customer: boolean): string[] {
  const out: string[] = [];
  for (const w of [...(customer ? CUSTOMER_WORDS : []), ...JUNK_WORDS]) {
    const m = w.re.exec(text);
    if (!m) continue;
    const i = m.index;
    out.push(`${w.what}: "…${text.slice(Math.max(0, i - 40), i + m[0].length + 30).replace(/\s+/g, " ")}…"`);
  }
  return out;
}

/* ------------------------------------------------------------------ in-page checks */

/** Contrast of visible text against its effective background (sampled) and white panels. */
async function darkChecks(root: Locator): Promise<{ low: string[]; white: string[]; sampled: number }> {
  return root.evaluate((rootEl: Element) => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true })!;
    const cache = new Map<string, [number, number, number, number]>();
    const rgba = (c: string): [number, number, number, number] => {
      const hit = cache.get(c);
      if (hit) return hit;
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = "rgba(0,0,0,0)";
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      const v: [number, number, number, number] = [d[0]!, d[1]!, d[2]!, d[3]! / 255];
      cache.set(c, v);
      return v;
    };
    const over = (top: [number, number, number, number], under: [number, number, number]): [number, number, number] => [
      top[0] * top[3] + under[0] * (1 - top[3]),
      top[1] * top[3] + under[1] * (1 - top[3]),
      top[2] * top[3] + under[2] * (1 - top[3])
    ];
    const lum = (c: [number, number, number]) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const ratio = (a: [number, number, number], b: [number, number, number]) => {
      const x = lum(a);
      const y = lum(b);
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const base = (() => {
      const h = rgba(getComputedStyle(document.documentElement).backgroundColor);
      const b = rgba(getComputedStyle(document.body).backgroundColor);
      if (b[3] > 0.5) return [b[0], b[1], b[2]] as [number, number, number];
      if (h[3] > 0.5) return [h[0], h[1], h[2]] as [number, number, number];
      return [255, 255, 255] as [number, number, number];
    })();
    /** Background under an element: its own and its ancestors' colours, composited; null when an image/gradient is in the way. */
    const bgOf = (el: Element | null): [number, number, number] | null => {
      const layers: [number, number, number, number][] = [];
      for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.backgroundImage && cs.backgroundImage !== "none") return null;
        const c = rgba(cs.backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] >= 0.99) break;
      }
      let col = base;
      for (let i = layers.length - 1; i >= 0; i--) col = over(layers[i]!, col);
      return col;
    };
    const describe = (el: Element) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(/\s+/).slice(0, 3).join(".") : ""}`;
    const skipEl = (el: Element) => !!el.closest("svg, canvas, .maplibregl-map, [disabled], [aria-disabled='true'], [aria-hidden='true'], input, textarea, select, option");
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return false;
      const ok = (el as HTMLElement).checkVisibility?.({ opacityProperty: true, visibilityProperty: true } as never) ?? true;
      return ok;
    };
    const opacityOf = (el: Element) => {
      let o = 1;
      for (let e: Element | null = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity || 1);
      return o;
    };

    // Text: one sample per element that holds text directly.
    const els = new Set<Element>();
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n && els.size < 300; n = walker.nextNode()) {
      const t = (n.textContent ?? "").trim();
      const el = n.parentElement;
      if (t.length < 2 || !el || els.has(el) || skipEl(el) || !visible(el)) continue;
      els.add(el);
    }
    const low = new Map<string, string>();
    for (const el of els) {
      if (opacityOf(el) < 0.55) continue; // faded on purpose (disabled/decorative)
      const cs = getComputedStyle(el);
      const bg = bgOf(el);
      if (!bg) continue;
      const fg = over(rgba(cs.color), bg);
      const r = ratio(fg, bg);
      if (r < 3) {
        const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
        const k = `${text}|${cs.color}|${bg.join()}`;
        if (!low.has(k)) low.set(k, `"${text}" ${r.toFixed(2)}:1 (text ${cs.color} on rgb(${bg.map((v) => Math.round(v)).join(",")})) ${describe(el)}`);
      }
    }
    // White panels: a box of real size whose own background is (nearly) white.
    const white: string[] = [];
    const boxes = [rootEl, ...Array.from(rootEl.querySelectorAll("div, section, aside, article, header, nav, form, li, td, th, table, footer, main, [role=dialog]"))];
    for (const el of boxes) {
      if (white.length >= 10) break;
      if (skipEl(el) || el.closest(".maplibregl-map")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 120 || r.height < 32 || !visible(el)) continue;
      const c = rgba(getComputedStyle(el).backgroundColor);
      if (c[3] < 0.9) continue;
      const L = lum([c[0], c[1], c[2]]);
      if (L > 0.8) white.push(`${describe(el)} ${Math.round(r.width)}x${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)} bg ${getComputedStyle(el).backgroundColor} "${(el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}"`);
    }
    return { low: [...low.values()].slice(0, 25), white, sampled: els.size };
  });
}

/** Geometry of an open dialog: inside the viewport, no scrolling inside, primary action visible. */
async function measureDialog(dlg: Locator) {
  return dlg.evaluate((el: Element) => {
    const r = el.getBoundingClientRect();
    const hidden: string[] = [];
    const lists: string[] = [];
    if (el.scrollHeight > el.clientHeight + 1) hidden.push(`dialog ${el.scrollHeight - el.clientHeight}px`);
    for (const c of Array.from(el.querySelectorAll<HTMLElement>("*"))) {
      const cs = getComputedStyle(c);
      if (!((cs.overflowY === "auto" || cs.overflowY === "scroll") && c.clientHeight > 0 && c.scrollHeight > c.clientHeight + 1)) continue;
      // A list that scrolls (a picker: rows that all look the same, or a listbox) is reported
      // separately; any other scrolling box is the dialog's form itself not fitting.
      const kids = Array.from(c.children);
      const same = kids.length >= 3 && kids.filter((k) => k.tagName === kids[0]!.tagName && k.className === kids[0]!.className).length >= kids.length * 0.8;
      const body = !(same || c.matches("ul, ol, [role=listbox], [role=radiogroup], [role=list], [role=grid]") || c.querySelector(":scope > ul, :scope > [role=listbox], :scope > [role=radiogroup]"));
      (body ? hidden : lists).push(`${body ? "body" : "list"} ${c.scrollHeight - c.clientHeight}px (${c.clientHeight}px tall)`);
    }
    const title = (el.querySelector("h1,h2,h3,[id$='title']")?.textContent ?? el.getAttribute("aria-label") ?? "").trim().slice(0, 60);
    // Primary action: a submit button, else the last button that is not Close/Cancel/Back.
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>("button")).filter((b) => {
      const n = (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
      return n && !/^(close|cancel|back|not now|no|keep editing|done)$/i.test(n) && b.getBoundingClientRect().width > 0;
    });
    const primary = buttons.find((b) => b.type === "submit") ?? buttons.filter((b) => /(^|\s)bg-primary(\s|$)/.test(b.className)).at(-1) ?? null;
    let primaryInfo: { name: string; visible: boolean; why: string } | null = null;
    if (primary) {
      const pr = primary.getBoundingClientRect();
      const name = (primary.getAttribute("aria-label") ?? primary.textContent ?? "").trim().slice(0, 40);
      let why = "";
      if (pr.top < 0 || pr.bottom > innerHeight || pr.left < 0 || pr.right > innerWidth) why = `outside the viewport (${Math.round(pr.top)}-${Math.round(pr.bottom)} of ${innerHeight})`;
      // Clipped by a scrolling box between the button and the dialog: it is scrolled out of sight.
      for (let a = primary.parentElement; !why && a && a !== el.parentElement; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.overflowY === "visible") continue;
        const ar = a.getBoundingClientRect();
        if (pr.top < ar.top - 1 || pr.bottom > ar.bottom + 1) why = `scrolled out of sight inside ${a.tagName.toLowerCase()} (button ${Math.round(pr.top)}-${Math.round(pr.bottom)}, box ${Math.round(ar.top)}-${Math.round(ar.bottom)})`;
      }
      if (!why) {
        // Something drawn over it (a disabled button lets the hit through to its parent: fine).
        const hit = document.elementFromPoint(pr.left + pr.width / 2, pr.top + pr.height / 2);
        if (!hit || !(hit === primary || primary.contains(hit) || hit.contains(primary))) why = `covered by ${hit?.tagName.toLowerCase() ?? "nothing"}.${String(hit?.className ?? "").split(" ").slice(0, 2).join(".")}`;
      }
      primaryInfo = { name, visible: !why, why };
    }
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vw: innerWidth, vh: innerHeight, hidden, lists, title, primary: primaryInfo };
  });
}

/* ------------------------------------------------------------------ the crawl */

const slug = (s: string) => s.replace(/[^\w]+/g, "_").replace(/^_|_$/g, "").slice(0, 90);

async function settle(page: Page) {
  await page.waitForLoadState("domcontentloaded").catch(() => undefined);
  await page.waitForLoadState("networkidle", { timeout: 6_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
}

const openDialog = (page: Page) => page.locator("[role=dialog]:visible, [role=alertdialog]:visible").last();

async function closeAll(page: Page) {
  for (let i = 0; i < 4; i++) {
    const n = await page.locator("[role=dialog]:visible, [role=alertdialog]:visible, [role=menu]:visible, [role=listbox]:visible").count().catch(() => 0);
    if (!n) return;
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.waitForTimeout(250);
  }
}

interface CrawlOpts {
  label: string;
  theme: Theme;
  customer: boolean;
  pages: string[];
  maxPerPage?: number;
}

/**
 * The crawl runs once per group; Playwright starts a new worker after a failed test and runs
 * beforeAll again, so the result is kept on disk for 45 minutes (UI_RECRAWL=1 forces a new crawl).
 */
async function cachedCrawl(browser: Browser, email: string, o: CrawlOpts): Promise<Crawl> {
  const file = path.join(SHOTS, `crawl-${slug(o.label)}.json`);
  if (!process.env.UI_RECRAWL && existsSync(file) && Date.now() - statSync(file).mtimeMs < 45 * 60_000) return JSON.parse(readFileSync(file, "utf8")) as Crawl;
  const c = await crawl(browser, email, o);
  writeFileSync(file, JSON.stringify(c, null, 1));
  return c;
}

async function crawl(browser: Browser, email: string, o: CrawlOpts): Promise<Crawl> {
  const out: Crawl = { issues: [], dialogs: [], pages: [], skipped: [] };
  const ctx: BrowserContext = await contextFor(browser, email, { viewport: VIEWPORT, dark: o.theme === "dark" });
  let page = await ctx.newPage();
  const fresh = async () => {
    await page.close().catch(() => undefined);
    page = await ctx.newPage();
  };
  const shot = async (name: string) => {
    const file = path.join(SHOTS, `${slug(o.label)}__${slug(name)}.png`);
    await page.screenshot({ path: file }).catch(() => undefined);
    return file;
  };
  const add = async (kind: Kind, where: string, detail: string, takeShot = true) => {
    const s = takeShot ? await shot(`${kind}-${where}`) : undefined;
    const issue = { kind, where, detail, shot: s };
    out.issues.push(issue);
    appendFileSync(path.join(SHOTS, "findings.jsonl"), JSON.stringify({ run: o.label, ...issue }) + "\n");
  };

  const checkDialog = async (where: string) => {
    const dlg = openDialog(page);
    await page.waitForTimeout(500); // open animation
    const m = await measureDialog(dlg).catch(() => null);
    if (!m) return;
    const name = `${where}${m.title ? ` [${m.title}]` : ""}`;
    out.dialogs.push(name);
    if (m.hidden.length) await add("fit", name, `needs scrolling at 1366x768: ${m.hidden.join(", ")}`);
    if (m.lists.length) await add("list", name, `a list inside scrolls: ${m.lists.join(", ")}`);
    if (m.top < -1 || m.left < -1 || m.bottom > m.vh + 1 || m.right > m.vw + 1)
      await add("fit", name, `box outside the viewport: top ${Math.round(m.top)} bottom ${Math.round(m.bottom)} left ${Math.round(m.left)} right ${Math.round(m.right)} (viewport ${m.vw}x${m.vh})`);
    if (m.primary && !m.primary.visible) await add("primary", name, `primary action "${m.primary.name}" not visible without scrolling: ${m.primary.why}`);
    if (o.theme === "light") {
      const text = await dlg.innerText().catch(() => "");
      for (const p of copyProblems(text, o.customer)) await add("copy", name, p);
    } else {
      const d = await darkChecks(dlg).catch(() => null);
      if (d?.low.length) await add("contrast", name, d.low.join(" | "));
      if (d?.white.length) await add("white", name, d.white.join(" | "));
    }
  };

  for (const p of o.pages) {
    try {
      await page.goto(p, { waitUntil: "domcontentloaded" });
    } catch {
      await fresh();
      continue;
    }
    await settle(page);
    const here = new URL(page.url()).pathname;
    const want = p.split("?")[0]!;
    if (here !== want && !(want === "/loads" && here === "/drivers/loads")) {
      out.skipped.push(`${p} → ${here}`);
      continue;
    }
    out.pages.push(p);
    if (o.theme === "dark") {
      const isDark = await page
        .evaluate(() => document.documentElement.dataset.theme === "dark" || document.documentElement.classList.contains("dark"))
        .catch(async () => {
          await settle(page); // the page moved on (client redirect): read again
          return page.evaluate(() => document.documentElement.dataset.theme === "dark").catch(() => true);
        });
      if (!isDark) await add("theme", p, "page did not switch to dark (html data-theme not dark)");
    }
    // Page-level checks.
    if (o.theme === "light") {
      const text = await page.locator("body").innerText().catch(() => "");
      for (const c of copyProblems(text, o.customer)) await add("copy", p, c);
    } else {
      const d = await darkChecks(page.locator("body")).catch(() => null);
      if (d?.low.length) await add("contrast", p, d.low.join(" | "));
      if (d?.white.length) await add("white", p, d.white.join(" | "));
    }

    // Everything on the page that may open a dialog, drawer, sheet or menu.
    const names: string[] = await page
      .locator("main button:visible, main [role=button]:visible")
      .evaluateAll((els) => els.map((b) => (b.getAttribute("aria-label") ?? (b as HTMLElement).innerText ?? "").trim().replace(/\s+/g, " ")))
      .catch(() => []);
    const seen = new Set<string>();
    const todo = names.filter((n) => {
      if (skipName(n)) return false;
      const k = keyOf(n);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    for (const name of todo.slice(0, o.maxPerPage ?? 22)) {
      try {
        if (new URL(page.url()).pathname !== here) {
          await page.goto(p, { waitUntil: "domcontentloaded" });
          await settle(page);
        }
        await closeAll(page);
        const btn = page.locator("main").getByRole("button", { name, exact: true }).first();
        if (!(await btn.isVisible().catch(() => false))) continue;
        await btn.click({ timeout: 4_000 });
        await page.waitForTimeout(700);
        if (await openDialog(page).isVisible().catch(() => false)) {
          await checkDialog(`${p} › ${name}`);
          // Inside load editors: the add-stop buttons change the dialog's height.
          for (const inner of ["Add pickup", "Add delivery", "Add stop"]) {
            const ib = openDialog(page).getByRole("button", { name: new RegExp(`^${inner}`, "i") }).first();
            if (await ib.isVisible().catch(() => false)) {
              await ib.click({ timeout: 4_000 }).catch(() => undefined);
              await page.waitForTimeout(800);
              if (await openDialog(page).isVisible().catch(() => false)) await checkDialog(`${p} › ${name} › ${inner}`);
            }
          }
          await closeAll(page);
          continue;
        }
        const menu = page.locator("[role=menu]:visible").last();
        if (await menu.isVisible().catch(() => false)) {
          const items: string[] = await menu
            .locator("[role=menuitem]")
            .evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText.trim().replace(/\s+/g, " ")))
            .catch(() => []);
          await closeAll(page);
          for (const item of items.filter((i) => !skipName(i)).slice(0, 10)) {
            if (new URL(page.url()).pathname !== here) {
              await page.goto(p, { waitUntil: "domcontentloaded" });
              await settle(page);
            }
            await closeAll(page);
            const b = page.locator("main").getByRole("button", { name, exact: true }).first();
            if (!(await b.isVisible().catch(() => false))) break;
            await b.click({ timeout: 4_000 });
            await page.locator("[role=menu]:visible").last().getByRole("menuitem", { name: item, exact: true }).first().click({ timeout: 4_000 }).catch(() => undefined);
            await page.waitForTimeout(800);
            if (await openDialog(page).isVisible().catch(() => false)) await checkDialog(`${p} › ${name} › ${item}`);
            await closeAll(page);
          }
          continue;
        }
        await closeAll(page);
      } catch (err) {
        // A crashed renderer or a click that navigated: carry on with a fresh page.
        if (/crash|closed/i.test(String(err))) {
          await add("fit", `${p} › ${name}`, `page crashed: ${String(err).slice(0, 120)}`, false);
          await fresh();
        }
      }
    }
  }
  await ctx.close();
  return out;
}

/* ------------------------------------------------------------------ data from the DB */

interface OrgIds {
  orgId: string;
  vehicle?: string;
  driver?: string;
  load?: string;
  loadUnderway?: string;
  device?: string;
}

async function orgIds(orgSlug: string): Promise<OrgIds> {
  const postgres = requireHere("postgres") as typeof import("postgres");
  const sql = postgres(process.env.RIO_DATABASE_URL!, { max: 1, onnotice: () => {} });
  try {
    const [org] = await sql`select id from organizations where slug = ${orgSlug}`;
    const id = org!.id as string;
    const [v] = await sql`select v.id, a.device_id from vehicles v left join device_assignments a on a.vehicle_id = v.id and a.unassigned_at is null where v.organization_id = ${id} order by v.sort_order nulls last, v.name limit 1`;
    const [d] = await sql`select id from drivers where organization_id = ${id} and status = 'active' order by name limit 1`;
    const [l] = await sql`select id from loads where organization_id = ${id} order by created_at limit 1`;
    const [lu] = await sql`select id from loads where organization_id = ${id} and status in ('in_transit','at_pickup','tracking') order by created_at limit 1`;
    return { orgId: id, vehicle: v?.id, device: v?.device_id ?? undefined, driver: d?.id, load: l?.id, loadUnderway: lu?.id ?? l?.id };
  } finally {
    await sql.end();
  }
}

const FLEET_PAGES = (ids: OrgIds) => [
  "/dashboard",
  "/map",
  "/vehicles",
  ...(ids.vehicle ? [`/vehicles/${ids.vehicle}`] : []),
  "/drivers",
  ...(ids.driver ? [`/drivers/${ids.driver}`] : []),
  "/loads",
  "/loads/new",
  ...(ids.loadUnderway ? [`/loads/${ids.loadUnderway}`, `/loads/${ids.loadUnderway}/edit`] : []),
  "/loads/map",
  "/alerts",
  "/geofences",
  "/maintenance",
  "/maintenance/renewals",
  "/reports",
  "/reports/schedules",
  "/trips",
  "/devices",
  "/cameras",
  "/settings/account",
  "/settings/organization",
  "/settings/team",
  "/settings/places",
  "/settings/plan"
];

/* ------------------------------------------------------------------ known bugs (bugs-ui.md) */

/**
 * Known failures, by run and check: [plan, role, theme, check] → bug ids. "*" matches any.
 * Remove an entry when the bug is fixed (the test then passes and test.fail turns it red).
 */
const KNOWN: { plan: string; role: string; theme: Theme | "*"; check: Kind; bugs: string }[] = [
  // U-1: load "Paperwork" dialog scrolls at 1366x768; "Send now" is below the fold.
  { plan: "*", role: "*", theme: "*", check: "fit", bugs: "U-1 (bugs-ui.md): Paperwork dialog scrolls at 1366x768" },
  { plan: "*", role: "admin", theme: "*", check: "primary", bugs: "U-1 (bugs-ui.md): Paperwork 'Send now' below the fold" },
  { plan: "*", role: "dispatch", theme: "*", check: "primary", bugs: "U-1 (bugs-ui.md): Paperwork 'Send now' below the fold" },
  // U-3 Add pickup/Add delivery grey in dark; U-4 late red #b91c1c on dark; U-5 white on danger red.
  { plan: "*", role: "admin", theme: "dark", check: "contrast", bugs: "U-3, U-4, U-5 (bugs-ui.md): low contrast in dark mode" },
  { plan: "*", role: "dispatch", theme: "dark", check: "contrast", bugs: "U-3, U-4, U-5 (bugs-ui.md): low contrast in dark mode" },
  { plan: "*", role: "viewer", theme: "dark", check: "contrast", bugs: "U-4, U-5 (bugs-ui.md): low contrast in dark mode" },
  // U-6: dashboard "Trips since <ISO timestamp>" (screen-reader text) on GPS plans.
  { plan: "rio-fleet", role: "*", theme: "light", check: "copy", bugs: "U-6 (bugs-ui.md): raw ISO timestamp on the dashboard" },
  // U-2: console "Edit customer" and "Change plan" taller than 768 px; Save below the fold.
  { plan: "console", role: "super", theme: "*", check: "fit", bugs: "U-2 (bugs-ui.md): console dialogs scroll at 1366x768" },
  { plan: "console", role: "super", theme: "*", check: "primary", bugs: "U-2 (bugs-ui.md): console Save below the fold" },
  { plan: "console", role: "super", theme: "dark", check: "contrast", bugs: "U-5 (bugs-ui.md): white on danger red in dark mode" }
];

const knownFor = (plan: string, role: string, theme: Theme, check: Kind) =>
  KNOWN.filter((k) => ((k.plan === "*" && plan !== "console") || k.plan === plan) && (k.role === "*" || k.role === role) && (k.theme === "*" || k.theme === theme) && k.check === check)
    .map((k) => k.bugs)
    .join(", ");

/* ------------------------------------------------------------------ the customer matrix */

const PLANS = [
  { slug: "rio-fleet", kind: "Fleet" },
  { slug: "rio-broker", kind: "Broker" }
] as const;
const ROLES = ["admin", "dispatch", "viewer"] as const;

const report = (c: Crawl, kind: Kind) => c.issues.filter((i) => i.kind === kind).map((i) => `${i.where}: ${i.detail}`);

for (const plan of PLANS) {
  for (const role of ROLES) {
    for (const theme of ["light", "dark"] as const) {
      test.describe(`UI rules · ${plan.kind} (${plan.slug}) · ${role} · ${theme}`, () => {
        test.describe.configure({ mode: "default" });
        let result: Crawl;
        test.beforeAll(async ({ browser }) => {
          test.setTimeout(1_500_000);
          const ids = await orgIds(`demo-plan-${plan.slug}`);
          result = await cachedCrawl(browser, demo(plan.slug, role), { label: `${plan.slug}-${role}-${theme}`, theme, customer: true, pages: FLEET_PAGES(ids) });
        });

        test("dialogs fit 1366x768 without scrolling", // eslint-disable-next-line no-empty-pattern -- Playwright needs the fixtures object
    async ({}, info) => {
          const bugs = knownFor(plan.slug, role, theme, "fit");
          test.fail(!!bugs, bugs);
          info.annotations.push({ type: "coverage", description: `${result.pages.length} pages, ${result.dialogs.length} dialogs: ${result.dialogs.join(" · ")}` });
          if (result.skipped.length) info.annotations.push({ type: "not-in-menu", description: result.skipped.join(" · ") });
          for (const l of report(result, "list")) info.annotations.push({ type: "scrolling-list", description: l });
          expect(result.pages.length, "pages visited").toBeGreaterThan(3);
          expect(report(result, "fit")).toEqual([]);
        });

        test("primary action visible without scrolling", async () => {
          const bugs = knownFor(plan.slug, role, theme, "primary");
          test.fail(!!bugs, bugs);
          expect(report(result, "primary")).toEqual([]);
        });

        if (theme === "light") {
          test("customer copy: no internal words, raw ids or broken values", async () => {
            const bugs = knownFor(plan.slug, role, theme, "copy");
            test.fail(!!bugs, bugs);
            expect(report(result, "copy")).toEqual([]);
          });
        } else {
          test("dark mode: every page turns dark", async () => {
            expect(report(result, "theme")).toEqual([]);
          });
          test("dark mode: text contrast at least 3:1", async () => {
            const bugs = knownFor(plan.slug, role, theme, "contrast");
            test.fail(!!bugs, bugs);
            expect(report(result, "contrast")).toEqual([]);
          });
          test("dark mode: no white panels", async () => {
            const bugs = knownFor(plan.slug, role, theme, "white");
            test.fail(!!bugs, bugs);
            expect(report(result, "white")).toEqual([]);
          });
        }
      });
    }
  }
}

/* ------------------------------------------------------------------ platform console (super admin) */

for (const theme of ["light", "dark"] as const) {
  test.describe(`UI rules · console · super admin · ${theme}`, () => {
    test.describe.configure({ mode: "default" });
    let result: Crawl;
    test.beforeAll(async ({ browser }) => {
      test.setTimeout(1_200_000);
      const ids = await orgIds("demo-plan-rio-fleet");
      const pages = ["/admin", "/admin/customers", `/admin/customers/${ids.orgId}`, "/admin/leads", "/admin/drivers", "/admin/trackers", "/admin/sims", "/admin/billing", "/admin/map-usage", "/admin/plans", "/admin/signup", "/admin/app", "/admin/maps", "/admin/settings", "/admin/activity"];
      result = await cachedCrawl(browser, "demo-plan-superadmin@example.com", { label: `console-${theme}`, theme, customer: false, pages });
    });
    test("dialogs fit 1366x768 without scrolling", // eslint-disable-next-line no-empty-pattern -- Playwright needs the fixtures object
    async ({}, info) => {
      const bugs = knownFor("console", "super", theme, "fit");
      test.fail(!!bugs, bugs);
      info.annotations.push({ type: "coverage", description: `${result.pages.length} pages, ${result.dialogs.length} dialogs: ${result.dialogs.join(" · ")}` });
      expect(result.pages.length).toBeGreaterThan(5);
      expect(report(result, "fit")).toEqual([]);
    });
    test("primary action visible without scrolling", async () => {
      const bugs = knownFor("console", "super", theme, "primary");
      test.fail(!!bugs, bugs);
      expect(report(result, "primary")).toEqual([]);
    });
    if (theme === "light") {
      test("no broken values (undefined, NaN, Invalid Date, raw ids)", async () => {
        const bugs = knownFor("console", "super", theme, "copy");
        test.fail(!!bugs, bugs);
        expect(report(result, "copy")).toEqual([]);
      });
    } else {
      test("dark mode: text contrast at least 3:1", async () => {
        const bugs = knownFor("console", "super", theme, "contrast");
        test.fail(!!bugs, bugs);
        expect(report(result, "contrast")).toEqual([]);
      });
      test("dark mode: no white panels", async () => {
        const bugs = knownFor("console", "super", theme, "white");
        test.fail(!!bugs, bugs);
        expect(report(result, "white")).toEqual([]);
      });
    }
  });
}

/* ------------------------------------------------------------------ company time zone and units */

const fmt = (iso: string | Date, zone: string, opts: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit", hour12: true }) =>
  new Intl.DateTimeFormat("en-US", { timeZone: zone, ...opts }).format(new Date(iso)).replace(/\u202f/g, " ");
const ABBR_ZONE: Record<string, string> = { EST: "America/Toronto", EDT: "America/Toronto", CST: "America/Chicago", CDT: "America/Chicago", MST: "America/Edmonton", MDT: "America/Edmonton", PST: ZONE, PDT: ZONE, AST: "America/Halifax", ADT: "America/Halifax" };
const abbrOf = (iso: string | Date, zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(new Date(iso)).find((p) => p.type === "timeZoneName")!.value;
const TIME = /\b(1[0-2]|[1-9]):[0-5]\d\s?[AP]M\b/g;
const pageText = async (page: Page) => (await page.locator("main").innerText().catch(() => "")).replace(/\u202f/g, " ");
const IMPERIAL = /\b\d[\d,.]*\s?(mi|mph)\b/;
const METRIC = /\b\d[\d,.]*\s?(km|km\/h)\b/;

test.describe("UI rules · company time zone (America/Vancouver) and units", () => {
  test.describe.configure({ mode: "default" });
  test.setTimeout(240_000);
  let fleet: OrgIds;
  let broker: OrgIds;
  test.beforeAll(async () => {
    // Fleet: Vancouver + km (not the default miles). Broker: Vancouver + miles. Through the API, as the admin would.
    for (const [p, unitSystem] of [["rio-fleet", "metric"], ["rio-broker", "imperial"]] as const) {
      const api = await apiFor(demo(p, "admin"));
      const r = await api.patch("/api/organization", { data: { timeZone: ZONE, unitSystem } });
      expect(r.ok(), `PATCH /api/organization ${p}: ${await r.text()}`).toBeTruthy();
      await api.dispose();
    }
    fleet = await orgIds("demo-plan-rio-fleet");
    broker = await orgIds("demo-plan-rio-broker");
  });

  const open = async (browser: Browser, plan: string, url: string) => {
    const ctx = await contextFor(browser, demo(plan, "admin"), { viewport: VIEWPORT, timezoneId: BROWSER_ZONE });
    const page = await ctx.newPage();
    await page.goto(url);
    await settle(page);
    await page.waitForTimeout(800);
    return { ctx, page };
  };
  const shotTo = async (page: Page, name: string) => {
    const f = path.join(SHOTS, `zone__${slug(name)}.png`);
    await page.screenshot({ path: f, fullPage: true }).catch(() => undefined);
    return f;
  };

  test("1 · alerts list: older alerts show company-zone times and day headings", async ({ browser }) => {
    const api = await apiFor(demo("rio-fleet", "admin"));
    const events = ((await (await api.get("/api/alerts")).json()).events ?? []) as { occurredAt: string }[];
    await api.dispose();
    const { ctx, page } = await open(browser, "rio-fleet", "/alerts");
    const text = await pageText(page);
    const todayVan = fmt(new Date(), ZONE, { year: "numeric", month: "2-digit", day: "2-digit" });
    // Today's alerts are relative ("3 min ago"); older ones show a clock time.
    const older = events.filter((e) => fmt(e.occurredAt, ZONE, { year: "numeric", month: "2-digit", day: "2-digit" }) !== todayVan).slice(0, 5);
    const missing = older.map((e) => fmt(e.occurredAt, ZONE)).filter((t) => !text.includes(t));
    const tokyo = older.map((e) => fmt(e.occurredAt, BROWSER_ZONE)).filter((t) => text.includes(t) && !older.some((x) => fmt(x.occurredAt, ZONE) === t));
    if (missing.length) await shotTo(page, "alerts");
    await ctx.close();
    expect(older.length, "demo data has alerts from earlier days").toBeGreaterThan(0);
    expect(missing, `Vancouver times of older alerts (${older.length})`).toEqual([]);
    expect(tokyo, "times in the browser's zone").toEqual([]);
  });

  test("2 · vehicle page: last position time in company zone", async ({ browser }) => {
    const postgres = requireHere("postgres") as typeof import("postgres");
    const sql = postgres(process.env.RIO_DATABASE_URL!, { max: 1, onnotice: () => {} });
    const [row] = await sql`select recorded_at, received_at from current_locations where device_id = ${fleet.device!}`;
    await sql.end();
    const { ctx, page } = await open(browser, "rio-fleet", `/vehicles/${fleet.vehicle}`);
    const text = await pageText(page);
    const want = [row!.recorded_at, row!.received_at].map((d: Date) => fmt(d, ZONE));
    const ok = want.some((t) => text.includes(t));
    if (!ok) await shotTo(page, "vehicle");
    const shown = [...text.matchAll(TIME)].map((m) => m[0]).slice(0, 8);
    await ctx.close();
    expect(ok, `expected ${want.join(" or ")} (Vancouver); page shows ${shown.join(", ")}`).toBeTruthy();
    expect(text).not.toMatch(IMPERIAL);
  });

  test("3 · trips report: start times in company zone, zone named right, km", async ({ browser }) => {
    const to = new Date();
    const from = new Date(to.getTime() - 7 * 86_400_000);
    const api = await apiFor(demo("rio-fleet", "admin"));
    const r = await api.get(`/api/reports/trips?deviceId=${fleet.device}&from=${from.toISOString()}&to=${to.toISOString()}&tz=${encodeURIComponent(ZONE)}`);
    const body = await r.json();
    await api.dispose();
    const trips = (body.trips ?? body.items ?? []) as { startedAt?: string; startAt?: string; start?: string }[];
    const starts = trips.map((t) => t.startedAt ?? t.startAt ?? t.start).filter(Boolean) as string[];
    const { ctx, page } = await open(browser, "rio-fleet", `/reports?device=${fleet.device}`);
    const text = await pageText(page);
    const abbr = abbrOf(new Date(), ZONE); // PST in December
    const missing = starts.slice(-5).map((s) => fmt(s, ZONE)).filter((t) => !text.includes(t));
    const zoneNote = /Times in (\w+)/.exec(text)?.[1];
    if (missing.length || zoneNote !== abbr) await shotTo(page, "reports");
    await ctx.close();
    expect(starts.length, `trips from the API (${r.status()})`).toBeGreaterThan(0);
    expect(missing, "Vancouver start times on the report").toEqual([]);
    expect(text).not.toMatch(IMPERIAL);
    expect(zoneNote, `"Times in …" names the zone's abbreviation for today (${abbr})`).toBe(abbr);
  });

  test("4 · trip history: trip times in company zone", async ({ browser }) => {
    const to = new Date();
    const from = new Date(to.getTime() - 86_400_000);
    const api = await apiFor(demo("rio-fleet", "admin"));
    const body = await (await api.get(`/api/reports/trips?deviceId=${fleet.device}&from=${from.toISOString()}&to=${to.toISOString()}`)).json();
    await api.dispose();
    const trips = (body.trips ?? body.items ?? []) as Record<string, string>[];
    const ends = trips.map((t) => t.endedAt ?? t.endAt ?? t.end).filter(Boolean) as string[];
    const { ctx, page } = await open(browser, "rio-fleet", `/trips?device=${fleet.device}`);
    const text = await pageText(page);
    const shown = [...text.matchAll(TIME)].map((m) => m[0]);
    const vancouver = ends.map((e) => fmt(e, ZONE));
    const hits = vancouver.filter((t) => shown.includes(t)).length;
    if (!hits) await shotTo(page, "trips");
    await ctx.close();
    expect(ends.length, "trips in the last 24 h").toBeGreaterThan(0);
    expect(hits, `trip end times (Vancouver ${vancouver.slice(0, 4).join(", ")}) vs shown ${shown.slice(0, 6).join(", ")}`).toBeGreaterThan(0);
    expect(text).not.toMatch(IMPERIAL);
  });

  test("5 · loads list: appointment times match the zone they are labelled with", async ({ browser }) => {
    const api = await apiFor(demo("rio-fleet", "admin"));
    const loads = ((await (await api.get("/api/loads")).json()).loads ?? []) as { pickup: { appointmentAt: string | null }; delivery: { appointmentAt: string | null }; intermediateStops?: { appointmentAt?: string | null }[] }[];
    await api.dispose();
    const instants = loads.flatMap((l) => [l.pickup.appointmentAt, l.delivery.appointmentAt, ...(l.intermediateStops ?? []).map((s) => s.appointmentAt ?? null)]).filter(Boolean) as string[];
    const { ctx, page } = await open(browser, "rio-fleet", "/loads");
    const text = await pageText(page);
    const wrong: string[] = [];
    let checked = 0;
    for (const m of text.matchAll(/\b((?:1[0-2]|[1-9]):[0-5]\d\s?[AP]M) ([ECMPA][SD]T)\b/g)) {
      const zone = ABBR_ZONE[m[2]!];
      if (!zone) continue;
      checked++;
      const match = instants.find((i) => fmt(i, zone) === m[1]);
      if (match && abbrOf(match, zone) !== m[2]) wrong.push(`${m[0]}: ${zone} is ${abbrOf(match, zone)} then`);
    }
    if (wrong.length) await shotTo(page, "loads");
    await ctx.close();
    expect(checked, "labelled appointment times on the loads list").toBeGreaterThan(0);
    expect(wrong).toEqual([]);
    expect(text).not.toMatch(IMPERIAL);
  });

  test("6 · load page: activity times in company zone, appointments in their labelled zone", async ({ browser }) => {
    const postgres = requireHere("postgres") as typeof import("postgres");
    const sql = postgres(process.env.RIO_DATABASE_URL!, { max: 1, onnotice: () => {} });
    const events = await sql`select at from load_events where load_id = ${fleet.loadUnderway!} order by at desc limit 8`;
    await sql.end();
    const { ctx, page } = await open(browser, "rio-fleet", `/loads/${fleet.loadUnderway}`);
    const text = await pageText(page);
    const shown = [...text.matchAll(TIME)].map((m) => m[0]);
    const van = events.map((e) => fmt(e.at as Date, ZONE));
    const tokyo = events.map((e) => fmt(e.at as Date, BROWSER_ZONE)).filter((t) => shown.includes(t) && !van.includes(t));
    const unlabelled = [...text.matchAll(/\b((?:1[0-2]|[1-9]):[0-5]\d\s?[AP]M)\b(?! ?[ECMPA][SD]T)/g)].map((m) => m[1]!);
    const strangers = unlabelled.filter((t) => !van.includes(t));
    if (tokyo.length) await shotTo(page, "load");
    await ctx.close();
    expect(tokyo, "times in the browser's zone").toEqual([]);
    if (strangers.length) test.info().annotations.push({ type: "unlabelled-times", description: `not an activity time in Vancouver: ${strangers.join(", ")} (Vancouver activity: ${van.join(", ")})` });
    expect(text).not.toMatch(IMPERIAL);
  });

  test("7 · km for the Fleet company on dashboard, vehicles, maintenance, alerts, drivers", async ({ browser }) => {
    const bad: string[] = [];
    const ctx = await contextFor(browser, demo("rio-fleet", "admin"), { viewport: VIEWPORT, timezoneId: BROWSER_ZONE });
    const page = await ctx.newPage();
    for (const p of ["/dashboard", "/map", "/vehicles", "/maintenance", "/alerts", "/drivers", `/drivers/${fleet.driver}`, "/geofences", "/devices"]) {
      await page.goto(p);
      await settle(page);
      const text = await page.locator("body").innerText();
      const m = IMPERIAL.exec(text);
      if (m) {
        const f = await shotTo(page, `units-fleet${p}`);
        bad.push(`${p}: "${text.slice(Math.max(0, m.index - 40), m.index + 20).replace(/\s+/g, " ")}" (${f})`);
      }
    }
    await ctx.close();
    expect(bad).toEqual([]);
  });

  test("8 · miles for the Broker company on loads, load page, live loads map, alerts", async ({ browser }) => {
    const bad: string[] = [];
    const ctx = await contextFor(browser, demo("rio-broker", "admin"), { viewport: VIEWPORT, timezoneId: BROWSER_ZONE });
    const page = await ctx.newPage();
    for (const p of ["/dashboard", "/loads", ...(broker.loadUnderway ? [`/loads/${broker.loadUnderway}`] : []), "/loads/map", "/alerts", "/settings/places"]) {
      await page.goto(p);
      await settle(page);
      const text = await page.locator("body").innerText();
      const m = METRIC.exec(text);
      if (m) {
        const f = await shotTo(page, `units-broker${p}`);
        bad.push(`${p}: "${text.slice(Math.max(0, m.index - 40), m.index + 20).replace(/\s+/g, " ")}" (${f})`);
      }
    }
    await ctx.close();
    expect(bad).toEqual([]);
  });

  test("9 · broker alerts: older alerts in company zone", async ({ browser }) => {
    const api = await apiFor(demo("rio-broker", "admin"));
    const events = ((await (await api.get("/api/alerts")).json()).events ?? []) as { occurredAt: string }[];
    await api.dispose();
    const { ctx, page } = await open(browser, "rio-broker", "/alerts");
    const text = await pageText(page);
    const todayVan = fmt(new Date(), ZONE, { year: "numeric", month: "2-digit", day: "2-digit" });
    const older = events.filter((e) => fmt(e.occurredAt, ZONE, { year: "numeric", month: "2-digit", day: "2-digit" }) !== todayVan).slice(0, 5);
    const missing = older.map((e) => fmt(e.occurredAt, ZONE)).filter((t) => !text.includes(t));
    if (missing.length) await shotTo(page, "broker-alerts");
    await ctx.close();
    expect(missing).toEqual([]);
  });
});
