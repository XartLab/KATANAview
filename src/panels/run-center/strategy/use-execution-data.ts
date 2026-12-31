// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { latencyObservations, type LatencyEvent } from './execution-latency'
import { useDataLink, type DataSelection } from '@katana-ui/react/blocks'
import type { PricedFill } from './execution-cost'
import { venueOf, type ExecutionRow } from './execution-monitor'
import { ordersInWindow } from './market-breakdown'
import { fillKey, instanceKey, orderKey } from './selection'
import type { StrategyInstance, StrategyView } from './types'

// 组在每块执行面板内独立。通用图表只读这组，原工作台仍由 pickOrder / pickFill 发布到 K 线和监控。
export const EXECUTION_GROUP = 'execution'
function identity(instance: StrategyInstance | null) {
  return { account: instance?.account, strategy: instance ? instanceKey(instance) : undefined }
}
const market = (symbol: string) => ({ venue: venueOf(symbol), symbol })

export function useExecutionData(
  source: StrategyView,
  pickInstance: (id: string, symbol?: string) => void,
  rows: ExecutionRow[],
) {
  const link = useDataLink(EXECUTION_GROUP)
  const target = identity(source.selected)
  const [event, setEvent] = useState<LatencyEvent>('ack')
  const { venue, symbol, range, brush, executionMethod } = link.state
  // 始终从原始回报算出框选指标。刷新后新增的匹配成交也能入选，不冻结一份订单号列表。
  const metrics = new Map<string, Partial<Record<LatencyEvent, number>>>()
  if (brush) {
    for (const { samples } of latencyObservations(
      rows.filter((r) => !r.children.length),
      source.costFills,
      event,
    ))
      for (const { row, ms } of samples) metrics.set(row.key, { [event]: ms })
  }
  const filter = venue == null ? null : { venue, symbol }
  const period = range ? ([range.from, range.to] as const) : null

  const view: StrategyView = {
    ...source,
    pickOrder(row) {
      link.select({ ...target, order: row ? orderKey(row) : undefined, fill: undefined })
      source.pickOrder(row)
    },
    pickFill(row) {
      link.select({ ...target, order: orderKey(row), fill: fillKey(row) })
      source.pickFill(row)
    },
    focusIssue(instance, row) {
      link.select({
        ...identity(instance),
        executionMethod: undefined,
        venue: undefined,
        symbol: undefined,
        range: null,
        brush: null,
        order: orderKey(row),
      })
      source.focusIssue?.(instance, row)
    },
  }
  function selection(patch: DataSelection) {
    link.select({ ...target, order: undefined, fill: undefined, ...patch })
    if (patch.symbol) source.pickSymbol(patch.symbol)
    else source.pickOrder(null)
  }
  return {
    view,
    latency: {
      event,
      brush,
      setEvent(next: LatencyEvent) {
        if (next === event) return
        if (brush) selection({ brush: null })
        setEvent(next)
      },
      setBrush(bounds: readonly [number, number] | null) {
        if (!brush && !bounds) return
        selection({ brush: bounds ? { field: event, from: bounds[0], to: bounds[1] } : null })
      },
    },
    filter,
    executionMethod,
    period,
    select: selection,
    change: (venue: string | null, symbol?: string) => selection({ venue: venue ?? undefined, symbol }),
    setPeriod: (value: readonly [number, number] | null) =>
      selection({ range: value ? { from: value[0], to: value[1] } : null }),
    inspect: (id: string, symbol?: string, window?: readonly [number, number], venue?: string, method?: string) => {
      const instance = source.instances?.find((s) => s.id === id)
      if (!instance) return
      link.select({
        ...identity(instance),
        executionMethod: method,
        ...(symbol ? market(symbol) : { venue, symbol: undefined }),
        order: undefined,
        fill: undefined,
        brush: null,
        range: window ? { from: window[0], to: window[1] } : null,
      })
      pickInstance(id, symbol)
    },
    prices: (rows: readonly PricedFill[], except: readonly (keyof DataSelection)[] = []) =>
      link.rows(
        rows,
        ({ fill }) => ({
          ...target,
          ...market(fill.instrument),
          executionMethod: fill.method ?? 'unknown',
          time: fill.time,
          order: fill.order,
          fill: fill.key,
          metrics: metrics.get(fill.order),
        }),
        ['order', 'fill', ...except],
      ),
    orders: (except: readonly (keyof DataSelection)[] = []) =>
      link.rows(
        period ? ordersInWindow(rows, source.costFills, period) : rows,
        (row) => ({
          ...target,
          venue: row.venue,
          executionMethod: row.order.executionMethod ?? 'unknown',
          symbol: row.order.instrumentId,
          order: row.key,
          metrics: metrics.get(row.key),
        }),
        ['range', 'order', 'fill', ...except],
      ),
  }
}
