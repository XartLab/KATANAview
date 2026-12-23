// SPDX-License-Identifier: AGPL-3.0-only
// 模拟盘（#1108）在服务一侧的接线：实时行情（逐笔，没有逐笔的品种用实时行情的最新价合成）与 A 股规则。撮合在执行包（复用回放场所的 matching），
// 这里不撮合、不碰台账，只回答三件事：现在几点（服务时钟）、品种这一刻成交在什么价、A 股规则判断要的情形（涨跌停、T+1 可卖、时段）。
import type { PaperFeed, PaperRules, RawPrint } from '@katanaview/execution/venues'
import { sellableOfTrades } from '@katanaview/ledger'
import { isTradingDay, limitPrices, localClock, rulesFor, settlementBasis } from '@katanaview/market/rules'
import type { Quote24h } from '@katanaview/market/instruments'
import { sourceOf, toRaw, type ReplayScope } from './venues.ts'
import { kindOf, parseRef, toInstrument } from '../exchanges/ashare/symbols.ts'
import { ashareContextOf } from '../exchanges/qmt/rules.ts'

/** 合成逐笔的量：行情快照没有量，给一个远大于任何单子的数，让撮合只按价判断（模拟盘不是行情里的参与者，不互相抢量）。 */
const SYNTHETIC_AMOUNT = 1e12
const DAY = 86_400_000
/** 往后找下一次集合竞价最多看几天：最长的休市（春节）连周末不超过 10 个自然日，取 30 天的余量。 */
const AUCTION_LOOKAHEAD_DAYS = 30

/** 交易所当地某天某个钟点的 UTC 毫秒（时区偏移从那一刻反推，跟 market/sim/ashare.ts 的 barSpans 同一种写法）。 */
function localMoment(date: string, clock: string, timeZone: string): number {
  const guess = Date.parse(`${date}T${clock}:00Z`)
  const local = localClock(guess, timeZone)
  return guess - (Date.parse(`${local.date}T${local.clock}:00Z`) - guess)
}

const ashareInstrument = (ref: string) => {
  const symbol = parseRef(ref)
  return symbol && kindOf(symbol)?.category === 'stocks' ? toInstrument(symbol, '') : null
}

export function createPaper(
  scope: ReplayScope,
  allowed: readonly string[],
  /** 非 A 股的品种是不是认得（品种目录里有）：认得才是加密账户能交易的。 */
  knows: (instrument: string) => boolean,
): { feed: PaperFeed; rules: PaperRules } {
  /** 订阅过的 A 股品种最近一次实时行情（带昨收，涨跌停价由它算）。 */
  const quotes = new Map<string, Quote24h>()

  const feed: PaperFeed = {
    now: () => scope.clock.now(),
    tape: (instrument, onPrints) => {
      const sourceId = sourceOf(scope, allowed, instrument)
      const source = sourceId ? scope.resolve(sourceId, scope.clock) : null
      if (!source) return () => {}
      if (ashareInstrument(instrument) === null && source.feed?.subscribeTrades)
        return (
          source.feed.subscribeTrades({ symbol: instrument }, (trades) => onPrints(trades.map(toRaw))) ?? (() => {})
        )
      if (!source.subscribeQuotes) return () => {}
      let seq = 0
      return source.subscribeQuotes([instrument], (batch) => {
        const quote = batch.get(instrument)
        if (!quote || !(quote.last > 0)) return
        quotes.set(instrument, quote)
        seq += 1
        const print: RawPrint = {
          id: `${instrument}:q${seq}`,
          time: scope.clock.now(),
          price: quote.last,
          amount: SYNTHETIC_AMOUNT,
          side: 'unknown',
          bid: quote.last,
          ask: quote.last,
        }
        onPrints([print])
      })
    },
  }

  const limitsOf = (instrument: string, now: number) => {
    const info = ashareInstrument(instrument)
    const rules = info ? rulesFor(info, now) : null
    const prevClose = quotes.get(instrument)?.prevClose
    if (!info || !rules || prevClose === undefined) return null
    return limitPrices(rules, prevClose, info.tickSize)
  }

  /**
   * 下一次集合竞价（#3044）：开盘取连续竞价开始那一刻（沪深 9:30：9:25 撮合出的开盘价在 9:30 前不变，模拟行情 9:30 才出第一根），
   * 收盘取收盘集合竞价结束那一刻（沪深 15:00）。时段由规则表给（rules-cn.ts），不在这里写死钟点。
   */
  const auction: NonNullable<PaperRules['auction']> = (instrument, kind, after) => {
    const info = ashareInstrument(instrument)
    const rules = info ? rulesFor(info, after) : null
    if (!rules) return null
    const span =
      kind === 'open'
        ? rules.sessions.find((item) => item.phase === 'continuous')
        : [...rules.sessions].reverse().find((item) => item.phase === 'close_auction')
    if (!span) return null
    const clock = kind === 'open' ? span.from : span.to
    const start = Date.parse(`${localClock(after, rules.timeZone).date}T00:00:00Z`)
    for (let index = 0; index <= AUCTION_LOOKAHEAD_DAYS; index += 1) {
      const day = new Date(start + index * DAY).toISOString().slice(0, 10)
      if (!isTradingDay(day, rules.calendar)) continue
      const at = localMoment(day, clock, rules.timeZone)
      if (at > after) return { day, at }
    }
    return null
  }

  const rules: PaperRules = {
    market: (instrument) => (ashareInstrument(instrument) ? 'ashare' : knows(instrument) ? 'crypto' : null),
    ashare: ({ instrument, now, held, fills, pendingSells }) => {
      const info = ashareInstrument(instrument)
      if (!info)
        return {
          ok: false,
          code: 'unknown',
          message: /*i18n*/ {
            id: 'service.paper.noRules',
            message: '{ref} 不是沪深北的股票，A 股规则认不得它',
            values: { ref: instrument },
          },
        }
      if (quotes.get(instrument)?.prevClose === undefined)
        return {
          ok: false,
          code: 'venue',
          message: /*i18n*/ {
            id: 'service.paper.quoteLoading',
            message: '还没收到 {ref} 的实时行情（算涨跌停价要昨收）：稍等一下再下',
            values: { ref: instrument },
          },
        }
      const limits = limitsOf(instrument, now)
      // 可卖：T+1 批次与挂卖占用由台账包的 sellableOfTrades 算，仓位表读同一个函数；规则表没有交收口径时等于持仓减挂单
      const basis = settlementBasis(info, now)
      const sellable = basis
        ? Number(sellableOfTrades(fills, pendingSells, basis).sellable)
        : held - pendingSells.reduce((sum, qty) => sum + Number(qty), 0)
      const context = ashareContextOf({
        ref: instrument,
        now,
        // 没有涨跌幅限制（新股上市前几天）：价格上下界放开
        limits: limits ? { up: String(limits.up), down: String(limits.down) } : { up: '1000000000', down: '0' },
        held,
        sellable: Math.max(0, sellable),
      })
      return context
        ? { ok: true, context }
        : {
            ok: false,
            code: 'unknown',
            message: /*i18n*/ {
              id: 'service.paper.noRules',
              message: '{ref} 不是沪深北的股票，A 股规则认不得它',
              values: { ref: instrument },
            },
          }
    },
    sealed: (instrument, price, now) => {
      const limits = limitsOf(instrument, now)
      if (!limits) return null
      return price >= limits.up ? 'up' : price <= limits.down ? 'down' : null
    },
    limits: limitsOf,
    auction,
  }
  return { feed, rules }
}
