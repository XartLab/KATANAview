// SPDX-License-Identifier: AGPL-3.0-only
// 交易模块的场所一侧的接线（决策记录 0029 第 2、5 节）：这一票只有回放场所（和测试用的间谍场所，间谍在 dev/ 里装配），OKX 场所是 #407。
// 三样东西，都从服务这条连接的范围（SourceScope：时钟、回放登记、数据源）来，不碰网关：
// - 回放来源（ReplayPort）：现在回放到哪一段哪一刻、回放变了通知、某品种回放到的逐笔成交。前端的同名接线在 src/execution/replay-port.ts，
//   那边读的是前端的回放状态，这里读服务里的回放登记（ReplayRegistry）和这一段回放自己的时钟。
// - 品种规格：从数据源的品种目录来，只认允许做回放交易的数据源（replayVenues，开发入口给 sim，正式入口给币安与 OKX）、永续和现货。
// - 账户行情的价格总线：account.quote.watch 订阅的品种，回放到的逐笔一来就通知。

import type { ManualOrder, ManualVerdict } from '../engines/manual-check.ts'
import { D, type InstrumentInput } from '@katanaview/ledger'
import type { RawPrint, ReplayFidelity, ReplayPort } from '@katanaview/execution/venues'
import { closedBars } from '@katanaview/market/history-replay'
import { replayTradesGap, type SourceInfo } from '@katanaview/market/wire/protocol'
import { type ReplayRegistry, type ServiceClock } from '@katanaview/market/wire/clock'
import { type ServedSource } from '@katanaview/market/wire/source'

/** 交易模块需要范围里的哪几样（SourceScope 的子集；这里不引 sources.ts，免得循环）。 */
export type ReplayScope = {
  clock: ServiceClock
  replays: ReplayRegistry
  resolve(id: string, clock: ServiceClock): ServedSource | null
  /** 数据源的能力声明（回放里各类产品的逐笔能取多久，#394）。 */
  sources: { list(): readonly SourceInfo[] }
  /** 外部引擎的桥（有才有）：交易锁锁上时叫它暂停实例、停（#1479）。读的时候才取：范围先建、引擎后挂。 */
  engine?: {
    tradeLocked(): Promise<void>
    /** 手动单下单、改单前问引擎（归它管的账户才问，k-atana#3841）。 */
    checkOrder?(order: ManualOrder): Promise<ManualVerdict>
    releaseAccount?(account: ManualOrder['account']): boolean
  }
}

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

/** 品种规格里的种类对回产品类型（同 loadSpecs 的映射：只认永续与现货）。 */
const productOfKind = (kind: string) => (kind === 'linear' ? 'perp' : kind === 'spot' ? 'spot' : null)

/**
 * 回放来源：数据源按回放段建（这一段回放自己的时钟），撮合用的逐笔就是那个时钟上的数据源给的（决策记录 0016）。
 * 回放到的这一刻数据源取不到逐笔（能力声明的 replayHistory，#394）的品种按 K 线估算：给已收盘的最细 K 线。specOf 用来认品种的产品类型。
 */
export function createReplayPort(
  scope: ReplayScope,
  allowed: readonly string[],
  specOf: (instrument: string) => { kind: string } | null = () => null,
): ReplayPort {
  const feedOf = (session: number, instrument: string) => {
    const sourceId = sourceOf(scope, allowed, instrument)
    const clock = scope.replays.clockFor(session)
    if (!clock || !sourceId) return null
    return scope.resolve(sourceId, clock)?.feed ?? null
  }
  const historyOf = (instrument: string) => {
    const product = productOfKind(specOf(instrument)?.kind ?? '')
    const info = scope.sources.list().find((item) => item.id === sourceOf(scope, allowed, instrument))
    return product ? info?.replayHistory?.find((item) => item.product === product) : undefined
  }
  return {
    current: () => scope.replays.current(),
    subscribe: (listener) => scope.replays.subscribe(listener),
    fidelity: (session, instrument): ReplayFidelity => {
      const at = scope.replays.clockFor(session)?.now()
      const history = historyOf(instrument)
      if (at === undefined || !history) return 'tick'
      return replayTradesGap([history], history.product, at, scope.clock.now()) ? 'bar' : 'tick'
    },
    tape: (session, instrument, onPrints) =>
      feedOf(session, instrument)?.subscribeTrades?.({ symbol: instrument }, (trades) => onPrints(trades.map(toRaw))) ??
      (() => {}),
    bars: (session, instrument, onBars) => {
      const finest = historyOf(instrument)?.finest
      const feed = feedOf(session, instrument)
      if (!finest || !feed) return () => {}
      return feed.subscribeBars({ symbol: instrument, interval: finest }, closedBars(finest, onBars))
    },
  }
}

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
      specs.set(found.ref, {
        ref: found.ref,
        kind: found.product === 'perp' ? 'linear' : 'spot',
        base: found.base,
        quote: found.quote,
        tickSize: decimal(found.tickSize),
        contractSize: '1',
        qtyStep: '0',
        // 交易所的数量步长（没有取最小下单量）：不足它的持仓零头当平了，交易所下不了这么小的单（#1702）
        ...((found.qtyStep ?? found.minQty) === undefined
          ? {}
          : { dustBelow: decimal((found.qtyStep ?? found.minQty)!) }),
      })
    }
  })
  return specs
}

/**
 * 价格总线：盯着一组品种，回放到的逐笔一来（或者回放换了一段）就通知一次。通知发在微任务里：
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
    const now = port.current()?.session ?? null
    if (now === session) return
    for (const stop of stops) stop()
    stops = []
    session = now
    if (now !== null) stops = instruments.map((instrument) => port.tape(now, instrument, poke))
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
