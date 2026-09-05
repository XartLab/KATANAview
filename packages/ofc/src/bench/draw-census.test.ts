// draw-census —— 渲染管线 GPU 化的 baseline 普查（Phase 1）。
//
// 目的：回答一个数字问题——engine.draw() 每帧发出多少次 Canvas2D 调用，这些调用按
// 「GPU 后端能吸收」的维度怎么分布。这个数字决定 DrawBackend + GpuBackend 改造的收益上限，
// 也是 Phase 3/4/5 每一步的对照基准。
//
// 手法沿用 engine.golden.test.ts 的记录型 ctx 替身：不跑真实浏览器、不跑 GPU，
// 纯 node 下确定性地录下 draw() 的每一次绘制调用。与 golden 快照的区别是这里不比对流水，
// 只做分类统计，并把结果写成报告。
//
// 图层归属：对 render/* 与 drawings 的导出函数做 enter/exit 打点（vi.mock 包装，生产代码零改动），
// 其余落在 engine 私有方法里的调用按打点地标切成三段 inline 区（见 INLINE_REGIONS）。
//
// 运行：pnpm vitest run packages/ofc/src/bench/draw-census.test.ts
// 产物：docs/rendering/draw-census.json / draw-census.md（随仓库走：报告是渲染管线改造各阶段的
// 对照基线，不能放进 .gitignore 的 .scratch/——那里按约定是「never commit」的一次性验证输出）

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FootprintBar, OrderBook, PrintInput, Wall } from '../types'

/* ---------- 打点（vi.hoisted：mock 工厂在模块顶提升，必须共享同一个 sink） ---------- */

const H = vi.hoisted(() => {
  /** 与 recorder 共享的调用计数游标：打点记录「此刻已经发生了多少次绘制调用」 */
  const cursor = { calls: 0 }
  type Mark = { fn: string; edge: 'enter' | 'exit'; at: number }
  const marks: Mark[] = []

  /** 包装模块导出：函数加 enter/exit 打点，其余原样透传 */
  function wrap(mod: unknown, names: readonly string[]): Record<string, unknown> {
    const src = mod as Record<string, unknown>
    const out: Record<string, unknown> = { ...src }
    for (const name of names) {
      const orig = src[name]
      if (typeof orig !== 'function') continue
      const fn = orig as (...args: unknown[]) => unknown
      out[name] = (...args: unknown[]) => {
        marks.push({ fn: name, edge: 'enter', at: cursor.calls })
        try {
          return fn(...args)
        } finally {
          marks.push({ fn: name, edge: 'exit', at: cursor.calls })
        }
      }
    }
    return out
  }

  return { cursor, marks, wrap }
})

vi.mock('../render/layers', async (importOriginal) =>
  H.wrap(await importOriginal(), ['drawVolumeProfileSidebar', 'drawWicks', 'drawVwapAndLast', 'drawPriceAxis', 'drawTimeAxis', 'drawTimeTag']),
)
vi.mock('../render/panes', async (importOriginal) => H.wrap(await importOriginal(), ['renderPane']))
vi.mock('../render/large-trades', async (importOriginal) => H.wrap(await importOriginal(), ['drawLargeTrades']))
vi.mock('../render/footprint-layout', async (importOriginal) => H.wrap(await importOriginal(), ['layoutFootprintBar']))
vi.mock('../drawings', async (importOriginal) => H.wrap(await importOriginal(), ['renderDrawingLayer', 'renderDrawingHandles']))

// mock 声明提升到 import 之上，引擎必须在 mock 生效后才载入
const { OrderflowChartEngine } = await import('../engine')

/* ---------- 绘制调用分类 ---------- */

/**
 * 每个 Canvas2D 操作在未来 DrawBackend 里的归宿。
 * 这是整份报告的核心口径：rect/stroke/path 三类是 GPU instanced draw 能整体吸收的部分；
 * text 需要 glyph atlas（方案 C：footprint 数字走 atlas，中文标签留 2D 层）；
 * blit 是当前 GPU→2D 的整屏 drawImage 往返，Phase 5 要归零；
 * state 是清屏/变换，两种后端都要做。
 */
const OP_BUCKET = {
  fillRect: 'rect',
  strokeRect: 'stroke',
  beginPath: 'path',
  moveTo: 'path',
  lineTo: 'path',
  arc: 'path',
  closePath: 'path',
  stroke: 'path',
  fill: 'path',
  setLineDash: 'path',
  fillText: 'text',
  measureText: 'text',
  drawImage: 'blit',
  setTransform: 'state',
  clearRect: 'state',
} as const

type Bucket = (typeof OP_BUCKET)[keyof typeof OP_BUCKET]
const BUCKETS: readonly Bucket[] = ['rect', 'stroke', 'path', 'text', 'blit', 'state']

/** inline 区（engine 私有方法，无法用 mock 打点）按地标切分 */
const INLINE_REGIONS = {
  /** 热力背景 + 挂单墙：draw() 开头到 VRPOC/影线之前 */
  preFootprint: 'inline:heat+walls',
  /** footprint 底色/描边/数字：最后一次 layoutFootprintBar 之后到大单气泡之前 */
  footprintPaint: 'inline:footprint-paint',
  /** 绘图层句柄 + 十字光标/tooltip：时间轴之后 */
  postAxis: 'inline:drawings+crosshair',
} as const

/* ---------- 记录型 canvas ---------- */

type Call = { fn: string; fillStyle: string; strokeStyle: string; font: string; lineWidth: number }

function makeRecorder() {
  const calls: Call[] = []
  const state = { fillStyle: '', strokeStyle: '', font: '', textAlign: '', textBaseline: '', lineWidth: 0, globalAlpha: 1 }
  const rec = (fn: string) => () => {
    calls.push({ fn, fillStyle: state.fillStyle, strokeStyle: state.strokeStyle, font: state.font, lineWidth: state.lineWidth })
    H.cursor.calls += 1
  }
  const ctx: Record<string, unknown> = {
    ...state,
    setTransform: rec('setTransform'),
    clearRect: rec('clearRect'),
    drawImage: rec('drawImage'),
    fillRect: rec('fillRect'),
    strokeRect: rec('strokeRect'),
    fillText: rec('fillText'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    arc: rec('arc'),
    closePath: rec('closePath'),
    setLineDash: rec('setLineDash'),
    measureText: (t: string) => {
      rec('measureText')()
      return { width: String(t).length * 6 }
    },
  }
  for (const k of Object.keys(state) as Array<keyof typeof state>) {
    Object.defineProperty(ctx, k, {
      get: () => state[k],
      set: (v) => {
        ;(state as Record<string, unknown>)[k] = v
      },
    })
  }
  return { ctx, calls }
}

function makeCanvas(clientWidth: number, clientHeight: number) {
  const { ctx, calls } = makeRecorder()
  const canvas = {
    width: 300,
    height: 150,
    clientWidth,
    clientHeight,
    style: { touchAction: '', cursor: '' },
    getContext: () => ctx,
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {},
    setAttribute: () => {},
  }
  return { canvas, calls }
}

/* ---------- fixture ---------- */

const TICK = 0.01
const T0 = 1_700_000_000

/** 造 barCount 根、每根 levelsPerBar 档的连续 bar 序列；价格随机游走，delta 有正有负 */
function makeBars(barCount: number, levelsPerBar: number): FootprintBar[] {
  const bars: FootprintBar[] = []
  let mid = 100
  // 固定种子的线性同余，保证跨机器可复现
  let seed = 0x2f6e2b1
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)

  for (let b = 0; b < barCount; b++) {
    mid = Number((mid + (rnd() - 0.5) * TICK * 8).toFixed(4))
    const levels = []
    for (let i = 0; i < levelsPerBar; i++) {
      const price = Number((mid + (i - levelsPerBar / 2) * TICK).toFixed(4))
      levels.push({ price, bidVolume: Math.round(rnd() * 200), askVolume: Math.round(rnd() * 200), trades: Math.round(rnd() * 40) + 1, dwellMs: Math.round(rnd() * 5000) })
    }
    const prices = levels.map((l) => l.price)
    let poc = levels[0]
    for (const l of levels) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
    const bidVolume = levels.reduce((s, l) => s + l.bidVolume, 0)
    const askVolume = levels.reduce((s, l) => s + l.askVolume, 0)
    const open = prices[Math.floor(rnd() * prices.length)]
    const close = prices[Math.floor(rnd() * prices.length)]
    bars.push({
      time: T0 + b * 60,
      open,
      high: Math.max(...prices),
      low: Math.min(...prices),
      close,
      levels,
      totalVolume: bidVolume + askVolume,
      delta: askVolume - bidVolume,
      bidVolume,
      askVolume,
      pocPrice: poc.price,
      pocVolume: poc.bidVolume + poc.askVolume,
      trades: levels.reduce((s, l) => s + (l.trades ?? 0), 0),
    })
  }
  return bars
}

function makeBook(mid: number, depth: number): OrderBook {
  const bids: [number, number][] = []
  const asks: [number, number][] = []
  for (let k = 1; k <= depth; k++) {
    bids.push([Number((mid - k * TICK).toFixed(4)), 100 * k])
    asks.push([Number((mid + k * TICK).toFixed(4)), 90 * k])
  }
  return { bids, asks }
}

function makePrints(bar: FootprintBar, n: number): PrintInput[] {
  const out: PrintInput[] = []
  for (let i = 0; i < n; i++) {
    const lv = bar.levels[i % bar.levels.length]
    out.push({ price: lv.price, size: 20 + ((i * 37) % 400), side: i % 2 === 0 ? 'buy' : 'sell' })
  }
  return out
}

function makeWalls(bar: FootprintBar, n: number): Wall[] {
  const out: Wall[] = []
  for (let i = 0; i < n; i++) {
    const lv = bar.levels[i % bar.levels.length]
    out.push([bar.time * 1000, lv.price, 500 + i * 120] as const)
  }
  return out
}

/* ---------- 场景矩阵 ---------- */

type EngineOpts = ConstructorParameters<typeof OrderflowChartEngine>[0]

type Scenario = {
  id: string
  /** 一句话说明这个场景对应什么真实使用姿态 */
  note: string
  size: [number, number]
  bars: number
  levels: number
  opts: EngineOpts
  /** 是否喂热图/墙/大单，用于分离各图层贡献 */
  feed?: { heat?: boolean; walls?: number; prints?: number }
}

const DENSE_SIZE: [number, number] = [1600, 900]
const FULL_FEED = { heat: true, walls: 12, prints: 40 }

/**
 * LOD 由 `lodOf(barW, rowPx, fontPx, lodLabelsMinBarWidth=64, lodBlocksMinBarWidth=24)` 决定：
 * barW < 24 → candles；barW < 64 或 rowPx < fontPx+2 → blocks；否则 labels。
 * 注意 rowPx 取决于主图可用高度 / 可见价格区间——**开着三个子面板时主图变矮，行高不够，
 * 即使 barW 80 也会从 labels 降级成 blocks，数字整片不画**。每个场景的实际 LOD 由普查自行判定，
 * 不由场景名断言（见 `detectLod`）。
 */
const SCENARIOS: readonly Scenario[] = [
  {
    id: 'labels-lod',
    note: '出数字的最坏情形：1600x900、barW 80、15 档、子面板关（主图高 → 行高够 → LOD labels）。footprint 每格出 1~2 个数字，是 glyph atlas 要吃下的那一块。',
    size: DENSE_SIZE,
    bars: 200,
    levels: 15,
    opts: { barWidthDefault: 80, showHeatmap: true, showVolumeProfile: true, showImbalance: true, showDeltaPane: false, showCvdPane: false, showVolumePane: false },
    feed: FULL_FEED,
  },
  {
    id: 'blocks-lod-dense',
    note: '密集运营姿态：1600x900、barW 40、40 档、三子面板 + 热图 + 墙 + 大单 + VRPOC 全开。行高不足 → LOD blocks（只有底色与描边）。这是 rect 的最坏情形。',
    size: DENSE_SIZE,
    bars: 200,
    levels: 40,
    opts: { barWidthDefault: 40, showHeatmap: true, showVolumeProfile: true, showImbalance: true, showDeltaPane: true, showCvdPane: true, showVolumePane: true },
    feed: FULL_FEED,
  },
  {
    id: 'candles-lod',
    note: '1600x900、barW 12 → LOD candles，足迹格整体不画，退化成 K 线 + 子面板。可见 bar 数最多，是 path 的最坏情形。',
    size: DENSE_SIZE,
    bars: 400,
    levels: 40,
    opts: { barWidthDefault: 12, showHeatmap: true, showVolumeProfile: true, showImbalance: true, showDeltaPane: true, showCvdPane: true, showVolumePane: true },
    feed: FULL_FEED,
  },
  {
    id: 'blocks-lod-dense-no-heat',
    note: 'blocks-lod-dense 关掉热图。与之的差额 = 热图在 2D 回退路径下的成本。',
    size: DENSE_SIZE,
    bars: 200,
    levels: 40,
    opts: { barWidthDefault: 40, showHeatmap: false, showVolumeProfile: true, showImbalance: true, showDeltaPane: true, showCvdPane: true, showVolumePane: true },
    feed: { walls: 12, prints: 40 },
  },
  {
    id: 'blocks-lod-dense-no-panes',
    note: 'blocks-lod-dense 关掉三个子面板。差额 = Delta/CVD/Volume 子面板的成本；同时主图变高，LOD 可能因此升级（见实际 LOD 列）。',
    size: DENSE_SIZE,
    bars: 200,
    levels: 40,
    opts: { barWidthDefault: 40, showHeatmap: true, showVolumeProfile: true, showImbalance: true, showDeltaPane: false, showCvdPane: false, showVolumePane: false },
    feed: FULL_FEED,
  },
  {
    id: 'typical',
    note: '常规姿态：900x500、barW 48、20 档、子面板与热图开。',
    size: [900, 500],
    bars: 120,
    levels: 20,
    opts: { barWidthDefault: 48, showHeatmap: true, showVolumeProfile: true, showImbalance: true, showDeltaPane: true, showCvdPane: true, showVolumePane: true },
    feed: { heat: true, walls: 6, prints: 20 },
  },
]

/* ---------- 归属与统计 ---------- */

type LayerCount = { layer: string; total: number; byBucket: Record<Bucket, number> }

function emptyBuckets(): Record<Bucket, number> {
  return { rect: 0, stroke: 0, path: 0, text: 0, blit: 0, state: 0 }
}

/**
 * 把 calls[i] 归到图层：
 * 打点区间内 → 该函数名；打点区间外（engine 私有方法）→ 按地标切三段 inline 区。
 * 地标顺序来自 engine.draw() 的固定层序（热力/墙 → VRPOC → 影线 → footprint 布局 → footprint 绘制
 * → 大单 → VWAP/现价 → 价格轴 → 子面板 → 时间轴 → 绘图层 → 十字光标）。
 */
function attribute(callCount: number, marks: typeof H.marks): string[] {
  const owner = new Array<string>(callCount)
  const stack: string[] = []
  let cursor = 0
  // 关键地标的调用下标
  let lastLayoutExit = -1
  let largeTradesEnter = Number.MAX_SAFE_INTEGER
  let timeAxisExit = -1
  for (const m of marks) {
    if (m.fn === 'layoutFootprintBar' && m.edge === 'exit') lastLayoutExit = Math.max(lastLayoutExit, m.at)
    if (m.fn === 'drawLargeTrades' && m.edge === 'enter') largeTradesEnter = Math.min(largeTradesEnter, m.at)
    if (m.fn === 'drawTimeAxis' && m.edge === 'exit') timeAxisExit = Math.max(timeAxisExit, m.at)
  }

  // layoutFootprintBar 一次都没调用 = LOD candles，足迹格整体不画：此时没有 footprint 绘制段，
  // 帧首的 inline 调用属于热力/墙，不能错标成 footprint-paint。
  const hasFootprintPaint = lastLayoutExit >= 0

  const fillInline = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      if (timeAxisExit >= 0 && i >= timeAxisExit) owner[i] = INLINE_REGIONS.postAxis
      else if (hasFootprintPaint && i > lastLayoutExit && i < largeTradesEnter) owner[i] = INLINE_REGIONS.footprintPaint
      else owner[i] = INLINE_REGIONS.preFootprint
    }
  }

  for (const m of marks) {
    if (m.at > cursor) {
      const label = stack.length ? stack[stack.length - 1] : null
      if (label) for (let i = cursor; i < m.at; i++) owner[i] = label
      else fillInline(cursor, m.at)
      cursor = m.at
    }
    if (m.edge === 'enter') stack.push(m.fn)
    else stack.pop()
  }
  if (cursor < callCount) {
    const label = stack.length ? stack[stack.length - 1] : null
    if (label) for (let i = cursor; i < callCount; i++) owner[i] = label
    else fillInline(cursor, callCount)
  }
  for (let i = 0; i < callCount; i++) owner[i] ??= INLINE_REGIONS.preFootprint
  return owner
}

/** 相邻调用之间 fillStyle/strokeStyle/font/lineWidth 的变化次数——Canvas2D 状态机开销，GPU 实例化后归零 */
function countStateSwitches(calls: Call[]): number {
  let n = 0
  for (let i = 1; i < calls.length; i++) {
    const a = calls[i - 1]
    const b = calls[i]
    if (a.fillStyle !== b.fillStyle || a.strokeStyle !== b.strokeStyle || a.font !== b.font || a.lineWidth !== b.lineWidth) n += 1
  }
  return n
}

/* ---------- 执行 ---------- */

let pending: FrameRequestCallback | null = null

function pumpFrame() {
  const cb = pending
  pending = null
  if (cb) cb(0)
}

beforeEach(() => {
  pending = null
  H.marks.length = 0
  H.cursor.calls = 0
  const g = globalThis as Record<string, unknown>
  g.requestAnimationFrame = (cb: FrameRequestCallback) => {
    pending = cb
    return 1
  }
  g.cancelAnimationFrame = () => {
    pending = null
  }
  g.window = { devicePixelRatio: 1, addEventListener: () => {}, removeEventListener: () => {} }
  // 引擎在 GPU 不可用时走 2D 回退光栅；offscreen canvas 也用记录型 ctx，避免把回退绘制算进主流水
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag !== 'canvas') return null
      const { ctx } = makeRecorder()
      return { width: 300, height: 150, getContext: () => ctx, setAttribute: () => {}, style: {} }
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  const g = globalThis as Record<string, unknown>
  delete g.requestAnimationFrame
  delete g.cancelAnimationFrame
  delete g.window
})

type Result = {
  id: string
  note: string
  viewport: string
  barWidth: number
  bars: number
  levelsPerBar: number
  /** 本帧实际命中的 LOD（由绘制流水反推，不由场景名断言） */
  lod: 'labels' | 'blocks' | 'candles'
  /** 本帧 layoutFootprintBar 被调用的次数 = 实际画出足迹格的可见 bar 数 */
  visibleFootprintBars: number
  totalCalls: number
  stateSwitches: number
  byBucket: Record<Bucket, number>
  byLayer: LayerCount[]
}

/**
 * 从绘制流水反推 LOD：
 * layoutFootprintBar 一次没调 → candles（足迹格整体不画）；
 * 调了但 footprint 绘制段没有 fillText → blocks（只有底色/描边）；
 * 有 fillText → labels（每格出数字）。
 */
function detectLod(layoutCalls: number, footprintTextCalls: number): Result['lod'] {
  if (layoutCalls === 0) return 'candles'
  return footprintTextCalls > 0 ? 'labels' : 'blocks'
}

const results: Result[] = []

describe('draw-call 普查（GPU 管线 baseline）', () => {
  for (const sc of SCENARIOS) {
    it(`${sc.id} — 录制一帧并分类`, () => {
      const bars = makeBars(sc.bars, sc.levels)
      const { canvas, calls } = makeCanvas(sc.size[0], sc.size[1])
      const engine = new OrderflowChartEngine(sc.opts)
      engine.attach(canvas as unknown as HTMLCanvasElement)

      engine.setBars(bars, TICK)
      const last = bars[bars.length - 1]
      if (sc.feed?.heat) {
        // 每根可见 bar 落一列热力，撑满 ring 的可见窗口
        for (const b of bars) {
          engine.pushBookSample(makeBook(b.close, 30), b.time)
        }
      }
      if (sc.feed?.walls) engine.pushWalls(makeWalls(last, sc.feed.walls))
      if (sc.feed?.prints) {
        for (const b of bars.slice(-8)) engine.pushPrints(makePrints(b, sc.feed.prints), b.time)
      }
      engine.setLast(last.close)
      engine.setVwap(last.pocPrice)

      // attach 与 setter 都会 invalidate；先冲掉建仓阶段的帧，只统计稳定态的这一帧
      pumpFrame()
      calls.length = 0
      H.marks.length = 0
      H.cursor.calls = 0
      engine.setLast(last.close + TICK)
      pumpFrame()

      expect(calls.length).toBeGreaterThan(0)

      const owner = attribute(calls.length, H.marks)
      const byBucket = emptyBuckets()
      const layerMap = new Map<string, LayerCount>()
      for (let i = 0; i < calls.length; i++) {
        const bucket = OP_BUCKET[calls[i].fn as keyof typeof OP_BUCKET]
        if (!bucket) continue
        byBucket[bucket] += 1
        const key = owner[i]
        let row = layerMap.get(key)
        if (!row) {
          row = { layer: key, total: 0, byBucket: emptyBuckets() }
          layerMap.set(key, row)
        }
        row.total += 1
        row.byBucket[bucket] += 1
      }

      const layoutCalls = H.marks.filter((m) => m.fn === 'layoutFootprintBar' && m.edge === 'enter').length
      const footprintText = layerMap.get(INLINE_REGIONS.footprintPaint)?.byBucket.text ?? 0

      results.push({
        id: sc.id,
        note: sc.note,
        viewport: `${sc.size[0]}x${sc.size[1]}`,
        barWidth: (sc.opts?.barWidthDefault as number) ?? 22,
        bars: sc.bars,
        levelsPerBar: sc.levels,
        lod: detectLod(layoutCalls, footprintText),
        visibleFootprintBars: layoutCalls,
        totalCalls: calls.length,
        stateSwitches: countStateSwitches(calls),
        byBucket,
        byLayer: [...layerMap.values()].sort((a, b) => b.total - a.total),
      })

      engine.detach()
    })
  }

  it('写出报告', () => {
    expect(results.length).toBe(SCENARIOS.length)
    const here = dirname(fileURLToPath(import.meta.url))
    const outDir = resolve(here, '../../../../docs/rendering')
    mkdirSync(outDir, { recursive: true })

    writeFileSync(resolve(outDir, 'draw-census.json'), `${JSON.stringify({ generatedBy: 'packages/ofc/src/bench/draw-census.test.ts', scenarios: results }, null, 2)}\n`, 'utf8')

    const lines: string[] = []
    lines.push('# Draw-call 普查 — GPU 管线 baseline')
    lines.push('')
    lines.push('由 `packages/ofc/src/bench/draw-census.test.ts` 生成。手法与 `engine.golden.test.ts` 相同：')
    lines.push('用记录型 Canvas2D 替身录下 `engine.draw()` 的每一次绘制调用，纯 node、确定性、不依赖浏览器或 GPU。')
    lines.push('')
    lines.push('统计的是**稳定态下的一帧**（先冲掉建仓帧，再触发一次 `setLast` 重绘）。')
    lines.push('')
    lines.push('## 归类口径')
    lines.push('')
    lines.push('| 桶 | 包含的操作 | 未来归宿 |')
    lines.push('| --- | --- | --- |')
    lines.push('| `rect` | `fillRect` | GPU instanced quad |')
    lines.push('| `stroke` | `strokeRect` | GPU instanced quad（带 border） |')
    lines.push('| `path` | `beginPath` `moveTo` `lineTo` `arc` `closePath` `stroke` `fill` `setLineDash` | GPU instanced line quad |')
    lines.push('| `text` | `fillText` `measureText` | glyph atlas（方案 C：footprint 数字上 GPU，中文标签留 2D 层） |')
    lines.push('| `blit` | `drawImage` | Phase 5 归零（当前是 GPU→2D 的整屏往返） |')
    lines.push('| `state` | `setTransform` `clearRect` | 两种后端都要做 |')
    lines.push('')
    lines.push('`stateSwitches` = 相邻两次调用之间 `fillStyle`/`strokeStyle`/`font`/`lineWidth` 发生变化的次数。')
    lines.push('这是 Canvas2D 状态机的切换开销，GPU 实例化之后整体归零。')
    lines.push('')
    lines.push('## 总览')
    lines.push('')
    lines.push('| 场景 | 视口 | barW | 实际 LOD | 出格 bar | 总调用 | rect | stroke | path | text | blit | state | 状态切换 |')
    lines.push('| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
    for (const r of results) {
      lines.push(
        `| \`${r.id}\` | ${r.viewport} | ${r.barWidth} | ${r.lod} | ${r.visibleFootprintBars} | **${r.totalCalls}** | ${r.byBucket.rect} | ${r.byBucket.stroke} | ${r.byBucket.path} | ${r.byBucket.text} | ${r.byBucket.blit} | ${r.byBucket.state} | ${r.stateSwitches} |`,
      )
    }
    lines.push('')
    lines.push('**实际 LOD 由绘制流水反推，不由场景名断言。** 关键反直觉点：子面板占掉主图高度后行高不足，')
    lines.push('`lodOf` 会把 barW 80 的场景从 `labels` 降级到 `blocks`——足迹数字整片不画。')
    lines.push('所以「开着子面板的密集姿态」文字成本反而低，而关掉子面板后文字成本暴涨。')
    lines.push('')
    lines.push('## 每个场景的图层分解')
    lines.push('')
    for (const r of results) {
      const absorbable = r.byBucket.rect + r.byBucket.stroke + r.byBucket.path
      const pct = (n: number) => (r.totalCalls === 0 ? '0.0' : ((n / r.totalCalls) * 100).toFixed(1))
      lines.push(`### \`${r.id}\``)
      lines.push('')
      lines.push(r.note)
      lines.push('')
      lines.push(`${r.bars} 根 bar × ${r.levelsPerBar} 档，实际 LOD \`${r.lod}\`，画出足迹格的可见 bar ${r.visibleFootprintBars} 根，一帧 **${r.totalCalls}** 次绘制调用。`)
      lines.push(`其中几何类（rect+stroke+path）${absorbable} 次（${pct(absorbable)}%），文字类 ${r.byBucket.text} 次（${pct(r.byBucket.text)}%）。`)
      lines.push('')
      lines.push('| 图层 | 调用 | rect | stroke | path | text | blit | state |')
      lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
      for (const l of r.byLayer) {
        lines.push(`| \`${l.layer}\` | ${l.total} | ${l.byBucket.rect} | ${l.byBucket.stroke} | ${l.byBucket.path} | ${l.byBucket.text} | ${l.byBucket.blit} | ${l.byBucket.state} |`)
      }
      lines.push('')
    }
    lines.push('## 图层名对照')
    lines.push('')
    lines.push('打点函数名直接取自 `packages/ofc/src/render/*` 与 `drawings.ts` 的导出。')
    lines.push('`inline:*` 是落在 `engine.ts` 私有方法里、无法用模块打点区分的部分，按 `draw()` 的固定层序切成三段：')
    lines.push('')
    lines.push(`- \`${INLINE_REGIONS.preFootprint}\` — 热力背景（\`renderHeatLayer\`）与挂单墙（\`drawWalls\`）`)
    lines.push(`- \`${INLINE_REGIONS.footprintPaint}\` — footprint 底色/描边/数字（\`drawFootprint\` 的绘制段，在最后一次 \`layoutFootprintBar\` 之后）`)
    lines.push(`- \`${INLINE_REGIONS.postAxis}\` — 绘图层句柄与十字光标/tooltip（\`renderDrawingsLayer\` / \`drawCrosshair\`）`)
    writeFileSync(resolve(outDir, 'draw-census.md'), `${lines.join('\n')}\n`, 'utf8')
  })
})
