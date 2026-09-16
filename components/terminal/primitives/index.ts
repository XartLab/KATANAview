/**
 * primitives — terminal shared visual primitives.
 *
 * This module is the single import surface for the two foundational
 * shared components:
 *
 *   - `StatusBadge` / `StatusTone` — terminal-wide status / source /
 *     data-state pill. Layered on top of `TerminalStatus` (kept as the
 *     canonical LIVE / FIXTURE / STALE enum) and adds the size /
 *     interactive contract required by the 28px container header.
 *
 *   - `DataTable` — typed table primitive on @tanstack/react-table v9
 *     (legacy API surface, v8-shaped `ColumnDef<T>`). Owns roving
 *     tabindex, focus stability across streaming `rows` updates, typed
 *     headers, numeric alignment, empty-state, and per-row class hook.
 *
 * Both consume role tokens (`--role-status-*`, `--role-state-*`,
 * `--role-selected-indicator`, `--role-focus-ring`, `--role-text-*`,
 * `--role-divider`, `--role-direction-*`) — never raw `--md-sys-color-*`.
 */

export { StatusBadge } from "./status-badge";
export type { StatusTone, StatusBadgeProps } from "./status-badge";

export { DataTable } from "./data-table";
export type { DataTableProps, ColumnDef } from "./data-table";

export { UnavailableControl } from "./unavailable-control";
export type { UnavailableControlProps } from "./unavailable-control";
