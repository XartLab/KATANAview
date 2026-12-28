// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react'
import { dataHealthClient, type DataHealth } from '../../connections/sources/data-health'

// 「数据 › 体检」的数据（#2787）：切到这一页跑一次，之后只在用户点「重新体检」、换了品种、批量重取完时再跑，不定时轮询
// （同「数据集」页：回补是事件驱动的，没有「多久变一次」的依据）。本机服务连不上时留着最后一次的结果，写明停在什么时候。

export type DataHealthState = {
  /** 还没跑完过是 null。 */
  health: DataHealth | null
  /** 正在跑（第一次或重新体检）。 */
  running: boolean
  /** 最近一次读不到（没连上本机服务）。 */
  failed: boolean
  rerun: () => void
}

export function useDataHealth(instrument: string | null): DataHealthState {
  const [health, setHealth] = useState<DataHealth | null>(null)
  const [nonce, setNonce] = useState(0)
  // 哪一次请求回来了、回来的是不是读不到：跟当前的请求键对不上就是还在跑（不在 effect 里同步设「在跑」）
  const [answered, setAnswered] = useState<{ key: string; failed: boolean } | null>(null)
  const key = `${instrument ?? ''}|${nonce}`

  useEffect(() => {
    let stopped = false
    void dataHealthClient.get(instrument ? { instrument } : {}).then((next) => {
      if (stopped) return
      if (next) setHealth(next)
      setAnswered({ key, failed: next === null })
    })
    return () => {
      stopped = true
    }
  }, [instrument, key])

  const rerun = useCallback(() => setNonce((value) => value + 1), [])
  return { health, running: answered?.key !== key, failed: answered?.failed ?? false, rerun }
}
