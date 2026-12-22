// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { displayZone, setDisplayZone } from '../../time/current'
import { BUCKETS, type DeltaRow } from './book-delta-model'
import {
  CHART_HEIGHT,
  HEAD_HEIGHT,
  PRICE_WIDTH,
  ROW_HEIGHT,
  drawBookDelta,
  hitLadder,
  layoutLadder,
  type BookDeltaDrawOptions,
  type BookDeltaPalette,
} from './book-delta-draw'

function recorder() {
  const rects: { x: number; y: number; w: number; h: number; fill: string; alpha: number }[] = []
  const texts: { text: string; x: number; y: number; align: string; fill: string; font: string }[] = []
  let paths = 0
  const g = {
    fillStyle: '',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    clearRect() {},
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ x, y, w, h, fill: String(this.fillStyle), alpha: this.globalAlpha })
    },
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y, align: this.textAlign, fill: String(this.fillStyle), font: this.font })
    },
    measureText(text: string) {
      return { width: text.length * 7 }
    },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    roundRect() {},
    fill() {
      paths += 1
    },
  }
  return { g: g as unknown as CanvasRenderingContext2D, rects, texts, paths: () => paths }
}

const palette: BookDeltaPalette = {
  text: '#fff',
  price: '#ccc',
  muted: '#888',
  faint: '#444',
  edge: '#555',
  row: '#222',
  head: '#111',
  up: '#0f0',
  down: '#f00',
  contrast: '#000',
}
const row = (index: number, value: number | null, best = false, known = true): DeltaRow => ({
  index,
  price: index * 10,
  value,
  known,
  best,
})
const WIDTH = 472
const AXIS = PRICE_WIDTH + (WIDTH - PRICE_WIDTH) / 2
const HALF = (WIDTH - PRICE_WIDTH) / 2
const base: BookDeltaDrawOptions = {
  width: WIDTH,
  height: 300,
  palette,
  font: '12px sans-serif',
  decimals: 0,
  lastDecimals: 1,
  units: 'base',
  nowLabel: '现在',
  last: null,
  hover: null,
  selected: null,
  chart: null,
}

describe('订单簿 Delta 的画法', () => {
  const rows = [row(103, 10), row(102, -5), row(101, null, true), row(100, 2.5)]

  it('增减从中线向两侧延伸，数字各自居中，有亮边且按量分级', () => {
    const { g, rects, texts } = recorder()
    drawBookDelta(g, layoutLadder(rows, null, 300), base)
    const bar = (fill: string, y: number) => rects.find((rect) => rect.fill === fill && rect.y === y + 1)!
    const first = HEAD_HEIGHT
    expect(bar('#0f0', first)).toMatchObject({ x: AXIS - HALF * 0.6, w: HALF * 0.6, alpha: 0.3 })
    expect(bar('#f00', first + ROW_HEIGHT)).toMatchObject({ x: AXIS, w: HALF * 0.3 })
    expect(bar('#f00', first + ROW_HEIGHT).alpha).toBeCloseTo(0.2125)
    expect(bar('#0f0', first + 3 * ROW_HEIGHT).w).toBeCloseTo(HALF * 0.15)
    expect(texts.find((text) => text.text === '+10.00')).toMatchObject({
      x: AXIS - HALF / 2,
      align: 'center',
      fill: '#0f0',
    })
    expect(texts.find((text) => text.text === '-5.00')).toMatchObject({
      x: AXIS + HALF / 2,
      align: 'center',
      fill: '#f00',
    })
    expect(rects.some((r) => r.x === AXIS - HALF * 0.6 && r.fill === '#0f0' && r.w === 2 && r.alpha === 1)).toBe(true)
    // 没变的那一行只写价格。
    expect(
      rects.some((rect) => rect.y === first + 2 * ROW_HEIGHT + 1 && (rect.fill === '#0f0' || rect.fill === '#f00')),
    ).toBe(false)
  })

  it('窄栏上超长报价给整本统计留出位置，五分钟直方图刻度显示到秒且互不挤压', () => {
    const { g, texts } = recorder()
    const starts = Array.from({ length: BUCKETS }, (_, i) => Date.UTC(2026, 9, 8, 1, 0, i * 25))
    drawBookDelta(g, layoutLadder(rows, 102, 400), {
      ...base,
      width: 232,
      height: 400,
      last: { price: 0.00000142, direction: 1, flash: false },
      lastDecimals: 8,
      totals: { added: 18500000, removed: 13200000 },
      chart: { starts, values: Array<number>(BUCKETS).fill(1) },
    })
    const last = texts.find((t) => t.text === '0.00000142')!
    expect(last.x + g.measureText(last.text).width / 2 + 18).toBeLessThan(232 - 8 - g.measureText('+18.50M').width)
    const labels = texts.filter((t) => t.font === '10px sans-serif')
    expect(labels.length).toBeLessThan(BUCKETS)
    expect(labels[0].text).toMatch(/^\d\d:\d\d:\d\d$/)
    expect(labels.at(-1)?.text).toBe('现在')
  })

  it('买一那一行加粗、铺底色、上下各一条线；指针下的行铺底色', () => {
    const { g, rects, texts } = recorder()
    const y = HEAD_HEIGHT + 2 * ROW_HEIGHT
    drawBookDelta(g, layoutLadder(rows, null, 300), { ...base, hover: { x: 10, y: HEAD_HEIGHT + 5 } })
    expect(texts.find((text) => text.text === '1010')).toMatchObject({ fill: '#fff', font: '600 12px sans-serif' })
    expect(texts.find((text) => text.text === '1030')).toMatchObject({ fill: '#ccc', font: '12px sans-serif' })
    expect(rects.filter((rect) => rect.fill === '#555').map((rect) => rect.y)).toEqual([y, y + ROW_HEIGHT - 1])
    expect(rects.filter((rect) => rect.fill === '#222').map((rect) => rect.y)).toEqual([HEAD_HEIGHT, y])
  })

  it('不知道变没变的价位（时段起点那本没覆盖到），价格写淡', () => {
    const { g, texts } = recorder()
    drawBookDelta(g, layoutLadder([row(103, null, false, false), row(102, null)], null, 300), base)
    expect(texts.find((text) => text.text === '1030')?.fill).toBe('#444')
    expect(texts.find((text) => text.text === '1020')?.fill).toBe('#ccc')
  })

  it('最新价和三角指示方向，靠右两行显示整本新增减少；价格一变才闪底色', () => {
    const plain = recorder()
    drawBookDelta(plain.g, layoutLadder(rows, null, 300), {
      ...base,
      last: { price: 60012.34, direction: 1, flash: false },
      totals: { added: 7280, removed: 7420 },
    })
    expect(plain.texts.find((text) => text.text === '60012.3')).toMatchObject({
      x: WIDTH / 2,
      y: HEAD_HEIGHT / 2,
      align: 'center',
      font: '700 22px sans-serif',
      fill: '#0f0',
    })
    expect(plain.paths()).toBe(1)
    expect(plain.texts.find((t) => t.text === '+7.28K')).toMatchObject({ align: 'right', y: HEAD_HEIGHT / 4 })
    expect(plain.texts.find((t) => t.text === '-7.42K')).toMatchObject({ align: 'right', y: (3 * HEAD_HEIGHT) / 4 })
    const flashing = recorder()
    drawBookDelta(flashing.g, layoutLadder(rows, null, 300), {
      ...base,
      last: { price: 60012.34, direction: -1, flash: true },
    })
    expect(flashing.paths()).toBe(2)
  })

  it.each([
    ['utc', ['01:00', '01:05']],
    ['Asia/Shanghai', ['09:00', '09:05']],
  ] as const)('点开的那一行下面插直方图，后面的行往下推；指针移到哪一格就在柱边写数（%s）', (zone, expected) => {
    const previousZone = displayZone()
    try {
      setDisplayZone(zone)
      const values = [0, 3, -6, ...Array<number>(BUCKETS - 3).fill(0)]
      const starts = Array.from({ length: BUCKETS }, (_, i) => Date.UTC(2026, 9, 8, 1, 5 * i))
      const layout = layoutLadder(rows, 102, 400)
      expect(layout.chart).toEqual({ y: HEAD_HEIGHT + 2 * ROW_HEIGHT, index: 102 })
      expect(layout.rows.map((entry) => entry.y)).toEqual([
        HEAD_HEIGHT,
        HEAD_HEIGHT + ROW_HEIGHT,
        HEAD_HEIGHT + 2 * ROW_HEIGHT + CHART_HEIGHT,
        HEAD_HEIGHT + 3 * ROW_HEIGHT + CHART_HEIGHT,
      ])
      const slot = WIDTH / BUCKETS
      const { g, rects, texts } = recorder()
      drawBookDelta(g, layout, {
        ...base,
        height: 400,
        selected: 102,
        chart: { values, starts },
        hover: { x: slot * 2.5, y: layout.chart!.y + 50 },
      })
      const top = layout.chart!.y + 12
      const zero = (top + layout.chart!.y + CHART_HEIGHT - 26) / 2
      const up = rects.find((rect) => rect.fill === '#0f0' && rect.x === slot + slot / 4)!
      const down = rects.find((rect) => rect.fill === '#f00' && rect.x === 2 * slot + slot / 4)!
      expect(up.y + up.h).toBeCloseTo(zero)
      expect(down.y).toBeCloseTo(zero)
      expect(down.h).toBeCloseTo(2 * up.h)
      const labels = texts.filter((text) => text.font === '10px sans-serif').map((text) => text.text)
      expect(labels).toHaveLength(BUCKETS)
      expect(labels.slice(0, 2)).toEqual(expected)
      expect(labels.at(-1)).toBe('现在')
      expect(texts.some((text) => text.text === '-6.00' && text.align === 'center')).toBe(true)
      expect(texts.some((text) => text.text === '+3.00')).toBe(false)
    } finally {
      setDisplayZone(previousZone)
    }
  })

  it('指针落在哪：某一行、直方图的某一格，或者都不是', () => {
    const layout = layoutLadder(rows, 102, 400)
    expect(hitLadder(layout, 10, HEAD_HEIGHT + 1, WIDTH)).toEqual({ type: 'row', index: 103 })
    expect(hitLadder(layout, WIDTH - 1, layout.chart!.y + 3, WIDTH)).toEqual({ type: 'chart', bucket: BUCKETS - 1 })
    expect(hitLadder(layout, 10, HEAD_HEIGHT - 1, WIDTH)).toBeNull()
    expect(hitLadder(layout, 10, HEAD_HEIGHT + 2 * ROW_HEIGHT + CHART_HEIGHT + 1, WIDTH)).toEqual({
      type: 'row',
      index: 101,
    })
  })

  it('画面放不下的行不排', () => {
    expect(layoutLadder(rows, null, HEAD_HEIGHT + 2 * ROW_HEIGHT).rows).toHaveLength(2)
  })
})
