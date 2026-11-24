// SPDX-License-Identifier: AGPL-3.0-only
// 逐笔成交：用币安的归集成交（aggTrade：同一张主动单、同一价位的成交合成一条），不用 trade（每笔对手方各一条，量大一个量级且权重更高）。
// 历史：REST aggTrades。不带 fromId / startTime 时返回最近的；往左翻页用 fromId（归集成交的 id 在一个品种里是连续的，从 firstId − 1000 取 1000 条
// 正好是前一页），比用 endTime 稳（同一毫秒的成交会被 endTime 切开）。
// 实时：订 <品种>@aggTrade。重连后按 id 补：从最后一条的 id + 1 起 REST 取到追平，补的时候新来的先排着，按 id 去重，不重不漏。
// 方向：m 是「买方是做市方」，也就是主动方是卖：m=true → 'sell'，m=false → 'buy'。
// 成交前后的买一卖一（Trade.before / after）：归集成交里没有。实时逐笔会同时订 bookTicker 拼出来（top-of-book.ts，配对规则与精度写在那里）；
// REST 取来的历史笔和重连补来的笔不带（没有那一刻的买一卖一，不猜，面板里依赖它的列显示为空）。

import type { Trade, TradesRequest } from '@katanaview/market/datafeed'
import type { Message } from '@katanaview/market/wire/message'
import type { ServedStatusListener } from '@katanaview/market/wire/source'
import { PAGE_MAX, REST_PATHS, weights } from './endpoints.ts'
import type { Market } from './market.ts'
import { BinanceError, withRetry } from './rest.ts'
import { streamName } from './streams.ts'
import { createPairing, quoteFromRaw } from './top-of-book.ts'
import type { StreamListener } from './stream-hub.ts'
import { parseRef, type BinanceProduct } from './symbols.ts'

/** 数据源报给前端的状态文字（trades.ts 在国际化门禁的待搬清单里，强平等新文件从这里取，新文件里不写中文字面量）。 */
export const feedText = {
  notBinance(ref: string): Message {
    return /*i18n*/ { id: 'service.binance.notBinance', message: '不是币安的品种：{ref}', values: { ref } }
  },
  unknown(ref: string): Message {
    return /*i18n*/ { id: 'service.binance.unknownSymbol', message: '币安没有这个品种：{ref}', values: { ref } }
  },
  noSpotLiquidations: /*i18n*/ {
    id: 'service.binance.noSpotLiquidations',
    message: '币安现货没有强平，只有 U 本位永续有',
  },
  /** 订阅的目标认不得时没有更具体的话可说。 */
  unsupportedSubscription: /*i18n*/ {
    id: 'service.binance.unsupportedSubscription',
    message: '币安不支持这个订阅',
  },
  /** 补数失败而 Error 里没有说明。 */
  unknownCause: /*i18n*/ { id: 'service.binance.unknownCause', message: '原因不明' },
}

/** 一次 getTrades 最多翻多少页（60 页 = 6 万笔）。 */
export const MAX_TRADE_PAGES = 60

type Raw = { a?: unknown; p?: unknown; q?: unknown; T?: unknown; m?: unknown }

const num = (value: unknown): number => (typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN)

/** REST 与流共用的字段名（a 归集 id、p 价、q 量、T 时间、m 买方是否做市方）。id 保留数字，去重与补页要比大小。 */
export function tradeFromRaw(raw: unknown): (Trade & { seq: number }) | null {
  const item = raw as Raw | null
  if (!item || typeof item !== 'object') return null
  const seq = num(item.a)
  const price = num(item.p)
  const amount = num(item.q)
  const time = num(item.T)
  if (![seq, price, amount, time].every(Number.isFinite) || typeof item.m !== 'boolean') return null
  return { id: String(seq), seq, time, price, amount, side: item.m ? 'sell' : 'buy' }
}

const plain = ({ seq: _seq, ...trade }: Trade & { seq: number }): Trade => trade

export type TradesDeps = {
  markets: Record<BinanceProduct, Market>
  known(ref: string): Promise<boolean>
  retryMs: number
  log?: (message: string, error?: unknown) => void
}

export function createTrades(deps: TradesDeps) {
  const target = (ref: string) => {
    const parsed = parseRef(ref)
    if (!parsed) throw new Error(`不是币安的品种：${ref}`)
    return parsed
  }

  async function fetchPage(
    at: { product: BinanceProduct; symbol: string },
    window: { fromId?: number; startTime?: number; endTime?: number; limit: number },
    signal?: AbortSignal,
  ): Promise<(Trade & { seq: number })[]> {
    const body = await deps.markets[at.product].rest.get(
      REST_PATHS[at.product].aggTrades,
      { symbol: at.symbol, ...window },
      weights.aggTrades(at.product),
      signal,
    )
    if (!Array.isArray(body)) throw new BinanceError('format', '币安的归集成交不是数组')
    return body.flatMap((row) => tradeFromRaw(row) ?? [])
  }

  return {
    async getTrades({ symbol, start, end, limit, signal }: TradesRequest): Promise<Trade[]> {
      signal.throwIfAborted()
      const at = target(symbol)
      if (!(limit > 0)) return []
      const pages: (Trade & { seq: number })[][] = []
      let total = 0
      // 第一页：最近的（或不晚于 end 的最近的）。
      let rows = await fetchPage(
        at,
        { ...(end === undefined ? {} : { endTime: end }), limit: Math.min(PAGE_MAX, limit) },
        signal,
      )
      for (let page = 0; ; page += 1) {
        if (rows.length === 0) break
        const kept = start === undefined ? rows : rows.filter((trade) => trade.time >= start)
        pages.unshift(kept)
        total += kept.length
        const firstId = rows[0].seq
        if (kept.length < rows.length || total >= limit || firstId <= 0 || page + 1 >= MAX_TRADE_PAGES) break
        // 再往左一页：id 紧挨着这一页之前的 1000 条。
        const fromId = Math.max(0, firstId - PAGE_MAX)
        const older = await fetchPage(at, { fromId, limit: Math.min(PAGE_MAX, firstId - fromId) }, signal)
        rows = older.filter((trade) => trade.seq < firstId)
      }
      const all = pages.flat()
      return (all.length > limit ? all.slice(all.length - limit) : all).map(plain)
    },

    subscribeTrades(
      request: { symbol: string },
      onTrades: (trades: Trade[]) => void,
      onStatus?: ServedStatusListener,
    ): () => void {
      let at: { product: BinanceProduct; symbol: string }
      try {
        at = target(request.symbol)
      } catch (error) {
        onStatus?.(false, error instanceof Error ? error.message : feedText.unsupportedSubscription)
        return () => {}
      }
      const abort = new AbortController()
      let closed = false
      let lastSeq = -1
      const startedAt = Date.now()
      let backfilling = false
      let again = false
      let queue: (Trade & { seq: number })[] = []

      const pairing = createPairing<Trade & { seq: number }>({
        perp: at.product === 'perp',
        emit: (batch) => !closed && onTrades(batch.map(plain)),
      })
      /** paired：实时流直接来的笔拼买一卖一；补来的和补的时候排着的不拼（到达顺序已经对不上盘口，不猜）。 */
      const emit = (batch: (Trade & { seq: number })[], paired = false) => {
        if (closed) return
        const fresh = batch.filter((trade) => trade.seq > lastSeq)
        if (fresh.length === 0) return
        lastSeq = fresh[fresh.length - 1].seq
        if (paired) for (const trade of fresh) pairing.trade(trade)
        else onTrades(fresh.map(plain))
      }

      async function backfill() {
        if (backfilling) {
          again = true
          return
        }
        backfilling = true
        try {
          do {
            again = false
            for (;;) {
              // 订阅以后还一笔没收到过就断了：没有 id 可接，从订阅那一刻的时间起取。
              const window = lastSeq >= 0 ? { fromId: lastSeq + 1 } : { startTime: startedAt }
              const rows = await withRetry(() => fetchPage(at, { ...window, limit: PAGE_MAX }, abort.signal), {
                attempts: 3,
                backoffMs: deps.retryMs,
                signal: abort.signal,
              })
              emit(rows)
              if (rows.length < PAGE_MAX) break
            }
          } while (again && !closed)
        } catch (error) {
          if (!closed) {
            deps.log?.('补逐笔失败', error)
            onStatus?.(
              true,
              /*i18n*/ {
                id: 'service.binance.tradesBackfillFailed',
                message: '重连后补逐笔失败：{reason}（中间可能缺几笔）',
                values: { reason: error instanceof Error ? error.message : feedText.unknownCause },
              },
            )
          }
        } finally {
          backfilling = false
          const waiting = queue
          queue = []
          emit(waiting)
        }
      }

      const listener: StreamListener = {
        message(data) {
          if ((data as { e?: unknown } | null)?.e !== 'aggTrade') return
          const trade = tradeFromRaw(data)
          if (!trade) return
          if (backfilling) queue.push(trade)
          else emit([trade], true)
        },
        up(reconnected) {
          onStatus?.(true)
          if (reconnected) void backfill()
        },
        down(reason) {
          onStatus?.(false, reason)
        },
      }
      const stop = deps.markets[at.product].stream('market').subscribe(streamName.aggTrade(at.symbol), listener)
      // 买一卖一：永续在 /public，现货在同一条连接里。这条流出问题只是成交不带买一卖一，不影响逐笔本身。
      const stopBook = deps.markets[at.product].stream('public').subscribe(streamName.bookTicker(at.symbol), {
        message(data) {
          const found = quoteFromRaw(data)
          if (found) pairing.quote(found.quote, found.time)
        },
        up: () => pairing.book(true),
        down: () => pairing.book(false),
      })
      void deps.known(request.symbol).then(
        (found) => {
          if (!found && !closed) onStatus?.(false, feedText.unknown(request.symbol))
        },
        () => {},
      )
      return () => {
        closed = true
        abort.abort()
        pairing.close()
        stopBook()
        stop()
      }
    },
  }
}
