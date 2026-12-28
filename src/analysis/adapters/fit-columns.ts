// SPDX-License-Identifier: AGPL-3.0-only

/**
 * 表比格子宽时各列怎么让（#2878，口径主会话定）：数字列、状态列取内容宽，永远不缩。依次：
 * 1. 名称列（第一列）缩到 floor：floor 放得下最长的真实 A 股简称（「*ST」加 4 个汉字），所以真名在这一步不省略；
 * 2. 还放不下，按列优先级从低到高收次要列（数大的先收），主数列与标了 pin 的列（这张表要读的，如连板梯队的状态）这一步不收；
 * 3. 还放不下，名称列再缩到 min，名字写不全就省略号（完整名在悬停的 title 与行的读屏名里）；
 * 4. 还放不下，再收 pin 的列，至少留 MIN_KEPT 列。
 * 收完有余下的宽，先还给名称列，最多还到它原来的宽。
 *
 * DataGrid 的 stretch 模板是 `minmax(宽 px, 宽 fr)`：给它的宽就是这一列的下限，所以在这里把下限算对，整行就不会比格子宽。
 * 收列：DataGrid 自己收（单节的表，表头有「+N 列」胶囊）时这里只把名称列缩到 floor，收哪几列留给它；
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

/** 名称列能缩到哪：floor 是真名不省略的下限，min 是省略以后最窄的宽（min <= floor）。 */
export type NameShrink = { floor: number; min: number }

/**
 * @param widths 各列按内容量出来的宽（columnWidths）。
 * @param priorities 各列的优先级（columnPriorities，1 最高）。
 * @param pinned 标了 pin 的列（下标）：收次要列时不收，名称列省略以后才收。
 * @param name 名称列能缩到哪；第一列不是文字或品种列时传 null，不缩。
 * @param available 表的可用宽（像素）；还没量到（0）当放得下。
 * @param collapse 这里要不要收列（DataGrid 自己收的表传 false）。
 */
export function fitColumns(
  widths: readonly number[],
  priorities: readonly number[],
  pinned: ReadonlySet<number>,
  name: NameShrink | null,
  available: number,
  collapse: boolean,
): ColumnFit {
  const out = [...widths]
  const hidden = new Set<number>()
  const sum = () => out.reduce((total, width, i) => (hidden.has(i) ? total : total + width), 0)
  if (available <= 0 || sum() <= available) return { widths: out, hidden }
  const full = out[0] ?? 0
  const floor = name ? Math.min(full, name.floor) : full
  const min = name ? Math.min(floor, name.min) : full
  out[0] = floor
  if (collapse) {
    const order = priorities
      .map((priority, i) => ({ priority, i }))
      .filter(({ i }) => i !== 0)
      .sort((a, b) => b.priority - a.priority || b.i - a.i)
    const drop = (keep: (i: number) => boolean) => {
      for (const { i } of order) {
        if (sum() <= available || widths.length - hidden.size <= MIN_KEPT) return
        if (!keep(i) && !hidden.has(i)) hidden.add(i)
      }
    }
    // 先收次要列：名称与主数（优先级 1、2）和 pin 的列不收。
    drop((i) => pinned.has(i) || (priorities[i] ?? 0) <= 2)
    if (sum() > available) out[0] = Math.max(min, floor - (sum() - available))
    drop(() => false)
  } else if (sum() > available) {
    // DataGrid 收列的表：名称列停在 floor，由它收次要列。
    return { widths: out, hidden }
  }
  // 余下的宽还给名称列。
  out[0] = Math.min(full, out[0] + Math.max(0, available - sum()))
  return { widths: out, hidden }
}
