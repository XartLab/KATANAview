// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react'
import { closePipelineClient, type PipelineState } from '../../connections/sources/close-pipeline'
import { pollMs } from './close-pipeline-model'

// 「数据 › 盘后」的数据（#2998）：切到这一页读一次，之后在跑时每秒读、没在跑时每分钟读（close-pipeline-model.ts 的依据）；
// 点「现在跑」后立刻再读。本机服务连不上时留着最后一次的结果，写明停在什么时候。

export type ClosePipelineView = {
  state: PipelineState | null
  /** 读到的时刻（本机时钟）；还没读到是 null。 */
  at: number | null
  /** 最近一次读不到（没连上本机服务）。 */
  failed: boolean
  /** 「现在跑」（不给日子是最近一个收了盘的交易日）或记录上的「重跑」：回服务的原因码（busy、invalid_date、offline），成功是 null。 */
  start: (date?: string) => Promise<string | null>
}

export function useClosePipeline(): ClosePipelineView {
  const [state, setState] = useState<PipelineState | null>(null)
  const [at, setAt] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const [nonce, setNonce] = useState(0)
  const alive = useRef(true)

  const read = useCallback(async (): Promise<PipelineState | null> => {
    const next = await closePipelineClient.get()
    if (!alive.current) return null
    setFailed(next === null)
    if (next) {
      setState(next)
      setAt(Date.now())
    }
    return next
  }, [])

  // 每读一次按结果定下一次多久以后读（在跑 1 秒、没在跑 1 分钟）；nonce 变了（点了「现在跑」）马上读。
  useEffect(() => {
    alive.current = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let stopped = false
    const loop = async () => {
      const next = await read()
      if (stopped) return
      timer = setTimeout(() => void loop(), pollMs(next))
    }
    void loop()
    return () => {
      stopped = true
      alive.current = false
      if (timer) clearTimeout(timer)
    }
  }, [read, nonce])

  const start = useCallback(async (date?: string) => {
    const reply = await closePipelineClient.start(date)
    setNonce((value) => value + 1)
    return reply.ok ? null : reply.error
  }, [])

  return { state, at, failed, start }
}
