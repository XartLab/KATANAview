// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { FillMarker } from '@katanaview/chart'
import { formatQty, type Excursion, type Trip } from '@katanaview/ledger'
import { frameMs } from '@katanaview/market'
import { pickFrame } from './trip-prices'

// 单笔页「在图上看」的静态图（#578）：纯函数部分。要画哪段、哪些箭头、哪几条线。
// 参照 TraderSync 的单笔页（图表区块里有买卖旗标与目标止损线，2026-10-18 读自 #390 调研；回放交易图上的成交箭头见 0017）。

const MINUTE = 60_000
/** 图上大约放这么多根以内（周期按它选）。 */
const CHART_BARS = 400
export const CHART_LIMIT = 1000

export type ChartWindow = { frame: string; ms: number; from: number; to: number }

/** 开仓前后各留半个持仓期（至少 10 根）；进行中的一笔右边只到「现在」。 */
export function chartWindow(trip: Pick<Trip, 'openTime' | 'closeTime'>, now: number): ChartWindow | null {
  const end = trip.closeTime ?? now
  const span = Math.max(0, end - trip.openTime)
  const rough = span + 2 * Math.max(span / 2, 15 * MINUTE)
  const frame = pickFrame(rough, CHART_BARS)
  const ms = frame === null ? null : frameMs(frame)
  if (frame === null || ms === null) return null
  const pad = Math.max(span / 2, 10 * ms)
  return { frame, ms, from: trip.openTime - pad, to: trip.closeTime === null ? now : Math.min(end + pad, now) }
}

/** 每一步一个箭头：开仓 / 加仓的方向同这一笔（多头买、空头卖），减仓 / 平仓反过来。数量按品种的数量位数写，价由图补。 */
export function tripMarkers(trip: Trip, qtyPlaces: number | null): FillMarker[] {
  return trip.steps.map((step, index) => ({
    id: `${trip.id}:${index}`,
    time: step.time,
    price: Number(step.price),
    side: (step.effect === 'open') === (trip.direction === 'long') ? 'buy' : 'sell',
    text: '',
    qty: formatQty(step.qty, qtyPlaces),
  }))
}

export type TripLine = { id: string; price: number; title: string; tone: 'entry' | 'exit' | 'up' | 'down' }

/** 价位线：开仓均价、平仓均价（已平的）、最大浮亏 / 最大浮盈出现的价位（有行情算出来的）。 */
export function tripLines(trip: Trip, excursion: Excursion | null): TripLine[] {
  const lines: TripLine[] = [{ id: 'entry', price: Number(trip.avgEntry), title: t`开仓均价`, tone: 'entry' }]
  if (trip.avgExit !== null) lines.push({ id: 'exit', price: Number(trip.avgExit), title: t`平仓均价`, tone: 'exit' })
  if (excursion) {
    lines.push({ id: 'mae', price: Number(excursion.maePrice), title: t`最大浮亏`, tone: 'down' })
    lines.push({ id: 'mfe', price: Number(excursion.mfePrice), title: t`最大浮盈`, tone: 'up' })
  }
  return lines.filter((line) => Number.isFinite(line.price) && line.price > 0)
}
