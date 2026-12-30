// SPDX-License-Identifier: AGPL-3.0-only
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@katana-ui/react'
import { DataGrid, type DataGridProps } from '@katana-ui/react/blocks'
import type { Fee } from '@katanaview/ledger'
import type { EnginePosition } from '@katanaview/market/wire/engine'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type ReactNode } from 'react'
import { PanelState } from '../../kit/PanelState'
import type { ListColumn } from '../../kit/table/ListTable'
import { instrumentCode } from '../../ledger-tables/ledger-view'
import { pnlTone, sideName, versionLabel } from '../run-center-model'
import { formatDateTime, formatIso, formatTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { fillKey, instanceKey, matchesOrder, orderKey } from './selection'
import type { StrategyInstance } from './types'
import { averageText, inspectActivity, instanceActivity, orderStatus, orderTypeName, quantityText } from './activity'
import { RunTimeline, type RunTimelineProps } from '../timeline/RunTimeline'
import { CostPane, type GrossByCurrency } from './CostPane'
import { closedReturns } from './closed-returns'
import { InstanceReturns, type InstanceReview } from './InstanceReturns'
import type { AuditRow, BoardFill, BoardOrder, StrategyView } from './types'
import './views.css'

const dash = '—'
const time = (ms: number | null) => (ms === null ? dash : formatTime(ms))
const stamp = (ms: number | null) => (ms === null ? dash : formatDateTime(ms))
const feesText = (fees?: Fee[]) => fees?.map((f) => `${f.amount} ${f.currency}`).join(' · ') || dash
const direction = (side: string) =>
  side === 'BUY' || side === 'LONG' ? 'up' : side === 'SELL' || side === 'SHORT' ? 'down' : undefined

/** 持仓数量：币数带单位，张数在悬停里（见 ../held-size）。 */
function positionSize(
  instance: StrategyInstance | null,
  row: { instrumentId: string; positionSide: string; quantity: string },
) {
  return (
    instance?.positionSizes?.get(`${row.instrumentId}|${row.positionSide}`) ?? {
      text: quantityText(instance, row.instrumentId, row.quantity),
      hint: undefined,
    }
  )
}

function Pair({ main, sub }: { main: ReactNode; sub: ReactNode }) {
  return (
    <span className="kc-run-pair">
      <span>{main}</span>
      <span>{sub}</span>
    </span>
  )
}

// 沿用运行中心的 DataGrid 行打开语义。方向键只移动光标，回车或单击才切换观察范围。
function Grid<Row extends object>({
  columns,
  empty,
  isOpened,
  ...props
}: Pick<DataGridProps<Row>, 'label' | 'rows' | 'rowId' | 'onOpen' | 'restoreRow'> & {
  isOpened?: (row: Row) => boolean
  columns: ListColumn<Row>[]
  empty: string
}) {
  const zone = useDisplayZone()
  if (!props.rows.length) return <PanelState title={empty} />
  return (
    <DataGrid
      {...props}
      columns={columns}
      layout={columns.map(({ id, width, label, align }) => ({ id, width, label, align, visible: true }))}
      rowState={{ isOpened }}
      rowProps={(row) => ({ 'aria-current': isOpened?.(row) || undefined })}
      timeZone={zone}
      collapseColumns={false}
      density="relaxed"
      autoRowHeight
      stretch
      ruled
    />
  )
}

function Positions({ view }: { view: StrategyView }) {
  const { t } = useLingui()
  return (
    <Grid<EnginePosition>
      label={t`实例持仓`}
      rows={view.selected?.positions ?? []}
      empty={t`该实例暂无持仓`}
      rowId={(r) => `${r.instrumentId}:${r.positionSide}`}
      isOpened={(r) => r.instrumentId === view.symbol}
      onOpen={(r) => view.pickSymbol(r.instrumentId)}
      columns={[
        {
          id: 'symbol',
          label: t`品种`,
          width: 94,
          title: (r) => r.instrumentId,
          text: (r) => instrumentCode(r.instrumentId),
          cell: (r) => <Pair main={instrumentCode(r.instrumentId)} sub={sideName(r.positionSide)} />,
        },
        {
          id: 'quantity',
          label: t`持仓量`,
          width: 56,
          align: 'end',
          text: (r) => positionSize(view.selected, r).text,
          title: (r) => positionSize(view.selected, r).hint,
          tone: (r) => direction(r.positionSide),
        },
        {
          id: 'entry',
          label: t`均价`,
          width: 66,
          align: 'end',
          text: (r) => averageText(view.selected, r.instrumentId, r.avgPxOpen),
          title: (r) => r.avgPxOpen ?? dash,
        },
        {
          id: 'pnl',
          label: t`未实现`,
          width: 66,
          align: 'end',
          text: (r) => r.unrealizedPnl ?? dash,
          tone: (r) => pnlTone(r.unrealizedPnl) ?? undefined,
        },
      ]}
    />
  )
}

function Trace({ open, label }: { open: () => void; label: string }) {
  const { t } = useLingui()
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={t`追踪 ${label}`}
      onClick={(event) => {
        event.stopPropagation()
        open()
      }}
    >
      {t`追踪`}
    </Button>
  )
}

function Orders({ view }: { view: StrategyView }) {
  const { t } = useLingui()
  return (
    <Grid<BoardOrder>
      label={t`实例订单`}
      rows={view.scope.orders}
      empty={t`该实例暂无订单`}
      rowId={orderKey}
      onOpen={view.pickOrder}
      restoreRow={view.order && orderKey(view.order)}
      isOpened={(r) => !!view.order && matchesOrder(r, view.order)}
      columns={[
        {
          id: 'order',
          label: t`品种 / 单号`,
          width: 70,
          text: (r) => r.clientOrderId,
          title: (r) => `${r.instrumentId} · ${r.clientOrderId} · ${stamp(r.tsLast)}`,
          cell: (r) => <Pair main={instrumentCode(r.instrumentId)} sub={<bdi>{r.clientOrderId}</bdi>} />,
        },
        {
          id: 'status',
          label: t`状态`,
          width: 58,
          text: (r) => orderStatus(r.orderStatus),
          cell: (r) => <Pair main={orderStatus(r.orderStatus)} sub={time(r.tsLast)} />,
        },
        {
          id: 'qty',
          label: t`委托量`,
          width: 58,
          align: 'end',
          text: (r) => `${sideName(r.orderSide)} ${quantityText(view.selected, r.instrumentId, r.quantity)}`,
          tone: (r) => direction(r.orderSide),
          cell: (r) => {
            const side = sideName(r.orderSide)
            const quantity = quantityText(view.selected, r.instrumentId, r.quantity)
            if (r.orderStatus === 'FILLED' && r.quantity === r.filledQty) return <Pair main={side} sub={quantity} />
            return (
              <Pair
                main={`${side} ${quantity}`}
                sub={t`成 ${quantityText(view.selected, r.instrumentId, r.filledQty)}`}
              />
            )
          },
        },
        {
          id: 'price',
          label: t`委托价`,
          width: 65,
          align: 'end',
          text: (r) => r.price ?? orderTypeName(r.orderType),
          title: (r) => t`${orderTypeName(r.orderType)} · 成交均价 ${r.avgPx ?? dash}`,
          cell: (r) => (
            <Pair
              main={r.price ?? orderTypeName(r.orderType)}
              sub={averageText(view.selected, r.instrumentId, r.avgPx)}
            />
          ),
        },
        {
          id: 'trace',
          label: t`追踪`,
          width: 45,
          title: (r) => (r.ledgerId ? t`查看订单追踪` : t`缺少对应台账记录`),
          cell: (r) =>
            r.ledgerId ? <Trace open={() => view.trace({ orderId: r.ledgerId! })} label={r.clientOrderId} /> : dash,
        },
      ]}
    />
  )
}

function Fills({ view, gross }: { view: StrategyView; gross: GrossByCurrency }) {
  return <CostPane view={view} gross={gross} fills={<FillTable view={view} />} />
}

function FillTable({ view }: { view: StrategyView }) {
  const { t } = useLingui()
  const { fills, costs, fees } = view.scope
  const partial = fills.some((fill) => !costs.get(fill)?.fees.length)
  return (
    <>
      <Grid<BoardFill>
        label={t`实例成交`}
        rows={fills}
        empty={view.order ? t`此订单暂无成交` : t`该实例暂无成交`}
        rowId={fillKey}
        onOpen={view.pickFill}
        restoreRow={view.fill ? fillKey(view.fill) : null}
        isOpened={(r) => r === view.fill}
        columns={[
          {
            id: 'fill',
            label: t`品种 / 时间`,
            width: 74,
            text: (r) => time(r.tsEvent),
            title: (r) => `${stamp(r.tsEvent)} · ${r.instrumentId} · ${r.clientOrderId} · ${r.tradeId}`,
            cell: (r) => (
              <Pair
                main={instrumentCode(r.instrumentId)}
                sub={r.fromLedger ? t`${time(r.tsEvent)} · 台账` : time(r.tsEvent)}
              />
            ),
          },
          {
            id: 'price',
            label: t`成交价`,
            width: 78,
            align: 'end',
            text: (r) => r.lastPx,
            tone: (r) => direction(r.orderSide),
            cell: (r) => (
              <Pair
                main={r.lastPx}
                sub={`${sideName(r.orderSide)} ${quantityText(view.selected, r.instrumentId, r.lastQty, r.fromLedger)}`}
              />
            ),
          },
          // 引擎的单没有到达价，算不出滑点；一笔都没有时不摆这一列。
          ...(fills.some((fill) => costs.get(fill)?.bps != null)
            ? [
                {
                  id: 'slip',
                  label: t`滑点 bp`,
                  width: 60,
                  align: 'end',
                  text: (r) => costs.get(r)?.bps ?? t`缺基准价`,
                  tone: (r) => costs.get(r)?.tone,
                  title: (r) => {
                    const cost = costs.get(r)
                    if (cost?.bps == null) return t`没有可核实的订单到达价，无法计算滑点`
                    const hint = t`正值为不利滑点，负值为有利滑点`
                    return cost.rawBps == null ? hint : `${cost.rawBps} bp · ${hint}`
                  },
                } satisfies ListColumn<BoardFill>,
              ]
            : []),
          {
            id: 'fees',
            label: t`费用`,
            width: 84,
            align: 'end',
            text: (r) => feesText(costs.get(r)?.fees),
          },
        ]}
      />
      {fills.length > 0 && (
        <div className="kc-run-total">
          <span>
            {t`${fills.length} 笔`} · {partial || view.selected?.fillsTruncated ? t`已知费用` : t`合计费用`}
          </span>
          <span>{feesText(fees)}</span>
        </div>
      )}
    </>
  )
}

function Audit({ view, auditId }: { view: StrategyView; auditId?: string | null }) {
  const { t } = useLingui()
  return (
    <Grid<AuditRow>
      label={t`实例审计记录`}
      rows={view.scope.audit}
      empty={t`暂无可归属的审计记录`}
      rowId={(r) => r.id}
      restoreRow={auditId}
      isOpened={(r) => r.id === auditId}
      onOpen={(r) => {
        const order = view.scope.orders.find((o) => matchesOrder(r, o))
        if (order) view.pickOrder(order)
        else if (r.trace) view.trace(r.trace)
      }}
      columns={[
        {
          id: 'time',
          label: t`时间`,
          width: 80,
          text: (r) => time(r.time),
          title: (r) => stamp(r.time),
          cell: (r) => <Pair main={time(r.time)} sub={r.clientOrderId} />,
        },
        {
          id: 'event',
          label: t`事件`,
          width: 138,
          text: (r) => `${r.label} ${r.detail}`,
          title: (r) => r.detail,
          cell: (r) => <Pair main={r.label} sub={r.detail} />,
        },
        {
          id: 'trace',
          label: t`追踪`,
          width: 56,
          cell: (r) =>
            r.trace ? <Trace open={() => view.trace(r.trace!)} label={r.clientOrderId ?? r.label} /> : dash,
        },
      ]}
    />
  )
}

export function StrategyPane({
  view,
  review,
  timeline,
}: {
  view: StrategyView
  review?: InstanceReview
  timeline: Omit<RunTimelineProps, 'selected'>
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [tab, setTab] = useState(review?.trips.some((trip) => trip.status === 'closed') ? 'returns' : 'activity')
  const [picked, setPicked] = useState<{ key: string; id: string } | null>(null)
  const { selected, scope } = view
  const orderId = view.order?.clientOrderId
  const activity = useMemo(() => selected && instanceActivity(selected), [selected])
  const gross: GrossByCurrency = useMemo(
    () => new Map(closedReturns(view.costTrips ?? []).map((group) => [group.currency, group.gross])),
    [view.costTrips],
  )
  if (!selected || !activity)
    return (
      <>
        <p className="kc-run-empty" role="status">
          {view.empty || t`请选择策略实例`}
        </p>
        <RunTimeline {...timeline} selected={null} />
      </>
    )
  const key = instanceKey(selected)
  const eventId = picked?.key === key ? picked.id : null
  const latest = activity.events[0]
  const [position] = selected.positions
  const panes = [
    { id: 'positions', label: t`持仓`, Pane: Positions },
    { id: 'orders', label: t`订单`, Pane: Orders },
    { id: 'trades', label: t`成交与成本`, Pane: Fills },
    { id: 'journal', label: t`审计`, Pane: Audit },
  ]
  return (
    <Tabs value={tab} onValueChange={setTab} className="kc-run-tabs">
      <div className="kc-run-context">
        <span>
          {selected.id} · {selected.account} ·{' '}
          <span title={selected.catalogVersion}>{versionLabel(selected.catalogVersion, selected.versionDate)}</span> ·{' '}
          {selected.state}
        </span>
        {orderId && <Button size="sm" onClick={() => view.pickOrder(null)}>{t`清除订单筛选`}</Button>}
      </div>
      <div className="kc-run-activity-summary">
        <span>
          {t`订单 ${selected.orders.length}`} ·{' '}
          {selected.fillsTruncated ? t`已知成交 ${activity.fillCount}` : t`成交 ${activity.fillCount}`}
        </span>
        {selected.positions.length === 1 && (
          <span>
            {instrumentCode(position.instrumentId)} · {sideName(position.positionSide)}{' '}
            <span title={positionSize(view.selected, position).hint}>{positionSize(view.selected, position).text}</span>
          </span>
        )}
        {selected.positions.length > 1 && <span>{t`持仓 ${selected.positions.length}`}</span>}
        {latest && (
          <span>
            {t`最近事件`} {formatIso(latest.at, zone).replace('T', ' ')}
          </span>
        )}
        {selected.fillsTruncated && tab !== 'trades' && <span>{t`引擎仅返回部分成交`}</span>}
        {activity.missing > 0 && <span>{t`${activity.missing} 条缺少有效时间，未上轴`}</span>}
      </div>
      {orderId && (
        <span className="kc-run-partial">
          {t`订单 ${orderId} · ${scope.fills.length} 笔成交`}
          {tab === 'activity' && t`（事件按整个实例显示）`}
        </span>
      )}
      <TabsList variant="line" aria-label={t`实例明细`}>
        {review && <TabsTrigger value="returns">{t`盈亏`}</TabsTrigger>}
        <TabsTrigger value="activity">{t`时间带`}</TabsTrigger>
        {panes.map(({ id, label }) => (
          <TabsTrigger key={id} value={id}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {review && (
        <TabsContent value="returns">
          <InstanceReturns key={key} view={view} review={review} />
        </TabsContent>
      )}
      <TabsContent value="activity">
        <RunTimeline
          key={JSON.stringify([key, zone])}
          {...timeline}
          selected={selected.id}
          timeline={{
            events: activity.events,
            missing: activity.missing,
            picked: eventId,
            pick: (id) => setPicked({ key, id }),
            inspect: (event) => {
              setPicked({ key, id: event.id })
              setTab(inspectActivity(event, view))
            },
          }}
        />
      </TabsContent>
      {panes.map(({ id, Pane }) => (
        <TabsContent key={id} value={id}>
          <div className="kc-run-pane" data-view={id}>
            {selected.fillsTruncated && id === 'trades' && (
              <span className="kc-run-partial">{t`引擎仅返回部分成交，已合并可核实的台账记录`}</span>
            )}
            <Pane key={key} view={view} auditId={eventId} gross={gross} />
          </div>
        </TabsContent>
      ))}
    </Tabs>
  )
}
