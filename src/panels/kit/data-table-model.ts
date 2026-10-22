// SPDX-License-Identifier: AGPL-3.0-only
// 数据表（DataTable）的纯逻辑：排序设置的写法、行选择、复制与导出的文字。账户、仓位、订单、交易四张表共用（#237）。
// 键位与右键菜单的出处：ATAS X 8.0.15 Tables 四张表，2026-10-11 实测（#232）：Copy (Ctrl+C)、Save to file… (Ctrl+S)、Reset (Ctrl+R)。

/** 排序存成面板设置里的一段字：「列:asc」或「列:desc」，空字符串是不排。 */
export type SortSpec = { id: string; desc: boolean }

export function parseSort(value: unknown, known: readonly string[]): SortSpec | null {
  if (typeof value !== 'string') return null
  const [id, direction] = value.split(':')
  if (!known.includes(id) || (direction !== 'asc' && direction !== 'desc')) return null
  return { id, desc: direction === 'desc' }
}

export const formatSort = (sort: SortSpec | null): string => (sort ? `${sort.id}:${sort.desc ? 'desc' : 'asc'}` : '')

export type Selection = { selected: ReadonlySet<string>; anchor: string | null; cursor: string | null }
export const EMPTY_SELECTION: Selection = { selected: new Set(), anchor: null, cursor: null }

/** order 是现在显示的顺序（排序之后）。Shift 选一段，Ctrl / Cmd 点选加减，普通点击只选这一行。 */
export function clickSelection(
  order: readonly string[],
  current: Selection,
  id: string,
  { range, toggle }: { range: boolean; toggle: boolean },
): Selection {
  const anchor = current.anchor ?? current.cursor
  if (range && anchor !== null && order.includes(anchor)) {
    const [from, to] = [order.indexOf(anchor), order.indexOf(id)].sort((a, b) => a - b)
    return { selected: new Set(order.slice(from, to + 1)), anchor, cursor: id }
  }
  if (toggle) {
    const selected = new Set(current.selected)
    if (selected.has(id)) selected.delete(id)
    else selected.add(id)
    return { selected, anchor: id, cursor: id }
  }
  return { selected: new Set([id]), anchor: id, cursor: id }
}

/** 键盘移动：上下一行、到头到尾；没有所在行时从第一行（往上是最后一行）开始。 */
export function moveCursor(
  order: readonly string[],
  cursor: string | null,
  to: 'up' | 'down' | 'first' | 'last',
): string | null {
  if (order.length === 0) return null
  if (to === 'first') return order[0]
  if (to === 'last') return order[order.length - 1]
  const index = cursor === null ? -1 : order.indexOf(cursor)
  if (index < 0) return to === 'down' ? order[0] : order[order.length - 1]
  return order[Math.max(0, Math.min(order.length - 1, index + (to === 'down' ? 1 : -1)))]
}

/** 以 = + - @ 开头的格子会被表格软件当公式：前面补一个单引号；纯数字（含负数）不算，原样留着。 */
const guard = (cell: string): string =>
  /^[=+\-@\t\r]/.test(cell) && !/^[+-]?\d+(\.\d+)?$/.test(cell) ? `'${cell}` : cell
const quoted = (cell: string): string => (/[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)

/** 导出的 CSV：表头加每行显示出来的字（跟屏幕上看到的一样，隐私模式下是遮住的）。 */
export function tableCsv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  return [header, ...rows].map((row) => row.map((cell) => quoted(guard(cell))).join(',')).join('\n') + '\n'
}

/** 复制到剪贴板的文字：制表符分列，粘到表格软件里正好分开。 */
export function tableTsv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const clean = (cell: string) => cell.replace(/[\t\r\n]+/g, ' ')
  return [header, ...rows].map((row) => row.map(clean).join('\t')).join('\n')
}
