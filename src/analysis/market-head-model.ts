// SPDX-License-Identifier: AGPL-3.0-only
import { dayOf } from './ladder-replay-model'
import type { TableRow } from './table-rows'

// 看板报头（#3124）的数：每一格除了现在的值，再给一个能比的：指数给当天走势，涨停、封板率、最高板给昨天的，成交额给昨天同一时刻的。

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
/** 工具里拿到的占比与涨跌幅是比值（0.1 是 10%），这里换成百分数。 */
const percentOf = (value: unknown): number | null => {
  const ratio = num(value)
  return ratio === null ? null : ratio * 100
}

export const HEAD_INDICES = ['000001.XSHG', '399001.XSHE', '399006.XSHE'] as const
/** 两市成交额用沪市综指加深证综指，同涨跌家数的口径。 */
const TURNOVER = new Set(['000001.XSHG', '399106.XSHE'])

export type HeadIndex = { symbol: string; last: number | null; change: number | null; line: readonly number[] }

export type MarketHead = {
  indices: readonly HeadIndex[]
  rising: number | null
  unchanged: number | null
  falling: number | null
  limitUp: Compared
  broken: Compared
  limitDown: Compared
  sealRate: Compared
  maxStreak: Compared
  tier2Plus: Compared
  /** 昨天涨停的，今天平均涨跌与赚钱的占比（%）；before 是昨天的那两个数。 */
  prevChange: Compared
  prevRed: Compared
  /** 成交额，与比昨天同一时刻多百分之几。 */
  amount: number | null
  amountChange: number | null
  /** 每分钟的累计成交额：今天的、昨天的（元）。 */
  amountLine: { today: readonly number[]; before: readonly number[] }
  /** 情绪分；另外五个维度没有来源时是 null。 */
  mood: number | null
}

export type Compared = { now: number | null; before: number | null }

/**
 * 盘后报头的涨跌家数：先用逐日那张里 date 这一天的（跟同屏的「今昨对比」「每日数据汇总」是同一份），那天还没算出来才用涨跌分布的。
 * 别的看板的报头照旧用涨跌分布的：那里同屏的是「市场宽度」。
 */
export function dayBreadth(
  history: readonly TableRow[],
  breadth: readonly TableRow[],
  date: unknown,
): readonly TableRow[] {
  const own = history.find((row) => typeof date === 'string' && row.date === date)
  if (!own || num(own.rising) === null || num(own.falling) === null) return breadth
  // 只换家数，成交额这些照旧用那张里的。
  return [{ ...breadth[0], rising: own.rising, unchanged: own.unchanged, falling: own.falling }]
}

export function marketHead(tables: {
  indices: readonly TableRow[]
  breadth: readonly TableRow[]
  sentiment: readonly TableRow[]
  history: readonly TableRow[]
  intraday: readonly TableRow[]
  /** 那一天的两市分时累计；最近 5 个交易日有。 */
  turnover?: readonly TableRow[]
  /** 用户选的交易日；没选是 null。 */
  date?: string | null
  /** 没选日期时现在该看的那一天（board-clock 的 latestDataDay）：情绪表可能没回来，也可能刷新失败还留着昨天的，不靠它认。 */
  latest: string
  /** 涨跌分布那张表是什么时候的；日子对不上就不用它的成交额。 */
  breadthAsOf?: number | null
}): MarketHead {
  const sentiment = tables.sentiment[0]
  const today = typeof sentiment?.date === 'string' ? sentiment.date : null
  const yesterday =
    today === null
      ? undefined
      : [...tables.history]
          .filter((row) => typeof row.date === 'string' && row.date < today)
          .sort((a, b) => (String(a.date) < String(b.date) ? 1 : -1))[0]
  const compared = (key: string, read = num): Compared => ({
    now: read(sentiment?.[key]),
    before: read(yesterday?.[key]),
  })
  const breadth = tables.breadth[0]
  // 分时只有最近一个交易日的：选了往日时不拿它顶，小图与「比昨天同一时刻」空着。
  const day = tables.date ?? tables.latest
  const intraday = tables.intraday.filter((row) => {
    const time = num(row.time)
    return time !== null && dayOf(time) === day
  })
  // 预测成交表同样只有最近一个交易日的：当天还没有成交额（盘前、竞价前）时它给的是前一个交易日的，不顶。
  const turnover = (tables.turnover ?? []).filter((row) => {
    const time = num(row.time)
    return time !== null && dayOf(time) === day
  })

  const breadthOther = typeof tables.breadthAsOf === 'number' && dayOf(tables.breadthAsOf) !== day

  const byTime = new Map<number, { today: number; before: number; count: number }>()
  for (const row of intraday) {
    const time = num(row.time)
    const amount = num(row.cumAmount)
    const before = num(row.prevCumAmount)
    if (!TURNOVER.has(String(row.symbol)) || time === null || amount === null || before === null) continue
    const point = byTime.get(time) ?? { today: 0, before: 0, count: 0 }
    byTime.set(time, { today: point.today + amount, before: point.before + before, count: point.count + 1 })
  }
  // 两个指数都有的分钟才算，免得只加了一半。
  const line = [...byTime]
    .filter(([, point]) => point.count === TURNOVER.size)
    .sort(([a], [b]) => a - b)
    .map(([, point]) => point)
  const latest = line.at(-1)
  return {
    indices: HEAD_INDICES.map((symbol) => {
      const row = tables.indices.find((item) => item.symbol === symbol)
      return {
        symbol,
        last: num(row?.last),
        change: percentOf(row?.changePercent),
        line: intraday
          .filter((item) => item.symbol === symbol)
          .sort((a, b) => Number(a.time) - Number(b.time))
          .flatMap((item) => percentOf(item.changePercent) ?? []),
      }
    }),
    rising: num(breadth?.rising),
    unchanged: num(breadth?.unchanged),
    falling: num(breadth?.falling),
    limitUp: compared('limitUp'),
    broken: compared('broken'),
    limitDown: compared('limitDown'),
    sealRate: compared('sealRate', percentOf),
    maxStreak: compared('maxStreak'),
    tier2Plus: compared('tier2Plus'),
    prevChange: compared('prevLimitUpChange', percentOf),
    prevRed: compared('prevLimitUpRedRate', percentOf),
    amount: (breadthOther ? null : num(breadth?.amount)) ?? num(turnover.at(-1)?.cumAmount) ?? latest?.today ?? null,
    amountChange: latest && latest.before > 0 ? (latest.today / latest.before - 1) * 100 : null,
    amountLine: { today: line.map((point) => point.today), before: line.map((point) => point.before) },
    mood: num(sentiment?.emotionScore),
  }
}
