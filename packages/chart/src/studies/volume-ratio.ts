// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { halted } from './amplitude'
import { dayStarts } from './average-cross'
import { CYAN, int, line, MUTED, n, out } from './study-kit'
import type { Series, StudyDef } from './types'

// 量比（#2719，TSP 对齐表 I04）：当日成交量 ÷ 过去 length（默认 5）个交易日的平均成交量，不含当天。
// 口径照 TSP backend/app/indicators/pipeline.py 的 vol_ratio_5d（`volume / volume.shift(1).rolling_mean(5)`，同花顺、东方财富的标准量比，
// MIT，读自 51f0929，2026-12-06），停牌照它先剔掉（filter_halt_days，Bar 没有成交额，只看量为 0）。
// - 日 K（一天一根，周 K、月 K 同样按根算）：这一根的量 ÷ 前 length 根（跳过停牌柱）的平均量；不够 length 根、或均量为 0 的为空。
// - 分钟 K（一天多根）：TSP 盘中用「今日累计量 × 240 ÷ 已交易分钟数」折算成全天量再比；这里按同一时刻比，
//   当日开盘到这一根的累计量 ÷ 前 length 个交易日到同一时刻（当日 0 点起的毫秒数，不晚于这一根）的累计量的平均。
//   跟 TSP 的折算比，午休、开盘集合竞价这些量不均匀的时段不会被平摊。整天量为 0 的日子当停牌，不算进前几日。
// 交易日按 UTC 日切（A 股一个交易日在同一个 UTC 日内，跟分时均价线 vwap-twap 同一个切法）。
// 日 K 的最后一根还在走时量是部分量，量比偏低（TSP 在这里按已交易分钟折算；纯函数不读时间，要看盘中的量比用分钟 K）。

const DAY = 86_400_000
const dayOf = (time: number) => Math.floor(time / DAY)

/** 一天里不止一根：按分钟 K 的同时段累计量算。 */
const intraday = (bars: readonly Bar[]) =>
  bars.some((bar, index) => index > 0 && dayOf(bars[index - 1].time) === dayOf(bar.time))

function dailyRatio(bars: readonly Bar[], length: number): Series {
  const values: Series = []
  const history: number[] = []
  for (const bar of bars) {
    if (halted(bar)) {
      values.push(null)
      continue
    }
    const window = history.slice(-length)
    const mean = window.reduce((sum, value) => sum + value, 0) / length
    values.push(window.length === length && mean > 0 ? bar.volume / mean : null)
    history.push(bar.volume)
  }
  return values
}

type Day = { start: number; times: number[]; totals: number[]; indexes: number[] }

/** 某一天到 tod（当日 0 点起的毫秒数）为止的累计量：二分找最后一根不晚于 tod 的柱。 */
function cumulativeAt(day: Day, tod: number): number {
  let low = 0
  let high = day.times.length - 1
  let found = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (day.times[mid] <= tod) {
      found = mid
      low = mid + 1
    } else high = mid - 1
  }
  return found < 0 ? 0 : day.totals[found]
}

function intradayRatio(bars: readonly Bar[], length: number): Series {
  const days: Day[] = []
  bars.forEach((bar, index) => {
    const start = dayOf(bar.time) * DAY
    let day = days.at(-1)
    if (!day || day.start !== start) {
      day = { start, times: [], totals: [], indexes: [] }
      days.push(day)
    }
    day.times.push(bar.time - start)
    day.totals.push((day.totals.at(-1) ?? 0) + bar.volume)
    day.indexes.push(index)
  })
  const values: Series = new Array(bars.length).fill(null)
  const traded: Day[] = []
  for (const day of days) {
    if ((day.totals.at(-1) ?? 0) <= 0) continue
    const previous = traded.slice(-length)
    traded.push(day)
    if (previous.length < length) continue
    day.indexes.forEach((index, k) => {
      const tod = day.times[k]
      const mean = previous.reduce((sum, other) => sum + cumulativeAt(other, tod), 0) / length
      values[index] = mean > 0 ? day.totals[k] / mean : null
    })
  }
  return values
}

/** 每根的量比；数据不够、停牌、均量为 0 的为 null。 */
export function volumeRatio(bars: readonly Bar[], length = 5): Series {
  return intraday(bars) ? intradayRatio(bars, length) : dailyRatio(bars, length)
}

export const VOLUME_RATIO: StudyDef = {
  id: 'volume-ratio',
  title: 'Volume Ratio',
  short: 'VR',
  overlay: false,
  precision: 2,
  inputs: [int('length', 'Days', 5, 1, 60)],
  compute: (bars, inputs) =>
    // 分钟 K 每天的累计量从头算：日界断线（日 K 一天一根，没有要断的）。
    out(
      [
        line(
          'ratio',
          'Volume ratio',
          volumeRatio(bars, n(inputs, 'length')),
          CYAN,
          intraday(bars) ? { breaks: dayStarts(bars) } : {},
        ),
      ],
      {
        // 量比 1 是跟前几日一样；参考线照同花顺量比图的 1 倍线。
        levels: [{ value: 1, color: MUTED, dashed: true }],
      },
    ),
}
