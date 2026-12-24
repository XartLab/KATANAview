// SPDX-License-Identifier: AGPL-3.0-only
import { i18n, type MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import {
  arrivalBook,
  dec,
  formatPrice,
  formatQty,
  type Arrival,
  type ArrivalBasis,
  orderNode,
  traceOrder,
  traceRejected,
  type IntentBy,
  type Message,
  type Order,
  type OrderEventKind,
  type OrderNode,
  type TraceFill,
  type TraceStep,
} from '@katanaview/ledger'
import { useMemo } from 'react'
import { translateMessage } from '../../i18n/translate-message'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { ListTable, type ListColumn } from '../kit/table/ListTable'
import type { PanelDialogProps } from '../kit/types'
import { feeSummary, readTraceData, slippageBps, slippageTone } from './order-trace-view'
import { ORDER_STATE_NAMES, ORDER_TYPE_NAMES, SIDE_NAMES, instrumentCode } from './ledger-view'
import { useInstrumentPlaces, useLedgerRead } from './use-ledger'
import '../../styles/order-trace.css'

// 订单追踪（#1992，能力地图 3.4）：一笔单从意图到图上标记的完整链。打开方式 ctx.openPanelDialog('trace', { orderId })；
// 被网关拦下、没有委托的单传 { intentId }，只有前两步。参照：NinjaTrader 的 Orders / Executions 页签、QuantConnect 实盘订单事件流、
// OKX 订单详情的成交明细（只读、记出处，不抄；2026-11-15 凭文档记忆，待核对）。

export type TraceParams = { orderId: string } | { intentId: string }

export function asTraceParams(params: unknown): TraceParams | null {
  if (typeof params !== 'object' || params === null) return null
  const { orderId, intentId } = params as Record<string, unknown>
  if (typeof orderId === 'string') return { orderId }
  if (typeof intentId === 'string') return { intentId }
  return null
}

export function OrderTraceDialog({ ctx, open, onClose, params }: PanelDialogProps) {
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
      className="kc-lt-dialog"
      footer={
        <>
          <span className="k-spacer" />
          <Button onClick={onClose}>{t`关闭`}</Button>
        </>
      }
    >
      {target ? <TraceBody target={target} ctx={ctx} /> : null}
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
  if (!book) return i18n._(msg`没记到达价，滑点算不出`)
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
      return i18n._(msg`下单策略 ${strategy ?? ''} 自动下的单`)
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

function TraceBody({ target, ctx }: { target: TraceParams; ctx: PanelDialogProps['ctx'] }) {
  const { t } = useLingui()
  const data = useLedgerRead(readTraceData)
  const places = useInstrumentPlaces()
  const resolved = useMemo(() => {
    if ('intentId' in target) {
      const intent = data.intents.get(target.intentId)
      return intent ? { kind: 'intent' as const, intent, steps: traceRejected(intent) } : null
    }
    const trace = traceOrder(target.orderId, data)
    return trace ? { kind: 'order' as const, trace } : null
  }, [target, data])
  if (!resolved) return <p className="kc-ot">{t`台账里找不到这笔单（可能已被清掉）。`}</p>

  const stepText = (
    step: TraceStep,
    instrument: string,
  ): { stage: string; text: string; bad?: boolean; unknown?: boolean } => {
    const p = places(instrument)
    switch (step.stage) {
      case 'intent': {
        const who = BY_NAMES(step.by, step.agent, step.strategyId)
        const where = step.arrival ? arrivalText(step.arrival) : t`没记到达价，滑点算不出`
        return { stage: t`意图`, text: [who, where].filter(Boolean).join(' · '), unknown: step.by === 'unknown' }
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
          fee ? t`费用 ${fee}` : '',
          bps ? t`滑点 ${bps} bps（相对${basis ?? ''}）` : '',
        ]
        return { stage: t`成交`, text: parts.filter(Boolean).join(' · ') }
      }
      case 'ledger': {
        if (step.count === 0) return { stage: t`台账`, text: t`还没有成交入账` }
        const fee = feeSummary(step.fees)
        const qty = formatQty(step.qty, p.qty)
        const parts = [
          t`入账 ${step.count} 笔，共 ${qty}`,
          step.avgPrice ? t`均价 ${formatPrice(step.avgPrice, p.price)}` : '',
          fee ? t`费用 ${fee}` : '',
        ]
        return { stage: t`台账`, text: parts.filter(Boolean).join(' · ') }
      }
      case 'chart':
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
  const childNode =
    resolved.kind === 'order' && (hasKids(resolved.trace.order, data.orders) || resolved.trace.order.parentId)
      ? rootFor(resolved.trace.order, data)
      : null
  return (
    <div className="kc-ot">
      <div className="kc-ot-head" data-testid="order-trace-head">
        <strong>{instrumentCode(instrument)}</strong>
        <span>{head}</span>
      </div>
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
      {childNode && (
        <section className="kc-ot-section">
          <h4>{t`父单与子单`}</h4>
          <ListTable
            label={t`父单与子单`}
            rows={flatten(childNode)}
            rowId={(row) => row.node.order.id}
            columns={treeColumns(places(instrument), ctx, resolved.kind === 'order' ? resolved.trace.order.id : '')}
          />
        </section>
      )}
    </div>
  )
}

const hasKids = (order: Order, orders: readonly Order[]) => orders.some((item) => item.parentId === order.id)

function headLine(order: Order): string {
  return `${i18n._(SIDE_NAMES[order.side])}${i18n._(ORDER_TYPE_NAMES[order.type])} ${order.qty} · ${i18n._(ORDER_STATE_NAMES[order.state])}`
}

/** 这张单所在的那棵树（从最上面的父单起）。 */
function rootFor(order: Order, data: ReturnType<typeof readTraceData>): OrderNode {
  let root = order
  const seen = new Set<string>()
  while (root.parentId && !seen.has(root.id)) {
    seen.add(root.id)
    const parent = data.orders.find((item) => item.id === root.parentId)
    if (!parent) break
    root = parent
  }
  return orderNode(root, data)
}

type TreeRow = { node: OrderNode; depth: number }
function flatten(node: OrderNode, depth = 0): TreeRow[] {
  return [{ node, depth }, ...node.children.flatMap((child) => flatten(child, depth + 1))]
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
      text: (f) => feeSummary(f.fees) ?? '—',
    },
    {
      id: 'slip',
      label: i18n._(msg`滑点 bps`),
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
  _ctx: PanelDialogProps['ctx'],
  current: string,
): ListColumn<TreeRow>[] {
  return [
    {
      id: 'order',
      label: i18n._(msg`委托`),
      width: 190,
      text: ({ node, depth }) =>
        `${'\u00a0\u00a0'.repeat(depth)}${i18n._(SIDE_NAMES[node.order.side])}${i18n._(ORDER_TYPE_NAMES[node.order.type])}${
          node.order.id === current ? ' ◀' : ''
        }`,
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
      width: 210,
      type: 'custom',
      text: ({ node }) => `${formatQty(node.filledQty, places.qty)} / ${formatQty(node.targetQty, places.qty)}`,
      cell: ({ node }) => (
        <>
          <span
            className="kc-ot-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(node.progress * 100)}
          >
            <i style={{ width: `${Math.round(node.progress * 100)}%` }} />
          </span>
          {formatQty(node.filledQty, places.qty)} / {formatQty(node.targetQty, places.qty)}
        </>
      ),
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
      label: i18n._(msg`滑点 bps`),
      width: 100,
      align: 'end',
      text: ({ node }) => slippageBps(node.slippage) ?? '—',
      tone: ({ node }) => slippageTone(node.slippage),
    },
  ]
}
