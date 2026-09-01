// OrderflowChartEngine —— 自研单 canvas 订单流图；密集足迹格 GPU-first，Canvas2D 负责兼容回退与文字/标注叠加层。
// 层序：订单簿热力背景 → 足迹格(bid|ask / delta 色) → K线描边 → POC/VWAP/现价线 → 大单气泡 → 轴 → 十字光标
// 时间轴 = footprint bar 索引对齐;热力列 = 每 bar 聚合的挂单簿均值(当前 bar 实时累积)。
// 框架无关:宿主喂数据(kd-feed lanes 一类)/主题/尺寸,引擎只管画。

import type { BigPrint, EngineTheme, FootprintBar, OrderBook, PrintInput } from './types'
import { resolveOptions, type OfcOptions } from './options'
import { FpsEstimator, NOOP_TELEMETRY, readMemoryHint, type RendererDebugStats, type TelemetrySink } from './telemetry'
import { deriveTick, niceSteps } from './scale'
import { FootprintInstancedRenderer, type InstancedFootprintCell } from './footprint-instanced-renderer'
import { fmt, heatColor, label, line, line2, pricePill, tooltip, withAlpha } from './paint'

type HeatCol = { sum: Map<number, number>; n: number }

// issue #8：大单气泡阈值 / 每 bar 气泡上限从"模块级常量"改为"实例可覆盖参数"——
// 出厂默认仍取 OfcOptions（与迁移前行为完全一致），setOptions() 由宿主组件按
// 自己的设置合成传入覆盖值，未调用 setOptions() 时行为不变（见下方 private 字段初始值）。
export type EngineOptions = {
  /** 大单气泡触发阈值（手数），默认 OFC_DEFAULT_OPTIONS.bubbleMinSize */
  bubbleMinSize: number
  /** 每根 bar 最多画的气泡数，默认 OFC_DEFAULT_OPTIONS.bubblesPerBar */
  bubblesPerBar: number
}

export class OrderflowChartEngine {
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private footprintGpu: FootprintInstancedRenderer | null = null
  private raf = 0
  private dirty = false
  private attached = false

  private opts: OfcOptions
  private telemetry: TelemetrySink

  private bars: FootprintBar[] = []
  private heat = new Map<number, HeatCol>() // barTime -> 聚合挂单簿
  private heatMax = 1
  private prints: BigPrint[] = []
  private last = 0
  private vwap = 0
  private tick = 0.01

  private barW: number
  private offset = 0 // 从最右回看的 bar 数（拖拽平移）
  private hover: { x: number; y: number } | null = null
  private dragX: number | null = null
  private dragOffset = 0

  // issue #8：出厂默认取 OfcOptions（与迁移前模块常量同值），setOptions() 可实例覆盖
  private bubbleMinSize: number
  private bubblesPerBar: number

  // 默认主题仅为"宿主尚未接线主题 CSS 变量前"的兜底占位——涨跌色恒由消费方
  // 从 --term-up/--term-down 读取后经 setTheme() 覆盖，这里的字面量绝不会是最终呈现色。
  private theme: EngineTheme = {
    up: '#26a69a',
    down: '#ef5350',
    text: '#9598a1',
    grid: '#2a2e39',
    bg: '#0b0e13',
    accent: '#e0b84c',
  }

  // Renderer Doctrine（issue #10 P0.5 §8）调试遥测：不进 canvas 绘制路径，纯计数/计时。
  private rendererId = `ofc-${Math.random().toString(36).slice(2, 9)}`
  private objectCount = 0
  private lastDrawMs = 0
  private cpuTimeMs = 0
  private gpuTimeMs: number | null = null
  private droppedFrames = 0
  private fpsEstimator = new FpsEstimator()

  private onFootprintGpuTime = (gpuTimeMs: number) => {
    this.gpuTimeMs = gpuTimeMs
    // Timer results are asynchronous (normally 1–2 submitted frames later). Push them
    // immediately so a non-dirty engine still exposes the latest real GPU duration.
    if (this.attached) {
      this.telemetry.report(this.rendererId, this.opts.telemetryLabel, this.getDebugStats(), this.fpsEstimator.fps())
    }
  }

  constructor(options?: Partial<OfcOptions>, telemetry: TelemetrySink = NOOP_TELEMETRY) {
    this.opts = resolveOptions(options)
    this.telemetry = telemetry
    this.barW = this.opts.barWidthDefault
    this.bubbleMinSize = this.opts.bubbleMinSize
    this.bubblesPerBar = this.opts.bubblesPerBar
  }

  attach(canvas: HTMLCanvasElement) {
    if (this.attached) this.detach()
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.attached = true
    this.gpuTimeMs = null
    const gpuRenderer = new FootprintInstancedRenderer(this.onFootprintGpuTime)
    this.footprintGpu = gpuRenderer
    void gpuRenderer.attach().then((enabled) => {
      if (this.footprintGpu !== gpuRenderer || !this.attached) {
        gpuRenderer.detach()
        return
      }
      if (enabled) this.invalidate()
    })
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    canvas.addEventListener('mousemove', this.onMove)
    canvas.addEventListener('mouseleave', this.onLeave)
    canvas.addEventListener('mousedown', this.onDown)
    window.addEventListener('mouseup', this.onUp)
    canvas.addEventListener('dblclick', this.onReset)
    this.loop()
  }

  detach() {
    if (!this.attached && !this.canvas) return
    this.attached = false
    const c = this.canvas
    if (c) {
      c.removeEventListener('wheel', this.onWheel)
      c.removeEventListener('mousemove', this.onMove)
      c.removeEventListener('mouseleave', this.onLeave)
      c.removeEventListener('mousedown', this.onDown)
      c.removeEventListener('dblclick', this.onReset)
    }
    window.removeEventListener('mouseup', this.onUp)
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.footprintGpu?.detach()
    this.footprintGpu = null
    this.canvas = null
    this.ctx = null
    this.telemetry.clear(this.rendererId)
  }
  /**
   * Renderer Doctrine（issue #10 P0.5 §8）统一调试接口：resize/setData/appendData/draw/clear/
   * destroy/getDebugStats 中的最后一项——本引擎的 resize 由内部 draw() 按 canvas 尺寸自适应完成，
   * setData/appendData 对应 setBars/pushBookSample/pushPrints，clear/destroy 对应 detach()。
   * 验收要求"给数字不给感觉"：宿主的 debug 面板直接展示这里返回的真实计数，不做美化。
   */
  getDebugStats(): RendererDebugStats {
    return {
      objectCount: this.objectCount,
      lastDrawMs: this.lastDrawMs,
      cpuTimeMs: this.cpuTimeMs,
      gpuTimeMs: this.gpuTimeMs,
      droppedFrames: this.droppedFrames,
      memoryHint: readMemoryHint(),
    }
  }

  /* ---------- 数据面 ---------- */

  setBars(bars: FootprintBar[], tickHint: number) {
    this.bars = bars
    // tick 推导：数据自证优先，外部 hint/当前值兜底（见 scale.ts#deriveTick 详细注释）。
    this.tick = deriveTick(bars, tickHint, this.tick)
    // 丢弃已滚出窗口的热力列
    const alive = new Set(bars.map((b) => b.time))
    for (const t of this.heat.keys()) if (!alive.has(t)) this.heat.delete(t)
    this.invalidate()
  }

  /** 当前挂单簿采样 → 累积进当前 bar 的热力列（均值） */
  pushBookSample(book: OrderBook, barTime: number) {
    let col = this.heat.get(barTime)
    if (!col) {
      col = { sum: new Map(), n: 0 }
      this.heat.set(barTime, col)
    }
    col.n += 1
    for (const [price, qty] of [...book.bids, ...book.asks]) {
      const key = Math.round(price / this.tick) * this.tick
      col.sum.set(key, (col.sum.get(key) ?? 0) + qty)
    }
    // 更新强度上限（滚动近似,避免全量扫描）
    for (const [, v] of col.sum) if (v / col.n > this.heatMax) this.heatMax = v / col.n
    this.invalidate()
  }

  pushPrints(prints: PrintInput[], barTime: number) {
    const printsCap = this.opts.maxTickBubbles - 30 // 保留的近期大单数上限（长时间运行后滚掉旧气泡）；90 = token(120) 的既有历史值，此处保留原有更保守的上限，未改变运行时行为
    for (const p of prints) {
      if (p.size < this.bubbleMinSize) continue
      this.prints.push({ barTime, price: p.price, size: p.size, side: p.side })
    }
    if (this.prints.length > printsCap) this.prints.splice(0, this.prints.length - printsCap)
    this.invalidate()
  }

  setLast(price: number) {
    this.last = price
    this.invalidate()
  }

  setVwap(v: number) {
    this.vwap = v
    this.invalidate()
  }

  /** issue #8：大单气泡阈值 / 每 bar 气泡上限的实例覆盖入口——只传变化的字段即可，未传字段保持现值不变 */
  setOptions(opts: Partial<EngineOptions>) {
    if (typeof opts.bubbleMinSize === 'number') this.bubbleMinSize = opts.bubbleMinSize
    if (typeof opts.bubblesPerBar === 'number') this.bubblesPerBar = opts.bubblesPerBar
    this.invalidate()
  }

  setTheme(t: Partial<EngineTheme>) {
    this.theme = { ...this.theme, ...t }
    this.invalidate()
  }

  /* ---------- 交互 ---------- */

  private onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const next = this.barW * (e.deltaY > 0 ? 0.85 : 1.18)
    this.barW = Math.max(this.opts.barWidthMin, Math.min(this.opts.barWidthMax, next))
    this.invalidate()
  }

  private onMove = (e: MouseEvent) => {
    const rect = this.canvas!.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    if (this.dragX !== null) {
      const dBars = Math.round((x - this.dragX) / this.barW)
      this.offset = Math.max(0, Math.min(this.bars.length - 4, this.dragOffset + dBars))
    }
    this.hover = { x, y }
    this.invalidate()
  }

  private onLeave = () => {
    this.hover = null
    this.invalidate()
  }

  private onDown = (e: MouseEvent) => {
    const rect = this.canvas!.getBoundingClientRect()
    this.dragX = e.clientX - rect.left
    this.dragOffset = this.offset
  }

  private onUp = () => {
    this.dragX = null
  }

  private onReset = () => {
    this.barW = this.opts.barWidthDefault // 迁移前字面量 22 即 token 出厂默认值,此处行为不变
    this.offset = 0
    this.invalidate()
  }

  private invalidate() {
    this.dirty = true
  }

  private loop = () => {
    if (!this.attached || !this.canvas || !this.ctx) {
      this.raf = 0
      return
    }
    this.fpsEstimator.sample()
    if (this.dirty) {
      this.dirty = false
      const start = performance.now()
      this.draw()
      this.cpuTimeMs = performance.now() - start
      this.lastDrawMs = this.cpuTimeMs
      // 一帧预算 ~16.7ms（60fps）；超预算计为一次掉帧，供 DebugPanel 展示累计值
      if (this.lastDrawMs > 16.7) this.droppedFrames += 1
      this.telemetry.report(this.rendererId, this.opts.telemetryLabel, this.getDebugStats(), this.fpsEstimator.fps())
    }
    this.raf = requestAnimationFrame(this.loop)
  }

  private draw() {
    const canvas = this.canvas!
    const ctx = this.ctx!
    const dpr = window.devicePixelRatio || 1
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (w < 40 || h < 40) return
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr
      canvas.height = h * dpr
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const t = this.theme
    ctx.fillStyle = t.bg
    ctx.fillRect(0, 0, w, h)
    // objectCount：粗略计数本帧将绘制的主要对象数（bar + 保留气泡），
    // 供 DebugPanel 展示"是否累积泄漏"的真实数字（不是 bars.length 的估算，是实际画的量级）。
    this.objectCount = this.bars.length + this.prints.length

    const AXIS_W = this.opts.axisWidth
    const AXIS_H = this.opts.axisHeight
    const plotW = w - AXIS_W
    const plotH = h - AXIS_H
    const bars = this.bars
    if (!bars.length) {
      ctx.fillStyle = t.text
      ctx.font = '12px ui-monospace, monospace'
      ctx.fillText(this.opts.emptyText, 12, 24)
      return
    }

    // 可见窗口（右对齐 + 平移偏移）
    const visCount = Math.min(bars.length, Math.ceil(plotW / this.barW))
    const endIdx = bars.length - this.offset
    const startIdx = Math.max(0, endIdx - visCount)
    const vis = bars.slice(startIdx, endIdx)

    // 价格范围：只取可见 bar 的真实高低（+现价），留 4% padding。
    // 热力列刻意不参与定标——挂单簿深度覆盖 mid±30 档，远大于 bar 实际波幅，
    // 若纳入会把 y 轴撑到全簿范围，令进行中 bar 的热力列成为贯穿全图的满高巨柱。
    let lo = Infinity
    let hi = -Infinity
    for (const b of vis) {
      if (Number.isFinite(b.low) && b.low < lo) lo = b.low
      if (Number.isFinite(b.high) && b.high > hi) hi = b.high
    }
    if (Number.isFinite(this.last) && this.last > 0) {
      lo = Math.min(lo, this.last)
      hi = Math.max(hi, this.last)
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return
    const pad = (hi - lo) * 0.04 || this.tick * 4
    lo -= pad
    hi += pad
    const y = (price: number) => plotH - ((price - lo) / (hi - lo)) * plotH
    const cellH = Math.max(1, Math.abs(y(lo) - y(lo + this.tick)))
    const xAt = (i: number) => plotW - (vis.length - i) * this.barW

    /* 1) 热力背景——钳制到该 bar 实际成交高低范围（±1.5 tick 容差）：
          挂单簿本身覆盖 mid±30 档，不钳制时进行中 bar 会画出满高热力柱 */
    for (let i = 0; i < vis.length; i++) {
      const b = vis[i]
      const col = this.heat.get(b.time)
      if (!col || !col.n) continue
      if (!(b.high >= b.low)) continue // 退化/未初始化 bar：不画热力
      const pLo = b.low - this.tick * 1.5
      const pHi = b.high + this.tick * 1.5
      const x = xAt(i)
      for (const [price, sum] of col.sum) {
        if (price < pLo || price > pHi) continue
        const v = sum / col.n / this.heatMax
        if (v < 0.03) continue
        ctx.fillStyle = heatColor(v)
        ctx.fillRect(x, y(price) - cellH / 2, this.barW, Math.max(cellH, 1))
      }
    }
    /* 2) 足迹格：GPU 可用时将所有单元格作为实例一次提交；Canvas2D 保持可用回退。
          文字和 POC 描边仍在 2D 上绘制，避免为稀疏文字/边框引入额外 GPU passes。 */
    const showText = this.barW >= this.opts.footprintTextMinBarWidth && cellH >= 9
    const gpu = this.footprintGpu
    const gpuAttempted = gpu?.isReady === true
    const gpuCells: InstancedFootprintCell[] | null = gpuAttempted ? [] : null
    for (let i = 0; i < vis.length; i++) {
      const b = vis[i]
      const x = xAt(i)
      for (const lv of b.levels) {
        const d = lv.askVolume - lv.bidVolume
        const total = lv.askVolume + lv.bidVolume
        if (!total || !gpuCells) continue
        const yy = y(lv.price) - cellH / 2
        gpuCells.push([
          x + 1,
          yy,
          this.barW - 2,
          Math.max(cellH - 1, 1),
          d >= 0 ? 1 : 0,
          Math.min(0.55, 0.12 + (total / (b.pocVolume || 1)) * 0.45),
          Math.min(1, total / (b.pocVolume || 1)),
          ((Math.abs(lv.price / this.tick) % 1) + 1) % 1,
        ])
      }
    }
    let gpuDrawn = false
    if (gpu && gpuCells) {
      gpuDrawn = gpu.render(gpuCells, w, h, dpr, { up: t.up, down: t.down })
      if (gpuDrawn && gpu.canvas) {
        try {
          ctx.drawImage(gpu.canvas, 0, 0, w, h)
        } catch {
          // Some WebGPU/browser combinations can reject canvas-to-canvas compositing. Disable the
          // optional path and render the complete cell set through Canvas2D in this same frame.
          gpu.detach()
          gpuDrawn = false
        }
      }
    }

    ctx.font = `${Math.min(10, cellH - 1)}px ui-monospace, monospace`
    ctx.textBaseline = 'middle'
    for (let i = 0; i < vis.length; i++) {
      const b = vis[i]
      const x = xAt(i)
      for (const lv of b.levels) {
        const d = lv.askVolume - lv.bidVolume
        const total = lv.askVolume + lv.bidVolume
        if (!total) continue
        const yy = y(lv.price) - cellH / 2
        if (!gpuDrawn) {
          const alpha = Math.min(0.55, 0.12 + (total / (b.pocVolume || 1)) * 0.45)
          ctx.fillStyle = withAlpha(d >= 0 ? t.up : t.down, alpha)
          ctx.fillRect(x + 1, yy, this.barW - 2, Math.max(cellH - 1, 1))
        }
        if (lv.price === b.pocPrice) {
          ctx.strokeStyle = t.accent
          ctx.lineWidth = 1
          ctx.strokeRect(x + 0.5, yy - 0.5, this.barW - 1, Math.max(cellH, 2))
        }
        if (showText) {
          ctx.fillStyle = withAlpha(t.down, 0.95)
          ctx.textAlign = 'right'
          ctx.fillText(String(lv.bidVolume), x + this.barW / 2 - 2, yy + cellH / 2)
          ctx.fillStyle = withAlpha(t.up, 0.95)
          ctx.textAlign = 'left'
          ctx.fillText(String(lv.askVolume), x + this.barW / 2 + 2, yy + cellH / 2)
        }
      }
    }
    /* 3) K 线描边（细,让热力/足迹透出来） */
    for (let i = 0; i < vis.length; i++) {
      const b = vis[i]
      const cx = xAt(i) + this.barW / 2
      const up = b.close >= b.open
      ctx.strokeStyle = withAlpha(up ? t.up : t.down, 0.9)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(cx, y(b.high))
      ctx.lineTo(cx, y(b.low))
      ctx.stroke()
      const bodyTop = y(Math.max(b.open, b.close))
      const bodyBot = y(Math.min(b.open, b.close))
      ctx.strokeRect(cx - this.barW * 0.22, bodyTop, this.barW * 0.44, Math.max(bodyBot - bodyTop, 1))
    }
    /* 4) 大单气泡——每根 bar 只画最大的 bubblesPerBar 笔（issue #8 实例可覆盖，出厂默认取 token），
          否则长时间运行后累积的气泡会盖满足迹格 */
    const visTimes = new Map(vis.map((b, i) => [b.time, i]))
    const printsByBar = new Map<number, BigPrint[]>()
    for (const p of this.prints) {
      if (!visTimes.has(p.barTime)) continue
      const arr = printsByBar.get(p.barTime)
      if (arr) arr.push(p)
      else printsByBar.set(p.barTime, [p])
    }
    for (const [barTime, group] of printsByBar) {
      const i = visTimes.get(barTime)!
      const top = group.sort((a, b) => b.size - a.size).slice(0, this.bubblesPerBar)
      for (const p of top) {
        const r = Math.min(16, 3 + Math.sqrt(Math.max(0, p.size - this.bubbleMinSize)) * 0.5)
        ctx.beginPath()
        ctx.arc(xAt(i) + this.barW / 2, y(p.price), r, 0, Math.PI * 2)
        ctx.fillStyle = withAlpha(p.side === 'buy' ? t.up : t.down, 0.28)
        ctx.fill()
        ctx.strokeStyle = withAlpha(p.side === 'buy' ? t.up : t.down, 0.8)
        ctx.lineWidth = 1
        ctx.stroke()
      }
    }

    /* 5) VWAP / 现价线 */
    if (this.vwap > lo && this.vwap < hi) {
      ctx.strokeStyle = withAlpha(t.text, 0.7)
      ctx.setLineDash([2, 3])
      line(ctx, 0, y(this.vwap), plotW, y(this.vwap))
      ctx.setLineDash([])
      label(ctx, 'VWAP', plotW - 40, y(this.vwap) - 6, t.text)
    }
    if (this.last > lo && this.last < hi) {
      const yl = y(this.last)
      ctx.strokeStyle = t.accent
      ctx.setLineDash([4, 3])
      line(ctx, 0, yl, plotW, yl)
      ctx.setLineDash([])
      pricePill(ctx, plotW, yl, fmt(this.last, this.tick), t.accent, t.bg)
    }

    /* 6) 轴 */
    ctx.fillStyle = t.bg
    ctx.fillRect(plotW, 0, AXIS_W, h)
    ctx.fillRect(0, plotH, w, AXIS_H)
    ctx.strokeStyle = t.grid
    line(ctx, plotW + 0.5, 0, plotW + 0.5, plotH)
    line(ctx, 0, plotH + 0.5, w, plotH + 0.5)
    ctx.fillStyle = t.text
    ctx.font = '10px ui-monospace, monospace'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    const steps = niceSteps(lo, hi, Math.max(3, Math.floor(plotH / 46)))
    for (const p of steps) {
      const yy = y(p)
      ctx.fillStyle = withAlpha(t.grid, 0.5)
      line2(ctx, 0, yy, plotW, yy, withAlpha(t.grid, 0.35))
      ctx.fillStyle = t.text
      ctx.fillText(fmt(p, this.tick), plotW + 6, yy)
    }
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    const every = Math.max(1, Math.ceil(64 / this.barW))
    for (let i = 0; i < vis.length; i += every) {
      const d = new Date(vis[i].time * 1000)
      const tl = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      ctx.fillText(tl, xAt(i) + this.barW / 2, plotH + 5)
    }

    /* 7) 十字光标 + tooltip */
    if (this.hover && this.hover.x < plotW && this.hover.y < plotH) {
      const { x, y: hy } = this.hover
      ctx.strokeStyle = withAlpha(t.text, 0.55)
      ctx.setLineDash([3, 3])
      line(ctx, x + 0.5, 0, x + 0.5, plotH)
      line(ctx, 0, hy + 0.5, plotW, hy + 0.5)
      ctx.setLineDash([])
      const price = lo + (1 - hy / plotH) * (hi - lo)
      pricePill(ctx, plotW, hy, fmt(price, this.tick), t.text, t.bg)
      const idx = Math.floor(vis.length - (plotW - x) / this.barW)
      const b = vis[idx]
      if (b) {
        const snapped = Math.round(price / this.tick) * this.tick
        const lv = b.levels.find((l) => Math.abs(l.price - snapped) < this.tick / 2)
        const col = this.heat.get(b.time)
        const liq = col && col.n ? (col.sum.get(snapped) ?? 0) / col.n : 0
        const lines = [
          `O ${fmt(b.open, this.tick)}  H ${fmt(b.high, this.tick)}  L ${fmt(b.low, this.tick)}  C ${fmt(b.close, this.tick)}`,
          `Δ ${b.delta >= 0 ? '+' : ''}${b.delta}  量 ${b.totalVolume}  POC ${fmt(b.pocPrice, this.tick)}`,
          lv ? `${fmt(snapped, this.tick)}  卖${lv.bidVolume} | 买${lv.askVolume}  挂单≈${Math.round(liq)}` : `${fmt(snapped, this.tick)}  挂单≈${Math.round(liq)}`,
        ]
        tooltip(ctx, Math.min(x + 12, plotW - 232), Math.max(8, hy - 54), lines, t)
      }
    }
  }
}
