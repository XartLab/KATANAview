// SPDX-License-Identifier: AGPL-3.0-only
// 模拟盘（#1108）在服务一侧的接线：实时行情（逐笔，没有逐笔的品种用实时行情的最新价合成）与 A 股规则。撮合在执行包（复用回放场所的 matching），
// 这里不撮合、不碰台账，只回答三件事：现在几点（服务时钟）、品种这一刻成交在什么价、A 股规则判断要的情形（涨跌停、T+1 可卖、时段）。
import { createFreshGate, exchangeNow, FRESH_PRICE_MS, type FreshGate } from '@katanaview/execution/fresh-price'
import type { PaperFeed, PaperRules, RawPrint } from '@katanaview/execution/venues'
import { isPerpRef, sellableOfTrades } from '@katanaview/ledger'
import { limitPrices, localClock, nextAuction, rulesFor, settlementBasis } from '@katanaview/market/rules'
import type { Quote24h } from '@katanaview/market/instruments'
import { createExchangeClock, type ExchangeClock } from './exchange-clock.ts'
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

export function createPaper(
  scope: ReplayScope,
  allowed: readonly string[],
  /** 非 A 股的品种是不是认得（品种目录里有）：认得才是加密账户能交易的。 */
  knows: (instrument: string) => boolean,
  /** 有品种的撮合行情断了或恢复了。 */
  onFeedChange: () => void = () => {},
): { feed: PaperFeed; rules: PaperRules; feedDown: (instrument: string) => boolean } {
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

  /** 各品种等着校时的行情。 */
  type Waiter = { open: (start: number, lost: boolean) => void; waiting: () => boolean; refresh: () => void }
  const waiters = new Map<string, Set<Waiter>>()

  /**
   * 永续的标记价（强平按它算）：数据源的实时行情里有就带在逐笔上，断了就不带，仓位风险退回按最新价算并写明。
   * 标记价动了而没有新成交，把上一笔当参考价再推一次（reference：不撮合），风险快照才跟着动。
   * 现在只有币安给（Quote24h.markPrice）；OKX 的行情里没有。
   */
  const markedTape = (
    instrument: string,
    source: NonNullable<ReturnType<ReplayScope['resolve']>>,
    exchange: ExchangeClock,
    subscribe: (onTrades: (prints: RawPrint[]) => void, onStatus: (up: boolean) => void) => (() => void) | null,
    onPrints: (prints: RawPrint[]) => void,
    onState?: (up: boolean) => void,
  ): (() => void) => {
    let mark: number | undefined
    /** 标记价还在走：断了先留着最后的标记价（两样一起断时数不变），下一笔成交来了才不用它。 */
    let marking = false
    // 强平只认新价（fresh-price.ts）：标记价、成交价各看各的行情，断开、重连时重新算起。成交和标记价都用数据源自己的时间
    const markGate = createFreshGate(exchange)
    const tradeGate = createFreshGate(exchange)
    /** 手上的标记价、最新成交价自己的时间；不是新价是 undefined。 */
    let markAt: number | undefined
    let tradeAt: number | undefined
    let trading = true
    const report = () => onState?.(trading || marking)
    /** 最新价和盘口是不是现在的：只看成交逐笔，断后等到第一笔真成交才算。 */
    let live = false
    let last: RawPrint | undefined
    /** 收到过的最新一笔成交的时间：比它早的是乱序迟到的，整笔不要。 */
    let tradedAt = -Infinity
    /** 手上的价是哪一刻的（「停在几点」读它）。 */
    let shownAt = 0
    /** 断开前那条，新的一条到之前一直带着：算可用保证金时还要跟最新价比谁亏得多。 */
    let oldMark: number | undefined
    const marked = (print: RawPrint): RawPrint => {
      const at = mark !== undefined ? markAt : tradeAt
      return {
        ...print,
        ...(at !== undefined ? { priceAt: at } : {}),
        ...(mark !== undefined
          ? { mark, ...(marking ? {} : { markStopped: true as const }) }
          : oldMark !== undefined
            ? { oldMark }
            : {}),
      }
    }
    /** 没有新成交，把上一笔当参考价再推一次；刚启动还没有成交时用行情里的最新价（quoted），标记价照样能判强平。 */
    const refer = (time: number, quoted?: number) => {
      const base =
        last ?? (quoted === undefined ? undefined : { id: 'quoted', price: quoted, amount: 0, side: 'unknown' })
      if (!base) return
      shownAt = time
      onPrints([{ ...marked({ ...base, time }), time, reference: true, ...(live ? {} : { oldTrades: true }) }])
    }
    /** 断开前那条标记价作废：改按最新成交价，等新的一条。 */
    const voidMark = () => {
      if (marking || mark === undefined) return
      oldMark = mark
      mark = undefined
      refer(scope.clock.now())
    }
    /** 时间在交易所的「现在」后面一大截的不可信，不拿它挡后面的。 */
    const ahead = (at: number) => at - (exchangeNow(exchange) ?? at) > FRESH_PRICE_MS
    /** 分得出一个价是新是旧：校完时了，也没过期。 */
    const settled = (gate: FreshGate) => !gate.waiting() && exchangeNow(exchange) !== null
    /** 收到的最新一条标记价的时间：同一条会跟着别的行情变化一再推过来。 */
    let heardAt = -Infinity
    const setMark = (next: number, at: number | undefined, quoted: number) => {
      if (at !== undefined && (at < heardAt || (at === heardAt && next === mark))) return
      const fresh = markGate.take(at)
      // 刚订上、刚重连时行情先把缓存着的推过来：不是新价就不算数；手上有新价时迟到的也不替换它。对不上时间分不出新旧，只拿来估值
      if (!fresh && settled(markGate) && (!marking || markAt !== undefined)) return
      if (at !== undefined && !ahead(at)) heardAt = at
      markAt = fresh ? at : undefined
      if (!marking) {
        marking = true
        report()
      }
      oldMark = undefined
      mark = next
      refer(scope.clock.now(), quoted > 0 ? quoted : next)
    }
    const stopQuotes = isPerpRef(instrument)
      ? source.subscribeQuotes?.(
          [instrument],
          (batch) => {
            const quote = batch.get(instrument)
            if (quote?.markPrice !== undefined && quote.markPrice > 0)
              setMark(quote.markPrice, quote.markTime, quote.last)
          },
          (up) => {
            if (up) exchange.sync()
            markGate.reset()
            markAt = undefined
            if (up && trading) voidMark()
            if (up || !marking) return
            marking = false
            // 手上这条标记价停了：先留着估值，但强平不能再认它
            refer(shownAt)
            report()
          },
        )
      : undefined
    const stop = subscribe(
      (batch) => {
        // 乱序迟到的成交不要：价已经走过去了
        const prints = batch.filter((print) => {
          if (print.time < tradedAt) return false
          if (!ahead(print.time)) tradedAt = print.time
          return true
        })
        if (prints.length === 0) return
        onPrints(
          prints.map((print) => {
            const fresh = tradeGate.take(print.time)
            // 标记价断了、或者手上那条强平不认（校时完成前来的）：不挡成交价，新的一条到了再用
            if (mark !== undefined && (!marking || (fresh && markAt === undefined))) {
              marking = false
              oldMark = mark
              mark = undefined
            }
            // 送到时已经不新：手上有新价就留着它（没有标记价时强平按它算），从来没有过价的还是缺价
            if (!fresh && mark === undefined && (tradeAt !== undefined || !last) && settled(tradeGate))
              return { ...print, late: true as const }
            tradeAt = fresh ? print.time : undefined
            last = print
            live = true
            shownAt = print.time
            return marked(print)
          }),
        )
      },
      (up) => {
        trading = up
        if (up) exchange.sync()
        tradeGate.reset()
        tradeAt = undefined
        if (up) voidMark()
        else if (live) {
          live = false
          refer(shownAt)
        }
        report()
      },
    )
    const waiter: Waiter = {
      open: (start, lost) => {
        const opening = [markGate, tradeGate].filter((gate) => lost || gate.waiting())
        if (opening.length === 0) return
        for (const gate of opening) {
          gate.reset()
          gate.open(start)
        }
        // 起点以前收到的价不挡后面的
        tradedAt = Math.min(tradedAt, start)
        heardAt = Math.min(heardAt, start)
      },
      waiting: () => tradeGate.waiting() || (stopQuotes !== undefined && markGate.waiting()),
      // 对不上时间了、又对上了：推一次，快照才写得出来
      refresh: () => refer(shownAt),
    }
    waiters.set(instrument, new Set(waiters.get(instrument)).add(waiter))
    // 每次开始订阅都重新校一次，起点从那次算
    exchange.sync()
    return () => {
      const others = waiters.get(instrument)
      others?.delete(waiter)
      if (!others?.size)
        for (const [id, { clock, users }] of clocks)
          if (users.delete(instrument) && users.size === 0) {
            clock.stop()
            clocks.delete(id)
          }
      stop?.()
      stopQuotes?.()
    }
  }

  /** 每个数据源一只校准过的钟，用到时才开始校，没人订了就停。 */
  const clocks = new Map<string, { clock: ExchangeClock; users: Set<string> }>()
  const clockFor = (sourceId: string, source: NonNullable<ReturnType<ReplayScope['resolve']>>, instrument: string) => {
    let entry = clocks.get(sourceId)
    if (!entry) {
      const users = new Set<string>()
      const each = (tell: (waiter: Waiter) => void) => {
        for (const ref of users) for (const waiter of waiters.get(ref) ?? []) tell(waiter)
      }
      const clock = createExchangeClock(
        scope.clock,
        source.serverTime,
        (start, lost) => each((waiter) => waiter.open(start, lost)),
        () => each((waiter) => waiter.refresh()),
      )
      entry = { clock, users }
      clocks.set(sourceId, entry)
    }
    entry.users.add(instrument)
    return entry.clock
  }

  const feed: PaperFeed = {
    now: () => scope.clock.now(),
    exchange: (instrument) => {
      const clock = clocks.get(sourceOf(scope, allowed, instrument) ?? '')?.clock
      const now = clock ? exchangeNow(clock) : null
      // 重新连上以后没校成也算对不上，哪怕上一次校成的还没过期
      const waiting = now === null || [...(waiters.get(instrument) ?? [])].some((waiter) => waiter.waiting())
      return { now, off: clock !== undefined && clock.failed() && waiting }
    },
    tape: (instrument, onPrints, onState) => {
      const sourceId = sourceOf(scope, allowed, instrument)
      const source = sourceId ? scope.resolve(sourceId, scope.clock) : null
      if (!source) return () => {}
      const onStatus = (up: boolean) => {
        setDown(instrument, !up)
        onState?.(up)
      }
      if (ashareInstrument(instrument) === null && source.feed?.subscribeTrades)
        return markedTape(
          instrument,
          source,
          clockFor(sourceId!, source, instrument),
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
      const subscribe = source.orderQuotes ?? source.subscribeQuotes
      if (!subscribe) return () => {}
      let seq = 0
      // 断开过，到第一份新快照之前：手上的价不是现在的，只当参考价（跟上面成交逐笔的 oldTrades 同一规则）
      let last: RawPrint | undefined
      let quotedAt = 0
      let stale = false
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
          // 重连时数据源先把断开前那份再推一遍：时刻没有变新的不算新快照
          if (stale && (quote.quoteTime === undefined || quote.quoteTime > quotedAt)) stale = false
          quotedAt = Math.max(quotedAt, quote.quoteTime ?? 0)
          const matched = !stale && (ashareInstrument(instrument) === null || traded)
          const print: RawPrint = {
            id: `${instrument}:q${seq}`,
            time: ashareInstrument(instrument) === null ? now : (quote.quoteTime ?? now),
            price: quote.last,
            amount: SYNTHETIC_AMOUNT,
            side: 'unknown',
            bid: quote.last,
            ask: quote.last,
            ...(matched ? {} : { reference: true }),
            ...(stale ? { oldTrades: true } : {}),
          }
          last = print
          onPrints([print])
        },
        (up) => {
          if (!up && !stale) {
            stale = true
            if (last) onPrints([{ ...last, reference: true, oldTrades: true }])
          }
          onStatus(up)
        },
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
  return { feed, rules, feedDown: (instrument) => down.has(instrument) }
}
