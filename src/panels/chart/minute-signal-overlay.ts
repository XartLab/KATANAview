// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, SeriesMarker } from '@katanaview/chart'
import { minuteFeatures, signalHits, signalSide } from '@katanaview/market/cn-minute-signals'
import type { SignalMarks } from '../../analysis/minute-signal-marks'
import { prevCloseFromBars } from '../../analysis/minute-signal-replay'

// 盘中信号在图上的标记（TSP G03，#2760）：「盘中信号回放」工具登在联动组上的信号（analysis/minute-signal-marks.ts），图在 1 分钟周期时
// 用自己的 K 线算出全部触发点（只算走完的柱，正在走的那根不算），偏多的画在低点下方的上箭头（涨色）、偏空的画在高点上方的下箭头（跌色），
// 放量不分方向，按那根的涨跌画圆点。点过的那一次画大一号、写信号名；不在 1 分钟周期时只画点过的那一次（落在包含它的那根上）。
// 昨收按前一个交易日最后一根的收盘（图上最早的那天没有，涨跌幅类信号那天不触发）。

/** 点过的那一次画多大（序列标记的倍数）：比普通标记大一号，压不住 K 线。推导，看过截图定。 */
const FOCUS_SIZE = 1.6

export type MarkColors = { up: string; down: string }

const clockOf = (time: number) => new Date(time + 8 * 3_600_000).toISOString().slice(11, 16)

/** 这张图的信号标记；symbol 是图上的品种，minute 是图在 1 分钟周期，now 是「现在」（判哪根走完了）。 */
export function signalMarkers(
  bars: readonly Bar[],
  marks: SignalMarks,
  symbol: string,
  minute: boolean,
  now: number,
  colors: MarkColors,
): SeriesMarker[] {
  const side = signalSide(marks.id)
  const look = (bar: Bar | undefined): Pick<SeriesMarker, 'position' | 'shape' | 'color'> => {
    if (side === 'up') return { position: 'belowBar', shape: 'arrowUp', color: colors.up }
    if (side === 'down') return { position: 'aboveBar', shape: 'arrowDown', color: colors.down }
    const rising = bar ? bar.close >= bar.open : true
    return { position: rising ? 'belowBar' : 'aboveBar', shape: 'circle', color: rising ? colors.up : colors.down }
  }
  const byTime = new Map(bars.map((bar) => [bar.time, bar]))
  const focus = marks.focus?.symbol === symbol ? marks.focus.time : null
  const out: SeriesMarker[] = []
  if (minute && marks.all) {
    const rows = minuteFeatures(bars, { prevClose: prevCloseFromBars(bars), asOf: now })
    for (const i of signalHits(rows, marks.signal)) {
      const row = rows[i]
      if (row.time === focus) continue
      out.push({
        id: `signal:${row.time}`,
        time: row.time,
        ...look(byTime.get(row.time)),
        tooltip: `${marks.label} · ${clockOf(row.time)} · ${row.price}`,
      })
    }
  }
  if (focus !== null) {
    const bar = byTime.get(focus)
    out.push({
      id: `signal:focus:${focus}`,
      time: focus,
      ...look(bar),
      size: FOCUS_SIZE,
      text: `${marks.label} ${clockOf(focus)}`,
      tooltip: `${marks.label} · ${clockOf(focus)}${bar ? ` · ${bar.close}` : ''}`,
    })
  }
  return out
}
