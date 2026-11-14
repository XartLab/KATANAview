# DataGrid

拼面板用的数据表：TanStack Table 管排序、列宽、顺序、显隐，虚拟滚动只画看得见的行；列声明一个类型（价格、数量、盈亏、涨跌幅、方向、时间、品种……），格式化、对齐、着色、排序由类型给。列的状态受控（调用方存）；应用的能力经 DataGridHost 注入。

## Provide

`*` marks a required prop.

### DataGrid

示例数据写死在页里，不是行情。行高档：compact 20、default 24、relaxed 32。没有 DataGridHost 时能点、能排序、能键盘选行，只是没有快捷键与标准右键项。

| 属性 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `columns` * | `readonly GridColumn<Row>[]` | — | Column definitions, a module-level constant (column objects must be stable). |
| `layout` * | `readonly GridColumnLayout[]` | — | How the columns are laid out: order, visibility, width and header text; stored by the caller. |
| `rows` * | `readonly Row[]` | — | The rows. |
| `rowId` * | `(row: Row) => string` | — | Returns the stable id of a row. |
| `label` * | `string` | — | Table name read by screen readers. |
| `sort` * | `SortSpec \| null` | — | Controlled sort; clicking a header cycles through ascending, descending and none. |
| `onSortChange` * | `(next: SortSpec \| null) => void` | — | Called with the next sort, or null for none. |
| `sortRemovable` | `boolean` | `true` | When false the third click goes back to ascending (a table with a default sort cannot be unsorted). |
| `onResize` | `(id: string, width: number) => void` | — | Called after a column width drag; without it there are no drag handles and no reset-columns item. |
| `onResetColumns` | `() => void` | — | Reset columns (menu item and shortcut): the caller puts order, visibility, width and sort back to defaults. |
| `onOpen` | `(row: Row) => void` | — | What a plain click on a row does. |
| `restoreRow` | `string \| null` | — | Row to put keyboard focus back on when returning from a detail view (WCAG 2.4.3); only works at mount. |
| `isOpened` | `(row: Row) => boolean` | — | Whether a row is the one currently open (an accent stripe on its left). |
| `rowClass` | `(row: Row) => string \| undefined` | — | Extra class name for a row. |
| `menu` | `(rows: Row[]) => readonly GridMenuEntry[]` | — | Items appended after the standard ones in the context menu, acting on the selected rows. |
| `extrasFirst` | `boolean` | — | Put the items from menu before the standard ones (copy, export, reset columns) instead of after. |
| `menuTail` | `() => readonly GridMenuEntry[]` | — | Items placed after the standard ones when extrasFirst is set. |
| `panelMenu` | `() => readonly GridMenuEntry[]` | — | Items added to the menu when the click lands on empty space. |
| `rowInfo` | `(row: Row) => string` | — | Gray text at the bottom of the context menu for a row (an id, say). |
| `askText` | `(rows: Row[]) => string \| null` | — | Summary text of the selected rows for "Ask the agent" (null when there is nothing to write); needs askAgent from the host. |
| `exportName` | `string` | `'table'` | File name for the export, without extension. |
| `onExport` | `(csv: string, fileName: string) => void` | — | Called with the CSV text and file name; without it there is no export item. |
| `foot` | `ReactNode` | — | A line of text under the table. |
| `presorted` | `boolean` | — | Rows are already sorted by the caller (group rows with children): the header still shows the sort marker but the table does not sort. |
| `rowTree` | `(row: Row) => { level: number; expanded?: boolean }` | — | Tree rows: the table reads as an ARIA treegrid and rows carry aria-level and aria-expanded. |
| `timeZone` | `string` | — | Time zone of time columns: 'local' (default), 'utc' or an IANA name. |
| `sortLocale` | `string` | — | Locale for sorting text columns (Intl.Collator); follows the runtime when omitted. |
| `density` | `GridDensity` | `'default'` | Row height tier. |
| `hideHeader` | `boolean` | — | Do not draw the header (a two-column metrics table, say). |
| `interactive` | `boolean` | `true` | Interactive (default true): rows can be clicked, selected and moved with the keyboard, with a context menu. |
| `stretch` | `boolean` | — | Treat column widths as proportions: when the container is wider than the sum, the extra space is shared by width ratio; by default widths are fixed pixels. |
| `fit` | `boolean` | — | Height follows the content (a small table in a dialog): no scrollbar up to maxHeight px. |
| `maxHeight` | `number` | — | Largest height in px when fit is set. |
| `classNames` | `Partial<Record<GridSlot, string>>` | `{}` | Extra class names per part. |

### 列类型 ColumnType

数字类默认靠右，用等宽数字；pnl、change、side 用 ToneText 跟 data-updown 着色（红涨绿跌时互换）。

### DataGridHost（经 DataGridHostProvider 提供）

应用才有的能力；包里不带语言，文案都是宿主传的。

| 属性 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `matchKey` | `(event: KeyboardEvent<HTMLElement>) => GridAction \| null` | — | Which table action a key press stands for; null if none. |
| `keysOf` | `(action: GridAction) => string \| undefined` | — | How an action's shortcut is written (shown at the right of menu items and in the table name). |
| `texts` | `Partial<DataGridTexts>` | — | Texts of the menu items and accessible names; the standard menu items appear only when copy, save and resetColumns are all given. |
| `renderMenu` | `(entries: readonly GridMenuEntry[]) => ReactNode` | — | What to draw in the menu: use it when the host's items go beyond GridMenuEntry; by default the package draws item, submenu and separator. |
| `askAgent` | `(text: string \| null) => void` | — | Ask the agent: when given together with askText, rows get a context menu item and the key works while the table is focused. |

### tableCsv(header, rows)

导出的 CSV：含逗号、引号、换行的格子加引号，公式开头的补单引号。

## Usage

```tsx
// SPDX-License-Identifier: MIT
import { useState } from 'react'
import { DataGrid, type GridColumn, type GridColumnLayout, type SortSpec } from '@katanaview/ui/blocks'

type Row = { id: string; symbol: string; pnl: number }

const ROWS: readonly Row[] = [
  { id: 'a', symbol: 'BTCUSDT', pnl: 125.4 },
  { id: 'b', symbol: 'ETHUSDT', pnl: -31.75 },
]
const COLUMNS: readonly GridColumn<Row>[] = [
  { id: 'symbol', type: 'text', value: (row) => row.symbol },
  { id: 'pnl', type: 'pnl', value: (row) => row.pnl },
]
const LAYOUT: readonly GridColumnLayout[] = [
  { id: 'symbol', label: 'Symbol', width: 120, visible: true },
  { id: 'pnl', label: 'PnL', width: 100, visible: true },
]

export function DataGridUsage() {
  const [sort, setSort] = useState<SortSpec | null>(null)
  return (
    <DataGrid
      columns={COLUMNS}
      layout={LAYOUT}
      rows={ROWS}
      rowId={(row) => row.id}
      label="Positions"
      sort={sort}
      onSortChange={setSort}
    />
  )
}
```

## States

- 无行：显示 emptyText 或空白，表头仍在。
- 有选中行：一整行底色，Esc 清掉。
- 键盘所在行：焦点环；排序列：表头带升降箭头。
- 只读（interactive=false）：table 语义，表头不是按钮。

## Don't

- 不要把例子里的数据当真实行情；调用方要传真实行。
- 不要给数值列自己写 text-align；列类型决定对齐。
- 不要靠颜色以外没有符号的方式表达涨跌。

## Composition

```
DataGrid
  ContextMenu（行与空白处的右键菜单）
  表头行（列头按钮、拖动把手）
  虚拟滚动的行（单元格：文字 | ToneText | 品种两段 | 调用方 render）
  foot
```

## Keyboard

- `↑ / ↓`：移一行；Home / End 到头尾
- `Enter`：打开键盘所在的行（onOpen）
- `Shift / Ctrl 点击`：选一段 / 点选加减
- `Esc`：清掉选择（右键菜单开着时归菜单）
- `菜单键 / Shift+F10`：开右键菜单（宿主的 matchKey 提供）
- `Ctrl+C / Ctrl+S / Ctrl+R`：复制所选行 / 导出 CSV / 重置列（宿主的键位表）
