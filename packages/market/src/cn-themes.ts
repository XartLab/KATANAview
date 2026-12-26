// SPDX-License-Identifier: AGPL-3.0-only
// 题材热点（cn.themes，标准定义在 wire/cn/themes.ts）：某个交易日的涨停按题材归并计数。纯函数，真实源（本机服务的 ashare）和模拟源跑同一份。
// 来源是涨停原因 cn.limitUpReasons：reasons 是同花顺原样的原因，多个题材用「+」连起来（日用陶瓷+锆钛精炼+摘帽），
// 每只票拆开、trim、去空、同票内去重，再按题材归并。一个题材一行，按只数从多到少，同数按首封早的在前，再按题材名。
// 连板数从 streakLabel 取，写法有三种（2026-11-12 读 ths.ts、fake-ashare.ts、模拟源核对）：
// - 同花顺真实数据原样放进来：「首板」或「N天M板」（M 是板数，如「3天2板」是 2 板）；
// - 本机假上游与模拟源：'first' 与 `${streak}/${streak}`（斜杠后面是板数）。
// 认不出来的（空、别的写法）算 1 板：它在涨停池里，至少封了一板；不给 null，免得 maxStreak 排序与龙头判断出现空值。

import { previousTradingDay } from './rules'
import type { DatasetCell, DatasetRow } from './wire/dataset'

/**
 * 成员最多列几个名字；count 仍是全部只数。待定：没有实测，6 是照盘中工作台题材格（9 列，1600 宽时约 350px）一行放得下的名字数估的。
 */
export const THEME_MEMBER_LIMIT = 6

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 数据里的顿号分隔符，不是界面文案
const MEMBER_SEPARATOR = '、'

const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null
const textOf = (cell: DatasetCell | undefined): string => (typeof cell === 'string' ? cell : '')

/** streakLabel → 连板数（写法见文件头），认不出算 1。 */
export function streakOfLabel(label: DatasetCell | undefined): number {
  const text = textOf(label).trim()
  const boards = /(\d+)\s*板/.exec(text) ?? /^\d+\s*\/\s*(\d+)$/.exec(text)
  const parsed = boards ? Number(boards[1]) : 1
  return parsed >= 1 ? parsed : 1
}

/** 原因拆成题材：按「+」拆、trim、去空、同一只票里去重。 */
export function themesOfReasons(reasons: DatasetCell | undefined): string[] {
  return [
    ...new Set(
      textOf(reasons)
        .split('+')
        .map((theme) => theme.trim())
        .filter((theme) => theme !== ''),
    ),
  ]
}

/** 去掉板块、行业名末尾的级别记号（「贸易Ⅱ」）。 */
export const bareTheme = (name: string): string => name.trim().replace(/[ⅠⅡⅢ]$/u, '')
/** 两个名字是不是同一个题材或板块：同一个网站里名字写法一致，只多一个级别记号。题材条与成分表（cn.themeMembers）都照它认。 */
export const sameTheme = (a: string, b: string): boolean => bareTheme(a) !== '' && bareTheme(a) === bareTheme(b)

/** 每只票带的题材：那天涨停的只看那天的原因，那天没涨停的看前一个交易日的。 */
export function themesBySymbol(
  today: readonly DatasetRow[],
  previous: readonly DatasetRow[],
): ReadonlyMap<string, readonly string[]> {
  const out = new Map<string, readonly string[]>()
  for (const row of [...previous, ...today]) {
    const symbol = textOf(row.symbol)
    if (symbol) out.set(symbol, themesOfReasons(row.reasons))
  }
  return out
}

/** 按码点比，不用 localeCompare：顺序不随运行环境的区域设置变。 */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

type Member = { symbol: string; name: string; streak: number; firstSealedAt: number | null }

const sealedKey = (member: Member) => member.firstSealedAt ?? Infinity
/** 连板高的在前，同高首封早的在前，再按代码，保证同一份输入出同一个顺序。 */
const byLeader = (a: Member, b: Member) =>
  b.streak - a.streak || sealedKey(a) - sealedKey(b) || compareText(a.symbol, b.symbol)

/** cn.themes 的行：rank 从 1 起。 */
export function cnThemeRows(rows: readonly DatasetRow[]): DatasetRow[] {
  const byTheme = new Map<string, Member[]>()
  for (const row of rows) {
    const member: Member = {
      symbol: textOf(row.symbol),
      name: textOf(row.name),
      streak: streakOfLabel(row.streakLabel),
      firstSealedAt: numberOf(row.firstSealedAt),
    }
    for (const theme of themesOfReasons(row.reasons)) byTheme.set(theme, [...(byTheme.get(theme) ?? []), member])
  }
  const themes = [...byTheme].map(([theme, members]) => {
    const sorted = [...members].sort(byLeader)
    const sealed = members.map((member) => member.firstSealedAt).filter((time) => time !== null)
    return { theme, members: sorted, firstSealedAt: sealed.length > 0 ? Math.min(...sealed) : null }
  })
  themes.sort(
    (a, b) =>
      b.members.length - a.members.length ||
      (a.firstSealedAt ?? Infinity) - (b.firstSealedAt ?? Infinity) ||
      compareText(a.theme, b.theme),
  )
  return themes.map(({ theme, members, firstSealedAt }, index) => ({
    rank: index + 1,
    theme,
    count: members.length,
    maxStreak: members[0].streak,
    leader: members[0].name,
    leaderSymbol: members[0].symbol,
    firstSealedAt,
    members: members
      .slice(0, THEME_MEMBER_LIMIT)
      .map((member) => member.name)
      .join(MEMBER_SEPARATOR),
  }))
}

/** 题材矩阵看几个交易日：#448 第 3 条「最近 5 个交易日」。 */
export const THEME_MATRIX_DAYS = 5

/**
 * cn.themeMatrix 的行：一个题材一行，day1 到 day5 是最近 5 个交易日（旧到新，day5 是所选那天）里带这个题材的涨停只数，
 * 那天没取到数据的是 null（不写 0 充数）；total 是取到的几天合计，按它从多到少排，同数看所选那天，再按题材名。
 * days 按旧到新排，每项是那天的涨停原因行，取不到的是 null。
 */
export function cnThemeMatrixRows(days: readonly (readonly DatasetRow[] | null)[]): DatasetRow[] {
  const counts = new Map<string, (number | null)[]>()
  days.forEach((rows, index) => {
    if (!rows) return
    for (const row of cnThemeRows(rows)) {
      const theme = textOf(row.theme)
      const cells = counts.get(theme) ?? days.map((day) => (day ? 0 : null))
      cells[index] = numberOf(row.count)
      counts.set(theme, cells)
    }
  })
  const sum = (cells: readonly (number | null)[]) => cells.reduce<number>((total, cell) => total + (cell ?? 0), 0)
  const last = (cells: readonly (number | null)[]) => cells[cells.length - 1] ?? 0
  return [...counts]
    .sort(([a, x], [b, y]) => sum(y) - sum(x) || (last(y) ?? 0) - (last(x) ?? 0) || compareText(a, b))
    .map(([theme, cells]) => {
      const row: DatasetRow = { theme }
      cells.forEach((cell, index) => (row[`day${index + 1}`] = cell))
      row.total = sum(cells)
      return row
    })
}

/** 矩阵看的 5 个交易日（旧到新，最后一个是 date）：按 A 股休市日历往前数。 */
export function themeMatrixDays(date: string): string[] {
  const days = [date]
  while (days.length < THEME_MATRIX_DAYS) days.unshift(previousTradingDay(days[0], 'cn'))
  return days
}
