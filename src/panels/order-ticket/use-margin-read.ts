// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'
import type { MarginEstimate, MarginSettingView } from '@katanaview/market/wire'
import type { ExecutionClient, OrderRequest } from '../../execution/client'

// 下单面板的杠杆行与估算块读的保证金数据（决策记录 0026）：规则、账户余额、强平价都在服务里的网关算，这里隔一小会儿问一次
// （表单一改、最新价一变就重问，去抖），问到之前显示上一次的，没问到过就是 null（不猜）。

const DEBOUNCE_MS = 200

type Read = { setting: MarginSettingView | null; estimate: MarginEstimate | null }
const NONE: Read = { setting: null, estimate: null }

export function useMarginRead(
  execution: ExecutionClient,
  account: string,
  instrument: string,
  request: OrderRequest | null,
  last: string | null,
): Read & { reload: () => void } {
  const [read, setRead] = useState<{ key: string; value: Read }>({ key: '', value: NONE })
  // 改了杠杆或保证金模式后要重读：把计数放进 key，key 一变就重问（#1043）
  const [nonce, setNonce] = useState(0)
  const key = JSON.stringify([account, instrument, request, last, nonce])
  const fetchRead = useEffectEvent(async (): Promise<Read> => {
    const asked = await execution.margin.setting(account, instrument)
    const setting = asked.ok && 'setting' in asked ? asked.setting : null
    if (!setting || !request) return { setting, estimate: null }
    const estimated = await execution.margin.estimate(request)
    return { setting, estimate: estimated.ok && 'estimate' in estimated ? estimated.estimate : null }
  })
  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      void fetchRead().then((value) => {
        if (current) setRead({ key, value })
      })
    }, DEBOUNCE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [key])
  return { ...read.value, reload: () => setNonce((count) => count + 1) }
}
