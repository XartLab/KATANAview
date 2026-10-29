// SPDX-License-Identifier: LicenseRef-KoiPond-Attribution
// 上游路径：src/app/components/koi-pond/painter.ts（只留 fillText 一路），取自 2233admin/portfolio@3d8c838（基底是 Dao-Ho/Design-Portfolio）；本地改动见 README.md。
const KIND_GLYPH = 0
const KIND_TILE = 1
const CHARS: string[] = Array.from({ length: 256 }, (_, c) => String.fromCharCode(c))
const rgbCss = (rgb: number) => `rgb(${rgb >>> 16},${(rgb >>> 8) & 255},${rgb & 255})`

/**
 * Records a frame's cell draws in painting order (tiles, then glyphs) and replays them in one pass with plain
 * `fillText`. Cells are addressed by index into a `cols`-wide grid.
 */
export class CellPainter {
  private font = ''
  private cw = 8
  private ch = 12
  private cols = 1
  private dpr = 1
  private styles = new Map<number, string>()

  private kind = new Uint8Array(0)
  private cell = new Int32Array(0)
  private offset = new Uint8Array(0)
  private code = new Uint16Array(0)
  private rgb = new Int32Array(0)
  private alpha = new Float32Array(0)
  private count = 0

  configure(cw: number, ch: number, cols: number, dpr: number, font: string) {
    this.cw = cw
    this.ch = ch
    this.cols = cols
    this.dpr = dpr
    this.font = font
  }

  begin() {
    this.count = 0
  }

  private next() {
    const n = this.count++
    if (n >= this.alpha.length) {
      const size = Math.max(4096, this.alpha.length * 2)
      const grow = <T extends Uint8Array | Uint16Array | Int32Array | Float32Array>(a: T): T => {
        const b = new (a.constructor as new (n: number) => T)(size)
        b.set(a)
        return b
      }
      this.kind = grow(this.kind)
      this.cell = grow(this.cell)
      this.offset = grow(this.offset)
      this.code = grow(this.code)
      this.rgb = grow(this.rgb)
      this.alpha = grow(this.alpha)
    }
    return n
  }

  /** A glyph centred in cell `i`, `offset` CSS px below its middle. */
  glyph(i: number, code: number, rgb: number, alpha: number, offset: number) {
    const n = this.next()
    this.kind[n] = KIND_GLYPH
    this.cell[n] = i
    this.offset[n] = offset
    this.code[n] = code
    this.rgb[n] = rgb
    this.alpha[n] = alpha
  }

  /** A tile filling cell `i`, less its top and left gridline. */
  tile(i: number, rgb: number, alpha: number) {
    const n = this.next()
    this.kind[n] = KIND_TILE
    this.cell[n] = i
    this.rgb[n] = rgb
    this.alpha[n] = alpha
  }

  private style(rgb: number) {
    let s = this.styles.get(rgb)
    if (!s) {
      s = rgbCss(rgb)
      this.styles.set(rgb, s)
    }
    return s
  }

  /**
   * Replay the recorded draws in recorded order, skipping redundant alpha and fill changes; `clear: false` paints
   * over what is already on the canvas.
   */
  flush(ctx: CanvasRenderingContext2D, clear = true) {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    if (clear) ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    const { kind, cell, offset, code, rgb, alpha, count, cols, cw, ch, dpr } = this
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.font = this.font
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    let a = -1
    let fill = -1
    for (let n = 0; n < count; n++) {
      if (alpha[n] !== a) {
        a = alpha[n]
        ctx.globalAlpha = a
      }
      if (rgb[n] !== fill) {
        fill = rgb[n]
        ctx.fillStyle = this.style(fill)
      }
      const i = cell[n]
      const x = (i % cols) * cw
      const y = ((i / cols) | 0) * ch
      if (kind[n] === KIND_GLYPH)
        ctx.fillText(code[n] < 256 ? CHARS[code[n]] : String.fromCharCode(code[n]), x + cw / 2, y + ch / 2 + offset[n])
      else ctx.fillRect(x + 1, y + 1, cw - 1, ch - 1)
    }
    ctx.globalAlpha = 1
  }
}
