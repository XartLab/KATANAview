// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import { formatMoneyAmount, type Dec } from '@katanaview/ledger'
import { PnlText } from '@katana-ui/react/quant'
import { Select } from '../../ui/Select'
import { StatStrip, type StatItem } from '../../ui/StatStrip'
import { usePanelHost } from '../kit/host'
import { useShortPanel } from '../kit/use-short-panel'
import { pickTradeAccount, tradableAccounts } from '../kit/order/trade-accounts'
import { cashStripValues, STRIP_ITEMS, stripValues } from './account-strip'
import { IntradayMark } from './IntradayMark'
import { accountRows, readAccounts, readPositions, readSpecs, readSummaries } from './ledger-view'
import { useLedgerRead, useLedgerState, useOwnQuote, usePrices } from './use-ledger'
import { stoppedText } from './position-risk'
import { Stale } from './Stale'
import { snapshotValuation } from './snapshot-valuation'
import { useMarginViews } from './use-margin-account'

// 仓位、订单、成交、账户几张表顶上的账户条（照 TradingView 新版账户管理器，2026-12-17 截图）：左边是当前交易账户（跟下单面板、盘口同一个选择，
// prefs.tradeAccount），右边一排读数。没有能下单的账户就不画（表自己的空态在下面）。隐私开关开着时金额遮住。

const MASK = '••••'

export function AccountStrip({ privacy }: { privacy: boolean }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [frame, setFrame] = useState<HTMLElement | null>(null)
  const short = useShortPanel(frame)
  const accounts = useLedgerRead(readAccounts)
  const summaries = useLedgerRead(readSummaries)
  const positions = useLedgerRead(readPositions)
  const specs = useLedgerRead(readSpecs)
  const state = useLedgerState()
  const ownQuote = useOwnQuote()
  const tradeAccount = useSelector(host.store, (state) => state.prefs.tradeAccount)
  useSelector(host.execution.store, (state) => state.version)
  const choices = tradableAccounts(host, accounts)
  const account = pickTradeAccount(choices, tradeAccount)
  const accountId = account?.id ?? null
  // 品种列表按内容记（换成字符串比）：数组每次是新的，直接当依赖会让实时价的订阅跟着每次渲染换
  const instrumentKey = [
    ...new Set(positions.filter((row) => row.accountId === accountId).map((row) => row.instrument)),
  ].join('\n')
  const instruments = useMemo(() => (instrumentKey === '' ? [] : instrumentKey.split('\n')), [instrumentKey])
  const prices = usePrices(instruments)
  const views = useMarginViews(host.execution, account ? [account] : [], summaries)
  const view = (accountId && views.get(accountId)) || null
  if (!account) return null
  const [row] = accountRows({
    accounts: [account],
    summaries,
    positions: positions.filter((item) => item.accountId === account.id),
    specs,
    prices,
    ownQuote,
    valuation: snapshotValuation([account], summaries, views),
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
  // A 股模拟盘是现金账户（#3044）：权益、现金、持仓市值、可用（扣挂单）；没有保证金，不画占用保证金与保证金余量
  const cashAccount = account.source === 'paper' && account.paper?.market === 'ashare'
  const cash = cashAccount ? cashStripValues(view) : null
  const stopped = stoppedText(view?.priceStoppedAt ?? null)
  const all: Record<string, StatItem> = {
    unrealized: { id: 'unrealized', label: t`浮动盈亏`, value: pnl(values.unrealized), ...(hint ? { hint } : {}) },
    realized: { id: 'realized', label: t`已平盈亏`, value: pnl(values.realized) },
    equity: {
      id: 'equity',
      label: t`权益`,
      value: money(cash ? cash.equity : values.equity),
      ...(hint ? { hint } : {}),
    },
    margin: { id: 'margin', label: t`占用保证金`, value: money(values.margin) },
    available: {
      id: 'available',
      label: cash ? t`可用（扣挂单）` : t`可用资金`,
      value: money(cash ? cash.available : values.available),
    },
    buffer: {
      id: 'buffer',
      label: t`保证金余量`,
      value: values.buffer === null ? (values.reached ? t`已到强平线` : '—') : `${(values.buffer * 100).toFixed(1)}%`,
    },
    cash: { id: 'cash', label: t`现金`, value: money(cash?.cash ?? null) },
    marketValue: { id: 'marketValue', label: t`持仓市值`, value: money(cash?.marketValue ?? null) },
  }
  // 已平盈亏、现金不跟着价走；别的停住了就变淡
  const items = STRIP_ITEMS[cash ? 'cash' : 'margin'].map((id) => {
    const item = all[id]!
    return id === 'realized' || id === 'cash'
      ? item
      : { ...item, value: <Stale at={view?.priceStoppedAt ?? null}>{item.value}</Stale> }
  })
  return (
    <div
      className={`kc-lt-strip${short ? ' is-short' : ''}`}
      role="group"
      aria-label={t`账户读数`}
      ref={(element) => setFrame(element?.parentElement ?? null)}
    >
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
      {stopped && (
        <span className="kc-lt-strip-stopped" role="status" data-slot="price-stopped">
          {stopped}
        </span>
      )}
      <StatStrip items={items} label={t`账户读数`} />
    </div>
  )
}
