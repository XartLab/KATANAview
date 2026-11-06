// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'

// 场所代码与品种 id（决策记录 0044）。
// - 品种 id 是「代码.场所」，照 NautilusTrader 的 InstrumentId（`SYMBOL.VENUE`，nautilustrader.io 概念文档 Instruments，2026-11-06 读）：
//   600519.XSHG、BTC-USDT-SWAP.OKX。场所取最后一个点之后的部分，所以代码里可以有点（BRK.B.XNYS）。
// - 场所用 ISO 10383 的 MIC（4 个字母）；加密交易所没有 MIC，用交易所英文名大写（BINANCE、OKX），也照 NautilusTrader。
// - 代码用场所自己的原始代码；同一场所里现货与永续共用一个代码时（币安）永续加 `-PERP` 后缀（NautilusTrader 的写法）。
//   代码更名、退市、代码变更的映射（照 LEAN 的 map files）由「品种主表与代码映射」那一票定，这里只定 id 的形状。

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
 * 已登记的场所。legacyId 是现在品种目录（catalog.ts）里的交易所编号；A 股三所的 MIC 与交易日历、交易时段规则（rules.ts）对得上。
 * - XSHG、XSHE：ISO 10383 的上交所、深交所（众所周知的 MIC）。
 * - BJSE：北交所。2026-11-06 读 tradinghours.com/mic/s/bjse（第三方镜像，写的是 BJSE、OPERATING MIC、ACTIVE、BEIJING STOCK EXCHANGE）；
 *   ISO 官方 CSV（iso20022.org）在这个环境读不到，所以这条标「待核对」。
 * - BINANCE、OKX：加密交易所，不是 MIC。
 * - SIM：模拟市场，只给开发与测试（决策记录 0009），正式构建里没有。
 */
export const VENUES = [
  { code: 'XSHG', legacyId: 'sse', kind: 'exchange', name: 'Shanghai Stock Exchange', verified: true },
  { code: 'XSHE', legacyId: 'szse', kind: 'exchange', name: 'Shenzhen Stock Exchange', verified: true },
  { code: 'BJSE', legacyId: 'bse', kind: 'exchange', name: 'Beijing Stock Exchange', verified: false },
  { code: 'BINANCE', legacyId: 'binance', kind: 'crypto', name: 'Binance', verified: true },
  { code: 'OKX', legacyId: 'okx', kind: 'crypto', name: 'OKX', verified: true },
  { code: 'SIM', legacyId: 'sim', kind: 'simulated', name: 'Simulated market', verified: true },
] as const

export type KnownVenue = (typeof VENUES)[number]['code']

/** 现在品种目录里的交易所编号换成场所代码；没登记的是 undefined。 */
export function venueCodeOfLegacy(legacyId: string): KnownVenue | undefined {
  return VENUES.find((venue) => venue.legacyId === legacyId)?.code
}

/** 场所代码换回现在品种目录里的交易所编号（交易规则、交易日历按它查）；没登记的是 undefined。 */
export function legacyIdOfVenue(code: string): string | undefined {
  return VENUES.find((venue) => venue.code === code)?.legacyId
}
