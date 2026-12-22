// SPDX-License-Identifier: AGPL-3.0-only
// 2026-12-22，直接复用账户明细、AccountPlan 的网关视图和交易日志的回撤图，仅访问白板内存账本。
import { useSelector } from '@tanstack/react-store'
import { AccountEquity } from '@katana-ui/react/blocks'
import { UnderwaterChart } from '@katana-ui/react/quant'
import {
  computeStats,
  dec,
  formatMoneyAmount,
  messageText,
  statTripOf,
  utcClock,
  type Account,
  type Cashflow,
  type Trip,
} from '@katanaview/ledger'
import { accountDetails } from '../../src/panels/accounts/account-data'
import { accountLabels } from '../../src/panels/accounts/account-labels'
import { readAccounts, readLiveOrders, readPositions, readSpecs } from '../../src/panels/ledger-tables/ledger-view'
import { formatDuration } from '../../src/panels/ledger-tables/journal-view'
import { AccountSection } from '../../src/panels/loss-limits/AccountSection'
import '../../src/styles/loss-limits.css'
import { boardPrices, type BoardBook } from './book'
import './account-parts.css'

const readOnly = () => {}

// book.ts 的模拟账户只有一笔初始入金。沿用台账 replay-report 的已平权益口径，
// 每笔交易完全平仓后才更新，不把分时成交当作逐日定版净值。
function closedDrawdowns(book: BoardBook, account: Account) {
  const flows = book.ledger.queryAll({ kind: 'cashflows', account: account.id }) as Cashflow[]
  const first = flows[0]
  if (flows.length !== 1 || !first || first.kind !== 'deposit' || first.currency !== account.currency) return []
  const initial = dec(first.amount)
  if (!initial.gt(0)) return []
  const trips = book.ledger.queryAll({ kind: 'trips', account: account.id }) as Trip[]
  const mine = trips.filter((trip) => trip.pnlCurrency === account.currency).map((trip) => statTripOf(trip))
  const { curve } = computeStats(account.currency, mine, { clock: utcClock })
  if (!curve.length) return []
  let peak = initial
  return [
    { time: first.time, drawdown: 0 },
    ...curve.map(({ time, equity }) => {
      const value = initial.plus(equity)
      if (value.gt(peak)) peak = value
      return { time, drawdown: value.minus(peak).div(peak).toNumber() }
    }),
  ]
}

export function AccountParts({ book, part }: { book: BoardBook; part: string }) {
  const id = useSelector(book.selected, (s) => s.id)
  useSelector(book.ledger.store, (s) => s.version)
  const account = readAccounts(book.ledger).find((item) => item.id === id)
  if (!account) return null
  if (part === 'equity') {
    const { ledger, gateway } = book
    const { equity } = accountDetails(
      {
        accounts: [account],
        positions: readPositions(ledger),
        specs: readSpecs(ledger),
        liveOrders: readLiveOrders(ledger),
        prices: new Map([...boardPrices].map(([ref, price]) => [ref, String(price)])),
        classOf: () => null,
      },
      account,
      ledger.derive().summary(id) ?? undefined,
      gateway.margin.account(id),
    )
    // 沿用 src/panels/accounts/AccountPanel.tsx 的白板模拟保证金展示阈值，不写网关风控。
    return (
      <AccountEquity
        className="kb-part-equity"
        {...equity}
        labels={accountLabels().EQUITY_LABELS}
        formatAmount={(n) => (Number.isFinite(n) ? formatMoneyAmount(String(n), account.currency) : '—')}
        thresholds={{ warn: 50, danger: 80 }}
      />
    )
  }
  if (part === 'limits') {
    const full = book.gateway.risk.view(id)
    if (!full) return null
    const { statuses, incomplete, pnl, tradeCount } = full.evaluation
    const view = {
      ...full,
      evaluation: {
        statuses: statuses.map((item) => ({ ...item, note: item.note ? messageText(item.note) : null })),
        incomplete,
        today: {
          pnl: pnl.total.toFixed(),
          tradeCount,
          missingPrices: pnl.missingPrices,
          otherCurrency: pnl.otherCurrency,
        },
      },
    }
    return (
      <div className="kb-part-limits">
        <AccountSection
          account={account}
          view={view}
          now={Date.now()}
          onAdd={readOnly}
          onEdit={readOnly}
          onDelete={readOnly}
          onPending={readOnly}
        />
      </div>
    )
  }
  if (part === 'drawdown') {
    return (
      <UnderwaterChart
        key={id}
        points={closedDrawdowns(book, account)}
        title={account.name + ' · 已平权益回撤'}
        label="初始资金与累计已平净盈亏相对历史峰值的回撤率"
        emptyText="暂无已平交易的权益记录"
        actionLabels={{ group: '图表操作', table: '表格视图', exportCsv: '导出 CSV', fullscreen: '全屏' }}
        tableLabel="回撤表"
        tableHead={['时间（UTC）', '回撤']}
        height="fill"
        formatTime={(time) => new Date(time).toISOString().slice(11, 19)}
        formatPercent={(value) => (value * 100).toFixed(3) + '%'}
        formatDuration={formatDuration}
        labels={{
          drawdown: '回撤',
          maxDrawdown: '最大回撤',
          fall: '前高到谷底',
          recovery: '谷底到恢复',
          notRecovered: '尚未恢复',
          noDrawdown: '没有回撤',
        }}
      />
    )
  }
  return null
}
