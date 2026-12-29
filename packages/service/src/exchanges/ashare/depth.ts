// SPDX-License-Identifier: AGPL-3.0-only
// A 股公开数据的五档（能力 depth5，#2768）：腾讯行情快照本身带买卖五档（tencent.ts 的 parseDepth，量换成股），内置源拿它当默认的五档来源；
// 用户在「连接 › A 股数据源」另指了五档源时，路由（router.ts）走那个源，这里不参与。
// - 单只（品种详情的「五档与封单」）：subscribe 轮询，盘中 5 秒一轮、收盘后 5 分钟一轮，同实时行情（quotes.ts 的 liveMs / idleMs，
//   腾讯快照本来就是这个刷新档位），每轮推一本整本（snapshot），盘口没变不推。
// - 批量（涨跌停池的封板盘口，seal-book.ts）：batch 一次取一批，每 QUOTE_BATCH 只一个请求、串行，走腾讯的同一个请求口（限频共用）。
// 腾讯给的只是 Level-1 的五档快照，不是逐笔的订单簿：两次快照之间的变化看不到；量的零头（不足一手）丢了（见 tencent.ts 文件头）。

import type { DepthUpdate } from '@katanaview/market/wire/datafeed'
import type { SealQuote } from '@katanaview/market/wire/cn/seals'
import type { ServedStatusListener } from '@katanaview/market/wire/source'
import { marketHours } from './periods.ts'
import { parseRef, tencentSymbol } from './symbols.ts'
import type { QuoteSources } from './quote-sources.ts'
import { QUOTE_BATCH, type TencentDepth } from './tencent.ts'

const BEIJING = 8 * 3_600_000

/** 腾讯的行情时间（北京时间 YYYYMMDDHHMMSS）→ 毫秒 epoch。 */
export const stampTime = (stamp: string): number =>
  Date.UTC(
    Number(stamp.slice(0, 4)),
    Number(stamp.slice(4, 6)) - 1,
    Number(stamp.slice(6, 8)),
    Number(stamp.slice(8, 10)),
    Number(stamp.slice(10, 12)),
    Number(stamp.slice(12, 14)),
  ) - BEIJING

export const sealQuoteOf = (depth: TencentDepth): SealQuote => ({
  time: stampTime(depth.stamp),
  last: depth.last,
  prevClose: depth.prevClose,
  halted: depth.halted,
  bids: depth.bids,
  asks: depth.asks,
})

export type DepthOptions = {
  tencent: Pick<QuoteSources, 'depth'>
  now?: () => number
  liveMs?: number
  idleMs?: number
  log?: (message: string, error?: unknown) => void
}

const same = (a: DepthUpdate, b: DepthUpdate) => JSON.stringify([a.bids, a.asks]) === JSON.stringify([b.bids, b.asks])

export function createDepth(options: DepthOptions) {
  /** 一批 ref → 五档快照；不认识的代码、上游没给的没有条目。分批串行，一批失败整个抛出（调用方记原因）。 */
  async function batch(refs: readonly string[], signal?: AbortSignal): Promise<Map<string, SealQuote>> {
    const wanted = refs.flatMap((ref) => {
      const symbol = parseRef(ref)
      return symbol ? [[ref, symbol] as const] : []
    })
    const out = new Map<string, SealQuote>()
    for (let index = 0; index < wanted.length; index += QUOTE_BATCH) {
      const slice = wanted.slice(index, index + QUOTE_BATCH)
      const found = await options.tencent.depth(
        slice.map(([, symbol]) => symbol),
        signal,
      )
      for (const [ref, symbol] of slice) {
        const depth = found.get(tencentSymbol(symbol))
        if (depth) out.set(ref, sealQuoteOf(depth))
      }
    }
    return out
  }

  return { batch, subscribe: pollDepth(options, batch) }
}

export function pollDepth(
  options: Omit<DepthOptions, 'tencent'>,
  batch: (refs: readonly string[], signal: AbortSignal) => Promise<ReadonlyMap<string, SealQuote>>,
) {
  const now = options.now ?? Date.now
  const liveMs = options.liveMs ?? 5_000
  const idleMs = options.idleMs ?? 300_000
  return function subscribe(
    request: { symbol: string },
    onDepth: (update: DepthUpdate) => void,
    onStatus?: ServedStatusListener,
  ): () => void {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let last: DepthUpdate | null = null
    // null 是还没有过结果：第一轮就取不到也要报一次断开。
    let live: boolean | null = null
    const controller = new AbortController()
    async function round() {
      try {
        const quote = (await batch([request.symbol], controller.signal)).get(request.symbol)
        if (stopped) return
        // 上游回了但没有这只，也是没取到：不能报恢复。
        if (!quote) throw new Error('腾讯没回这只的五档')
        const update: DepthUpdate = {
          time: quote.time,
          snapshot: true,
          bids: quote.bids.map((level) => ({ price: level.price, amount: level.qty })),
          asks: quote.asks.map((level) => ({ price: level.price, amount: level.qty })),
        }
        if (!last || !same(last, update)) onDepth(update)
        last = update
        if (!live) {
          live = true
          onStatus?.(true)
        }
      } catch (error) {
        if (stopped) return
        options.log?.('A 股五档这一轮没取到', error)
        if (live !== false) {
          live = false
          onStatus?.(false, error instanceof Error ? error.message : String(error))
        }
      }
      if (!stopped) timer = setTimeout(() => void round(), marketHours(now()) ? liveMs : idleMs)
    }
    void round()
    return () => {
      stopped = true
      clearTimeout(timer)
      controller.abort()
    }
  }
}
