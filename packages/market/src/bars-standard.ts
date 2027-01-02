// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart/datafeed'
import {
  OHLCV_INTERVAL_NS,
  RTYPE,
  fromFixed,
  msToNs,
  nsToMs,
  type OhlcvSchemaName,
  type RecordOf,
} from './wire/standard/index.ts'

// 现有连接器的 K 线（图表包的 Bar，毫秒、浮点数）与数据接口标准 v1 的 ohlcv-* 记录（纳秒、1e-9 定点整数）之间的转换层（决策记录 0044、0045）。
// 现有连接器与 Datafeed 不动，本地仓库（packages/service/src/warehouse）只认标准记录，所以仓库的入口出口都过这里。
// 数值按标准精度 1e-9 显式取整（规则见 fixedOf）；装不进标准的 K 线（不是有限数、带标准没有的字段、时间没对齐周期、成交量为负）
// 抛 NotRepresentableError，调用方当「仓库装不下」处理。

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

const BAR_FIELDS = new Set(['time', 'open', 'high', 'low', 'close', 'volume', 'buyVolume'])
// 不是行情数据的字段，标准记录里不存、也不算装不下：confirmed 是数据源的定稿标记，仓库按时间分定稿段和未定稿段。
const TRANSIENT_BAR_FIELDS = new Set(['confirmed'])

export type ConvertOptions = {
  /** 某个字段的十进制写法比 1e-9 还细、被取整时调用（体检用它报告取整了几根）。 */
  onRounded?: (field: string, value: number) => void
}

/**
 * 浮点数按 1e-9 取整成定点整数（标准的精度就是 1e-9，比它更细的位不属于标准，决策记录 0044、0046）。
 * 取整规则：四舍六入五成双（银行家舍入），对十进制写法做：先取这个数最短的十进制表示（toExponential() 不给位数就是最短的、
 * 且读回来是同一个数的那一个，上游给十进制字符串（如 OKX）、连接器解析成 number 的，这就是上游原来的写法），再在第 9 位小数处取整。
 * 不用 toFixed(9)：它拿二进制的精确展开半入，0.1 + 0.2 之外，恰好落在中间的数（如 1/1024）会向上偏。
 * 也不再要求「换成定点再换回浮点要是同一个数」：number 在 2^53 ≈ 9.007e15 以上装不下整数，大于 9,007,199 的 9 位小数的数
 * 换回浮点会丢低位，那是 number 的限制，不是数据比标准细；标准记录本身是精确的整数。
 */
function fixedOf(name: string, value: number, options: ConvertOptions): bigint {
  if (!Number.isFinite(value) || Math.abs(value) >= 1e21)
    throw new NotRepresentableError(`${name} 不是定点装得下的有限数：${value}`)
  const [mantissa, exponent] = value.toExponential().split('e')
  const negative = mantissa.startsWith('-')
  const digits = mantissa.replace('-', '').replace('.', '')
  // 值 = digits × 10^(exp - (位数 - 1))；乘上 1e9 之后的小数点位置在 shift
  const shift = Number(exponent) - (digits.length - 1) + 9
  let magnitude = BigInt(digits)
  if (shift >= 0) magnitude *= 10n ** BigInt(shift)
  else {
    const divisor = 10n ** BigInt(-shift)
    const quotient = magnitude / divisor
    const twice = (magnitude % divisor) * 2n
    magnitude = twice > divisor || (twice === divisor && quotient % 2n === 1n) ? quotient + 1n : quotient
    if (twice > 0n) options.onRounded?.(name, value)
  }
  return negative ? -magnitude : magnitude
}

/** 一根 K 线换成标准记录。 */
export function barToOhlcv(
  schema: OhlcvSchemaName,
  instrument: string,
  bar: Bar,
  options: ConvertOptions = {},
): RecordOf<OhlcvSchemaName> {
  for (const [key, value] of Object.entries(bar))
    if (value !== undefined && !BAR_FIELDS.has(key) && !TRANSIENT_BAR_FIELDS.has(key))
      throw new NotRepresentableError(`标准 ohlcv 没有 ${key} 这一项`)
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
