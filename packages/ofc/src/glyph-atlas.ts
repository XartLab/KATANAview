// glyph-atlas.ts —— 字形图集（CERE-354 / CERE-375 B1）。
//
// 为什么需要它：帧时间基准（docs/rendering/frame-timing.md）显示 GPU 路径每帧被打断 6 到 11 段，
// 其中 3 到 9 段是 fillText 造成的——文字走 Canvas2D，就必须先把已累积的 GPU 实例合成上屏，
// 否则文字会被后来的合成盖掉。每一次这样的终结都是一次 GPU 提交加一次整幅画布 drawImage。
// 把文字也变成 GPU 实例，这些段就不存在了。
//
// 为什么可以只做静态 ASCII：引擎自己画的文字全是 ASCII——足迹数字、DELTA/CVD/VOLUME、VWAP、
// HH:MM、`Bar N | Delta: …`、Yes/No，加一个破折号 —。唯一的中日韩是用户自填的绘图标注
// （OfcDrawing.label），那条路径继续回落 Canvas2D，不影响引擎自身的段数。
//
// 光栅化用 Canvas2D 完成：字形位图与度量都来自同一个 ctx.measureText / fillText，
// 与回退路径同源，避免 GPU 与 2D 两条路径对同一段文字算出不同宽度。

/** 图集覆盖的字符集：可打印 ASCII 加破折号。不在集合内的字符让调用方回落 Canvas2D。 */
export const GLYPH_CHARSET: readonly string[] = (() => {
  const chars: string[] = []
  for (let code = 0x20; code <= 0x7e; code += 1) chars.push(String.fromCharCode(code))
  chars.push('—') // — 足迹在缺 trades/dwell 数据时显示的破折号
  return chars
})()

const CHARSET_SET = new Set(GLYPH_CHARSET)

/** 图集宽度固定，高度按需增长。1024 足够放下十来种字号的 96 个字形。 */
export const ATLAS_WIDTH = 1024
const GLYPH_PADDING = 1

export type Glyph = {
  /** 位图在图集里的像素矩形 */
  readonly sx: number
  readonly sy: number
  readonly sw: number
  readonly sh: number
  /** 相对绘制原点（基线左端）的位图偏移 */
  readonly dx: number
  readonly dy: number
  /** 前进宽度，来自 ctx.measureText，与 Canvas2D 回退路径同源 */
  readonly advance: number
}

export type FontGlyphs = {
  readonly font: string
  readonly glyphs: ReadonlyMap<string, Glyph>
  /** 基线之上的最大高度，用于 textBaseline 换算 */
  readonly ascent: number
  /** 基线之下的最大深度 */
  readonly descent: number
}

/** 光栅化后端。抽出来是为了在没有 DOM 的测试环境里注入替身。 */
export type GlyphRasterizer = {
  /** 准备一块至少 width×height 的画布，返回其 2D 上下文；重复调用应复用同一块 */
  ensureCanvas(width: number, height: number): CanvasRenderingContext2D | null
  /** 取出整块图集的 RGBA 字节，长度为 width*height*4 */
  readPixels(width: number, height: number): Uint8Array | null
}

/** 浏览器实现：一块离屏 canvas。没有 document 时返回 null，调用方据此禁用 GPU 文字。 */
export function createDomRasterizer(): GlyphRasterizer | null {
  if (typeof document === 'undefined') return null
  let canvas: HTMLCanvasElement | null = null
  let ctx: CanvasRenderingContext2D | null = null
  return {
    ensureCanvas(width, height) {
      if (!canvas) {
        canvas = document.createElement('canvas')
        ctx = canvas.getContext('2d', { willReadFrequently: true })
      }
      if (!canvas || !ctx) return null
      if (canvas.width !== width || canvas.height < height) {
        // 变高要保留已有内容：先存旧像素，扩容后画回去
        const prev = canvas.height > 0 && canvas.width > 0 ? ctx.getImageData(0, 0, canvas.width, canvas.height) : null
        canvas.width = width
        canvas.height = height
        if (prev) ctx.putImageData(prev, 0, 0)
      }
      return ctx
    },
    readPixels(width, height) {
      if (!ctx) return null
      const data = ctx.getImageData(0, 0, width, height).data
      return new Uint8Array(data.buffer.slice(0))
    },
  }
}

/**
 * 按字体惰性光栅化字形，行式装箱（shelf packing）。
 * 图集内容变化时 `version` 自增，GPU 侧据此决定是否重新上传纹理。
 */
export class GlyphAtlas {
  private readonly fonts = new Map<string, FontGlyphs>()
  private readonly rasterizer: GlyphRasterizer
  private shelfX = 0
  private shelfY = 0
  private shelfHeight = 0
  private atlasHeight = 0
  private revision = 0

  constructor(rasterizer: GlyphRasterizer) {
    this.rasterizer = rasterizer
  }

  /** 图集内容版本；变化即需重新上传纹理 */
  get version(): number {
    return this.revision
  }

  get height(): number {
    return this.atlasHeight
  }

  /** 字符是否在图集覆盖范围内 */
  static supports(text: string): boolean {
    for (const ch of text) if (!CHARSET_SET.has(ch)) return false
    return true
  }

  /** 取出整块图集像素，供 GPU 上传 */
  readPixels(): Uint8Array | null {
    if (this.atlasHeight === 0) return null
    return this.rasterizer.readPixels(ATLAS_WIDTH, this.atlasHeight)
  }

  /**
   * 确保某个字体的全部字形已在图集里。返回 null 表示光栅化不可用
   * （没有 DOM、拿不到 2D 上下文），调用方应回落 Canvas2D。
   */
  ensureFont(font: string): FontGlyphs | null {
    const cached = this.fonts.get(font)
    if (cached) return cached

    // 先按最坏情况预留一行高度：字号解析不出来时给一个保守值
    const px = parseFontPx(font)
    const rowHeight = Math.ceil(px * 2) + GLYPH_PADDING * 2
    const ctx = this.rasterizer.ensureCanvas(ATLAS_WIDTH, Math.max(this.atlasHeight, this.shelfY + rowHeight))
    if (!ctx) return null

    ctx.font = font
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = '#ffffff'

    const glyphs = new Map<string, Glyph>()
    let ascent = 0
    let descent = 0

    for (const ch of GLYPH_CHARSET) {
      const m = ctx.measureText(ch)
      const advance = m.width
      const left = Math.ceil(m.actualBoundingBoxLeft ?? 0)
      const right = Math.ceil(m.actualBoundingBoxRight ?? advance)
      const up = Math.ceil(m.actualBoundingBoxAscent ?? px)
      const down = Math.ceil(m.actualBoundingBoxDescent ?? 0)
      ascent = Math.max(ascent, up)
      descent = Math.max(descent, down)

      const w = Math.max(1, left + right) + GLYPH_PADDING * 2
      const h = Math.max(1, up + down) + GLYPH_PADDING * 2

      if (this.shelfX + w > ATLAS_WIDTH) {
        this.shelfX = 0
        this.shelfY += this.shelfHeight
        this.shelfHeight = 0
      }
      const needHeight = this.shelfY + h
      if (needHeight > this.atlasHeight) {
        const grown = this.rasterizer.ensureCanvas(ATLAS_WIDTH, needHeight)
        if (!grown) return null
        this.atlasHeight = needHeight
        // 扩容会重置 ctx 状态（canvas.width/height 赋值即重置），重设字体
        grown.font = font
        grown.textAlign = 'left'
        grown.textBaseline = 'alphabetic'
        grown.fillStyle = '#ffffff'
      }

      const originX = this.shelfX + GLYPH_PADDING + left
      const originY = this.shelfY + GLYPH_PADDING + up
      // 空白字符（空格）不落墨，但仍要占据前进宽度
      if (right + left > 0 && up + down > 0) {
        const target = this.rasterizer.ensureCanvas(ATLAS_WIDTH, this.atlasHeight)
        if (!target) return null
        target.font = font
        target.textAlign = 'left'
        target.textBaseline = 'alphabetic'
        target.fillStyle = '#ffffff'
        target.fillText(ch, originX, originY)
      }

      glyphs.set(ch, {
        sx: this.shelfX + GLYPH_PADDING,
        sy: this.shelfY + GLYPH_PADDING,
        sw: Math.max(1, left + right),
        sh: Math.max(1, up + down),
        dx: -left,
        dy: -up,
        advance,
      })

      this.shelfX += w
      this.shelfHeight = Math.max(this.shelfHeight, h)
    }

    const entry: FontGlyphs = { font, glyphs, ascent, descent }
    this.fonts.set(font, entry)
    this.revision += 1
    return entry
  }
}

/** 从 CSS font 简写里取出像素字号；解析不出来时给 12 作为保守默认 */
export function parseFontPx(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font)
  return m ? Number.parseFloat(m[1]!) : 12
}

/** 一段文本在给定字体下的前进宽度总和 */
export function measureGlyphs(entry: FontGlyphs, text: string): number {
  let w = 0
  for (const ch of text) w += entry.glyphs.get(ch)?.advance ?? 0
  return w
}

/**
 * textAlign / textBaseline 到绘制原点偏移的换算。
 * Canvas2D 的默认基线是 alphabetic，其余几种按图集记录的 ascent/descent 折算。
 */
export function originOffset(
  entry: FontGlyphs,
  text: string,
  align: CanvasTextAlign,
  baseline: CanvasTextBaseline,
): { ox: number; oy: number } {
  const width = measureGlyphs(entry, text)
  let ox = 0
  if (align === 'center') ox = -width / 2
  else if (align === 'right' || align === 'end') ox = -width
  let oy = 0
  if (baseline === 'top' || baseline === 'hanging') oy = entry.ascent
  else if (baseline === 'middle') oy = entry.ascent / 2
  else if (baseline === 'bottom' || baseline === 'ideographic') oy = -entry.descent
  return { ox, oy }
}
