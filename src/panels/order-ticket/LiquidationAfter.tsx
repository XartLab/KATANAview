// SPDX-License-Identifier: AGPL-3.0-only
import { computeSizing, type OrderTicketLabels, type SizingMode } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { dec, formatSignedPercent, type Side } from '@katanaview/ledger'
import type { MarginEstimate, MarginSettingView } from '@katanaview/market/wire/trading'
import type { ExecutionClient, OrderRequest } from '../../execution/client'
import {
  distanceText,
  estimateLiquidation,
  liquidationHint,
  liquidationText,
  stoppedText,
} from '../ledger-tables/position-risk'
import type { readPaperFields } from './use-paper-chart'
import { useMarginAccount } from '../ledger-tables/use-margin-account'
import { useMarginEstimate } from './use-margin-read'

type Sizing = Omit<Parameters<typeof computeSizing>[0], 'side' | 'price' | 'mode' | 'amount' | 'leverage'>

/**
 * 这张单成交后整个仓位的强平价，多空各一格。KatanaUI 票据自带的那一格不用：它只会逐仓的算法，全仓账户按它会写出离现价 4.5% 的假数。
 * 数从服务的 margin.estimate 来，跟成交后仓位表里的是同一套算法。
 */
export function LiquidationAfter({
  execution,
  account,
  instrument,
  setting,
  fields,
  price,
  last,
  book,
  sizing,
  labels,
  places,
}: {
  execution: ExecutionClient
  account: string
  instrument: string
  /** 票据里现在选的模式与杠杆，可能还没存进账户。 */
  setting: MarginSettingView
  fields: ReturnType<typeof readPaperFields>
  price: string
  last: string | null
  book: { bid: number | null; ask: number | null }
  sizing: Sizing
  labels: OrderTicketLabels
  places: number | null
}) {
  const { t } = useLingui()
  const requestOf = (side: Side): OrderRequest | null => {
    if (!fields) return null
    const mode = (Object.keys(labels.sizingModes) as SizingMode[]).find(
      (item) => labels.sizingModes[item] === fields.unit,
    )
    const entry = fields.market ? String((side === 'buy' ? book.ask : book.bid) ?? last ?? '') : price
    const stop = fields.stopLoss === null ? undefined : Number(fields.stopLoss)
    if (!mode || !(Number(entry) > 0) || !(Number(fields.amount) > 0)) return null
    const { contracts } = computeSizing({
      ...sizing,
      side,
      price: Number(entry),
      leverage: setting.leverage,
      mode,
      amount: Number(fields.amount),
      ...(stop === undefined ? {} : { stopLoss: stop }),
    })
    const qty = mode === 'quantity' ? fields.qty : contracts > 0 ? String(contracts) : ''
    if (!qty) return null
    // 市价单也按对手价估：跟票据算保证金用的价一致
    return {
      account,
      instrument,
      side,
      type: fields.market ? 'market' : 'limit',
      qty,
      ...(fields.market ? {} : { price: entry }),
    }
  }
  const scope = { account, instrument }
  const buy = useMarginEstimate(execution, requestOf('buy'), last, setting, scope).estimate
  const sell = useMarginEstimate(execution, requestOf('sell'), last, setting, scope).estimate
  // 断线时预估问不到新的，留着的快照写明停在哪一刻
  const stoppedAt = useMarginAccount(execution, account)?.priceStoppedAt ?? null
  if (!fields) return null
  const cell = (side: Side, estimate: MarginEstimate | null) => {
    if (stoppedAt !== null)
      return <dd data-side={side} title={stoppedText(stoppedAt) ?? undefined}>{t`行情断了，算不准`}</dd>
    if (!estimate) return <dd data-side={side}>—</dd>
    const risk = estimateLiquidation(estimate, instrument, places)
    // 多仓的强平价在现价下面、空仓在上面
    const away =
      risk.liquidationPrice !== null && risk.percent !== null && risk.level !== 'reached'
        ? dec(String(risk.percent)).times(risk.long ? -1 : 1)
        : null
    return (
      <dd data-side={side} data-risk={risk.level} title={liquidationHint(risk)}>
        {risk.level === 'reached' ? distanceText(risk) : liquidationText(risk)}
        {away && <small> {away.abs().gt(999) ? '>999%' : formatSignedPercent(away)}</small>}
      </dd>
    )
  }
  return (
    <dl className="kc-ot-liq" aria-label={t`成交后强平价`} data-slot="ticket-liquidation-after">
      <dt title={t`含已有仓位和这张单的手续费，由服务按整个账户算；跟成交后仓位表里的强平价是同一个数`}>
        {t`成交后强平价`} <small>{t`预估`}</small>
      </dt>
      {cell('buy', buy)}
      {cell('sell', sell)}
    </dl>
  )
}

/** 这个品种挂单、吃单各收多少。 */
export function FeeTiers({ maker, taker, perp }: { maker: string; taker: string; perp: boolean }) {
  const { t } = useLingui()
  const percent = (rate: string) => `${dec(rate).times(100).toFixed()}%`
  const makerText = percent(maker)
  const takerText = percent(taker)
  return (
    <p className="kc-ot-fees" data-slot="ticket-fee-tiers">
      {perp ? t`永续费率：挂单 ${makerText} · 吃单 ${takerText}` : t`现货费率：挂单 ${makerText} · 吃单 ${takerText}`}
    </p>
  )
}
