// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { cashText, clockOf, modeText, priceText, qtyText, reasonText, type Draft } from './limit-up-model'

/** 一张草稿写了什么：列表与确认框同一份，两处看到的数一样。 */
export function DraftFacts({ draft }: { draft: Draft }) {
  const { t } = useLingui()
  const { ticket, quote } = draft
  const { lotMin, lotStep } = ticket
  const price = priceText(ticket.price)
  const qty = qtyText(ticket.qty)
  const cash = cashText(ticket.cash)
  const fees = cashText(ticket.fees)
  const last = priceText(quote.last)
  const up = priceText(quote.limitUp)
  const down = priceText(quote.limitDown)
  const quoted = clockOf(quote.at)
  const table = clockOf(draft.asOf)
  const until = clockOf(draft.validUntil)
  return (
    <div className="kc-lu-facts">
      <p className="kc-lu-order">
        <strong>{draft.name}</strong>
        <span className="kc-lu-num">{draft.symbol}</span>
        <span className="kc-lu-tag">{modeText(draft.mode)}</span>
        <span className="kc-lu-num is-main">{t`买 ${qty} 股 × ${price}`}</span>
        <span className="kc-lu-num">{t`占用 ${cash} 元，含费用 ${fees}`}</span>
      </p>
      <p className="kc-lu-dim">{draft.reasons.map(reasonText).join(' · ')}</p>
      <p className="kc-lu-dim">
        {quote.sealed ? t`最新 ${last}，封着` : t`最新 ${last}，没封`} · {t`涨停 ${up}，跌停 ${down}`} ·{' '}
        {lotMin === lotStep ? t`${lotMin} 股一手，整手` : t`${lotMin} 股起、每次加 ${lotStep} 股，合规`} ·{' '}
        {ticket.settlement === 'T+1' ? t`T+1，下一个交易日才能卖` : t`T+0，当天能卖`}
      </p>
      <p className="kc-lu-dim">{t`行情 ${quoted} · 选票的表 ${table} · 有效到 ${until}`}</p>
    </div>
  )
}
