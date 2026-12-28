// SPDX-License-Identifier: AGPL-3.0-only
// 模拟 A 股的异动边缘：只给开发与测试，不是真实数据。合成最近 40 个交易日的个股与基准日涨跌，交给真实源同一个算法算。
// 每只票每 8 天有 4 天连续大涨或大跌（方向隔两轮换一次）；ST 那只每轮大动之后停牌两天。同一天取两次逐项相等。

import { abnormalRows, type AbnormalSeries } from '../cn-abnormal'
import { previousTradingDay, rulesFor } from '../rules'
import { DEVIATION_BENCHMARKS } from '../rules-cn'
import type { DatasetRow } from '../wire/dataset'
import { SIM_INSTRUMENTS } from './sim-market'

const DAY = 86_400_000
const PERIOD = 8
const dayIndex = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)
const BURST: Readonly<Record<string, number>> = { main: 0.07, chinext: 0.1, star: 0.1, bse: 0.13 }
const benchChange = (n: number) => (((n * 37) % 7) - 3) / 1000

export function simAbnormalRows(date: string): DatasetRow[] {
  const calendar = [date]
  while (calendar.length < 40) calendar.unshift(previousTradingDay(calendar[0]!, 'cn'))
  const stocks = SIM_INSTRUMENTS.filter((instrument) => instrument.quote === 'CNY' && instrument.board)
  const series = stocks.map((instrument): AbnormalSeries => {
    const seed = instrument.sim.seed
    const st = (instrument.flags?.length ?? 0) > 0
    const close: number[] = []
    const prev: number[] = []
    let price = instrument.sim.price
    for (const [at, day] of calendar.entries()) {
      const n = dayIndex(day)
      const phase = (n + seed * 3) % PERIOD
      const round = Math.floor((n + seed * 3) / PERIOD)
      // 头一天不停牌：存档头一天之后才出现的票会被当成新股。
      if (st && at > 0 && (phase === 4 || phase === 5)) {
        close.push(Number.NaN)
        prev.push(Number.NaN)
        continue
      }
      const limit = (rulesFor(instrument, Date.parse(`${day}T07:00:00Z`))?.priceLimitPercent ?? 10) / 100
      const noise = (((seed * 7 + n * 13) % 9) - 4) * 0.004
      const burst = phase < 4 ? (BURST[instrument.board!] ?? 0.07) * (0.8 + ((round * seed) % 5) / 10) : 0
      const sign = Math.floor(round / 2) % 2 === 0 ? 1 : -1
      const change = Math.max(-limit, Math.min(limit, benchChange(n) + noise + sign * burst))
      prev.push(price)
      price = Math.round(price * (1 + change) * 100) / 100
      close.push(price)
    }
    return { ref: instrument.ref, name: instrument.name ?? instrument.code, close, prev }
  })
  const flat = new Map(calendar.map((day) => [day, benchChange(dayIndex(day))]))
  return abnormalRows({
    calendar,
    stored: calendar.map(() => true),
    end: calendar.length - 1,
    series,
    benchmarks: new Map(DEVIATION_BENCHMARKS.map((ref) => [ref, flat])),
  }).rows
}
