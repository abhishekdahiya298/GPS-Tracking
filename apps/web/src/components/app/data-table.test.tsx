import { describe, expect, it } from "vitest";
import { isValidElement, memo, type ReactElement } from "react";
import { renderCell } from "./data-table";

describe("renderCell (row menus stay open while the list re-renders, 2026-12-11)", () => {
  it("a rebuilt column function gives the same element type, so React keeps the cell (and its open menu)", () => {
    // Two closures, as a useMemo with `now` in its deps makes every 30 s.
    const make = (now: number) =>
      function ManageCell({ row }: { row: string }) {
        return <button aria-label={`Manage ${row}`}>{now}</button>;
      };
    const a = renderCell(make(1), { row: "Jason Miller" }) as ReactElement;
    const b = renderCell(make(2), { row: "Jason Miller" }) as ReactElement;
    expect(isValidElement(a) && isValidElement(b)).toBe(true);
    expect(a.type).toBe("button");
    expect(b.type).toBe(a.type);
  });

  it("plain values and memo components still render", () => {
    expect(renderCell("Truck 101", {})).toBe("Truck 101");
    expect(renderCell(undefined, {})).toBeNull();
    const M = memo(function Cell({ v }: { v: string }) {
      return <span>{v}</span>;
    });
    expect((renderCell(M, { v: "x" }) as ReactElement).type).toBe(M);
  });
});
