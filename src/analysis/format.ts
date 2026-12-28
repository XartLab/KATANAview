// SPDX-License-Identifier: AGPL-3.0-only
import { formatCnAmount } from '@katana-ui/react/cn'
import type { DatasetField } from '@katanaview/market/wire/dataset'
import { i18n } from '../i18n/i18n'
import { formatHourMinute, formatMonthDayMinute, formatTime } from '../time/format'
import { renderProblem, serverProblem, type Problem } from '../i18n/problem'
import type { DisplayZone } from '../time/zone-core'

// 分析组件里数字的写法。比例一律是小数（平台函数的约定），按「百分比」显示时才乘 100。
// 没有值（还没到、算不出来）写「—」，不写 0；取不到（#442）照原样写原因。

export const VALUE_FORMATS = [
  'price',
  'percent',
  'number',
  'compact',
  'cnAmount',
  'auto',
  'time',
  'clock',
  'datetime',
] as const
export type ValueFormat = (typeof VALUE_FORMATS)[number]

export type Formatted = { text: string; tone?: 'up' | 'down'; unavailable?: boolean; stale?: Stale }

/**
 * 停住的值（决策记录 0037）：数据集这一次取不到，但之前取到过——函数把最后一次的结果留着，带上最后一次好的时刻 at 和这次取不到的原因。
 * 表格在表上面写「停在 14:32 · 原因」，读数只在这一个读数上写；没停住的照常。
 */
export type Stale = { at: number; reason: Problem }
/** field 从停住的表里取出的值：值还是最后一次的，另带停住的说明。 */
export type StaleValue = { stale: Stale; value: unknown }
/** 取表函数的结果（query）带着的停住说明；没有或形状不对是 null。 */
export const staleOf = (table: unknown): Stale | null => {
  const stale = (table as { stale?: Partial<Stale> } | null | undefined)?.stale
  return stale && typeof stale.at === 'number' && typeof stale.reason === 'object' && stale.reason !== null
    ? (stale as Stale)
    : null
}
export const isStaleValue = (value: unknown): value is StaleValue =>
  typeof value === 'object' && value !== null && 'stale' in value && 'value' in value

/**
 * 取不到的值（#442）：平台函数把原因放进值里（例如上游超时、非交易日、没有连接），读数与表格照原样显示原因，不写「—」。
 * 取表的函数还带上字段说明，表格取不到时表头照样在。
 */
/** absent：不是取坏了，是本来就没有（那天没存过、非交易日）。 */
export type Unavailable = { unavailable: Problem; fields?: readonly DatasetField[]; absent?: true }
export const unavailable = (
  reason: Problem | string,
  fields?: readonly DatasetField[],
  absent = false,
): Unavailable => ({
  unavailable: typeof reason === 'string' ? serverProblem(reason) : reason,
  ...(fields ? { fields } : {}),
  ...(absent ? { absent: true as const } : {}),
})
export const isUnavailable = (value: unknown): value is Unavailable =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Partial<Unavailable>).unavailable === 'object' &&
  (value as Partial<Unavailable>).unavailable !== null

const DASH = '—'
const MINUS = '−'

const signed = (value: number, body: string): string => (value > 0 ? `+${body}` : value < 0 ? `${MINUS}${body}` : body)
const toneOf = (value: number): Formatted['tone'] => (value > 0 ? 'up' : value < 0 ? 'down' : undefined)

/** 价格的 Intl 格式器，按位数留着：toLocaleString 每次现建，全市场五千行排序、滚动时最费的就是它（#2689 实测）。 */
const priceFormats = new Map<string, Intl.NumberFormat>()
function withDigits(value: number, options: Intl.NumberFormatOptions): string {
  const key = `${options.minimumFractionDigits}|${options.maximumFractionDigits}|${options.maximumSignificantDigits}`
  let format = priceFormats.get(key)
  if (!format) {
    format = new Intl.NumberFormat('en-US', options)
    priceFormats.set(key, format)
  }
  return format.format(value)
}

/** 价格不知道精度：照大小给位数（≥ 1000 两位，≥ 1 四位，更小的留 6 位有效数字），给了 digits 就用它。 */
function price(value: number, digits?: number): string {
  if (digits !== undefined) return withDigits(value, { minimumFractionDigits: digits, maximumFractionDigits: digits })
  const size = Math.abs(value)
  if (size >= 1000) return withDigits(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (size >= 1) return withDigits(value, { maximumFractionDigits: 4 })
  return withDigits(value, { maximumSignificantDigits: 6 })
}

function compact(value: number): string {
  const size = Math.abs(value)
  const [scaled, suffix] =
    size >= 1e9 ? [size / 1e9, 'B'] : size >= 1e6 ? [size / 1e6, 'M'] : size >= 1e3 ? [size / 1e3, 'K'] : [size, '']
  return `${value < 0 ? MINUS : ''}${scaled.toFixed(suffix ? 1 : 2)}${suffix}`
}

const WAN_YI = 1e12
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 万亿是中国市场的计数单位，同 KatanaUI 的「万」「亿」，不算界面文案
const WAN_YI_UNIT = '万亿'

/**
 * A 股的金额写成万 / 亿（formatCnAmount，KatanaUI 的 A 股件包）：1.23亿、4,567万；负数用 −，signed 的正数带 +。
 * 取不到（null、NaN）不会走到这里（formatValue 已写「—」）。升到 KatanaUI v0.4.0 后表格的金额列换原生 cnAmount 列类型（#2352），
 * 读数与别处仍用这个函数。
 * 万亿档：KatanaUI 的 formatCnAmount 最大只到亿（两市成交额 1.1 万亿会写成「11,000.00亿」），这里 ≥ 1e12 补一档「1.10万亿」，
 * 小数位跟亿档一致（两位）；KatanaUI 补上之前先在这里补，补上后删这段。MarketPulse 件里的读数是件自己写的，改不到（见 #2194 的 PR）。
 */
export function cnAmountText(value: number, withSign = false): string {
  const size = Math.abs(value)
  const body = size >= WAN_YI ? `${(size / WAN_YI).toFixed(2)}${WAN_YI_UNIT}` : formatCnAmount(size)
  return value < 0 ? `${MINUS}${body}` : withSign && value > 0 ? `+${body}` : body
}

/**
 * tone：百分比默认按正负上色（涨绿跌红）；signed 让别的格式也带正负号与颜色。
 * auto 照大小挑：一百万以上紧凑写（1.2M），以下按价格写；cnAmount 是 A 股的万 / 亿，cn 为真时 compact 与 auto 里的紧凑写法也写成万 / 亿
 * （A 股数据集 cn.* 的金额与读数，别的市场不动）；time 是毫秒时间戳，按显示时区写成时分秒，clock 只写时分。
 * zone：时刻按这个时区写，不给是全局显示时区（A 股的表给交易所的时区，见 time/zone.ts 的 datasetZone）。
 */
export function formatValue(
  value: unknown,
  format: ValueFormat = 'number',
  { digits, signed: withSign, zone, cn }: { digits?: number; signed?: boolean; zone?: DisplayZone; cn?: boolean } = {},
): Formatted {
  if (isStaleValue(value))
    return { ...formatValue(value.value, format, { digits, signed: withSign, zone, cn }), stale: value.stale }
  if (isUnavailable(value)) return { text: renderProblem(value.unavailable, i18n), unavailable: true }
  if (typeof value !== 'number' || !Number.isFinite(value)) return { text: DASH }
  if (format === 'time') return { text: formatTime(value, false, zone) }
  if (format === 'clock') return { text: formatHourMinute(value, zone) }
  // 月-日 时:分：跨天的时刻（隔夜外盘的报价时刻、前一晚的公告）光写时分看不出是哪天。
  if (format === 'datetime') return { text: formatMonthDayMinute(value, zone) }
  const kind = format === 'auto' ? (Math.abs(value) >= 1e6 ? 'compact' : 'price') : format
  const sign = withSign ?? kind === 'percent'
  if (kind === 'cnAmount' || (cn && kind === 'compact'))
    return { text: cnAmountText(value, sign), ...(sign ? { tone: toneOf(value) } : {}) }
  const size = Math.abs(value)
  const body =
    kind === 'percent'
      ? `${(size * 100).toFixed(digits ?? 2)}%`
      : kind === 'price'
        ? price(size, digits)
        : kind === 'compact'
          ? compact(size)
          : size.toFixed(digits ?? 2)
  if (sign) return { text: signed(value, body), tone: toneOf(value) }
  return { text: value < 0 ? `${MINUS}${body}` : body }
}

/** 当文字写：字符串原样，数与布尔转成字，对象写成 JSON（不出现 [object Object]），没有值是空串。 */
export function plainText(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (isStaleValue(value)) return plainText(value.value)
  if (isUnavailable(value)) return renderProblem(value.unavailable, i18n)
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  return JSON.stringify(value) ?? ''
}
