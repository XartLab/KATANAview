// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { dec } from '@katanaview/ledger'
import type { CloseAsk } from '@katanaview/market/wire/trading'
import type { ExecutionClient, ExecutionResult } from '../../execution/client'
import { TextInput } from '../../ui/TextInput'

// 现货平仓要人定卖多少：交易所只有余额，分不出哪些是在这里买的、哪些是原来就有的。
// 打开时先问服务现在的数，确认时原样带回去；服务发单前再读一次，变了就换成新的数重新问。

export type SpotAsk = Extract<CloseAsk, { kind: 'spot' }>
type Target = { accountId: string; instrument: string }

/** 默认卖多少：两个数里小的；成交没核全时软件记的不准，不替人填。 */
const suggested = (ask: SpotAsk): string =>
  !ask.sure ? '' : dec(ask.booked).lt(ask.available) ? ask.booked : ask.available

export function useSpotSale(execution: ExecutionClient, target: Target | null) {
  const [ask, setAsk] = useState<SpotAsk | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [qty, setQty] = useState('')
  const show = (next: SpotAsk) => {
    setAsk(next)
    setQty(suggested(next))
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
    // oxlint-disable-next-line react/exhaustive-deps
  }, [execution, accountId, instrument])
  const typed = /^\d*\.?\d+$/.test(qty.trim()) ? dec(qty.trim()) : null
  return {
    ask,
    failed,
    qty,
    setQty,
    over: ask !== null && typed !== null && typed.gt(ask.available),
    ready: ask !== null && typed !== null && typed.gt(0) && typed.lte(ask.available),
    async sell(): Promise<ExecutionResult> {
      if (!target || !ask || !typed) return { ok: false, code: 'invalid', message: failed ?? '' }
      const { booked, available } = ask
      const result = await execution.close(target.accountId, target.instrument, {
        spot: { qty: typed.toFixed(), booked, available },
      })
      if (!result.ok && result.ask?.kind === 'spot') show(result.ask)
      return result
    },
  }
}

export function SpotSaleFields({ sale }: { sale: ReturnType<typeof useSpotSale> }) {
  const { t } = useLingui()
  const { ask } = sale
  if (sale.failed !== null)
    return (
      <p className="kc-pb-plan-sub" role="alert">
        {sale.failed}
      </p>
    )
  if (!ask) return <p className="kc-pb-plan-sub">{t`正在向 OKX 核对能卖多少…`}</p>
  return (
    <>
      <p className="kc-pb-sentence">
        {t`软件记的是这里买了 ${ask.booked} ${ask.ccy}，OKX 上可用 ${ask.available} ${ask.ccy}，要卖多少？`}
      </p>
      {!ask.sure && (
        <p className="kc-pb-plan-sub">{t`成交还没核全，软件记的数不一定准，所以没有替你填；请自己核对后填。`}</p>
      )}
      <TextInput
        size="sm"
        inputMode="decimal"
        aria-label={t`卖出数量`}
        aria-invalid={sale.qty !== '' && !sale.ready}
        placeholder={t`数量，不超过 ${ask.available}`}
        value={sale.qty}
        onChange={(event) => sale.setQty(event.target.value)}
      />
      {sale.over && <p className="kc-pb-plan-sub">{t`超过 OKX 上可用的 ${ask.available} ${ask.ccy}`}</p>}
      {dec(ask.tied).gt(0) && (
        <p className="kc-pb-plan-sub">{t`其中 ${ask.tied} ${ask.ccy} 被挂着的卖单占着，卖得多了会先撤掉它们。`}</p>
      )}
    </>
  )
}
