// SPDX-License-Identifier: AGPL-3.0-only
import { formatSignedMoney, ZERO, type Dec } from '@katanaview/ledger'
import type { EquityCurvePoint } from '../../kit/table/EquityCurve'

// 复盘的收益/回撤图：同一币种已平仓交易的累计净盈亏，和离此前高点的回撤。起点是第一笔开仓那一刻的 0。
// 只用已平仓的净盈亏（含同币种手续费），持仓期间的浮盈亏引擎没按时间记，图上不画。

export type CurveTrade = { id: string; openTime: number; closeTime: number; net: Dec }
export type TimeRange = { from: number; to: number }

export type ReturnsCurve = {
  points: EquityCurvePoint[]
  /** 第 i 个点是哪一笔平仓后的权益；起点是 null。 */
  tradeIds: (string | null)[]
}

export function returnsCurve(
  trades: readonly CurveTrade[],
  currency: string,
  title: (index: number, time: number) => string,
): ReturnsCurve {
  const sorted = [...trades].sort((a, b) => a.closeTime - b.closeTime || (a.id < b.id ? -1 : 1))
  if (sorted.length === 0) return { points: [], tradeIds: [] }
  const start = Math.min(...sorted.map((trade) => trade.openTime), sorted[0].closeTime)
  let equity = ZERO
  let peak = ZERO
  const make = (time: number, index: number): EquityCurvePoint => {
    const drawdown = equity.minus(peak)
    return {
      time,
      equity: equity.toNumber(),
      drawdown: drawdown.toNumber(),
      title: title(index, time),
      equityText: formatSignedMoney(equity, currency),
      drawdownText: formatSignedMoney(drawdown, currency),
    }
  }
  const points = [make(start, 0)]
  sorted.forEach((trade, index) => {
    equity = equity.plus(trade.net)
    if (equity.gt(peak)) peak = equity
    points.push(make(trade.closeTime, index + 1))
  })
  return { points, tradeIds: [null, ...sorted.map((trade) => trade.id)] }
}

/** 点 index 所在的那一段回撤：从此前的高点之后第一笔，到回到高点（或曲线末尾）的那一笔。落在高点上又紧接着回撤的，取接下来那一段。没有回撤是 null。 */
export function drawdownAt(
  points: readonly Pick<EquityCurvePoint, 'time' | 'drawdown'>[],
  index: number,
): TimeRange | null {
  if (index < 0 || index >= points.length) return null
  let peak = index
  while (peak > 0 && points[peak].drawdown < 0) peak--
  if (points[peak].drawdown < 0) return null
  let end = peak + 1
  if (end >= points.length || points[end].drawdown >= 0) return null
  while (end + 1 < points.length && points[end + 1].drawdown < 0) end++
  // 落在高点上，而它后面的那段回撤不含它：从高点算起的下一段
  if (index > peak && index > end) return null
  return { from: points[peak + 1].time, to: points[end].time }
}

/** 最深的那一段回撤；没有回撤是 null。 */
export function deepestDrawdown(points: readonly Pick<EquityCurvePoint, 'time' | 'drawdown'>[]): TimeRange | null {
  let deepest = 0
  let at = -1
  points.forEach((point, index) => {
    if (point.drawdown < deepest) {
      deepest = point.drawdown
      at = index
    }
  })
  return at < 0 ? null : drawdownAt(points, at)
}

export const inRange = (time: number, range: TimeRange | null) => !range || (time >= range.from && time <= range.to)

/** 换到这一段以后，展开的那笔还留不留：平仓不在里面就不留。 */
export const keptPick = (
  trades: readonly { trip: { id: string }; closeTime: number }[],
  range: TimeRange | null,
  picked: string | null,
): string | null => trades.find((row) => row.trip.id === picked && inRange(row.closeTime, range))?.trip.id ?? null
