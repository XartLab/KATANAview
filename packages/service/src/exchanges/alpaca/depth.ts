// SPDX-License-Identifier: AGPL-3.0-only
// 盘口：Alpaca 的股票流只有买一卖一（quotes 频道，各场所合并的最优价，或 IEX 一家的），没有深度（L2 不做，PR 正文写明，Databento MBP-10 是候选）。
// 报价先换成标准的 mbp-1 记录（records.ts），再换成一档的盘口更新：每条都是整本（snapshot），买卖各一档，没有这一边的报价（0）就是空的一侧。
// 界面上盘口梯会只有一行买、一行卖；能力声明的说明里写明「只有买一卖一」。重连后不补（报价是状态，不是事件，下一条就是新的现状）。

import { feedText } from './feed-text.ts'
import { fromFixed, nsToMs, UNDEF_PRICE } from '@katanaview/market/wire/standard/fixed'
import { type RecordOf } from '@katanaview/market/wire/standard/records'
import { type ServedStatusListener } from '@katanaview/market/wire/source'
import type { DepthUpdate } from '@katanaview/market/datafeed'
import { subscribeLive } from './live.ts'
import { quoteRecord } from './records.ts'
import type { StreamHub } from './stream.ts'
import { parseRef } from './symbols.ts'

export function depthOf(record: RecordOf<'mbp-1'>): DepthUpdate {
  const [level] = record.levels
  return {
    time: nsToMs(record.hd.ts_event),
    snapshot: true,
    bids: level.bid_px === UNDEF_PRICE ? [] : [{ price: fromFixed(level.bid_px), amount: fromFixed(level.bid_sz) }],
    asks: level.ask_px === UNDEF_PRICE ? [] : [{ price: fromFixed(level.ask_px), amount: fromFixed(level.ask_sz) }],
  }
}

export function createDepth(deps: { hub: StreamHub }) {
  return {
    subscribeDepth(
      request: { symbol: string },
      onDepth: (update: DepthUpdate) => void,
      onStatus?: ServedStatusListener,
    ): () => void {
      const parsed = parseRef(request.symbol)
      if (!parsed) {
        onStatus?.(false, feedText.notAlpaca(request.symbol))
        return () => {}
      }
      return subscribeLive<RecordOf<'mbp-1'>>({
        hub: deps.hub,
        channel: 'quotes',
        symbol: parsed.symbol,
        parse: (message, receivedAt) => quoteRecord(message, request.symbol, { recv: BigInt(receivedAt) * 1_000_000n }),
        backfill: async () => [],
        push: (records) => onDepth(depthOf(records[records.length - 1])),
        onStatus,
      })
    },
  }
}
