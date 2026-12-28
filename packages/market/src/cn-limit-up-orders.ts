// SPDX-License-Identifier: AGPL-3.0-only
// 打板（#2453）的纯计算：按规则从涨停池与「快要封板的票」里选票、算出价、比较核对前后变了什么。
// 不取数、不下单、不给买卖建议：规则全是人填的，这里只说每只票为什么符合。设计见 docs/architecture/trading/limit-up-orders.md。

import { nearGap } from './cn-near-limit'
import { themesBySymbol } from './cn-themes'
import { boardOf, flagsOf, localClock } from './rules'
import type { DatasetCell, DatasetRow } from './wire/dataset'
import type {
  LimitUpChange,
  LimitUpDraft,
  LimitUpQuote,
  LimitUpReason,
  LimitUpRule,
  LimitUpTicket,
} from './wire/limit-up'

const TIME_ZONE = 'Asia/Shanghai'

const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null
const textOf = (cell: DatasetCell | undefined): string => (typeof cell === 'string' ? cell : '')
const round2 = (value: number) => Math.round(value * 100) / 100

/** 规则要用到哪几张表：没用到的不去取，取不到也不挡。 */
export const limitUpTables = (rule: LimitUpRule) => ({
  /** 主表：排板看涨停池，扫板看快要封板的票。 */
  main: rule.mode === 'queue' ? ('cn.limitUp' as const) : ('cn.nearLimit' as const),
  reasons: rule.themes.length > 0,
})

export type LimitUpTables = {
  main: readonly DatasetRow[]
  /** 今天与前一个交易日的涨停原因；规则没设题材时是空的。 */
  today: readonly DatasetRow[]
  previous: readonly DatasetRow[]
}

export type LimitUpPick = { symbol: string; name: string; reasons: LimitUpReason[] }

/** 涨跌幅不是 10% 的板块：创业板、科创板 20%，北交所 30%。 */
const isWide = (symbol: string): boolean => {
  const dot = symbol.lastIndexOf('.')
  const board = boardOf(symbol.slice(dot + 1), symbol.slice(0, dot))
  return board !== null && board !== 'main'
}

/**
 * 按规则选票。条件设了、这只票的那个数却没取到，不选，算进 missing（不当成符合，也不当成不符合）。
 * 排板的按首封早的在前，扫板的按离涨停近的在前，同样的按代码：只为写满张数时有个固定的先后，不是推荐顺序。
 */
export function pickLimitUps(rule: LimitUpRule, tables: LimitUpTables): { picks: LimitUpPick[]; missing: number } {
  const themes = rule.themes.length > 0 ? themesBySymbol(tables.today, tables.previous) : null
  const found: (LimitUpPick & { order: number })[] = []
  let missing = 0
  for (const row of tables.main) {
    const symbol = textOf(row.symbol)
    const name = textOf(row.name)
    if (!symbol) continue
    if (rule.excludeSt && flagsOf(name).length > 0) continue
    if (rule.excludeWide && isWide(symbol)) continue
    const gap = numberOf(row.gap)
    // 扫板只看还没封住的：已经在涨停价上的不算
    if (rule.mode === 'sweep' && gap === 0) continue

    const reasons: LimitUpReason[] = []
    let known = true
    let fits = true
    const judge = (
      value: number | null,
      test: (value: number) => boolean,
      reason: (value: number) => LimitUpReason,
    ) => {
      if (value === null) known = false
      else if (!test(value)) fits = false
      else reasons.push(reason(value))
    }

    const { streakMin, streakMax } = rule
    if (streakMin !== null || streakMax !== null) {
      const previous = numberOf(row.prevStreak)
      const streak = rule.mode === 'queue' ? numberOf(row.streak) : previous === null ? null : previous + 1
      judge(
        streak,
        (value) => value >= (streakMin ?? 0) && value <= (streakMax ?? Infinity),
        (value) => ({ kind: 'streak', value, min: streakMin, max: streakMax }),
      )
    }
    if (rule.sealRatioMin !== null) {
      const min = rule.sealRatioMin
      const seal = numberOf(row.sealAmount)
      const float = numberOf(row.floatMarketCap)
      judge(
        seal !== null && float !== null && float > 0 ? (seal / float) * 100 : null,
        (value) => value >= min,
        (value) => ({ kind: 'sealRatio', value: round2(value), min }),
      )
    }
    if (rule.sealedFrom !== null || rule.sealedTo !== null) {
      const { sealedFrom: from, sealedTo: to } = rule
      judge(
        numberOf(row.firstSealedAt),
        (value) => {
          const { clock } = localClock(value, TIME_ZONE)
          return clock >= (from ?? '00:00') && clock <= (to ?? '23:59')
        },
        (value) => ({ kind: 'firstSealed', value, from, to }),
      )
    }
    if (rule.breaksMax !== null) {
      const max = rule.breaksMax
      judge(
        numberOf(row.breaks),
        (value) => value <= max,
        (value) => ({ kind: 'breaks', value, max }),
      )
    }
    if (rule.gapMax !== null) {
      const max = rule.gapMax
      judge(
        gap,
        (value) => value <= max,
        (value) => ({ kind: 'gap', value, max }),
      )
    }
    if (themes) {
      const own = themes.get(symbol)
      if (!own) known = false
      else {
        const hit = own.filter((theme) => rule.themes.includes(theme))
        if (hit.length === 0) fits = false
        for (const value of hit) reasons.push({ kind: 'theme', value })
      }
    }
    // 有一条明确不符合的就是不符合，别的数缺不缺不影响结论
    if (!fits) continue
    if (!known) {
      missing += 1
      continue
    }
    const order = rule.mode === 'queue' ? (numberOf(row.firstSealedAt) ?? Infinity) : (gap ?? Infinity)
    found.push({ symbol, name, reasons: reasons.length > 0 ? reasons : [{ kind: 'scope', value: rule.mode }], order })
  }
  found.sort((a, b) => (a.order === b.order ? (a.symbol < b.symbol ? -1 : 1) : a.order - b.order))
  return { picks: found.map(({ order: _order, ...pick }) => pick), missing }
}

/**
 * 按刚取的价把规则整条再判一遍；不符合是 null。封没封、离涨停多远用这份行情的，别的条件只有表里有。
 * 排板要此刻封着，扫板要此刻没封。
 */
export function limitUpPickAt(
  rule: LimitUpRule,
  tables: LimitUpTables,
  symbol: string,
  quote: Pick<LimitUpQuote, 'last' | 'limitUp' | 'sealed'>,
): LimitUpPick | null {
  if (quote.sealed !== (rule.mode === 'queue')) return null
  const gap = nearGap(Number(quote.last), Number(quote.limitUp))
  const main = tables.main.filter((row) => row.symbol === symbol).map((row) => ({ ...row, gap }))
  return pickLimitUps(rule, { ...tables, main }).picks[0] ?? null
}

/** 不再符合规则的草稿：原来的理由留着，离涨停多远换成现在的。 */
export const limitUpReasonsAt = (
  reasons: readonly LimitUpReason[],
  quote: Pick<LimitUpQuote, 'last' | 'limitUp'>,
): LimitUpReason[] =>
  reasons.map((reason) =>
    reason.kind === 'gap' ? { ...reason, value: nearGap(Number(quote.last), Number(quote.limitUp)) } : reason,
  )

/** 出价：排板是涨停价；扫板是最新价加百分之几、向上取到最小变动价位，不超过涨停价。 */
export function limitUpPrice(
  rule: Pick<LimitUpRule, 'mode' | 'addPercent'>,
  last: number,
  limitUp: number,
  tickSize: number,
): number {
  if (rule.mode === 'queue') return limitUp
  const ticks = Math.ceil(Number(((last * (1 + (rule.addPercent ?? 0) / 100)) / tickSize).toFixed(6)))
  return Math.min(limitUp, Number((ticks * tickSize).toFixed(6)))
}

/**
 * 核对前后变了什么；空的是没变，可以下。
 * 扫板：最新价涨过了原来的出价，或者按新价算出的出价、数量不一样，都算变。费用随价量走，占用资金单独比一次（改了费率也会变）。
 */
export function limitUpChanges(
  before: Pick<LimitUpDraft, 'quote' | 'ticket' | 'picked'>,
  after: { quote: LimitUpQuote; ticket: LimitUpTicket; picked: boolean },
): LimitUpChange[] {
  const changes: LimitUpChange[] = []
  if (before.quote.sealed !== after.quote.sealed) changes.push('sealed')
  if (before.quote.limitUp !== after.quote.limitUp) changes.push('limit')
  if (before.ticket.price !== after.ticket.price) changes.push('price')
  if (before.ticket.qty !== after.ticket.qty) changes.push('qty')
  else if (before.ticket.price === after.ticket.price && before.ticket.cash !== after.ticket.cash) changes.push('cash')
  if (before.picked && !after.picked) changes.push('unpicked')
  if (!before.picked && after.picked) changes.push('repicked')
  return changes
}

/** 下一个交易日的价相对成交均价涨跌百分之几；不含费用。 */
export const limitUpPremium = (price: string, average: string): number => (Number(price) / Number(average) - 1) * 100
