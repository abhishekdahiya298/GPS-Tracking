"use client";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type VisibilityState } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Pagination } from "./pagination";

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
  /** Share of the table width (e.g. "30%"); used with layout="fixed" so long text wraps inside its column. */
  width?: string;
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
  density = "comfortable"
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
}) {
  const [visibility, setVisibility] = useState<VisibilityState>({});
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
    <div aria-busy={loading || undefined} className={cn("transition-opacity", loading && "opacity-60")}>
      {(toolbar || hideable.length > 0) && (
        <div className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center">
          {toolbar}
          {hideable.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary" size="sm" className="hidden md:inline-flex sm:ml-auto">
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
      )}

      {data.length === 0 ? (
        empty
      ) : (
        <>
          {/* Desktop / tablet: table */}
          <div className={cn("w-full overflow-x-auto", mobileRow && "hidden md:block")}>
            <table className={cn("w-full border-collapse text-sm", layout === "fixed" && "table-fixed")} style={minWidth ? { minWidth } : undefined}>
              <thead className="bg-primary-soft/70">
                {table.getHeaderGroups().map((hg) => (
                  <tr key={hg.id} className="group/row">
                    {hg.headers.map((h) => {
                      const meta = h.column.columnDef.meta as ColumnMeta | undefined;
                      const active = meta?.sortKey && meta.sortKey === sort;
                      return (
                        <th
                          key={h.id}
                          scope="col"
                          aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : undefined}
                          style={meta?.width ? { width: meta.width } : undefined}
                          className={cn("h-10 whitespace-nowrap border-b border-border px-3 text-left text-xs font-semibold uppercase tracking-wide text-primary first:pl-4 last:pr-4", meta?.className)}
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
                      onRowClick(row.original);
                    } : undefined}
                    className={cn("group/row border-b border-border last:border-b-0", "hover:bg-primary-soft/40", onRowClick && "cursor-pointer")}
                  >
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
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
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
      {total > 0 && <Pagination page={page} pageSize={pageSize} total={total} onPageChange={onPage} onPageSizeChange={onPageSize} />}
    </div>
  );
}
