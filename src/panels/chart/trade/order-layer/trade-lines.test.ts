// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceLine, PriceLineDragEvent, PriceLineInput, PriceLineOptions } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { pillLook } from './pill-state'
import { arrangeLines } from './line-layout'
import { LABEL_STEP } from './label-spread'
import { draftPill, legPreview, pinTradeLines, syncTradeLines, UNDO_BUTTONS, type TradeLineEntry } from './trade-lines'
import { linePrice } from '../trade-overlay'
import { DRAFT_LINE, orderLineId, type TradeLineSpec } from '../trade-overlay'

// 图上交易线跟台账对上（#253）：多的摘、少的加、变了的改；拖着的线不被台账的更新顶回去。

function fakeChart() {
  const created: PriceLineInput[] = []
  const removed: string[] = []
  const applied: Partial<PriceLineInput>[] = []
  const listeners = new Map<string, (event: PriceLineDragEvent) => void>()
  const chart = {
    createPriceLine(input: PriceLineInput): PriceLine {
      created.push(input)
      let options = { ghosts: [], ...input } as PriceLineOptions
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
        glideTo: (price) => {
          options = { ...options, price }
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
  align: 'left',
  chips: [],
  interactive: true,
  ...patch,
})

describe('图上的交易线', () => {
  it('订单与票据共用一列，贴近价格轴顶部也能看到两颗完整的标签，拖动时贴回原价', () => {
    const { chart, applied } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    const order = spec('a', { price: 100 })
    syncTradeLines(entries, [order], chart, COLORS, LOOK, () => {})
    const draft = { line: chart.createPriceLine({ price: 100, color: LOOK.up }), dragging: false }
    const ticket = new Map([['main', draft]])
    const axis = {
      visiblePriceRange: () => ({ low: 0, high: 100 }),
      priceToCoordinate: (price: number) => 100 - price,
      coordinateToPrice: (y: number) => 100 - y,
    }
    expect(arrangeLines(axis, entries, ticket)).toEqual({ outside: 0, range: null })
    expect(entries.get(order.id)?.line.options().tagShift).toBe(LABEL_STEP / 2)
    expect(draft.line.options().tagShift).toBe(1.5 * LABEL_STEP)
    expect(draft.line.options().price).toBe(100)
    applied.length = 0
    arrangeLines(axis, entries, ticket)
    expect(applied).toEqual([])
    draft.dragging = true
    arrangeLines(axis, entries, ticket)
    expect(draft.line.options().tagShift).toBe(0)
  })

  it('票据止盈低于入场价，剩余止损把手在高价方向，倒置后跟着翻转', () => {
    const { chart } = fakeChart()
    const main = chart.createPriceLine({
      price: 100,
      color: LOOK.up,
      ghosts: [{ key: 'sl', at: 'below', color: LOOK.down, text: 'SL', always: true }],
    })
    const ticket = new Map([
      ['trade:ticket', { line: main, dragging: false }],
      ['takeProfit', { line: chart.createPriceLine({ price: 95, color: LOOK.up }), dragging: false }],
    ])
    const range = () => ({ low: 0, high: 200 })
    for (const inverted of [false, true]) {
      const project = (p: number) => (inverted ? p : 200 - p)
      arrangeLines(
        { visiblePriceRange: range, priceToCoordinate: project, coordinateToPrice: project },
        new Map(),
        ticket,
      )
      expect(main.options().ghosts[0].at).toBe(inverted ? 'below' : 'above')
    }
  })

  it('图外订单和票据在倒置轴提示定位，范围保留当前视图；首帧无范围时不误报', () => {
    const { chart } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    syncTradeLines(entries, [spec('a', { price: 97 })], chart, COLORS, LOOK, () => {})
    const ticket = new Map([
      ['main', { line: chart.createPriceLine({ price: 109, color: LOOK.down }), dragging: false }],
    ])
    const axis = {
      visiblePriceRange: () => ({ low: 100, high: 105 }),
      priceToCoordinate: (price: number) => (price - 100) * 100,
      coordinateToPrice: (y: number) => y / 100 + 100,
    }
    const { outside, range } = arrangeLines(axis, entries, ticket)
    expect(outside).toBe(2)
    expect(range?.high).toBeGreaterThan(109)
    expect(range?.low).toBeLessThan(97)
    expect(arrangeLines({ ...axis, visiblePriceRange: () => null }, entries, ticket)).toEqual({
      outside: 0,
      range: null,
    })
  })

  it('同一条线转成只读后立即移除点击标识与关闭按钮；后复权撤掉拖动把手', () => {
    const { chart, applied } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    const line = spec('a', { chips: [{ key: 'takeProfit', interactive: false, draggable: true }] })
    syncTradeLines(entries, [line], chart, COLORS, LOOK, () => {})
    syncTradeLines(entries, pinTradeLines([{ ...line, interactive: false }], true), chart, COLORS, LOOK, () => {})
    expect(applied).toMatchObject([{ id: null, closable: false, draggable: false, ghosts: [] }])
  })

  it('每条计划一条带标签条与 ✕ 的线；委托线虚线能拖，仓位线实线、只能往外拖', () => {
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
          title: '多 1',
          body: '+3.00 USDT',
          bodyTone: 'up',
          draggable: 'out',
          align: 'right',
          chips: [
            { key: 'reverse', interactive: true },
            { key: 'takeProfit', interactive: false },
            { key: 'stopLoss', interactive: false },
          ],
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
    // 持仓线：标签条靠右；左边 ⇅（持仓线的颜色、能点）；拖不出来的 TP / SL 不画（不放点不动的占位块）
    expect(created[1]).toMatchObject({
      tagAlign: 'right',
      tagStyle: 'bar',
      chips: [{ key: 'reverse', icon: 'reverse', color: '#08f', interactive: true }],
      ghosts: [],
    })
    // 委托线画成药丸（照 TradingView 新版）
    expect(created[0]).toMatchObject({ tagStyle: 'pill', chips: [], ghosts: [] })
  })

  it('止盈止损药丸按腿上色（止盈涨色、止损跌色），不按卖单的方向色', () => {
    const { chart, created } = fakeChart()
    syncTradeLines(
      new Map(),
      [
        spec('tp', { tone: 'sell', leg: 'takeProfit', protection: true }),
        spec('sl', { tone: 'sell', leg: 'stopLoss', protection: true }),
        spec('entry', { tone: 'sell' }),
      ],
      chart,
      COLORS,
      LOOK,
      () => {},
    )
    expect(created.map((input) => input.color)).toEqual([LOOK.up, LOOK.down, COLORS.sell])
    expect(created.map((input) => input.alwaysShowClose)).toEqual([false, false, true])
  })

  it('只读的线（手工 / 导入账户的仓位）：没有 id、不能拖、没有 ✕，只画', () => {
    const { chart, created } = fakeChart()
    syncTradeLines(
      new Map(),
      [spec('ro', { id: 'trade:ro:a1', interactive: false, draggable: false, align: 'right', tone: 'position' })],
      chart,
      COLORS,
      LOOK,
      () => {},
    )
    expect(created[0]).toMatchObject({ id: null, closable: false, draggable: false, tagAlign: 'right' })
  })

  it('把手变了（有了止盈委托，TP 小块没了）才改线', () => {
    const { chart, applied } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    const held = (keys: ('reverse' | 'takeProfit' | 'stopLoss')[]) =>
      spec('p', {
        id: 'trade:position',
        tone: 'position',
        align: 'right',
        chips: keys.map((key) => ({ key, interactive: key === 'reverse', draggable: key !== 'reverse' })),
      })
    syncTradeLines(entries, [held(['reverse', 'takeProfit', 'stopLoss'])], chart, COLORS, LOOK, () => {})
    syncTradeLines(entries, [held(['reverse', 'takeProfit', 'stopLoss'])], chart, COLORS, LOOK, () => {})
    expect(applied).toHaveLength(0)
    syncTradeLines(entries, [held(['reverse', 'stopLoss'])], chart, COLORS, LOOK, () => {})
    expect(applied).toHaveLength(1)
    expect(applied[0].ghosts).toEqual([{ key: 'sl', text: 'SL', color: '#f00', at: 'below', always: true }])
    expect(applied[0].chips).toBeUndefined()
  })

  it('止盈止损把手是标签条上下的虚线小块（TP 在上、SL 在下）；标签条上没有文字块；最小价位交成 step', () => {
    const { chart, created } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    const held = spec('p', {
      id: 'trade:position',
      align: 'right',
      step: 0.5,
      chips: [{ key: 'takeProfit', interactive: false, draggable: true }],
    })
    syncTradeLines(entries, [held], chart, COLORS, LOOK, () => {})
    expect(created[0].step).toBe(0.5)
    expect(created[0].chips).toEqual([])
    expect(created[0].ghosts).toEqual([{ key: 'tp', text: 'TP', color: LOOK.up, at: 'above', always: true }])
  })

  it('空仓与卖出挂单的止损在上，止盈在下，首次按下不必等悬停', () => {
    const { chart, created } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    const chips = (['takeProfit', 'stopLoss'] as const).map((key) => ({ key, interactive: false, draggable: true }))
    const held = spec('p', { tone: 'position', positionSide: 'sell', chips })
    const sell = spec('e', { entry: { orderId: 'e', side: 'sell', price: 95, qty: '1' }, chips })
    syncTradeLines(entries, [held, sell], chart, COLORS, LOOK, () => {})
    for (const line of created) {
      expect(line.ghosts).toMatchObject([
        { key: 'tp', at: 'below', always: true },
        { key: 'sl', at: 'above', always: true },
      ])
    }
  })

  it('药丸靠近顶边，止盈把手不出界，同价的另一标签不压住止损把手', () => {
    const { chart } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    const chips = (['takeProfit', 'stopLoss'] as const).map((key) => ({ key, interactive: false, draggable: true }))
    const a = spec('a', { chips, price: 100 })
    const b = spec('b', { price: 100 })
    syncTradeLines(entries, [a, b], chart, COLORS, LOOK, () => {})
    arrangeLines(
      {
        visiblePriceRange: () => ({ low: 0, high: 100 }),
        priceToCoordinate: (price) => 100 - price,
        coordinateToPrice: (y) => 100 - y,
      },
      entries,
      new Map(),
    )
    const y = entries.get(a.id)!.line.options().tagShift
    expect(y).toBeGreaterThanOrEqual(10 + 3 + 15)
    expect(entries.get(b.id)!.line.options().tagShift - y).toBeGreaterThanOrEqual(20 + 3 + 15)
    arrangeLines(
      {
        visiblePriceRange: () => ({ low: 0, high: 100 }),
        priceToCoordinate: (price) => price,
        coordinateToPrice: (y) => y,
      },
      entries,
      new Map(),
    )
    expect(entries.get(a.id)!.line.options().ghosts).toMatchObject([
      { key: 'tp', at: 'below' },
      { key: 'sl', at: 'above' },
    ])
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

  it('后复权时都不能拖（#460）：已画的线改成不能拖，切回来再能拖', () => {
    const position = spec('p', { tone: 'position', draggable: 'out' })
    expect(pinTradeLines([spec('a'), position], true).map((item) => item.draggable)).toEqual([false, false])
    expect(pinTradeLines([spec('a'), position], false).map((item) => item.draggable)).toEqual([true, 'out'])
    const { chart, applied } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    syncTradeLines(entries, [spec('a')], chart, COLORS, LOOK, () => {})
    syncTradeLines(entries, pinTradeLines([spec('a')], true), chart, COLORS, LOOK, () => {})
    expect(applied).toEqual([{ draggable: false }])
    syncTradeLines(entries, [spec('a')], chart, COLORS, LOOK, () => {})
    expect(applied.at(-1)).toEqual({ draggable: true })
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
  it('持仓线的外观设置（#1732 F5）：线色、底色、盈亏色、偏移盖过主题；能点的线才开标签点击；改了只改那几项', () => {
    const { chart, created, applied } = fakeChart()
    const entries = new Map<string, TradeLineEntry>()
    const held = (offset: number) =>
      spec('p', {
        id: 'trade:position',
        tone: 'position',
        align: 'right',
        bodyTone: 'up',
        look: { line: '#f0f', background: '#00f', up: '#0ff', offset, clickable: true },
      })
    syncTradeLines(entries, [held(0)], chart, COLORS, LOOK, () => {})
    expect(created[0]).toMatchObject({
      color: '#f0f',
      bodyColor: '#0ff',
      tagBackground: '#00f',
      tagOffset: 0,
      tagClickable: true,
    })
    syncTradeLines(entries, [held(40)], chart, COLORS, LOOK, () => {})
    expect(applied).toEqual([{ tagOffset: 40 }])
    const readOnly = fakeChart()
    syncTradeLines(new Map(), [{ ...held(0), interactive: false }], readOnly.chart, COLORS, LOOK, () => {})
    expect(readOnly.created[0].tagClickable).toBe(false)
  })
})

describe('持仓止盈止损的草稿与撤销：跟委托药丸同一种圆钮', () => {
  it('拉出预览靠左写反馈，给跟手的右侧把手留位置，预览不接管点击', () => {
    const preview = legPreview(103, '止盈', LOOK.up)
    expect(preview).toMatchObject({
      price: 103,
      title: '止盈',
      color: LOOK.up,
      lineStyle: 'dashed',
      tag: true,
      tagStyle: 'bar',
      tagAlign: 'left',
    })
    expect(preview.id).toBeFalsy()
    expect(preview.draggable).toBeFalsy()
  })

  it('空白、非法或非正的草稿价不画交易线，也不应占用止盈止损把手', () => {
    for (const value of [null, '', ' ', '0', '-1', 'abc']) expect(linePrice(value)).toBeNull()
    expect(linePrice('0.01')).toBe(0.01)
  })

  it('草稿画成待定的药丸：虚框、⟲ ✓ 两颗圆钮（跟改价待定同一组），能再拖，没有文字的「确认」「放弃」', () => {
    const input = draftPill({ price: 105, title: '止盈', color: '#0f0', body: '+15.00', bodyColor: '#0f0', step: 0.5 })
    const pending = pillLook({ kind: 'pending', from: 105, price: 105 })
    expect(input).toMatchObject({
      id: DRAFT_LINE,
      tag: true,
      tagStyle: 'pill',
      tagDashed: true,
      draggable: true,
      step: 0.5,
      buttons: pending.buttons,
    })
    expect(input.buttons!.map((button) => button.key)).toEqual(['revert', 'confirm'])
    expect(input.chips ?? []).toEqual([])
  })

  it('不用确认、直接改了的止盈止损：那一边的药丸留一颗 ⟲，跟委托药丸改价后的撤销同一颗', () => {
    expect(UNDO_BUTTONS).toEqual(pillLook({ kind: 'undoable', from: 1, price: 2 }).buttons)
    expect(UNDO_BUTTONS).toEqual([{ key: 'revert', icon: 'revert' }])
  })
})
