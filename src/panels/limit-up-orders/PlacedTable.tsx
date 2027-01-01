// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { limitUpPremium } from '@katanaview/market/cn-limit-up-orders'
import { RuleInfo } from '../../analysis/adapters/RuleInfo'
import type { LimitUpState } from '../../execution/client'
import { premiumText, priceText, qtyText, type Draft } from './limit-up-model'

/** 下过的草稿：委托、成交，和成交的票次日开盘、收盘相对成交均价的溢价。 */
export function PlacedTable({ state }: { state: LimitUpState }) {
  const { t } = useLingui()
  const placed = state.drafts.filter((draft) => draft.state === 'placed' || draft.state === 'placing').reverse()
  return (
    <section className="kc-lu-block" aria-label={t`下过的`}>
      <h3>
        {t`下过的`}
        <RuleInfo
          text={t`没有逐笔排队数据，模拟盘按保守规则成交：封着只排队，打开了才按当时的价成交。排到了的成交这里没有，炸板时反而容易买到，所以结果偏悲观。`}
        />
      </h3>
      {placed.length === 0 ? (
        <p className="kc-lu-dim">{t`还没有下过。`}</p>
      ) : (
        <div className="kc-lu-scroll">
          <table className="kc-lu-table">
            <thead>
              <tr>
                <th>{t`下单日`}</th>
                <th>{t`股票`}</th>
                <th>{t`委托`}</th>
                <th>{t`成交`}</th>
                <th title={t`次日开盘价 ÷ 成交均价 − 1，不含费用；次日停牌的顺延到复牌那天`}>{t`次日开盘溢价`}</th>
                <th title={t`次日收盘价 ÷ 成交均价 − 1，不含费用；次日停牌的顺延到复牌那天`}>{t`次日收盘溢价`}</th>
              </tr>
            </thead>
            <tbody>
              {placed.map((draft) => (
                <PlacedRow key={draft.id} draft={draft} fills={state.fills} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function PlacedRow({ draft, fills }: { draft: Draft; fills: LimitUpState['fills'] }) {
  const { t } = useLingui()
  const fill = fills.find((item) => item.order === draft.order)
  const average = fill && Number(fill.filled) > 0 ? fill.avgPrice : null
  const qty = qtyText(draft.ticket.qty)
  const price = priceText(draft.ticket.price)
  const waiting: Record<string, string> = {
    working: draft.mode === 'queue' ? t`排着队，还没成交` : t`挂着，还没成交`,
    canceled: t`撤了，没成交`,
    rejected: t`被拒`,
    expired: t`过期，没成交`,
  }
  const trouble =
    draft.state === 'placing'
      ? t`待核实：结果未知，先到委托里看`
      : !fill
        ? t`待核实：台账里找不到这张委托`
        : fill.trouble === 'unverified'
          ? t`待核实：重启后没接回撮合，不会再成交，先到委托里看`
          : fill.trouble === 'overdue'
            ? t`过了收盘还没撤掉，每 30 秒再撤一次`
            : fill.trouble === 'feed'
              ? t`撮合行情断了，恢复后再撮合`
              : null
  const filled = () => {
    const got = qtyText(fill!.filled)
    const at = priceText(average!)
    return fill!.state === 'filled' ? t`${got} 股 × ${at}` : t`只成交 ${got} 股 × ${at}`
  }
  const premium = (value: string | null | undefined) => {
    if (average === null) return '—'
    if (value == null) return t`还没到`
    const change = limitUpPremium(value, average)
    return <span className={change > 0 ? 'is-up' : change < 0 ? 'is-down' : undefined}>{premiumText(change)}</span>
  }
  return (
    <tr>
      <td className="kc-lu-num">{draft.day.slice(5)}</td>
      <td>
        {draft.name} <span className="kc-lu-num">{draft.symbol}</span>
      </td>
      <td className="kc-lu-num">{t`${qty} 股 × ${price}`}</td>
      <td>
        {average !== null ? filled() : fill && fill.trouble === null ? (waiting[fill.state] ?? '—') : null}
        {trouble !== null && <span className="kc-lu-warn">{trouble}</span>}
      </td>
      <td className="kc-lu-num">{premium(draft.next?.open)}</td>
      <td className="kc-lu-num">{premium(draft.next?.close)}</td>
    </tr>
  )
}
