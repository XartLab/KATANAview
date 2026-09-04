// OrderflowChartEngine —— 自研单 canvas 订单流图（clean-room,概念对标商业引擎,零外部依赖）
// 层序：订单簿热力背景 → 足迹格(bid|ask / delta 色) → K线描边 → POC/VWAP/现价线 → 大单气泡 → 轴 → 十字光标
// 时间轴 = footprint bar 索引对齐;热力列 = 持久的时间桶场(HeatmapRingBuffer,issue #ofc-visual-parity)——
// 按挂单簿采样到达时间分桶折叠,与 bars 的生命周期解耦,不再逐 bar 聚合/随 bar 滚出而删列。
// 框架无关:宿主喂数据(kd-feed lanes 一类)/主题/尺寸,引擎只管画。

import type { BigPrint, EngineTheme, FootprintBar, OrderBook, PrintInput } from './types'
import { resolveOptions, type OfcOptions } from './options'
import { FpsEstimator, NOOP_TELEMETRY, readMemoryHint, type RendererDebugStats, type TelemetrySink } from './telemetry'
import { deriveTick, niceSteps } from './scale'
import { alphaRoundsToZero, fmt, fmtMagnitude, heatColor, label, line, line2, pricePill, tooltip, withAlpha } from './paint'
import { HeatmapRingBuffer, IntensityScaler, addLevel, addLevelMax, clearColumnLevels, intensityToAlpha, type HeatColumn } from './heatmap'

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
  private raf = 0
  private dirty = false
  private attached = false

  private opts: OfcOptions
  private telemetry: TelemetrySink

  private bars: FootprintBar[] = []
  // issue #ofc-visual-parity：热力从"逐 bar 聚合、随 bar 滚出而删列"换成持久的时间桶场——
  // ring buffer 只按容量淘汰,与 bars 生命周期完全解耦（setBars 只更新 barIntervalMsCache/
  // derivedBucketMs 这两个派生缓存,绝不触碰 heatRing 本身,见 setBars() 注释)。
  private heatRing: HeatmapRingBuffer
  private scaler: IntensityScaler
  // issue #ofc-visual-parity 1c：当前未关闭桶的"运行中逐价位 max"暂存区——不进 ring buffer，
  // 只在桶滚动（rollover）时把它的值整体写回即将关闭的那一列（见 pushBookSample）。
  // ring buffer 里的"最新列"平时展示的是最新一次采样的即时快照（在原地整体替换，不累加）；
  // 桶关闭那一刻，才把这段时间内逐价位见过的峰值（本字段）灌回去，让它变成"冻结"的历史列。
  // 与参考实现 HeatmapAggregator 的 currentMaxColumn / lastDepthGrouped 是同一分工。
  private curMaxCol: HeatColumn | null = null
  // bar 间隔的中位数缓存（ms）——heatColumnIntervalMs=0（自动）时用来派生桶宽；
  // 少于 2 根 bar 时保持这个兜底值。issue #ofc-visual-parity 1a：自动桶宽改成
  // "每根 K 线一列"（等于 bar 间隔本身），不再是 bar 间隔的 1/8——对齐参考实现
  // HeatmapAggregator 的 aggrTime = CANDLE_MS（逐子分桶只会把同一根蜡烛期间的挂单簿
  // 切碎成好几列，读起来反而更碎；一列一根蜡烛才是"每根 K 线的深度快照"这个心智模型）。
  private barIntervalMsCache = 60_000
  private derivedBucketMs = Math.max(1000, 60_000)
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
  private droppedFrames = 0
  private fpsEstimator = new FpsEstimator()

  constructor(options?: Partial<OfcOptions>, telemetry: TelemetrySink = NOOP_TELEMETRY) {
    this.opts = resolveOptions(options)
    this.telemetry = telemetry
    this.barW = this.opts.barWidthDefault
    this.bubbleMinSize = this.opts.bubbleMinSize
    this.bubblesPerBar = this.opts.bubblesPerBar
    this.heatRing = new HeatmapRingBuffer(this.opts.maxHeatmapColumns)
    this.scaler = new IntensityScaler(this.opts.maxHeatmapColumns)
  }

  attach(canvas: HTMLCanvasElement) {
    if (this.attached) this.detach()
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.attached = true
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
      droppedFrames: this.droppedFrames,
      memoryHint: readMemoryHint(),
    }
  }

  /* ---------- 数据面 ---------- */

  setBars(bars: FootprintBar[], tickHint: number) {
    this.bars = bars
    // tick 推导：数据自证优先，外部 hint/当前值兜底（见 scale.ts#deriveTick 详细注释）。
    this.tick = deriveTick(bars, tickHint, this.tick)
    // 只更新派生缓存（bar 间隔中位数 / 自动桶宽），绝不触碰 heatRing——热力场与 bar 生命周期
    // 完全解耦是"持久场"设计的前提：这里删列/重键都会把场重新变回逐 bar 的东西。
    if (bars.length >= 2) {
      const gapsMs: number[] = []
      for (let i = 1; i < bars.length; i++) gapsMs.push((bars[i].time - bars[i - 1].time) * 1000)
      gapsMs.sort((a, b) => a - b)
      const median = gapsMs[Math.floor(gapsMs.length / 2)]
      if (Number.isFinite(median) && median > 0) {
        this.barIntervalMsCache = median
        this.derivedBucketMs = Math.max(1000, median)
      }
    }
    this.invalidate()
  }

  /** 当前挂单簿采样 → 折叠进对应时间桶的热力列（issue #ofc-visual-parity：桶键来自采样
   *  自身的到达时间，不再来自 barTime——签名保留 barTime 形参只为不破坏既有调用方，
   *  atMs 才是本次折叠真正依据的时钟；测试用显式 atMs 驱动确定性，宿主面板不传，落回
   *  Date.now()。
   *
   *  issue #ofc-visual-parity 1c：ring buffer 里"当前桶"对应的那一列平时展示的是最新一次
   *  采样的即时快照——每次调用先把它清空再重新写入本次快照（不是累加进旧快照）。真正的
   *  "本桶峰值"单独记在 curMaxCol（不进 ring buffer）里，用 addLevelMax 逐价位维护运行中
   *  最大值。桶滚动（atMs 跨进下一个桶）那一刻，把 curMaxCol 的值整体写回刚刚关闭的那一列，
   *  完成"冻结"——从此以后 ring buffer 里除了最新一列，其余全部是各自桶内的峰值列，不是
   *  被拍扁的均值。与参考实现 getCurrentColumn()（实时快照）/ getFrozenColumn()（冻结峰值）
   *  是同一套分工。 */
  pushBookSample(book: OrderBook, _barTime: number, atMs: number = Date.now()) {
    const bucketMs = this.opts.heatColumnIntervalMs > 0 ? this.opts.heatColumnIntervalMs : this.derivedBucketMs
    const key = Math.floor(atMs / bucketMs) * bucketMs

    // 桶滚动：把即将关闭的桶的运行中 max 写回它在 ring buffer 里的那一列（冻结）
    if (this.curMaxCol && key > this.curMaxCol.ts) {
      const closingCol = this.heatRing.newest()
      if (closingCol && closingCol.ts === this.curMaxCol.ts) {
        clearColumnLevels(closingCol)
        this.curMaxCol.levels.forEach((lv, price) => addLevelMax(closingCol, price, lv.bid, lv.ask))
      }
      this.curMaxCol = null
    }
    if (!this.curMaxCol) {
      this.curMaxCol = { ts: key, lastPrice: this.last, levels: new Map(), colMax: 0, pool: [], samples: 0 }
    }

    // 实时列：ring buffer 里"当前桶"那一列——已存在就整体清空重写（即时快照，不累加），
    // 不存在（新桶）就新开一列
    let col = this.heatRing.newest()
    if (!col || col.ts !== key) {
      col = this.heatRing.push(key, this.last)
    } else {
      clearColumnLevels(col)
    }

    for (const [price, qty] of book.bids) {
      const snapped = Math.round(price / this.tick) * this.tick
      addLevelMax(this.curMaxCol, snapped, qty, 0)
      addLevel(col, snapped, qty, 0)
    }
    for (const [price, qty] of book.asks) {
      const snapped = Math.round(price / this.tick) * this.tick
      addLevelMax(this.curMaxCol, snapped, 0, qty)
      addLevel(col, snapped, 0, qty)
    }
    col.samples += 1
    this.invalidate()
  }

  /** tooltip 专用：给定一根 bar,找落在它时间窗 [time, time+barInterval) 内、最新的热力列
   *  （热力现在按时间桶存,不再按 bar 键,tooltip 想显示"这根 bar 期间的挂单"只能反查）。 */
  private findColumnForBar(b: FootprintBar): HeatColumn | null {
    const barIntervalSec = this.barIntervalMsCache / 1000
    const startSec = b.time
    const endSec = b.time + barIntervalSec
    let found: HeatColumn | null = null
    this.heatRing.forEach((col) => {
      const ts = col.ts / 1000
      if (ts >= startSec && ts < endSec) found = col // forEach 旧→新,最后一次赋值即最新命中列
    })
    return found
  }

  /** Renderer Doctrine 同款"给数字不给感觉"调试接口——热力 ring buffer 的封顶/列数/最新列
   *  采样数快照。不在绘制路径里用；渲染测试拿它断言渲染调用记录本身覆盖不到的内部状态
   *  （例如"两次挂单簿采样是否折进了同一个时间桶"），纯只读，无副作用。 */
  getHeatRingDebug(): { size: number; capacity: number; newestSamples: number; newestTs: number | null } {
    const newest = this.heatRing.newest()
    return {
      size: this.heatRing.size,
      capacity: this.heatRing.capacity,
      newestSamples: newest?.samples ?? 0,
      newestTs: newest?.ts ?? null,
    }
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
      this.lastDrawMs = performance.now() - start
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

    /* 1) 热力背景——issue #ofc-visual-parity：持久时间桶场,不再钳制到各 bar 自己的高低范围。
          旧版历史 bug：挂单簿本身覆盖 mid±30 档,远超 bar 实际波幅,不钳制会让进行中 bar 画出
          满高的热力柱；这里换掉的正是"钳制"这个止血带本身——钳制到位后每根 bar 各画各的窄条,
          天然不连续,永远读不出"场"。解除钳制后,每一列都跨出各自 bar 的窄幅,不对称感消失,
          全部列观感一致,才读成一整片连续场。
          y 轴定标仍然只看 bars+现价（见上方 lo/hi 注释）——热力列不参与定标,这条边界没变。 */
    if (this.heatRing.size > 0 && vis.length > 0) {
      const bucketMs = this.opts.heatColumnIntervalMs > 0 ? this.opts.heatColumnIntervalMs : this.derivedBucketMs
      const barIntervalMs = this.barIntervalMsCache
      const barIntervalSec = barIntervalMs / 1000
      const colW = Math.max(1, this.barW * (bucketMs / barIntervalMs))
      const visStartSec = vis[0].time
      const visEndSec = vis[vis.length - 1].time + barIntervalSec
      const newestLogical = this.heatRing.size - 1
      const scale = this.scaler.scale(this.heatRing, this.opts.intensityMode, this.opts.heatmapIntensityPercentile)
      if (scale > 0) {
        // 两指针扫描：ring buffer 按 forEach 保证旧→新遍历,vis 本身按时间升序——两者同向单调,
        // 用一个只前进不回退的 barPtr 就能把"列属于哪根 bar"的定位摊成整帧 O(bars+columns),
        // 不必对每一列在 vis 里二分或线性搜索。
        let barPtr = 0
        this.heatRing.forEach((col, logicalIdx) => {
          const colTimeSec = col.ts / 1000
          if (colTimeSec < visStartSec || colTimeSec >= visEndSec) return
          while (barPtr < vis.length - 1 && colTimeSec >= vis[barPtr].time + barIntervalSec) barPtr++
          const b = vis[barPtr]
          if (colTimeSec < b.time || colTimeSec >= b.time + barIntervalSec) return // 落在 bar 间隙（如跨会话缺口）
          const frac = (colTimeSec - b.time) / barIntervalSec
          const x = xAt(barPtr) + frac * this.barW
          const decayMul = Math.pow(this.opts.heatmapColumnDecay, newestLogical - logicalIdx)
          col.levels.forEach((lv, price) => {
            if (price < lo || price > hi) return // 只按可见价格窗口裁剪,为省成本,不为定标
            // issue #ofc-visual-parity 1b：col.levels 里存的已经是逐价位 max（addLevelMax），
            // 不再除以 col.samples 做逐样本均值——除法正是把墙抹平的根源。
            const value = lv.bid + lv.ask
            let intensity = this.scaler.normalize(value, scale)
            intensity *= decayMul
            const alpha = intensityToAlpha(intensity, this.opts.heatmapAlphaMin, this.opts.heatmapAlphaMax)
            if (alphaRoundsToZero(alpha)) return
            ctx.fillStyle = heatColor(intensity, alpha)
            ctx.fillRect(x, y(price) - cellH / 2, colW, Math.max(cellH, 1))
          })
        })
      }
    }

    /* 2) 足迹格——issue #ofc-visual-parity F2 round 2（round 1 的两个改动被证明都不对，这里是修正）：
          ① 数字显示不再靠一个固定像素门槛猜"放不放得下"——那样在窄 bar 下只会把两个数字挤成一坨
          噪声。真正的判据是实测：格式化后的文本用 ctx.measureText() 量宽度，两个数字里较宽的那个
          必须塞进 barW/2 减一点 padding，且 cellH 得盖过字号，两者都满足才画。
          footprintTextMinBarWidth 降级成"明显太窄就别付 measureText 成本"的廉价前置筛,不是判据本身。
          ② alpha 的份额分母从"这根 bar 自己的 pocVolume"换成"当前可见窗口内所有 bar 的最大单档量"
          （每帧只算一次,O(bars*levels),和主循环同量级,不是新增热点）——同 bar 内分母取自己 POC 时,
          bar 内多数档位天然离 POC 不远,份额普遍偏高,谁都不会真正安静下去；换成全窗口共享分母后,
          冷清 bar 里即便是它自己的 POC 档,跟别的 bar 的真高峰比也可能只是"小热点",才有反差。
          份额经 share**1.6 超线性整形后叠加到 footprintBackingAlpha 之上。 */
    let visMaxLevelTotal = 0
    for (const vb of vis) {
      for (const lv of vb.levels) {
        const t2 = lv.bidVolume + lv.askVolume
        if (t2 > visMaxLevelTotal) visMaxLevelTotal = t2
      }
    }
    const footFontPx = Math.max(6, Math.min(10, cellH - 1))
    ctx.font = `${footFontPx}px ui-monospace, monospace`
    ctx.textBaseline = 'middle'
    // 廉价前置筛：bar/格子明显太小时直接跳过 measureText,而不是把它当唯一判据
    const textCandidate = this.barW >= this.opts.footprintTextMinBarWidth && cellH >= footFontPx + 1
    const TEXT_PAD = 2
    const halfBar = this.barW / 2 - TEXT_PAD
    // issue #ofc-visual-parity Change 2：中档密度层的廉价前置筛（同款套路——先便宜地排除
    // 明显太窄的 bar，真正的显示判据仍然是下面 measureText 实测）
    const deltaLabelCandidate = this.barW >= this.opts.footprintDeltaLabelMinBarWidth
    for (let i = 0; i < vis.length; i++) {
      const b = vis[i]
      const x = xAt(i)
      let gridShown = false // 这根 bar 是否至少画出过一档 bid|ask 网格数字（决定要不要退化成 delta 标签）
      for (const lv of b.levels) {
        const d = lv.askVolume - lv.bidVolume
        const total = lv.askVolume + lv.bidVolume
        if (!total) continue
        const yy = y(lv.price) - cellH / 2
        const share = visMaxLevelTotal > 0 ? Math.min(1, total / visMaxLevelTotal) : 0
        const alpha = this.opts.footprintBackingAlpha + Math.pow(share, 1.6) * this.opts.footprintPeakAlpha
        ctx.fillStyle = withAlpha(d >= 0 ? t.up : t.down, alpha)
        ctx.fillRect(x + 1, yy, this.barW - 2, Math.max(cellH - 1, 1))
        if (lv.price === b.pocPrice) {
          ctx.strokeStyle = t.accent
          ctx.lineWidth = 1
          ctx.strokeRect(x + 0.5, yy - 0.5, this.barW - 1, Math.max(cellH, 2))
        }
        if (textCandidate) {
          const bidText = fmtMagnitude(lv.bidVolume)
          const askText = fmtMagnitude(lv.askVolume)
          const widest = Math.max(ctx.measureText(bidText).width, ctx.measureText(askText).width)
          if (widest <= halfBar) {
            gridShown = true
            ctx.fillStyle = withAlpha(t.down, 0.95)
            ctx.textAlign = 'right'
            ctx.fillText(bidText, x + this.barW / 2 - 2, yy + cellH / 2)
            ctx.fillStyle = withAlpha(t.up, 0.95)
            ctx.textAlign = 'left'
            ctx.fillText(askText, x + this.barW / 2 + 2, yy + cellH / 2)
          }
        }
      }
      // issue #ofc-visual-parity Change 2：中档密度层——bid|ask 网格被 measureText 判定放不下
      // （或直接被 textCandidate 廉价前置筛拦下）但 bar 还宽到能塞一个数字时，退化成这根 bar
      // 的单一带符号 delta（居中，紧贴 low 下方），而不是直接跳到"什么都不画"的窄 bar 档位。
      if (!gridShown && deltaLabelCandidate) {
        const deltaText = `${b.delta >= 0 ? '+' : ''}${fmtMagnitude(b.delta)}`
        const deltaWidth = ctx.measureText(deltaText).width
        if (deltaWidth <= this.barW - TEXT_PAD * 2) {
          // 贴着 bar 的 low 下方；bar 的 low 靠近绘图区底部时钳到 plotH 之上，避免和时间轴文字重叠
          const deltaY = Math.min(y(b.low) + 3, plotH - footFontPx - 2)
          ctx.fillStyle = withAlpha(b.delta >= 0 ? t.up : t.down, 0.95)
          ctx.textAlign = 'center'
          ctx.textBaseline = 'top'
          ctx.fillText(deltaText, x + this.barW / 2, deltaY)
          ctx.textBaseline = 'middle'
        }
      }
    }

    /* 3) K 线描边（细,让热力/足迹透出来）——issue #ofc-visual-parity F3：足迹格颜色跟涨跌同色系
          (up 蜡烛的描边是绿色,恰好画在同样偏绿的足迹格上),细 1px 同色描边跟底色几乎融为一体。
          先用底色（深色不透明）画一圈稍粗的"衬线"，再在上面叠加原来的彩色描边——不管足迹格
          当下是什么颜色，深色衬线都能把蜡烛的轮廓从底纹里抠出来，两笔都很细,不挡视线。 */
    for (let i = 0; i < vis.length; i++) {
      const b = vis[i]
      const cx = xAt(i) + this.barW / 2
      const up = b.close >= b.open
      const bodyTop = y(Math.max(b.open, b.close))
      const bodyBot = y(Math.min(b.open, b.close))
      const bodyH = Math.max(bodyBot - bodyTop, 1)
      const bodyX = cx - this.barW * 0.22
      const bodyW = this.barW * 0.44

      ctx.strokeStyle = withAlpha(t.bg, 0.85)
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(cx, y(b.high))
      ctx.lineTo(cx, y(b.low))
      ctx.stroke()
      ctx.strokeRect(bodyX, bodyTop, bodyW, bodyH)

      ctx.strokeStyle = withAlpha(up ? t.up : t.down, 0.9)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(cx, y(b.high))
      ctx.lineTo(cx, y(b.low))
      ctx.stroke()
      ctx.strokeRect(bodyX, bodyTop, bodyW, bodyH)
    }

    /* 4) 大单气泡——每根 bar 只画最大的 bubblesPerBar 笔（issue #8 实例可覆盖，出厂默认取 token，
          D-003 锁定不可再改），否则长时间运行后累积的气泡会盖满足迹格。
          issue #ofc-visual-parity：半径从"硬 16px 天花板"换成对数刻度——旧公式把整个尺寸
          区间拍平成挤在天花板附近的一小撮,看不出大小差；现在按 log(size/bubbleMinSize) 在
          [0, log(可见最大成交/bubbleMinSize)] 上插值到 [effMinRadius, effMaxRadius]。
          F1 修复：bubbleRadiusMax 曾是绝对像素上限（44px），而 barWidthDefault 只有 22px——
          同一根 bar 上 3 个气泡互相重叠、糊住底下的足迹/热力。真正该锚定的是"气泡比 bar 宽多少倍"
          而非绝对像素，所以这里把上限钳到 min(bubbleRadiusMax, barW * bubbleRadiusBarWidthFactor)；
          下限同样钳到不超过这个有效上限，退化情形（barW 很窄导致有效上限本身就低于 bubbleRadiusMin）
          两者一起收缩到同一个值，不会算出 min>max 的空区间。 */
    const effMaxRadius = Math.min(this.opts.bubbleRadiusMax, this.barW * this.opts.bubbleRadiusBarWidthFactor)
    const effMinRadius = Math.min(this.opts.bubbleRadiusMin, effMaxRadius)
    const visTimes = new Map(vis.map((b, i) => [b.time, i]))
    const printsByBar = new Map<number, BigPrint[]>()
    for (const p of this.prints) {
      if (!visTimes.has(p.barTime)) continue
      const arr = printsByBar.get(p.barTime)
      if (arr) arr.push(p)
      else printsByBar.set(p.barTime, [p])
    }
    const topByBar = new Map<number, BigPrint[]>()
    let maxVisibleSize = this.bubbleMinSize
    for (const [barTime, group] of printsByBar) {
      const top = group.sort((a, b) => b.size - a.size).slice(0, this.bubblesPerBar)
      topByBar.set(barTime, top)
      for (const p of top) if (p.size > maxVisibleSize) maxVisibleSize = p.size
    }
    // 退化情形（可见成交只有一笔,或全部等大）：log(max/min) 分母为 0,不除零,直接落中点半径
    const logSpan = Math.log(Math.max(maxVisibleSize, this.bubbleMinSize * (1 + 1e-9)) / this.bubbleMinSize)
    for (const [barTime, top] of topByBar) {
      const i = visTimes.get(barTime)!
      for (const p of top) {
        let r: number
        if (logSpan <= 0) {
          r = (effMinRadius + effMaxRadius) / 2
        } else {
          const num = Math.log(Math.max(p.size, this.bubbleMinSize) / this.bubbleMinSize)
          const frac = Math.min(1, Math.max(0, num / logSpan))
          r = effMinRadius + frac * (effMaxRadius - effMinRadius)
        }
        const cx = xAt(i) + this.barW / 2
        const cy = y(p.price)
        const color = p.side === 'buy' ? t.up : t.down
        ctx.beginPath()
        ctx.arc(cx, cy, r, 0, Math.PI * 2)
        ctx.fillStyle = withAlpha(color, this.opts.bubbleFillAlpha)
        ctx.fill()
        ctx.strokeStyle = withAlpha(color, this.opts.bubbleStrokeAlpha)
        ctx.lineWidth = 1
        ctx.stroke()
        if (r >= this.opts.bubbleLabelMinRadius) {
          ctx.fillStyle = t.text
          ctx.font = `${Math.max(8, Math.min(r * 0.62, 12))}px ui-monospace, monospace`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(fmtMagnitude(p.size), cx, cy)
        }
      }
    }
    ctx.textBaseline = 'alphabetic'

    /* 5) VWAP / 现价线 */
    if (this.vwap > lo && this.vwap < hi) {
      ctx.strokeStyle = withAlpha(t.text, 0.7)
      ctx.setLineDash([2, 3])
      line(ctx, 0, y(this.vwap), plotW, y(this.vwap))
      ctx.setLineDash([])
      // F5 修复：原先钉在右边(plotW-40)，恰好是最新气泡 + 现价 pill 扎堆的地方，三者常年互相
      // 覆盖；VWAP 线本身贯穿全图宽度，挪到左边缘同样能一眼看出是哪根线，且左边缘固定空闲。
      label(ctx, 'VWAP', 4, y(this.vwap) - 6, t.text)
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
        // 热力现在按时间桶存,不再按 bar 键——找落在该 bar 时间窗内、最新的那一列取值
        const heatCol = this.findColumnForBar(b)
        const heatLv = heatCol?.levels.get(snapped)
        // issue #ofc-visual-parity 1b：不再除以 samples——heatLv 存的已经是逐价位 max
        const liq = heatCol ? (heatLv?.bid ?? 0) + (heatLv?.ask ?? 0) : 0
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
