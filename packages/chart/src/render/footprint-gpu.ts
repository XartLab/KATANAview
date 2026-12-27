// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import type { MarkCell } from '../studies/types'
import type { FootprintGpu } from '../gpu/footprint-layer'
import { fontSize } from './canvas'
import { FLOATS, GLYPHS, buildChunk, type BuildConfig, type Chunk } from './footprint-instances'
import type { Frame } from './frame'

// 足迹的 GPU 画法的宿主（图表包决策记录 0016，#1944）：按需加载 GPU 层（three.js 动态引入，首屏不带）、管字形图集与实例窗口，
// 每帧只改视图 uniform 然后画一次、拷进主层。不可用（还没加载好、没有 WebGL2、上下文丢了、对数轴）时 draw 返回 null，
// 调用方照旧用 Canvas2D 画——这是运行时的回落，不是兼容层。
//
// 实例按柱建块（footprint-instances.ts），装进一个「窗口」：看得见的柱前后各留一屏。平移只要还在窗口里就不动实例；
// 走出窗口、行高档位变了（价格轴缩放跨档）、设置或颜色变了才重装，已建好的柱块按柱对象缓存，重装只建新的。
// 实时那根（每次更新是新的柱对象）在窗口末尾时只重写末尾那一段并上传这一段。

/** 图集里字号的下限（CSS 像素）：照 render/footprint.ts 的 max(8, …)。 */
const MIN_SIZE = 8
/** 数字的左右间距、右对齐的内缩（CSS 像素）：跟 render/footprint.ts 的 gap、right 一样。 */
const TEXT_GAP = 3
const TEXT_INSET = 4
/** 跨档位 LRU 保留的最近行高档数：来回缩放跨档直接命中缓存，免除 150-250 ms 全量重建。 */
const MAX_TIER_CACHE = 4
/** 窗口前后最多同步预构建的额外柱数（避免 2000 柱可视时一次同步建 6000 柱）。 */
const MAX_SYNC_PAD_BARS = 256

type Atlas = {
  key: string
  minSize: number
  levels: number
  advance: number[]
}

type TierCache = {
  base: number
  hasGlyphs: boolean
  chunks: Map<Bar, { key: string; chunk: Chunk }>
}

type Window = {
  from: number
  to: number
  bars: Bar[]
  key: string
  hasGlyphs: boolean
  cellsRef: ReadonlyMap<number, readonly MarkCell[]> | undefined
  cells: number
  glyphs: number
  tail: [number, number]
}

export type FootprintGpuStats = { backend: string; frames: number; builds: number; lastBuildMs: number }

declare global {
  // 调试与测试用：当前有没有走 GPU、建了几次实例窗口。
  var katanaFootprintGpu: FootprintGpuStats | undefined
  // 置 true 关掉足迹的 GPU 画法（开发时对比，测试里证明「GPU 不在就会失败」）。
  var katanaFootprintGpuOff: boolean | undefined
}

export class FootprintGpuHost {
  private state: 'idle' | 'loading' | 'ready' | 'failed' = 'idle'
  private gpu: FootprintGpu | null = null
  private atlas: Atlas | null = null
  private tiers = new Map<string, TierCache>()
  private chunks = new Map<Bar, { key: string; chunk: Chunk }>()
  private window: Window | null = null
  private base = 0
  private readonly stats: FootprintGpuStats = { backend: '', frames: 0, builds: 0, lastBuildMs: 0 }

  /** wake：GPU 层准备好了（或失败了），宿主该重画一帧。 */
  constructor(private readonly wake: () => void) {}

  /** 网页字体载完、画法参数全变：图集与实例都作废。 */
  reset() {
    this.atlas = null
    this.tiers.clear()
    this.chunks.clear()
    this.window = null
  }

  /** 图表拆掉时：释放 WebGL 上下文。之后还没回来的 import() 不再建渲染器。 */
  dispose() {
    this.state = 'failed'
    this.gpu?.dispose()
    this.gpu = null
    this.reset()
  }

  private load() {
    this.state = 'loading'
    import('../gpu/footprint-layer').then(
      ({ FootprintGpu }) => {
        if (this.state === 'failed') return
        const fail = () => {
          this.state = 'failed'
          this.wake()
        }
        try {
          this.gpu = new FootprintGpu(() => {
            if (this.state === 'failed') return
            this.state = 'ready'
            this.stats.backend = this.gpu?.backend ?? ''
            globalThis.katanaFootprintGpu = this.stats
            this.wake()
          }, fail)
        } catch {
          fail()
        }
      },
      () => {
        this.state = 'failed'
      },
    )
  }

  /**
   * 画足迹的格子与数字。画上了返回没有价位明细的柱的序号（由调用方画成蜡烛），没画（还没好、不可用、关了）返回 null。
   * ctx 的变换是「面板左上角」：GPU 画布拷到它在设备像素里的原点。
   */
  draw(
    ctx: CanvasRenderingContext2D,
    frame: Frame,
    extent: { from: number; to: number },
    shape: { width: number; group: number; tick: number; text: boolean; rowPx: number },
    cells: ReadonlyMap<number, readonly MarkCell[]> | undefined,
    reference: number,
  ): number[] | null {
    if (globalThis.katanaFootprintGpuOff || this.state === 'failed') return null
    if (this.state === 'idle') this.load()
    if (this.state !== 'ready' || !this.gpu || this.gpu.lost) {
      if (this.gpu?.lost) this.state = 'failed'
      return null
    }
    if (typeof ctx.getTransform !== 'function') return null
    const { dpr } = frame.layout
    const atlas = this.atlasFor(frame, dpr)
    const config: BuildConfig = {
      tick: shape.tick,
      group: shape.group,
      base: this.base,
      inverted: frame.price.yOf(reference) - frame.price.yOf(reference + 1) < 0,
      text: shape.text,
      advance: atlas.advance,
    }
    // 结构缓存键不包含 shape.text：缩小隐藏文字时直接切换 glyphMesh.visible，不销毁已建好的格子实例。
    const fpOpt = frame.options.footprint
    const cOpt = frame.options.colors
    const key = [
      shape.group,
      shape.tick,
      config.inverted ? 1 : 0,
      dpr,
      atlas.key,
      fpOpt.mode,
      fpOpt.content,
      fpOpt.borders ? 1 : 0,
      fpOpt.poc ? 1 : 0,
      fpOpt.valueArea ?? '',
      fpOpt.imbalance?.ratio ?? '',
      fpOpt.imbalance?.minVolume ?? '',
      fpOpt.imbalance?.bold ? 1 : 0,
      fpOpt.additional ? `${fpOpt.additional.mode}:${fpOpt.additional.content}` : '',
      cOpt.up,
      cOpt.down,
      cOpt.text,
      cOpt.textMuted,
      cOpt.line,
    ].join('|')
    const started = performance.now()
    let built = false
    let win = this.window
    // 仅当新窗口需要显示文字、且当前档位缓存此前是在无文字状态构建时才升级该档位缓存。
    const needGlyphUpgrade = Boolean(win && win.key === key && shape.text && !win.hasGlyphs)
    if (!win || win.key !== key || needGlyphUpgrade) {
      let tier = this.tiers.get(key)
      if (tier && (!shape.text || tier.hasGlyphs)) {
        // 命中历史档位 LRU 缓存：刷新位置并沿用该档位的 base，避免跨档来回缩放重算全部柱块。
        this.tiers.delete(key)
        this.tiers.set(key, tier)
        this.base = tier.base
        config.base = tier.base
        this.chunks = tier.chunks
      } else {
        this.base = reference
        config.base = reference
        tier = { base: reference, hasGlyphs: shape.text, chunks: new Map() }
        this.tiers.set(key, tier)
        while (this.tiers.size > MAX_TIER_CACHE) {
          const oldest = this.tiers.keys().next().value
          if (oldest !== undefined) this.tiers.delete(oldest)
        }
        this.chunks = tier.chunks
      }
      win = null
    }
    const last = frame.bars.length - 1
    // 仅当 marks.cells 引用变更（且非空）或从有变无时触发重装，避免静态标记下每帧全窗重算。
    const markedChanged = cells !== win?.cellsRef && ((cells !== undefined && cells.size > 0) || (win?.cellsRef !== undefined && win.cellsRef.size > 0))
    if (win && (markedChanged || extent.from < win.from || extent.to > win.to || !this.sameBars(win, frame.bars))) {
      // 只有末尾那根换了（实时）：重写末尾；别的情况整窗重装。
      if (
        !markedChanged &&
        extent.from >= win.from &&
        extent.to <= win.to &&
        win.to === last &&
        this.onlyLastChanged(win, frame.bars)
      ) {
        this.rewriteTail(frame, win, config, cells, key)
        built = true
      } else win = null
    }
    if (!win) {
      win = this.assemble(frame, extent, config, cells, key)
      built = true
    }
    this.gpu.layer.setTextVisible(shape.text)
    if (built) {
      this.stats.builds++
      this.stats.lastBuildMs = performance.now() - started
    }
    const transform = ctx.getTransform()
    const view = {
      width: Math.round(frame.layout.paneWidth * dpr),
      height: Math.round(frame.layout.paneHeight * dpr),
      dpr,
      x0: frame.time.xOf(win.from),
      spacing: frame.time.barSpacing,
      barWidth: shape.width,
      y0: frame.price.yOf(this.base),
      dy: frame.price.yOf(this.base + 1) - frame.price.yOf(this.base),
      scale: (frame.price.yOf(reference) - frame.price.yOf(reference + 1)) * dpr,
      line: Math.max(1, Math.round(dpr)),
      glyphRow: this.level(atlas, shape.rowPx, frame),
      glyphSize: this.size(shape.rowPx, frame) * dpr,
      glyphGap: Math.round(TEXT_GAP * dpr),
      glyphInset: Math.round(TEXT_INSET * dpr),
    }
    if (view.width <= 0 || view.height <= 0) return []
    if (!this.gpu.draw(ctx, view, { x: transform.e, y: transform.f })) return null
    this.stats.frames++
    const plain: number[] = []
    for (let index = extent.from; index <= extent.to; index++) {
      const entry = this.chunks.get(frame.bars[index])
      if (entry?.chunk.plain) plain.push(index)
    }
    return plain
  }

  private size(rowPx: number, frame: Frame) {
    return Math.min(fontSize(frame.options.font), Math.max(MIN_SIZE, Math.floor(rowPx * 0.75)))
  }

  private level(atlas: Atlas, rowPx: number, frame: Frame) {
    return Math.min(atlas.levels - 1, Math.max(0, this.size(rowPx, frame) - atlas.minSize))
  }

  /** 字形图集：字体、像素比、字号上限变了才重画（每个字号一行，常规与加粗各一半）。 */
  private atlasFor(frame: Frame, dpr: number): Atlas {
    const family = frame.options.font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')
    const maxSize = Math.max(MIN_SIZE, Math.ceil(fontSize(frame.options.font)))
    const minSize = Math.min(MIN_SIZE, maxSize)
    const key = `${family}|${dpr}|${maxSize}`
    if (this.atlas?.key === key) return this.atlas
    const levels = maxSize - minSize + 1
    const probe = document.createElement('canvas').getContext('2d')!
    probe.font = `${maxSize * dpr}px ${family}`
    const advance = GLYPHS.split('').map((char) => probe.measureText(char).width)
    const pad = 2
    const cellWidth = Math.ceil(Math.max(...advance)) + pad * 2
    const cellHeight = Math.ceil(maxSize * dpr * 1.4) + 2
    const canvas = document.createElement('canvas')
    canvas.width = cellWidth * GLYPHS.length
    canvas.height = cellHeight * levels * 2
    const g = canvas.getContext('2d')!
    g.fillStyle = '#fff'
    g.textBaseline = 'middle'
    g.textAlign = 'left'
    for (let weight = 0; weight < 2; weight++)
      for (let level = 0; level < levels; level++) {
        g.font = `${weight ? '600 ' : ''}${(minSize + level) * dpr}px ${family}`
        const y = (weight * levels + level) * cellHeight + cellHeight / 2
        for (let at = 0; at < GLYPHS.length; at++) g.fillText(GLYPHS[at], at * cellWidth + pad, y)
      }
    this.gpu!.layer.setAtlas({ canvas, cellWidth, cellHeight, pad, rows: levels * 2 })
    // 步进量自最大字号，其余字号按比例缩（跟图集里每格的字同一套字体与大小）。
    this.atlas = { key, minSize, levels, advance: advance.map((width) => width / (maxSize * dpr)) }
    // 图集换了，带字的实例（步进）作废。
    this.tiers.clear()
    this.chunks.clear()
    this.window = null
    return this.atlas
  }

  private chunkOf(frame: Frame, bar: Bar, config: BuildConfig, selected: readonly MarkCell[] | undefined, key: string) {
    const tag = selected?.length ? `${key}|${JSON.stringify(selected)}` : key
    const hit = this.chunks.get(bar)
    if (hit && hit.key === tag) return hit.chunk
    const chunk = buildChunk(frame, bar, config, selected)
    this.chunks.set(bar, { key: tag, chunk })
    return chunk
  }

  private sameBars(win: Window, bars: readonly Bar[]) {
    for (let at = 0; at < win.bars.length; at++) if (bars[win.from + at] !== win.bars[at]) return false
    return true
  }

  private onlyLastChanged(win: Window, bars: readonly Bar[]) {
    const length = win.bars.length
    for (let at = 0; at < length - 1; at++) if (bars[win.from + at] !== win.bars[at]) return false
    return true
  }

  /** 把窗口里的柱块装进实例缓冲。 */
  private assemble(
    frame: Frame,
    extent: { from: number; to: number },
    config: BuildConfig,
    cells: ReadonlyMap<number, readonly MarkCell[]> | undefined,
    key: string,
  ): Window {
    const span = Math.max(extent.to - extent.from + 1, 16)
    const pad = Math.min(span, MAX_SYNC_PAD_BARS)
    const from = Math.max(0, extent.from - pad)
    const to = Math.min(frame.bars.length - 1, extent.to + pad)
    const list: Chunk[] = []
    const keep = new Map<Bar, { key: string; chunk: Chunk }>()
    let cellCount = 0
    let glyphCount = 0
    for (let index = from; index <= to; index++) {
      const bar = frame.bars[index]
      const chunk = this.chunkOf(frame, bar, config, cells?.get(index), key)
      keep.set(bar, this.chunks.get(bar)!)
      list.push(chunk)
      cellCount += chunk.cells.length / FLOATS
      glyphCount += chunk.glyphs.length / FLOATS
    }
    this.chunks = keep
    const activeTier = this.tiers.get(key)
    if (activeTier) {
      activeTier.chunks = keep
      activeTier.hasGlyphs = activeTier.hasGlyphs || config.text
    }
    const { layer } = this.gpu!
    const cellBuffer = layer.reserveCells(cellCount)
    const glyphBuffer = layer.reserveGlyphs(glyphCount)
    let cellAt = 0
    let glyphAt = 0
    let tail: [number, number] = [0, 0]
    list.forEach((chunk, at) => {
      if (at === list.length - 1) tail = [cellAt, glyphAt]
      cellAt = this.place(chunk.cells, cellBuffer, cellAt, at)
      glyphAt = this.place(chunk.glyphs, glyphBuffer, glyphAt, at)
    })
    layer.commitCells(cellAt, 0)
    layer.commitGlyphs(glyphAt, 0)
    this.window = {
      from,
      to,
      bars: frame.bars.slice(from, to + 1),
      key,
      hasGlyphs: activeTier?.hasGlyphs ?? config.text,
      cellsRef: cells,
      cells: cellAt,
      glyphs: glyphAt,
      tail,
    }
    return this.window
  }

  /** 把一块实例拷进缓冲 at 个实例处，序号槽填窗口内的序号；返回下一块的位置。 */
  private place(source: Float32Array, buffer: Float32Array, at: number, barIndex: number) {
    buffer.set(source, at * FLOATS)
    const count = source.length / FLOATS
    for (let item = 0; item < count; item++) buffer[(at + item) * FLOATS] = barIndex
    return at + count
  }

  /** 实时那根（窗口最后一根）换了：只重写末尾那一段并上传。 */
  private rewriteTail(
    frame: Frame,
    win: Window,
    config: BuildConfig,
    cells: ReadonlyMap<number, readonly MarkCell[]> | undefined,
    key: string,
  ) {
    const index = win.to
    const bar = frame.bars[index]
    this.chunks.delete(win.bars[win.bars.length - 1])
    const chunk = this.chunkOf(frame, bar, config, cells?.get(index), key)
    const { layer } = this.gpu!
    const cellBuffer = layer.reserveCells(win.tail[0] + chunk.cells.length / FLOATS)
    const glyphBuffer = layer.reserveGlyphs(win.tail[1] + chunk.glyphs.length / FLOATS)
    const slot = win.bars.length - 1
    const cellEnd = this.place(chunk.cells, cellBuffer, win.tail[0], slot)
    const glyphEnd = this.place(chunk.glyphs, glyphBuffer, win.tail[1], slot)
    layer.commitCells(cellEnd, win.tail[0])
    layer.commitGlyphs(glyphEnd, win.tail[1])
    win.bars[win.bars.length - 1] = bar
    win.cells = cellEnd
    win.glyphs = glyphEnd
  }
}
