// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'
import type { MarginEstimate, MarginSettingView } from '@katanaview/market/wire'
import type { ExecutionClient, OrderRequest } from '../../execution/client'

// 下单面板的杠杆行与估算块读的保证金数据（决策记录 0026）：规则、账户余额、强平价都在服务里的网关算，这里隔一小会儿问一次
// （表单一改、最新价一变就重问，去抖），问到之前显示上一次的，没问到过就是 null（不猜）。
// 分成两个钩子：设置（杠杆、保证金模式）要先读到，数量单位「保证金」才换算得了，估算再用换算出的数量去问（#1044）。

const DEBOUNCE_MS = 200

/** 一个账户在一个品种上的杠杆与保证金模式；不是永续合约是 null。reload：改了杠杆或模式以后重读（#1043）。 */
export function useMarginSetting(
  execution: ExecutionClient,
  account: string,
  instrument: string,
): { setting: MarginSettingView | null; reload: () => void } {
  const [read, setRead] = useState<{ key: string; setting: MarginSettingView | null }>({ key: '', setting: null })
  const [nonce, setNonce] = useState(0)
  const key = JSON.stringify([account, instrument])
  const fetchSetting = useEffectEvent(async () => {
    const asked = await execution.margin.setting(account, instrument)
    return asked.ok && 'setting' in asked ? asked.setting : null
  })
  useEffect(() => {
    let current = true
    void fetchSetting().then((setting) => {
      if (current) setRead({ key, setting })
    })
    return () => {
      current = false
    }
  }, [key, nonce])
  // 换了品种或账户，上一个品种的设置不能留着
  return { setting: read.key === key ? read.setting : null, reload: () => setNonce((count) => count + 1) }
}

/** 下单前的保证金估算（所需保证金、可用保证金、预估强平价）；请求、最新价或设置变了就重问。 */
export function useMarginEstimate(
  execution: ExecutionClient,
  request: OrderRequest | null,
  last: string | null,
  setting: MarginSettingView | null,
): MarginEstimate | null {
  const [read, setRead] = useState<MarginEstimate | null>(null)
  const key = JSON.stringify([request, last, setting?.mode, setting?.leverage])
  const fetchEstimate = useEffectEvent(async () => {
    if (!setting || !request) return null
    const estimated = await execution.margin.estimate(request)
    return estimated.ok && 'estimate' in estimated ? estimated.estimate : null
  })
  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      void fetchEstimate().then((value) => {
        if (current) setRead(value)
      })
    }, DEBOUNCE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [key])
  return setting ? read : null
}
