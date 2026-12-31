// SPDX-License-Identifier: AGPL-3.0-only
import { i18n, type MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import {
  arrivalBook,
  dec,
  formatPrice,
  formatQty,
  type Account,
  type Arrival,
  type ArrivalBasis,
  traceOrder,
  traceRejected,
  type IntentBy,
  type InstrumentSpec,
  type Message,
  type Order,
  type OrderEventKind,
  type TraceFill,
  type TraceStep,
} from '@katanaview/ledger'
import { CornerDownRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useOrderTrace } from './use-order-trace'
import { applyPriorTrades, costFillsFromTrace, priorTradeQueries } from '../run-center/strategy/analysis'
import { useSelector } from '@tanstack/react-store'
import { openSourceIds } from '../../connections/connect/connection'
import { usePanelHost } from '../kit/host'
import { useStrategyBenchmarks } from '../run-center/strategy/use-strategy-benchmarks'
import { done, executionRows } from '../run-center/strategy/execution-monitor'
import {
  formatExecutionValue as format,
  leafKeys,
  orderCost,
  orderMismatch,
  orderWindow,
  priceFromBook,
  type ExecutionSample,
} from '../run-center/strategy/interval-cost'
import type { StrategyInstance } from '../run-center/strategy/types'
import { usePriorTrades } from '../run-center/strategy/use-prior-trades'
import { useCostBasisLabels } from '../run-center/strategy/use-cost-exclusions'
import { translateMessage } from '../../i18n/translate-message'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { ListTable, type ListColumn } from '../kit/table/ListTable'
import type { PanelDialogProps } from '../kit/types'
import { feeSummary, slippageBps, slippageTone, type TraceData } from './order-trace-view'
import {
  ORDER_STATE_NAMES,
  ORDER_TYPE_NAMES,
  SIDE_NAMES,
  instrumentCode,
  orderKindText,
  executionMethodLabel,
  readAccounts,
} from './ledger-view'
import { useInstrumentPlaces, useLedgerRead } from './use-ledger'
import { buildOrderProgress, type OrderProgress } from './order-progress'
import { OrderProgressCell, progressLabel } from './OrderProgressCell'
import '../../styles/order-trace.css'

// 订单追踪（#1992，能力地图 3.4）：一笔单从意图到图上标记的完整链。打开方式 ctx.openPanelDialog('trace', { orderId })；
// 被网关拦下、没有委托的单传 { intentId }，只有前两步。参照：NinjaTrader 的 Orders / Executions 页签、QuantConnect 实盘订单事件流、
// OKX 订单详情的成交明细（只读、记出处，不抄；2026-11-15 凭文档记忆，待核对）。

export type TraceParams = { orderId: string; markerOrders?: string[] } | { intentId: string }

export function asTraceParams(params: unknown): TraceParams | null {
  if (typeof params !== 'object' || params === null) return null
  const { orderId, intentId, markerOrders } = params as Record<string, unknown>
  if (typeof orderId === 'string') {
    if (
      Array.isArray(markerOrders) &&
      markerOrders.includes(orderId) &&
      markerOrders.every((id) => typeof id === 'string' && id)
    )
      return { orderId, markerOrders: [...new Set<string>(markerOrders)] }
    return { orderId }
  }
  if (typeof intentId === 'string') return { intentId }
  return null
}

export function OrderTraceDialog({ open, onClose, params }: PanelDialogProps) {
  // 显示时区变了要重画（决策记录 0023）。
  useDisplayZone()
  const { t } = useLingui()
  const target = asTraceParams(params)
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`订单追踪`}
      description={t({
        message: '从谁发起、网关怎么判，到场所回报、逐笔成交、入账和图上标记。',
        context: 'tooltip',
      })}
      width={760}
      className="kc-lt-dialog kc-ot-dialog"
      footer={
        <>
          <span className="k-spacer" />
          <Button onClick={onClose}>{t`关闭`}</Button>
        </>
      }
    >
      {target ? <TraceBody key={'orderId' in target ? target.orderId : target.intentId} target={target} /> : null}
    </ConsoleDialog>
  )
}

const BASIS_NAMES: Record<ArrivalBasis, MessageDescriptor> = {
  mid: msg`中间价`,
  last: msg`最新成交`,
  mark: msg`标记价`,
}

/** 到达价写成「到达价（中间价 100.5，3 秒前）」：是哪一种价、价多少、取价时它有多旧；旧记录没有数据时间戳就不写多旧。 */
function arrivalText(arrival: Arrival): string {
  const book = arrivalBook(arrival)
  if (!book) return i18n._(msg`未记录到达价`)
  const value = book.basis === 'mid' ? dec(book.bid).plus(book.ask).div(2).toFixed() : book.bid
  const name = i18n._(BASIS_NAMES[book.basis])
  if (arrival.dataTime == null) return i18n._(msg`到达价（${name} ${value}）`)
  const seconds = Math.max(0, Math.round((arrival.time - arrival.dataTime) / 1000))
  return i18n._(msg`到达价（${name} ${value}，${seconds} 秒前）`)
}

const BY_NAMES = (by: IntentBy | 'unknown', agent: string | null, strategy: string | null): string => {
  switch (by) {
    case 'human':
      return i18n._(msg`人在界面上下的单`)
    case 'assistant_approved':
      return i18n._(msg`AI 助手 ${agent ?? ''} 提的单，人接受后才下`)
    case 'strategy':
      return strategy ? i18n._(msg`下单策略 ${strategy} 自动下的单`) : i18n._(msg`策略下单 · 未报策略编号`)
    case 'external':
      return i18n._(msg`外部下单：交易所里别处下的单`)
    default:
      return i18n._(msg`不可知：这张单没有意图记录（旧来源或导入）`)
  }
}

const EVENT_NAMES: Record<OrderEventKind, MessageDescriptor> = {
  sent: msg`发给场所`,
  ack: msg`交易所确认收到`,
  amended: msg`改单`,
  deferred: msg`顺延`,
  partial: msg`部分成交`,
  filled: msg`全部成交`,
  canceled: msg`已撤销`,
  rejected: msg`场所拒绝`,
  expired: msg`已过期`,
}

function TraceBody({ target }: { target: TraceParams }) {
  const { t } = useLingui()
  const [selected, setSelected] = useState<string | null>(null)
  const { data, instance, parents, reported } = useOrderTrace(
    'orderId' in target ? (selected ?? target.orderId) : undefined,
  )
  const accounts = useLedgerRead(readAccounts)
  const places = useInstrumentPlaces()
  const nodes = useMemo(() => buildOrderProgress(data.orders, data.trades, data.intents, data.specs), [data])
  const resolved = useMemo(() => {
    if ('intentId' in target) {
      const intent = data.intents.get(target.intentId)
      return intent ? { kind: 'intent' as const, intent, steps: traceRejected(intent) } : null
    }
    const trace = traceOrder(selected ?? target.orderId, data)
    return trace ? { kind: 'order' as const, trace } : null
  }, [target, selected, data])
  if (!resolved) return <p className="kc-ot">{t`台账里找不到这笔单（可能已被清掉）。`}</p>

  const current = resolved.kind === 'order' ? nodes.get(resolved.trace.order.id) : undefined
  const stepText = (
    step: TraceStep,
    instrument: string,
  ): { stage: string; text: string; bad?: boolean; unknown?: boolean } => {
    const p = places(instrument)
    switch (step.stage) {
      case 'intent': {
        const who = BY_NAMES(step.by, step.agent, step.strategyId ?? instance?.id ?? null)
        const where = step.arrival ? arrivalText(step.arrival) : t`未记录到达价`
        const version =
          step.by === 'strategy'
            ? step.strategyVersionId
              ? t`策略版本 ${step.strategyVersionId}`
              : t`策略版本未报`
            : ''
        return {
          stage: step.inherited ? t`母单意图` : t`意图`,
          text: [who, version, step.parentPrice ? t`取自母单` : '', where].filter(Boolean).join(' · '),
          unknown: step.by === 'unknown',
        }
      }
      case 'gate': {
        if (step.verdict === 'unknown') return { stage: t`网关`, text: t`没有判定记录`, unknown: true }
        const rules = step.rules.join(', ')
        if (step.verdict === 'rejected' || step.verdict === 'declined' || step.verdict === 'expired') {
          const reason = step.reason ? translateMessage(step.reason as Message) : t`没有记下原话`
          return { stage: t`网关`, text: rules ? t`拒绝（${rules}）：${reason}` : t`拒绝：${reason}`, bad: true }
        }
        return { stage: t`网关`, text: rules ? t`放行（${rules}）` : t`放行` }
      }
      case 'venue': {
        const name = i18n._(EVENT_NAMES[step.event])
        return {
          stage: t`场所`,
          text: step.note ? t`${name}：${step.note}` : name,
          bad: step.event === 'rejected',
        }
      }
      case 'fill': {
        const bps = slippageBps(step.fill.slippage)
        const basis = step.fill.slippage.basis ? i18n._(BASIS_NAMES[step.fill.slippage.basis]) : null
        const fee = feeSummary(step.fill.fees)
        const parts = [
          `${formatQty(step.fill.qty, p.qty)} @ ${formatPrice(step.fill.price, p.price)}`,
          fee ? t`费用 ${fee}` : t`手续费未回报`,
          reported?.has(step.fill.tradeId) ? t`费用来自引擎` : '',
          step.fill.execId ? t`成交号 ${step.fill.execId}` : t`台账成交 ${step.fill.tradeId}`,
          bps ? t`滑点 ${bps} bps（相对${basis ?? ''}）` : '',
        ]
        return { stage: t`成交`, text: parts.filter(Boolean).join(' · ') }
      }
      case 'ledger': {
        if (step.count === 0 && current?.children.length && current.progress)
          return { stage: t`台账`, text: t`成交按子单入账，选择下方子单查看明细` }
        if (step.count === 0) return { stage: t`台账`, text: t`还没有成交入账` }
        const fee = feeSummary(step.fees)
        const missing = resolved.kind === 'order' ? resolved.trace.fills.filter((fill) => !fill.fees.length).length : 0
        const qty = formatQty(step.qty, p.qty)
        const parts = [
          t`入账 ${step.count} 笔，共 ${qty}`,
          step.avgPrice ? t`均价 ${formatPrice(step.avgPrice, p.price)}` : '',
          fee ? (missing ? t`已报费用 ${fee}` : t`费用 ${fee}`) : '',
          missing ? t`缺 ${missing} 笔手续费` : '',
          resolved.kind === 'order' && resolved.trace.fills.some((fill) => reported?.has(fill.tradeId))
            ? t`含引擎回报，台账未单列`
            : '',
        ]
        return { stage: t`台账`, text: parts.filter(Boolean).join(' · ') }
      }
      case 'chart':
        if (step.count === 0 && current?.children.length && current.progress)
          return { stage: t`图上`, text: t`成交标记见对应子单` }
        return {
          stage: t`图上`,
          text: step.count === 0 ? t`没有成交，图上没有标记` : t`图上有 ${step.count} 个成交标记`,
        }
    }
  }

  const steps = resolved.kind === 'order' ? resolved.trace.steps : resolved.steps
  const instrument = resolved.kind === 'order' ? resolved.trace.order.instrument : resolved.intent.instrument
  const head =
    resolved.kind === 'order'
      ? headLine(resolved.trace.order)
      : `${i18n._(SIDE_NAMES[resolved.intent.request.side])}${i18n._(ORDER_TYPE_NAMES[resolved.intent.request.type])} ${resolved.intent.request.qty}`
  const order = resolved.kind === 'order' ? resolved.trace.order : null
  const accountId = resolved.kind === 'order' ? resolved.trace.order.accountId : resolved.intent.accountId
  const owner = accounts.find((x) => x.id === accountId)
  const account = owner?.name ?? accountId
  const method = resolved.kind === 'order' ? resolved.trace.method : undefined
  const tree = current ? relatedOrders(current, nodes) : []
  const spec = data.specs.get(instrument)
  const bps = current && slippageBps(current.slippage)
  const markerOptions =
    'orderId' in target
      ? target.markerOrders?.flatMap((id) => {
          const item = nodes.get(id)?.order
          if (!item || item.instrument !== instrument) return []
          const name = accounts.find((row) => row.id === item.accountId)?.name ?? item.accountId
          return [[id, [name, item.exchangeOrderId || id, headLine(item)].join(' · ')] as const]
        })
      : undefined
  return (
    <div className="kc-ot">
      {order && markerOptions && markerOptions.length > 1 && (
        <div className="kc-ot-head">
          <span>{t`同一标记 · ${markerOptions.length} 笔委托`}</span>
          <Select
            label={t`切换标记中的委托`}
            value={markerOptions.some(([id]) => id === order.id) ? order.id : null}
            placeholder={t`查看标记中的委托`}
            options={markerOptions}
            onValue={setSelected}
          />
        </div>
      )}
      <div className="kc-ot-head" data-testid="order-trace-head">
        <strong>{instrumentCode(instrument)}</strong>
        <span>{head}</span>
        <span title={accountId}>
          {t`账户`} · {account}
        </span>
        {order && (
          <span title={order.id}>
            {order.exchangeOrderId ? t`场所委托号` : t`台账委托号`} · {order.exchangeOrderId || order.id}
          </span>
        )}
        {order && parents && (parents.has(order.id) || current?.children.some((c) => parents.has(c.order.id))) && (
          <span>{t`母子关系来自引擎`}</span>
        )}
        {method ? (
          <span>
            {executionMethodLabel(method)} · {t`算法版本未报`}
          </span>
        ) : (
          (current?.scope === 'parent' || current?.scope === 'child') && <span>{executionMethodLabel('split')}</span>
        )}
      </div>
      {current && (
        <section className="kc-ot-progress" aria-label={t`执行进度`}>
          <OrderProgressCell mode="summary" node={current} spec={spec} places={places(instrument).qty} />
          <div className="kc-ot-metrics">
            <span>
              {t`成交均价`}{' '}
              <strong>{current.avgPrice ? formatPrice(current.avgPrice, places(instrument).price) : '—'}</strong>
            </span>
            <span>
              {t`到达滑点`} <strong>{bps ? bps + ' bp' : '—'}</strong>
            </span>
            <span>
              {current.scope === 'parent'
                ? t`按子单成交汇总，时间线仅列母单自身记录`
                : current.scope === 'single'
                  ? t`仅统计本单成交`
                  : null}
            </span>
          </div>
          {instance && current.scope !== 'conflict' && dec(current.filledQty).gt(0) && (
            <TraceCost key={current.order.id} data={data} instance={instance} node={current} />
          )}
        </section>
      )}
      <ol className="kc-ot-steps" aria-label={t`追踪时间线`}>
        {steps.map((step, index) => {
          const view = stepText(step, instrument)
          return (
            <li
              key={`${step.stage}-${index}`}
              className={`kc-ot-step${view.bad ? ' is-bad' : ''}${view.unknown ? ' is-unknown' : ''}`}
              data-stage={step.stage}
            >
              <span className="kc-ot-stage">{view.stage}</span>
              <span className="kc-ot-time">{step.time === null ? '—' : formatDateTime(step.time)}</span>
              <span className="kc-ot-text">{view.text}</span>
            </li>
          )
        })}
      </ol>
      {resolved.kind === 'order' && resolved.trace.fills.length > 0 && (
        <section className="kc-ot-section">
          <h4>{t`逐笔成交`}</h4>
          <ListTable
            label={t`逐笔成交`}
            rows={resolved.trace.fills}
            rowId={(fill) => fill.tradeId}
            columns={fillColumns(places(instrument))}
          />
        </section>
      )}
      {order?.slice?.method.kind === 'twap' && <TwapTrace order={order} owner={owner} />}
      {current && tree.length > 1 && (
        <section className="kc-ot-section">
          <h4>{t`父单与子单`}</h4>
          <ListTable
            label={t`父单与子单`}
            rows={tree}
            maxHeight={230}
            rowId={(row) => row.node.order.id}
            columns={treeColumns(places(instrument), spec, current.order.id, setSelected)}
          />
        </section>
      )}
    </div>
  )
}

function TwapTrace({ order, owner }: { order: Order; owner: Account | undefined }) {
  const { t } = useLingui()
  const run = order.slice
  if (!run || run.method.kind !== 'twap') return null
  const { timeInterval, szLimit } = run.method
  if (owner?.external?.provider === 'okx')
    return (
      <section className="kc-ot-section">{t`OKX 原生执行 · 平均每笔 ${szLimit}，间隔 ${timeInterval} 秒。下方只列场所已回报的子单。`}</section>
    )
  if (owner?.source !== 'paper' && owner?.source !== 'replay') return null
  const pieces = [...(run.completed ?? []), ...(run.piece ? [run.piece] : [])]
  const start = (no: number) =>
    run.startedAt === undefined ? NaN : run.startedAt + (no - 1) * Number(timeInterval) * 1000
  const stamp = (time: number | undefined) =>
    time !== undefined && Number.isSafeInteger(time) ? formatDateTime(time) : '—'
  const label = owner.source === 'replay' ? t`回放撮合` : t`本机模拟撮合`
  return (
    <section className="kc-ot-section">
      <h4>{t`时间拆单记录`}</h4>
      <div>
        {label} · {t`每 ${timeInterval} 秒一片，常规数量 ${szLimit}`} · {t`计划结束`} {stamp(run.endsAt)}
      </div>
      {pieces.length === 0 ? (
        <div>{t`暂无分片回报`}</div>
      ) : (
        <>
          {pieces[0].no > 1 && <div>{t`早期分片未存档，仅展示已有记录`}</div>}
          <ListTable
            label={t`本机分片进度`}
            rows={pieces}
            rowId={(p) => String(p.no)}
            maxHeight={230}
            columns={[
              { id: 'no', label: t`序号`, width: 52, cell: (p) => String(p.no) },
              { id: 'planned', label: t`计划挂出`, width: 166, cell: (p) => stamp(start(p.no)) },
              { id: 'actual', label: t`实际挂出`, width: 166, cell: (p) => stamp(p.openedAt) },
              {
                id: 'delay',
                label: t`偏移 ms`,
                width: 90,
                align: 'end',
                cell: (p) =>
                  p.openedAt !== undefined && Number.isSafeInteger(start(p.no))
                    ? String(p.openedAt - start(p.no))
                    : '—',
              },
              {
                id: 'filled',
                label: t`已成 / 数量`,
                width: 115,
                align: 'end',
                cell: (p) => p.filledQty + ' / ' + p.qty,
              },
              { id: 'first', label: t`初始限价`, width: 92, align: 'end', cell: (p) => p.firstPrice ?? '—' },
              { id: 'price', label: t`最后限价`, width: 92, align: 'end', cell: (p) => p.price },
              {
                id: 'changes',
                label: t`改价次数`,
                width: 80,
                align: 'end',
                cell: (p) => (p.firstPrice === undefined ? '—' : String(p.changes ?? 0)),
              },
              {
                id: 'state',
                label: t`分片状态`,
                width: 100,
                cell: (p) =>
                  dec(p.filledQty).eq(p.qty)
                    ? t`已全成`
                    : p.open && order.endedAt == null
                      ? dec(p.filledQty).gt(0)
                        ? t`部分成交`
                        : t`挂单中`
                      : t`已停止`,
              },
            ]}
          />
        </>
      )}
    </section>
  )
}

// 与运行中心沿用同一母单执行期和同一批已核实的逐笔。事后取价不能填入到达价。
function TraceCost({ data, instance, node }: { data: TraceData; instance: StrategyInstance; node: OrderProgress }) {
  const { t } = useLingui()
  const labels = useCostBasisLabels()
  const host = usePanelHost()
  const ids = openSourceIds(useSelector(host.store, (s) => s.prefs.connections))
  const sample = useMemo<ExecutionSample | null>(() => {
    const rows = executionRows(instance.orders, 0, null)
    const matches = rows.filter(({ order }) => order.ledgerId === node.order.id)
    const row = matches[0]
    if (matches.length !== 1 || !row?.filled || !dec(row.filled).eq(node.filledQty)) return null
    const window = orderWindow(rows, row)
    if (!window) return null
    const keys = leafKeys(rows, row)
    const scoped = costFillsFromTrace(instance, data).filter((f) => keys.has(f.order))
    if (scoped.some((f) => !f.ledgerOrderId) || orderMismatch(window, rows, row, scoped)) return null
    return { row, window, fills: scoped, issue: done(row.order) ? null : 'running' }
  }, [data, instance, node])
  const queries = useMemo(() => priorTradeQueries(sample?.fills ?? []), [sample])
  const { prior, pending, failedPrices, retryPrices } = usePriorTrades(queries)
  const priced = applyPriorTrades(sample?.fills ?? [], prior)
  const replay = sample && !pending && !failedPrices && priced.every((f) => !f.bench) ? [sample] : []
  const history = useStrategyBenchmarks(replay, ids, new Set(), undefined)
  if (!sample) return <div className="kc-ot-metrics">{t`成交与执行记录未完整对应，无法核算整单损耗`}</div>
  if (failedPrices)
    return (
      <div className="kc-ot-metrics">
        {t`成交前价读取失败`}
        <Button size="sm" onClick={retryPrices}>{t`重试`}</Button>
      </div>
    )
  if (pending) return <div className="kc-ot-metrics">{t`正在读取成交前价`}</div>
  if (history.pending) return <div className="kc-ot-metrics">{t`正在核对下单时盘口`}</div>
  const source = replay.length ? history.lookup(sample.window) : undefined
  if (source?.missing === 'failed')
    return (
      <div className="kc-ot-metrics">
        {t`历史行情读取失败`}
        <Button size="sm" onClick={history.retry}>{t`重试`}</Button>
      </div>
    )
  const cost = orderCost(priceFromBook(priced, source?.book))
  if (!cost)
    return (
      <div className="kc-ot-metrics">
        {priced.some((f) => f.benchMissing)
          ? t`首笔成交前 5 秒内没有可用逐笔`
          : t`缺少合约规格或基准不一致，无法合计损耗`}
      </div>
    )
  const { stats, currency, benchmark, basis } = cost
  return (
    <div className="kc-ot-metrics" role="group" aria-label={t`本单执行损耗`}>
      <span>
        {labels[basis]} <strong>{format(benchmark)}</strong>
      </span>
      <span>
        {t`滑点`}{' '}
        <strong>
          {format(stats.slippage)} {currency}
        </strong>
      </span>
      {stats.missingFees ? (
        <span>{t`缺 ${stats.missingFees} 笔手续费`}</span>
      ) : !stats.feesComplete ? (
        <span>{t`异币费用未折算`}</span>
      ) : (
        <>
          <span>
            {t`手续费`}{' '}
            <strong>
              {format(stats.fee)} {currency}
            </strong>
          </span>
          <span>
            {t`损耗`}{' '}
            <strong>
              {format(stats.cost)} {currency}
            </strong>
          </span>
        </>
      )}
      {basis === 'before_fill' && <span>{t`不含等待成本`}</span>}
    </div>
  )
}

function headLine(order: Order): string {
  return `${orderKindText(order)} ${order.qty} · ${i18n._(ORDER_STATE_NAMES[order.state])}`
}

type TreeRow = { node: OrderProgress; depth: number }

/** 保留括号单等反向关联以便追踪。关联可见不等于计入执行进度。异常环不递归。 */
function relatedOrders(current: OrderProgress, nodes: ReadonlyMap<string, OrderProgress>): TreeRow[] {
  const linked = new Map<string, OrderProgress[]>()
  const seen = new Set<string>()
  const belongs = (node: OrderProgress) =>
    node.order.accountId === current.order.accountId && node.order.instrument === current.order.instrument
  for (const node of nodes.values()) {
    const id = node.order.parentId
    if (!id || !belongs(node)) continue
    const children = linked.get(id) ?? []
    children.push(node)
    linked.set(id, children)
  }
  let root = current
  while (root.order.parentId) {
    if (seen.has(root.order.id)) return []
    seen.add(root.order.id)
    const parent = nodes.get(root.order.parentId)
    if (!parent || !belongs(parent)) break
    root = parent
  }
  const rows: TreeRow[] = []
  const stack = [{ node: root, depth: 0 }]
  while (stack.length) {
    const row = stack.pop()!
    rows.push(row)
    const children = linked.get(row.node.order.id) ?? []
    for (const node of children.sort((a, b) => b.order.createdAt - a.order.createdAt))
      stack.push({ node, depth: row.depth + 1 })
  }
  return rows
}

function fillColumns(places: { price: number | null; qty: number | null }): ListColumn<TraceFill>[] {
  return [
    { id: 'time', label: i18n._(msg`时间`), width: 150, type: 'time', value: (f) => f.time },
    {
      id: 'qty',
      label: i18n._(msg`数量`),
      width: 90,
      align: 'end',
      text: (f) => formatQty(f.qty, places.qty),
    },
    {
      id: 'price',
      label: i18n._(msg`价格`),
      width: 110,
      align: 'end',
      text: (f) => formatPrice(f.price, places.price),
    },
    {
      id: 'fee',
      label: i18n._(msg`手续费`),
      width: 110,
      align: 'end',
      text: (f) => feeSummary(f.fees) ?? i18n._(msg`未回报`),
    },
    {
      id: 'slip',
      label: i18n._(msg`到达滑点 bp`),
      width: 150,
      align: 'end',
      text: (f) => {
        const bps = slippageBps(f.slippage)
        const basis = f.slippage.basis ? i18n._(BASIS_NAMES[f.slippage.basis]) : ''
        return bps === null ? '—' : i18n._(msg`${bps}（相对${basis}）`)
      },
      tone: (f) => slippageTone(f.slippage),
    },
  ]
}

function treeColumns(
  places: { price: number | null; qty: number | null },
  spec: InstrumentSpec | undefined,
  current: string,
  select: (id: string) => void,
): ListColumn<TreeRow>[] {
  return [
    {
      id: 'order',
      label: i18n._(msg`委托`),
      width: 170,
      type: 'custom',
      text: ({ node }) => orderKindText(node.order),
      cell: ({ node, depth }) => (
        <button
          className="kc-ot-select"
          type="button"
          aria-current={node.order.id === current ? 'true' : undefined}
          title={node.order.exchangeOrderId || node.order.id}
          onClick={() => select(node.order.id)}
        >
          {depth ? <CornerDownRight size={12} aria-hidden="true" /> : null}
          {orderKindText(node.order)} ·{' '}
          {node.order.exchangeOrderId || formatDateTime(node.order.createdAt).split(' ').at(-1)}
        </button>
      ),
    },
    {
      id: 'state',
      label: i18n._(msg`状态`),
      width: 90,
      text: ({ node }) => i18n._(ORDER_STATE_NAMES[node.order.state]),
    },
    {
      id: 'progress',
      label: i18n._(msg`进度（已成 / 目标）`),
      width: 245,
      type: 'custom',
      text: ({ node }) => progressLabel({ node, places: places.qty, spec }).text,
      cell: ({ node }) => <OrderProgressCell mode="detail" node={node} spec={spec} places={places.qty} />,
    },
    {
      id: 'avg',
      label: i18n._(msg`均价`),
      width: 100,
      align: 'end',
      text: ({ node }) => (node.avgPrice ? formatPrice(node.avgPrice, places.price) : '—'),
    },
    {
      id: 'slip',
      label: i18n._(msg`到达滑点 bp`),
      width: 100,
      align: 'end',
      text: ({ node }) => slippageBps(node.slippage) ?? '—',
      tone: ({ node }) => slippageTone(node.slippage),
    },
  ]
}
