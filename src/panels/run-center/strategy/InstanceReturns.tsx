// SPDX-License-Identifier: AGPL-3.0-only
import { AttributionBars, DataGrid } from '@katana-ui/react/blocks'
import { PnlText } from '@katana-ui/react/quotes'
import { useLingui } from '@lingui/react/macro'
import { dec, formatSignedMoney, ZERO, type Dec, type Trip } from '@katanaview/ledger'
import { useMemo, useState } from 'react'
import { formatDateTime, formatTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { localZoneName } from '../../../time/zone'
import { EquityCurve } from '../../kit/table/EquityCurve'
import type { ListColumn } from '../../kit/table/ListTable'
import type { ActionResult } from '../../kit/types'
import { instrumentCode } from '../../ledger-tables/ledger-view'
import { averageText, quantityText } from './activity'
import { closedReturns } from './closed-returns'
import { deepestDrawdown, drawdownAt, inRange, keptPick, returnsCurve, type TimeRange } from './returns-curve'
import { tripJourney, type JourneyPhase } from './trip-journey'
import type { StrategyView } from './types'

export type InstanceReview = {
  trips: readonly Trip[]
  locate?: (trip: Trip, closeTime: number) => ActionResult
}

const signed = (n: Dec) => (n.gt(0) ? '+' : '') + n.toFormat()

// OpenMarket 的 Performance / Trades（2026-12-24 读 https://openmarket.xyz/wrun/strategies/reading-the-tester）。
// 这里是实例已平仓结果，没有资金基数，不推算收益率或权益。
export function InstanceReturns({ view, review }: { view: StrategyView; review: InstanceReview }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const timeZone = zone === 'local' ? localZoneName() : zone === 'utc' ? 'UTC' : zone
  const { selected, symbol } = view
  const { trips, locate } = review
  const groups = useMemo(() => closedReturns(trips), [trips])
  // 在曲线上点或框出的一段，和点开的那一笔；一个按钮退回全部。
  const [range, setRange] = useState<TimeRange | null>(null)
  const [pickedId, setPickedId] = useState<string | null>(null)
  const showAll = () => {
    setRange(null)
    setPickedId(null)
  }
  // 换到另一段：展开的那笔不在里面就收起，不然图上框着一段、下面写着别处的一笔
  const changeRange = (next: TimeRange | null) => {
    setRange(next)
    setPickedId((id) =>
      keptPick(
        groups.flatMap((group) => group.trades),
        next,
        id,
      ),
    )
  }
  // 点开一笔时先清掉订单筛选：这笔的下单、入账记录可能在别的订单上，筛着会漏
  const pick = (id: string | null) => {
    if (id !== null && view.order) view.pickOrder(null)
    setPickedId(id)
  }
  const symbols = [...new Set([...(selected?.symbols ?? []), ...(selected?.fills.map((f) => f.instrumentId) ?? [])])]
  return (
    <div className="kc-run-returns">
      {symbols.length > 1 && (
        <Select
          label={t`复盘品种`}
          value={symbol}
          options={symbols.map((s) => [s, s] as const)}
          onValue={view.pickSymbol}
        />
      )}
      {!groups.length && (
        <p className="kc-run-empty" role="status">
          {symbol && `${instrumentCode(symbol)} · `}
          {trips.some((r) => r.status === 'open') ? t`尚未平仓` : t`暂无可核对的已平仓交易`}
        </p>
      )}
      {groups.map(({ currency, trades, gross, fees, net, otherFees }) => {
        const count = trades.length
        const shareLabel = gross.lt(0) ? t`占毛亏` : t`占毛利`
        // 组件传各项绝对值占比。将分母换成毛盈亏的绝对值，零毛盈亏不显示比率。
        const grossShare = gross.isZero() ? null : gross.abs().div(gross.abs().plus(fees.abs())).toNumber()
        const feeImpact = fees.negated()
        const items = [
          { key: 'gross', label: t`毛盈亏`, value: gross.toNumber() },
          {
            key: 'fees',
            label: fees.lt(0) ? t`手续费返还` : t`手续费`,
            value: feeImpact.toNumber(),
            kind: 'fee' as const,
          },
        ]
        const scope = view.order ? t`所选委托涉及的完整交易` : t`已平仓`
        const shown = trades.filter((row) => inRange(row.closeTime, range))
        const picked = trades.find((row) => row.trip.id === pickedId)
        return (
          <section key={currency}>
            <AttributionBars
              title={t`盈亏构成`}
              label={t`已平仓盈亏构成`}
              items={items}
              meta={() => `${instrumentCode(trades[0].trip.instrument)} · ${scope} · ${timeZone}`}
              readouts={[
                {
                  key: 'net',
                  label: t`净盈亏`,
                  text: `${formatSignedMoney(net, currency)} ${currency}`,
                  value: net.toNumber(),
                },
              ]}
              formatValue={(value) => signed(dec(String(value)))}
              formatShare={(share) => (grossShare ? `${((share / grossShare) * 100).toFixed(1)}%` : '—')}
              labels={{ share: shareLabel, other: (n) => t`其他 ${n} 项` }}
              heads={{
                index: t`序`,
                item: t`项目`,
                value: currency,
                share: shareLabel,
                shareTitle: t`该项金额与毛盈亏的绝对值之比`,
              }}
              actionLabels={{ group: t`操作`, table: t`看表`, exportCsv: t`导出 CSV`, fullscreen: t`全屏` }}
              footer={{ count: t`${count} 笔已平仓`, source: t`交易台账`, note: t`净盈亏已扣同币种手续费` }}
            />
            {otherFees.length > 0 && (
              <p className="kc-run-partial">
                {t`其他币种费用未折算`} · {otherFees.map((f) => `${f.amount} ${f.currency}`).join(' · ')}
              </p>
            )}
            <CurveFilter
              trades={trades}
              currency={currency}
              range={range}
              shown={shown}
              picked={picked !== undefined}
              onRange={changeRange}
              onAll={showAll}
              onPickTrade={pick}
            />
            {picked && view.selected ? (
              <TripJourneyView
                trade={picked}
                locate={locate}
                phases={tripJourney(picked, view.selected, view.scope.audit, view.scope.costs)}
              />
            ) : (
              <ClosedTrades view={view} rows={shown} locate={locate} onPick={pick} />
            )}
          </section>
        )
      })}
    </div>
  )
}

type Result = ReturnType<typeof closedReturns>[number]['trades'][number]

function ClosedTrades({
  view,
  rows,
  locate,
  onPick,
}: {
  view: StrategyView
  rows: Result[]
  locate: InstanceReview['locate']
  onPick: (id: string) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [error, setError] = useState('')
  const priceTime = (r: Result, at: number, price: string | null) => (
    <span className="kc-run-pair">
      <span>{averageText(view.selected, r.trip.instrument, price)}</span>
      <span>{formatDateTime(at, zone)}</span>
    </span>
  )
  const columns: ListColumn<Result>[] = [
    {
      id: 'side',
      label: t`最大持仓`,
      width: 94,
      cell: ({ trip }) => (
        <span className="kc-run-pair">
          <span>{trip.direction === 'long' ? t`多` : t`空`}</span>
          <span>{quantityText(view.selected, trip.instrument, trip.maxQty, true)}</span>
        </span>
      ),
    },
    { id: 'entry', label: t`开仓均价`, width: 144, cell: (r) => priceTime(r, r.trip.openTime, r.trip.avgEntry) },
    { id: 'exit', label: t`平仓均价`, width: 144, cell: (r) => priceTime(r, r.closeTime, r.trip.avgExit) },
    {
      id: 'net',
      label: t`净盈亏`,
      width: 120,
      align: 'end',
      text: (r) => signed(r.net),
      cell: (r) => <PnlText value={r.net.toNumber()}>{signed(r.net)}</PnlText>,
    },
    {
      id: 'chart',
      label: t`图表`,
      width: 82,
      align: 'end',
      cell: (r) =>
        locate ? (
          <Button
            size="sm"
            onClick={(event) => {
              event.stopPropagation()
              const result = locate(r.trip, r.closeTime)
              if (!result.ok) setError(result.message)
            }}
          >{t`图上查看`}</Button>
        ) : (
          <span>{t`未联动`}</span>
        ),
    },
  ]
  return (
    <>
      <DataGrid
        label={t`已平仓交易`}
        rows={rows}
        rowId={(r) => r.trip.id}
        columns={columns}
        layout={columns.map(({ id, width, label, align }) => ({ id, width, label, align, visible: true }))}
        timeZone={zone}
        onOpen={(r) => onPick(r.trip.id)}
        fit
        // 同运行中心的四行明细高度。在 640 × 610 和 1280 × 720 下量得表头 25、双行单元格 49。
        maxHeight={25 + 4 * 49}
        stretch
        autoRowHeight
        collapseColumns={false}
        ruled
      />
      {error && <p role="alert">{error}</p>}
    </>
  )
}

/** 收益/回撤曲线加上「这段里有几笔」的一行；点或框一段，下面的交易只留这段的。 */
function CurveFilter({
  trades,
  currency,
  range,
  shown,
  picked,
  onRange,
  onAll,
  onPickTrade,
}: {
  trades: Result[]
  currency: string
  range: TimeRange | null
  shown: Result[]
  picked: boolean
  onRange: (range: TimeRange | null) => void
  onAll: () => void
  onPickTrade: (id: string | null) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const curve = useMemo(
    () =>
      returnsCurve(
        trades.map((row) => ({ id: row.trip.id, openTime: row.trip.openTime, closeTime: row.closeTime, net: row.net })),
        currency,
        (index, time) =>
          index === 0 ? t`开始 ${formatDateTime(time, zone)}` : t`第 ${index} 笔 ${formatDateTime(time, zone)}`,
      ),
    [trades, currency, zone, t],
  )
  const deepest = useMemo(() => deepestDrawdown(curve.points), [curve])
  if (curve.points.length < 2) return null
  const net = shown.reduce((sum, row) => sum.plus(row.net), ZERO)
  const filtered = range !== null
  const changed = filtered || picked
  return (
    <div className="kc-run-curve">
      <EquityCurve
        points={curve.points}
        title={t`累计净盈亏与回撤`}
        hint={t`只算已平仓的净盈亏，持仓期间的浮动盈亏引擎没按时间记。点一个点选它所在的那段回撤，或在图上拖一下框一段。`}
        name={t`净盈亏 ${currency}`}
        axis={(value) => formatSignedMoney(dec(String(value)), currency)}
        label={t`已平仓累计净盈亏与回撤，可点选或框选一段`}
        zone={zone}
        actions={
          <Button size="sm" disabled={!deepest} onClick={() => deepest && onRange(deepest)}>
            {t`最深一段回撤`}
          </Button>
        }
        select={{
          range,
          label: t`在曲线上选一段回撤`,
          onPick: (index) => {
            onPickTrade(null)
            onRange(drawdownAt(curve.points, index))
          },
          onBrush: (from, to) => {
            onPickTrade(null)
            onRange({ from, to })
          },
          onClear: onAll,
        }}
      />
      {changed && (
        <p className="kc-run-filter" role="status">
          <span>
            {filtered
              ? shown.length === 0
                ? t`这一段里没有已平仓的交易`
                : t`只看这一段：${shown.length} 笔，净盈亏 ${formatSignedMoney(net, currency)} ${currency}`
              : t`正看一笔交易的经过`}
          </span>
          <Button size="sm" onClick={onAll}>{t`显示全部`}</Button>
        </p>
      )}
    </div>
  )
}

/** 一笔交易的经过：开仓、平仓各一栏，每栏从下单、成交到入账；缺的环节写「引擎没记」。 */
function TripJourneyView({
  trade,
  locate,
  phases,
}: {
  trade: Result
  locate: InstanceReview['locate']
  phases: JourneyPhase[]
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { trip } = trade
  const [error, setError] = useState('')
  const at = (time: number | null) => (time === null ? '—' : formatTime(time, false, zone))
  return (
    <section className="kc-run-journey" aria-label={t`这笔交易的经过`}>
      <header>
        <strong>
          {trip.direction === 'long' ? t`多` : t`空`} {instrumentCode(trip.instrument)}
        </strong>
        <span>
          {formatDateTime(trip.openTime, zone)} → {formatDateTime(trade.closeTime, zone)}
        </span>
        <PnlText value={trade.net.toNumber()}>{signed(trade.net)}</PnlText>
        {locate && (
          <Button
            size="sm"
            onClick={() => {
              const result = locate(trip, trade.closeTime)
              if (!result.ok) setError(result.message)
            }}
          >
            {t`图上查看`}
          </Button>
        )}
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="kc-run-journey-phases">
        {phases.map((phase) => (
          <section key={phase.id} data-phase={phase.id} aria-label={phase.label}>
            <h5>{phase.label}</h5>
            <ol>
              {phase.stages.map((stage) => (
                <li key={stage.id} data-stage={stage.id} data-missing={stage.lines.length === 0 || undefined}>
                  <h6>{stage.label}</h6>
                  {stage.lines.length === 0 && <p className="kc-run-journey-missing">{t`引擎没记`}</p>}
                  {stage.lines.map((line, index) => (
                    <p key={index}>
                      <time>{at(line.time)}</time>
                      <span>
                        {line.text}
                        {line.detail && <small>{line.detail}</small>}
                      </span>
                    </p>
                  ))}
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
      <p className="kc-run-journey-missing">{t`当时的信号引擎没记：它只留最近一根 K 线的决定，不存每笔交易的`}</p>
    </section>
  )
}
