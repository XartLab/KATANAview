// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { dec } from '@katanaview/ledger'
import type { CloseAsk, SpotSale } from '@katanaview/market/wire/trading'
import type { ExecutionClient, ExecutionResult } from '../../execution/client'

// 现货平仓要人定卖多少：交易所只有余额，分不出哪些是在这里买的、哪些是原来就有的。
// 打开时先问服务现在的数，确认时原样带回去；服务发单前再读一次，变了就换成新的数重新问。

export type SpotAsk = Extract<CloseAsk, { kind: 'spot' }>
type Target = { accountId: string; instrument: string }

/** 挂着的卖单不撤，它们占着的就卖不到。 */
export const mostOf = (ask: SpotAsk, cancel: boolean): string =>
  cancel ? ask.available : dec(ask.available).minus(ask.tied).toFixed()
/** 确认的请求：框里写的原样带回去。 */
export const saleOf = (ask: SpotAsk, qty: string, cancel: boolean): SpotSale => ({
  qty,
  booked: ask.booked,
  available: ask.available,
  orders: ask.orders.map(({ id }) => id),
  cancel,
})

export function useSpotSale(execution: ExecutionClient, target: Target | null) {
  const [ask, setAsk] = useState<SpotAsk | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  // 永远不替人填：哪些币是在这里买的只有人知道
  const [qty, setQty] = useState('')
  const [cancel, setCancel] = useState(true)
  const show = (next: SpotAsk) => {
    setAsk(next)
    setQty('')
    setCancel(true)
  }
  const take = (result: ExecutionResult) => {
    if (result.ok) return
    if (result.ask?.kind === 'spot') show(result.ask)
    else setFailed(result.message)
  }
  const accountId = target?.accountId
  const instrument = target?.instrument
  useEffect(() => {
    if (accountId === undefined || instrument === undefined) return
    let gone = false
    void execution.close(accountId, instrument).then((result) => {
      if (!gone) take(result)
    })
    return () => {
      gone = true
    }
  }, [execution, accountId, instrument])
  const typed = /^\d*\.?\d+$/.test(qty.trim()) ? dec(qty.trim()) : null
  const most = ask ? mostOf(ask, cancel) : '0'
  return {
    ask,
    failed,
    most,
    cancel,
    setCancel,
    /** 留着的卖单全成交会再卖多少。 */
    later: (ask?.orders ?? []).reduce((sum, order) => sum.plus(order.qty), dec('0')).toFixed(),
    qty,
    setQty,
    over: ask !== null && typed !== null && typed.gt(most),
    ready: ask !== null && typed !== null && typed.gt(0) && typed.lte(most),
    async sell(): Promise<ExecutionResult> {
      if (!target || !ask || !typed) return { ok: false, code: 'invalid', message: failed ?? '' }
      const result = await execution.close(target.accountId, target.instrument, {
        spot: saleOf(ask, typed.toFixed(), cancel),
      })
      if (!result.ok && result.ask?.kind === 'spot') show(result.ask)
      return result
    },
  }
}
