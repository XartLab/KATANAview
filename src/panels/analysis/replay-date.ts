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

// 看板跟着 A 股回放走（#2396）：A 股的数据集（连板天梯、涨停池、情绪……）按交易日取，回放开着、这个面板跟着走时，交易日取回放时刻**已经收盘的最近一个交易日**，
// 工具条上选的交易日让位给回放。数据集给的是那一天收盘后的样子，所以回放时刻在 D 日 15:00（北京）之前（盘前、盘中）取 D 的上一个交易日，
// 15:00 之后才取 D，休市日取上一个交易日：不把后来才有的数当成当时就有（决策记录 0030、不变量清单「数据」组）。
// 分钟级的盘面（盘中某一刻的梯队）要等分钟线入库（#2367）。追上现在了就不跟，回到实时。
// 面板跟不跟：全部图表的回放时才跟（单图的回放只有发起的那张图跟，Replay.owner）。

const BEIJING = 8 * 3_600_000
/** 15:00（北京）：A 股收盘，这一刻起当天的数据集才是「已经收盘」的。 */
const CLOSE_MINUTES = 15 * 60

/**
 * 上游只给当天的数据集（市场宽度的分布与家数、市场状态条里的涨跌家数）：带 date 参数，但上游往日不给，拿到的还是今天的（J10 第 4 步的 fixme，#2167 做了往日存档再放开）。
 * 用到它们的工具在回放里写「只有现在的数据」，不显示。
 */
export const TODAY_ONLY_DATASETS: ReadonlySet<string> = new Set(['cn.breadth'])

/** 回放时刻所在的 A 股「已收盘的最近一个交易日」（'YYYY-MM-DD'）；这个面板不跟回放、或已追上现在是 null。 */
export function replayTradeDate(replay: Replay | null, panelId: string, wall: number): string | null {
  if (!replayFollows(replay, panelId) || caughtUp(replay, wall)) return null
  const local = new Date(replayTime(replay, wall) + BEIJING)
  const date = local.toISOString().slice(0, 10)
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes()
  return isTradingDay(date, 'cn') && minutes >= CLOSE_MINUTES ? date : previousTradingDay(date, 'cn')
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
