// SPDX-License-Identifier: AGPL-3.0-only
import { emptyFilter } from '@katanaview/market/catalog'
import { parseSymbolQuery } from '@katanaview/market/query'
import { searchInstruments, type Instrument, type Quote24h } from '@katanaview/market/instruments'

// 连上第一个数据源时，自选还是空的就拿它自己列出的「主要品种」填上，免得首屏右边一列空着。
// 品种来自数据源自己的品种目录，不是样本（决策记录 0009）。
// 参照：TradingView 的 Charting Library 用 `watchlist_settings.default_symbols` 给默认自选预置品种（官方例子是 3 个），
// 2026-10-17 读自 tradingview.com/charting-library-docs 的 Watch List 页；TradingView 网站新账号、OpenMarket 默认自选里放了
// 什么，页面读不到，待核对。OpenMarket 的品种搜索空查询时按成交额排序，这里同一个排序拿前几个，不另立「主要」的口径。

/** 填几个：右列自选格里不滚动能看全的量级；多了是在替用户挑，少了不像一张自选。 */
export const MAIN_INSTRUMENT_COUNT = 8

/** 目录里成交额最大的几个标的（每个标的只取成交额最大的那个合约，BTC 现货与永续不重复放），返回品种引用。 */
export function mainInstruments(
  instruments: readonly Instrument[],
  quotes: ReadonlyMap<string, Quote24h>,
  count = MAIN_INSTRUMENT_COUNT,
): string[] {
  // 指数成交额是成分股合计，直接和个股排名会挤掉整个股票列表。纯指数源仍能填充自选。
  const rank = (items: Instrument[], limit: number) =>
    searchInstruments(items, quotes, parseSymbolQuery(''), emptyFilter(), limit).flatMap((row) =>
      row.instruments[0] ? [row.instruments[0].instrument.ref] : [],
    )
  const symbols = rank(
    instruments.filter((item) => item.category !== 'indices'),
    count,
  )
  return symbols.length >= count
    ? symbols
    : [
        ...symbols,
        ...rank(
          instruments.filter((item) => item.category === 'indices'),
          count - symbols.length,
        ),
      ]
}
