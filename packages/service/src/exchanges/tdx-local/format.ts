// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//
// 照搬部分（记录的字段布局、日线的价格系数表）出自 mootdx 与 tdxpy，原许可证如下（两个库都是 MIT）：
//   MIT License
//   Copyright (c) 2017, mootdx
//   Copyright (c) 2022, tdxpy
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
//   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the following conditions:
//   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
//   Software.
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
//   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
//   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// 通达信 vipdoc 里的 K 线文件格式：日线 .day、1 分钟 .lc1、5 分钟 .lc5，每条记录 32 字节，小端。
// 出处：下面三处的解析照 mootdx 与它依赖的 tdxpy（pytdx 的分支）的读文件部分，都是 MIT：
//   - tdxpy 0.2.7 的 reader/daily_bar_reader.py（日线："<IIIIIfII"，价格系数表 SECURITY_COEFFICIENT）与 reader/lc_min_bar_reader.py
//     （.lc1 / .lc5："<HHfffffII"，日期与分钟数的算法写在它的文档字符串里）、reader/base_reader.py（_parse_date、_parse_time）。
//     Copyright (c) 2022, tdxpy；MIT；2026-11-06 读自 PyPI 的 tdxpy-0.2.7 源码包。
//   - mootdx e99ae34（2026-11-06 的 main）的 contrib/compat.py：MooTdxDailyBarReader 在 tdxpy 的价格系数表上加了科创板（68）、
//     深市 18 开头的基金、沪市 02 开头与 15–20 开头的债券；reader.py：minute() 对 .lc1 / .lc5 用 TdxLCMinBarReader，即价格直接是 float。
//     Copyright (c) 2017, mootdx；MIT。
// 登记在仓库根的 THIRD_PARTY_NOTICES.md。只照搬字段布局与系数表，代码是自己写的（TypeScript、按偏移读 Buffer，不依赖 Python 与 pandas）。
//
// 记录布局（偏移，字节）：
//   日线：0 日期 u32（YYYYMMDD）、4 开 u32、8 高 u32、12 低 u32、16 收 u32、20 成交额 f32、24 成交量 u32、28 保留 u32。
//         价格是整数，要除以 100（股票、指数）或 1000（基金、债券、沪市 B 股）才是元。
//   分钟：0 日期 u16、2 分钟数 u16、4 开 f32、8 高 f32、12 低 f32、16 收 f32、20 成交额 f32、24 成交量 u32（股）、28 保留 u32。
//         日期 = (年 − 2004) × 2048 + 月 × 100 + 日；分钟数 = 当天从 0 点起的分钟数（时 × 60 + 分）。价格直接是元。
//
// 待核对（没有真实通达信文件，读不到的不编）：
//   1. 成交量的单位。tdxpy 的系数表给日线成交量的系数：股票与深市基金、债券 0.01，沪市指数、基金、债券 1.0，输出的单位是手；
//      我们要股，所以照它的系数折回：系数 0.01 的原值就是股，系数 1.0 的原值是手（× 100 换成股）。tdxpy 没有说为什么沪深基金不一样，
//      这个推断没在真实文件上验证；分钟线的量 tdxpy 注明是股，指数的量它注明「不太对」。
//   2. 分钟线的时间是柱的结束时刻（09:35 那根是 09:30–09:35）：这是通达信软件上分钟线的惯例（第一根 5 分钟线标 09:35），
//      tdxpy 只是把存的值原样输出、没写这一点，所以也待核对；开盘时间 = 结束 − 周期（同 ashare/periods.ts 对腾讯分钟线的处理）。
//   3. 北交所（bj/lday）：tdxpy 与 mootdx 都没有北交所的读法（mootdx 遇到会抛 NotImplementedError），这里照深市股票的布局读（价格 ÷ 100），未验证。

import type { Bar } from '@katanaview/market/datafeed'
import type { AshareVenue } from '../ashare/symbols.ts'

export const RECORD_SIZE = 32

const MINUTE = 60_000
const BEIJING = 8 * 3_600_000

/** 文件格式不对（长度不是 32 的整数倍、日期不成立）：带文件名与第几条，给人看。 */
export class FormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FormatError'
  }
}

export type FileKind = 'day' | 'lc1' | 'lc5'

/** 每种文件的子目录、扩展名与一根柱的分钟数（分钟线才有）。 */
export const FILE_KINDS: Readonly<Record<FileKind, { dir: string; ext: string; minutes: number }>> = {
  day: { dir: 'lday', ext: 'day', minutes: 0 },
  lc1: { dir: 'minline', ext: 'lc1', minutes: 1 },
  lc5: { dir: 'fzline', ext: 'lc5', minutes: 5 },
}

export const PREFIX: Readonly<Record<AshareVenue, 'sh' | 'sz' | 'bj'>> = { XSHG: 'sh', XSHE: 'sz', BJSE: 'bj' }

/** 文件的相对路径（相对 vipdoc）：sh/lday/sh600519.day。 */
export const fileOf = (kind: FileKind, venue: AshareVenue, code: string): string =>
  `${PREFIX[venue]}/${FILE_KINDS[kind].dir}/${PREFIX[venue]}${code}.${FILE_KINDS[kind].ext}`

export type Layout = {
  /** 日线价格的除数：100（两位小数）或 1000（三位）。 */
  priceDivisor: 100 | 1000
  /** 日线成交量的原值是不是手（是就 × 100 换成股）。 */
  lots: boolean
}

// 代码段 → 日线的价格除数与量的单位，先匹配的生效。出处：tdxpy 的 get_security_type 与 SECURITY_COEFFICIENT，加 mootdx 的补充（见文件头）；
// 沪市 56 开头的 ETF 两个库都没有，照 51、58 同类处理（我们的目录把 56 也认作 ETF，ashare/symbols.ts），待核对；北交所见文件头第 3 条。
const LAYOUTS: readonly { venue: AshareVenue; pattern: RegExp; layout: Layout }[] = [
  { venue: 'XSHG', pattern: /^(000|88|99)/, layout: { priceDivisor: 100, lots: true } },
  { venue: 'XSHG', pattern: /^(60|68)/, layout: { priceDivisor: 100, lots: false } },
  { venue: 'XSHG', pattern: /^90/, layout: { priceDivisor: 1000, lots: false } },
  { venue: 'XSHG', pattern: /^(50|51|56|58)/, layout: { priceDivisor: 1000, lots: true } },
  { venue: 'XSHG', pattern: /^(01|02|10|11|12|13|14|15|16|17|18|19|20)/, layout: { priceDivisor: 1000, lots: true } },
  { venue: 'XSHE', pattern: /^(00|30|20)/, layout: { priceDivisor: 100, lots: false } },
  { venue: 'XSHE', pattern: /^39/, layout: { priceDivisor: 100, lots: true } },
  { venue: 'XSHE', pattern: /^(15|16|18|10|11|12|13|14)/, layout: { priceDivisor: 1000, lots: false } },
  { venue: 'BJSE', pattern: /^899/, layout: { priceDivisor: 100, lots: true } },
  { venue: 'BJSE', pattern: /^(4|8|92)/, layout: { priceDivisor: 100, lots: false } },
]

/** 这个代码的日线布局；代码段没认过的返回 null（不猜倍数，猜错价格会差十倍）。 */
export function layoutOf(venue: AshareVenue, code: string): Layout | null {
  return LAYOUTS.find((rule) => rule.venue === venue && rule.pattern.test(code))?.layout ?? null
}

/** 把 f32 的噪声去掉：A 股价格最细 0.001（基金），按三位小数取整；0.1 存成 f32 读回是 0.10000000149。 */
const clean = (value: number): number => Math.round(value * 1000) / 1000

function checkDate(year: number, month: number, day: number, where: string): number {
  const at = Date.UTC(year, month - 1, day)
  const back = new Date(at)
  if (
    year < 1990 ||
    year > 2100 ||
    back.getUTCFullYear() !== year ||
    back.getUTCMonth() !== month - 1 ||
    back.getUTCDate() !== day
  )
    throw new FormatError(`${where}：日期不成立（${year}-${month}-${day}）`)
  return at
}

/** 一条日线记录 → 柱。time 是交易日的 UTC 0 点；量换成股。 */
export function decodeDay(buffer: Buffer, offset: number, layout: Layout, where: string): Bar {
  const date = buffer.readUInt32LE(offset)
  const time = checkDate(Math.floor(date / 10_000), Math.floor((date % 10_000) / 100), date % 100, where)
  const volume = buffer.readUInt32LE(offset + 24)
  return {
    time,
    open: buffer.readUInt32LE(offset + 4) / layout.priceDivisor,
    high: buffer.readUInt32LE(offset + 8) / layout.priceDivisor,
    low: buffer.readUInt32LE(offset + 12) / layout.priceDivisor,
    close: buffer.readUInt32LE(offset + 16) / layout.priceDivisor,
    volume: layout.lots ? volume * 100 : volume,
  }
}

/** 日线记录的成交额（元，f32）：目录里的 24 小时行情要。 */
export const dayAmount = (buffer: Buffer, offset: number): number => buffer.readFloatLE(offset + 20)

/** 一条分钟记录 → 柱。time 是柱的开盘时间：北京时间的结束时刻 − 周期；北京时间没有夏令时，固定 UTC+8。 */
export function decodeMinute(buffer: Buffer, offset: number, minutes: number, where: string): Bar {
  const code = buffer.readUInt16LE(offset)
  const clock = buffer.readUInt16LE(offset + 2)
  const rest = code % 2048
  const midnight = checkDate(Math.floor(code / 2048) + 2004, Math.floor(rest / 100), rest % 100, where)
  if (clock > 24 * 60) throw new FormatError(`${where}：分钟数不成立（${clock}）`)
  return {
    time: midnight + (clock - minutes) * MINUTE - BEIJING,
    open: clean(buffer.readFloatLE(offset + 4)),
    high: clean(buffer.readFloatLE(offset + 8)),
    low: clean(buffer.readFloatLE(offset + 12)),
    close: clean(buffer.readFloatLE(offset + 16)),
    volume: buffer.readUInt32LE(offset + 24),
  }
}

export const decodeBar = (kind: FileKind, buffer: Buffer, offset: number, layout: Layout, where: string): Bar =>
  kind === 'day'
    ? decodeDay(buffer, offset, layout, where)
    : decodeMinute(buffer, offset, FILE_KINDS[kind].minutes, where)
