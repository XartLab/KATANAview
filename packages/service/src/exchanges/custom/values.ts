// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源 v2（#2258）：记录型 schema（决策记录 0044）要的两种精确转换，纯函数。
// - 十进制写法 → 1e-9 定点 bigint：不经 number，上游给字符串就按字符串的十进制位数算；上游给 JSON 数（已经是 number）就取它最短的十进制表示
//   （同 packages/market/src/bars-standard.ts 的 fixedOf：上游原本写的就是这个数）。第 10 位小数起四舍六入五成双（同 bars-standard.ts）。
// - 时间 → 纳秒 bigint；请求里的时间窗 → 上游的写法（毫秒、秒、微秒、纳秒、ISO 8601、日期）。
// 时间的写法清单见 config.ts 的 TIME_FORMATS；认不出的值返回 null，由调用方报 format_changed，不猜。

import { FIXED_DECIMALS } from '@katanaview/market/wire/standard/fixed'

const NS_PER_MS = 1_000_000n
const DAY_NS = 86_400_000_000_000n

/** 十进制文本 → 乘上 10^shift 之后取整（四舍六入五成双）的整数；认不出是 null。 */
export function decimalToInt(text: string, shift: number): bigint | null {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text.trim())
  if (!match) return null
  const [, sign, whole = '', fraction = '', exponent = '0'] = match
  if (whole === '' && fraction === '') return null
  const digits = BigInt(`${whole}${fraction}` || '0')
  // 值 = digits × 10^(exponent - 小数位数)；再乘 10^shift
  const power = Number(exponent) - fraction.length + shift
  if (!Number.isSafeInteger(power) || Math.abs(power) > 400) return null
  let magnitude: bigint
  if (power >= 0) magnitude = digits * 10n ** BigInt(power)
  else {
    const divisor = 10n ** BigInt(-power)
    const quotient = digits / divisor
    const twice = (digits % divisor) * 2n
    magnitude = twice > divisor || (twice === divisor && quotient % 2n === 1n) ? quotient + 1n : quotient
  }
  return sign === '-' ? -magnitude : magnitude
}

/** 上游的一个值（JSON 里的数或字符串）→ 十进制文本；别的类型是 null。 */
export function decimalTextOf(value: unknown): string | null {
  if (typeof value === 'string') return value.trim()
  // number 的 String() 是它最短的十进制表示（可能带指数），decimalToInt 认得指数。
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'bigint') return value.toString()
  return null
}

/** 价格、数量：十进制 → 1e-9 定点。 */
export function toFixedValue(value: unknown): bigint | null {
  const text = decimalTextOf(value)
  return text === null ? null : decimalToInt(text, FIXED_DECIMALS)
}

/** 一个整数（序号、笔数、统计类型）；不是整数是 null。 */
export function toIntegerValue(value: unknown): number | null {
  const text = decimalTextOf(value)
  if (text === null || !/^[+-]?\d+(\.0*)?$/.test(text)) return null
  const parsed = Number(text)
  return Number.isSafeInteger(parsed) ? parsed : null
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})$/i

/** 上游的时间 → 纳秒 bigint；认不出是 null。iso 要带时区（Z 或 ±hh:mm），不带的按哪个时区算上游没说，不猜。 */
export function timeToNs(value: unknown, format: string): bigint | null {
  const text = decimalTextOf(value)
  if (text === null) return null
  switch (format) {
    case 'epoch_ns':
      return decimalToInt(text, 0)
    case 'epoch_us':
      return decimalToInt(text, 3)
    case 'epoch_ms':
      return decimalToInt(text, 6)
    case 'epoch_s':
      return decimalToInt(text, 9)
    case 'iso': {
      const match = ISO.exec(text)
      if (!match) return null
      const [, year, month, day, hour, minute, second = '0', fraction = '', zone] = match
      const ms = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
      if (!Number.isFinite(ms)) return null
      const check = new Date(ms)
      // Date.UTC 会把 2 月 30 日滚成 3 月 2 日：滚了就是日期不存在。
      if (check.getUTCDate() !== Number(day) || check.getUTCMonth() !== Number(month) - 1) return null
      const offset =
        zone.toUpperCase() === 'Z'
          ? 0
          : (zone.startsWith('-') ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2))) * 60_000
      return BigInt(ms - offset) * NS_PER_MS + BigInt(fraction.padEnd(9, '0'))
    }
    case 'beijing_datetime': {
      const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?$/.exec(text)
      if (!match) return null
      const ms = Date.parse(`${match[1]}T${match[2]}${match[3] ?? ':00'}Z`)
      return Number.isFinite(ms) ? BigInt(ms - 8 * 3_600_000) * NS_PER_MS : null
    }
    case 'date': {
      const ms = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : NaN
      return Number.isFinite(ms) ? BigInt(ms) * NS_PER_MS : null
    }
    case 'compact_date': {
      const ms = /^\d{8}$/.test(text)
        ? Date.parse(`${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}T00:00:00Z`)
        : NaN
      return Number.isFinite(ms) ? BigInt(ms) * NS_PER_MS : null
    }
    default:
      return null
  }
}

const floorDiv = (value: bigint, unit: bigint) => (value >= 0n ? value / unit : -((-value + unit - 1n) / unit))

/**
 * 纳秒时间 → 请求里的写法。取整的方向由调用方定：起点向下、终点向上，请求的范围只会比要的大，多出来的记录拿到以后按 [start, end) 切掉，
 * 所以上游的区间是闭是开都不影响结果。
 */
export function writeTime(ns: bigint, format: string, round: 'down' | 'up'): string {
  const unit = (size: bigint) => {
    const quotient = floorDiv(ns, size)
    return (round === 'up' && quotient * size !== ns ? quotient + 1n : quotient).toString()
  }
  switch (format) {
    case 'epoch_ns':
      return ns.toString()
    case 'epoch_us':
      return unit(1_000n)
    case 'epoch_ms':
      return unit(NS_PER_MS)
    case 'epoch_s':
      return unit(1_000_000_000n)
    case 'iso': {
      const ms = Number(
        round === 'up' && ns % NS_PER_MS !== 0n ? floorDiv(ns, NS_PER_MS) + 1n : floorDiv(ns, NS_PER_MS),
      )
      return new Date(ms).toISOString()
    }
    case 'date':
    case 'compact_date': {
      const days = floorDiv(ns, DAY_NS) + (round === 'up' && floorDiv(ns, DAY_NS) * DAY_NS !== ns ? 1n : 0n)
      const date = new Date(Number(days * 86_400_000n)).toISOString().slice(0, 10)
      return format === 'date' ? date : date.replaceAll('-', '')
    }
    default:
      return ns.toString()
  }
}
