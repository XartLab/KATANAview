// SPDX-License-Identifier: AGPL-3.0-only
import type { TableFormat } from '../studies/types'
import { formatClock, type TimeZoneMode } from './time-ticks'

// 坐标轴与标签上的数字、倒计时文字。

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const two = (value: number) => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${two(minutes)}:${two(seconds)}`
}

/**
 * 离现在多久，写成「5 天 8 小时前」「3 小时后」：deltaMs = 现在 − 那一刻，正是过去，负是未来。
 * 只取最大的两个单位（天 + 小时、小时 + 分钟、分钟 + 秒），下面的单位向下取整，小的那个是 0 就不写；不满一分钟写「刚刚」（未来写「即将」）。
 * 做法照 OpenMarket 时间轴十字线标签下面的小字（2026-10-17 实测它写「5d 8h ago」）：它只看见了「天 + 小时」一例，
 * 小时 + 分钟、分钟 + 秒、刚刚、未来怎么写、小的单位为 0 时写不写，截图里看不到，是我们定的。月、年是用户（主会话）后来定的：一年按 365 天、一个月按 30 天，只取最大的两个单位。
 */
export function formatRelativeTime(deltaMs: number): string {
  const total = Math.floor(Math.abs(deltaMs) / 1000)
  const future = deltaMs < 0
  if (total < 60) return future ? '即将' : '刚刚'
  const days = Math.floor(total / 86_400)
  const hours = Math.floor((total % 86_400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  // 只有时间差、没有日历：一年按 365 天、一个月按 30 天算（360 到 364 天写 11 个月，零头不写，不出现「12 个月」）。
  const years = Math.floor(days / 365)
  const daysOfYear = days % 365
  const months = Math.min(11, Math.floor(daysOfYear / 30))
  const [big, small]: [[number, string], [number, string]] =
    years > 0
      ? [
          [years, '年'],
          [months, '个月'],
        ]
      : daysOfYear >= 30
        ? [
            [months, '个月'],
            [daysOfYear - months * 30 < 30 ? daysOfYear - months * 30 : 0, '天'],
          ]
        : days > 0
          ? [
              [days, '天'],
              [hours, '小时'],
            ]
          : hours > 0
            ? [
                [hours, '小时'],
                [minutes, '分钟'],
              ]
            : [
                [minutes, '分钟'],
                [seconds, '秒'],
              ]
  const text = small[0] > 0 ? `${big[0]} ${big[1]} ${small[0]} ${small[1]}` : `${big[0]} ${big[1]}`
  return `${text}${future ? '后' : '前'}`
}

/**
 * 主图价格的写法：按品种精度，不带千分位（价格轴标签、图例、现价标签都用它）。
 * 图外面要写价格的地方（面板头上的最新价、买卖条）也用这一个函数，同一个面板里的价格就只有一种写法（#352 评审）。
 */
export function formatAxisPrice(price: number, precision: number): string {
  return price.toFixed(precision)
}

/** 副图数值：大数用 K / M / B，其余按精度。 */
export function formatValue(value: number, precision: number): string {
  const abs = Math.abs(value)
  if (abs >= 1e4) {
    for (const [unit, suffix] of [
      [1e9, 'B'],
      [1e6, 'M'],
      [1e3, 'K'],
    ] as const) {
      if (abs >= unit) return `${Number((value / unit).toFixed(2))}${suffix}`
    }
  }
  return value.toFixed(precision)
}

/** 成交量类的数（足迹格子、集群统计）：大数缩成 K / M，小的按量级留小数。 */
export function formatVolume(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1e6) return `${Number((value / 1e6).toFixed(abs >= 1e7 ? 1 : 2))}M`
  if (abs >= 1e4) return `${Number((value / 1e3).toFixed(abs >= 1e5 ? 0 : 1))}K`
  if (abs >= 100) return String(Math.round(value))
  if (abs >= 10) return String(Number(value.toFixed(1)))
  return String(Number(value.toFixed(2)))
}

/** 表格副图一格里的字（照 ATAS Cluster Statistics 的写法）。precision 是价格精度，zone 是时区。 */
export function formatTableValue(value: number, format: TableFormat, precision: number, zone: TimeZoneMode): string {
  switch (format) {
    case 'volume':
      return formatVolume(value)
    // ATAS：绝对值不到 1 的留一位小数，其余取整。
    case 'percent':
      return `${Math.abs(value) >= 1 ? Math.round(value) : Number(value.toFixed(1))}%`
    case 'price':
      return value.toFixed(precision)
    case 'time':
      return formatClock(value, zone)
    case 'seconds':
    case 'count':
      return String(Math.trunc(value))
  }
}
