"use client";

/**
 * DataTable — typed table primitive for high-density terminal panels.
 *
 * Built on @tanstack/react-table v9. The legacy API surface (useLegacyTable
 * + getCoreRowModel) is used so callers keep writing the v8-shaped
 * ColumnDef<T> they already use across the 13 panels targeted by this
 * migration. v9 features-based useTable would force a rewrite of every
 * column definition; legacy preserves the existing mental model.
 *
 * Column alignment: numeric columns (right-aligned + tabular-nums) are
 * marked with `meta: { numeric: true }` on the ColumnDef. This is the
 * single canonical marker; `align` is not honoured to keep one source
 * of truth across all 13 panels. Numeric markers render through
 * `tdNumeric`/`thNumeric` classes that apply font-variant-numeric and
 * text-align: right.
 *
 * Contract guarantees:
 *   - Typed column headers rendered as `<th scope="col">`.
 *   - Roving-tabindex row navigation: only one row carries `tabindex=0`
 *     at a time, ↑ / ↓ / Home / End move focus. Selection is *never*
 *     conveyed by background — selected row stays transparent and gains
 *     a 2px left-edge indicator via --role-selected-indicator plus an
 *     aria-selected attribute. Hover is the only state that adds a
 *     subtle surface tint via --role-state-hover. Focus uses a dedicated
 *     2px ring via --role-focus-ring that does NOT overlap with the
 *     selected indicator.
 *   - Focus stability across streaming updates: when the parent swaps
 *     `rows` to a new array (tick updates), focus remains on the same
 *     logical row — we key rows on a stable id (overridable via
 *     getRowKey) and re-anchor focus to the row whose key matches the
 *     previously-focused one. This is the dense-stream contract that
 *     makes a 60Hz screener usable.
 *   - Row activation via Enter / Space (only when onRowActivate is set —
 *     panels under the D-002 trade lock omit it). When omitted, clicks
 *     still move roving focus but never fire any side effect — this
 *     keeps the cursor stable while keeping the panel click-passthrough
 *     for other consumers.
 *   - Empty state: explicit `emptyLabel` rendered when `rows` is empty,
 *     never a blank table.
 *   - Accessible name from the required `caption` prop (rendered as a
 *     visually-hidden <caption> inside the <table>).
 *   - getRowClassName hook: returns additional class names per row
 *     (e.g. option-chain's `opt-itm` for ITM rows). Composes alongside
 *     the internal focus/selected/activatable classes — caller classes
 *     are appended, never replace internal state classes.
 *
 * Selection: the primitive is *display-only*. It owns roving focus and
 * hover/focus visual state, but does not own selection state. Callers
 * that want a "currently active row" highlight pass an external
 * `selectedKey` and rely on aria-selected + the indicator. The selected
 * background is always transparent (D-001 / D-002 invariants).
 */

import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from "react";
import { getCoreRowModel, useLegacyTable } from "@tanstack/react-table/legacy";
import type { LegacyColumnDef, LegacyRow } from "@tanstack/react-table/legacy";
import { useCallback, useRef, useState } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import styles from "./data-table.module.css";

/**
 * 对外的列定义类型。v9 的 `ColumnDef` 需要 2-3 个类型参数，直接重导出会让 13 个
 * 面板全部要写 `ColumnDef<TData, TValue, TFeatures>`；这里固定成单参数形态，
 * 面板只写 `ColumnDef<Row>`，legacy 形状的差异由本文件内部吸收。
 */
export type ColumnDef<RowData extends Record<string, unknown>> = LegacyColumnDef<RowData>;

type ObjectRow = Record<string, unknown>;

export type DataTableProps<RowData extends ObjectRow> = {
  columns: ColumnDef<RowData>[];
  rows: RowData[];
  dense?: boolean;
  /** Enable virtual scrolling when row count justifies it. */
  virtual?: boolean;
  /** Fires on Enter / Space (and mouse click) for the focused row. */
  onRowActivate?: (row: RowData) => void;
  /**
   * 指向某一行时触发（鼠标进入 / 行获得焦点），离开时传 null。
   * 用于跨区联动（如板块轮动表 ↔ 散点图淡化）。键盘用户经 onFocus 走同一通道，
   * 不会只有鼠标用户拿得到联动。
   */
  onRowHover?: (row: RowData | null) => void;
  /** Accessible name for the table. Required. */
  caption: string;
  /** Text rendered when `rows` is empty. Defaults to Chinese copy. */
  emptyLabel?: string;
  /** Stable row identifier. Defaults to `id` on the row object. */
  getRowKey?: (row: RowData, index: number) => string;
  /** Currently-selected row key (external selection state). */
  selectedKey?: string;
  /** Extra per-row class names. Composes with internal state classes. */
  getRowClassName?: (row: RowData) => string | undefined;
  className?: string;
};

const DEFAULT_EMPTY_LABEL = "无数据";

function defaultGetKey<RowData extends ObjectRow>(row: RowData, index: number): string {
  const id = row.id;
  if (typeof id === "string" || typeof id === "number") return String(id);
  return `__idx:${index}`;
}

export function DataTable<RowData extends ObjectRow>(props: DataTableProps<RowData>): ReactElement {
  const {
    columns,
    rows,
    dense = false,
    virtual = false,
    onRowActivate,
    onRowHover,
    caption,
    emptyLabel = DEFAULT_EMPTY_LABEL,
    getRowKey = defaultGetKey,
    selectedKey,
    getRowClassName,
    className,
  } = props;

  // Cast public ColumnDef<RowData> into the legacy shape — both shapes
  // are structurally identical at runtime; this is the v9
  // generic-features migration seam.
  const legacyColumns = columns as unknown as Array<LegacyColumnDef<RowData>>;
  const table = useLegacyTable<RowData>({
    data: rows,
    columns: legacyColumns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row: RowData, index: number) => getRowKey(row, index),
  });

  const renderedRows = table.getRowModel().rows;
  const initialFocusedId = renderedRows[0]?.id ?? null;
  // Track the user's navigation intent by key. The actual focused key
  // is derived on every render so streaming `rows` updates don't lose
  // focus state — no effect needed.
  const [intentKey, setIntentKey] = useState<string | null>(initialFocusedId);
  const rowRefs = useRef<Map<string, HTMLTableRowElement>>(new Map());

  const focusedKey = deriveFocusedKey(intentKey, renderedRows);

  const handleRowKey = useCallback(
    (event: ReactKeyboardEvent<HTMLTableRowElement>, row: LegacyRow<RowData>) => {
      const idx = renderedRows.findIndex((r) => r.id === row.id);
      if (idx < 0) return;

      switch (event.key) {
        case "ArrowDown": {
          event.preventDefault();
          const next = renderedRows[Math.min(idx + 1, renderedRows.length - 1)];
          if (next) moveFocusTo(next.id, setIntentKey, rowRefs);
          break;
        }
        case "ArrowUp": {
          event.preventDefault();
          const prev = renderedRows[Math.max(idx - 1, 0)];
          if (prev) moveFocusTo(prev.id, setIntentKey, rowRefs);
          break;
        }
        case "Home": {
          event.preventDefault();
          const first = renderedRows[0];
          if (first) moveFocusTo(first.id, setIntentKey, rowRefs);
          break;
        }
        case "End": {
          event.preventDefault();
          const last = renderedRows[renderedRows.length - 1];
          if (last) moveFocusTo(last.id, setIntentKey, rowRefs);
          break;
        }
        case "Enter":
        case " ": {
          if (onRowActivate) {
            event.preventDefault();
            onRowActivate(row.original);
          }
          break;
        }
        default:
          break;
      }
    },
    [onRowActivate, renderedRows, setIntentKey],
  );

  const handleRowClick = useCallback(
    (row: LegacyRow<RowData>) => {
      setIntentKey(row.id);
      if (onRowActivate) onRowActivate(row.original);
    },
    [onRowActivate, setIntentKey],
  );

  const tableClassName = [
    styles.table,
    "data-table",
    dense ? styles.dense : null,
    virtual ? styles.virtual : null,
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={[styles.scrollWrap, virtual ? styles.scrollWrapVirtual : null]
        .filter(Boolean)
        .join(" ")}
    >
      <table className={tableClassName} role="table" aria-rowcount={rows.length + 1}>
        <caption className={styles.caption}>{caption}</caption>
        <thead>
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id} className={styles.headerRow}>
              {headerGroup.headers.map((header) => {
                const numeric = isNumericColumn(header.column.columnDef);
                return (
                  <th
                    key={header.id}
                    scope="col"
                    className={[
                      styles.th,
                      numeric ? styles.thNumeric : null,
                      dense ? styles.thDense : null,
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    {header.isPlaceholder
                      ? null
                      : renderLegacyTemplate(header.column.columnDef.header, header.getContext())}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {renderedRows.length === 0 ? (
            <tr className={styles.emptyRow}>
              <td className={styles.emptyCell} colSpan={columns.length || 1}>
                {emptyLabel}
              </td>
            </tr>
          ) : (
            renderedRows.map((row) => {
              const isFocused = focusedKey === row.id;
              const isSelected = selectedKey !== undefined && selectedKey === row.id;
              const userClass = getRowClassName?.(row.original);
              const rowClasses = [
                styles.row,
                isFocused ? styles.rowFocused : null,
                isSelected ? styles.rowSelected : null,
                onRowActivate ? styles.rowActivatable : null,
                userClass ?? null,
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <tr
                  key={row.id}
                  ref={(el) => {
                    if (el) rowRefs.current.set(row.id, el);
                    else rowRefs.current.delete(row.id);
                  }}
                  className={rowClasses}
                  tabIndex={isFocused ? 0 : -1}
                  aria-selected={isSelected ? true : undefined}
                  onKeyDown={(event) => handleRowKey(event, row)}
                  onClick={() => handleRowClick(row)}
                  onMouseEnter={() => onRowHover?.(row.original)}
                  onMouseLeave={() => onRowHover?.(null)}
                  // 焦点也视作「指向该行」：键盘用户与鼠标用户拿到同一份跨区联动
                  onFocus={() => onRowHover?.(row.original)}
                  data-row-key={row.id}
                >
                  {row.getVisibleCells().map((cell) => {
                    const numeric = isNumericColumn(cell.column.columnDef);
                    return (
                      <td
                        key={cell.id}
                        className={[
                          styles.td,
                          numeric ? styles.tdNumeric : null,
                          dense ? styles.tdDense : null,
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        {renderLegacyTemplate(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    );
                  })}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

function isNumericColumn<RowData extends ObjectRow>(col: ColumnDef<RowData>): boolean {
  const meta = col.meta;
  if (!meta || typeof meta !== "object") return false;
  return (meta as Record<string, unknown>).numeric === true;
}

function deriveFocusedKey<RowData extends ObjectRow>(
  intentKey: string | null,
  renderedRows: Array<LegacyRow<RowData>>,
): string | null {
  if (intentKey && renderedRows.some((row) => row.id === intentKey)) {
    return intentKey;
  }
  return renderedRows[0]?.id ?? null;
}

function moveFocusTo(
  key: string,
  setIntentKey: Dispatch<SetStateAction<string | null>>,
  rowRefs: MutableRefObject<Map<string, HTMLTableRowElement>>,
): void {
  setIntentKey(key);
  rowRefs.current.get(key)?.focus();
}

// The legacy table's header/cell contexts carry the LegacyFeatures
// generic internally. They are structurally identical to the public
// HeaderContext / CellContext at runtime — the row data, column, cell,
// and table references live on the same fields. We don't type-cast
// through the public HeaderContext/CellContext (which constrain on
// TableFeatures, an opaque type whose generic isn't exposed for the
// legacy variant). Instead we pass the legacy context object directly
// to the template — the template's own typing (e.g.
// ColumnDef<RowData>.cell / .header) keeps its callers' types clean.
function renderLegacyTemplate(template: unknown, legacyCtx: unknown): ReactElement | null {
  if (template === undefined || template === null) return null;
  if (typeof template === "function") {
    const result = (template as (ctx: object) => ReactElement | null)(legacyCtx as object);
    return result ?? null;
  }
  return template as ReactElement;
}
