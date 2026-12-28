// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { useReplay } from '../../connections/sources/data-sources'
import { replayFollows } from '../../connections/sources/replay'
import { datasetProvider, type DatasetChoices } from '../../connections/sources/sources'
import { SCREENER_DATASET } from './screener-model'

// 筛选器取数：按「数据集来源」的选择找提供 crypto.tickers 的连接（#450），打开时取一次，之后按自动刷新的间隔再取；
// 连接、来源、间隔、全部图表的回放（开始、换一段、退出）变了重来：取表的方法跟着回放换，退出回放后不再拿已结束那一段的去取（PR #2642 评审）。取不到时留着上一张表（标明是旧的）并写原因，不清空成 0（决策记录 0005）。

export type TickersState = {
  /** 提供它的连接（service:<id>）；没有连接提供是 null。 */
  source: string | null
  table: DatasetTable | null
  /** 最近一次没取到的原因；取到了就清掉。 */
  error: string | null
  loading: boolean
}

const reasonOf = (error: unknown): string => {
  const reason = (error as { reason?: { text?: unknown } } | null)?.reason
  if (typeof reason?.text === 'string' && reason.text) return reason.text
  return error instanceof Error ? error.message : String(error)
}

export function useTickers(
  connections: readonly string[],
  choices: DatasetChoices,
  /** 自动刷新的间隔；null 是不刷新（只在打开、换来源时取）。 */
  refreshMs: number | null,
  /** 服务的数据源列表到了要重找（列表本身不在这里读）。 */
  revision: unknown,
): TickersState {
  const source = datasetProvider(SCREENER_DATASET, connections, choices)?.source ?? null
  const replay = useReplay()
  const replaySession = replayFollows(replay) ? replay.session : null
  const [state, setState] = useState<TickersState>({ source, table: null, error: null, loading: source !== null })
  // 来源换了：旧表不是这个来源的，丢掉（渲染时调整，不在 effect 里）。
  if (state.source !== source) setState({ source, table: null, error: null, loading: source !== null })

  useEffect(() => {
    const provider = datasetProvider(SCREENER_DATASET, connections, choices)
    if (!provider) return
    const controller = new AbortController()
    const load = () => {
      setState((current) => ({ ...current, loading: true }))
      provider.query(SCREENER_DATASET, {}, controller.signal).then(
        (table) => {
          if (!controller.signal.aborted) setState({ source: provider.source, table, error: null, loading: false })
        },
        (error: unknown) => {
          if (!controller.signal.aborted)
            setState((current) => ({ ...current, error: reasonOf(error), loading: false }))
        },
      )
    }
    load()
    const timer = refreshMs === null ? undefined : setInterval(load, refreshMs)
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [connections, choices, refreshMs, revision, replaySession])

  return state
}
