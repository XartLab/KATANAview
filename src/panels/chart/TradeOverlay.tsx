// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, PriceLine, PriceLineDragEvent } from '@katanaview/chart'
import { useEffect, useEffectEvent, useRef } from 'react'
import type { Order, Trade } from '../../ledger/types'
import type { PanelContext } from '../kit/types'
import { floatingOf } from '../kit/use-trading'
import { token } from './css-token'
import { closeLine, dropProtection, moveLine } from './trade-actions'
import { requestPositionAction } from './trade-confirm'
import { noteResult } from './trade-note'
import { useTradeScope } from './use-trade-scope'
import { syncTradeLines, type TradeLineEntry } from './trade-lines'
import {
  CLOSE_SUFFIX,
  dragOutLeg,
  parseTradeLine,
  planFillMarkers,
  planTradeLines,
  type TradeLineSpec,
} from './trade-overlay'

// 图上的交易（#253，照 TradingView Replay Trading）：这张图正在回放交易的品种上，画委托线、持仓线（标签条里写数量与浮动盈亏）、
// 止盈止损线和成交箭头。拖委托线改价、点 ✕ 撤单 / 平仓、从持仓线上往外拖出止盈止损，都经 Execution Gateway；画只走图表包的
// 价格线与成交箭头（可画层）。没有回放账户、或账户交易的不是这张图的品种时，什么也不画。

export function TradeOverlay({ api, ctx, symbol }: { api: ChartApi | null; ctx: PanelContext; symbol: string }) {
  const { host, trading, scope } = useTradeScope(ctx)
  const chartId = ctx.instance.id
  const account = trading.account
  const orders = scope ? (host.ledger.queryAll({ kind: 'orders', account: scope.accountId }) as Order[]) : []
  const trades = scope ? (host.ledger.queryAll({ kind: 'trades', account: scope.accountId }) as Trade[]) : []
  const position = trading.position
  const floating = position && account ? floatingOf(position, account.currency) : null
  const specs: TradeLineSpec[] = scope
    ? planTradeLines(
        orders,
        position && { qty: position.qty, avgPrice: position.avgPrice, unrealized: floating },
        symbol,
      )
    : []
  const markers = scope ? planFillMarkers(trades, symbol) : []
  const lineSignature = specs
    .map((spec) => [spec.id, spec.price, spec.title, spec.body, spec.bodyTone].join('|'))
    .join(';')
  const markerSignature = markers.map((marker) => marker.id).join(',')
  const entries = useRef(new Map<string, TradeLineEntry>())
  const ghost = useRef<PriceLine | null>(null)

  const palette = (chart: ChartApi) => {
    const { up, down } = chart.options().colors
    return { colors: { buy: up, sell: down, position: token('--signal-blue', '#4fa3ff') }, look: { up, down } }
  }
  const dropGhost = () => {
    ghost.current?.remove()
    ghost.current = null
  }

  const onDrag = useEffectEvent((chart: ChartApi, spec: TradeLineSpec, event: PriceLineDragEvent) => {
    if (!scope) return
    if (spec.target.kind === 'order') {
      if (event.phase !== 'end') return
      const result = moveLine(host.execution, scope, spec, event.price)
      noteResult(chartId, result)
      // 没改成：线放回台账里的价（成功的话台账一变，线自己会对上）
      if (!result.ok) entries.current.get(spec.id)?.line.applyOptions({ price: spec.price })
      return
    }
    // 持仓线：线不动，拖到哪一价画一条预览线，松手时设止盈或止损
    const held = position?.qty
    if (held === undefined || spec.price <= 0) return
    if (event.phase === 'start') {
      dropGhost()
      ghost.current = chart.createPriceLine({
        price: event.price,
        color: palette(chart).look.up,
        lineStyle: 'dashed',
        title: '',
        tag: true,
      })
      return
    }
    if (event.phase === 'move') {
      const leg = dragOutLeg(held, spec.price, event.price)
      const { up, down } = palette(chart).look
      ghost.current?.applyOptions({
        price: event.price,
        title: leg === 'takeProfit' ? '止盈' : leg === 'stopLoss' ? '止损' : '',
        color: leg === 'stopLoss' ? down : up,
      })
      return
    }
    dropGhost()
    if (event.phase === 'end') noteResult(chartId, dropProtection(host.execution, scope, held, spec.price, event.price))
  })
  const sync = useEffectEvent((chart: ChartApi) => {
    const { colors, look } = palette(chart)
    syncTradeLines(entries.current, specs, chart, colors, look, (spec, event) => onDrag(chart, spec, event))
  })
  useEffect(() => {
    if (api) sync(api)
  }, [api, lineSignature])

  const showFills = useEffectEvent((chart: ChartApi) => chart.setFillMarkers(markers))
  useEffect(() => {
    if (api) showFills(api)
  }, [api, markerSignature])

  const click = useEffectEvent((hovered: string | null) => {
    const hit = parseTradeLine(hovered)
    if (!hit?.close || !scope) return
    if (hit.target.kind === 'position') requestPositionAction(host, ctx, scope, 'close')
    else noteResult(chartId, closeLine(host.execution, scope, hit.target))
  })
  useEffect(() => {
    if (!api) return
    return api.subscribeClick((event) => {
      if (event.hovered?.endsWith(CLOSE_SUFFIX)) click(event.hovered)
    })
  }, [api])

  // 图拆掉时线不用一条条摘（引擎已经没了），只退订。
  useEffect(
    () => () => {
      for (const entry of entries.current.values()) entry.stop()
      entries.current.clear()
      ghost.current = null
    },
    [api],
  )
  return null
}
