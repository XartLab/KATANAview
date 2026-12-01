// SPDX-License-Identifier: AGPL-3.0-only
// 逐笔成交：历史（REST /v2/stocks/trades）和实时（trades 流），都先换成数据接口标准的 trades 记录（records.ts）再换成图表的 Trade。
// Alpaca 的成交不带主动方，side 一律是 unknown（图表的 Delta 一类要主动方的指标在这个源上没有数据，不拿报价去猜）。
// 历史：sort=desc 加 end 是「不晚于 end 的最近 limit 笔」；start 不给就取 2016（同 K 线）。一页最多 10000 笔。
// 成交编号：Alpaca 的 i 只在同一个交易所内唯一，所以图表上的 id 是「交易所代码:编号」（记录的 x_trade_id）。
// 重连：断开期间的成交从最后一笔的时间起补，按编号去重。SIP 没有订阅时 end 要在 15 分钟以前（同 K 线），实时流的 SIP 同理没有，IEX 不受限。

import { RTYPE, type RecordOf } from '@katanaview/market/wire/standard/records'
import { fromFixed, nsToMs } from '@katanaview/market/wire/standard/fixed'
import { type ServedStatusListener } from '@katanaview/market/wire/source'
import type { Trade, TradesRequest } from '@katanaview/market/datafeed'
import type { CredentialSource } from './credentials.ts'
import { BARS_PAGE_MAX, FIRST_TIME, MAX_BARS_PER_CALL } from './endpoints.ts'
import { subscribeLive } from './live.ts'
import { tradeRecord } from './records.ts'
import { AlpacaError, type RestClient } from './rest.ts'
import type { StreamHub } from './stream.ts'
import { parseRef } from './symbols.ts'

export type TradesDeps = { rest: RestClient; hub: StreamHub; credentials: CredentialSource }

/** 标准的成交记录 → 图表的成交。 */
export function tradeOf(record: RecordOf<'trades'>): Trade {
  return {
    id: record.x_trade_id ?? String(record.hd.ts_event),
    time: nsToMs(record.hd.ts_event),
    price: fromFixed(record.price),
    amount: fromFixed(record.size),
    side: 'unknown',
  }
}

export function createTrades(deps: TradesDeps) {
  const symbolOf = (ref: string): string => {
    const parsed = parseRef(ref)
    if (!parsed) throw new Error(`不是 Alpaca 的品种：${ref}`)
    return parsed.symbol
  }

  async function fetchTrades(
    ref: string,
    window: { start?: number; end?: number; limit: number },
    signal?: AbortSignal,
  ): Promise<RecordOf<'trades'>[]> {
    const symbol = symbolOf(ref)
    const want = Math.min(window.limit, MAX_BARS_PER_CALL)
    const found: RecordOf<'trades'>[] = []
    let token: string | undefined
    while (found.length < want) {
      const body = (await deps.rest.get(
        'data',
        '/v2/stocks/trades',
        {
          symbols: symbol,
          start: new Date(window.start ?? FIRST_TIME).toISOString(),
          ...(window.end === undefined ? {} : { end: new Date(window.end).toISOString() }),
          limit: Math.min(BARS_PAGE_MAX, want - found.length),
          sort: 'desc',
          feed: deps.credentials.current()?.feed,
          ...(token ? { page_token: token } : {}),
        },
        signal,
      )) as { trades?: Record<string, unknown[]> | null; next_page_token?: unknown }
      if (typeof body !== 'object' || body === null) throw new AlpacaError('format', 'Alpaca 的成交不是对象')
      const rows = body.trades?.[symbol] ?? []
      if (!Array.isArray(rows)) throw new AlpacaError('format', 'Alpaca 的成交里这个品种不是数组')
      for (const row of rows) {
        const record = tradeRecord(row as Record<string, unknown>, ref)
        if (record) found.push(record)
      }
      const next = typeof body.next_page_token === 'string' && body.next_page_token !== '' ? body.next_page_token : null
      if (next === null || rows.length === 0) break
      token = next
    }
    return found.slice(0, want)
  }

  return {
    /** 升序，时间在 [start, end] 里最近的最多 limit 笔。 */
    async getTrades({ symbol, start, end, limit, signal }: TradesRequest): Promise<Trade[]> {
      signal.throwIfAborted()
      if (!(limit > 0)) return []
      const records = await fetchTrades(
        symbol,
        { ...(start === undefined ? {} : { start }), ...(end === undefined ? {} : { end }), limit },
        signal,
      )
      return records
        .filter(
          (record) =>
            (start === undefined || nsToMs(record.hd.ts_event) >= start) &&
            (end === undefined || nsToMs(record.hd.ts_event) <= end),
        )
        .reverse()
        .map(tradeOf)
    },

    subscribeTrades(
      request: { symbol: string },
      onTrades: (trades: Trade[]) => void,
      onStatus?: ServedStatusListener,
    ): () => void {
      let symbol: string
      try {
        symbol = symbolOf(request.symbol)
      } catch (error) {
        onStatus?.(false, error instanceof Error ? error.message : String(error))
        return () => {}
      }
      return subscribeLive<RecordOf<'trades'>>({
        hub: deps.hub,
        channel: 'trades',
        symbol,
        parse: (message, receivedAt) => tradeRecord(message, request.symbol, { recv: BigInt(receivedAt) * 1_000_000n }),
        keyOf: (record) => record.x_trade_id ?? `${RTYPE.trades}:${record.hd.ts_event}`,
        backfill: async (last, signal) => {
          const got = await fetchTrades(
            request.symbol,
            { start: nsToMs(last.hd.ts_event), limit: MAX_BARS_PER_CALL },
            signal,
          )
          // 取满了说明缺口比一次能取的还大，desc 排序丢的是最早的一段：报错让上层说断开，不假装连续。
          if (got.length >= MAX_BARS_PER_CALL) throw new AlpacaError('api', 'gap too large to backfill')
          return got.reverse()
        },
        push: (records) => onTrades(records.map(tradeOf)),
        onStatus,
      })
    },
  }
}
