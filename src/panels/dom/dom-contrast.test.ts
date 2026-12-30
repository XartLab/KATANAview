// SPDX-License-Identifier: AGPL-3.0-only
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AA, blend, contrast, parseColor, type Rgb } from '../kit/paint/legible-ink'
import { DOM_COLUMN_IDS, drawDom, layoutDomColumns, readPalette, type DomPalette } from './dom-draw'
import { domSpec } from './spec'
import type { DomRow } from '../kit/market/dom-model'

// 市场深度画布上的数字对比度 ≥ 4.5:1（#473，来自 #470 的 P-02：黄条上 1.56:1、绿条上 3.21:1）。
// 用 @katana-ui/tokens 的 tokens.json 里三个主题的真颜色、两种色阶（KATANA 与 Ocean 的紫 → 黄），把一整列从空到满的色条都画一遍，
// 对每段数字取它实际压着的底色（条里的像素按叠好的颜色，条外的按画布底色）逐个量。

type Token = { name: string; value: Record<string, string> }
const tokensRaw = readFileSync(createRequire(import.meta.url).resolve('@katana-ui/tokens/tokens.json'), 'utf8')
const tokens = (JSON.parse(tokensRaw) as { color: { tokens: Token[] } }).color.tokens
const value = (name: string, theme: string): string => {
  const raw = tokens.find((token) => token.name === name)!.value[theme]!
  const ref = /^\{(.+)\}$/.exec(raw)
  return ref ? value(ref[1]!, theme) : raw
}

function paletteOf(theme: string, kind: 'katana' | 'ocean'): DomPalette {
  const get = (name: string) => value(name, theme)
  const base = {
    text: get('ink-100'),
    price: get('ink-200'),
    muted: get('ink-300'),
    background: get('bg-100'),
    bestLine: get('ink-200'),
  }
  if (kind === 'ocean') {
    const ramp = ['100', '200', '300', '400', '500'].map((step) => get(`dom-ocean-${step}`))
    return { ...base, buys: get('pnl-up'), sells: get('pnl-down'), bidRamp: ramp, askRamp: ramp, barAlpha: 0.8 }
  }
  return {
    ...base,
    buys: get('bid'),
    sells: get('ask'),
    bidRamp: [get('bid-100'), get('bid-200'), get('bid')],
    askRamp: [get('ask-100'), get('ask-200'), get('ask')],
    barAlpha: 1,
  }
}

type Rect = { x: number; y: number; w: number; h: number; fill: string; alpha: number }
type Text = { text: string; x: number; y: number; align: string; fill: string; halo: string | null }

/** 记下画了什么的假画布；每个字 7 像素宽，描边（strokeText）记成这段字的光晕色。 */
function recorder() {
  const rects: Rect[] = []
  const texts: Text[] = []
  const halos = new Map<string, string>()
  const g = {
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    lineWidth: 1,
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    clearRect() {},
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ x, y, w, h, fill: String(this.fillStyle), alpha: this.globalAlpha })
    },
    measureText: (text: string) => ({ width: text.length * 7 }),
    strokeText(text: string, x: number, y: number) {
      halos.set(`${text}@${x},${y}`, String(this.strokeStyle))
    },
    fillText(text: string, x: number, y: number) {
      texts.push({
        text,
        x,
        y,
        align: this.textAlign,
        fill: String(this.fillStyle),
        halo: halos.get(`${text}@${x},${y}`) ?? null,
      })
    },
  }
  return { g: g as unknown as CanvasRenderingContext2D, rects, texts }
}

/** 一个色块叠在底上之后的颜色（rgba() 里写的不透明度和 globalAlpha 相乘）。 */
function composite(rect: Rect, below: Rgb): Rgb {
  const rgba = /rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/.exec(rect.fill)
  return blend(parseColor(rect.fill)!, (rgba ? Number(rgba[1]) : 1) * rect.alpha, below)
}

const row = (index: number, patch: Partial<DomRow>): DomRow => ({
  index,
  price: index,
  bid: null,
  ask: null,
  buys: null,
  sells: null,
  volume: null,
  delta: null,
  last: null,
  change: null,
  combined: null,
  inside: null,
  above: null,
  below: null,
  best: false,
  bidLevel: patch.bid ?? null,
  askLevel: patch.ask ?? null,
  ...patch,
})

const columns = layoutDomColumns(
  DOM_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })),
  600,
)

describe('市场深度画布上的数字对比度 ≥ 4.5:1（#473）', () => {
  for (const theme of ['console', 'paper', 'graphite']) {
    for (const kind of ['katana', 'ocean'] as const) {
      it(`${theme} · ${kind}：挂单量从小到大、主动买卖从小到大，每段数字对着它压着的底色都够`, () => {
        const palette = paletteOf(theme, kind)
        const bg = parseColor(palette.background)!
        // 每个量级一行：从空到满，条一路从短长到整列，色一路从色阶底端走到顶端。
        const fractions = Array.from({ length: 41 }, (_, i) => i / 40)
        const rows = fractions.map((fraction, index) =>
          row(index, {
            bid: Math.max(fraction, 0.01) * 1000,
            ask: Math.max(1 - fraction, 0.01) * 1000,
            buys: Math.max(fraction, 0.01) * 50,
            sells: Math.max(1 - fraction, 0.01) * 50,
            delta: fraction - 0.5,
          }),
        )
        // 加两行没数的，量「-」。
        rows.push(row(41, {}), row(42, { best: true }))
        const { g, rects, texts } = recorder()
        drawDom(g, rows, columns, {
          width: 600,
          height: rows.length * 20,
          rowHeight: 20,
          palette,
          sensitivity: 50,
          decimals: 0,
          font: '12px sans-serif',
        })
        const bad: string[] = []
        let measured = 0
        for (const item of texts) {
          // 价格列不压条；只量压在色条列里的数字和「-」。
          const column = columns.find((c) => item.x >= c.x && item.x <= c.x + c.width)!
          if (column.id === 'price') continue
          const ink = parseColor(item.fill)!
          const width = item.text.length * 7
          const start = item.align === 'right' ? item.x - width : item.align === 'center' ? item.x - width / 2 : item.x
          const bars = rects.filter(
            (rect) =>
              rect.y <= item.y &&
              item.y <= rect.y + rect.h &&
              rect.x >= column.x - 0.01 &&
              rect.x < column.x + column.width,
          )
          measured += 1
          // 沿着这段字取点：条里的点按叠好的颜色，条外的按画布底色。
          // 取点往里缩半个像素：条的边正好贴着字的边时，字没有压在条上。
          for (const at of [start + 0.5, start + width / 2, start + width - 0.5]) {
            const bar = bars.find((rect) => at >= rect.x && at <= rect.x + rect.w)
            const behind = bar ? composite(bar, bg) : bg
            // 字被描了光晕：光晕那一圈是字的边，对着它的对比度才是字清不清楚（光晕色另量对字的对比度）。
            const ratio = contrast(ink, behind)
            if (ratio < AA && !(item.halo && contrast(ink, parseColor(item.halo)!) >= AA))
              bad.push(`${ratio.toFixed(2)}:1「${item.text}」在 x=${at.toFixed(0)} 字色 ${item.fill}`)
          }
          if (item.halo && contrast(ink, parseColor(item.halo)!) < AA) bad.push(`光晕对不上字：「${item.text}」`)
        }
        expect(measured).toBeGreaterThan(100)
        expect(bad).toEqual([])
      })
    }
  }
})

// 预设里底色写死、字色跟主题，浅色主题下就是深字落在深底上；价格列是点价下单的地方。
describe('预设的配色：价格在每个主题下都看得清', () => {
  afterEach(() => vi.unstubAllGlobals())
  for (const theme of ['console', 'paper', 'graphite', 'midnight', 'dim', 'contrast', 'crimson']) {
    for (const preset of domSpec.presets ?? []) {
      it(`${theme} · ${preset.name}`, () => {
        const known = new Set(tokens.map((token) => token.name))
        vi.stubGlobal('getComputedStyle', () => ({
          colorScheme: theme === 'paper' ? 'light' : 'dark',
          getPropertyValue: (name: string) => {
            const token = name === '--kc-surface' ? 'bg-100' : name.slice(2)
            return known.has(token) ? value(token, theme) : ''
          },
        }))
        const { theme: ramp, ...settings } = preset.settings
        const palette = readPalette({} as Element, String(ramp ?? 'ocean'), settings)
        const { g, rects, texts } = recorder()
        const rows = [row(101, { ask: 40 }), row(100, { bid: 60, best: true }), row(99, { bid: 30 })]
        drawDom(g, rows, columns, {
          width: 600,
          height: 60,
          rowHeight: 20,
          palette,
          sensitivity: 50,
          decimals: 0,
          font: '12px sans-serif',
          ...(settings.pressureLine ? { pressureShare: 0.6 } : {}),
        })
        const price = columns.find((column) => column.id === 'price')!
        const prices = texts.filter((item) => item.x >= price.x && item.x <= price.x + price.width)
        expect(prices.length).toBeGreaterThanOrEqual(3)
        for (const item of prices) {
          const behind = rects
            .filter((r) => item.x >= r.x && item.x <= r.x + r.w && item.y >= r.y && item.y <= r.y + r.h)
            .reduce((below, rect) => composite(rect, below), parseColor(palette.background)!)
          expect(contrast(parseColor(item.fill)!, behind), item.text).toBeGreaterThanOrEqual(AA)
        }
        expect(contrast(parseColor(palette.muted)!, parseColor(palette.background)!), '表头').toBeGreaterThanOrEqual(AA)
      })
    }
  }
})
