// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import { formatMoneyAmount, type Dec } from '@katanaview/ledger'
import { PnlText } from '@katana-ui/react/quant'
import { Select } from '../../ui/Select'
import { StatStrip, type StatItem } from '../../ui/StatStrip'
import { usePanelHost } from '../kit/host'
import { pickTradeAccount, tradableAccounts } from '../kit/order/trade-accounts'
import { stripValues } from './account-strip'
import { IntradayMark } from './IntradayMark'
import { accountRows, readAccounts, readPositions, readSpecs, readSummaries } from './ledger-view'
import { useLedgerRead, useLedgerState, useOwnQuote, usePrices } from './use-ledger'
import { useMarginAccount } from './use-margin-account'

// 仓位、订单、成交、账户几张表顶上的账户条（照 TradingView 新版账户管理器，2026-12-17 截图）：左边是当前交易账户（跟下单面板、盘口同一个选择，
// prefs.tradeAccount），右边一排读数。没有能下单的账户就不画（表自己的空态在下面）。隐私开关开着时金额遮住。

const MASK = '••••'

export function AccountStrip({ privacy }: { privacy: boolean }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const accounts = useLedgerRead(readAccounts)
  const summaries = useLedgerRead(readSummaries)
  const positions = useLedgerRead(readPositions)
  const specs = useLedgerRead(readSpecs)
  const state = useLedgerState()
  const ownQuote = useOwnQuote()
  const tradeAccount = useSelector(host.store, (state) => state.prefs.tradeAccount)
  const version = useSelector(host.execution.store, (state) => state.version)
  const quoteVersion = useSelector(host.execution.store, (state) => state.quoteVersion)
  const choices = tradableAccounts(host, accounts)
  const account = pickTradeAccount(choices, tradeAccount)
  const accountId = account?.id ?? null
  // 品种列表按内容记（换成字符串比）：数组每次是新的，直接当依赖会让实时价的订阅与重读跟着每次渲染换
  const instrumentKey = [
    ...new Set(positions.filter((row) => row.accountId === accountId).map((row) => row.instrument)),
  ].join('\n')
  const instruments = useMemo(() => (instrumentKey === '' ? [] : instrumentKey.split('\n')), [instrumentKey])
  const prices = usePrices(instruments)
  const trigger = useMemo(
    () => ({ version, quoteVersion, prices, summaries }),
    [version, quoteVersion, prices, summaries],
  )
  const view = useMarginAccount(host.execution, accountId, trigger)
  if (!account) return null
  const [row] = accountRows({
    accounts: [account],
    summaries,
    positions: positions.filter((item) => item.accountId === account.id),
    specs,
    prices,
    ownQuote,
    state,
    privacy: false,
  })
  const values = stripValues(view, row)
  const currency = account.currency
  const money = (value: Dec | null) =>
    value === null ? '—' : privacy ? MASK : `${formatMoneyAmount(value.toFixed(), currency)}`
  const pnl = (value: Dec | null) =>
    value === null || privacy ? money(value) : <PnlText value={value.toString()}>{money(value)}</PnlText>
  const hint =
    account.source === 'paper' && account.paper?.market === 'ashare' && instruments.length > 0 ? (
      <IntradayMark instruments={instruments} />
    ) : undefined
  const items: StatItem[] = [
    { id: 'unrealized', label: t`浮动盈亏`, value: pnl(values.unrealized), ...(hint ? { hint } : {}) },
    { id: 'realized', label: t`已平盈亏`, value: pnl(values.realized) },
    { id: 'equity', label: t`权益`, value: money(values.equity), ...(hint ? { hint } : {}) },
    { id: 'margin', label: t`占用保证金`, value: money(values.margin) },
    { id: 'available', label: t`可用资金`, value: money(values.available) },
    {
      id: 'buffer',
      label: t`保证金余量`,
      value: values.buffer === null ? '—' : `${(values.buffer * 100).toFixed(1)}%`,
    },
  ]
  return (
    <div className="kc-lt-strip" role="group" aria-label={t`账户读数`}>
      {choices.length > 1 ? (
        <Select
          label={t`交易账户`}
          value={account.id}
          options={choices.map((item) => [item.id, item.name] as const)}
          onValue={host.setTradeAccount}
        />
      ) : (
        <span className="kc-lt-strip-name">{account.name}</span>
      )}
      <span className="kc-lt-strip-currency">{currency}</span>
      <StatStrip items={items} label={t`账户读数`} />
    </div>
  )
}
