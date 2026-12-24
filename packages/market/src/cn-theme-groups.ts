// SPDX-License-Identifier: AGPL-3.0-only
import { themesOfReasons } from './cn-themes'
import type { DatasetCell } from './wire/dataset'

/** 一行：数据集的行，或应用里同形状的表格行（格子的类型更宽，取不到的当空）。 */
type Row = Readonly<Record<string, unknown>>

// 池子明细按题材分组（#3004，复盘吧 Z107「按题材分组」）：一只票的涨停原因有几个题材（「A+B」，同花顺的写法，拆法同 cn-themes.ts），
// 归进第一个题材那一组（主组）；其余几个题材的组里也放它，标成「跨题材」（界面淡显），这样每组都找得到它。
// 归并的思路参考 TSP 的题材轮动（tick-stock-panel 2fcd397，MIT，backend/app/services/concept_rotation_analyzer.py，2026-12-23 读：
// 涨停票按概念归并、一只票可进多个概念）；TSP 不分主次，我们按第一个题材定主组，排序与归属看主组，跨题材的票只是在别的组里也看得到。
// 组头：家数、最高板、成交额合计，都按这一组里看得到的行（主组 + 跨题材）算，跟题材卡同一口径：题材卡的成交额是原因里带这个题材的涨停票之和
// （src/analysis/cn-pieces.ts 的 memberAmount），所以只看封板时组头的成交额就等于卡上的数。一只跨题材的票会在几个组的合计里各算一次，
// 这是「这个题材有多少钱」的口径，不是全市场合计。
// 组的次序：家数多的在前，跟题材卡（cn.themes 按原因里带这个题材的涨停只数排）同一个次序，卡与组对得上；同家数主组的票多的在前
// （只靠跨题材的票撑起来的组排后面），再按最高板、成交额，再按题材名（码点，不随区域设置变）；没有题材的票归到最后一组（theme 是 null）。
// 2026-12-23 在模拟行情里试过「主组的票多的在前」：模拟源的原因是「细分概念+行业」，主组几乎都是一两只的细分概念，排出几十个一只的组在前、
// 卡上排第一的题材落到最后，卡和表对不上，所以退回按家数。
// 参考实现在 packages/market/scripts/cn_limit_window_reference.py（同一份金样例），单测逐项对上。

export type ThemeGroupFields = {
  /** 涨停原因（「A+B」）的字段。 */
  reasons: string
  /** 连板数的字段（没封住的是 null）。 */
  boards: string
  /** 成交额的字段。 */
  amount: string
}

export type ThemeGroup<R extends Row = Row> = {
  /** 题材名；没有题材的那一组是 null。 */
  theme: string | null
  /** 主组的票（第一个题材是它），保持进来的顺序。 */
  rows: R[]
  /** 跨题材的票（第一个题材是别的，这个题材也在它的原因里），保持进来的顺序。 */
  cross: R[]
  /** 家数：rows 加 cross。 */
  count: number
  /** 最高板：rows 与 cross 里连板数的最大值；都没有是 null。 */
  maxBoards: number | null
  /** 成交额合计（rows 加 cross）；一只都没有成交额是 null（不拿 0 顶）。 */
  amount: number | null
}

const numberOf = (cell: unknown): number | null => (typeof cell === 'number' && Number.isFinite(cell) ? cell : null)
/** 按码点比，同 cn-themes.ts。 */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const sum = (rows: readonly Row[], field: string): number | null => {
  const values = rows.map((row) => numberOf(row[field])).filter((value) => value !== null)
  return values.length === 0 ? null : values.reduce((total, value) => total + value, 0)
}

/**
 * 分组。focus 给了（非空）就只出这几个题材的组（顶上点了某个题材时：组里是这个题材的主组票与跨题材票），次序照常排。
 */
export function themeGroups<R extends Row>(
  rows: readonly R[],
  fields: ThemeGroupFields,
  focus: readonly string[] = [],
): ThemeGroup<R>[] {
  const groups = new Map<string | null, { rows: R[]; cross: R[] }>()
  const groupOf = (theme: string | null) => {
    let group = groups.get(theme)
    if (!group) {
      group = { rows: [], cross: [] }
      groups.set(theme, group)
    }
    return group
  }
  for (const row of rows) {
    const reasons = row[fields.reasons]
    const themes = themesOfReasons(typeof reasons === 'string' ? reasons : (null satisfies DatasetCell))
    if (themes.length === 0) {
      groupOf(null).rows.push(row)
      continue
    }
    groupOf(themes[0]).rows.push(row)
    for (const theme of themes.slice(1)) groupOf(theme).cross.push(row)
  }
  const shown = focus.length > 0 ? new Set(focus) : null
  return [...groups]
    .filter(([theme]) => shown === null || (theme !== null && shown.has(theme)))
    .map(([theme, group]): ThemeGroup<R> => {
      const boards = [...group.rows, ...group.cross]
        .map((row) => numberOf(row[fields.boards]))
        .filter((value) => value !== null)
      return {
        theme,
        rows: group.rows,
        cross: group.cross,
        count: group.rows.length + group.cross.length,
        maxBoards: boards.length === 0 ? null : Math.max(...boards),
        amount: sum([...group.rows, ...group.cross], fields.amount),
      }
    })
    .sort((a, b) => {
      if (a.theme === null || b.theme === null) return a.theme === b.theme ? 0 : a.theme === null ? 1 : -1
      return (
        b.count - a.count ||
        b.rows.length - a.rows.length ||
        (b.maxBoards ?? 0) - (a.maxBoards ?? 0) ||
        (b.amount ?? 0) - (a.amount ?? 0) ||
        compareText(a.theme, b.theme)
      )
    })
}
