// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { barsUpTo, beijingDate, CARD_DAILY_BARS } from './rps-card'
import { barPoints, type MinutePoint } from './stock-rail-model'

type History = { daily: readonly Bar[]; minutes: readonly Bar[] }

// 题材卡选中日的涨停股固定等权，回看这组票的表现。昨收归一到 100，分时涨幅可直接换算成指数点位。
export const THEME_BASE = 100

function ratios(daily: readonly Bar[]) {
  return new Map(
    daily.map((bar, index) => {
      const base = bar.prevClose && bar.prevClose > 0 ? bar.prevClose : daily[index - 1]?.close
      const day = beijingDate(bar.time)
      if (
        !base ||
        base <= 0 ||
        ![base, bar.open, bar.high, bar.low, bar.close].every((price) => Number.isFinite(price) && price > 0)
      )
        return [day, null] as const
      return [
        day,
        {
          open: bar.open / base,
          high: bar.high / base,
          low: bar.low / base,
          close: bar.close / base,
          volume: bar.volume,
        },
      ] as const
    }),
  )
}

function dailyIndex(histories: readonly Bar[][], day: string) {
  const members = histories.map(ratios)
  const days = [...new Set(members.flatMap((series) => [...series.keys()]))].sort().reverse()
  const candles = []
  let base = THEME_BASE
  // 从所选日往回链结，上一日的收盘就是本日基准。高低用各股相对高低的均值拟合，并非同期成交极值。
  for (const time of days) {
    if (candles.length === CARD_DAILY_BARS) break
    const rows = members.flatMap((series) => series.get(time) ?? [])
    if (rows.length !== members.length) break
    const mean = (key: 'open' | 'high' | 'low' | 'close') => rows.reduce((sum, r) => sum + r[key], 0) / rows.length
    const close = mean('close')
    if (time !== day) base /= close
    candles.push({
      time,
      open: base * mean('open'),
      high: base * mean('high'),
      low: base * mean('low'),
      close: base * close,
      volume: rows.reduce((sum, r) => sum + r.volume, 0),
    })
  }
  return candles.reverse()
}

function minuteIndex(lines: readonly MinutePoint[][]): MinutePoint[] {
  const clocks = lines.map((line) => new Map(line.map((p) => [p.time, p.value])))
  const points: MinutePoint[] = []
  for (const time of clocks[0]?.keys() ?? []) {
    const values = clocks.flatMap((clock) => clock.get(time) ?? [])
    if (values.length === clocks.length)
      points.push({ time, value: values.reduce((sum, value) => sum + value, 0) / clocks.length })
  }
  return points
}

export function themeIndex(histories: readonly History[], day: string) {
  const daily = histories.map((item) => barsUpTo(item.daily, day))
  const candles = dailyIndex(daily, day)
  const points = minuteIndex(histories.map((item, i) => barPoints(item.minutes, daily[i]!, day)))
  const last = candles.at(-1)
  const change = last?.time === day ? (last.close / THEME_BASE - 1) * 100 : (points.at(-1)?.value ?? null)
  return { candles, points, change }
}
