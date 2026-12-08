// SPDX-License-Identifier: AGPL-3.0-only
// A 股主线排行（#2688，TSP E09 / E12、复盘吧 Z06）：按题材聚合每天的涨停梯队，算主线分，再给近 N 个交易日的排行。纯函数，本机服务与模拟源跑同一份。
// 口径照 tick-stock-panel backend/app/services/market_mainline.py（MIT，shy3130/tick-stock-panel@51f0929，2026-12-05 读），按我们的数据重写，不搬代码：
// - 一只票当天带几个题材就进几个题材（TSP 是个股 join 概念映射，一票多概念各算一次）；同一只票在一个题材里只算一次。
// - 每个题材当天：涨停家数、二板以上家数、最高板、连板数合计、梯队档位数（二板及以上出现了几种板数，断层不补）、龙头（板数高的在前，同板成交额大的在前）。
// - 当天涨停少于 MAINLINE_MIN_LIMIT_UP 家的题材不参与；剩下的四项各自在当天截面里排名（并列取平均名次），归一到 0–1，按权重加成 0–100 的主线分，
//   分数高的名次在前（同分按题材名，TSP 同分的先后取决于聚合顺序，不确定），每天只留前 MAINLINE_TOP_PER_DAY 名。
// - 风险警示剔除：简称里有「ST」的票不算（TSP 的 polars_is_risk_warning_name，ST、*ST、S*ST 都算）。
// 跟 TSP 不同的地方：题材是那只票当天的涨停原因（同花顺原文按「+」拆），不是「今天的概念成分」回看历史，所以没有归属漂移（TSP 自己在页面上提示的那条）。

import { streakOfLabel, themesOfReasons } from './cn-themes'
import type { DatasetCell, DatasetRow } from './wire/dataset'

/** 主线分的权重：涨停家数 / 最高板 / 梯队档位数 / 二板以上家数。依据：TSP market_mainline.py@51f0929 的 _SCORE_WEIGHTS。 */
export const MAINLINE_WEIGHTS = { limitUpCount: 0.35, maxBoards: 0.25, rungs: 0.25, tier2Plus: 0.15 } as const
/** 一个题材当天至少几家涨停才参与。依据：TSP market_mainline.py@51f0929 的 _MIN_LIMIT_UP。 */
export const MAINLINE_MIN_LIMIT_UP = 3
/** 每天留前几名。依据：TSP market_mainline.py@51f0929 的 _TOP_PER_DAY。 */
export const MAINLINE_TOP_PER_DAY = 30
/** 近几个交易日可选。依据：issue #2688 的实现决定（5 / 10 / 20 / 30；上游涨停原因只留约 30 天）。 */
export const MAINLINE_WINDOWS = [5, 10, 20, 30] as const

/** 一只当天涨停的票：板数是连续涨停数（东方财富涨停池的连板数），题材是当天的涨停原因拆出来的。 */
export type MainlineStock = {
  symbol: string
  name: string
  streak: number
  themes: readonly string[]
  /** 成交额（元），龙头同板时比它；没有是 null（当 0 比）。 */
  amount: number | null
}

export type MainlineMember = { symbol: string; name: string; streak: number }

export type MainlineScore = {
  theme: string
  limitUpCount: number
  tier2Plus: number
  maxBoards: number
  boardsSum: number
  rungs: number
  leader: string
  leaderSymbol: string
  /** 0–100，没取整。 */
  score: number
  /** 当天第几名，从 1 起。 */
  rank: number
  /** 当天这个题材的涨停票，龙头的顺序。 */
  members: MainlineMember[]
}

const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null
const textOf = (cell: DatasetCell | undefined): string => (typeof cell === 'string' ? cell : '')
/** 按码点比，不用 localeCompare：顺序不随运行环境的区域设置变。 */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** 简称里有 ST（不分大小写）：ST、*ST、S*ST 都算。依据：TSP price_limits.py@51f0929 的 polars_is_risk_warning_name。 */
export const isRiskWarningName = (name: string): boolean => name.toUpperCase().includes('ST')

/**
 * 涨停原因表（cn.limitUpReasons）加涨停池（cn.limitUp）→ 当天的票。题材与票的范围取涨停原因（北交所上游没有原因，不在里面）；
 * 板数与成交额按代码从涨停池取（东方财富的连板数），涨停池没有这只（两家口径差一点）或整张涨停池没取到时，板数退回涨停原因的「N天M板」（M 当板数）。
 */
export function mainlineStocks(reasons: readonly DatasetRow[], limitUp: readonly DatasetRow[] | null): MainlineStock[] {
  const pool = new Map((limitUp ?? []).map((row) => [textOf(row.symbol), row]))
  return reasons.map((row) => {
    const symbol = textOf(row.symbol)
    const match = pool.get(symbol)
    const streak = numberOf(match?.streak)
    return {
      symbol,
      name: textOf(row.name),
      streak: streak !== null && streak >= 1 ? streak : streakOfLabel(row.streakLabel),
      themes: themesOfReasons(row.reasons),
      amount: numberOf(match?.amount),
    }
  })
}

/** 并列取平均名次（从 1 起，小的值名次小），同 polars rank(method="average")。 */
function averageRanks(values: readonly number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value)
  const ranks = Array.from({ length: values.length }, () => 0)
  for (let start = 0; start < order.length;) {
    let end = start
    while (end + 1 < order.length && order[end + 1]!.value === order[start]!.value) end++
    const rank = (start + end) / 2 + 1
    for (let k = start; k <= end; k++) ranks[order[k]!.index] = rank
    start = end + 1
  }
  return ranks
}

const byLeader = (a: MainlineStock, b: MainlineStock) =>
  b.streak - a.streak || (b.amount ?? 0) - (a.amount ?? 0) || compareText(a.symbol, b.symbol)

/** 一天的主线：题材按主线分从高到低，最多 MAINLINE_TOP_PER_DAY 个；没有题材够门槛是空数组。 */
export function mainlineDay(stocks: readonly MainlineStock[]): MainlineScore[] {
  const byTheme = new Map<string, MainlineStock[]>()
  for (const stock of stocks) {
    if (isRiskWarningName(stock.name)) continue
    for (const theme of new Set(stock.themes)) byTheme.set(theme, [...(byTheme.get(theme) ?? []), stock])
  }
  const groups = [...byTheme]
    .filter(([, members]) => members.length >= MAINLINE_MIN_LIMIT_UP)
    .map(([theme, members]) => {
      const sorted = [...members].sort(byLeader)
      const boards = members.map((member) => member.streak)
      return {
        theme,
        members: sorted,
        limitUpCount: members.length,
        tier2Plus: boards.filter((value) => value >= 2).length,
        maxBoards: Math.max(...boards),
        boardsSum: boards.reduce((sum, value) => sum + value, 0),
        rungs: new Set(boards.filter((value) => value >= 2)).size,
      }
    })
  const denominator = Math.max(groups.length - 1, 1)
  const keys = Object.keys(MAINLINE_WEIGHTS) as (keyof typeof MAINLINE_WEIGHTS)[]
  const ranked = keys.map((key) => averageRanks(groups.map((group) => group[key])))
  const scored = groups.map((group, index) => ({
    ...group,
    score:
      100 * keys.reduce((sum, key, k) => sum + MAINLINE_WEIGHTS[key] * ((ranked[k]![index]! - 1) / denominator), 0),
  }))
  scored.sort((a, b) => b.score - a.score || compareText(a.theme, b.theme))
  return scored.slice(0, MAINLINE_TOP_PER_DAY).map((group, index) => ({
    theme: group.theme,
    limitUpCount: group.limitUpCount,
    tier2Plus: group.tier2Plus,
    maxBoards: group.maxBoards,
    boardsSum: group.boardsSum,
    rungs: group.rungs,
    leader: group.members[0]!.name,
    leaderSymbol: group.members[0]!.symbol,
    score: group.score,
    rank: index + 1,
    members: group.members.map((member) => ({ symbol: member.symbol, name: member.name, streak: member.streak })),
  }))
}

/** 一天的输入：stocks 是 null 时那天没有数据，missing 写为什么；note 是那天的数有什么要说明的（如板数是估的）。 */
export type MainlineDayInput = {
  date: string
  stocks: readonly MainlineStock[] | null
  missing?: string
  note?: string
}

/**
 * cn.mainline 的行：每天按名次一题材一行。那天没有题材行时（没数据、或没有题材够门槛）放一行 theme 为 null 的占位，
 * covered 是那天有没有数据，missing 写没数据的原因或那天的数要说明的地方，横轴不少一天、不拿别的日子顶。score 取两位小数；members 是成员的 JSON 文字。
 */
export function cnMainlineRows(days: readonly MainlineDayInput[]): DatasetRow[] {
  return days.flatMap((day): DatasetRow[] => {
    const scores = day.stocks ? mainlineDay(day.stocks) : []
    if (scores.length === 0)
      return [
        {
          date: day.date,
          theme: null,
          rank: null,
          score: null,
          limitUpCount: null,
          tier2Plus: null,
          maxBoards: null,
          boardsSum: null,
          rungs: null,
          leader: null,
          leaderSymbol: null,
          members: null,
          covered: day.stocks !== null,
          missing: day.stocks ? (day.note ?? null) : (day.missing ?? null),
        },
      ]
    return scores.map((score) => ({
      date: day.date,
      theme: score.theme,
      rank: score.rank,
      score: Math.round(score.score * 100) / 100,
      limitUpCount: score.limitUpCount,
      tier2Plus: score.tier2Plus,
      maxBoards: score.maxBoards,
      boardsSum: score.boardsSum,
      rungs: score.rungs,
      leader: score.leader,
      leaderSymbol: score.leaderSymbol,
      members: JSON.stringify(score.members),
      covered: true,
      missing: day.note ?? null,
    }))
  })
}

/** members 列（JSON 文字）→ 成员；写坏了是空数组。 */
export function parseMainlineMembers(cell: DatasetCell | undefined): MainlineMember[] {
  if (typeof cell !== 'string' || cell === '') return []
  try {
    const list: unknown = JSON.parse(cell)
    if (!Array.isArray(list)) return []
    return list.flatMap((item): MainlineMember[] => {
      const member = item as Partial<MainlineMember> | null
      return member && typeof member.symbol === 'string' && typeof member.name === 'string'
        ? [{ symbol: member.symbol, name: member.name, streak: typeof member.streak === 'number' ? member.streak : 1 }]
        : []
    })
  } catch {
    return []
  }
}

/** 窗口里的一天：有没有数据、没有的原因。 */
/**
 * 窗口里的一天：covered 是有没有数据；missing 是没数据的原因（有数据的日子是 null）；
 * note 是有数据、但数要另说明的地方（如那天没有涨停池、板数按涨停原因的「N天M板」估），没有是 null。
 */
export type MainlineDayStatus = { date: string; covered: boolean; missing: string | null; note: string | null }

export type MainlineRankRow = {
  theme: string
  /** 窗口最后一天的主线分；那天不在榜（或那天没数据）是 null。 */
  score: number | null
  /** 当过几天第一名。 */
  top1Days: number
  /** 在榜那几天的平均分。 */
  avgScore: number
  /** 窗口里在榜几天。 */
  daysOnList: number
  /** 窗口里的累计分（在榜那几天的分加起来）。 */
  scoreSum: number
  /** 截至窗口最后一天连续在榜几天；最后一天没数据是 null（判不了），中间缺数据的那天算断开。 */
  streakDays: number | null
  /** 窗口里的最高板。 */
  maxBoards: number
  /** 窗口最后一天的涨停家数；那天不在榜是 null。 */
  todayCount: number | null
  /** 逐日的主线分（旧到新，跟 days 对齐）：不在榜是 0，那天没数据是 null。 */
  scores: (number | null)[]
  /** 逐日名次（同上；不在榜、没数据都是 null）。 */
  ranks: (number | null)[]
}

/**
 * 主线排行（窗口是 cn.mainline 的 rows 里的全部日子，旧到新）：只拿 end 那天及以前的行（往日回放不看那天以后的数，PIT），
 * 一个在榜过的题材一行。排序：当第一名的天数多的在前，同数按窗口累计分（天天在榜的不被只上榜一天的高分压过），再按题材名。
 * TSP 的排行只列当过第一名的题材、按第一名天数与日均分排；我们列全部在榜过的，日均分只算在榜的日子。
 */
export function mainlineRanking(
  rows: readonly DatasetRow[],
  end?: string,
): { days: MainlineDayStatus[]; rows: MainlineRankRow[] } {
  const usable = rows.filter((row) => typeof row.date === 'string' && (end === undefined || row.date <= end))
  const dates = [...new Set(usable.map((row) => row.date as string))].sort()
  const days: MainlineDayStatus[] = dates.map((date) => {
    const day = usable.filter((row) => row.date === date)
    const covered = day.some((row) => row.covered !== false)
    const reason = day.find((row) => typeof row.missing === 'string')?.missing
    const text = typeof reason === 'string' ? reason : null
    return { date, covered, missing: covered ? null : text, note: covered ? text : null }
  })
  const index = new Map(dates.map((date, i) => [date, i]))
  const themes = new Map<
    string,
    { scores: (number | null)[]; ranks: (number | null)[]; boards: number; counts: (number | null)[] }
  >()
  for (const row of usable) {
    const theme = textOf(row.theme)
    const score = numberOf(row.score)
    if (!theme || score === null) continue
    const entry = themes.get(theme) ?? {
      scores: days.map((day) => (day.covered ? 0 : null)),
      ranks: days.map(() => null),
      boards: 0,
      counts: days.map(() => null),
    }
    const at = index.get(row.date as string)!
    entry.scores[at] = score
    entry.ranks[at] = numberOf(row.rank)
    entry.counts[at] = numberOf(row.limitUpCount)
    entry.boards = Math.max(entry.boards, numberOf(row.maxBoards) ?? 0)
    themes.set(theme, entry)
  }
  const last = days.length - 1
  const result = [...themes].map(([theme, entry]): MainlineRankRow => {
    const on = entry.ranks.map((rank) => rank !== null)
    const sum = entry.scores.reduce<number>((total, score, i) => total + (on[i] ? (score ?? 0) : 0), 0)
    const daysOnList = on.filter(Boolean).length
    let streak: number | null = null
    if (last >= 0 && days[last]!.covered) {
      streak = 0
      for (let i = last; i >= 0 && on[i]; i--) streak++
    }
    return {
      theme,
      score: last >= 0 && on[last] ? entry.scores[last]! : null,
      top1Days: entry.ranks.filter((rank) => rank === 1).length,
      avgScore: daysOnList > 0 ? sum / daysOnList : 0,
      daysOnList,
      scoreSum: sum,
      streakDays: streak,
      maxBoards: entry.boards,
      todayCount: last >= 0 ? entry.counts[last]! : null,
      scores: entry.scores,
      ranks: entry.ranks,
    }
  })
  result.sort((a, b) => b.top1Days - a.top1Days || b.scoreSum - a.scoreSum || compareText(a.theme, b.theme))
  return { days, rows: result }
}
