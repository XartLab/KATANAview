// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { useSelector } from '@tanstack/react-store'
import { Download } from 'lucide-react'
import {
  formatAvgPrice,
  formatMoneyAmount,
  formatPrice,
  formatQty,
  formatSignedMoney,
  buildReplayReport,
  dec,
  type Account,
  type FillIn,
  type InstrumentSpec,
  type Trade,
  type Trip,
} from '@katanaview/ledger'
import { zonedClock } from '../../time/clock'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { ConfirmButton } from '../ledger-tables/ConfirmButton'
import { annualDaysOf, formatDateTimeOrDash, pnlClass } from '../ledger-tables/journal-view'
import { needsConfirm, positionNotional } from '../kit/order/confirm-rule'
import { downloadText } from '../kit/download'
import { usePanelHost } from '../kit/host'
import { textOptions } from '../../i18n/text'
import type { PanelContext } from '../kit/types'
import { floatingOf, type TradingState } from '../kit/order/use-trading'
import { useInstrumentPlaces } from '../ledger-tables/use-ledger'
import { FillBasisBadge, ReplayFeedTag } from '../kit/EstimateBadge'
import { MetricTable } from './MetricTable'
import { useReplayZone } from './replay-zone'
import type { NavSource } from './use-nav-series'
import { orderBatches } from '../ledger-tables/nav-view'
import { OverviewPage } from './OverviewPage'
import { ReportCards } from './ReportCards'
import { TradesPage } from './TradesPage'
import { analysisCards, isPage, metricTables, PAGES, performanceCsv, type ReplayPage } from './replay-trading-view'

// 一次进行中的回放交易：顶上账户与持仓的一行，下面五个页签（概览、绩效、交易分析、风险比率、交易列表，照 TradingView 的 Replay Trading 面板）。
// 报告在 ledger/replay-report.ts 里用交易日志的统计算；这里订阅台账版本，成交一发生就重算。

export function SessionView({ ctx, trading, account }: { ctx: PanelContext; trading: TradingState; account: Account }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [problem, setProblem] = useState<string | null>(null)
  const version = useSelector(host.ledger.store, (state) => state.version)
  const annualDays = annualDaysOf(ctx.settings)
  const zone = useReplayZone(account.replay?.instrument ?? null)
  const places = useInstrumentPlaces()(account.replay?.instrument ?? '')
  const report = useMemo(
    () =>
      buildReplayReport(
        account,
        host.ledger.queryAll({ kind: 'trips', account: account.id }) as Trip[],
        host.ledger.journalRows(),
        { clock: zonedClock(zone), annualDays },
      ),
    // 台账变了（version）才重新读
    // oxlint-disable-next-line react/exhaustive-deps
    [host.ledger, account, version, annualDays, zone],
  )
  // 净值与回合的输入：这个回放账户在它的品种上的成交与品种规格（台账变了才重读）
  const nav = useMemo((): { source: NavSource; batches: FillIn[] } | null => {
    const meta = account.replay
    if (!meta) return null
    const spec = (host.ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find(
      (item) => item.ref === meta.instrument,
    )
    if (!spec) return null
    const trades = host.ledger.queryAll({ kind: 'trades', account: account.id, instrument: meta.instrument }) as Trade[]
    const fills = trades.map((trade): FillIn => ({
      id: trade.id,
      kind: trade.kind,
      side: trade.side,
      qty: trade.qty,
      price: trade.price,
      time: trade.time,
      seq: trade.seq,
      fees: trade.fees,
    }))
    const source: NavSource = {
      instrument: meta.instrument,
      spec: {
        kind: spec.kind,
        base: spec.base,
        quote: spec.quote,
        tickSize: spec.tickSize,
        contractSize: spec.contractSize,
        allowShort: spec.allowShort,
      },
      fills,
      currency: account.currency,
      cash: meta.cash,
      start: meta.start,
      lastTime: meta.lastTime,
    }
    return { source, batches: orderBatches(trades, source.spec.kind) }
    // 台账变了（version）才重新读
    // oxlint-disable-next-line react/exhaustive-deps
  }, [host.ledger, account, version])
  const page: ReplayPage = isPage(ctx.settings.page) ? ctx.settings.page : 'overview'
  const floating = floatingOf(trading.position, account.currency)
  if (!report) return null
  const meta = report.meta
  const tables = metricTables(report)
  const position = trading.position
  const run = (pending: Promise<{ ok: boolean; message?: string }>) =>
    void pending.then((result) => setProblem(result.ok ? null : (result.message ?? t`没做成`)))
  // 平仓、反手和图上、仓位簿共用「超过这个名义价值要确认」：超过才弹同一个确认框
  const confirmed = (action: 'close' | 'reverse') => {
    if (
      !position ||
      !needsConfirm(
        host,
        positionNotional(host, account.id, meta.instrument, action === 'reverse' ? 2 : 1),
        action === 'reverse' ? account.source : undefined,
      )
    )
      return run(
        action === 'close'
          ? host.execution.close(account.id, meta.instrument)
          : host.execution.reverse(account.id, meta.instrument),
      )
    ctx.openPanelDialog('close', {
      action,
      legs: [{ accountId: account.id, instrument: meta.instrument, leg: 'net', qty: position.qty }],
    })
  }
  const long = position ? dec(position.qty).gt(0) : false
  const working = (host.ledger.queryAll({ kind: 'orders', account: account.id }) as { state: string }[]).filter(
    (order) => order.state === 'working' || order.state === 'partial',
  ).length

  return (
    <div className="kc-rt">
      <div className="kc-rt-head">
        <strong title={account.name}>{account.name}</strong>
        <FillBasisBadge estimated={meta.fidelity === 'bar'} />
        <ReplayFeedTag />
        <span className="kc-rt-fact">
          {t`最新价`} <b>{trading.last === null ? '—' : formatPrice(trading.last, places.price)}</b>
        </span>
        <span className="kc-rt-fact">
          {t`仓位`}{' '}
          <b>
            {position
              ? `${long ? t`多` : t`空`} ${formatQty(dec(position.qty).abs().toFixed(), places.qty)} @ ${position.avgPrice === null ? '—' : formatAvgPrice(position.avgPrice, places.price)}`
              : t`无`}
          </b>
          {position && (
            <>
              {' '}
              {t`浮动`}{' '}
              <b className={pnlClass(floating)}>
                {floating === null ? '—' : formatSignedMoney(floating, account.currency)}
              </b>
            </>
          )}
        </span>
        <span className="kc-rt-fact">
          {t`挂单`} <b>{working}</b>
        </span>
        <span className="kc-jr-spacer" />
        <Button
          size="sm"
          disabled={!position}
          title={t({ message: '市价平掉这个品种的仓位', context: 'tooltip' })}
          onClick={() => confirmed('close')}
        >
          {t`平仓`}
        </Button>
        <Button
          size="sm"
          disabled={!position}
          title={t({ message: '平掉现有仓位并反向开同样数量', context: 'tooltip' })}
          onClick={() => confirmed('reverse')}
        >
          {t`反手`}
        </Button>
        <Button
          size="sm"
          disabled={working === 0}
          title={t({ message: '撤掉这个品种所有没成交的订单', context: 'tooltip' })}
          onClick={() => run(host.execution.cancelAll(account.id, meta.instrument))}
        >
          {t`撤销挂单`}
        </Button>
        <ConfirmButton
          label={t`结束回放交易`}
          confirmLabel={t`确认结束？`}
          onConfirm={() => run(host.execution.finishReplayAccount(account.id))}
        />
      </div>
      {problem && (
        <p className="kc-rt-note is-warn" role="status">
          {problem}
        </p>
      )}
      <p className="kc-rt-note">
        {t`起点 ${formatDateTimeOrDash(meta.start, zone)} · 初始资金`}{' '}
        {meta.cash === null ? t`未设` : `${formatMoneyAmount(meta.cash, account.currency)} ${account.currency}`}
        {trading.locked && <span className="is-down"> · {t`交易已锁定，不能下单`}</span>}
      </p>
      <nav className="kc-jr-tabs" aria-label={t`页`}>
        <Segmented
          label={t`页`}
          value={page}
          options={textOptions(PAGES)}
          onValue={(value) => ctx.dispatch({ type: 'set', key: 'page', value })}
        />
        {page === 'performance' && (
          <Button
            size="sm"
            title={t({ message: '导出绩效页为 CSV（全部、多头、空头三列）', context: 'tooltip' })}
            onClick={() => downloadText(performanceCsv(report), 'replay-performance.csv')}
          >
            <Download />
            {t`导出绩效`}
          </Button>
        )}
      </nav>
      <div className={`kc-rt-page is-${page}`}>
        {page === 'overview' && (
          <OverviewPage
            ctx={ctx}
            nav={nav}
            last={trading.last}
            report={report}
            floating={floating}
            open={position ? { long, qty: formatQty(dec(position.qty).abs().toFixed(), places.qty) } : null}
          />
        )}
        {page === 'performance' && <MetricTable rows={tables.performance} label={t`绩效`} currency={report.currency} />}
        {page === 'analysis' && (
          <>
            <ReportCards cards={analysisCards(report)} label={t`交易分析读数`} />
            <MetricTable rows={tables.analysis} label={t`交易分析`} currency={report.currency} />
          </>
        )}
        {page === 'ratios' && <MetricTable rows={tables.ratios} label={t`风险比率`} currency={report.currency} />}
        {page === 'trades' && <TradesPage ctx={ctx} report={report} />}
      </div>
    </div>
  )
}
