// SPDX-License-Identifier: AGPL-3.0-only
// 强平（#369）：U 本位永续的 forceOrder 流，只有实时推送，币安没有公开的强平历史接口。
//
// 出处（2026-10-25 读取，云端读不到 fapi.binance.com 的真接口，所以按文档实现，没有在真接口上核对）：
// - developers.binance.com 的 USDⓈ-M Futures 文档 websocket-market-streams/Liquidation-Order-Streams（<symbol>@forceOrder）与
//   All-Market-Liquidation-Order-Streams（!forceOrder@arr）：负载 {e:"forceOrder", E, o:{s, S, o, f, q, p, ap, X, l, z, T}}，
//   更新速度 1000ms，「每个品种每 1000ms 只推最近的一笔强平快照」（所以密集强平时我们看到的比实际少，面板上的强平是抽样，不是全量）；
//   全市场那条流名带 @arr，文档示例却是单个对象；这里两种形状（对象或数组）都认。
// - Important-WebSocket-Change-Notice：forceOrder 属于 Market 类，走 wss://fstream.binance.com/market（老的 /ws、/stream 已停用）。
//   bookTicker 属于 Public 类，见 top-of-book.ts。
// 现货没有强平：永续才有这条流，现货品种的订阅直接报「没有」，不拿别的凑。
//
// 字段换算（Datafeed 的 Liquidation）：
// - side 取 o.S（强平单自己的方向）：SELL = 多头被强平 → 'sell'，BUY = 空头被强平 → 'buy'，跟 Liquidation 类型的约定一致。
// - 价格取 o.ap（成交均价），没成交过（ap 为 0）才退到委托价 o.p；数量取 o.z（累计成交量），没成交过才退到 o.q。
// - 时间取 o.T（成交时间），缺了用外层 E。
// - 币安的强平没有编号：id 由时间、方向、价、量拼出来。同一品种每秒最多推一笔，不会撞。
//
// 历史：币安没有，所以「从连上那一刻开始记，不回补」。每个品种在内存里留最近的一小段（RING_SIZE 笔），用在本机服务给前端续传
// （断线重连后按 since 补推）；给了存档（deps.store，#1995）时收到的强平也并进本机存档，getLiquidations 读存档加内存，
// 所以重启之后接入以来收到过的强平还在。没有人订阅就断开流，那段时间的强平记不下来、之后也补不回来，所以界面把自选与工作区里的永续交给服务常驻订阅（derivatives-watch.ts，#1995）。

import type { Liquidation, TradesRequest } from '@katanaview/market/datafeed'
import { fromRow, toRow, type DerivativesStore } from '../derivatives-store.ts'
import { messageText, type Text } from '@katanaview/market/wire/message'
import { type ServedStatusListener } from '@katanaview/market/wire/source'
import type { Market } from './market.ts'
import { streamName } from './streams.ts'
import { feedText } from './trades.ts'
import type { StreamListener } from './stream-hub.ts'
import { parseRef, type BinanceProduct } from './symbols.ts'

/** 每个品种在内存里最多留几笔。 */
export const RING_SIZE = 500
/** 最后一个订阅者走了以后，这段记录再留多久（毫秒）：给前端断线重连续传用，跟服务的续传窗口（10 分钟）一样。 */
export const RING_KEEP_MS = 10 * 60_000
/** 最多同时留几个品种的记录。 */
export const RING_SYMBOLS = 64

type Order = {
  s?: unknown
  S?: unknown
  q?: unknown
  p?: unknown
  ap?: unknown
  z?: unknown
  T?: unknown
}
type Raw = { e?: unknown; E?: unknown; o?: unknown }

const num = (value: unknown): number => (typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN)
const positive = (value: unknown): number | null => {
  const n = num(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

/** 一条 forceOrder 事件换成一笔强平；不是 forceOrder、缺字段、方向不认识的返回 null（不猜）。 */
export function liquidationFromRaw(raw: unknown): (Liquidation & { symbol: string }) | null {
  const event = raw as Raw | null
  if (!event || typeof event !== 'object' || event.e !== 'forceOrder') return null
  const order = event.o as Order | null
  if (!order || typeof order !== 'object' || typeof order.s !== 'string') return null
  const side = order.S === 'SELL' ? 'sell' : order.S === 'BUY' ? 'buy' : null
  const price = positive(order.ap) ?? positive(order.p)
  const amount = positive(order.z) ?? positive(order.q)
  const stamp = num(order.T)
  const time = Number.isFinite(stamp) ? stamp : num(event.E)
  if (!side || price === null || amount === null || !Number.isFinite(time)) return null
  return { id: `${time}-${side}-${price}-${amount}`, symbol: order.s, time, price, amount, side }
}

/** 流上来的一帧（单个事件，或全市场那条的数组）里属于这个品种的强平。 */
export function liquidationsFromFrame(data: unknown, symbol: string): Liquidation[] {
  const events = Array.isArray(data) ? data : [data]
  return events.flatMap((event) => {
    const found = liquidationFromRaw(event)
    if (!found || found.symbol !== symbol) return []
    const { symbol: _symbol, ...liquidation } = found
    return [liquidation]
  })
}

type Subscriber = {
  onLiquidations: (liquidations: Liquidation[]) => void
  onStatus?: ServedStatusListener
}

export type LiquidationsDeps = {
  markets: Record<BinanceProduct, Market>
  /** 收到的强平并进这里，getLiquidations 也读它：币安没有强平历史，本机服务从接入起累积的就存在这里（derivatives-store.ts）。 */
  store?: DerivativesStore
  known(ref: string): Promise<boolean>
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

export function createLiquidations(deps: LiquidationsDeps) {
  const now = deps.now ?? Date.now
  const rings = new Map<string, { items: Liquidation[]; touched: number }>()
  // 清空本地历史时内存里的最近强平也清掉，不然清完图上还能看到。
  deps.store?.onClear(() => rings.clear())
  const sessions = new Map<string, { add(subscriber: Subscriber): () => void }>()

  const prune = () => {
    for (const [ref, ring] of rings) if (!sessions.has(ref) && now() - ring.touched > RING_KEEP_MS) rings.delete(ref)
    while (rings.size > RING_SYMBOLS) {
      const idle = [...rings.keys()].find((ref) => !sessions.has(ref))
      if (idle === undefined) break
      rings.delete(idle)
    }
  }
  const ringOf = (ref: string) => {
    let ring = rings.get(ref)
    if (!ring) rings.set(ref, (ring = { items: [], touched: now() }))
    ring.touched = now()
    return ring
  }

  function open(ref: string, symbol: string, release: () => void) {
    const subscribers = new Set<Subscriber>()
    let live = false
    const status = (ok: boolean, message?: Text) => {
      live = ok
      for (const subscriber of Array.from(subscribers)) subscriber.onStatus?.(ok, message)
    }
    const listener: StreamListener = {
      message(data) {
        const fresh = liquidationsFromFrame(data, symbol)
        if (fresh.length === 0) return
        const ring = ringOf(ref)
        const seen = new Set(ring.items.map((item) => item.id))
        const added = fresh.filter((item) => !seen.has(item.id))
        if (added.length === 0) return
        ring.items.push(...added)
        void deps.store
          ?.merge('liquidations', ref, added.map(toRow))
          .catch((error: unknown) => deps.log?.('强平存档写不进去', error))
        if (ring.items.length > RING_SIZE) ring.items.splice(0, ring.items.length - RING_SIZE)
        for (const subscriber of Array.from(subscribers)) subscriber.onLiquidations(added)
      },
      up() {
        status(true)
      },
      down(reason) {
        status(false, reason)
      },
    }
    const stop = deps.markets.perp.stream('market').subscribe(streamName.forceOrder(symbol), listener)
    void deps.known(ref).then(
      (found) => {
        if (!found) status(false, feedText.unknown(ref))
      },
      () => {},
    )
    return {
      add(subscriber: Subscriber) {
        subscribers.add(subscriber)
        if (live) subscriber.onStatus?.(true)
        return () => {
          subscribers.delete(subscriber)
          if (subscribers.size > 0) return
          stop()
          release()
        }
      },
    }
  }

  return {
    /** 本进程这次运行里收到过的强平（币安没有历史）：升序，时间在 [start, end] 里最近的最多 limit 笔。现货没有强平，给空。 */
    async getLiquidations({ symbol, start, end, limit, signal }: TradesRequest): Promise<Liquidation[]> {
      signal.throwIfAborted()
      const at = parseRef(symbol)
      if (!at) throw new Error(messageText(feedText.notBinance(symbol)))
      prune()
      if (at.product === 'spot' || !(limit > 0)) return []
      const live = rings.get(symbol)?.items ?? []
      const saved = deps.store ? (await deps.store.read('liquidations', symbol)).map(fromRow) : []
      // 内存里的与存档里的是同一笔时按内容认（时间、价、量、方向），不按 id：各家 id 的拼法不同。
      const same = (item: Liquidation) => `${item.time}|${item.price}|${item.amount}|${item.side}`
      const seen = new Set(live.map(same))
      const items = [...saved.filter((item) => !seen.has(same(item))), ...live].sort((a, b) => a.time - b.time)
      const inRange = items.filter(
        (item) => (start === undefined || item.time >= start) && (end === undefined || item.time <= end),
      )
      return inRange.length > limit ? inRange.slice(inRange.length - limit) : inRange
    },

    subscribeLiquidations(
      request: { symbol: string },
      onLiquidations: (liquidations: Liquidation[]) => void,
      onStatus?: ServedStatusListener,
    ): () => void {
      const at = parseRef(request.symbol)
      if (!at) {
        onStatus?.(false, feedText.notBinance(request.symbol))
        return () => {}
      }
      if (at.product === 'spot') {
        onStatus?.(false, feedText.noSpotLiquidations)
        return () => {}
      }
      prune()
      let session = sessions.get(request.symbol)
      if (!session) {
        session = open(request.symbol, at.symbol, () => sessions.delete(request.symbol))
        sessions.set(request.symbol, session)
      }
      return session.add({ onLiquidations, onStatus })
    },
  }
}
