// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceLine, PriceLineDragEvent, PriceLineInput, PriceLineOptions } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { syncTradeLines, type TradeLineEntry } from './trade-lines'
import { orderLineId, type TradeLineSpec } from './trade-overlay'

// 图上交易线跟台账对上（#253）：多的摘、少的加、变了的改；拖着的线不被台账的更新顶回去。

function fakeChart() {
  const created: PriceLineInput[] = []
  const removed: string[] = []
  const applied: Partial<PriceLineInput>[] = []
  const listeners = new Map<string, (event: PriceLineDragEvent) => void>()
  const chart = {
    createPriceLine(input: PriceLineInput): PriceLine {
      created.push(input)
      let options = { ...input } as PriceLineOptions
      return {
        options: () => options,
        applyOptions: (patch) => {
          applied.push(patch)
          options = { ...options, ...patch }
        },
        subscribeDrag: (listener) => {
          listeners.set(String(input.id), listener)
          return () => listeners.delete(String(input.id))
        },
        remove: () => removed.push(String(input.id)),
      }
    },
  }
  return {
    chart,
    created,
    removed,
    applied,
    drag: (id: string, event: PriceLineDragEvent) => listeners.get(id)?.(event),
    listening: () => [...listeners.keys()],
  }
}

const COLORS = { buy: '#0a0', sell: '#a00', position: '#08f' }
const LOOK = { up: '#0f0', down: '#f00' }
const spec = (orderId: string, patch: Partial<TradeLineSpec> = {}): TradeLineSpec => ({
  id: orderLineId(orderId, 'price'),
  target: { kind: 'order', orderId, field: 'price' },
  price: 95,
  tone: 'buy',
  title: '买 限价',
  body: '2',
  bodyTone: null,
  protection: false,
  leg: null,
  draggable: true,
  ...patch,
})

describe('图上的交易线', () => {
  it('每条计划一条带标签条与 ✕ 的线；委托线虚线能拖，持仓线实线、只能往外拖', () => {
    const { chart, created } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    syncTradeLines(
      entries,
      [
        spec('a'),
        spec('pos', {
          id: 'trade:position',
          target: { kind: 'position' },
          tone: 'position',
          title: '多',
          body: '1  +3',
          bodyTone: 'up',
          draggable: 'out',
        }),
      ],
      chart,
      COLORS,
      LOOK,
      () => {},
    )
    expect(created).toMatchObject([
      { id: orderLineId('a', 'price'), price: 95, color: '#0a0', lineStyle: 'dashed', lineWidth: 1, draggable: true },
      { id: 'trade:position', color: '#08f', lineStyle: 'solid', lineWidth: 2, draggable: 'out', bodyColor: '#0f0' },
    ])
    expect(created.every((input) => input.tag === true && input.closable === true)).toBe(true)
  })

  it('台账里没了的线摘掉并退订；新出现的加上；没变的不动', () => {
    const { chart, created, removed, listening } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    syncTradeLines(entries, [spec('a'), spec('b')], chart, COLORS, LOOK, () => {})
    syncTradeLines(entries, [spec('b'), spec('c')], chart, COLORS, LOOK, () => {})
    expect(removed).toEqual([orderLineId('a', 'price')])
    expect(created.map((input) => input.id)).toEqual([
      orderLineId('a', 'price'),
      orderLineId('b', 'price'),
      orderLineId('c', 'price'),
    ])
    expect(listening()).toEqual([orderLineId('b', 'price'), orderLineId('c', 'price')])
  })

  it('价格、标签、颜色变了才改线；一样的不重复改', () => {
    const { chart, applied } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    syncTradeLines(entries, [spec('a')], chart, COLORS, LOOK, () => {})
    syncTradeLines(entries, [spec('a')], chart, COLORS, LOOK, () => {})
    expect(applied).toEqual([])
    syncTradeLines(entries, [spec('a', { price: 93, body: '3/5', title: '买 限价' })], chart, COLORS, LOOK, () => {})
    expect(applied).toEqual([{ price: 93, body: '3/5' }])
  })

  it('拖着的线：台账更新不把价放回原处；松手后（或取消）再同步才改回台账的价', () => {
    const { chart, applied, drag } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    const events: string[] = []
    const id = orderLineId('a', 'price')
    const sync = (price: number) =>
      syncTradeLines(entries, [spec('a', { price })], chart, COLORS, LOOK, (_, event) => events.push(event.phase))
    sync(95)
    drag(id, { phase: 'start', price: 95 } as PriceLineDragEvent)
    entries.get(id)!.line.applyOptions({ price: 92 })
    applied.length = 0
    sync(95)
    expect(applied).toEqual([])
    drag(id, { phase: 'cancel', price: 95 } as PriceLineDragEvent)
    sync(95)
    expect(applied).toEqual([{ price: 95 }])
    expect(events).toEqual(['start', 'cancel'])
  })

  it('拖动事件带着当时的计划交出去（不是建线时那份旧的）', () => {
    const { chart, drag } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    const seen: string[] = []
    const id = orderLineId('a', 'price')
    const onDrag = (s: TradeLineSpec) => seen.push(s.body)
    syncTradeLines(entries, [spec('a', { body: '2' })], chart, COLORS, LOOK, onDrag)
    syncTradeLines(entries, [spec('a', { body: '1/2' })], chart, COLORS, LOOK, onDrag)
    drag(id, { phase: 'end', price: 94 } as PriceLineDragEvent)
    expect(seen).toEqual(['1/2'])
  })
})
