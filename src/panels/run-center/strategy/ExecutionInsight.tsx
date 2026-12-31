// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { AiInsightCard, useDataLink, type DataSelection } from '@katana-ui/react/blocks'
import { dec } from '@katanaview/ledger'
import { useDisplayZone } from '../../../time/use-display-zone'
import { useInsightLabels } from '../../../ui/use-insight-labels'
import { costInsight, type ExecutionMetric, type InsightGroup } from './execution-insight'
import type { PricedFill } from './execution-cost'
import { EXECUTION_GROUP } from './use-execution-data'
import { venueOf } from './execution-monitor'
import { venueLabel } from './market-breakdown'
import { orderKey } from './selection'
import type { StrategyView } from './types'

export function ExecutionInsight({
  view,
  rows,
  metric,
  select,
  open,
}: {
  view: StrategyView
  rows: readonly PricedFill[]
  metric: ExecutionMetric
  select: (patch: DataSelection) => void
  open: () => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const labels = useInsightLabels()
  const { state } = useDataLink(EXECUTION_GROUP)
  const first = rows[0]
  if (!first) return null
  const { currency, basis } = first
  const orders = new Map(view.selected?.orders.map((order) => [orderKey(order), order]))
  const kind = metric.id === 'fees' ? 'fee' : metric.id
  const title = metric.label
  const count = kind === 'orders'
  const unit = count ? t`单` : currency
  const digits = count ? 0 : 2
  const { points, total, drivers, withFees } = costInsight(rows, kind, zone)
  const groups: Record<InsightGroup, string> = { venue: t`按场所`, symbol: t`按品种`, order: t`按订单` }
  const byOrder = rows.every(({ fill }) => orders.has(fill.order))
  const defaultGroup = state.symbol && byOrder ? 'order' : state.venue != null ? 'symbol' : 'venue'
  const read = (mode: string = defaultGroup) => {
    const group = mode === 'symbol' || mode === 'order' ? mode : 'venue'
    const list = drivers(group).map(({ key, amount, point }) => ({
      id: JSON.stringify([group, key]),
      amount: amount.toNumber(),
      point,
      value: amount.toFormat(digits),
      label:
        group === 'venue'
          ? venueLabel(key, t`未知场所`)
          : group === 'order'
            ? (orders.get(key)?.clientOrderId ?? '—')
            : key,
    }))
    const top = list[0]
    const summary = top
      ? kind === 'volume' || kind === 'average' || count
        ? t`${groups[group]}，${top.label} 的${title}最高，为 ${top.value} ${unit}。`
        : t`${groups[group]}，${top.label} 的${title}绝对值最大，合计 ${top.value} ${currency}。`
      : labels.empty
    return { summary, drivers: list, source: t`成交台账 · ${rows.length} 笔` }
  }
  const bps = kind === 'cost' ? total.costBps : kind === 'slippage' ? total.bps : null
  const id = JSON.stringify([
    view.selected?.id,
    currency,
    basis,
    kind,
    state.account,
    state.strategy,
    state.executionMethod,
    state.venue,
    state.symbol,
    state.range,
    zone,
    rows.map(({ fill, slippage, fee }) => [
      fill.key,
      fill.order,
      fill.time,
      fill.price,
      fill.qty,
      fill.spec?.contractSize,
      slippage,
      fee,
    ]),
  ])
  return (
    <AiInsightCard
      labels={{ ...labels, explain: t`重置分组`, empty: t`缺成交时间` }}
      metric={{
        id,
        label: title,
        period: unit,
        value: metric.value,
        comparison:
          bps == null
            ? undefined
            : {
                label: 'bp',
                value: dec(bps).toFixed(2),
                tone: dec(bps).gt(0) ? 'bad' : dec(bps).lt(0) ? 'good' : 'neutral',
              },
        series: t`累计${title}`,
        reference: withFees ? t`累计手续费` : undefined,
        points,
        format: (v) => dec(String(v)).toFormat(digits),
      }}
      insight={read()}
      explain={({ followUp }) => read(followUp)}
      followUps={Object.entries(groups)
        .filter(([key]) => byOrder || key !== 'order')
        .map(([id, label]) => ({ id, label }))}
      onPoint={(index) => {
        const point = points[index]
        if (!point || point.empty) return
        const from = Math.max(point.start, state.range?.from ?? point.start)
        const to = Math.min(point.end, state.range?.to ?? point.end)
        select({ range: { from, to } })
      }}
      onSelect={(driver) => {
        const [group, key] = JSON.parse(driver.id) as [InsightGroup, string]
        if (group === 'order') {
          const order = orders.get(key)
          if (order) {
            view.pickOrder(order)
            open()
          }
        } else if (group === 'symbol') select({ venue: venueOf(key), symbol: key })
        else select({ venue: key, symbol: undefined })
      }}
    />
  )
}
