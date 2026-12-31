// SPDX-License-Identifier: AGPL-3.0-only
// 交易模块的场所一侧的接线（决策记录 0029 第 2、5 节）：这一票只有回放场所（和测试用的间谍场所，间谍在 dev/ 里装配），OKX 场所是 #407。
// 三样东西，都从服务这条连接的范围（SourceScope：时钟、回放登记、数据源）来，不碰网关：
// - 回放来源（ReplayPort）：现在回放到哪一段哪一刻、回放变了通知、某品种回放到的逐笔成交。前端的同名接线在 src/execution/replay-port.ts，
//   那边读的是前端的回放状态，这里读服务里的回放登记（ReplayRegistry）和这一段回放自己的时钟。
// - 品种规格：从数据源的品种目录来，只认允许做回放交易的数据源（replayVenues，开发入口给 sim，正式入口给币安与 OKX）、永续和现货。
// - 账户行情的价格总线：account.quote.watch 订阅的品种，回放到的逐笔一来就通知。

import { D, type InstrumentInput } from '@katanaview/ledger'
import type { RawPrint, ReplayFeedState, ReplayFidelity, ReplayPort } from '@katanaview/execution/venues'
import { bookTerms } from '@katanaview/market/instruments'
import { isCnVenue } from '@katanaview/market/catalog'
import { frameMs } from '@katanaview/market/frames'
import {
  followBars,
  followTrades,
  type Follower,
  type FollowSource,
  type FollowState,
} from '@katanaview/market/history-follow'
import { replayTradesGap, type SourceInfo } from '@katanaview/market/wire/protocol'
import { textOf } from '@katanaview/market/wire/message'
import { type ReplayRegistry, type ServiceClock } from '@katanaview/market/wire/clock'
import { type ServedFeed, type ServedSource } from '@katanaview/market/wire/source'
import { ashareSpecFor } from '../exchanges/qmt/spec.ts'

/** 交易模块需要范围里的哪几样（SourceScope 的子集；这里不引 sources.ts，免得循环）。 */
/**
 * orderQuotes：这个源另给一路能当委托依据的报价（带交易所时刻）。A 股报价可以路由到只有采集时刻的源（TDXCLI），
 * 下单核对与模拟撮合不能跟着它走。没有这一路的源就用 subscribeQuotes。
 */
export type OrderSource = ServedSource & { orderQuotes?: ServedSource['subscribeQuotes'] }

export type ReplayScope = {
  clock: ServiceClock
  replays: ReplayRegistry
  resolve(id: string, clock: ServiceClock): OrderSource | null
  /** 数据源的能力声明（回放里各类产品的逐笔能取多久，#394）。 */
  sources: { list(): readonly SourceInfo[] }
  /** 外部引擎的桥（有才有）：交易锁锁上时叫它暂停实例、停（#1479）。读的时候才取：范围先建、引擎后挂。 */
  engine?: { tradeLocked(estopId?: string): Promise<void> }
}

/** 回放时刻之前这么多根里都没有 K 线，就是这里没有数据。 */
const NEAR_BARS = 2
/** 这么久没有逐笔、也没有 K 线，就是这里没有数据。 */
const NEAR_TRADES_MS = 10 * 60_000
/** 看到的价取失败时隔多久再取。 */
const SEED_RETRY_MS = 1000

/** 品种 id 是「代码.场所」，场所是最后一个点后面的（决策记录 0044）。 */
const venueOf = (ref: string): string => ref.slice(ref.lastIndexOf('.') + 1)

/** 允许的数据源里哪一个管这个品种的场所：按数据源的能力声明（venues）找，品种 id 里没有数据源。 */
export const sourceOf = (
  scope: Pick<ReplayScope, 'sources'>,
  allowed: readonly string[],
  ref: string,
): string | undefined =>
  allowed.find((id) =>
    scope.sources
      .list()
      .find((item) => item.id === id)
      ?.venues.includes(venueOf(ref)),
  )

type TradeLike = {
  id: string
  time: number
  price: number
  amount: number
  side: 'buy' | 'sell' | 'unknown'
  before?: { bid: number; ask: number }
}

export const toRaw = (trade: TradeLike): RawPrint => ({
  id: trade.id,
  time: trade.time,
  price: trade.price,
  amount: trade.amount,
  side: trade.side,
  ...(trade.before ? { bid: trade.before.bid, ask: trade.before.ask } : {}),
})

/** 品种规格里的种类对回产品类型（目录里的股票也走现货行情）。 */
const productOfKind = (kind: string) =>
  kind === 'linear' ? 'perp' : kind === 'spot' || kind === 'stock' ? 'spot' : null

/** 图表看的那一份：到回放时刻为止，正在走的那一根也只有到这一刻的样子。 */
type ShownFeed = { feed: ServedFeed; now: () => number }

/**
 * 回放来源：数据源按回放段建（这一段回放自己的时钟），撮合用的逐笔就是那个时钟上的数据源给的（决策记录 0016）。
 * 回放到的这一刻数据源取不到逐笔（能力声明的 replayHistory，#394）的品种按 K 线估算：给已收盘的最细 K 线。specOf 用来认品种的产品类型。
 */
export function createReplayPort(
  scope: ReplayScope,
  allowed: readonly string[],
  specOf: (instrument: string) => { kind: string } | null = () => null,
): ReplayPort {
  const historyOf = (instrument: string) => {
    const product = productOfKind(specOf(instrument)?.kind ?? '')
    const info = scope.sources.list().find((item) => item.id === sourceOf(scope, allowed, instrument))
    return product ? info?.replayHistory?.find((item) => item.product === product) : undefined
  }
  /** 撮合读的是整段历史，由 history-follow.ts 按「已撮合到哪一刻」和回放时刻截；没有另给一份的（模拟市场，时间的纯函数）用墙钟上的那一个。 */
  const follow = (session: number, instrument: string): (FollowSource & { shown: ShownFeed }) | null => {
    const sourceId = sourceOf(scope, allowed, instrument)
    const clock = scope.replays.clockFor(session)
    if (!clock || !sourceId) return null
    const replayed = scope.resolve(sourceId, clock)
    const feed = replayed?.history ?? scope.resolve(sourceId, scope.clock)?.feed
    if (!replayed?.feed || !feed) return null
    const wall = () => scope.clock.now()
    return {
      feed,
      clock: scope.replays.matching.clockFor(session),
      wall,
      shown: { feed: replayed.feed, now: () => clock.now() },
      tradesFrom: () => {
        const history = historyOf(instrument)
        const window = history?.tradesWindowMs
        return history && window != null ? { time: wall() - window, text: history.text } : null
      },
    }
  }
  /**
   * 开始收的那一刻图上看到的价：第一笔（第一根）到之前先当最新价，不撮合（照 TradingView 的回放交易，按看到的价下单）。
   * 取失败隔一会儿再取，取到为止：「这里有没有数据」也看它（bar 是 null 就是没有）。
   */
  const seed = (
    { shown, clock }: FollowSource & { shown: ShownFeed },
    instrument: string,
    finest: string,
    span: number,
    onSeen: (bar: { time: number; close: number; volume: number } | null) => void,
    onFail: (reason: string) => void = () => {},
  ) => {
    const abort = new AbortController()
    let busy = false
    const ask = async () => {
      if (busy || abort.signal.aborted) return
      busy = true
      try {
        const at = shown.now()
        // 只看这一根和前两根：更早的价不是「现在」的价。
        const bars = await shown.feed.getBars({
          symbol: instrument,
          interval: finest,
          start: at - NEAR_BARS * span,
          end: at,
          limit: NEAR_BARS + 1,
          signal: abort.signal,
        })
        if (abort.signal.aborted) return
        stop()
        onSeen(bars.at(-1) ?? null)
      } catch (error) {
        if (!abort.signal.aborted) onFail(error instanceof Error ? error.message : String(error))
      } finally {
        busy = false
      }
    }
    const stop = clock.every(SEED_RETRY_MS, () => void ask())
    void ask()
    return () => {
      abort.abort()
      stop()
    }
  }
  /** 登记成一路撮合用的行情：命令要等它撮合到页面确认的那一刻。tell 记下最后说的状态。 */
  const lane = (session: number, onState: (state: ReplayFeedState) => void, follower: () => Follower | null) => {
    const { matching } = scope.replays
    let last: ReplayFeedState = { state: 'loading' }
    const leave = matching.join(session, {
      caughtUp: () => last?.state !== 'loading' && last?.state !== 'failed' && follower()?.caughtUp() === true,
      failed: () => last?.state === 'failed',
    })
    return {
      leave,
      tell(state: ReplayFeedState) {
        last = state
        onState(state)
        matching.poke()
      },
    }
  }
  return {
    current: () => scope.replays.matching.current(),
    subscribe: (listener) => scope.replays.matching.subscribe(listener),
    fidelity: (session, instrument): ReplayFidelity => {
      const at = scope.replays.matching.clockFor(session).confirmed()
      const history = historyOf(instrument)
      if (!history) return 'tick'
      return replayTradesGap([history], history.product, instrument, at, scope.clock.now()) ? 'bar' : 'tick'
    },
    tape: (session, instrument, onPrints, onState, after) => {
      const source = follow(session, instrument)
      if (!source?.feed.getTrades) {
        onState({ state: 'none' })
        return () => {}
      }
      let follower: Follower | null = null
      const out = lane(session, onState, () => follower)
      const finest = historyOf(instrument)?.finest ?? 'M1'
      const span = frameMs(finest) ?? NEAR_TRADES_MS
      let started = false
      let feed: FollowState = 'loading'
      /** 见到的最后一根 K 线的收盘、已经交到哪一刻。 */
      let barEnd = -Infinity
      let through = after
      const tell = () => {
        const state = stateOf(feed)
        const newest = Math.max(barEnd, follower?.newest() ?? -Infinity)
        if (state?.state === 'failed' || state?.state === 'loading') out.tell(state)
        // 逐笔和 K 线都没见到：没有数据，不收单
        else if (through - newest > NEAR_TRADES_MS) out.tell({ state: 'none' })
        else out.tell(state)
      }
      const stopSeed = seed(source, instrument, finest, span, (seen) => {
        if (!seen) return
        barEnd = seen.time + span
        if (!started)
          onPrints([{ id: 'seen', time: seen.time, price: seen.close, amount: 0, side: 'unknown', reference: true }])
        tell()
      })
      follower = followTrades(
        source,
        { symbol: instrument, after },
        {
          onItems: (trades, to) => {
            onPrints(trades.map(toRaw), to)
            started ||= trades.length > 0
            through = to
            tell()
          },
          onState: (state) => {
            feed = state
            tell()
          },
        },
      )
      return () => {
        stopSeed()
        follower?.stop()
        out.leave()
      }
    },
    bars: (session, instrument, onBars, onState, after) => {
      const source = follow(session, instrument)
      const finest = historyOf(instrument)?.finest
      const span = finest === undefined ? null : frameMs(finest)
      if (!source || !finest || span === null) {
        onState({ state: 'none' })
        return () => {}
      }
      let follower: Follower | null = null
      const out = lane(session, onState, () => follower)
      let started = false
      let feed: FollowState = 'loading'
      /** 开始收的那一刻有没有 K 线，问到了没有。 */
      let seen: ReplayFeedState = { state: 'loading' }
      /** 见到的最后一根的收盘、已经交到哪一刻：隔得太远就是这里没有 K 线。 */
      let newest = -Infinity
      let through = after
      const tell = () => {
        const now = stateOf(feed)
        if (now) out.tell(now)
        else if (through - newest <= NEAR_BARS * span) out.tell(null)
        else out.tell(seen ?? { state: 'none' })
      }
      const stopSeed = seed(
        source,
        instrument,
        finest,
        span,
        (bar) => {
          seen = null
          if (bar) {
            newest = Math.max(newest, bar.time + span)
            const { time, close, volume } = bar
            if (!started)
              onBars([{ time, end: time, open: close, high: close, low: close, close, volume, reference: true }])
          }
          tell()
        },
        (reason) => {
          seen = { state: 'failed', detail: reason }
          tell()
        },
      )
      follower = followBars(
        source,
        { symbol: instrument, interval: finest, after },
        {
          onItems: (bars, to) => {
            onBars(bars, to)
            started ||= bars.length > 0
            newest = Math.max(newest, bars.at(-1)?.end ?? newest)
            through = to
            tell()
          },
          onState: (state) => {
            feed = state
            tell()
          },
        },
      )
      return () => {
        stopSeed()
        follower?.stop()
        out.leave()
      }
    },
  }
}

const stateOf = (state: FollowState): ReplayFeedState =>
  state === null ? null : typeof state === 'string' ? { state } : { state: 'failed', detail: textOf(state.failed) }

const decimal = (value: number) => new D(value).toFixed()

/**
 * 品种规格：永续按 U 本位线性合约，现货不能做空（同前端 appSpecFor 的做法）。目录是异步拿的，所以启动时一次读进来，
 * 下单时同步查；目录没到、数据源不在允许的清单里，认不得就是认不得（不猜）。各数据源一起读、互不连累：
 * 交易所断网读不到目录，只是它的品种认不得，别的照常（读不到的交给 onError）。
 */
export async function loadSpecs(
  scope: ReplayScope,
  allowed: readonly string[],
  onError?: (source: string, error: unknown) => void,
): Promise<Map<string, InstrumentInput>> {
  const specs = new Map<string, InstrumentInput>()
  const loaded = await Promise.allSettled(allowed.map(async (id) => scope.resolve(id, scope.clock)?.directory?.()))
  loaded.forEach((result, index) => {
    const id = allowed[index]
    if (result.status === 'rejected') return onError?.(id, result.reason)
    for (const found of result.value?.instruments ?? []) {
      if (sourceOf(scope, [id], found.ref) !== id || (found.product !== 'perp' && found.product !== 'spot')) continue
      // A 股的行情产品也是 spot。沿用网关的股票 / ETF 规格，整手与零股卖出由交易规则校验。
      if (found.category === 'stocks' && found.product === 'spot' && isCnVenue(venueOf(found.ref))) {
        const stock = ashareSpecFor(found.ref)
        if (stock && stock.base === found.base && stock.quote === found.quote)
          specs.set(found.ref, { ...stock, allowShort: false })
        continue
      }
      const terms = bookTerms(found)
      if (found.paperRoute && !terms) continue
      specs.set(found.ref, {
        ref: found.ref,
        kind: found.product === 'perp' ? 'linear' : 'spot',
        base: terms?.base ?? found.base,
        quote: terms?.quote ?? found.quote,
        tickSize: decimal(found.tickSize),
        contractSize: '1',
        qtyStep: decimal(found.qtyStep ?? 0),
        minQty: decimal(found.minQty ?? found.qtyStep ?? 0),
      })
    }
  })
  return specs
}

/**
 * 价格总线：盯着一组品种，回放到的逐笔（按 K 线估算的那一段是 K 线）一来（或者回放换了一段）就通知一次。通知发在微任务里：
 * 同一拍里别的订阅者（回放场所收逐笔）先跑完，通知的人再去读最新价，读到的是这一拍之后的。
 */
export function watchPrices(port: ReplayPort, instruments: readonly string[], onChange: () => void): () => void {
  let session: number | null = null
  let stops: (() => void)[] = []
  let queued = false
  let stopped = false
  const poke = () => {
    if (queued || stopped) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (!stopped) onChange()
    })
  }
  const attach = () => {
    const current = port.current()
    const now = current?.session ?? null
    if (now === session) return
    for (const stop of stops) stop()
    stops = []
    session = now
    if (current !== null)
      stops = instruments.map((instrument) =>
        port[port.fidelity(current.session, instrument) === 'bar' ? 'bars' : 'tape'](
          current.session,
          instrument,
          poke,
          () => {},
          current.time,
        ),
      )
    poke()
  }
  const unsubscribe = port.subscribe(attach)
  attach()
  return () => {
    stopped = true
    unsubscribe()
    for (const stop of stops) stop()
    stops = []
  }
}
