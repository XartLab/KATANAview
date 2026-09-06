// glyph-atlas.test.ts —— 字形图集的装箱、度量与对齐换算（CERE-354）。
//
// node 环境没有 canvas，用替身光栅器注入确定性的字形度量：
// 每个字符宽 advance = 6，墨迹盒 left=0 / right=5 / ascent=8 / descent=2。
// 断言的是装箱与换算逻辑本身，不是真实字体的位图——真实字形的像素等价由 CERE-373 负责。

import { describe, expect, it } from 'vitest'
import {
  ATLAS_WIDTH,
  GLYPH_CHARSET,
  GlyphAtlas,
  measureGlyphs,
  originOffset,
  parseFontPx,
  type GlyphRasterizer,
} from './glyph-atlas'

const ADVANCE = 6
const ASCENT = 8
const DESCENT = 2

type Draw = { ch: string; x: number; y: number }

function fakeRasterizer(): GlyphRasterizer & { draws: Draw[]; canvasHeight: number } {
  const draws: Draw[] = []
  const state = { canvasHeight: 0 }
  const ctx = {
    font: '',
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'alphabetic' as CanvasTextBaseline,
    fillStyle: '',
    measureText: () => ({
      width: ADVANCE,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: ADVANCE - 1,
      actualBoundingBoxAscent: ASCENT,
      actualBoundingBoxDescent: DESCENT,
    }),
    fillText: (ch: string, x: number, y: number) => {
      draws.push({ ch, x, y })
    },
  } as unknown as CanvasRenderingContext2D

  return {
    draws,
    get canvasHeight() {
      return state.canvasHeight
    },
    ensureCanvas(width, height) {
      expect(width).toBe(ATLAS_WIDTH)
      state.canvasHeight = Math.max(state.canvasHeight, height)
      return ctx
    },
    readPixels(width, height) {
      return new Uint8Array(width * height * 4)
    },
  }
}

describe('GlyphAtlas', () => {
  it('字符集覆盖可打印 ASCII 与破折号；集合外字符不被支持', () => {
    expect(GLYPH_CHARSET).toContain(' ')
    expect(GLYPH_CHARSET).toContain('0')
    expect(GLYPH_CHARSET).toContain('~')
    expect(GLYPH_CHARSET).toContain('—')
    expect(GlyphAtlas.supports('Bar 12 | Delta: +1.2K')).toBe(true)
    expect(GlyphAtlas.supports('—')).toBe(true)
    // 用户自填的绘图标注可能是中文，这类必须判为不支持，让调用方回落 Canvas2D
    expect(GlyphAtlas.supports('支撑')).toBe(false)
    expect(GlyphAtlas.supports('価格')).toBe(false)
  })

  it('首次 ensureFont 光栅化全部字形并给出前进宽度', () => {
    const r = fakeRasterizer()
    const atlas = new GlyphAtlas(r)
    const entry = atlas.ensureFont('11px "JetBrains Mono", monospace')
    expect(entry).not.toBeNull()
    expect(entry!.glyphs.size).toBe(GLYPH_CHARSET.length)
    expect(entry!.glyphs.get('0')!.advance).toBe(ADVANCE)
    expect(entry!.ascent).toBe(ASCENT)
    expect(entry!.descent).toBe(DESCENT)
    // 空格没有墨迹（left+right 与 ascent+descent 由替身统一给出，故这里所有字符都落墨）
    expect(r.draws.length).toBe(GLYPH_CHARSET.length)
  })

  it('同一字体重复 ensureFont 不重复光栅化，版本号不变', () => {
    const r = fakeRasterizer()
    const atlas = new GlyphAtlas(r)
    atlas.ensureFont('10px monospace')
    const v1 = atlas.version
    const drawn = r.draws.length
    atlas.ensureFont('10px monospace')
    expect(atlas.version).toBe(v1)
    expect(r.draws.length).toBe(drawn)
  })

  it('不同字体各自占用图集空间，版本号递增', () => {
    const r = fakeRasterizer()
    const atlas = new GlyphAtlas(r)
    const a = atlas.ensureFont('10px monospace')!
    const v1 = atlas.version
    const b = atlas.ensureFont('14px monospace')!
    expect(atlas.version).toBeGreaterThan(v1)
    // 两套字形不能落在同一块图集矩形上
    const ra = a.glyphs.get('0')!
    const rb = b.glyphs.get('0')!
    expect(`${ra.sx},${ra.sy}`).not.toBe(`${rb.sx},${rb.sy}`)
  })

  it('装箱不越出图集宽度，换行后 y 递增', () => {
    const r = fakeRasterizer()
    const atlas = new GlyphAtlas(r)
    // 多塞几种字体，逼出换行
    for (const px of [9, 10, 11, 12, 13, 14, 15, 16]) atlas.ensureFont(`${px}px monospace`)
    let maxY = 0
    for (const px of [9, 10, 11, 12, 13, 14, 15, 16]) {
      const e = atlas.ensureFont(`${px}px monospace`)!
      for (const g of e.glyphs.values()) {
        expect(g.sx).toBeGreaterThanOrEqual(0)
        expect(g.sx + g.sw).toBeLessThanOrEqual(ATLAS_WIDTH)
        maxY = Math.max(maxY, g.sy + g.sh)
      }
    }
    expect(maxY).toBeGreaterThan(0)
    expect(atlas.height).toBeGreaterThanOrEqual(maxY)
  })

  it('没有光栅化后端时 ensureFont 返回 null，调用方据此回落', () => {
    const dead: GlyphRasterizer = { ensureCanvas: () => null, readPixels: () => null }
    const atlas = new GlyphAtlas(dead)
    expect(atlas.ensureFont('10px monospace')).toBeNull()
    expect(atlas.readPixels()).toBeNull()
  })
})

describe('度量与对齐换算', () => {
  const r = fakeRasterizer()
  const atlas = new GlyphAtlas(r)
  const entry = atlas.ensureFont('10px monospace')!

  it('measureGlyphs 是各字符前进宽度之和', () => {
    expect(measureGlyphs(entry, '')).toBe(0)
    expect(measureGlyphs(entry, 'ABC')).toBe(3 * ADVANCE)
  })

  it('textAlign：left 不偏移，center 偏半宽，right/end 偏全宽', () => {
    const text = 'ABCD'
    const w = 4 * ADVANCE
    expect(originOffset(entry, text, 'left', 'alphabetic').ox).toBe(0)
    expect(originOffset(entry, text, 'center', 'alphabetic').ox).toBe(-w / 2)
    expect(originOffset(entry, text, 'right', 'alphabetic').ox).toBe(-w)
    expect(originOffset(entry, text, 'end', 'alphabetic').ox).toBe(-w)
  })

  it('textBaseline：alphabetic 为 0，top 下移 ascent，middle 下移半 ascent，bottom 上移 descent', () => {
    expect(originOffset(entry, 'A', 'left', 'alphabetic').oy).toBe(0)
    expect(originOffset(entry, 'A', 'left', 'top').oy).toBe(ASCENT)
    expect(originOffset(entry, 'A', 'left', 'middle').oy).toBe(ASCENT / 2)
    expect(originOffset(entry, 'A', 'left', 'bottom').oy).toBe(-DESCENT)
  })

  it('parseFontPx 认得整数与小数字号，解析不出来给 12', () => {
    expect(parseFontPx('11px "JetBrains Mono", monospace')).toBe(11)
    expect(parseFontPx('12.5px "JetBrains Mono", monospace')).toBe(12.5)
    expect(parseFontPx('bold 14px ui-monospace, monospace')).toBe(14)
    expect(parseFontPx('monospace')).toBe(12)
  })
})
