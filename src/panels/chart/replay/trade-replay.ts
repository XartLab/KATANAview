// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, FillMarker, TradeLink } from '@katanaview/chart'
import { formatPrice } from '@katana-ui/react/quant/format'
import type { BacktestTrade } from '../../../connections/sources/research'
import type { Settings } from '../../kit/types'
import { barOpenAt } from './replay'

// 沿用 design/account-board/TradeStudy.tsx 的预留根数、播放速度和可见范围（2026-12-24）。
const LEAD = 2
export const TRADE_SPEEDS = [0.5, 1, 2, 4]
export const STEP_MS = 1000

export type ReplayTrade = Pick<
  BacktestTrade,
  | 'side'
  | 'entryTime'
  | 'exitTime'
  | 'entryPrice'
  | 'exitPrice'
  | 'pnl'
  | 'quantity'
  | 'open'
  | 'exitReason'
  | 'exitTrigger'
> & { id: string | number }

export function tradeReplay(bars: readonly Bar[], settings: Settings, trade: ReplayTrade) {
  const { entryTime, exitTime, exitPrice } = trade
  if (trade.open || exitTime === null || exitPrice === null || exitTime < entryTime) return null
  // 报告和主图加载的历史长度可能不同。只认开盘时间，成交落在缺口时不能贴到上一根。
  const locate = (time: number) => {
    const open = barOpenAt(settings, time)
    return bars.findIndex((bar) => bar.time === open || bar.time === time)
  }
  const entry = locate(entryTime)
  const exit = locate(exitTime)
  if (entry < 0 || exit < entry) return null
  const start = Math.max(0, entry - LEAD)
  const count = Math.max(20, exit - start + 10)
  const to = exit + 2
  return {
    bars: bars.slice(0, exit + 1),
    range: { from: to - count, to },
    trade: { ...trade, exitTime, exitPrice },
    start,
    entry,
    exit,
    end: exit - start + (entry === exit ? 1 : 0),
  }
}

export type TradeReplay = NonNullable<ReturnType<typeof tradeReplay>>

export function replayFrame(replay: TradeReplay, step: number, precision?: number | null) {
  const { bars, trade, entry, exit, start, end } = replay
  const at = Math.min(start + step, exit)
  const done = step === end
  const long = trade.side === 'long'
  // 同根开平时多停一步，只在头部显示已知的进场成交。不能先画出这一根的收盘价或把箭头贴到前一根。
  const deferBar = at === exit && !done
  const fills: FillMarker[] = []
  if (at >= entry) {
    fills.push({
      id: 'entry',
      time: trade.entryTime,
      side: long ? 'buy' : 'sell',
      price: trade.entryPrice,
      text: formatPrice(trade.entryPrice, { precision }),
    })
  }
  let link: TradeLink | null = null
  if (done) {
    fills.push({
      id: 'exit',
      time: trade.exitTime,
      side: long ? 'sell' : 'buy',
      price: trade.exitPrice,
      text: formatPrice(trade.exitPrice, { precision }),
    })
    link = {
      id: String(trade.id),
      fromTime: trade.entryTime,
      fromPrice: trade.entryPrice,
      toTime: trade.exitTime,
      toPrice: trade.exitPrice,
      profit: trade.pnl >= 0,
    }
  }
  const time = done ? trade.exitTime : at === entry ? trade.entryTime : bars[at].time
  return { bars: bars.slice(0, deferBar ? at : at + 1), time, fills, link, deferBar }
}
