import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { FORM_INVENTORY } from "./matrix/forms-inventory";

/**
 * The form matrix lists every form and dialog of the web app. This test greps src for <form,
 * onSubmit=, DialogContent, SheetContent, ConfirmDialog and FormDialog and fails when a file is
 * missing from e2e/matrix/forms-inventory.ts, so a new form can't slip past the matrix.
 * (No server needed.)
 */
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
const PATTERN = /<form\b|onSubmit=|<DialogContent\b|<SheetContent\b|<ConfirmDialog\b|<FormDialog\b/;

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx") && !p.endsWith(".test.tsx") && !p.includes(`${path.sep}components${path.sep}ui${path.sep}`)) out.push(p);
  }
  return out;
}

test("every form / dialog file is in the matrix inventory", () => {
  const found = walk(SRC)
    .filter((f) => PATTERN.test(readFileSync(f, "utf8")))
    .map((f) => path.relative(SRC, f).split(path.sep).join("/"));
  const listed = new Set(FORM_INVENTORY.map((x) => x.file));
  expect(found.filter((f) => !listed.has(f)), "add these to e2e/matrix/forms-inventory.ts").toEqual([]);
  const totals = FORM_INVENTORY.reduce((a, x) => ({ forms: a.forms + x.forms, dialogs: a.dialogs + x.dialogs, inputs: a.inputs + x.inputs }), { forms: 0, dialogs: 0, inputs: 0 });
  test.info().annotations.push({ type: "inventory", description: `${FORM_INVENTORY.length} files · ${totals.forms} <form> · ${totals.dialogs} dialogs · ${totals.inputs} inputs` });
});
