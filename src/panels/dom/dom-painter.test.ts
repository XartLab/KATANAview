// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, DepthUpdate, Trade } from '@katanaview/chart'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { PainterEnv } from '../kit/paint-protocol'
import { DOM_COLUMN_IDS, type DomPalette } from './dom-draw'
import {
  DOM_CENTER,
  DOM_CLEAR_CHANGES,
  DOM_CLEAR_TRADES,
  DOM_RESET_PROFILE,
  DOM_RESTORE_TRADES,
  createDomPainter,
  type DomStatus,
  type DomView,
} from './dom-painter'

/** 记下画了哪些字的假画布。 */
function fakeCanvas() {
  const texts: string[] = []
  const g = {
    fillStyle: '',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    setTransform() {},
    clearRect() {
      texts.length = 0
    },
    fillRect() {},
    measureText: (text: string) => ({ width: text.length * 7 }),
    strokeText() {},
    fillText(text: string) {
      texts.push(text)
    },
  }
  return { canvas: { getContext: () => g } as unknown as OffscreenCanvas, texts }
}

function fakeFeed() {
  let depth: ((update: DepthUpdate) => void) | null = null
  let status: ((live: boolean) => void) | null = null
  let trades: ((batch: Trade[]) => void) | null = null
  let stopped = 0
  const feed = {
    subscribeDepth: (_request: unknown, onDepth: (update: DepthUpdate) => void, onStatus?: (live: boolean) => void) => {
      depth = onDepth
      status = onStatus ?? null
      return () => {
        stopped += 1
      }
    },
    subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void) => {
      trades = onTrades
      return () => {
        stopped += 1
      }
    },
  } as unknown as Datafeed
  return {
    feed,
    depth: (update: DepthUpdate) => depth!(update),
    live: (value: boolean) => status!(value),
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
  format: { abbreviate: true, digits: -1 },
  centerLine: null,
  autoCenter: 0,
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

function setup(patch: Partial<DomView> = {}) {
  const { canvas, texts } = fakeCanvas()
  const source = fakeFeed()
  const statuses: DomStatus[] = []
  let dirty = 0
  const env: PainterEnv = {
    canvas,
    feed: source.feed,
    now: () => clock,
    symbol: 'X',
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
  it('订单簿来了：标脏、回报已就绪，画出来的价格以买一为中心', () => {
    const { painter, source, texts, statuses, dirty } = setup()
    source.depth(book)
    expect(dirty()).toBe(1)
    expect(statuses).toEqual([{ ready: true, live: false, summary: null }])
    painter.draw()
    // 100px 高 5 行，买一 100 在第 3 行（中间）。
    expect(texts.filter((text) => /^\d+$/.test(text))).toEqual(
      expect.arrayContaining(['102', '101', '100', '99', '98']),
    )
  })

  it('连接状态变了才回报，同样的状态不重复发', () => {
    const { source, statuses } = setup()
    source.live(true)
    source.live(true)
    source.live(false)
    expect(statuses).toEqual([
      { ready: false, live: true, summary: null },
      { ready: false, live: false, summary: null },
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
