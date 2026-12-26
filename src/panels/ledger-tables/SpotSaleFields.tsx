// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { dec } from '@katanaview/ledger'
import { TextInput } from '../../ui/TextInput'
import type { useSpotSale } from './use-spot-sale'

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
