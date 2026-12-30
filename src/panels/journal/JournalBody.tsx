// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import { filterBy, filterRows, statsByCurrency } from '@katanaview/ledger'
import { zonedClock } from '../../time/clock'
import { useDisplayZone } from '../../time/use-display-zone'
import { TableDensityContext } from '../../analysis/adapters/density'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import '../../styles/journal.css'
import { usePanelHost } from '../kit/host'
import { TableFootHintContext } from '../kit/table/table-foot-hint'
import { useShortPanel } from '../kit/use-short-panel'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { ConnectSuggestion } from '../kit/market/ConnectSuggestion'
import { LedgerFrame, NoAccountsHint } from '../ledger-tables/LedgerFrame'
import { PendingNotice } from '../ledger-tables/PendingNotice'
import { ExecutionsPage } from './ExecutionsPage'
import { readJournalData } from './journal-data'
import { JournalFilterBar } from './JournalFilterBar'
import { JournalTable } from './JournalTable'
import { NavPage } from './NavPage'
import { annualDaysOf, filterOf, isPage, PAGES, pickStats, type JournalPage } from '../ledger-tables/journal-view'
import { textOptions } from '../../i18n/text'
import { OrdersPage } from './OrdersPage'
import { PlaybooksPage } from './PlaybooksPage'
import { QualityPage } from './QualityPage'
import { StatsPage } from './StatsPage'
import { TripReviewPage } from './TripReviewPage'
import { TripsPage } from './TripsPage'
import { NO_FILTER, tripRows } from './trips-view'

// 交易日志面板主体（照 ATAS X Trading Journal，#232 实测，#238）：顶上一行过滤，下面六页——统计、交易、日志、剧本、委托、成交。
// 数据全从台账来（PanelHost.ledger，订阅它的 version 再读），统计在 ledger/journal-stats.ts 里算；改动一律经 ledgerAction。
// 过滤和当前页是面板自己的设置（经 ctx.dispatch，跟着面板存、Agent 也能改）。不同币种的盈亏分开算，统计页、剧本页一次看一种币种。
// 不画假数据：台账里没有成交就是空态。

export function JournalBody({ ctx }: { ctx: PanelContext }) {
  return (
    <LedgerFrame ctx={ctx}>
      <JournalContent ctx={ctx} />
    </LedgerFrame>
  )
}

function JournalContent({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const { t } = useLingui()
  const { ledger } = host
  const version = useSelector(ledger.store, (state) => state.version)
  const [restoreRow, setRestoreRow] = useState<string | null>(null)
  // 矮面板：表用最紧的一档行高，底部那句说明收成页签行里的「?」（筛选并成一个按钮在 journal.css 的容器查询里）
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const short = useShortPanel(root)
  const [hint, setHint] = useState<string | null>(null)
  // 「今天」「近 7 天」跟着钟走：一分钟刷新一次
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const filter = filterOf(ctx.settings)
  const fixedAccount = ctx.instance.kind === 'accounts' ? filter.account : undefined
  const data = useMemo(
    () => readJournalData(ledger, fixedAccount),
    // 台账变了（version）才重新读
    // oxlint-disable-next-line react/exhaustive-deps
    [ledger, version, fixedAccount],
  )
  const annualDays = annualDaysOf(ctx.settings)
  const clock = zonedClock(useDisplayZone())
  // 日志页的行（一次平仓对一次开仓一行）；统计页、剧本页按「一笔」算，用下面的 statTrips（#579）
  const filtered = useMemo(
    () => filterRows(data.rows, filter, now, clock),
    // oxlint-disable-next-line react/exhaustive-deps
    [
      data.rows,
      now,
      clock,
      filter.period,
      filter.from,
      filter.to,
      filter.account,
      filter.source,
      filter.instrument,
      filter.playbook,
      filter.fills,
    ],
  )
  // 统计按一笔交易算（空仓到空仓），时段按平仓时间；剧本复盘里没挂时用最后一次平仓成交上挂的（trips-view 文件头）
  const closePlaybook = useMemo(() => {
    const byFill = new Map(data.trades.map((trade) => [trade.id, trade.playbookId]))
    return (fillId: string) => byFill.get(fillId) ?? null
  }, [data.trades])
  const statTrips = useMemo(
    () =>
      tripRows({
        trips: data.trips,
        reviews: data.reviews,
        accounts: data.accounts,
        filter,
        now,
        clock,
        forStats: true,
        closePlaybook,
      }),
    // oxlint-disable-next-line react/exhaustive-deps
    [
      data.trips,
      data.reviews,
      data.accounts,
      closePlaybook,
      now,
      clock,
      filter.period,
      filter.from,
      filter.to,
      filter.account,
      filter.source,
      filter.instrument,
      filter.playbook,
      filter.fills,
    ],
  )
  const groups = useMemo(() => statsByCurrency(statTrips, { clock, annualDays }), [statTrips, annualDays, clock])
  const stats = pickStats(groups, String(ctx.settings.currency ?? ''))
  // 已平的笔一共有几笔（不过滤）：空态里说清是没有交易，还是被过滤筛掉了
  const closedTotal = useMemo(
    () =>
      tripRows({
        trips: data.trips,
        reviews: [],
        accounts: data.accounts,
        filter: NO_FILTER,
        now,
        clock,
        forStats: true,
      }).filter((row) => row.status === 'closed').length,
    [data.trips, data.accounts, now, clock],
  )
  // 剧本页：按剧本分开看，所以剧本过滤不管用
  const unfiled = useMemo(
    () =>
      tripRows({
        trips: data.trips,
        reviews: data.reviews,
        accounts: data.accounts,
        filter: { ...filter, playbook: '' },
        now,
        clock,
        forStats: true,
        closePlaybook,
      }),
    // oxlint-disable-next-line react/exhaustive-deps
    [
      data.trips,
      data.reviews,
      data.accounts,
      closePlaybook,
      now,
      clock,
      filter.period,
      filter.from,
      filter.to,
      filter.account,
      filter.source,
      filter.instrument,
      filter.fills,
    ],
  )
  // 缺开仓数据的日志行（平的比持仓多、多出来的那段）：没有盈亏，不进统计
  const missingRows = filtered.filter((row) => row.pnl === null).length
  const sources = useMemo(() => new Map(data.accounts.map((a) => [a.id, a.source])), [data.accounts])
  // 按 K 线估算的回放账户（决策记录 0032）：它们的成交默认不和真实成交混算
  const estimated = useMemo(
    () => new Set(data.accounts.filter((a) => a.replay?.fidelity === 'bar').map((a) => a.id)),
    [data.accounts],
  )
  // 被「成交精度」筛掉的估算平仓数（日志页按行数，统计、剧本页按已平的笔数）：默认只看真实成交时，在页签旁说一声，免得以为回放交易丢了
  const hiddenEstimatedRows = useMemo(
    () => (filter.fills === 'real' ? filterRows(data.rows, { ...filter, fills: 'estimated' }, now, clock).length : 0),
    // oxlint-disable-next-line react/exhaustive-deps
    [
      data.rows,
      now,
      clock,
      filter.period,
      filter.from,
      filter.to,
      filter.account,
      filter.source,
      filter.instrument,
      filter.playbook,
      filter.fills,
    ],
  )
  const hiddenEstimatedTrips = useMemo(
    () =>
      filter.fills === 'real'
        ? tripRows({
            trips: data.trips,
            reviews: data.reviews,
            accounts: data.accounts,
            filter: { ...filter, fills: 'estimated' },
            now,
            clock,
            forStats: true,
            closePlaybook,
          }).filter((row) => row.status === 'closed').length
        : 0,
    // oxlint-disable-next-line react/exhaustive-deps
    [
      data.trips,
      data.reviews,
      data.accounts,
      closePlaybook,
      now,
      clock,
      filter.period,
      filter.from,
      filter.to,
      filter.account,
      filter.source,
      filter.instrument,
      filter.playbook,
      filter.fills,
    ],
  )
  const shownTrades = useMemo(
    () =>
      filterBy(
        data.trades,
        (t) => ({
          time: t.time,
          accountId: t.accountId,
          accountSource: sources.get(t.accountId),
          estimated: estimated.has(t.accountId),
          instrument: t.instrument,
          playbookId: t.playbookId,
        }),
        filter,
        now,
        clock,
      ),
    // oxlint-disable-next-line react/exhaustive-deps
    [
      data.trades,
      now,
      clock,
      filter.period,
      filter.from,
      filter.to,
      filter.account,
      filter.source,
      filter.instrument,
      filter.playbook,
      filter.fills,
    ],
  )
  const allTrips = useMemo(
    () =>
      tripRows({ trips: data.trips, reviews: data.reviews, accounts: data.accounts, filter: NO_FILTER, now, clock }),
    [data.trips, data.reviews, data.accounts, now, clock],
  )
  const shownTrips = useMemo(
    () => tripRows({ trips: data.trips, reviews: data.reviews, accounts: data.accounts, filter, now, clock }),
    // oxlint-disable-next-line react/exhaustive-deps
    [
      data.trips,
      data.reviews,
      data.accounts,
      now,
      clock,
      filter.period,
      filter.from,
      filter.to,
      filter.account,
      filter.source,
      filter.instrument,
      filter.playbook,
      filter.fills,
    ],
  )
  const shownOrders = useMemo(
    () =>
      filterBy(
        data.orders,
        (o) => ({
          time: o.createdAt,
          accountId: o.accountId,
          accountSource: sources.get(o.accountId),
          estimated: estimated.has(o.accountId),
          instrument: o.instrument,
        }),
        filter,
        now,
        clock,
      ),
    // oxlint-disable-next-line react/exhaustive-deps
    [
      data.orders,
      now,
      clock,
      filter.period,
      filter.from,
      filter.to,
      filter.account,
      filter.source,
      filter.instrument,
      filter.fills,
    ],
  )

  // 单笔复盘页开着哪一笔（面板设置 trip，空是在列表）；从单笔页返回时记下是哪一行，列表挂上来时把焦点放回它
  const tripId = typeof ctx.settings.trip === 'string' ? ctx.settings.trip : ''
  const openTrip = (id: string) => ctx.dispatch({ type: 'set', key: 'trip', value: id })
  const closeTrip = () => {
    setRestoreRow(tripId || null)
    openTrip('')
  }
  const page: JournalPage = isPage(ctx.settings.page) ? ctx.settings.page : 'trips'
  const byTrip = page === 'stats' || page === 'playbooks'
  const hiddenEstimated = byTrip ? hiddenEstimatedTrips : hiddenEstimatedRows
  const act = (action: Parameters<typeof host.ledgerAction>[0]) => host.ledgerAction(action, 'ui')

  const pendingCount = data.pending.length
  const hasRecords = data.accounts.length > 0 || data.trades.length > 0 || data.pending.length > 0
  if (!hasRecords && data.playbooks.length === 0) return <NoAccountsHint ctx={ctx} />

  const showCurrency = (page === 'stats' || page === 'playbooks') && groups.length > 1
  let content
  if (page === 'stats')
    content = stats ? (
      <StatsPage stats={stats} now={now} annualDays={annualDays} trips={statTrips} tags={data.tags} />
    ) : (
      <PanelState title={closedTotal === 0 ? t`还没有平仓的成交` : t`没有符合过滤条件的平仓成交`}>
        <p>
          {closedTotal === 0
            ? t`盈亏是平仓时才落袋的：开仓以后再平掉（回到空仓），就有一笔。到「成交」页看台账里已有的成交。`
            : t`台账里一共有 ${plural(closedTotal, { other: '# 笔已平的交易' })}，被时段、账户、品种或剧本筛掉了。`}
        </p>
        {closedTotal === 0 && <ConnectSuggestion provider="qmt" ctx={ctx} />}
      </PanelState>
    )
  else if (page === 'trips' && tripId) {
    // 单笔页：行用不过滤的那一份（过滤行只管列表），归档账户的交易没有行
    const row = allTrips.find((item) => item.id === tripId)
    const trip = data.trips.find((item) => item.id === tripId)
    content =
      row && trip ? (
        <TripReviewPage
          key={tripId}
          ctx={ctx}
          row={row}
          trip={trip}
          review={data.reviews.find((item) => item.id === tripId)}
          reviews={data.reviews}
          trades={data.trades}
          cashflows={data.cashflows}
          accounts={data.accounts}
          playbooks={data.playbooks}
          tags={data.tags}
          act={act}
          onBack={closeTrip}
        />
      ) : (
        <PanelState title={t`找不到这笔交易`} actions={<Button onClick={closeTrip}>{t`返回交易列表`}</Button>}>
          <p>{t`它可能被删掉了，或者所在的账户已归档。`}</p>
        </PanelState>
      )
  } else if (page === 'trips')
    content = (
      <TripsPage
        key={String(ctx.settings.focus ?? '')}
        ctx={ctx}
        rows={shownTrips}
        trips={data.trips}
        trades={data.trades}
        total={allTrips.length}
        accounts={data.accounts}
        playbooks={data.playbooks}
        tags={data.tags}
        onOpen={openTrip}
        restoreRow={restoreRow}
        onRestored={() => setRestoreRow(null)}
      />
    )
  else if (page === 'journal')
    content =
      filtered.length === 0 ? (
        <PanelState title={data.rows.length === 0 ? t`还没有平仓的成交` : t`没有符合过滤条件的平仓成交`}>
          <p>{t`日志一行是一次开仓配一次平仓。还没有配上的开仓不在这里。`}</p>
        </PanelState>
      ) : (
        <JournalTable ctx={ctx} rows={filtered} accounts={data.accounts} playbooks={data.playbooks} act={act} />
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
  else if (page === 'nav')
    content = (
      <NavPage ctx={ctx} accounts={data.accounts} trades={data.trades} now={now} filteredAccount={filter.account} />
    )
  else if (page === 'orders') content = <OrdersPage ctx={ctx} orders={shownOrders} accounts={data.accounts} />
  else
    content = (
      <div className="kc-jr-fills">
        {/* 质量收在成交页里切换：页签一排在 460 宽时已经满了 */}
        <Segmented
          size="sm"
          label={t`成交看什么`}
          value={page}
          options={[
            ['executions', t`明细`],
            ['quality', t`成交质量`],
          ]}
          onValue={(value) => ctx.dispatch({ type: 'set', key: 'page', value })}
        />
        {page === 'quality' ? (
          <QualityPage ctx={ctx} trades={shownTrades} accounts={data.accounts} />
        ) : (
          <ExecutionsPage ctx={ctx} trades={shownTrades} accounts={data.accounts} act={act} />
        )}
      </div>
    )

  return (
    <TableDensityContext value={short ? 'compact' : 'default'}>
      <TableFootHintContext value={short ? setHint : null}>
        <div className="kc-jr" ref={setRoot}>
          <PendingNotice ctx={ctx} count={pendingCount} />
          <div className="kc-jr-bar">
            <div className="kc-jr-top">
              <JournalFilterBar
                ctx={ctx}
                filter={filter}
                now={now}
                accounts={data.accounts}
                instruments={data.instruments}
                playbooks={data.playbooks}
                hasEstimated={estimated.size > 0}
              />
            </div>
            <nav className="kc-jr-tabs" aria-label={t`页`}>
              <Segmented
                label={t`页`}
                value={page === 'quality' ? 'executions' : page}
                options={textOptions(PAGES.filter(([id]) => id !== 'quality'))}
                onValue={(value) => ctx.dispatch({ type: 'set', key: 'page', value })}
              />
              {showCurrency && (
                <span className="kc-jr-currency">
                  <span>{t`币种`}</span>
                  <Segmented
                    size="sm"
                    label={t`币种`}
                    value={stats?.currency ?? null}
                    options={groups.map((g) => [g.currency, g.currency] as const)}
                    onValue={(value) => ctx.dispatch({ type: 'set', key: 'currency', value })}
                  />
                </span>
              )}
              {missingRows > 0 && (page === 'stats' || page === 'journal') && (
                <span
                  className="kc-jr-incomplete"
                  title={t({
                    message: '平仓的数量比仓位多，多出来的那段没有对应的开仓记录，不算盈亏',
                    context: 'tooltip',
                  })}
                >
                  {t`${plural(missingRows, { other: '# 笔缺开仓数据，没进统计' })}`}
                </span>
              )}
              {hiddenEstimated > 0 && (
                <span
                  className="kc-jr-incomplete"
                  title={t({
                    message:
                      '按 K 线估算的回放交易不是交易所的真实成交，默认不和真实成交一起统计；在「成交精度」里选「按 K 线估算」单独看',
                    context: 'tooltip',
                  })}
                >
                  {byTrip
                    ? t`${plural(hiddenEstimated, { other: '# 笔按 K 线估算的回放交易没进统计' })}`
                    : t`${plural(hiddenEstimated, { other: '# 笔按 K 线估算的回放平仓没进统计' })}`}
                </span>
              )}
              {short && hint !== null && (
                <span className="kc-jr-hint" role="note" tabIndex={0} title={hint} aria-label={hint}>
                  ?
                </span>
              )}
            </nav>
          </div>
          <div className={`kc-jr-page is-${page === 'trips' && tripId ? 'trip' : page}`}>{content}</div>
        </div>
      </TableFootHintContext>
    </TableDensityContext>
  )
}
