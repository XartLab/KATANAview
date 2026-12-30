// SPDX-License-Identifier: AGPL-3.0-only
import { SIM_INSTRUMENTS, createSimFeed } from '@katanaview/market/sim'
import { tradingDayClockOf } from '@katanaview/market/rules'
import { OrderEventBook } from '@katanaview/market/order-events'
import { tradeRig } from '../ledger-tables/panel-trading-fixture'
import type { Datafeed, DepthUpdate, Trade } from '@katanaview/chart'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { PainterEnv } from '../kit/paint/paint-protocol'
import { DOM_COLUMN_IDS, type DomPalette } from './dom-draw'
import {
  DOM_CENTER,
  DOM_LOCATE,
  DOM_UNFOLLOW,
  DOM_CLEAR_CHANGES,
  DOM_CLEAR_TRADES,
  DOM_RESET_PROFILE,
  DOM_RESTORE_TRADES,
  createDomPainter,
  groupOrders,
  type DomStatus,
  type DomView,
} from './dom-painter'

/** 记下画了哪些字的假画布。 */
function fakeCanvas() {
  const texts: string[] = []
  const marks: { text: string; x: number }[] = []
  const g = {
    fillStyle: '',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    setTransform() {},
    clearRect() {
      texts.length = 0
      marks.length = 0
    },
    fillRect() {},
    measureText: (text: string) => ({ width: text.length * 7 }),
    strokeText() {},
    fillText(text: string, x: number) {
      marks.push({ text, x })
      texts.push(text)
    },
  }
  return { canvas: { getContext: () => g } as unknown as OffscreenCanvas, texts, marks }
}

function fakeFeed() {
  let depth: ((update: DepthUpdate) => void) | null = null
  let status: ((live: boolean) => void) | null = null
  let trades: ((batch: Trade[]) => void) | null = null
  let tradeStatus: ((live: boolean) => void) | null = null
  let stopped = 0
  const feed = {
    subscribeDepth: (_request: unknown, onDepth: (update: DepthUpdate) => void, onStatus?: (live: boolean) => void) => {
      depth = onDepth
      status = onStatus ?? null
      return () => {
        stopped += 1
      }
    },
    subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void, onStatus?: (live: boolean) => void) => {
      trades = onTrades
      tradeStatus = onStatus ?? null
      return () => {
        stopped += 1
      }
    },
  } as unknown as Datafeed
  return {
    feed,
    depth: (update: DepthUpdate) => depth!(update),
    live: (value: boolean) => status!(value),
    tradeLive: (value: boolean) => tradeStatus!(value),
    trades: (batch: Trade[]) => trades!(batch),
    stopped: () => stopped,
  }
}

const palette: DomPalette = {
  text: '#fff',
  price: '#ccc',
  muted: '#444',
  background: '#000',
  bestLine: '#bbb',
  buys: '#00f',
  sells: '#f80',
  bidRamp: ['#000', '#00f'],
  askRamp: ['#000', '#f00'],
  barAlpha: 1,
}
const view: DomView = {
  units: 'base',
  sensitivity: 50,
  step: 1,
  tick: 1,
  decimals: 0,
  columns: DOM_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })),
  palette,
  font: '12px sans-serif',
  retention: 0,
  flow: 'volume',
  flowDisplay: 'both',
  changeMode: 'both',
  depth: 'single',
  format: { abbreviate: true, digits: -1 },
  centerLine: null,
  autoCenter: 0,
  trade: null,
}
const book: DepthUpdate = {
  time: 1,
  snapshot: true,
  bids: [
    { price: 100, amount: 3 },
    { price: 99, amount: 1 },
  ],
  asks: [{ price: 101, amount: 2 }],
}

let clock = 0

function setup(patch: Partial<DomView> = {}, symbol = 'X') {
  const { canvas, texts } = fakeCanvas()
  const source = fakeFeed()
  const statuses: DomStatus[] = []
  let dirty = 0
  const env: PainterEnv = {
    canvas,
    feed: source.feed,
    now: () => clock,
    symbol,
    invalidate: () => {
      dirty += 1
    },
    report: (status) => statuses.push(status as DomStatus),
    gpu: { draw: () => false, error: () => null },
  }
  const painter = createDomPainter(env, { ...view, ...patch }, { width: 600, height: 100, ratio: 1 })
  return { painter, source, texts, statuses, dirty: () => dirty }
}

describe('市场深度的画家（Worker 里那一半）', () => {
  it('链接价格轴时回中指令和双击各回报一次真实最新价，后续状态不再触发回中', () => {
    const { painter, source, statuses } = setup({ linkedTop: 300 })
    source.depth(book)
    painter.input({ type: 'command', name: DOM_CENTER })
    source.trades([{ id: 'latest', price: 101, amount: 1, time: 2, side: 'buy' }])
    painter.input({ type: 'dblclick', x: 0, y: 0 })
    painter.draw()
    expect(statuses.map((s) => s.centerPrice).filter((p) => p !== undefined)).toEqual([100, 101])
    painter.dispose()
  })
  it('行高和居中基准共用同一个价梯坐标，最新成交优先，滚动一行后停止跟随', () => {
    const { painter, source, texts } = setup({ rowHeight: 25, centerOn: 'last' })
    source.depth(book)
    source.trades([{ id: 'test', price: 101, amount: 1, time: 2, side: 'buy' }])
    painter.draw()
    expect(texts.filter((t) => /^\d+$/.test(t))).toEqual(['103', '102', '101', '100'])
    painter.input({ type: 'wheel', deltaY: 25 })
    painter.draw()
    expect(texts.filter((t) => /^\d+$/.test(t))).toEqual(['102', '101', '100', '99'])
    painter.dispose()
  })
  it('订单簿来了：标脏、回报已就绪，画出来的价格以买一为中心', () => {
    const { painter, source, texts, statuses, dirty } = setup()
    source.depth(book)
    expect(dirty()).toBe(1)
    expect(statuses).toEqual([
      {
        ready: true,
        live: false,
        summary: null,
        act: null,
        hover: null,
        pressure: null,
        bidTotal: '',
        askTotal: '',
        follow: true,
      },
    ])
    painter.draw()
    // 100px 高 5 行，买一 100 在第 3 行（中间）。
    expect(texts.filter((text) => /^\d+$/.test(text))).toEqual(
      expect.arrayContaining(['102', '101', '100', '99', '98']),
    )
  })

  it('悬停读数：指针停着那一档距中间价的百分比（中间价 = (买一 + 卖一) / 2），换档才回报，离开就收', () => {
    const { painter, source, statuses } = setup()
    source.depth(book)
    painter.draw()
    const hovers = () => statuses.map((status) => status.hover).filter((hover) => hover !== undefined)
    // 100px 高 5 行（102、101、100、99、98），中间价 100.5；第 1 行是 101：(101 − 100.5) / 100.5。
    painter.input({ type: 'pointer', phase: 'move', x: 300, y: 30 })
    painter.draw()
    // 读数贴着价格列、竖直跟那一行（20 像素）居中：行顶 20，读数高 22，上边 19。
    expect(statuses.at(-1)?.hover).toMatchObject({ percent: 0.5, y: 19 })
    const { left, right } = statuses.at(-1)!.hover!
    expect(right).toBeGreaterThan(left)
    expect(left).toBeGreaterThanOrEqual(0)
    expect(right).toBeLessThanOrEqual(600)
    // 同一档里挪动不再回报。
    const count = statuses.length
    painter.input({ type: 'pointer', phase: 'move', x: 320, y: 35 })
    painter.draw()
    expect(statuses).toHaveLength(count)
    // 买一那一档在中间价下面。
    painter.input({ type: 'pointer', phase: 'move', x: 300, y: 50 })
    painter.draw()
    expect(statuses.at(-1)?.hover?.percent).toBe(-0.5)
    // 最下面一档：居中会超出梯子底边，贴着底边。
    painter.input({ type: 'pointer', phase: 'move', x: 300, y: 90 })
    painter.draw()
    expect(statuses.at(-1)?.hover).toMatchObject({ percent: -2.49, y: 78 })
    painter.input({ type: 'pointer', phase: 'leave', x: 0, y: 0 })
    painter.draw()
    expect(statuses.at(-1)?.hover).toBeNull()
    expect(hovers().length).toBeGreaterThan(3)
  })

  it('悬停读数：缺买一或卖一没有中间价，不显示', () => {
    const { painter, source, statuses } = setup()
    source.depth({ ...book, asks: [] })
    painter.draw()
    painter.input({ type: 'pointer', phase: 'move', x: 300, y: 30 })
    painter.draw()
    expect(statuses.some((status) => status.hover)).toBe(false)
  })

  it('净买卖压力：画出来那些档的买量合计占（买 + 卖）的整数百分比，只算画出来的档', () => {
    const { painter, source, statuses } = setup()
    expect(statuses.at(-1)?.pressure ?? null).toBeNull()
    source.depth(book)
    painter.draw()
    // 画出来 102–98：买 3 + 1，卖 2。
    expect(statuses.at(-1)?.pressure).toBe(67)
    // 远处的一大笔卖单在画出来的档外，不算。
    source.depth({ time: 2, snapshot: false, bids: [], asks: [{ price: 150, amount: 1000 }] })
    painter.draw()
    expect(statuses.at(-1)?.pressure).toBe(67)
    // 近处加卖单：买 4、卖 2 + 6。
    source.depth({ time: 3, snapshot: false, bids: [], asks: [{ price: 102, amount: 6 }] })
    painter.draw()
    expect(statuses.at(-1)?.pressure).toBe(33)
  })

  it('底栏：买量、卖量合计跟压力条同一个范围；锁：滚过或解锁停住，回到中间重新跟着买一', () => {
    const { painter, source, statuses } = setup()
    source.depth(book)
    painter.draw()
    expect(statuses.at(-1)).toMatchObject({ bidTotal: '4.00', askTotal: '2.00', follow: true })
    source.depth({ time: 2, snapshot: false, bids: [], asks: [{ price: 150, amount: 1000 }] })
    painter.draw()
    expect(statuses.at(-1)?.askTotal).toBe('2.00')
    painter.input({ type: 'command', name: DOM_UNFOLLOW })
    painter.draw()
    expect(statuses.at(-1)?.follow).toBe(false)
    // 停住以后买一挪走，画的还是原来那几档：合计不变。
    source.depth({ time: 3, snapshot: true, bids: [{ price: 120, amount: 9 }], asks: [{ price: 121, amount: 1 }] })
    painter.draw()
    expect(statuses.at(-1)).toMatchObject({ bidTotal: '', askTotal: '', follow: false })
    painter.input({ type: 'command', name: DOM_CENTER })
    painter.draw()
    expect(statuses.at(-1)).toMatchObject({ bidTotal: '9.00', askTotal: '1.00', follow: true })
    painter.input({ type: 'wheel', deltaY: 40, x: 0, y: 0 })
    painter.draw()
    expect(statuses.at(-1)?.follow).toBe(false)
  })

  it('休市时最近成交仍淡出，成交断线清活动，深度断线后等新快照再显示', () => {
    vi.useFakeTimers()
    const { painter, source, texts, statuses, dirty } = setup({
      columns: ['price', 'recent', 'session', 'signals'].map((id) => ({ id, visible: true, width: 100 })),
      signalSettings: { recentTraded: true, recentTtl: 1, sessionVap: true, sessionVapTotals: true },
    })
    const trade: Trade = { id: 'one', price: 101, amount: 4, time: 1, side: 'buy' }
    try {
      source.depth(book)
      source.trades([trade])
      painter.draw()
      expect(texts.filter((t) => t === '4.00')).toHaveLength(2)
      expect(statuses.at(-1)?.signalTotal).toContain('Σ 4.00')
      const before = dirty()
      clock = 1500
      vi.advanceTimersByTime(1500)
      expect(dirty()).toBeGreaterThan(before)
      painter.draw()
      expect(texts.filter((t) => t === '4.00')).toHaveLength(1)
      source.tradeLive(false)
      painter.draw()
      expect(texts).toContain('100')
      expect(texts).not.toContain('4.00')
      source.tradeLive(true)
      source.trades([{ ...trade, id: 'two', time: 1501 }])
      painter.draw()
      expect(texts).toContain('4.00')
      source.live(false)
      painter.draw()
      expect(texts).toEqual([])
      expect(statuses.at(-1)).toMatchObject({ ready: false, summary: null, signalTotal: '', pressure: null })
      source.live(true)
      source.depth({ ...book, snapshot: false })
      source.trades([trade])
      painter.draw()
      expect(texts).toEqual([])
      source.depth({ ...book, time: 2000 })
      painter.draw()
      expect(texts).toContain('100')
      expect(texts).not.toContain('4.00')
    } finally {
      painter.dispose()
      vi.useRealTimers()
      clock = 0
    }
  })

  it('连接状态变了才回报，同样的状态不重复发', () => {
    const { source, statuses } = setup()
    source.live(true)
    source.live(true)
    source.live(false)
    expect(statuses).toEqual([
      {
        ready: false,
        live: true,
        summary: null,
        act: null,
        hover: null,
        pressure: null,
        bidTotal: '',
        askTotal: '',
        follow: true,
      },
      {
        ready: false,
        live: false,
        summary: null,
        act: null,
        hover: null,
        pressure: null,
        bidTotal: '',
        askTotal: '',
        follow: true,
      },
    ])
  })

  it('滚轮满一行挪一行，停在那里；「回到中间」又跟着买一走', () => {
    const { painter, source, texts } = setup()
    source.depth(book)
    painter.draw()
    const prices = () => texts.filter((text) => /^\d+$/.test(text))
    const centered = prices()
    painter.input({ type: 'wheel', deltaY: 10 })
    painter.draw()
    expect(prices()).toEqual(centered)
    painter.input({ type: 'wheel', deltaY: 30 })
    painter.draw()
    expect(prices()).not.toEqual(centered)
    painter.input({ type: 'command', name: DOM_CENTER })
    painter.draw()
    expect(prices()).toEqual(centered)
  })

  it('读屏摘要：每秒最多报一次最优买卖价量，没变不重复报，释放后不再报（#474）', () => {
    vi.useFakeTimers()
    try {
      const { painter, source, statuses } = setup()
      source.depth(book)
      const summaries = () => statuses.filter((status) => status.summary !== null)
      expect(summaries()).toHaveLength(0)
      vi.advanceTimersByTime(1000)
      expect(summaries().at(-1)?.summary).toEqual({ bid: [100, 3], ask: [101, 2] })
      vi.advanceTimersByTime(3000)
      expect(summaries()).toHaveLength(1)
      source.depth({ time: 2, snapshot: false, bids: [{ price: 100, amount: 4 }], asks: [] })
      source.depth({ time: 3, snapshot: false, bids: [{ price: 100, amount: 5 }], asks: [] })
      vi.advanceTimersByTime(1000)
      expect(summaries()).toHaveLength(2)
      expect(summaries().at(-1)?.summary?.bid).toEqual([100, 5])
      painter.dispose()
      source.depth({ time: 4, snapshot: false, bids: [{ price: 100, amount: 6 }], asks: [] })
      vi.advanceTimersByTime(3000)
      expect(summaries()).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('双击回到中间；滚过之后买一离中间超过「自动回中」的行数就自己回来', () => {
    const { painter, source, texts } = setup({ autoCenter: 1 })
    source.depth(book)
    painter.draw()
    const prices = () => texts.filter((text) => /^\d+$/.test(text))
    const centered = prices()
    painter.input({ type: 'wheel', deltaY: 20 })
    painter.draw()
    // 挪了一行：没超过 1 行，不回。
    expect(prices()).not.toEqual(centered)
    painter.input({ type: 'wheel', deltaY: 20 })
    painter.draw()
    expect(prices()).toEqual(centered)
    painter.input({ type: 'wheel', deltaY: 20 })
    painter.draw()
    painter.input({ type: 'dblclick', x: 0, y: 0 })
    painter.draw()
    expect(prices()).toEqual(centered)
  })

  it('成交保留：超过保留时长的主动买卖按交易所时间自清；清空命令马上清', () => {
    const { painter, source, texts } = setup({
      retention: 1000,
      columns: [
        { id: 'price', visible: true, width: 100 },
        { id: 'buys', visible: true, width: 100 },
      ],
    })
    source.depth(book)
    source.trades([{ id: 'a', time: 1000, price: 101, amount: 7, side: 'buy' }])
    painter.draw()
    expect(texts).toContain('7.00')
    // 过了 1 秒 + 一截（250 毫秒）才清。
    source.depth({ time: 2100, snapshot: false, bids: [], asks: [] })
    painter.draw()
    expect(texts).toContain('7.00')
    source.depth({ time: 2300, snapshot: false, bids: [], asks: [] })
    painter.draw()
    expect(texts).not.toContain('7.00')
    source.trades([{ id: 'b', time: 2400, price: 101, amount: 5, side: 'buy' }])
    painter.draw()
    expect(texts).toContain('5.00')
    painter.input({ type: 'command', name: DOM_CLEAR_TRADES })
    painter.draw()
    expect(texts).not.toContain('5.00')
  })

  it('恢复命令把清空前的主动买卖加回来；重置后恢复不回来（#738）', () => {
    const { painter, source, texts } = setup({
      columns: [
        { id: 'price', visible: true, width: 100 },
        { id: 'buys', visible: true, width: 100 },
      ],
    })
    source.depth(book)
    source.trades([{ id: 'a', time: 1000, price: 101, amount: 7, side: 'buy' }])
    painter.draw()
    expect(texts).toContain('7.00')
    painter.input({ type: 'command', name: DOM_CLEAR_TRADES })
    painter.draw()
    expect(texts).not.toContain('7.00')
    painter.input({ type: 'command', name: DOM_RESTORE_TRADES })
    painter.draw()
    expect(texts).toContain('7.00')
    painter.input({ type: 'command', name: DOM_RESET_PROFILE })
    painter.input({ type: 'command', name: DOM_RESTORE_TRADES })
    painter.draw()
    expect(texts).not.toContain('7.00')
  })

  it('挂单增减：增量跟本里原来的量比，整本不算；清空命令清掉', () => {
    const { painter, source, texts } = setup({
      columns: [
        { id: 'price', visible: true, width: 100 },
        { id: 'changes', visible: true, width: 100 },
      ],
    })
    source.depth(book)
    source.depth({ time: 2, snapshot: false, bids: [{ price: 100, amount: 5 }], asks: [{ price: 101, amount: 0 }] })
    painter.draw()
    expect(texts).toEqual(expect.arrayContaining(['+2.00', '−2.00']))
    source.depth({ ...book, time: 3 })
    painter.draw()
    expect(texts).toEqual(expect.arrayContaining(['+2.00', '−2.00']))
    painter.input({ type: 'command', name: DOM_CLEAR_CHANGES })
    painter.draw()
    expect(texts.some((text) => text.startsWith('+') || text.startsWith('−'))).toBe(false)
  })

  it('换档距时滚到的位置按价格换算，不跳到一屏空白', () => {
    const { painter, source, texts } = setup()
    source.depth(book)
    painter.draw()
    painter.input({ type: 'wheel', deltaY: 40 })
    painter.draw()
    const before = texts.filter((text) => /^\d+$/.test(text)).map(Number)
    painter.view({ ...view, step: 2 })
    painter.draw()
    const after = texts.filter((text) => /^\d+$/.test(text)).map(Number)
    // 同一个价位附近：最上面一行的价差不超过一档。
    expect(Math.abs(after[0] - before[0])).toBeLessThanOrEqual(2)
  })

  it('没有新行情时也按本机时钟自清', () => {
    vi.useFakeTimers()
    try {
      clock = 1000
      const { painter, source, texts, dirty } = setup({
        retention: 1000,
        columns: [
          { id: 'price', visible: true, width: 100 },
          { id: 'buys', visible: true, width: 100 },
        ],
      })
      source.depth({ ...book, time: 1000 })
      source.trades([{ id: 'a', time: 1000, price: 101, amount: 7, side: 'buy' }])
      painter.draw()
      expect(texts).toContain('7.00')
      const marked = dirty()
      clock = 2500
      vi.advanceTimersByTime(250)
      expect(dirty()).toBe(marked + 1)
      painter.draw()
      expect(texts).not.toContain('7.00')
      painter.dispose()
    } finally {
      vi.useRealTimers()
      clock = 0
    }
  })

  it('释放时退订订单簿与逐笔', () => {
    const { painter, source } = setup()
    painter.dispose()
    expect(source.stopped()).toBe(2)
  })
})

describe('点价下单：指针 → 动作（#1700）', () => {
  // 四列各 150 宽：买单 0–150、价格 150–300、卖单 300–450、我的挂单 450–600；100px 高 5 行，买一 100 在中间那行：
  // 行 0–4 的档位是 102、101、100、99、98，y 方向每行 20px。
  const columns = (['bids', 'price', 'asks', 'mine'] as const).map((id) => ({ id, visible: true, width: 100 }))
  const mineOrder = { id: 'a', side: 'buy' as const, stop: false, ticks: 99, qty: 2 }
  const ready = (orders = [mineOrder], interactive = true, placeable = interactive) => {
    const rig = setup({ columns, trade: { orders, interactive, placeable } })
    rig.source.depth(book)
    rig.painter.draw()
    return rig
  }
  it('定位远端小额挂单不触发交易，回中恢复跟随', () => {
    const rig = ready([{ ...mineOrder, ticks: 60, qty: 0.001 }])
    try {
      rig.painter.input({ type: 'command', name: DOM_LOCATE + mineOrder.id })
      rig.painter.draw()
      expect(rig.texts).toContain('0.001')
      expect(rig.statuses.at(-1)?.follow).toBe(false)
      rig.painter.input({ type: 'command', name: DOM_CENTER })
      rig.painter.draw()
      expect(rig.statuses.at(-1)?.follow).toBe(true)
      expect(rig.statuses.some((s) => s.act)).toBe(false)
    } finally {
      rig.painter.dispose()
    }
  })
  const pointer = (rig: ReturnType<typeof ready>, phase: 'down' | 'move' | 'up', x: number, y: number, more = {}) =>
    rig.painter.input({ type: 'pointer', phase, x, y, ...more })
  it('右键买止损和 V 卖止损按触发价带保护，错侧不发，锁定不发', async () => {
    const rig = ready(),
      { trading, execution, base } = tradeRig(vi)
    pointer(rig, 'down', 20, 10, { button: 'secondary' })
    pointer(rig, 'up', 20, 10)
    trading.act(lastAct(rig)!)
    await Promise.resolve()
    expect(execution.place).toHaveBeenCalledWith({
      ...base,
      type: 'stop',
      side: 'buy',
      stopPrice: '102',
      stopLoss: '97',
      takeProfit: '112',
    })
    const locked = tradeRig(vi, true)
    locked.trading.act(lastAct(rig)!)
    expect(locked.execution.check).not.toHaveBeenCalled()
    pointer(rig, 'down', 20, 70, { button: 'secondary' })
    pointer(rig, 'up', 20, 70)
    trading.act(lastAct(rig)!)
    expect(execution.check).toHaveBeenCalledOnce()
    rig.painter.view({ ...view, columns, trade: { orders: [], interactive: true, placeable: true, forceStop: true } })
    pointer(rig, 'move', 320, 70)
    rig.painter.draw()
    expect(rig.statuses.at(-1)?.hover?.order).toMatchObject({ side: 'sell', kind: 'stop' })
    pointer(rig, 'down', 320, 70)
    pointer(rig, 'up', 320, 70)
    trading.act(lastAct(rig)!)
    await Promise.resolve()
    expect(execution.place).toHaveBeenCalledWith({
      ...base,
      type: 'stop',
      side: 'sell',
      stopPrice: '99',
      stopLoss: '104',
      takeProfit: '89',
    })
    rig.painter.dispose()
  })
  it('拖回原档不下单，挂单改撤只操作命中的单', () => {
    const rig = ready(),
      { trading, execution } = tradeRig(vi)
    pointer(rig, 'down', 20, 70)
    pointer(rig, 'move', 24, 70)
    pointer(rig, 'up', 20, 70)
    expect(lastAct(rig)).toBeNull()
    pointer(rig, 'down', 500, 70)
    pointer(rig, 'move', 500, 50)
    pointer(rig, 'up', 500, 50)
    trading.act(lastAct(rig)!)
    expect(execution.amend).toHaveBeenCalledWith('a', { price: '100' })
    pointer(rig, 'down', 500, 70, { button: 'secondary' })
    trading.act(lastAct(rig)!)
    expect(execution.cancel).toHaveBeenCalledWith('a')
    rig.painter.dispose()
  })
  const lastAct = (rig: ReturnType<typeof ready>) => rig.statuses.at(-1)?.act ?? null

  it('点一格（在同一档按下、松开）：回报「下单」，带点的价位、列与当时的买一卖一', () => {
    const rig = ready()
    pointer(rig, 'down', 320, 10)
    pointer(rig, 'up', 320, 10)
    expect(lastAct(rig)).toEqual({ seq: 1, type: 'place', ticks: 102, column: 'asks', bidTicks: 100, askTicks: 101 })
  })

  it('按下和松开不在同一档不算点', () => {
    const rig = ready()
    pointer(rig, 'down', 320, 10)
    pointer(rig, 'up', 320, 50)
    expect(lastAct(rig)).toBeNull()
  })

  it('新增观察列不响应点价或中键撤单，合并成交列也只读', () => {
    const observing = [
      'size',
      'buys',
      'total',
      'bidChanges',
      'askChanges',
      'recent',
      'session',
      'signals',
      'orderCount',
      'mbo',
    ]
    const rig = setup({
      columns: observing.map((id) => ({ id, visible: true, width: 100 })),
      pairTrades: true,
      trade: { orders: [mineOrder], interactive: true, placeable: true },
    })
    rig.source.depth(book)
    rig.painter.draw()
    for (let i = 0; i < observing.length; i++) {
      const x = ((i + 0.5) * 600) / observing.length
      pointer(rig, 'down', x, 70)
      pointer(rig, 'up', x, 70)
      pointer(rig, 'down', x, 70, { button: 'middle' })
      expect(lastAct(rig)).toBeNull()
    }
    rig.painter.dispose()
  })

  it('没连上：挂单照画但点了没有任何动作', () => {
    const rig = ready([mineOrder], false)
    expect(rig.texts).not.toContain('×')
    pointer(rig, 'down', 320, 10)
    pointer(rig, 'up', 320, 10)
    pointer(rig, 'down', 595, 70)
    pointer(rig, 'up', 595, 70)
    expect(lastAct(rig)).toBeNull()
  })

  it('交易锁锁着（#1702）：点价下新单没有动作，撤单与拖单改价照旧（由网关按风险变化放行或拒）', () => {
    const rig = ready([mineOrder], true, false)
    pointer(rig, 'down', 320, 10)
    pointer(rig, 'up', 320, 10)
    expect(lastAct(rig)).toBeNull()
    pointer(rig, 'down', 595, 70)
    expect(lastAct(rig)).toEqual({ seq: 1, type: 'cancel', ids: ['a'] })
    pointer(rig, 'down', 500, 70)
    pointer(rig, 'move', 500, 30)
    pointer(rig, 'up', 500, 30)
    expect(lastAct(rig)).toEqual({ seq: 2, type: 'move', ids: ['a'], ticks: 101 })
  })

  it('没有账户（trade 为空）：盘口只看不点', () => {
    const rig = setup({ columns, trade: null })
    rig.source.depth(book)
    rig.painter.draw()
    pointer(rig, 'down', 320, 10)
    pointer(rig, 'up', 320, 10)
    expect(rig.statuses.every((status) => !status.act)).toBe(true)
  })

  it('挂单格最右一截的叉：撤这一档的委托', () => {
    const rig = ready()
    // 买 99 在第 3 行（y 60–80）；我的挂单列 450–600，叉在 582–600
    pointer(rig, 'down', 595, 70)
    expect(lastAct(rig)).toEqual({ seq: 1, type: 'cancel', ids: ['a'] })
  })

  it('拖挂单到另一档松手：回报「改价」，价位是松手那一档；拖回原档不动', () => {
    const rig = ready()
    pointer(rig, 'down', 500, 70)
    pointer(rig, 'move', 500, 30)
    pointer(rig, 'up', 500, 30)
    expect(lastAct(rig)).toEqual({ seq: 1, type: 'move', ids: ['a'], ticks: 101 })
    const back = ready()
    pointer(back, 'down', 500, 70)
    pointer(back, 'move', 500, 30)
    pointer(back, 'move', 500, 70)
    pointer(back, 'up', 500, 70)
    expect(lastAct(back)).toBeNull()
  })

  it('中键或 Ctrl+点：撤这一档的全部挂单；没有挂单的档什么也不做（不下单）', () => {
    const rig = ready()
    pointer(rig, 'down', 320, 70, { button: 'middle' })
    expect(lastAct(rig)).toEqual({ seq: 1, type: 'cancel', ids: ['a'] })
    pointer(rig, 'down', 100, 70, { ctrl: true })
    expect(lastAct(rig)?.seq).toBe(2)
    pointer(rig, 'down', 100, 10, { ctrl: true })
    pointer(rig, 'up', 100, 10)
    expect(lastAct(rig)?.seq).toBe(2)
  })
})

it('订单合档按报价、同价按先后，成交和撤单扣除余量', () => {
  const book = new OrderEventBook()
  const add = (seq: number, price: number, amount: number) => ({
    kind: 'add' as const,
    seq,
    id: String(seq),
    time: seq,
    orderId: String(seq),
    side: 'buy' as const,
    price,
    amount,
  })
  book.apply([add(1, 100, 7), add(2, 101, 5), add(3, 101, 8)])
  expect(
    groupOrders(book, 1, 10)
      .get(10)
      ?.map((o) => o.remaining),
  ).toEqual([5, 8, 7])
  book.apply([
    { kind: 'trade', seq: 4, id: '4', time: 4, price: 101, side: 'sell', amount: 2, buyOrderId: '2' },
    { ...add(5, 101, 8), kind: 'cancel', orderId: '3' },
  ])
  expect(
    groupOrders(book, 1, 10)
      .get(10)
      ?.map((o) => o.remaining),
  ).toEqual([3, 7])
  expect(
    groupOrders(book, 1, 1)
      .get(101)
      ?.map((o) => o.remaining),
  ).toEqual([3])
})

it('模拟深市逐笔从开盘重建后，画出订单数与队首余量，卸载时停订', async () => {
  const instrument = SIM_INSTRUMENTS.find((i) => i.ref.endsWith('.XSHE'))!
  const now = () => Date.parse('2026-11-20T01:32:00Z')
  const stop = vi.fn()
  const feed = createSimFeed({ now, every: () => stop })
  const { canvas, marks } = fakeCanvas()
  const statuses: DomStatus[] = []
  const env: PainterEnv = {
    canvas,
    feed,
    now,
    symbol: instrument.ref,
    invalidate: () => {},
    report: (s) => statuses.push(s as DomStatus),
    gpu: { draw: () => false, error: () => null },
  }
  const settings: DomView = {
    ...view,
    tick: instrument.tickSize,
    decimals: 2,
    columns: ['orderCount', 'mbo'].map((id) => ({ id, visible: true, width: 150 })),
    ordersSource: {
      day: tradingDayClockOf(instrument, now())!,
      texts: { loading: 'loading', gap: 'gap', failed: 'failed', noDay: 'noDay' },
    },
  }
  const painter = createDomPainter(env, settings, { width: 600, height: 320, ratio: 1 })
  try {
    await vi.waitFor(() => expect(statuses.at(-1)?.ready).toBe(true))
    painter.draw()
    expect(marks.some((m) => m.x < 300 && Number(m.text) > 0)).toBe(true)
    expect(marks.some((m) => m.x > 300 && m.text.length > 0)).toBe(true)
  } finally {
    painter.dispose()
  }
  expect(stop).toHaveBeenCalledOnce()
})

it('SIM1 逐笔成交只扣队首一次，挂撤与成交分开，断开后不沿用队列', () => {
  const { painter, source, statuses, texts } = setup(
    {
      simOrders: true,
      trade: {
        account: 'demo',
        interactive: false,
        placeable: false,
        orders: [
          { id: 'mine', side: 'buy', ticks: 100, qty: 1, stop: false },
          { id: 'conditional', side: 'buy', ticks: 100, qty: 1, stop: true },
        ],
      },
      columns: ['mbo', 'price', 'size', 'orderCount', 'combined'].map((id) => ({ id, visible: true, width: 100 })),
    },
    'SIM1USDT-PERP.SIM',
  )
  try {
    const add = (seq: number, amount: number) => ({
      kind: 'add' as const,
      side: 'buy' as const,
      seq,
      orderId: 'S' + seq,
      id: 'S' + seq,
      time: 1,
      price: 100,
      amount,
    })
    source.depth({
      time: 1,
      snapshot: true,
      bids: [{ price: 100, amount: 11 }],
      asks: [{ price: 101, amount: 8 }],
      orderEvents: [
        add(1, 2),
        add(2, 8),
        { ...add(2.5, 1), orderId: 'P:mine' },
        { ...add(3, 8), side: 'sell', price: 101 },
      ],
    })
    painter.draw()
    painter.input({ type: 'pointer', phase: 'move', ctrl: true, x: 110, y: 51 })
    painter.draw()
    expect(statuses.at(-1)?.hover?.lot).toMatchObject({ price: 100, remaining: 2, priority: 1 })
    source.trades([{ id: 'print', time: 2, amount: 1.25, side: 'sell', price: 100 }])
    source.depth({
      time: 2,
      snapshot: false,
      bids: [{ price: 100, amount: 9.75 }],
      asks: [],
      orderEvents: [
        { kind: 'trade', seq: 4, id: 'T4', buyOrderId: 'S1', time: 2, amount: 1.25, side: 'sell', price: 100 },
      ],
    })
    painter.draw()
    expect(statuses.at(-1)?.ahead).toEqual({ mine: { count: 2, qty: 8.75 } })
    expect(statuses.at(-1)?.hover?.lot?.remaining).toBe(0.75)
    expect(texts).toContain('9.75')
    expect(texts).toContain('1.25')
    expect(texts).not.toContain('−1.25')
    source.depth({
      time: 3,
      snapshot: false,
      bids: [{ price: 100, amount: 7 }],
      asks: [],
      orderEvents: [{ ...add(5, 2.75), kind: 'cancel', orderId: 'S2' }],
    })
    painter.draw()
    expect(texts).toContain('−2.75')
    source.depth({ time: 4, snapshot: false, bids: [{ price: 100, amount: 10 }], asks: [], orderEvents: [add(6, 3)] })
    painter.draw()
    expect(statuses.at(-1)?.ahead).toEqual({ mine: { count: 2, qty: 6 } })
    source.live(false)
    painter.draw()
    expect(statuses.at(-1)?.hover).toBeNull()
    expect(statuses.at(-1)?.ahead).toBeUndefined()
    expect(texts).not.toContain('9.75')
  } finally {
    painter.dispose()
  }
})
