// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import type { AccountState } from '@katanaview/market/wire/account'
import type { Translated } from '../i18n/translate-message'

// 连上的交易所账户的概览（只读）：权益、币种、持仓、在途委托、近期成交、持仓模式，和「外部下单」的提示列表。
// 没连上就不渲染（不画假数据）；这一版账户只读，下单不在连接窗里。

const usd = (value: number | null) =>
  value === null ? '—' : value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function AccountSummary({ state, label }: { state: Translated<AccountState>; label: string }) {
  const { t } = useLingui()
  const open = state.orders.filter((order) => order.state === 'live' || order.state === 'partially_filled')
  const rows: [string, string][] = [
    [t`总权益（美元）`, usd(state.equityUsd)],
    [t`币种`, state.balances.length === 0 ? t`无` : state.balances.map((item) => item.ccy).join(t`、`)],
    [t`仓位`, t`${plural(state.positions.length, { other: '# 个' })}`],
    [t`在途委托`, t`${plural(open.length, { other: '# 张' })}`],
    [t`近期成交`, t`${plural(state.fills.length, { other: '# 笔' })}`],
    [t`持仓模式`, state.config ? t`${state.config.positionModeName}（${state.config.positionMode}）` : '—'],
  ]
  return (
    <div className="kc-okx-summary">
      <div className="kc-table kc-connections kc-okx-account" role="table" aria-label={label}>
        <div role="row" className="kc-table-row is-head">
          <span role="columnheader" />
          <span role="columnheader">{t`项目`}</span>
          <span role="columnheader">{t`现状`}</span>
        </div>
        {rows.map(([name, value]) => (
          <div role="row" className="kc-table-row" key={name}>
            <span role="cell" />
            <span role="cell">{name}</span>
            <span role="cell">{value}</span>
          </div>
        ))}
      </div>
      {state.alerts.length > 0 && (
        <ul className="kc-okx-alerts" aria-label={t`外部下单`}>
          {state.alerts.map((alert) => (
            <li key={alert.id}>{alert.message}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
