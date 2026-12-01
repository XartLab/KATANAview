// SPDX-License-Identifier: AGPL-3.0-only
import { parseFrame } from '@katanaview/market/frames'

/**
 * 图表现在的周期，换成绘图层「按周期显示」认的写法（上游 TradingView 式：纯数字是分钟，60 的倍数归小时行，
 * 'NS' 秒、'ND' 日、'NW' 周、'NM' 月、'NT' 逐笔、'NR' Range）。时间柱按周期 id 换；Tick 柱、Range 柱按大小；
 * 其余非时间柱（成交量、Delta、Renko…）和认不出的周期没有对应的行，给 undefined（绘图层的意思是都显示）。
 */
export function drawingInterval(settings: Readonly<Record<string, unknown>>): string | undefined {
  const barType = settings.barType
  if (barType === 'tick') return `${Number(settings.barSize)}T`
  if (barType === 'range') return `${Number(settings.barSize)}R`
  if (barType !== undefined && barType !== 'time') return undefined
  const frame = parseFrame(String(settings.timeframe))
  if (!frame) return undefined
  switch (frame.unit) {
    case 'S':
      return `${frame.n}S`
    case 'M':
      return String(frame.n)
    case 'H':
      return String(frame.n * 60)
    case 'D':
      return `${frame.n}D`
    case 'W':
      return `${frame.n}W`
    case 'MN':
      return `${frame.n}M`
  }
}
