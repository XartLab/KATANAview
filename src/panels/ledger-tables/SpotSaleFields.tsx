// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { TextInput } from '../../ui/TextInput'
import { CloseOrders } from './CloseOrders'
import type { useSpotSale } from './use-spot-sale'

export function SpotSaleFields({
  sale,
  instrument,
  exchange,
}: {
  sale: ReturnType<typeof useSpotSale>
  instrument: string
  /** 哪一家的余额：同时连着几家时要看得出来。 */
  exchange: string
}) {
  const { t } = useLingui()
  const { ask, most } = sale
  if (sale.failed !== null)
    return (
      <p className="kc-pb-plan-sub" role="alert">
        {sale.failed}
      </p>
    )
  if (!ask) return <p className="kc-pb-plan-sub">{t`正在向 ${exchange} 核对能卖多少…`}</p>
  return (
    <>
      <p className="kc-pb-sentence">
        {t`软件记的是这里买了 ${ask.booked} ${ask.ccy}，${exchange} 上可用 ${most} ${ask.ccy}，要卖多少？`}
      </p>
      {!ask.sure && <p className="kc-pb-plan-sub">{t`成交还没核全，软件记的数不一定准。`}</p>}
      <div className="kc-pb-fill">
        <TextInput
          size="sm"
          inputMode="decimal"
          aria-label={t`卖出数量`}
          aria-invalid={sale.qty !== '' && !sale.ready}
          placeholder={t`数量，不超过 ${most}`}
          value={sale.qty}
          onChange={(event) => sale.setQty(event.target.value)}
        />
        <Button
          size="sm"
          disabled={!Number(ask.booked)}
          onClick={() => sale.setQty(ask.booked)}
        >{t`填 ${ask.booked}`}</Button>
        <Button size="sm" disabled={!Number(most)} onClick={() => sale.setQty(most)}>{t`填 ${most}`}</Button>
      </div>
      {sale.over && <p className="kc-pb-plan-sub">{t`超过 ${exchange} 上可用的 ${most} ${ask.ccy}`}</p>}
      {ask.orders.length > 0 && (
        <>
          <Checkbox checked={sale.cancel} onChange={sale.setCancel}>
            {t`先撤掉挂着的 ${ask.orders.length} 张卖单`}
          </Checkbox>
          <CloseOrders orders={ask.orders} instrument={instrument} label={t`挂着的卖单`} />
          {!sale.cancel && (
            <p className="kc-pb-plan-sub">{t`不撤的话，它们之后还可能再卖 ${sale.later} ${ask.ccy}。`}</p>
          )}
        </>
      )}
      {ask.unread && <p className="kc-pb-plan-sub">{t`交易所的挂单没读全，可能还有没列出来的卖单。`}</p>}
    </>
  )
}
