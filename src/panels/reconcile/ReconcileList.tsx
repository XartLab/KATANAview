// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { formatMoneyAmount } from '@katanaview/ledger'
import { formatDateTime } from '../../time/format'
import type { Leg, ListRow } from './reconcile-list-model'

// 对账列表（#1952，照 Xero 银行对账）：左边交易所，右边 KATANA；对上的打勾，没对上的写清哪边少了哪条、哪个字段两边各是多少。

export function ReconcileList({
  rows,
  venue,
  currency,
}: {
  rows: readonly ListRow[]
  venue: string
  currency: string
}) {
  const { t } = useLingui()
  const side = (leg: Leg) => (leg.side === 'buy' ? t`买` : t`卖`)
  const legText = (leg: Leg) =>
    t`${side(leg)} ${leg.qty} @ ${leg.price}` + (leg.fee ? t` · 费 ${formatFee(leg.fee, currency)}` : '')
  const fieldName = (field: string) =>
    field === 'qty' ? t`数量` : field === 'price' ? t`价格` : field === 'fee.currency' ? t`手续费币种` : t`手续费`
  return (
    <div className="kc-rc-list" role="table" aria-label={t`对账列表`}>
      <div className="kc-rc-list-head" role="row">
        <span role="columnheader">{venue}</span>
        <span role="columnheader" aria-hidden="true" />
        <span role="columnheader">KATANA</span>
      </div>
      {rows.length === 0 && <p className="kc-rc-list-empty">{t`这段时间没有成交。`}</p>}
      {rows.map((row) => (
        <div key={row.key} className={`kc-rc-row is-${row.state}`} role="row" data-state={row.state}>
          <span role="cell" className="kc-rc-leg">
            {row.theirs ? legText(row.theirs) : <em>{t`没有这一笔`}</em>}
          </span>
          <span role="cell" className="kc-rc-mark">
            {row.state === 'matched' ? '✓' : '≠'}
          </span>
          <span role="cell" className="kc-rc-leg">
            {row.ours ? legText(row.ours) : <em>{t`没有这一笔`}</em>}
          </span>
          <span role="cell" className="kc-rc-why">
            {row.instrument}
            {row.time !== null && ` · ${formatDateTime(row.time)}`}
            {row.state === 'only-theirs' && ` · ${t`KATANA 少了这一笔`}`}
            {row.state === 'only-ours' && ` · ${t`${venue} 没有这一笔`}`}
            {row.fields.map((field) => (
              <span key={field.field} className="kc-rc-field">
                {` · ${t`${fieldName(field.field)}：KATANA ${field.ours ?? '—'}，${venue} ${field.theirs ?? '—'}`}`}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  )
}

/** 「0.36 USDT」这样的一段手续费：数额按账户币种的写法排。 */
function formatFee(fee: string, currency: string): string {
  const [amount, ccy] = fee.split(' ')
  return ccy === currency ? formatMoneyAmount(amount, ccy) : fee
}
