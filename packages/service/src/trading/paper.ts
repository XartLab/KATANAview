// SPDX-License-Identifier: AGPL-3.0-only
// 模拟盘（#1108）在服务一侧的接线：实时行情（逐笔，没有逐笔的品种用实时行情的最新价合成）与 A 股规则。撮合在执行包（复用回放场所的 matching），
// 这里不撮合、不碰台账，只回答三件事：现在几点（服务时钟）、品种这一刻成交在什么价、A 股规则判断要的情形（涨跌停、T+1 可卖、时段）。
import { createJudgePrices } from '@katanaview/execution/judge-price'
import type { PaperFeed, PaperRules, RawPrint } from '@katanaview/execution/venues'
import { isPerpRef, sellableOfTrades } from '@katanaview/ledger'
import { limitPrices, localClock, nextAuction, rulesFor, settlementBasis } from '@katanaview/market/rules'
import type { Quote24h } from '@katanaview/market/instruments'
import { sourceOf, toRaw, type ReplayScope } from './venues.ts'
import { kindOf, parseRef, toInstrument } from '../exchanges/ashare/symbols.ts'
import { ashareContextOf } from '../exchanges/qmt/rules.ts'

/** 合成逐笔的量：行情快照没有量，给一个远大于任何单子的数，让撮合只按价判断（模拟盘不是行情里的参与者，不互相抢量）。 */
const SYNTHETIC_AMOUNT = 1e12

const dayOf = (time: number) => localClock(time, 'Asia/Shanghai').date

const ashareInstrument = (ref: string) => {
  const symbol = parseRef(ref)
  return symbol && kindOf(symbol)?.category === 'stocks' ? toInstrument(symbol, '') : null
}

/** 标记价约 3 秒来一条；收到超过这么久的不拿来开头用。 */
const MARK_FRESH_MS = 10_000

export function createPaper(
  scope: ReplayScope,
  allowed: readonly string[],
  /** 非 A 股的品种是不是认得（品种目录里有）：认得才是加密账户能交易的。 */
  knows: (instrument: string) => boolean,
  /** 有品种的撮合行情断了或恢复了。 */
  onFeedChange: () => void = () => {},
  /** 判强平用的价（#3260）：行情到了喂给它，显示和撮合不看它。用单调时钟，本机改时间不影响。 */
  judge = createJudgePrices(() => performance.now()),
): { feed: PaperFeed; rules: PaperRules; feedDown: (instrument: string) => boolean; flush: () => void } {
  // 实时源没有历史游标。只保留尚未提交的输入，下一批行情或命令到达时按原顺序交付。
  const pending: { send: () => void; prints?: RawPrint[]; instrument: string }[] = []
  function flush() {
    while (pending.length) {
      pending[0]!.send()
      pending.shift()
    }
  }
  function deliver(instrument: string, send: () => void, prints?: RawPrint[]) {
    const prior = pending[0]?.instrument === instrument ? pending[0].prints : undefined
    if (
      !prints ||
      prior?.length !== prints.length ||
      !prints.every((p, i) => p.id === prior[i]!.id && p.time === prior[i]!.time)
    )
      pending.push({ instrument, send, prints })
    flush()
  }
  /** 订阅过的 A 股品种最近一次实时行情（带昨收，涨跌停价由它算）。 */
  const quotes = new Map<string, Quote24h>()
  /** 数据源说断了、还没恢复的品种：只用来在单子上写明，撮合照旧（没有新的成交价就不撮合）。 */
  const down = new Set<string>()
  const setDown = (instrument: string, isDown: boolean) => {
    if (down.has(instrument) === isDown) return
    if (isDown) down.add(instrument)
    else down.delete(instrument)
    onFeedChange()
  }

  /**
   * 永续的标记价（强平按它算）：数据源的实时行情里有就带在逐笔上，断了就不带，仓位风险退回按最新价算并写明。
   * 标记价动了而没有新成交，把上一笔当参考价再推一次（reference：不撮合），风险快照才跟着动。
   * 现在只有币安给（Quote24h.markPrice）；OKX 的行情里没有。
   */
  const markedTape = (
    instrument: string,
    source: NonNullable<ReturnType<ReplayScope['resolve']>>,
    subscribe: (onTrades: (prints: RawPrint[]) => void, onStatus: (up: boolean) => void) => (() => void) | null,
    onPrints: (prints: RawPrint[]) => void,
    onState?: (up: boolean) => void,
  ): (() => void) => {
    let mark: number | undefined
    /** 标记价还在走：断了先留着最后的标记价（两样一起断时数不变），下一笔成交来了才不用它。 */
    let marking = false
    /** 最近一条标记价收到的时刻；断过以后，比它新的才算数。 */
    let markedAt = -Infinity
    let trading = true
    const report = () => onState?.(trading || marking)
    /** 最新价和盘口是不是现在的：只看成交逐笔，断后等到第一笔真成交才算。 */
    let live = false
    let last: RawPrint | undefined
    /** 手上的价是哪一刻的（「停在几点」读它）。 */
    let shownAt = 0
    /** 断开前那条，新的一条到之前一直带着：算可用保证金时还要跟最新价比谁亏得多。 */
    let oldMark: number | undefined
    const marked = (print: RawPrint): RawPrint =>
      mark !== undefined ? { ...print, mark } : oldMark !== undefined ? { ...print, oldMark } : print
    /** 没有新成交，把上一笔当参考价再推一次。 */
    const refer = (time: number) => {
      if (!last) return
      shownAt = time
      onPrints([{ ...marked(last), time, reference: true, ...(live ? {} : { oldTrades: true }) }])
    }
    /** 断开前那条标记价作废：改按最新成交价，等新的一条。 */
    const voidMark = () => {
      if (marking || mark === undefined) return
      oldMark = mark
      mark = undefined
      refer(scope.clock.now())
    }
    const setMark = (next: number, at: number) => {
      if (!marking) {
        // 刚订上、刚重连时行情先把缓存着的推过来：不比断开前的新、或早就停了的，不算数
        if (at <= markedAt || scope.clock.now() - at > MARK_FRESH_MS) return
        marking = true
        report()
      }
      markedAt = Math.max(markedAt, at)
      oldMark = undefined
      if (next === mark) return
      mark = next
      refer(scope.clock.now())
    }
    const stopQuotes = isPerpRef(instrument)
      ? source.subscribeQuotes?.(
          [instrument],
          (batch) => {
            const quote = batch.get(instrument)
            if (quote?.markPrice === undefined || !(quote.markPrice > 0)) return
            const { markPrice, markTime, markServerTime } = quote
            deliver(instrument, () => {
              setMark(markPrice, markTime ?? 0)
              if (markServerTime !== undefined) judge.marked(instrument, markPrice, markServerTime)
            })
          },
          (up) => {
            judge.link(instrument, 'mark', up)
            if (up && trading) voidMark()
            if (up || !marking) return
            marking = false
            report()
          },
        )
      : undefined
    const stop = subscribe(
      (prints) => {
        if (!marking && mark !== undefined) {
          oldMark = mark
          mark = undefined
        }
        const newest = prints.at(-1)
        if (newest) {
          last = newest
          live = true
          shownAt = newest.time
        }
        const batch = prints.map(marked)
        deliver(instrument, () => onPrints(batch), batch)
      },
      (up) => {
        judge.link(instrument, 'last', up)
        trading = up
        if (up) voidMark()
        else if (live) {
          live = false
          refer(shownAt)
        }
        report()
      },
    )
    return () => {
      stop?.()
      stopQuotes?.()
    }
  }

  const feed: PaperFeed = {
    now: () => scope.clock.now(),
    judge,
    tape: (instrument, onPrints, onState) => {
      const sourceId = sourceOf(scope, allowed, instrument)
      const source = sourceId ? scope.resolve(sourceId, scope.clock) : null
      if (!source) return () => {}
      const onStatus = (up: boolean) => {
        setDown(instrument, !up)
        onState?.(up)
      }
      if (ashareInstrument(instrument) === null && source.feed?.subscribeTrades) {
        if (isPerpRef(instrument) && source.liquidationPrice) judge.open(instrument, sourceId!, source.liquidationPrice)
        return markedTape(
          instrument,
          source,
          (onTrades, onStatus) =>
            source.feed!.subscribeTrades!(
              { symbol: instrument },
              (trades) => onTrades(trades.map(toRaw)),
              (up) => {
                setDown(instrument, !up)
                onStatus(up)
              },
            ),
          onPrints,
          onState,
        )
      }
      const subscribe = source.orderQuotes ?? source.subscribeQuotes
      if (!subscribe) return () => {}
      let seq = 0
      return subscribe(
        [instrument],
        (batch) => {
          const quote = batch.get(instrument)
          if (!quote || !(quote.last > 0)) return
          quotes.set(instrument, quote)
          seq += 1
          const now = scope.clock.now()
          // A 股按数据源的时刻撮合：不是当天的、停牌的、没带时刻的只当最新价看（#2453）
          const traded = quote.quoteTime !== undefined && dayOf(quote.quoteTime) === dayOf(now) && !quote.halted
          const matched = ashareInstrument(instrument) === null || traded
          const print: RawPrint = {
            id: `${instrument}:q${seq}`,
            time: ashareInstrument(instrument) === null ? now : (quote.quoteTime ?? now),
            price: quote.last,
            amount: SYNTHETIC_AMOUNT,
            side: 'unknown',
            bid: quote.last,
            ask: quote.last,
            ...(matched ? {} : { reference: true }),
          }
          deliver(instrument, () => onPrints([print]))
        },
        onStatus,
      )
    },
  }

  const limitsOf = (instrument: string, now: number) => {
    const info = ashareInstrument(instrument)
    const rules = info ? rulesFor(info, now) : null
    const prevClose = quotes.get(instrument)?.prevClose
    if (!info || !rules || prevClose === undefined) return null
    return limitPrices(rules, prevClose, info.tickSize)
  }

  // 下一次集合竞价（#3044）：时段与休市日由规则表给，算法在市场包（下单面板写「按哪天几点成交」用同一个函数）
  const auction: NonNullable<PaperRules['auction']> = (instrument, kind, after) => {
    const info = ashareInstrument(instrument)
    return info ? nextAuction(info, kind, after) : null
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
  return { feed, rules, flush, feedDown: (instrument) => down.has(instrument) }
}
