// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { createChart, type ChartApi } from '@katanaview/chart'
import type { ExitLegName, Order, OrderType, PositionRow, Side } from '@katanaview/ledger'
import { OrderLayer } from '../../../src/panels/chart/order-layer/OrderLayer'
import { TicketDraftPill } from '../../../src/panels/chart/order-layer/TicketDraftPill'
import type { OrderLayerHandle, OrderLayerPorts } from '../../../src/panels/chart/order-layer/order-layer-contract'
import type { PillState } from '../../../src/panels/chart/order-layer/pill-state'
import { pnlAt, positionInput } from '../../../src/panels/chart/position-lines'
import { orderLineId, planTradeLines, POSITION_LINE } from '../../../src/panels/chart/trade-overlay'
import { hoverLine, leaveChart } from './chart-pointer'
import { Choice, GatewayControls, type Gateway } from './gateway-controls'
import {
  ACCOUNT,
  away,
  BARS,
  bracketOrder,
  fixtureOrder,
  LAST,
  legOrder,
  positionRow,
  RANGE,
  SPEC,
  STEP,
  SYMBOL,
  TICK,
} from './trade-fixtures'

type Held = 'long' | 'short' | 'none'
type Demo =
  | 'idle'
  | 'hover'
  | 'dragging'
  | 'pending'
  | 'committing'
  | 'failed'
  | 'undoable'
  | 'handles'
  | 'draft'
  | 'pillHandles'
  | 'pulling'
  | 'pullDraft'
  | 'legsWaiting'
  | 'legsLive'

const DEMOS: [Demo, string][] = [
  ['idle', '空闲'],
  ['hover', '悬停'],
  ['dragging', '拖着'],
  ['pending', '待定 ⟲ ✓'],
  ['committing', '提交中'],
  ['failed', '失败'],
  ['undoable', '撤销窗口'],
  ['handles', 'TP / SL 把手'],
  ['draft', '止盈草稿'],
  ['pillHandles', '挂单 TP / SL'],
  ['pulling', '拖出止盈'],
  ['pullDraft', '挂单止盈草稿'],
  ['legsWaiting', '腿·待成交'],
  ['legsLive', '腿·已生效'],
]
const DEMO_ID = 'wb-demo'
const START: Gateway = { accept: true, latency: 1200 }
const homePrice = (side: Side, type: OrderType) => away((side === 'buy') === (type === 'limit') ? -9 : 9)

/** 图上订单：真图（模拟行情的 K 线）上画夹具的委托、持仓与草稿，发单走模拟网关；按钮把药丸推到某个状态，也能直接用鼠标拖。 */
export function OrderLayerStory() {
  const root = useRef<HTMLDivElement>(null)
  const layer = useRef<OrderLayerHandle>(null)
  const [api, setApi] = useState<ChartApi | null>(null)
  useEffect(() => {
    const chart = createChart(root.current!, {})
    chart.mainSeries().setData(BARS)
    chart.setVisiblePriceRange(RANGE)
    setApi(chart)
    // 录屏脚本用真鼠标拖药丸时找它在哪（hitAt）
    Object.assign(window, { workbenchChart: chart })
    return () => chart.remove()
  }, [])

  const [side, setSide] = useState<Side>('buy')
  const [type, setType] = useState<OrderType>('limit')
  const [price, setPrice] = useState(() => homePrice('buy', 'limit'))
  const [held, setHeld] = useState<Held>('long')
  const [legs, setLegs] = useState<Record<ExitLegName, number | null>>({ takeProfit: null, stopLoss: away(-32) })
  const [confirm, setConfirm] = useState(false)
  // 挂在演示挂单上的止盈止损；filled 是入场单成交了一部分（腿生效）
  const [entryLegs, setEntryLegs] = useState<Record<ExitLegName, number | null>>({ takeProfit: null, stopLoss: null })
  const [filled, setFilled] = useState(false)
  const [ticket, setTicket] = useState(false)
  const gatewayNow = useRef<Gateway>(START)
  const [gateway, setGatewayState] = useState(START)
  const setGateway = (next: Gateway) => {
    gatewayNow.current = next
    setGatewayState(next)
  }
  const [epoch, setEpoch] = useState(0)
  const [pills, setPills] = useState<ReadonlyMap<string, PillState>>(new Map())
  const [log, setLog] = useState<string[]>([])
  const write = (line: string) =>
    setLog((lines) => [`${new Date().toLocaleTimeString('zh-CN')} ${line}`, ...lines].slice(0, 16))

  const qty = held === 'long' ? 0.5 : held === 'short' ? -0.5 : 0
  const avg = away(held === 'short' ? 20 : -20)
  const row = qty === 0 ? null : positionRow(qty, avg)
  const entryOrder: Order = {
    ...fixtureOrder(DEMO_ID, side, type, price),
    ...(filled ? { state: 'partial' as const, filledQty: '0.2' } : {}),
  }
  const legAway = (leg: ExitLegName) => {
    const home = type === 'stop' ? Number(entryOrder.stopPrice) : Number(entryOrder.price)
    const up = (leg === 'takeProfit') === (side === 'buy')
    return Number((home + (up ? 1 : -1) * STEP * (leg === 'takeProfit' ? 12 : 8)).toFixed(4))
  }
  const entryRow = (entry: Order): PositionRow => ({
    ...positionRow(entry.side === 'buy' ? 0.5 : -0.5, Number(entry.price ?? entry.stopPrice)),
  })
  const projectEntry = (entry: Order, at: number) => pnlAt('money', entryRow(entry), SPEC, String(at))
  const orders = [
    entryOrder,
    ...(['takeProfit', 'stopLoss'] as const).flatMap((leg) => {
      const at = entryLegs[leg]
      return at === null ? [] : [bracketOrder(entryOrder, leg, at)]
    }),
    ...(qty === 0
      ? []
      : (['takeProfit', 'stopLoss'] as const).flatMap((leg) => {
          const at = legs[leg]
          return at === null ? [] : [legOrder(leg, qty, at)]
        })),
  ]
  const lines = planTradeLines(orders, row && positionInput(row, 'money', SPEC, String(LAST)), SYMBOL, {
    qtyPlaces: 1,
    badge: '模拟',
    project: row ? (at) => pnlAt('money', row, SPEC, String(at)) : undefined,
    brackets: { projectEntry },
  }).map((line) => ({ ...line, step: TICK }))
  const demoLine = orderLineId(DEMO_ID, type === 'stop' ? 'stopPrice' : 'price')

  // 换演示以前发出去、之后才回来的回答不改夹具
  const generation = useRef(0)
  const answer = (what: string) => {
    const { accept, latency } = gatewayNow.current
    const sent = generation.current
    write(`${what} → 网关（${latency} ms）`)
    return new Promise<{ ok: boolean }>((resolve) =>
      setTimeout(() => {
        write(`${what} ← ${accept ? '收' : '拒'}`)
        resolve({ ok: accept && sent === generation.current })
      }, latency),
    )
  }
  const ports: OrderLayerPorts = {
    confirmMove: () => confirm,
    moveOrder: (line, to) =>
      answer(`改价 ${line.title} ${to}`).then((result) => {
        if (result.ok && line.bracket && line.leg) setEntryLegs((all) => ({ ...all, [line.leg!]: to }))
        else if (result.ok && line.leg) setLegs((all) => ({ ...all, [line.leg!]: to }))
        else if (result.ok) setPrice(to)
        return result
      }),
    setLeg: (leg, to) =>
      answer(`${leg === 'takeProfit' ? '止盈' : '止损'} ${to ?? '撤'}`).then((result) => {
        if (result.ok) setLegs((all) => ({ ...all, [leg]: to }))
        return result
      }),
    dropAtEntry: () => write('落在均价上：不挂单'),
    pnlAt: (at) => (row ? pnlAt('money', row, SPEC, String(at)) : null),
    attachLeg: (_line, leg, to) =>
      answer(`挂单${leg === 'takeProfit' ? '止盈' : '止损'} ${to ?? '撤'}`).then((result) => {
        if (result.ok) setEntryLegs((all) => ({ ...all, [leg]: to }))
        return result
      }),
    legPnlAt: (_line, at) => projectEntry(entryOrder, at),
    click: (hovered) => write(`点 ${hovered}`),
  }

  const reset = () => {
    generation.current += 1
    leaveChart(root.current!)
    setEpoch((value) => value + 1)
    setPills(new Map())
  }
  const drag = (drop: boolean, needsConfirm: boolean) => {
    const price = homePrice(side, type)
    const to = price + ((side === 'buy') === (type === 'limit') ? 1 : -1) * STEP * 5
    layer.current?.step(demoLine, { type: 'dragStart', price })
    layer.current?.step(demoLine, { type: 'dragMove', price: to })
    if (drop) layer.current?.step(demoLine, { type: 'drop', price: to, confirm: needsConfirm })
    requestAnimationFrame(() => hoverLine(api!, root.current!, demoLine, to))
  }
  const demo = (which: Demo) => {
    if (!api) return
    write(`演示：${DEMOS.find(([key]) => key === which)?.[1]}`)
    reset()
    setPrice(homePrice(side, type))
    const withLegs = which === 'legsWaiting' || which === 'legsLive'
    setEntryLegs(
      withLegs
        ? { takeProfit: legAway('takeProfit'), stopLoss: legAway('stopLoss') }
        : { takeProfit: null, stopLoss: null },
    )
    setFilled(which === 'legsLive')
    if (which === 'pullDraft') setConfirm(true)
    // 新的一层挂上、线画出来以后再推状态
    setTimeout(() => {
      if (which === 'hover') hoverLine(api, root.current!, demoLine, homePrice(side, type))
      else if (which === 'dragging') drag(false, false)
      else if (which === 'pending') drag(true, true)
      else if (which === 'committing') {
        setGateway({ accept: true, latency: 3000 })
        drag(true, false)
      } else if (which === 'failed') {
        setGateway({ accept: false, latency: 600 })
        drag(true, false)
      } else if (which === 'undoable') {
        setGateway({ accept: true, latency: 300 })
        drag(true, false)
      } else if (which === 'handles') hoverLine(api, root.current!, POSITION_LINE, avg)
      else if (which === 'draft')
        layer.current?.draft(held === 'short' ? 'stopLoss' : 'takeProfit', away(held === 'short' ? 12 : 4))
      else if (which === 'pillHandles') hoverLine(api, root.current!, demoLine, homePrice(side, type))
      else if (which === 'pulling') {
        const from = homePrice(side, type)
        layer.current?.drag(demoLine, { phase: 'start', price: from, handle: 'tp' })
        layer.current?.drag(demoLine, { phase: 'move', price: legAway('takeProfit'), handle: 'tp' })
      } else if (which === 'pullDraft') layer.current?.draft('takeProfit', legAway('takeProfit'), demoLine)
    }, 120)
  }

  const stopAt = (next: Held) => away(next === 'short' ? 32 : -32)
  const rehold = (next: Held) => {
    setHeld(next)
    setLegs({ takeProfit: null, stopLoss: stopAt(next) })
    reset()
  }
  const reorder = (nextSide: Side, nextType: OrderType) => {
    setSide(nextSide)
    setType(nextType)
    setPrice(homePrice(nextSide, nextType))
    reset()
  }
  return (
    <div className="kc-wb-row">
      <div className="kc-wb-column">
        <div className="kc-wb-flags" role="group" aria-label="演示状态">
          {DEMOS.map(([key, label]) => (
            <button key={key} type="button" onClick={() => demo(key)}>
              {label}
            </button>
          ))}
        </div>
        <div className="kc-wb-flags">
          <Choice<Side> value="buy" current={side} onPick={(next) => reorder(next, type)} label="买" />
          <Choice<Side> value="sell" current={side} onPick={(next) => reorder(next, type)} label="卖" />
          <span>·</span>
          <Choice<OrderType> value="limit" current={type} onPick={(next) => reorder(side, next)} label="限价" />
          <Choice<OrderType> value="stop" current={type} onPick={(next) => reorder(side, next)} label="止损" />
          <Choice<OrderType>
            value="stop_limit"
            current={type}
            onPick={(next) => reorder(side, next)}
            label="止损限价"
          />
          <span>·</span>
          <Choice<Held> value="long" current={held} onPick={rehold} label="持多" />
          <Choice<Held> value="short" current={held} onPick={rehold} label="持空" />
          <Choice<Held> value="none" current={held} onPick={rehold} label="无持仓" />
        </div>
        <div className="kc-wb-flags">
          <label>
            <input type="checkbox" checked={confirm} onChange={(event) => setConfirm(event.target.checked)} />
            超过确认门槛
          </label>
          <label>
            <input
              type="checkbox"
              checked={legs.takeProfit !== null}
              onChange={(event) =>
                setLegs({ ...legs, takeProfit: event.target.checked ? away(held === 'short' ? -12 : 14) : null })
              }
            />
            有止盈单
          </label>
          <label>
            <input
              type="checkbox"
              checked={legs.stopLoss !== null}
              onChange={(event) => setLegs({ ...legs, stopLoss: event.target.checked ? stopAt(held) : null })}
            />
            有止损单
          </label>
          <label>
            <input type="checkbox" checked={ticket} onChange={(event) => setTicket(event.target.checked)} />
            下单面板草稿
          </label>
          <label>
            <input type="checkbox" checked={filled} onChange={(event) => setFilled(event.target.checked)} />
            挂单成交一部分
          </label>
        </div>
        <GatewayControls gateway={gateway} onChange={setGateway} />
        <div className="kc-chart kc-wb-chart">
          <div ref={root} className="kc-wb-chart-host" />
          <OrderLayer
            key={epoch}
            ref={layer}
            api={api}
            lines={lines}
            protection={row ? { key: ACCOUNT, lineId: POSITION_LINE, held: row.qty, last: LAST, confirm } : null}
            ports={ports}
            onEdit={(edit) => edit && write(`改单待确认 ${edit.from} → ${edit.price}`)}
            onPills={setPills}
          />
          <TicketDraftPill
            api={api}
            draft={
              ticket
                ? {
                    field: 'price',
                    price: String(away(-14)),
                    qty: '0.5',
                    title: '限价',
                    takeProfit: null,
                    stopLoss: null,
                  }
                : null
            }
            step={TICK}
            onMove={(field, to) => write(`下单面板草稿 ${field} → ${to}`)}
          />
        </div>
        <p className="kc-wb-state" aria-live="polite" data-testid="pill-state">
          {pills.size === 0
            ? '药丸：全部空闲'
            : [...pills].map(([id, state]) => `${id.replace('trade:order:', '')} = ${state.kind}`).join(' · ')}
        </p>
      </div>
      <pre className="kc-wb-log" aria-label="动作日志">
        {log.join('\n')}
      </pre>
    </div>
  )
}
