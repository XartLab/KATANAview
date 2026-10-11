import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import { localClock } from '../../ledger/journal-clock'
import { filterBy, filterRows } from '../../ledger/journal-filter'
import { statsByCurrency } from '../../ledger/journal-stats'
import type { Account, Batch, Order, Playbook, Trade } from '../../ledger/types'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import '../../styles/journal.css'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { ExecutionsPage } from './ExecutionsPage'
import { JournalFilterBar } from './JournalFilterBar'
import { JournalTable } from './JournalTable'
import { annualDaysOf, filterOf, isPage, PAGES, pickStats, type JournalPage } from './journal-view'
import { OrdersPage } from './OrdersPage'
import { PendingBatches } from './PendingBatches'
import { PlaybooksPage } from './PlaybooksPage'
import { StatsPage } from './StatsPage'

// 交易日志面板主体（照 ATAS X Trading Journal，#232 实测，#238）：顶上一行过滤，下面五页——统计、日志、剧本、委托、成交。
// 数据全从台账来（PanelHost.ledger，订阅它的 version 再读），统计在 ledger/journal-stats.ts 里算；改动一律经 ledgerAction。
// 过滤和当前页是面板自己的设置（经 ctx.dispatch，跟着面板存、Agent 也能改）。不同币种的盈亏分开算，统计页、剧本页一次看一种币种。
// 不画假数据：台账里没有成交就是空态。

const READ_ALL = { kind: 'accounts' } as const

export function JournalBody({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const { ledger } = host
  const status = useSelector(ledger.store, (state) => state.status)
  const formatFound = useSelector(ledger.store, (state) => state.formatFound)
  const version = useSelector(ledger.store, (state) => state.version)
  // 「今天」「近 7 天」跟着钟走：一分钟刷新一次
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const data = useMemo(
    () => ({
      rows: ledger.journalRows(),
      accounts: ledger.queryAll(READ_ALL) as Account[],
      playbooks: ledger.queryAll({ kind: 'playbooks' }) as Playbook[],
      trades: ledger.queryAll({ kind: 'trades' }) as Trade[],
      pending: ledger.queryAll({ kind: 'trades', pending: true }) as Trade[],
      orders: ledger.queryAll({ kind: 'orders' }) as Order[],
      batches: (ledger.queryAll({ kind: 'batches' }) as Batch[]).filter((b) => b.state === 'pending'),
      instruments: (ledger.queryAll({ kind: 'instruments' }) as { ref: string }[]).map((s) => s.ref),
    }),
    // 台账变了（version）才重新读
    // oxlint-disable-next-line react/exhaustive-deps
    [ledger, version],
  )
  const filter = filterOf(ctx.settings)
  const annualDays = annualDaysOf(ctx.settings)
  const filtered = useMemo(
    () => filterRows(data.rows, filter, now, localClock),
    // oxlint-disable-next-line react/exhaustive-deps
    [data.rows, now, filter.period, filter.from, filter.to, filter.account, filter.instrument, filter.playbook],
  )
  const groups = useMemo(() => statsByCurrency(filtered, { clock: localClock, annualDays }), [filtered, annualDays])
  const stats = pickStats(groups, String(ctx.settings.currency ?? ''))
  // 剧本页：按剧本分开看，所以剧本过滤不管用
  const unfiled = useMemo(
    () => filterRows(data.rows, { ...filter, playbook: '' }, now, localClock),
    // oxlint-disable-next-line react/exhaustive-deps
    [data.rows, now, filter.period, filter.from, filter.to, filter.account, filter.instrument],
  )
  const shownTrades = useMemo(
    () =>
      filterBy(
        data.trades,
        (t) => ({ time: t.time, accountId: t.accountId, instrument: t.instrument, playbookId: t.playbookId }),
        filter,
        now,
        localClock,
      ),
    // oxlint-disable-next-line react/exhaustive-deps
    [data.trades, now, filter.period, filter.from, filter.to, filter.account, filter.instrument, filter.playbook],
  )
  const shownPending = useMemo(
    () =>
      filterBy(
        data.pending,
        (t) => ({ time: t.time, accountId: t.accountId, instrument: t.instrument, playbookId: t.playbookId }),
        filter,
        now,
        localClock,
      ),
    // oxlint-disable-next-line react/exhaustive-deps
    [data.pending, now, filter.period, filter.from, filter.to, filter.account, filter.instrument, filter.playbook],
  )
  const shownOrders = useMemo(
    () =>
      filterBy(
        data.orders,
        (o) => ({ time: o.createdAt, accountId: o.accountId, instrument: o.instrument }),
        filter,
        now,
        localClock,
      ),
    // oxlint-disable-next-line react/exhaustive-deps
    [data.orders, now, filter.period, filter.from, filter.to, filter.account, filter.instrument],
  )

  const page: JournalPage = isPage(ctx.settings.page) ? ctx.settings.page : 'stats'
  const act = (action: Parameters<typeof host.ledgerAction>[0]) => host.ledgerAction(action, 'ui')
  const addExecution = () => ctx.openPanelDialog('execution')

  if (status === 'loading')
    return (
      <PanelState tag="加载" title="台账正在加载">
        <p>读本地存的台账，稍等。</p>
      </PanelState>
    )
  if (status === 'locked')
    return (
      <PanelState tag="只读" title="台账是旧格式，这里读不了">
        <p>
          浏览器里存的台账格式是 {formatFound ?? '?'}
          ，这一版认的是新格式；为了不丢你敲进去的记录，台账先锁住，不清库、不迁移。 请先导出整库（
          <code>window.katana.ledger.export()</code>），再重置台账、导入。
        </p>
      </PanelState>
    )
  const hasRecords = data.accounts.length > 0 || data.trades.length > 0 || data.pending.length > 0
  if (!hasRecords && data.playbooks.length === 0)
    return (
      <PanelState
        tag="空"
        title="台账里还没有成交"
        actions={
          <Button variant="primary" onClick={addExecution}>
            补录成交
          </Button>
        }
      >
        <p>
          交易日志从台账里的成交算统计。手工补录几笔已经发生的成交，或让 Agent
          补录、导入交易所的成交文件，开仓再平仓以后这里就有盈亏。
        </p>
      </PanelState>
    )

  const showCurrency = (page === 'stats' || page === 'playbooks') && groups.length > 1
  let content
  if (page === 'stats')
    content = stats ? (
      <StatsPage stats={stats} now={now} annualDays={annualDays} />
    ) : (
      <PanelState tag="空" title={data.rows.length === 0 ? '还没有平仓的成交' : '没有符合过滤条件的平仓成交'}>
        <p>
          {data.rows.length === 0
            ? '盈亏是平仓时才落袋的：开仓以后再平掉，就有一笔。到「成交」页看台账里已有的成交。'
            : `台账里一共有 ${data.rows.length} 笔平仓，被时段、账户、品种或剧本筛掉了。`}
        </p>
      </PanelState>
    )
  else if (page === 'journal')
    content =
      filtered.length === 0 ? (
        <PanelState tag="空" title={data.rows.length === 0 ? '还没有平仓的成交' : '没有符合过滤条件的平仓成交'}>
          <p>日志一行是一次开仓配一次平仓。还没有配上的开仓不在这里。</p>
        </PanelState>
      ) : (
        <JournalTable rows={filtered} accounts={data.accounts} playbooks={data.playbooks} act={act} />
      )
  else if (page === 'playbooks')
    content = (
      <PlaybooksPage
        playbooks={data.playbooks}
        rows={unfiled}
        currency={stats?.currency ?? groups[0]?.currency ?? ''}
        annualDays={annualDays}
        act={act}
      />
    )
  else if (page === 'orders') content = <OrdersPage orders={shownOrders} accounts={data.accounts} />
  else
    content = (
      <ExecutionsPage
        trades={shownTrades}
        pending={shownPending}
        accounts={data.accounts}
        onAdd={addExecution}
        act={act}
      />
    )

  return (
    <div className="kc-jr">
      {(status === 'unsaved' || status === 'unavailable') && (
        <p className="kc-jr-warning" role="status">
          {status === 'unavailable'
            ? '浏览器不让存数据：台账只在这次会话里有，关掉页面就没了。'
            : '刚才的改动没能存进浏览器：它们只在这次会话里有。'}
        </p>
      )}
      <PendingBatches
        batches={data.batches}
        accountName={(id) => data.accounts.find((a) => a.id === id)?.name ?? '—'}
        act={act}
      />
      <div className="kc-jr-top">
        <JournalFilterBar
          ctx={ctx}
          filter={filter}
          now={now}
          accounts={data.accounts}
          instruments={data.instruments}
          playbooks={data.playbooks}
        />
      </div>
      <nav className="kc-jr-tabs" aria-label="页">
        <Segmented
          label="页"
          value={page}
          options={PAGES}
          onValue={(value) => ctx.dispatch({ type: 'set', key: 'page', value })}
        />
        {showCurrency && (
          <span className="kc-jr-currency">
            <span>币种</span>
            <Segmented
              size="sm"
              label="币种"
              value={stats?.currency ?? null}
              options={groups.map((g) => [g.currency, g.currency] as const)}
              onValue={(value) => ctx.dispatch({ type: 'set', key: 'currency', value })}
            />
          </span>
        )}
        {stats && stats.incomplete > 0 && (page === 'stats' || page === 'journal') && (
          <span className="kc-jr-incomplete" title="平仓的数量比持仓多，多出来的那段没有对应的开仓记录，不算盈亏">
            {stats.incomplete} 笔缺开仓数据，没进统计
          </span>
        )}
      </nav>
      <div className={`kc-jr-page is-${page}`}>{content}</div>
    </div>
  )
}
