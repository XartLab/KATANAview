// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  dataStatusClient,
  type DatasetOp,
  type DatasetStatus,
  type OpEvent,
  type OpInput,
  type OpResult,
  type RateSnapshot,
} from '../../connections/data-status'

// 「数据」面板每个数据集的操作状态（#2860）：一行同时只有一个操作（服务也只认一个），排队、进行、做完、失败都记在这一行名下，
// 按钮不挪，状态就地写。流里的限频计数与做完后的那一行交给 onRate / onDataset 换进表里；清除做完交给 onCleared 拿掉这一行。
// 面板关了（卸载）就断开所有在途的流，服务那边不再往后取。

export type OpPhase = 'queued' | 'running' | 'done' | 'failed'

export type OpState = {
  op: DatasetOp
  phase: OpPhase
  /** 排队时前面还有几个（含正在跑的）。 */
  ahead?: number
  progress?: { done: number; total: number; rows: number; days: number }
  result?: OpResult
  /** 失败：原因码（read_only、no_source、busy、offline……）与原文。 */
  error?: { code: string; reason?: string }
}

export type DatasetOps = {
  states: Readonly<Record<string, OpState>>
  run: (dataset: DatasetStatus, input: Omit<OpInput, 'schema' | 'instrument'>) => void
}

export function useDatasetOps(handlers: {
  onDataset: (dataset: DatasetStatus) => void
  onCleared: (dataset: DatasetStatus, state: OpState) => void
  onRate: (source: string, rate: RateSnapshot) => void
}): DatasetOps {
  const [states, setStates] = useState<Readonly<Record<string, OpState>>>({})
  const live = useRef(new Set<AbortController>())
  const latest = useRef(handlers)
  useEffect(() => {
    latest.current = handlers
  })
  useEffect(() => {
    const controllers = live.current
    return () => {
      for (const controller of controllers) controller.abort()
    }
  }, [])

  const run = useCallback<DatasetOps['run']>((dataset, input) => {
    const id = dataset.id
    const set = (next: OpState) => setStates((prev) => ({ ...prev, [id]: next }))
    let state: OpState = { op: input.op, phase: 'running' }
    set(state)
    const controller = new AbortController()
    live.current.add(controller)
    const onEvent = (event: OpEvent) => {
      if (controller.signal.aborted) return
      if ('rate' in event && event.rate && dataset.source) latest.current.onRate(dataset.source, event.rate)
      switch (event.type) {
        case 'queued':
          state = { ...state, phase: 'queued', ahead: event.ahead }
          break
        case 'started':
          state = { op: state.op, phase: 'running' }
          break
        case 'progress':
          state = { ...state, phase: 'running', progress: event }
          break
        case 'done': {
          const failed = (event.result.kind === 'sync' || event.result.kind === 'extend') && event.result.failed
          state = { ...state, phase: failed ? 'failed' : 'done', result: event.result }
          if (event.dataset) latest.current.onDataset(event.dataset)
          break
        }
        case 'error':
          state = { ...state, phase: 'failed', error: { code: event.error, reason: event.reason } }
      }
      set(state)
    }
    void dataStatusClient
      .run({ ...input, schema: dataset.schema, instrument: dataset.instrument }, onEvent, controller.signal)
      .then((end) => {
        live.current.delete(controller)
        if (end.type === 'done' && end.result.kind === 'clear') latest.current.onCleared(dataset, state)
      })
  }, [])

  return { states, run }
}

export const isBusy = (state: OpState | undefined) => state?.phase === 'queued' || state?.phase === 'running'
