"use client";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type VisibilityState } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, ListChecks } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Pagination } from "./pagination";
import { ProgressBar } from "./progress-bar";

/**
 * Server-driven table (TanStack Table in manual mode): the server does search,
 * sort and paging; this component renders one page, sort headers, column
 * visibility, a mobile card layout and pagination.
 */
export interface ColumnMeta {
  /** Server sort key; the header becomes a sort button when set. */
  sortKey?: string;
  className?: string;
  /** Column can be hidden via the Columns menu. */
  hideable?: boolean;
  label?: string;
  /** Share of the table width (e.g. "30%" or "112px"); used with layout="fixed" / fit so long text stays inside its column. */
  width?: string;
  /** With `fit`: the column is dropped while the table is narrower than this many pixels (least important columns first). */
  hideBelow?: number;
}

/** Width of an element, kept up to date (null until measured, so the server render shows every column). */
function useElementWidth<T extends HTMLElement>() {
  const [el, ref] = useState<T | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [ref, width] as const;
}

/**
 * A cell's content. flexRender mounts a column's `cell` function as a component, so a column list
 * rebuilt by its useMemo (the 30 s clock, units, permissions in its deps) gives every cell a *new*
 * component type and React remounts it: whatever was open in it closed under the user, e.g. a
 * driver's Manage menu every 30 s and right after the page loaded (2026-12-11). Here a plain
 * function is called, so its output's own types decide and the cell updates in place.
 */
export function renderCell<P>(render: unknown, props: P): ReactNode {
  if (typeof render === "function" && !(render as { prototype?: { isReactComponent?: unknown } }).prototype?.isReactComponent) return (render as (p: P) => ReactNode)(props);
  return flexRender(render as Parameters<typeof flexRender>[0], props as never) as ReactNode;
}

/** One component type for every cell (hooks in a cell function stay this component's own, in order). */
function CellSlot<P>({ render, props }: { render: unknown; props: P }) {
  return <>{renderCell(render, props)}</>;
}

/** Row height: compact fits more rows on screen; comfortable gives more air. */
export type TableDensity = "compact" | "comfortable";

export function DataTable<T>({
  columns,
  data,
  getRowId,
  total,
  page,
  pageSize,
  sort,
  direction,
  onSort,
  onPage,
  onRowClick,
  rowLabel,
  mobileRow,
  loading,
  empty,
  toolbar,
  onPageSize,
  layout = "auto",
  minWidth,
  density = "comfortable",
  fit = false,
  rowClassName,
  footer,
  selection
}: {
  columns: ColumnDef<T, unknown>[];
  data: T[];
  getRowId: (row: T) => string;
  total: number;
  page: number;
  pageSize: number;
  sort: string;
  direction: "asc" | "desc";
  onSort: (key: string, direction: "asc" | "desc") => void;
  onPage: (page: number) => void;
  onRowClick?: (row: T) => void;
  /** Accessible name for a clickable row (e.g. "Open Truck 7"). */
  rowLabel?: (row: T) => string;
  /** Card rendering below the md breakpoint. */
  mobileRow?: (row: T) => ReactNode;
  loading?: boolean;
  empty: ReactNode;
  toolbar?: ReactNode;
  /** Shows a rows-per-page picker (10, 25, 50, 100). */
  onPageSize?: (size: number) => void;
  /** "fixed": columns keep their meta.width and content wraps inside its cell (nothing spills into the next column). */
  layout?: "auto" | "fixed";
  /** Below this width the table scrolls sideways instead of squeezing columns. */
  minWidth?: number;
  density?: TableDensity;
  /**
   * Never scroll sideways: columns keep their meta.width, text is cut with "…" inside its cell and
   * columns with meta.hideBelow drop out on narrow screens. Use on every list page.
   */
  fit?: boolean;
  rowClassName?: (row: T) => string | false | undefined;
  /** A short note under the rows, left of the page controls. */
  footer?: ReactNode;
  /**
   * Lets people pick rows for bulk actions. There is no permanent checkbox column: a "Select"
   * button in the toolbar turns picking on, and only then a slim checkbox column appears.
   */
  selection?: { selected: Set<string>; onChange: (next: Set<string>) => void; label?: (row: T) => string };
}) {
  const [selectMode, setSelectMode] = useState(false);
  const selecting = !!selection && (selectMode || selection.selected.size > 0);
  const pageIds = data.map(getRowId);
  const allPicked = pageIds.length > 0 && pageIds.every((id) => selection?.selected.has(id));
  const pick = (id: string) => {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selection.onChange(next);
  };
  const [userVisibility, setVisibility] = useState<VisibilityState>({});
  const [wrapRef, wrapWidth] = useElementWidth<HTMLDivElement>();
  const visibility = useMemo(() => {
    if (!fit || wrapWidth === null) return userVisibility;
    const v: VisibilityState = { ...userVisibility };
    for (const c of columns) {
      const below = (c.meta as ColumnMeta | undefined)?.hideBelow;
      if (below && wrapWidth < below && c.id) v[c.id] = false;
    }
    return v;
  }, [fit, wrapWidth, userVisibility, columns]);
  if (fit) layout = "fixed";
  const table = useReactTable({
    data,
    columns,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualSorting: true,
    state: { columnVisibility: visibility },
    onColumnVisibilityChange: setVisibility
  });
  const hideable = table.getAllLeafColumns().filter((c) => (c.columnDef.meta as ColumnMeta | undefined)?.hideable);

  return (
    <div aria-busy={loading || undefined}>
      {(toolbar || hideable.length > 0 || selection) && (
        <div className="flex flex-col gap-2 border-b border-border px-4 py-2 sm:flex-row sm:flex-wrap sm:items-center 2xl:py-3">
          {toolbar}
          <div className="hidden items-center gap-2 sm:ml-auto md:flex">
            {selection && (
              <Button
                variant={selecting ? "primary" : "secondary"}
                size="sm"
                aria-pressed={selecting}
                onClick={() => {
                  if (selecting) selection.onChange(new Set());
                  setSelectMode(!selecting);
                }}
              >
                <ListChecks aria-hidden="true" /> {selecting ? "Done" : "Select"}
              </Button>
            )}
            {hideable.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="secondary" size="sm">
                    <Columns3 aria-hidden="true" /> Columns
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuLabel>Show columns</DropdownMenuLabel>
                  {hideable.map((c) => (
                    <DropdownMenuItem
                      key={c.id}
                      onSelect={(e) => {
                        e.preventDefault();
                        c.toggleVisibility();
                      }}
                    >
                      <input type="checkbox" readOnly checked={c.getIsVisible()} className="size-4 accent-primary" aria-hidden="true" tabIndex={-1} />
                      {(c.columnDef.meta as ColumnMeta | undefined)?.label ?? c.id}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      )}

      {/* Loading (a search, filter, sort or page change): a sliding bar above the rows, rows dimmed. */}
      <div className="relative h-0">{loading && <ProgressBar label="Loading rows" className="absolute inset-x-0 top-0 z-[2] h-[3px]" />}</div>
      <div className={cn("transition-opacity", loading && "pointer-events-none opacity-50")}>
      {data.length === 0 ? (
        empty
      ) : (
        <>
          {/* Desktop / tablet: table */}
          <div ref={wrapRef} className={cn("w-full", fit ? "overflow-hidden" : "overflow-x-auto", mobileRow && "hidden md:block")}>
            <table className={cn("w-full border-collapse text-sm", layout === "fixed" && "table-fixed")} style={minWidth && !fit ? { minWidth } : undefined}>
              <thead className="bg-primary-soft/70">
                {table.getHeaderGroups().map((hg) => (
                  <tr key={hg.id} className="group/row">
                    {selecting && (
                      <th scope="col" style={{ width: 36 }} className="h-10 border-b border-border pl-4 pr-0 text-left align-middle">
                        <input type="checkbox" aria-label="Select all rows on this page" className="size-4 cursor-pointer accent-[var(--primary)]" checked={allPicked} onChange={() => { const next = new Set(selection!.selected); pageIds.forEach((id) => (allPicked ? next.delete(id) : next.add(id))); selection!.onChange(next); }} />
                      </th>
                    )}
                    {hg.headers.map((h) => {
                      const meta = h.column.columnDef.meta as ColumnMeta | undefined;
                      const active = meta?.sortKey && meta.sortKey === sort;
                      return (
                        <th
                          key={h.id}
                          scope="col"
                          aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : undefined}
                          style={meta?.width ? { width: meta.width } : undefined}
                          className={cn("h-10 overflow-hidden text-ellipsis whitespace-nowrap border-b border-border px-3 text-left text-xs font-semibold uppercase tracking-wide text-primary first:pl-4 last:pr-4", meta?.className, "align-middle")}
                        >
                          {h.isPlaceholder ? null : meta?.sortKey ? (
                            <button
                              type="button"
                              onClick={() => onSort(meta.sortKey!, active && direction === "asc" ? "desc" : "asc")}
                              className="-mx-1 inline-flex cursor-pointer items-center gap-1 rounded border-0 bg-transparent px-1 py-0.5 text-xs font-semibold uppercase tracking-wide text-primary hover:text-primary-hover"
                            >
                              {flexRender(h.column.columnDef.header, h.getContext())}
                              {active ? direction === "asc" ? <ArrowUp className="size-3.5" aria-hidden="true" /> : <ArrowDown className="size-3.5" aria-hidden="true" /> : <ArrowUpDown className="size-3.5 opacity-40" aria-hidden="true" />}
                            </button>
                          ) : (
                            flexRender(h.column.columnDef.header, h.getContext())
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody>
                {table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={onRowClick ? (e) => {
                      // Don't hijack clicks on buttons/links/menus inside the row.
                      if ((e.target as HTMLElement).closest("button, a, input, [role=menuitem]")) return;
                      // While picking rows, a click on the row picks it.
                      if (selecting) pick(row.id);
                      else onRowClick(row.original);
                    } : undefined}
                    className={cn("group/row border-b border-border last:border-b-0", "hover:bg-primary-soft/40", onRowClick && "cursor-pointer", rowClassName?.(row.original), selection?.selected.has(row.id) && "bg-primary-soft/50")}
                  >
                    {selecting && (
                      <td className="pl-4 pr-0 align-top" style={{ paddingTop: density === "compact" ? 8 : 12 }}>
                        <input type="checkbox" aria-label={selection!.label ? `Select ${selection!.label(row.original)}` : "Select row"} className="size-4 cursor-pointer accent-[var(--primary)]" checked={selection!.selected.has(row.id)} onChange={() => pick(row.id)} />
                      </td>
                    )}
                    {row.getVisibleCells().map((cell) => (
                      <td
                        key={cell.id}
                        className={cn(
                          "px-3 align-middle first:pl-4 last:pr-4",
                          density === "compact" ? "py-1.5" : "py-2.5",
                          layout === "fixed" && "overflow-hidden",
                          (cell.column.columnDef.meta as ColumnMeta | undefined)?.className
                        )}
                      >
                        <CellSlot render={cell.column.columnDef.cell} props={cell.getContext()} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Phone: cards */}
          {mobileRow && (
            <ul className="m-0 list-none divide-y divide-border p-0 md:hidden">
              {data.map((row) => (
                <li key={getRowId(row)}>
                  {onRowClick ? (
                    // Stretched button: the whole card is one real <button>, and the card's own
                    // actions (menus, links) sit beside it rather than inside it (no nested controls).
                    <div className="relative px-4 py-3 hover:bg-canvas">
                      <button type="button" aria-label={rowLabel?.(row) ?? "Open"} onClick={() => onRowClick(row)} className="absolute inset-0 z-0 cursor-pointer border-0 bg-transparent p-0" />
                      <div className="pointer-events-none relative z-10 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">{mobileRow(row)}</div>
                    </div>
                  ) : (
                    <div className="px-4 py-3">{mobileRow(row)}</div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      </div>
      {footer && data.length > 0 && <p className="m-0 border-t border-border px-4 py-2 text-xs text-muted-foreground">{footer}</p>}
      {total > 0 && <Pagination page={page} pageSize={pageSize} total={total} onPageChange={onPage} onPageSizeChange={onPageSize} />}
    </div>
  );
}
