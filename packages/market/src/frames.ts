// SPDX-License-Identifier: AGPL-3.0-only
// 周期 id 的文法（#225）：单位 + 正整数，单位是 S 秒、M 分、H 时、D 日、W 周、MN 月；日、周、月的 1 不写（D、W、MN），
// 秒、分、时的 1 写出来（S1、M1、H1）；12 个月写成 Y。预设与自定义用同一套文法，任意合法的「单位 + 数字」都能解析、比较、算桶。
//
// 行为出处（只参考行为，不抄代码）：
// - TradingView 的周期（2026-10-15 读自 br.tradingview.com/support/solutions/43000747934 与 tradingview.com 上 BINANCE:BTCUSDT 的 7 分钟图）：
//   自定义周期是「数字 + 单位」，同一个周期只有一种写法（60 分钟就是 1 小时），日内的桶从每个 UTC 日 0 点起算（见 resample.ts）。
// - 上限与等价写法是用户 2026-10-15 在 #225 里定的：秒 1–59、分 1–1439、时 1–23、日 1–365、周 1–52、月 1–120；
//   60 秒 = 1 分、60 分 = 1 小时、24 小时 = 1 日、7 日 = 1 周、12 月 = 1 年。TradingView 每个单位的实际上限没读到（待核对）。

import type { Message } from './wire/message'

export type FrameUnit = 'S' | 'M' | 'H' | 'D' | 'W' | 'MN'
export type Frame = { unit: FrameUnit; n: number }

/**
 * 每个单位的上限（规范写法之后的数，所以 60 分钟折成 1 小时后看小时的上限）。秒到 299：照 TradingView 2026-11-10 起的自定义秒
 * （1–299，博客 supercharts-custom-second-intervals，2026-11-25 读），用户同日在 #2307 定；整分的照旧并成分钟（120 秒 = 2 分）。
 */
export const FRAME_LIMITS: Readonly<Record<FrameUnit, number>> = { S: 299, M: 1439, H: 23, D: 365, W: 52, MN: 120 }

/** 每个单位凑满多少个就并成上一级：60 秒 = 1 分、60 分 = 1 小时、24 小时 = 1 日、7 日 = 1 周。月、周不再往上并（12 月是 Y，写法不同、桶一样）。 */
const FOLD: Readonly<Partial<Record<FrameUnit, readonly [FrameUnit, number]>>> = {
  S: ['M', 60],
  M: ['H', 60],
  H: ['D', 24],
  D: ['W', 7],
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY
/** 月没有定长，比大小用的平均月长（365.25 天 / 12）。 */
const AVERAGE_MONTH = 30.4375 * DAY

const FIXED_MS: Readonly<Record<Exclude<FrameUnit, 'MN'>, number>> = { S: SECOND, M: MINUTE, H: HOUR, D: DAY, W: WEEK }
/** 单位从小到大（面板的节、添加自定义周期的单位下拉按它排）。 */
export const FRAME_UNITS: readonly FrameUnit[] = ['S', 'M', 'H', 'D', 'W', 'MN']
/** 单位写给人看。 */
export const FRAME_UNIT_NAMES: Readonly<Record<FrameUnit, Message>> = {
  S: /*i18n*/ { id: 'market.frame.unit.S', message: '秒' },
  M: /*i18n*/ { id: 'market.frame.unit.M', message: '分钟' },
  H: /*i18n*/ { id: 'market.frame.unit.H', message: '小时' },
  D: /*i18n*/ { id: 'market.frame.unit.D', message: '日' },
  W: /*i18n*/ { id: 'market.frame.unit.W', message: '周' },
  MN: /*i18n*/ { id: 'market.frame.unit.MN', message: '月' },
}

/**
 * 单位加数字换成规范的周期：先往上并（60 分 → 1 小时，1440 分 → 1 日），再查上限；n 不是正整数、超出上限返回 null。
 * 12 个月就是 { unit: 'MN', n: 12 }，它的 id 是 Y。
 */
export function canonicalFrame(unit: FrameUnit, n: number): Frame | null {
  if (!Number.isSafeInteger(n) || n < 1) return null
  let current: Frame = { unit, n }
  for (let fold = FOLD[current.unit]; fold && current.n % fold[1] === 0; fold = FOLD[current.unit])
    current = { unit: fold[0], n: current.n / fold[1] }
  return current.n <= FRAME_LIMITS[current.unit] ? current : null
}

/** 规范周期的 id：S1、M45、H12、D、D3、W、MN、MN3、Y。 */
export function frameId({ unit, n }: Frame): string {
  if (unit === 'MN' && n === 12) return 'Y'
  return n === 1 && (unit === 'D' || unit === 'W' || unit === 'MN') ? unit : `${unit}${n}`
}

const SHAPE = /^(?:(S|M|H|D|W|MN)([1-9]\d*)?|Y)$/

/** 周期 id 解析成周期；只认规范写法（M60、H24、D1、MN12、M0、X9 都是 null），所以一个周期只有一个 id。 */
export function parseFrame(id: string): Frame | null {
  const match = SHAPE.exec(id)
  if (!match) return null
  const frame = match[1]
    ? canonicalFrame(match[1] as FrameUnit, match[2] === undefined ? 1 : Number(match[2]))
    : { unit: 'MN' as const, n: 12 }
  return frame && frameId(frame) === id ? frame : null
}

const asFrame = (frame: Frame | string): Frame | null => (typeof frame === 'string' ? parseFrame(frame) : frame)

/** 周期的毫秒数；月（含年）不是定长，返回 null；不合法的 id 也是 null。 */
export function frameMs(frame: Frame | string): number | null {
  const parsed = asFrame(frame)
  return parsed && parsed.unit !== 'MN' ? parsed.n * FIXED_MS[parsed.unit] : null
}

/**
 * 写给人看：「7 分钟」「3 小时」「1 日」「6 月」「1 年」。不合法的 id 原样返回（所以返回的是文字或消息）。
 * 带个数的，英文要分单复数（1 minute、7 minutes），所以每个单位一条带 `{n}` 的消息，en.po 里写成 ICU 的 plural。
 */
export function frameLabel(frame: Frame | string): Message | string {
  const parsed = asFrame(frame)
  if (!parsed) return typeof frame === 'string' ? frame : ''
  const { n } = parsed
  switch (parsed.unit) {
    case 'S':
      return /*i18n*/ { id: 'market.frame.label.S', message: '{n} 秒', values: { n } }
    case 'M':
      return /*i18n*/ { id: 'market.frame.label.M', message: '{n} 分钟', values: { n } }
    case 'H':
      return /*i18n*/ { id: 'market.frame.label.H', message: '{n} 小时', values: { n } }
    case 'D':
      return /*i18n*/ { id: 'market.frame.label.D', message: '{n} 日', values: { n } }
    case 'W':
      return /*i18n*/ { id: 'market.frame.label.W', message: '{n} 周', values: { n } }
    case 'MN':
      return n === 12
        ? /*i18n*/ { id: 'market.frame.label.Y', message: '1 年' }
        : /*i18n*/ { id: 'market.frame.label.MN', message: '{n} 月', values: { n } }
  }
}

/**
 * 时间周期在按钮、图例、菜单上的写法，照 TradingView：5m、1h、D、2D、W、1M（2026-10-17 评审定，TradingView 的周期按钮就是这么写的）。
 * 分钟小写 m、月大写 M，不再用 M5 这种「M + 数字」：「M5」的 M 容易当成月，跟底部范围条的「1M」（一个月）打架。
 * 周期 id（M5、H1、MN……）是存档与代码里的名字，不变；这里只管显示。不认识的 id 原样返回。
 */
export function frameTag(id: string): string {
  const frame = parseFrame(id)
  if (!frame) return id
  const { unit, n } = frame
  switch (unit) {
    case 'S':
      return `${n}s`
    case 'M':
      return `${n}m`
    case 'H':
      return `${n}h`
    case 'D':
      return n === 1 ? 'D' : `${n}D`
    case 'W':
      return n === 1 ? 'W' : `${n}W`
    case 'MN':
      return n === 12 ? '1Y' : `${n}M`
  }
}

const span = ({ unit, n }: Frame) => (unit === 'MN' ? n * AVERAGE_MONTH : n * FIXED_MS[unit])

/** 从短到长：按时长比（月按平均月长），一样长时秒、分、时、日、周、月靠前的在前。 */
export function compareFrames(a: Frame, b: Frame): number {
  return span(a) - span(b) || FRAME_UNITS.indexOf(a.unit) - FRAME_UNITS.indexOf(b.unit) || a.n - b.n
}
