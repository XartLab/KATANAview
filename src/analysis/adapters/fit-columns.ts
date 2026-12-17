// SPDX-License-Identifier: AGPL-3.0-only

/**
 * 表比格子宽时各列怎么让（#2878，口径主会话定）：数字列、状态列取内容宽，永远不缩；先让名称列（第一列）缩到 floor，
 * 名字写不全就省略号（完整名在悬停的 title 与行的读屏名里）；还放不下，再按列优先级从低到高收列（数大的先收），
 * 至少留 MIN_KEPT 列。收完有余下的宽，先还给名称列，最多还到它原来的宽。
 *
 * DataGrid 的 stretch 模板是 `minmax(宽 px, 宽 fr)`：给它的宽就是这一列的下限，所以在这里把下限算对，整行就不会比格子宽。
 * 收列：DataGrid 自己收（collapse，单节的表，表头有「+N 列」胶囊）时这里只缩名称列，收哪几列留给它；
 * 分组列表与按日分组的表有好几节、后面的节没有表头，DataGrid 收不了（只有第一节收会对不齐），由这里收，各节收同样的列、对得齐。
 */

/** 至少留几列：名称加一个主数（同 KatanaUI DataGrid 的 MIN_KEPT_COLUMNS）。 */
const MIN_KEPT = 2

export type ColumnFit = {
  /** 各列给 DataGrid 的宽（收起的列照原宽写，不画）。 */
  widths: number[]
  /** 收起的列（下标）。 */
  hidden: ReadonlySet<number>
}

/**
 * @param widths 各列按内容量出来的宽（columnWidths）。
 * @param priorities 各列的优先级（columnPriorities，1 最高）。
 * @param nameFloor 名称列最窄缩到多宽；名称列本来就不比它宽时不缩。不是文字列的第一列传 null，不缩。
 * @param available 表的可用宽（像素）；还没量到（0）当放得下。
 * @param collapse 这里要不要收列（DataGrid 自己收的表传 false）。
 */
export function fitColumns(
  widths: readonly number[],
  priorities: readonly number[],
  nameFloor: number | null,
  available: number,
  collapse: boolean,
): ColumnFit {
  const out = [...widths]
  const hidden = new Set<number>()
  const sum = () => out.reduce((total, width, i) => (hidden.has(i) ? total : total + width), 0)
  if (available <= 0 || sum() <= available) return { widths: out, hidden }
  const name = out[0] ?? 0
  const floor = nameFloor === null ? name : Math.min(name, nameFloor)
  out[0] = floor
  if (collapse) {
    const order = priorities
      .map((priority, i) => ({ priority, i }))
      .filter(({ i }) => i !== 0)
      .sort((a, b) => b.priority - a.priority || b.i - a.i)
    for (const { i } of order) {
      if (sum() <= available || widths.length - hidden.size <= MIN_KEPT) break
      hidden.add(i)
    }
  }
  // 余下的宽还给名称列（收列以后可能有余）；DataGrid 收列的表这里不知道它收了几列，照缩完的写，多出来的按比例摊开。
  out[0] = Math.min(name, floor + Math.max(0, available - sum()))
  return { widths: out, hidden }
}
