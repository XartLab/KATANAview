// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react'
import { sharedEndpoint } from '../../connections/builtin-chat'
import { customSourcesClient, type CustomSourceSummary } from '../../connections/custom-sources'
import { dataStatusClient, type DataStatus, type DatasetStatus, type RateSnapshot } from '../../connections/data-status'

// 「数据」面板的数据：开面板时读一次，之后只在用户点「刷新」、重新取完、窗口重新回到前台时再读，不定时轮询
// （回补是事件驱动的，没有「多久变一次」的依据，定一个轮询间隔就是没有依据的数）。本机服务连不上时留着最后一次读到的，写明停在什么时候。
// 数据集操作（#2860）的进度流里带着限频计数与做完后的那一行，随到随换，也不轮询。

export type DataStatusState = {
  /** 还没读到过是 null。 */
  status: DataStatus | null
  /** 按配置接的数据源的清单（只用来列它们声明了什么）；读不到是 null。 */
  declared: readonly CustomSourceSummary[] | null
  /** 最近一次读不到（没连上本机服务）。 */
  failed: boolean
  updatedAt: number | null
  refresh: () => void
  /** 重新取完，把服务回的这一行换进来（不必整张重读）。 */
  replace: (dataset: DatasetStatus) => void
  /** 清除了：这一行拿掉（#2860）。 */
  remove: (id: string) => void
  /** 操作的进度里带回来的限频计数：换进这个来源的那一格（#2860）。 */
  setRate: (source: string, rate: RateSnapshot) => void
}

export function useDataStatus(): DataStatusState {
  const [status, setStatus] = useState<DataStatus | null>(null)
  const [declared, setDeclared] = useState<readonly CustomSourceSummary[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    let stopped = false
    void (async () => {
      const endpoint = await sharedEndpoint()
      const [next, sources] = await Promise.all([
        dataStatusClient.get(),
        endpoint ? customSourcesClient(endpoint).list() : Promise.resolve(null),
      ])
      if (stopped) return
      if (next) {
        setStatus(next)
        setUpdatedAt(Date.now())
      }
      setFailed(next === null)
      setDeclared(sources?.ok ? sources.value : null)
    })()
    return () => {
      stopped = true
    }
  }, [nonce])

  const refresh = useCallback(() => setNonce((value) => value + 1), [])
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  const replace = useCallback((dataset: DatasetStatus) => {
    setStatus((prev) =>
      prev ? { ...prev, datasets: prev.datasets.map((item) => (item.id === dataset.id ? dataset : item)) } : prev,
    )
  }, [])

  const remove = useCallback((id: string) => {
    setStatus((prev) => (prev ? { ...prev, datasets: prev.datasets.filter((item) => item.id !== id) } : prev))
  }, [])
  const setRate = useCallback((source: string, rate: RateSnapshot) => {
    setStatus((prev) => (prev ? { ...prev, rates: { ...prev.rates, [source]: rate } } : prev))
  }, [])

  return { status, declared, failed, updatedAt, refresh, replace, remove, setRate }
}
