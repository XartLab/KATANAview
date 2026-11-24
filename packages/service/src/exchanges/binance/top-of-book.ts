// SPDX-License-Identifier: AGPL-3.0-only
// 买一卖一（#369）：订 bookTicker，拼进实时逐笔的 Trade.before / after（归集成交本身没有这两个字段）。
//
// 出处：
// - 路由（2026-10-25 读取 developers.binance.com 的 USDⓈ-M Futures 文档 Important-WebSocket-Change-Notice 与 websocket-market-streams）：
//   bookTicker 属于 Public 类，走 wss://fstream.binance.com/public；aggTrade 属于 Market 类，走 /market。所以永续的成交和买一卖一在两条连接上。
// - 永续负载的形状是 2026-10-17 在真接口上抓的（fixtures/futures-ws-routes.json 的 bookTicker）：
//   {e:"bookTicker", u, s, ps, b, B, a, A, T, E, st}，T 是撮合时间、E 是事件时间（毫秒）。
// - 现货负载（2026-10-26 在 data-stream.binance.vision 上录的实流，fixtures/spot-book-ticker.json）：{u, s, b, B, a, A}，没有任何时间字段。
//
// 怎么配对（只对实时逐笔；REST 补来的历史笔不带，不猜）：
// - 成交前 before = 这笔之前最后一次买一卖一，成交后 after = 这笔之后第一次买一卖一。同一张主动单扫出的几笔（同一毫秒、或现货里连着到的）
//   前后夹的是同一对更新，所以它们的 before / after 相同，跟 Trade 类型的约定一致。
// - 「之前 / 之后」的比较：永续用交易所时间（成交 T 对买一卖一的 T，T 相同算「之后」，因为这次撮合自己引起的更新和成交同一毫秒），
//   因为两条连接的到达先后不可靠；现货在同一条连接里，没有时间，用到达的先后。
// - after 要等下一次更新，所以实时逐笔最多多等 AFTER_WAIT_MS；等不到就不填 after（before 照给）。买一卖一流没连上时不等、两个都不填。
// - 实测的精度（现货 570 笔实录，主动买的成交价应等于其前一次的卖一、主动卖应等于买一）：73% 的成交跟「到达顺序里它前面那次更新」吻合；
//   其余是前面那次更新已经过时（这笔成交先到、引起的更新晚到），before 会是更早的盘口。这是靠两条独立流拼出来的近似，不是撮合引擎的原始顺序。

import type { Trade } from '@katanaview/market/datafeed'

type Quote = NonNullable<Trade['before']>

/** 等成交之后第一次买一卖一更新的最长时间（毫秒）。 */
export const AFTER_WAIT_MS = 300
/** 买一卖一在内存里留多久（毫秒）：永续的成交是 100ms 一批推的，晚于买一卖一到，要往回找。 */
const KEEP_MS = 3000

const num = (value: unknown): number => (typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN)

/** 一条 bookTicker 负载换成买一卖一；缺字段、价格不正的返回 null。time 是交易所时间（永续有，现货没有）。 */
export function quoteFromRaw(raw: unknown): { quote: Quote; time: number | null } | null {
  const item = raw as Record<string, unknown> | null
  if (!item || typeof item !== 'object') return null
  const [bid, bidSize, ask, askSize] = [item.b, item.B, item.a, item.A].map(num)
  if (![bid, bidSize, ask, askSize].every(Number.isFinite) || bid <= 0 || ask <= 0) return null
  const stamp = Number.isFinite(num(item.T)) ? num(item.T) : num(item.E)
  return { quote: { bid, bidSize, ask, askSize }, time: Number.isFinite(stamp) ? stamp : null }
}

export type Pairing<T extends Trade> = {
  /** 买一卖一来了。time 是交易所时间；没有（现货）就按到达顺序。 */
  quote(quote: Quote, time: number | null): void
  /** 一笔实时成交来了。 */
  trade(trade: T): void
  /** 买一卖一流连上 / 断了。断了：丢掉旧盘口，等着的成交不带 after 先放出去。 */
  book(live: boolean): void
  close(): void
}

type Entry = { quote: Quote; stamp: number; at: number }
type Waiting<T> = { trade: T; stamp: number; before?: Quote; deadline: number }

/**
 * @param perp 永续：成交与买一卖一都按交易所时间比；现货按到达顺序比。
 */
export function createPairing<T extends Trade>(options: {
  perp: boolean
  emit: (trades: T[]) => void
  now?: () => number
}): Pairing<T> {
  const now = options.now ?? Date.now
  let arrival = 0
  let entries: Entry[] = []
  let waiting: Waiting<T>[] = []
  let live = false
  let timer: ReturnType<typeof setTimeout> | undefined

  /** 现货用到达序号当「时间」，两种消息共用一个计数器；永续用交易所时间。 */
  const stampOf = (time: number | null) => (options.perp && time !== null ? time : ++arrival)

  const lastBefore = (stamp: number) => {
    for (let i = entries.length - 1; i >= 0; i -= 1) if (entries[i].stamp < stamp) return entries[i].quote
    return undefined
  }
  /** 成交之后第一次更新；晚于这笔成交的等待期才到的不算（那是别的事引起的，不是这笔成交的结果）。 */
  const firstAfter = (stamp: number, deadline: number) =>
    entries.find((entry) => entry.stamp >= stamp && entry.at <= deadline)?.quote

  function flush() {
    clearTimeout(timer)
    timer = undefined
    const out: T[] = []
    while (waiting.length > 0) {
      const head = waiting[0]
      const after = firstAfter(head.stamp, head.deadline)
      if (!after && live && now() < head.deadline) break
      waiting.shift()
      out.push({
        ...head.trade,
        ...(head.before ? { before: head.before } : {}),
        ...(after ? { after } : {}),
      })
    }
    if (out.length > 0) options.emit(out)
    if (waiting.length > 0) {
      timer = setTimeout(flush, Math.max(1, waiting[0].deadline - now()))
      timer.unref()
    }
  }

  return {
    quote(quote, time) {
      // 流上有消息过来就是连着的（up 通知和第一条消息谁先到不保证）。
      live = true
      entries.push({ quote, stamp: stampOf(time), at: now() })
      // 只留最近的，但最老的一条之前的那条要留着（等着的成交可能还需要它当 before）。
      const cutoff = now() - KEEP_MS
      const keepFrom = entries.findIndex((entry) => entry.at >= cutoff)
      if (keepFrom > 1) entries = entries.slice(keepFrom - 1)
      if (waiting.length > 0) flush()
    },
    trade(trade) {
      if (!live) return options.emit([trade])
      const stamp = stampOf(options.perp ? trade.time : null)
      waiting.push({ trade, stamp, before: lastBefore(stamp), deadline: now() + AFTER_WAIT_MS })
      flush()
    },
    book(isLive) {
      live = isLive
      if (!isLive) {
        entries = []
        flush()
      }
    },
    close() {
      clearTimeout(timer)
      waiting = []
    },
  }
}
