// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart/datafeed'
import {
  OHLCV_INTERVAL_NS,
  VENUES,
  RTYPE,
  fromFixed,
  msToNs,
  nsToMs,
  toFixed,
  venueCodeOfLegacy,
  type OhlcvSchemaName,
  type RecordOf,
} from './wire/standard/index.ts'

// 现有连接器的 K 线（图表包的 Bar，毫秒、浮点数）与数据接口标准 v1 的 ohlcv-* 记录（纳秒、1e-9 定点整数）之间的转换层（决策记录 0044、0045）。
// 现有连接器与 Datafeed 不动，本地仓库（packages/service/src/warehouse）只认标准记录，所以仓库的入口出口都过这里。
// 转换必须无损：换过去再换回来要逐位相等，做不到的 K 线（价格比 1e-9 还细、带标准没有的字段、时间没对齐周期）抛 NotRepresentableError，
// 调用方当「仓库装不下」处理，不截断、不凑整。

export class NotRepresentableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotRepresentableError'
  }
}

/** 现有 K 线周期编号对应的标准 schema（只有这四个周期是标准的，别的周期仓库不存）。 */
const SCHEMA_OF_INTERVAL: Readonly<Record<string, OhlcvSchemaName>> = {
  S1: 'ohlcv-1s',
  M1: 'ohlcv-1m',
  H1: 'ohlcv-1h',
  D: 'ohlcv-1d',
}
const INTERVAL_OF_SCHEMA: Readonly<Record<OhlcvSchemaName, string>> = {
  'ohlcv-1s': 'S1',
  'ohlcv-1m': 'M1',
  'ohlcv-1h': 'H1',
  'ohlcv-1d': 'D',
}

export const ohlcvSchemaOfInterval = (interval: string): OhlcvSchemaName | undefined => SCHEMA_OF_INTERVAL[interval]
export const intervalOfOhlcvSchema = (schema: OhlcvSchemaName): string => INTERVAL_OF_SCHEMA[schema]

/**
 * 现有的品种 ref（「代码@数据源」）换成标准品种 id（「代码.场所」）：A 股 600519@sse 是 600519.XSHG；币安永续 BTCUSDT.P@binance 是
 * BTCUSDT-PERP.BINANCE（标准里永续加 -PERP，同 simInstrumentId）；OKX 的代码本身带 -SWAP，原样保留。数据源没登记场所的返回 undefined。
 */
export function instrumentIdOfRef(ref: string): string | undefined {
  const at = ref.lastIndexOf('@')
  if (at <= 0) return undefined
  const venue = venueCodeOfLegacy(ref.slice(at + 1))
  if (!venue) return undefined
  const code = ref.slice(0, at)
  return `${code.endsWith('.P') ? `${code.slice(0, -2)}-PERP` : code}.${venue}`
}

/** instrumentIdOfRef 的逆：标准品种 id 换回现有的 ref（回补要用现有连接器的 ref 去取数）。场所没登记的返回 undefined。 */
export function refOfInstrumentId(id: string): string | undefined {
  const dot = id.lastIndexOf('.')
  const legacy = VENUES.find((venue) => venue.code === id.slice(dot + 1))?.legacyId
  if (dot <= 0 || !legacy) return undefined
  const code = id.slice(0, dot)
  return `${code.endsWith('-PERP') ? `${code.slice(0, -5)}.P` : code}@${legacy}`
}

const BAR_FIELDS = new Set(['time', 'open', 'high', 'low', 'close', 'volume', 'buyVolume'])

export type ConvertOptions = {
  /**
   * 默认 exact：浮点数换成定点再换回来必须是同一个数，否则抛 NotRepresentableError（无损，仓库用它）。
   * nearest：只要是有限数就按十进制四舍五入到 1e-9，换不回同一个浮点数也收下，并通过 onRounded 报告是哪个字段；
   * 给体检命令用（决策记录 0046）：它要核对的是数据本身符不符合标准，不是仓库能不能无损地存。
   */
  precision?: 'exact' | 'nearest'
  onRounded?: (field: string, value: number) => void
}

function fixedOf(name: string, value: number, options: ConvertOptions = {}): bigint {
  let fixed: bigint
  try {
    fixed = toFixed(value)
  } catch (error) {
    throw new NotRepresentableError(`${name} 不是定点装得下的有限数：${value}（${(error as Error).message}）`)
  }
  // 浮点数换成 9 位小数的整数再换回来要是同一个数，否则说明它比 1e-9 还细（或本身就是浮点误差的产物）
  if (fromFixed(fixed) !== value) {
    if (options.precision !== 'nearest') throw new NotRepresentableError(`${name} 比 1e-9 还细，定点装不下：${value}`)
    options.onRounded?.(name, value)
  }
  return fixed
}

/** 一根 K 线换成标准记录。 */
export function barToOhlcv(
  schema: OhlcvSchemaName,
  instrument: string,
  bar: Bar,
  options: ConvertOptions = {},
): RecordOf<OhlcvSchemaName> {
  for (const [key, value] of Object.entries(bar))
    if (value !== undefined && !BAR_FIELDS.has(key)) throw new NotRepresentableError(`标准 ohlcv 没有 ${key} 这一项`)
  const ts = msToNs(bar.time)
  if (ts % OHLCV_INTERVAL_NS[schema] !== 0n)
    throw new NotRepresentableError(`开盘时间没对齐 ${schema} 的周期：${bar.time}`)
  if (bar.volume < 0) throw new NotRepresentableError(`成交量是负的：${bar.volume}`)
  // 主动买入量是标准 ohlcv 的扩展字段 x_buy_volume（0 ≤ 买入量 ≤ 成交量，决策记录 0044）；超出这个范围的当「装不下」。
  if (bar.buyVolume !== undefined && !(bar.buyVolume >= 0 && bar.buyVolume <= bar.volume))
    throw new NotRepresentableError(`主动买入量不在 [0, 成交量] 里：${bar.buyVolume}（成交量 ${bar.volume}）`)
  return {
    hd: { rtype: RTYPE[schema], ts_event: ts, instrument },
    open: fixedOf('open', bar.open, options),
    high: fixedOf('high', bar.high, options),
    low: fixedOf('low', bar.low, options),
    close: fixedOf('close', bar.close, options),
    volume: fixedOf('volume', bar.volume, options),
    ...(bar.buyVolume === undefined ? {} : { x_buy_volume: fixedOf('buyVolume', bar.buyVolume, options) }),
  } as RecordOf<OhlcvSchemaName>
}

/** 标准记录换回 K 线。 */
export function ohlcvToBar(record: RecordOf<OhlcvSchemaName>): Bar {
  return {
    time: nsToMs(record.hd.ts_event),
    open: fromFixed(record.open),
    high: fromFixed(record.high),
    low: fromFixed(record.low),
    close: fromFixed(record.close),
    volume: fromFixed(record.volume),
    ...(record.x_buy_volume === undefined ? {} : { buyVolume: fromFixed(record.x_buy_volume) }),
  }
}
