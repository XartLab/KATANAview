// SPDX-License-Identifier: AGPL-3.0-only
import { previousTradingDay, isTradingDay } from '@katanaview/market/rules'
import { useSyncExternalStore } from 'react'
import {
  caughtUp,
  currentReplay,
  replayFollows,
  replayTime,
  subscribeReplay,
  type Replay,
} from '../../connections/replay'

// 看板跟着 A 股回放走（#2396）：A 股的数据集（连板天梯、涨停池、情绪……）按交易日取，回放开着、这个面板跟着走时，交易日就是回放时刻所在的那一天
// （不是交易日的往前找上一个交易日），工具条上选的交易日让位给回放。这是日级的：数据集给的是那一天收盘后的样子，
// 回放到盘中（例如 10:30）看到的是那一天收盘的盘面，不是 10:30 的；分钟级的盘面要等分钟线入库（#2367）。追上现在了就不跟，回到实时。
// 面板跟不跟：全部图表的回放时才跟（单图的回放只有发起的那张图跟，Replay.owner）。

const BEIJING = 8 * 3_600_000

/** 回放时刻所在的 A 股交易日（'YYYY-MM-DD'）；这个面板不跟回放、或已追上现在是 null。 */
export function replayTradeDate(replay: Replay | null, panelId: string, wall: number): string | null {
  if (!replayFollows(replay, panelId) || caughtUp(replay, wall)) return null
  const date = new Date(replayTime(replay, wall) + BEIJING).toISOString().slice(0, 10)
  return isTradingDay(date, 'cn') ? date : previousTradingDay(date, 'cn')
}

/** 回放里的交易日一天一变：放着时每秒看一眼，值没变不重画。 */
const subscribe = (listener: () => void) => {
  const stop = subscribeReplay(listener)
  const timer = setInterval(() => currentReplay() && listener(), 1000)
  return () => {
    stop()
    clearInterval(timer)
  }
}

export const useReplayTradeDate = (panelId: string): string | null =>
  useSyncExternalStore(
    subscribe,
    () => replayTradeDate(currentReplay(), panelId, Date.now()),
    () => null,
  )
