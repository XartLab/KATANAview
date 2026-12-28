// SPDX-License-Identifier: AGPL-3.0-only
import type { CnMinuteReplayParams } from '@katanaview/market/wire/cn/minute-signals'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { useEffect, useRef, useState } from 'react'
import type { AnalysisEnv } from './functions'

// 「分钟信号」的回放取数（#3043）：点了「回放」才取 cn.minuteReplay 一次（数据集的刷新是 once），走跟 query 同一个数据源（env.dataset）。
// 不放进定义里的 query：参数一改就重取，一次最多 200 只 × 60 天，改阈值时每敲一个字都取一遍不划算。再点一次「回放」中止上一次。

export type ReplayRun =
  | { status: 'idle' }
  | { status: 'running'; params: CnMinuteReplayParams; startedAt: number }
  | { status: 'done'; params: CnMinuteReplayParams; rows: DatasetRow[]; asOf: number; provider: string }
  | { status: 'error'; params: CnMinuteReplayParams; message: string }
  /** 没有连接提供这个数据集。 */
  | { status: 'missing' }

const DATASET = 'cn.minuteReplay'

export function useMinuteReplay(env: AnalysisEnv): { run: ReplayRun; start: (params: CnMinuteReplayParams) => void } {
  const [run, setRun] = useState<ReplayRun>({ status: 'idle' })
  const current = useRef<AbortController | null>(null)
  useEffect(() => () => current.current?.abort(), [])

  const start = (params: CnMinuteReplayParams) => {
    current.current?.abort()
    const provider = env.dataset(DATASET)
    if (!provider) {
      setRun({ status: 'missing' })
      return
    }
    const controller = new AbortController()
    current.current = controller
    setRun({ status: 'running', params, startedAt: Date.now() })
    provider
      .query(DATASET, params, controller.signal)
      .then((table) => {
        if (controller.signal.aborted) return
        setRun({ status: 'done', params, rows: table.rows, asOf: table.asOf, provider: table.source.provider })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const reason = (error as { reason?: { text?: unknown } } | null)?.reason?.text
        const message =
          typeof reason === 'string' && reason ? reason : error instanceof Error ? error.message : String(error)
        setRun({ status: 'error', params, message })
      })
  }
  return { run, start }
}
