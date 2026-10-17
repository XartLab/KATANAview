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
