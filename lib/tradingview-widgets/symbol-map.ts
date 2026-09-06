// 内部交易品种 → TradingView 交易所限定品种代码的映射（CERE-357）。
// 铁律：查不到就返回 null，绝不猜测兜底选错标的（见 CONTEXT.md「品种代码」与本片任务书）。

import type { Quote } from '@/lib/market-data'
import type { TvSymbolMapping } from './types'

/** 内部 Quote.market → TradingView 交易所前缀；不在表里的 market 视为未覆盖。 */
const EXCHANGE_MAP: Record<string, string> = {
  NASDAQ: 'NASDAQ',
  NYSE: 'NYSE',
  HKEX: 'HKEX',
  SSE: 'SSE',
  SZSE: 'SZSE',
}

/** 部分交易所的内部代码带 ".XX" 后缀，映射前需要剥离；未列出的交易所代码本身即 TV ticker。 */
const SUFFIX_STRIP: Partial<Record<string, RegExp>> = {
  HKEX: /\.HK$/i,
  SSE: /\.SS$/i,
  SZSE: /\.SZ$/i,
}

/**
 * 加密永续（PERP）没有单一权威交易所口径；TradingView 的公开 widget 覆盖以现货交易对为主。
 * 这里选用文档明确列有覆盖的 Binance 现货交易对作为 best-effort 参考视图——
 * 不代表该品种在本终端的权威交易所，也不是任何执行价格来源，调用方必须展示 assumedVenue 提示。
 */
const CRYPTO_PERP_VENUE = 'BINANCE'

export function mapQuoteToTvSymbol(quote: Pick<Quote, 'symbol' | 'market'>): TvSymbolMapping | null {
  const { symbol, market } = quote

  if (market === 'PERP') {
    if (!/-USDT$/i.test(symbol)) return null // 非 USDT 计价永续，未覆盖组合，不猜测
    const base = symbol.replace(/-USDT$/i, '')
    if (base === '') return null
    return { tvSymbol: `${CRYPTO_PERP_VENUE}:${base}USDT`, assumedVenue: true }
  }

  const exchange = EXCHANGE_MAP[market]
  if (!exchange) return null // 例如 BSE（北交所）——TradingView 无该交易所覆盖，绝不静默选错标的

  const stripPattern = SUFFIX_STRIP[exchange]
  const code = stripPattern ? symbol.replace(stripPattern, '') : symbol
  if (code === '') return null

  return { tvSymbol: `${exchange}:${code}` }
}
