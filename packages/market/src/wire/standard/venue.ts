// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'

// 场所代码与品种 id（决策记录 0044）。
// - 品种 id 是「代码.场所」，照 NautilusTrader 的 InstrumentId（`SYMBOL.VENUE`，nautilustrader.io 概念文档 Instruments，2026-11-06 读）：
//   600519.XSHG、BTC-USDT-SWAP.OKX。场所取最后一个点之后的部分，所以代码里可以有点（BRK.B.XNYS）。
// - 场所用 ISO 10383 的 MIC（4 个字母）；加密交易所没有 MIC，用交易所英文名大写（BINANCE、OKX），也照 NautilusTrader。
// - 代码用场所自己的原始代码；同一场所里现货与永续共用一个代码时（币安）永续加 `-PERP` 后缀（NautilusTrader 的写法）。
//   代码更名、退市、代码变更的映射（照 LEAN 的 map files）在品种主表（instrument-master.ts，决策记录 0047），这里只定 id 的形状。

/** 场所代码：大写字母开头，大写字母与数字，3 到 16 位（MIC 是 4 位，BINANCE 是 7 位）。 */
export const venueCodeSchema = z.string().regex(/^[A-Z][A-Z0-9]{2,15}$/)

/** 品种 id 的形状：任意非空白字符的代码，一个点，场所代码。 */
export const instrumentIdSchema = z
  .string()
  .max(96)
  .regex(/^\S+\.[A-Z][A-Z0-9]{2,15}$/)

export type InstrumentId = string

export function formatInstrumentId(symbol: string, venue: string): InstrumentId {
  return instrumentIdSchema.parse(`${symbol}.${venue}`)
}

/** 拆成代码与场所；形状不对返回 null。 */
export function parseInstrumentId(id: string): { symbol: string; venue: string } | null {
  if (!instrumentIdSchema.safeParse(id).success) return null
  const dot = id.lastIndexOf('.')
  return { symbol: id.slice(0, dot), venue: id.slice(dot + 1) }
}

/**
 * 已登记的场所（数据接口标准里数据源可以声明、记录可以带的）。品种目录（catalog.ts）的交易所 id 就是这里的场所代码，交易规则与交易日历（rules.ts）也按它查。
 * - XSHG、XSHE：ISO 10383 的上交所、深交所（众所周知的 MIC）。
 * - BJSE：北交所。2026-11-06 读 tradinghours.com/mic/s/bjse（第三方镜像，写的是 BJSE、OPERATING MIC、ACTIVE、BEIJING STOCK EXCHANGE）；
 *   ISO 官方 CSV（iso20022.org）在这个环境读不到，所以这条标「待核对」。
 * - BINANCE、OKX：加密交易所，不是 MIC。
 * - XNAS、XNYS、ARCX、XASE、BATS：美股的上市场所（Alpaca 的 assets 接口的 exchange 字段 NASDAQ、NYSE、ARCA、AMEX、BATS 对应它们，#1995）。
 *   MIC 是凭记忆写的（XNAS 纳斯达克、XNYS 纽交所、ARCX NYSE Arca、XASE NYSE American、BATS Cboe BZX），ISO 官方表这个环境读不到，所以全部标「待核对」；
 *   Alpaca 的行情是各场所合并的（SIP）或 IEX 一家的，成交发生在哪个场所不是品种 id 的一部分：品种 id 里的场所是「上市场所」。
 * - SIM：模拟市场，只给开发与测试（决策记录 0009），正式构建里没有。
 */
export const VENUES = [
  { code: 'XSHG', kind: 'exchange', name: 'Shanghai Stock Exchange', verified: true },
  { code: 'XSHE', kind: 'exchange', name: 'Shenzhen Stock Exchange', verified: true },
  { code: 'BJSE', kind: 'exchange', name: 'Beijing Stock Exchange', verified: false },
  { code: 'BINANCE', kind: 'crypto', name: 'Binance', verified: true },
  { code: 'OKX', kind: 'crypto', name: 'OKX', verified: true },
  { code: 'XNAS', kind: 'exchange', name: 'Nasdaq', verified: false },
  { code: 'XNYS', kind: 'exchange', name: 'New York Stock Exchange', verified: false },
  { code: 'ARCX', kind: 'exchange', name: 'NYSE Arca', verified: false },
  { code: 'XASE', kind: 'exchange', name: 'NYSE American', verified: false },
  { code: 'BATS', kind: 'exchange', name: 'Cboe BZX Exchange', verified: false },
  { code: 'SIM', kind: 'simulated', name: 'Simulated market', verified: true },
] as const

export type KnownVenue = (typeof VENUES)[number]['code']

/** 场所代码在登记表里吗（品种 id 的场所部分要过这一关，一致性套件的 instrument-id 不变量）。 */
export const isKnownVenue = (code: string): code is KnownVenue => VENUES.some((venue) => venue.code === code)
