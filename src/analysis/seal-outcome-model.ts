// SPDX-License-Identifier: AGPL-3.0-only
import { isAuction, minuteOf } from './ladder-replay-model'
import type { TableRow } from './table-rows'

// 「打板赚不赚」（#3124）的数：在涨停价上买，到现在赚多少。两种票放在同一把尺子上：
// - 昨天涨停的：昨天的收盘就是涨停价，今天的涨跌幅就是赚的；
// - 今天封过的：还封着是 0，炸了的是现价离涨停价多少（负的）。
// 横轴都是封上的那一分钟（昨天的是封到收盘那一次，上游只给最后一次封上的时刻；今天的是首次封上），所以能框一段时间问「这个时候打的，后来怎样」。

export type OutcomeStock = {
  code: string
  name: string
  when: 'prev' | 'today'
  minute: number
  /** 集合竞价就封上的：摆在 09:30，字上写竞价。 */
  auction: boolean
  /** 在涨停价上买，到现在赚百分之几。 */
  gain: number
  /** 昨天的票是昨天几板；今天封着的是今天几板；炸了的不知道，是 null。 */
  tier: number | null
  /** 昨天的票今天又涨停了；今天的票现在还封着。 */
  held: boolean
  /** 今天跌停。 */
  down: boolean
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
/** 工具里拿到的涨跌幅是比值（0.1 是 10%）。 */
const percentOf = (value: unknown): number | null => {
  const ratio = num(value)
  return ratio === null ? null : ratio * 100
}
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const codeOf = (row: TableRow) => text(row.symbol)

export function outcomeStocks(tables: {
  prev: readonly TableRow[]
  limitUp: readonly TableRow[]
  broken: readonly TableRow[]
  limitDown: readonly TableRow[]
}): OutcomeStock[] {
  const up = new Set(tables.limitUp.map(codeOf))
  const down = new Set(tables.limitDown.map(codeOf))
  const stock = (
    row: TableRow,
    when: OutcomeStock['when'],
    sealedAt: unknown,
    gain: number | null,
    tier: unknown,
    held: boolean,
  ): OutcomeStock[] => {
    const time = num(sealedAt)
    if (time === null || gain === null) return []
    const code = codeOf(row)
    return [
      {
        code,
        name: text(row.name),
        when,
        minute: Math.max(0, minuteOf(time)),
        auction: isAuction(time),
        gain,
        tier: num(tier),
        held,
        down: down.has(code),
      },
    ]
  }
  return [
    ...tables.prev.flatMap((row) =>
      stock(row, 'prev', row.prevSealedAt, percentOf(row.changePercent), row.prevStreak, up.has(codeOf(row))),
    ),
    ...tables.limitUp.flatMap((row) => stock(row, 'today', row.firstSealedAt, 0, row.streak, true)),
    ...tables.broken.flatMap((row) => {
      const price = num(row.price)
      const limit = num(row.limitPrice)
      const gain = price !== null && price > 0 && limit !== null && limit > 0 ? (price / limit - 1) * 100 : null
      return stock(row, 'today', row.firstSealedAt, gain, null, false)
    }),
  ]
}

const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length

export type TierGain = { tier: 1 | 2 | 3; count: number; gain: number | null }

export type OutcomeAnswer = {
  prev: { count: number; gain: number | null; won: number; again: number; down: number }
  today: { count: number; held: number; broken: number; loss: number | null }
  /** 昨天首板、2 板、3 板以上的，今天各赚多少。 */
  tiers: readonly TierGain[]
  /** 这一段里亏得最多的几只，亏多的在前。 */
  worst: readonly OutcomeStock[]
}

export const inSpan = (stock: OutcomeStock, from: number, to: number): boolean =>
  stock.minute >= from && stock.minute <= to

/** 第 from 到第 to 分钟封上的，后来怎样。 */
export function outcomeOf(stocks: readonly OutcomeStock[], from: number, to: number, worst = 6): OutcomeAnswer {
  const mine = stocks.filter((stock) => inSpan(stock, from, to))
  const prev = mine.filter((stock) => stock.when === 'prev')
  const today = mine.filter((stock) => stock.when === 'today')
  const broken = today.filter((stock) => !stock.held)
  return {
    prev: {
      count: prev.length,
      gain: mean(prev.map((stock) => stock.gain)),
      won: prev.filter((stock) => stock.gain > 0).length,
      again: prev.filter((stock) => stock.held).length,
      down: prev.filter((stock) => stock.down).length,
    },
    today: {
      count: today.length,
      held: today.length - broken.length,
      broken: broken.length,
      loss: mean(broken.map((stock) => stock.gain)),
    },
    tiers: ([1, 2, 3] as const).map((tier) => {
      const group = prev.filter((stock) => Math.min(3, Math.max(1, stock.tier ?? 1)) === tier)
      return { tier, count: group.length, gain: mean(group.map((stock) => stock.gain)) }
    }),
    worst: mine
      .filter((stock) => stock.gain < 0)
      .sort((a, b) => a.gain - b.gain)
      .slice(0, worst),
  }
}

/** 跌停最多的几个行业。 */
export function downIndustries(rows: readonly TableRow[], limit = 4): { industry: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const row of rows)
    if (typeof row.industry === 'string' && row.industry !== '')
      counts.set(row.industry, (counts.get(row.industry) ?? 0) + 1)
  return [...counts]
    .map(([industry, count]) => ({ industry, count }))
    .sort((a, b) => b.count - a.count || (a.industry < b.industry ? -1 : 1))
    .slice(0, limit)
}
