// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, DepthSnapshot, DepthUpdate, OrderEvent, Trade } from '@katanaview/chart'
import { groundPerPixel, type HeatmapScene } from '@katanaview/chart/gpu'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { PaintGpu, PainterEnv } from '../kit/paint-protocol'
import { TIME_AXIS_HEIGHT } from './heatmap-view'
import { defaultCamera } from './heatmap-camera'
import { createHeatmapPainter } from './heatmap-painter'
import { HEATMAP_LIVE, type HeatmapStatus, type HeatmapView } from './heatmap-view'

// GPU 层换成记录型的假层：只看画家交给它画什么（热力与气泡本身的像素在图表包的浏览器测试里验）。
const scenes: HeatmapScene[] = []
/** 文字层写过的字。 */
const texts: string[] = []
/** 假层的 update 回报「还在动」（当前盘口的墙在升降）。 */
const layerState = { moving: false }
vi.mock('@katanaview/chart/gpu', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@katanaview/chart/gpu')>()),
  HeatmapLayer: class {
    setPalette() {}
    update(scene: HeatmapScene) {
      scenes.push(scene)
      return layerState.moving
    }
    render() {}
    dispose() {}
  },
}))

/** 记下清画布、画矩形、写字的先后（GPU 层拷进来的那一下由假 GPU 记），看热力是不是垫在文字层底下。 */
function fakeContext(calls: string[]) {
  const noop = () => {}
  return {
    setTransform: noop,
    clearRect: () => calls.push('clear'),
    save: noop,
    restore: noop,
    beginPath: noop,
    rect: noop,
    clip: noop,
    moveTo: noop,
    lineTo: noop,
    fillStyle: '',
    stroke: noop,
    setLineDash: noop,
    fillText: (text: string) => {
      calls.push('text')
      texts.push(text)
    },
    strokeText: noop,
    measureText: (text: string) => ({ width: text.length * 6 }),
    fillRect(this: { fillStyle: string }) {
      calls.push(`rect ${this.fillStyle}`)
    },
  }
}

const colors = {
  background: '#000',
  axis: '#000',
  text: '#fff',
  muted: '#888',
  grid: '#222',
  ask: '#f00',
  bid: '#0f0',
  buy: '#0f0',
  sell: '#f00',
  now: '#ff0',
  crosshair: '#ccc',
  labelText: '#000',
}
const VIEW: HeatmapView = {
  tick: 1,
  step: 1,
  decimals: 0,
  palette: 'atas',
  lowerPercentile: 20,
  upperPercentile: 98,
  heatmap: true,
  bubbles: true,
  bestPrices: true,
  depth: true,
  volume: true,
  volumeMode: 'split',
  volumeByDelta: false,
  lastPrice: true,
  cvd: false,
  bubbleSize: 25,
  clustering: 3,
  bubbleCalc: 'delta',
  bubbleFill: 'pie',
  mode: '2d',
  source: 'book',
  tradingDay: null,
  orderTexts: { loading: '重建中', gap: '缺口', failed: '失败：{error}', noDay: '没有交易日' },
  legend: false,
  names: { last: '最新', bid: '买一', ask: '卖一' },
  colors,
  font: '11px sans-serif',
}

const NOW = 1_800_000_000_000

function setup(view: HeatmapView = VIEW, ratio = 2) {
  let onDepth: (update: DepthUpdate) => void = () => {}
  let onTrades: (trades: Trade[]) => void = () => {}
  const history: DepthSnapshot[] = [
    { time: NOW - 60_000, bids: [{ price: 99, amount: 4 }], asks: [{ price: 101, amount: 6 }] },
  ]
  const feed = {
    subscribeDepth: (_request: unknown, callback: (update: DepthUpdate) => void) => {
      onDepth = callback
      return () => {}
    },
    subscribeTrades: (_request: unknown, callback: (trades: Trade[]) => void) => {
      onTrades = callback
      return () => {}
    },
    getDepthHistory: () => Promise.resolve(history),
    getTrades: () => Promise.resolve([]),
  } as unknown as Datafeed
  const statuses: HeatmapStatus[] = []
  const calls: string[] = []
  const context = fakeContext(calls)
  const drawn: { target: unknown; width: number; height: number; ratio: number }[] = []
  const gpu: PaintGpu = {
    draw: (_layer, target, width, height, ratio) => {
      calls.push('gpu')
      drawn.push({ target, width, height, ratio })
      return true
    },
    error: () => null,
  }
  const canvas = { width: 1200, height: 800, getContext: () => context } as unknown as OffscreenCanvas
  const invalidated = { count: 0 }
  const env: PainterEnv = {
    canvas,
    feed,
    now: () => Date.now(),
    symbol: 'X',
    invalidate: () => {
      invalidated.count += 1
    },
    report: (status) => statuses.push(status as HeatmapStatus),
    gpu,
  }
  const painter = createHeatmapPainter(env, view, { width: 600, height: 400, ratio })
  const book = (bid: number, ask: number) =>
    onDepth({
      time: Date.now(),
      snapshot: true,
      bids: [
        { price: bid, amount: 5 },
        { price: bid - 1, amount: 50 },
      ],
      asks: [{ price: ask, amount: 7 }],
    })
  return { painter, statuses, calls, context, drawn, book, invalidated, trade: (trade: Trade) => onTrades([trade]) }
}

describe('热力图的画家（Worker 里那一半）', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    scenes.length = 0
    texts.length = 0
    layerState.moving = false
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('数据来源是逐笔委托（#2637）：不订数据源的盘口，从委托事件重建，加单到了就 ready', async () => {
    let onEvents: (events: OrderEvent[]) => void = () => {}
    const depthCalls = { count: 0 }
    const feed = {
      subscribeDepth: () => {
        depthCalls.count += 1
        return () => {}
      },
      getOrderEvents: () => Promise.resolve([]),
      subscribeOrderEvents: (_request: unknown, callback: (events: OrderEvent[]) => void) => {
        onEvents = callback
        return () => {}
      },
    } as unknown as Datafeed
    const statuses: HeatmapStatus[] = []
    const canvas = { width: 1200, height: 800, getContext: () => fakeContext([]) } as unknown as OffscreenCanvas
    const env: PainterEnv = {
      canvas,
      feed,
      now: () => Date.now(),
      symbol: 'X',
      invalidate: () => {},
      report: (status) => statuses.push(status as HeatmapStatus),
      gpu: { draw: () => true, error: () => null },
    }
    createHeatmapPainter(
      env,
      { ...VIEW, source: 'orders', tradingDay: { timeZone: 'UTC', open: '00:00' } },
      { width: 600, height: 400, ratio: 1 },
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(depthCalls.count).toBe(0)
    const add = (seq: number, side: 'buy' | 'sell', price: number): OrderEvent => ({
      seq,
      id: String(seq),
      time: Date.now(),
      kind: 'add',
      orderId: `o${seq}`,
      side,
      price,
      amount: 500,
    })
    onEvents([add(1, 'buy', 99), add(2, 'sell', 101)])
    expect(statuses.at(-1)).toMatchObject({ ready: true })
  })

  it('订单簿到了回报 ready；每 100ms 记一列，交给 GPU 层的是细、粗两层格子；GPU 画完拷进自己画布的画面那一块，文字层画在上面', async () => {
    const { painter, statuses, calls, context, drawn, book } = setup()
    await vi.advanceTimersByTimeAsync(0)
    book(100, 101)
    expect(statuses.at(-1)).toMatchObject({ ready: true })
    await vi.advanceTimersByTimeAsync(300)
    painter.draw()
    const scene = scenes.at(-1)!
    expect(scene.grids).toHaveLength(2)
    expect(scene.grids[1].latest).not.toBeNull()
    // 第 100 档（买一）有 5、第 99 档有 50（细格子），补来的历史写在粗格子里。
    expect(scene.grids[1].amount(scene.grids[1].latest!, 99)).toBe(50)
    expect(scene.grids[0].amount(scene.grids[0].columnOf(NOW - 60_000), 101)).toBe(6)
    expect(scene.extend).not.toBeNull()
    const last = drawn.at(-1)!
    expect(last.target).toBe(context)
    expect(last.width).toBe(scene.width)
    expect(last.width).toBeLessThan(600)
    expect([last.height, last.ratio]).toEqual([400 - TIME_AXIS_HEIGHT, 2])
    // 这一帧：先清画布，再拷 GPU 层，文字层在后面，中间不再清。
    const frame = calls.slice(calls.lastIndexOf('clear'))
    expect(frame[1]).toBe('gpu')
    expect(frame.indexOf('text')).toBeGreaterThan(1)
  })

  it('175% 缩放：画面那一块按物理像素对齐，GPU 那层铺满整数个像素，坐标轴紧接着起画', async () => {
    const { painter, drawn, book } = setup(VIEW, 1.75)
    book(100, 101)
    await vi.advanceTimersByTimeAsync(200)
    painter.draw()
    const { width, height, ratio } = drawn.at(-1)!
    for (const css of [width, height]) expect(Math.abs(css * ratio - Math.round(css * ratio))).toBeLessThan(1e-9)
    expect(600 - width).toBeLessThan(80)
  })

  it('买一卖一线与时间网格交给 GPU 层：网格在前、线在后，最后一段之后虚线到画面右边；关掉买一卖一只剩网格', async () => {
    const on = setup()
    on.book(100, 101)
    await vi.advanceTimersByTimeAsync(300)
    on.painter.draw()
    const scene = scenes.at(-1)!
    const grid = scene.rects.filter((rect) => rect.alpha < 0.1)
    const lines = scene.rects.filter((rect) => rect.alpha >= 0.1)
    expect(grid.length).toBeGreaterThan(0)
    expect(lines.length).toBeGreaterThan(0)
    expect(scene.rects.indexOf(lines[0])).toBeGreaterThan(scene.rects.indexOf(grid.at(-1)!))
    const dashed = lines.filter((rect) => rect.dash)
    expect(dashed.map((rect) => rect.color).sort()).toEqual([colors.ask, colors.bid].sort())
    for (const rect of dashed) expect(rect.x + rect.width).toBeCloseTo(scene.width)
    scenes.length = 0
    const off = setup({ ...VIEW, bestPrices: false })
    off.book(100, 101)
    await vi.advanceTimersByTimeAsync(300)
    off.painter.draw()
    expect(scenes.at(-1)!.rects.every((rect) => rect.alpha < 0.1)).toBe(true)
  })

  it('关掉热力：不交格子、不延伸；关掉气泡：不交气泡', async () => {
    const trade: Trade = { id: 't', time: NOW + 50, price: 100, amount: 2, side: 'buy' }
    const on = setup()
    on.book(100, 101)
    on.trade(trade)
    await vi.advanceTimersByTimeAsync(200)
    on.painter.draw()
    expect(scenes.at(-1)!.grids.length).toBeGreaterThan(0)
    expect(scenes.at(-1)!.bubbles.length).toBe(1)
    scenes.length = 0
    const off = setup({ ...VIEW, heatmap: false, bubbles: false })
    off.book(100, 101)
    off.trade(trade)
    await vi.advanceTimersByTimeAsync(200)
    off.painter.draw()
    expect(scenes.at(-1)!.grids).toEqual([])
    expect(scenes.at(-1)!.extend).toBeNull()
    expect(scenes.at(-1)!.bubbles).toEqual([])
  })

  it('最新成交价线：有成交且开着时，价格轴上多一块文字色底的标签；关掉就没有', async () => {
    const mark = (view: HeatmapView) => {
      const run = setup(view)
      run.book(100, 101)
      run.trade({ id: 'x', time: NOW + 50, price: 100.4, amount: 1, side: 'buy' })
      return run
    }
    const on = mark(VIEW)
    await vi.advanceTimersByTimeAsync(200)
    on.painter.draw()
    expect(on.calls).toContain(`rect ${colors.text}`)
    const off = mark({ ...VIEW, lastPrice: false })
    await vi.advanceTimersByTimeAsync(200)
    off.painter.draw()
    expect(off.calls).not.toContain(`rect ${colors.text}`)
  })

  it('图例读数：色条两端就是着色用的上下限，气泡的量与半径取自画出来的气泡；关着图例不回报', async () => {
    const trades: Trade[] = [
      { id: 'a', time: NOW + 10, price: 100, amount: 8, side: 'buy' },
      { id: 'b', time: NOW + 20, price: 101, amount: 2, side: 'buy' },
      { id: 'c', time: NOW + 30, price: 99, amount: 0.001, side: 'sell' },
    ]
    const run = async (view: HeatmapView) => {
      const r = setup(view)
      r.book(100, 101)
      for (const trade of trades) r.trade(trade)
      await vi.advanceTimersByTimeAsync(300)
      r.painter.draw()
      return r
    }
    const on = await run({ ...VIEW, legend: true })
    const scene = scenes.at(-1)!
    const legend = on.statuses.at(-1)!.legend!
    expect(legend.heat).toEqual({ lower: scene.lower, upper: scene.upper })
    expect(legend.heat!.upper).toBeGreaterThan(legend.heat!.lower)
    // 大小按 Delta：8、2 画出来（最大那个半径 = 设置的 25），0.001 的半径不到 3 像素不画、不进中位；两个里取偏小的 2 做中位。
    expect(scene.bubbles).toHaveLength(2)
    expect(legend.bubbles!.large).toEqual({ amount: 8, radius: 25 })
    expect(legend.bubbles!.median.amount).toBe(2)
    expect(legend.bubbles!.median.radius).toBeCloseTo(12.5)
    expect(legend.bubbles!.minimum).toBeCloseTo(8 * (3 / 25) ** 2)
    scenes.length = 0
    const off = await run(VIEW)
    expect(off.statuses.every((status) => status.legend === null)).toBe(true)
  })

  it('图例读数跟着设置走：截断百分位、气泡大小与「大小按」变了，读数跟着变；关掉气泡或热力，那一段读数没有', async () => {
    const trades: Trade[] = [
      { id: 'a', time: NOW + 10, price: 100, amount: 8, side: 'buy' },
      { id: 'b', time: NOW + 20, price: 101, amount: 2, side: 'sell' },
    ]
    const read = async (view: Partial<HeatmapView>) => {
      const r = setup({ ...VIEW, legend: true, ...view })
      r.book(100, 101)
      for (const trade of trades) r.trade(trade)
      await vi.advanceTimersByTimeAsync(300)
      r.painter.draw()
      return r.statuses.at(-1)!.legend!
    }
    const base = await read({})
    expect((await read({ lowerPercentile: 90 })).heat!.lower).toBeGreaterThan(base.heat!.lower)
    expect((await read({ upperPercentile: 50 })).heat!.upper).toBeLessThan(base.heat!.upper)
    const small = await read({ bubbleSize: 10 })
    expect(small.bubbles!.large.radius).toBe(10)
    expect(small.bubbles!.minimum).toBeGreaterThan(base.bubbles!.minimum)
    // 买 8 落在第 100 档、卖 2 落在第 101 档，各一格：Delta 与 Volume 读出来都是 8（买卖同档时两种算法才不同，见 heatmap-data.test.ts）。
    expect((await read({ bubbleCalc: 'volume' })).bubbles!.large.amount).toBe(8)
    expect((await read({ bubbles: false })).bubbles).toBeNull()
    expect((await read({ heatmap: false })).heat).toBeNull()
  })

  it('图例读数限频：颜色上限平滑时每帧都在微动，半秒内只回报一次', async () => {
    const { painter, statuses, book } = setup({ ...VIEW, legend: true })
    book(100, 101)
    await vi.advanceTimersByTimeAsync(300)
    painter.draw()
    const first = statuses.filter((status) => status.legend !== null).length
    expect(first).toBe(1)
    for (let step = 0; step < 4; step += 1) {
      book(100, 101 + step)
      await vi.advanceTimersByTimeAsync(100)
      painter.draw()
    }
    expect(new Set(statuses.map((status) => status.legend)).size).toBeLessThanOrEqual(2)
  })

  it('价格线短名交给文字层：价格轴标签的左边写着「最新」「买一」「卖一」', async () => {
    const { painter, book, trade } = setup()
    book(100, 101)
    trade({ id: 'x', time: NOW + 50, price: 100.4, amount: 1, side: 'buy' })
    await vi.advanceTimersByTimeAsync(300)
    painter.draw()
    expect(texts).toEqual(expect.arrayContaining(['最新', '买一', '卖一']))
  })

  it('CVD 条：累计主动买减主动卖，读数写在文字层；关掉没有', async () => {
    const run = (view: HeatmapView) => {
      const r = setup(view)
      r.book(100, 101)
      r.trade({ id: 'a', time: NOW + 20, price: 100, amount: 5, side: 'buy' })
      r.trade({ id: 'b', time: NOW + 40, price: 100, amount: 2, side: 'sell' })
      return r
    }
    const on = run({ ...VIEW, cvd: true })
    await vi.advanceTimersByTimeAsync(200)
    on.painter.draw()
    expect(texts).toContain('CVD +3')
    texts.length = 0
    const off = run(VIEW)
    await vi.advanceTimersByTimeAsync(200)
    off.painter.draw()
    expect(texts.some((text) => text.startsWith('CVD'))).toBe(false)
  })

  it('Shift+滚轮平移时间：往上滚退出跟随、窗口宽度不变；不按 Shift 仍是缩放', async () => {
    const { painter, statuses, book } = setup()
    book(100, 101)
    await vi.advanceTimersByTimeAsync(200)
    painter.draw()
    painter.input({ type: 'wheel', deltaY: -100, shift: true, x: 100, y: 100 })
    expect(statuses.at(-1)).toMatchObject({ following: false, span: 120_000 })
    painter.input({ type: 'wheel', deltaY: 100_000, shift: true, x: 100, y: 100 })
    expect(statuses.at(-1)).toMatchObject({ following: true, span: 120_000 })
    painter.input({ type: 'wheel', deltaY: -300, x: 100, y: 100 })
    expect(statuses.at(-1)!.span).toBeCloseTo(120_000 / 1.15)
  })

  it('横向拖过 4 像素退出跟随（回报 following: false）；回到实时的命令恢复', async () => {
    const { painter, statuses, book } = setup()
    book(100, 101)
    await vi.advanceTimersByTimeAsync(200)
    painter.draw()
    painter.input({ type: 'pointer', phase: 'down', x: 100, y: 100 })
    painter.input({ type: 'pointer', phase: 'move', x: 103, y: 100 })
    expect(statuses.at(-1)).toMatchObject({ following: true })
    painter.input({ type: 'pointer', phase: 'move', x: 120, y: 100 })
    expect(statuses.at(-1)).toMatchObject({ following: false })
    painter.input({ type: 'pointer', phase: 'up', x: 120, y: 100 })
    painter.input({ type: 'command', name: HEATMAP_LIVE })
    expect(statuses.at(-1)).toMatchObject({ following: true })
  })

  it('滚轮：画面上缩放时间，价格轴上缩放价格', async () => {
    const { painter, statuses, book } = setup()
    book(100, 101)
    await vi.advanceTimersByTimeAsync(200)
    painter.draw()
    painter.input({ type: 'wheel', deltaY: -300, x: 100, y: 100 })
    expect(statuses.at(-1)!.span).toBeCloseTo(120_000 / 1.15)
    painter.input({ type: 'wheel', deltaY: 300, x: 590, y: 100 })
    expect(statuses.at(-1)!.pxPerLevel).toBeCloseTo(40 / 1.15)
  })

  it('3D：交给层的场景带镜头（2D 不带），画面铺满整块画布、不画 2D 的坐标轴；气泡照交；切换不改时间范围与截断', async () => {
    const { painter, calls, drawn, book, trade } = setup()
    await vi.advanceTimersByTimeAsync(0)
    book(100, 101)
    trade({ id: 't', time: NOW + 50, price: 100, amount: 2, side: 'buy' })
    await vi.advanceTimersByTimeAsync(300)
    painter.draw()
    const flat = scenes.at(-1)!
    expect(flat.camera ?? null).toBeNull()
    painter.view({ ...VIEW, mode: '3d' })
    calls.length = 0
    painter.draw()
    const deep = scenes.at(-1)!
    expect(deep.camera).toMatchObject({
      yaw: expect.any(Number),
      pitch: expect.any(Number),
      distance: expect.any(Number),
    })
    // 气泡照交（层把它们摆到地形上），半径按默认镜头从屏幕像素换成地面上的长度：默认镜头下看着跟 2D 一样大。
    expect(flat.bubbles.length).toBe(1)
    expect(deep.bubbles).toEqual([{ ...flat.bubbles[0], radius: expect.any(Number) }])
    expect(deep.bubbles[0].radius).toBeCloseTo(
      flat.bubbles[0].radius * groundPerPixel(defaultCamera(600, 400), 600, 400),
    )
    // 时间范围与截断不变；价格范围跟着画面高度走（3D 铺满整块画布，没有 2D 的时间轴那一条）。
    expect([deep.left, deep.right, deep.lower, deep.upper]).toEqual([flat.left, flat.right, flat.lower, flat.upper])
    expect(drawn.at(-1)).toMatchObject({ width: 600, height: 400 })
    // 文字层只写刻度与买一卖一标签（投影着标在地面边上，标签是卖一红底、买一绿底），不画坐标轴的实底、盘口条、成交量条、十字线。
    expect(calls.slice(calls.indexOf('gpu'))).toContain('text')
    expect(calls.filter((call) => call.startsWith('rect')).sort()).toEqual(
      [`rect ${colors.ask}`, `rect ${colors.bid}`].sort(),
    )
    // 线不交按像素对齐的矩形，交时间、档的贴地线（层按地形抬高）：买一卖一的实线，「现在」以后照 2D 用虚线延伸到右边；
    // 「现在」交时刻与颜色（层画成竖直的平面）。2D 不交这两样（2D 的线是矩形，「现在」线在文字层画）。
    expect(deep.rects).toEqual([])
    const paths = deep.paths ?? []
    const solid = paths.filter((path) => !path.dash)
    const dashed = paths.filter((path) => path.dash)
    expect([...new Set(solid.map((path) => path.color))].sort()).toEqual([colors.ask, colors.bid].sort())
    expect(dashed.map((path) => path.color).sort()).toEqual([colors.ask, colors.bid].sort())
    for (const extension of dashed) {
      const path = solid.filter((other) => other.color === extension.color).at(-1)!
      expect(extension.points[0]).toEqual(path.points.at(-1))
      expect(extension.points.at(-1)).toEqual({ time: deep.right, level: path.points.at(-1)!.level })
    }
    const levelOf = (color: string) => solid.filter((path) => path.color === color).at(-1)!.points[0].level
    expect(levelOf(colors.ask)).toBeGreaterThan(levelOf(colors.bid))
    expect(deep.now).toEqual({ time: expect.any(Number), color: colors.now })
    expect(flat.paths ?? []).toEqual([])
    expect(flat.now ?? null).toBeNull()
    painter.view(VIEW)
    painter.draw()
    expect(scenes.at(-1)!.camera ?? null).toBeNull()
  })

  it('3D 的镜头：拖动旋转、滚轮缩放，都不动看的那一段、不离开跟随；右键拖动挪时间与价格（离开跟随）；双击复位镜头并回到实时', async () => {
    const { painter, statuses, book } = setup({ ...VIEW, mode: '3d' })
    await vi.advanceTimersByTimeAsync(0)
    book(100, 101)
    await vi.advanceTimersByTimeAsync(300)
    painter.draw()
    const start = scenes.at(-1)!
    const drag = (from: number, to: number, button?: 'secondary') => {
      painter.input({ type: 'pointer', phase: 'down', x: from, y: 200, button })
      painter.input({ type: 'pointer', phase: 'move', x: to, y: 200 })
      painter.input({ type: 'pointer', phase: 'up', x: to, y: 200 })
      painter.draw()
      return scenes.at(-1)!
    }
    const turned = drag(300, 200)
    expect(turned.camera!.yaw).not.toBeCloseTo(start.camera!.yaw)
    expect([turned.left, turned.right]).toEqual([start.left, start.right])
    painter.input({ type: 'wheel', deltaY: 300, x: 300, y: 200 })
    painter.draw()
    const zoomed = scenes.at(-1)!
    expect(zoomed.camera!.distance).toBeGreaterThan(turned.camera!.distance)
    expect(statuses.at(-1)).toMatchObject({ following: true })
    const panned = drag(300, 200, 'secondary')
    expect(panned.right).not.toBe(start.right)
    expect(panned.camera!.yaw).toBeCloseTo(zoomed.camera!.yaw)
    expect(statuses.at(-1)).toMatchObject({ following: false })
    painter.input({ type: 'dblclick', x: 300, y: 200 })
    painter.draw()
    expect(scenes.at(-1)!.camera).toEqual(defaultCamera(600, 400))
    expect(statuses.at(-1)).toMatchObject({ following: true })
    // 右键拖动跟 2D 一个门槛：时间方向不到 4 像素不挪时间、不离开跟随。
    drag(300, 301, 'secondary')
    expect(statuses.at(-1)).toMatchObject({ following: true })
  })

  it('3D 的默认镜头按面板大小摆，面板大小变了跟着变；动过镜头后改大小不复位，双击回到这个大小下的默认镜头', async () => {
    const { painter, book, drawn } = setup({ ...VIEW, mode: '3d' })
    await vi.advanceTimersByTimeAsync(0)
    book(100, 101)
    await vi.advanceTimersByTimeAsync(300)
    painter.draw()
    expect(scenes.at(-1)!.camera).toEqual(defaultCamera(600, 400))
    painter.resize({ width: 360, height: 700, ratio: 2 })
    painter.draw()
    expect(drawn.at(-1)).toMatchObject({ width: 360, height: 700 })
    expect(scenes.at(-1)!.camera).toEqual(defaultCamera(360, 700))
    painter.input({ type: 'wheel', deltaY: -300, x: 180, y: 350 })
    painter.draw()
    const moved = scenes.at(-1)!.camera
    painter.resize({ width: 600, height: 400, ratio: 2 })
    painter.draw()
    expect(scenes.at(-1)!.camera).toEqual(moved)
    painter.input({ type: 'dblclick', x: 300, y: 200 })
    painter.draw()
    expect(scenes.at(-1)!.camera).toEqual(defaultCamera(600, 400))
  })

  it('3D 跟随实时时镜头跟着最新时刻走：时间往前走，看的那一段跟着走，镜头不用动', async () => {
    const { painter, book } = setup({ ...VIEW, mode: '3d' })
    await vi.advanceTimersByTimeAsync(0)
    book(100, 101)
    await vi.advanceTimersByTimeAsync(300)
    painter.draw()
    const before = scenes.at(-1)!
    await vi.advanceTimersByTimeAsync(1_000)
    painter.draw()
    const after = scenes.at(-1)!
    expect(after.right - before.right).toBeCloseTo(1_000, -1)
    expect(after.camera).toEqual(before.camera)
  })

  it('3D 的买一卖一线换档时在同一时刻上下（层按这个上下墙），不斜着连过去', async () => {
    const { painter, book } = setup({ ...VIEW, mode: '3d' })
    await vi.advanceTimersByTimeAsync(0)
    book(100, 101)
    await vi.advanceTimersByTimeAsync(300)
    book(102, 103)
    await vi.advanceTimersByTimeAsync(300)
    painter.draw()
    const bid = (scenes.at(-1)!.paths ?? []).filter((path) => path.color === colors.bid && !path.dash)
    const points = bid.flatMap((path) => path.points)
    expect(new Set(points.map((point) => point.level)).size).toBeGreaterThan(1)
    for (const path of bid) {
      for (let index = 1; index < path.points.length; index += 1) {
        const [a, b] = [path.points[index - 1], path.points[index]]
        expect(a.level === b.level || a.time === b.time, `${JSON.stringify(a)} → ${JSON.stringify(b)}`).toBe(true)
      }
    }
    // 换档的那一处在同一条线里接着走（上下墙），不是断开另起。
    expect(bid.some((path) => new Set(path.points.map((point) => point.level)).size > 1)).toBe(true)
  })

  it('交给层的场景带时钟（3D 当前订单簿的墙按它缓动）；层回报还在动时，画家要下一帧', async () => {
    const { painter, book, invalidated } = setup({ ...VIEW, mode: '3d' })
    await vi.advanceTimersByTimeAsync(0)
    book(100, 101)
    await vi.advanceTimersByTimeAsync(300)
    painter.draw()
    expect(scenes.at(-1)!.clock).toBe(Date.now())
    const still = invalidated.count
    painter.draw()
    const settled = invalidated.count - still
    layerState.moving = true
    const before = invalidated.count
    painter.draw()
    expect(invalidated.count - before).toBe(settled + 1)
  })

  it('2D 里右键不起作用；换模式时手上没松开的拖动作废', async () => {
    const { painter, statuses, book } = setup()
    await vi.advanceTimersByTimeAsync(0)
    book(100, 101)
    await vi.advanceTimersByTimeAsync(300)
    painter.draw()
    const start = scenes.at(-1)!
    painter.input({ type: 'pointer', phase: 'down', x: 300, y: 200, button: 'secondary' })
    painter.input({ type: 'pointer', phase: 'move', x: 200, y: 260 })
    painter.draw()
    expect([scenes.at(-1)!.right, scenes.at(-1)!.bottom]).toEqual([start.right, start.bottom])
    expect(statuses.at(-1)).toMatchObject({ following: true })
    // 2D 里按下没松开就切到 3D，在 3D 里松开、再切回 2D：之后的移动不接着那次 2D 的拖动。
    painter.input({ type: 'pointer', phase: 'down', x: 300, y: 200 })
    painter.view({ ...VIEW, mode: '3d' })
    painter.input({ type: 'pointer', phase: 'up', x: 300, y: 200 })
    painter.view(VIEW)
    painter.input({ type: 'pointer', phase: 'move', x: 100, y: 260 })
    painter.draw()
    expect(scenes.at(-1)!.right).toBe(start.right)
    expect(statuses.at(-1)).toMatchObject({ following: true })
  })
})
