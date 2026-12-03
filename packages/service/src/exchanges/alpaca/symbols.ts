// SPDX-License-Identifier: AGPL-3.0-only
// Alpaca 的品种：交易所代码与我们的 ref（品种 id「代码.场所」，决策记录 0044）互转，assets 接口的一行换成品种目录的一项（Instrument）。
// 场所是上市场所的 MIC：Alpaca 的 exchange 字段 NASDAQ、NYSE、ARCA（也写 NYSEARCA）、AMEX、BATS 分别对应 XNAS、XNYS、ARCX、XASE、BATS；
// OTC 与 TXSE 这一版不收（行情是 IEX 或 SIP，OTC 的报价另有来源，TXSE 在 Alpaca 文档里的写法这次没核对）。
// 成交发生在哪个场所不是 id 的一部分：同一只股票全国只有一个 id。

import { formatSymbolRef } from '@katanaview/market/catalog'
import { type Instrument } from '@katanaview/market/instruments'

export const VENUE_OF_EXCHANGE: Readonly<Record<string, string>> = {
  NASDAQ: 'XNAS',
  NYSE: 'XNYS',
  ARCA: 'ARCX',
  NYSEARCA: 'ARCX',
  AMEX: 'XASE',
  BATS: 'BATS',
}
export const ALPACA_VENUES: readonly string[] = ['XNAS', 'XNYS', 'ARCX', 'XASE', 'BATS']

/** 交易所代码：大写字母开头，大写字母、数字，类别股用点或短横线（BRK.B、BF-B）；拼进请求地址与订阅之前先过这一关。 */
const SYMBOL = /^[A-Z][A-Z0-9]{0,9}([.-][A-Z0-9]{1,3})?$/

export const refOf = (symbol: string, venue: string): string => formatSymbolRef(symbol, venue)

/** ref 拆回交易所代码；场所不是 Alpaca 供的、代码不合法返回 null。 */
export function parseRef(ref: string): { symbol: string; venue: string } | null {
  const dot = ref.lastIndexOf('.')
  if (dot <= 0) return null
  const venue = ref.slice(dot + 1)
  const symbol = ref.slice(0, dot)
  return ALPACA_VENUES.includes(venue) && SYMBOL.test(symbol) ? { symbol, venue } : null
}

export type RawAsset = {
  symbol?: unknown
  name?: unknown
  class?: unknown
  exchange?: unknown
  status?: unknown
  tradable?: unknown
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/**
 * 一行 assets 换成品种；不是美股、不能交易、没在交易、交易所不认识的返回 null（目录只放现在能交易的）。
 * 最小价位：美股 1 美元以上的股票报价单位 1 美分，低于 1 美元的 0.0001（SEC Reg NMS Rule 612，凭记忆写，原文没读，待核对）。
 * assets 没给价位，Instrument 的 precision 与 tickSize 又是每个品种一个固定值，所以宁可统一取 4 位 / 0.0001：任何价都不会被截断，
 * 代价是 1 美元以上的股票价格多显示两位 0（决策 0051 记了；要按价位分档得先让 Instrument 能随价变，另开票）。
 */
export function toInstrument(raw: RawAsset): Instrument | null {
  const symbol = text(raw.symbol)
  const exchange = text(raw.exchange)
  if (!symbol || !exchange || raw.class !== 'us_equity' || raw.tradable !== true || raw.status !== 'active') return null
  const venue = VENUE_OF_EXCHANGE[exchange]
  if (!venue || !SYMBOL.test(symbol)) return null
  const name = text(raw.name)
  return {
    ref: refOf(symbol, venue),
    code: symbol,
    symbol,
    venue,
    category: 'stocks',
    product: 'spot',
    base: symbol,
    quote: 'USD',
    precision: 4,
    tickSize: 0.0001,
    ...(name ? { name } : {}),
  }
}
