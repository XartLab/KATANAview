// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import {
  FILLS,
  messageText,
  isFills,
  isPeriod,
  isSource,
  type JournalFilter,
  D,
  parseDec,
  type Dec,
  type CurvePoint,
  type JournalStats,
  formatMoneyAmount,
  formatSignedMoney,
} from '@katanaview/ledger'
import type { Settings } from '../kit/types'
import { formatDate, formatDateTime as formatZonedDateTime } from '../../time/format'
import type { DisplayZone } from '../../time/zone'

// 交易日志面板的纯函数：设置 → 过滤、数字与时间的写法、日志表的排序、补录表单 → 台账动作。
// 参照 ATAS X Trading Journal（2026-10-11 实测，#232）：Journal 页的列与默认排序、New execution 的字段；
// 数字的写法照别的面板（本地时间、等宽数字）。

/** 页的名字是消息描述符（静态表，显示处用 textOptions / i18n._ 翻）。 */
export const PAGES = [
  ['stats', msg`统计`],
  ['nav', msg`净值`],
  ['trips', msg`交易`],
  ['journal', msg`日志`],
  ['playbooks', msg`剧本`],
  ['orders', msg`委托`],
  ['executions', msg`成交`],
  ['quality', msg`成交质量`],
] as const
export type JournalPage = (typeof PAGES)[number][0]
export const isPage = (value: unknown): value is JournalPage => PAGES.some(([id]) => id === value)

export function filterOf(settings: Settings): JournalFilter {
  const text = (key: string) => (typeof settings[key] === 'string' ? (settings[key] as string) : '')
  const period = settings.period
  return {
    period: isPeriod(period) ? period : 'all',
    from: text('from'),
    to: text('to'),
    account: text('account'),
    source: isSource(settings.source) ? settings.source : '',
    instrument: text('instrument'),
    playbook: text('playbook'),
    // 默认只看真实成交：按 K 线估算的回放交易不和真实成交混在一起算（决策记录 0032）；'all' 是用户自己选的两种都算。
    fills: settings.fills === 'all' ? '' : isFills(settings.fills) ? settings.fills : 'real',
  }
}

/** 成交精度的选项：真实成交（默认）、按 K 线估算、两种都算。存进设置的是 real / estimated / all。 */
export const FILLS_OPTIONS: readonly (readonly [string, string | MessageDescriptor])[] = [
  ...FILLS.map(([id, name]) => [id, messageText(name)] as const),
  ['all', msg`两种都算`],
]

export const annualDaysOf = (settings: Settings): number => {
  const value = Number(settings.annualDays)
  return Number.isFinite(value) && value >= 1 ? Math.min(366, Math.floor(value)) : 252
}

// ---- 数字与时间 ----

/** 导出成交的文件名：katana-trades-20261011.csv（显示时区里的日期）。 */
export function exportFileName(time: number): string {
  return `katana-trades-${formatDate(time).replaceAll('-', '')}.csv`
}

const MINUS = '−'

/** 十进制字符串 → 带千分位的显示，最多 maxDp 位小数，末尾的零去掉；负号用真正的减号。 */
export function formatAmount(value: string | Dec | null, maxDp = 8): string {
  if (value === null) return '—'
  const number = typeof value === 'string' ? parseDec(value) : value
  if (!number) return '—'
  const text = number.decimalPlaces(maxDp, D.ROUND_HALF_EVEN).toFormat()
  return text.startsWith('-') ? `${MINUS}${text.slice(1)}` : text
}

/** 带正负号的盈亏：+12.5 / −3；零不带号。 */
export function formatPnl(value: string | Dec | null, maxDp = 8): string {
  const text = formatAmount(value, maxDp)
  if (value === null || text === '—') return text
  const number = typeof value === 'string' ? parseDec(value) : value
  return number && number.gt(0) ? `+${text}` : text
}

/**
 * 统计页的金额：位数按计价币种的显示精度（USDT / USDC 2 位，法币取 ISO 4217，BTC 等不定的币最多 8 位），带千分位，零写 0.00，
 * 负号用真正的减号。同一页只走这一套，不用上面默认 8 位的 formatAmount / formatPnl（#1684）。
 */
export function formatMoney(value: Dec | null, currency: string): string {
  if (value === null) return '—'
  const body = formatMoneyAmount(value.abs().toFixed(), currency)
  return value.isNegative() && /[1-9]/.test(body) ? `${MINUS}${body}` : body
}

/** 统计页的盈亏：formatMoney 加正负号（+12.50 / −3.00，零不带号）。 */
export const formatPnlMoney = (value: Dec | null, currency: string): string =>
  value === null ? '—' : formatSignedMoney(value, currency)

/** 盈亏的颜色类：涨绿跌红，零不着色。 */
export function pnlClass(value: string | Dec | null): string {
  const number = value === null ? null : typeof value === 'string' ? parseDec(value) : value
  return !number || number.isZero() ? '' : number.gt(0) ? 'is-up' : 'is-down'
}

export const formatPercent = (ratio: number | null, digits = 1): string =>
  ratio === null ? '—' : `${(ratio * 100).toFixed(digits)}%`

/** 比率：保留两位；无穷大写 ∞；没有写 —。 */
export function formatRatio(value: number | null, digits = 2): string {
  if (value === null || Number.isNaN(value)) return '—'
  if (value === Number.POSITIVE_INFINITY) return '∞'
  return value.toFixed(digits)
}

/** 毫秒 → 「1 天 2 小时」「3 小时 5 分」「45 分」「30 秒」，最多两级。 */
export function formatDuration(ms: number | null): string {
  if (ms === null) return '—'
  const total = Math.max(0, Math.round(ms / 1000))
  const days = Math.floor(total / 86_400)
  const hours = Math.floor((total % 86_400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (days)
    return hours
      ? t`${plural(days, { other: '# 天' })} ${plural(hours, { other: '# 小时' })}`
      : t`${plural(days, { other: '# 天' })}`
  if (hours)
    return minutes
      ? t`${plural(hours, { other: '# 小时' })} ${plural(minutes, { other: '# 分' })}`
      : t`${plural(hours, { other: '# 小时' })}`
  if (minutes)
    return seconds
      ? t`${plural(minutes, { other: '# 分' })} ${plural(seconds, { other: '# 秒' })}`
      : t`${plural(minutes, { other: '# 分' })}`
  return t`${plural(seconds, { other: '# 秒' })}`
}

/** YYYY-MM-DD HH:MM:SS，没有时间是「—」；默认按全局显示时区，回放交易面板按这张图的时区传 zone。写法在 time/format。 */
export function formatDateTimeOrDash(time: number | null, zone?: DisplayZone): string {
  return time === null ? '—' : formatZonedDateTime(time, zone)
}

// ---- 统计页 ----

/** 统计页显示哪一种币种：设置里选的（还在）优先，否则行数最多的那组（statsByCurrency 已按行数排）。 */
export function pickStats(groups: readonly JournalStats[], currency: string): JournalStats | null {
  return groups.find((g) => g.currency === currency) ?? groups[0] ?? null
}

// ---- 绩效曲线 ----

export type CurveMode = 'cumulative' | 'daily'
const DAY = 86_400_000

/** 累计：在第一个交易日前一天补一个 0 的起点，曲线从零起；每日：一天一根，起点 0、终点当天净盈亏。 */
export function performanceBars(points: readonly CurvePoint[], mode: CurveMode): Bar[] {
  const bar = (time: number, open: number, close: number): Bar => ({
    time,
    open,
    high: Math.max(open, close),
    low: Math.min(open, close),
    close,
    volume: 0,
  })
  if (points.length === 0) return []
  if (mode === 'cumulative') {
    return [
      bar(points[0].time - DAY, 0, 0),
      ...points.map((p) => bar(p.time, p.equity.toNumber(), p.equity.toNumber())),
    ]
  }
  let previous = 0
  return points.map((p) => {
    const value = p.equity.toNumber()
    const day = bar(p.time, 0, value - previous)
    previous = value
    return day
  })
}
