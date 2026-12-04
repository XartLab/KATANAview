// SPDX-License-Identifier: AGPL-3.0-only
import { deviationRows, type DeviationSeries } from '../cn-deviation'
import { previousTradingDay, rulesFor } from '../rules'
import { DEVIATION_BENCHMARKS } from '../rules-cn'
import type { DatasetRow } from '../wire/dataset'
import { SIM_INSTRUMENTS } from './sim-market'

// 模拟 A 股的偏离异动（#2659）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。
// 不另造结果：合成最近 40 个交易日的个股与基准日涨跌幅，交给真实源同一个算法（cn-deviation.ts）算，所以档位、原因、明日所需都是算出来的。
// 合成的样子：每只票每 8 天有 4 天连续大涨或大跌（方向隔两轮换一次，幅度按板块与轮次在阈值上下），其余日子小幅波动；
// ST 那只在每轮大动之后停牌两天（看「停牌」那一行）。同一天取两次逐项相等，换一天档位跟着变。

const DAY = 86_400_000
const WINDOW_DAYS = 40
/** 一轮多少天：头 4 天大动。 */
const PERIOD = 8
const dayIndex = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)
/** 每轮大动一天多偏离几个点：按板块的 3 日阈值三分之一左右。 */
const BURST: Readonly<Record<string, number>> = { main: 7, chinext: 10, star: 10, bse: 13 }

const stocks = () => SIM_INSTRUMENTS.filter((instrument) => instrument.quote === 'CNY' && instrument.board)
const benchChange = (n: number) => (((n * 37) % 7) - 3) / 10

export function simDeviationRows(date: string): DatasetRow[] {
  const calendar = [date]
  while (calendar.length < WINDOW_DAYS) calendar.unshift(previousTradingDay(calendar[0]!, 'cn'))
  const series = stocks().map((instrument): DeviationSeries => {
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
      const limit = rulesFor(instrument, Date.parse(`${day}T07:00:00Z`))?.priceLimitPercent ?? 10
      const noise = (((seed * 7 + n * 13) % 9) - 4) * 0.4
      const burst = phase < 4 ? (BURST[instrument.board!] ?? 7) * (0.8 + ((round * seed) % 5) / 10) : 0
      const sign = Math.floor(round / 2) % 2 === 0 ? 1 : -1
      const change = Math.max(-limit, Math.min(limit, benchChange(n) + noise + sign * burst))
      prev.push(price)
      price = Math.round(price * (1 + change / 100) * 100) / 100
      close.push(price)
    }
    return { ref: instrument.ref, name: instrument.name ?? instrument.code, close, prev }
  })
  const benchmarks = new Map(
    DEVIATION_BENCHMARKS.map((ref) => [ref, new Map(calendar.map((day) => [day, benchChange(dayIndex(day))]))]),
  )
  const { rows } = deviationRows({
    calendar,
    stored: calendar.map(() => true),
    end: calendar.length - 1,
    series,
    benchmarks,
  })
  return rows
}
