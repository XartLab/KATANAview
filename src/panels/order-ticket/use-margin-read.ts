// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { MarginEstimate, MarginSettingView } from '@katanaview/market/wire/trading'
import type { ExecutionClient, OrderRequest } from '../../execution/client'
import { useMarginAccount } from '../ledger-tables/use-margin-account'
import { ticketKey } from './ticket-actions'
import { onMarginChanged } from './margin-change'

// 下单面板的杠杆行与估算块读的保证金数据（决策记录 0026）：规则、账户余额、强平价都在服务里的网关算，这里隔一小会儿问一次
// （同一草稿的连续报价限频，沿用原有的 200 毫秒间隔），未取得有效估算时留空。
// 分成两个钩子：设置（杠杆、保证金模式）要先读到，数量单位「保证金」才换算得了，估算再用换算出的数量去问（#1044）。

const ESTIMATE_MS = 200

/** 一个账户在一个品种上的杠杆与保证金模式；不是永续合约是 null。reload：改了杠杆或模式以后重读（#1043）。 */
export function useMarginSetting(
  execution: ExecutionClient,
  account: string,
  instrument: string,
  connected: boolean,
): { setting: MarginSettingView | null; reload: () => void } {
  const [read, setRead] = useState<{ key: string; setting: MarginSettingView | null }>({ key: '', setting: null })
  const [nonce, setNonce] = useState(0)
  // 断线时留着读到的设置（重连再读一次）：票据照样写得出是哪个杠杆，不退回读取中
  const key = JSON.stringify([account, instrument])
  const fetchSetting = useEffectEvent(async () => {
    const asked = await execution.margin.setting(account, instrument)
    return asked.ok && 'setting' in asked ? asked.setting : null
  })
  useEffect(() => {
    if (!connected) return
    let current = true
    void fetchSetting().then((setting) => {
      if (current) setRead({ key, setting })
    })
    return () => {
      current = false
    }
  }, [key, nonce, connected])
  // 同一账户同一品种的另一个面板改了杠杆或模式：这里也重读
  useEffect(
    () =>
      onMarginChanged((changed, ref) => {
        if (changed === account && ref === instrument) setNonce((count) => count + 1)
      }),
    [account, instrument],
  )
  // 换了品种或账户，上一个品种的设置不能留着
  return { setting: read.key === key ? read.setting : null, reload: () => setNonce((count) => count + 1) }
}

// 同一草稿来新价只标记要再读，不重排计时器。最多一笔在途，慢回包期间只留一次刷新。
// 换草稿、清空或卸载后，即使再切回同一单，旧回包也不交付。
export function estimateReader(
  query: () => Promise<MarginEstimate | null>,
  receive: (key: string, value: MarginEstimate | null) => void,
) {
  let active: { key: string } | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let due = Date.now() + ESTIMATE_MS
  let running = false
  let pending = false

  const schedule = () => {
    if (!pending || running || timer !== undefined) return
    timer = setTimeout(
      async () => {
        timer = undefined
        const asked = active
        if (!asked) return
        pending = false
        running = true
        due = Date.now() + ESTIMATE_MS
        const value = await query().catch(() => null)
        running = false
        if (asked === active) receive(asked.key, value)
        schedule()
      },
      Math.max(0, due - Date.now()),
    )
  }
  return (key: string | null) => {
    if (key === null) {
      clearTimeout(timer)
      timer = undefined
      active = null
      pending = false
      return
    }
    if (active?.key !== key) active = { key }
    pending = true
    schedule()
  }
}

/** 估算只属于当前请求。数量为零时保留同账户同品种的可用额，允许滑块从零拖起（#1757）。 */
export function useMarginEstimate(
  execution: ExecutionClient,
  request: OrderRequest | null,
  last: string | null,
  setting: MarginSettingView | null,
  scope: { account: string; instrument: string },
): { estimate: MarginEstimate | null; availableBefore: string | null } {
  const [read, setRead] = useState<{ key: string; scope: string; value: MarginEstimate | null } | null>(null)
  // 账户里任何一样变了（别的仓位的价、成交、余额），服务会推一份新快照：预估跟着重取
  const snapshot = useMarginAccount(execution, setting ? scope.account : null)
  const scopeKey = ticketKey(scope.account, scope.instrument)
  const key = setting && request ? JSON.stringify([scopeKey, request, setting.mode, setting.leverage]) : null
  const fetchEstimate = useEffectEvent(async () => {
    if (!setting || !request) return null
    const estimated = await execution.margin.estimate(request, { mode: setting.mode, leverage: setting.leverage })
    return estimated.ok && 'estimate' in estimated ? estimated.estimate : null
  })
  const receive = useEffectEvent((asked: string, value: MarginEstimate | null) => {
    if (key === asked) setRead({ key, scope: scopeKey, value })
  })
  const reader = useRef<ReturnType<typeof estimateReader> | null>(null)
  useEffect(() => {
    const refresh = estimateReader(
      () => fetchEstimate(),
      (asked, value) => receive(asked, value),
    )
    reader.current = refresh
    return () => refresh(null)
  }, [])
  useEffect(() => {
    reader.current?.(key)
  }, [key, last, snapshot])
  const estimate = read?.key === key ? read.value : null
  const funds = !request && setting && read?.scope === scopeKey ? read.value : estimate
  return { estimate, availableBefore: funds?.availableBefore ?? null }
}
