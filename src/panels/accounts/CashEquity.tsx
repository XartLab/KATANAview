// SPDX-License-Identifier: AGPL-3.0-only
import { Lcd } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'

// 现金账户（A 股模拟盘，#3044）的权益读数：总权益、现金、持仓市值、可用（扣挂单冻结）、未实现盈亏。没有保证金，所以不画占用保证金、
// 保证金占用率与风险条（那是 KatanaUI AccountEquity 的保证金口径，加密与保证金账户照旧用它）。
// 件是 KatanaUI 的 Lcd，排版复用 AccountEquity 的 k-acct-readouts，颜色只用 token；盈亏按全局涨跌色。
// 总权益 = 现金 + 持仓市值（= 记的余额 + 浮动盈亏）；mark 是「估 / 定版」那一行（IntradayMark）。

export type CashEquityValues = {
  equity: number
  cash: number
  marketValue: number
  available: number
  unrealizedPnl: number
  currency: string
}

export function CashEquity({
  values,
  formatAmount,
  mark,
}: {
  values: CashEquityValues
  formatAmount: (value: number) => string
  mark?: ReactNode
}) {
  const { t } = useLingui()
  const { currency, unrealizedPnl } = values
  const tone = unrealizedPnl > 0 ? 'up' : unrealizedPnl < 0 ? 'down' : undefined
  return (
    <section className="k-acct kc-cash-equity" data-slot="cash-equity" aria-label={t`现金账户权益`}>
      <div className="k-acct-readouts kc-cash-readouts">
        <div data-slot="account-total">
          <Lcd label={t`总权益`} value={formatAmount(values.equity)} note={currency} tone="accent" fill />
        </div>
        <div data-slot="account-cash">
          <Lcd label={t`现金`} value={formatAmount(values.cash)} note={currency} fill />
        </div>
        <div data-slot="account-market-value">
          <Lcd label={t`持仓市值`} value={formatAmount(values.marketValue)} note={currency} fill />
        </div>
        <div data-slot="account-available">
          <Lcd label={t`可用（扣挂单）`} value={formatAmount(values.available)} note={currency} fill />
        </div>
        <div data-slot="account-pnl" data-tone={tone}>
          <Lcd
            label={t`未实现盈亏`}
            value={`${unrealizedPnl > 0 ? '+' : ''}${formatAmount(unrealizedPnl)}`}
            note={currency}
            tone={tone}
            fill
          />
        </div>
      </div>
      {mark && <p className="kc-lt-note">{mark}</p>}
    </section>
  )
}
