// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar } from '../model/types'
import type { StudyTable, TableRow } from '../studies/types'
import type { Frame } from './frame'
import { drawTable, drawTableHover, mixColor, tableEdges, tableRate } from './study-table'

// 记录型画布：只记调用，不画像素；量字宽按每个字 6px。
type Call = { op: string; args: unknown[]; fill?: unknown }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      return (...args: unknown[]) => calls.push({ op: key, args, fill: target.fillStyle })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const bar = (time: number): Bar => ({ time, open: 1, high: 2, low: 1, close: 2, volume: 1 })
const BARS = [bar(0), bar(60_000), bar(120_000)]

function frame(spacing: number, bars: Bar[] = BARS, width = 400): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    timeScale: { barSpacing: spacing, rightOffset: 0, minBarSpacing: 0.5, maxBarSpacing: 400 },
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(width)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(90)
  return {
    bars,
    time,
    price,
    options,
    precision: 1,
    now: 0,
    layout: {
      width: width + 60,
      height: 118,
      paneWidth: width,
      paneHeight: 90,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
  }
}

const row = (
  key: string,
  title: string,
  values: (number | null)[],
  tones: (1 | -1 | 0)[],
  format: TableRow['format'] = 'volume',
): TableRow => ({
  key,
  title,
  values,
  weights: values.map((value) => (value === null ? null : Math.abs(value))),
  tones,
  max: Math.max(...values.map((value) => Math.abs(value ?? 0))),
  format,
})

const TABLE: StudyTable = {
  rows: [row('delta', 'Delta', [6, -3, 10], [1, -1, 1]), row('volume', 'Volume', [12, 20, null], [0, 0, 0])],
  scale: 'all',
  align: 'left',
  headers: 'always',
}

const texts = (calls: Call[]) => calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
const rects = (calls: Call[]) =>
  calls.filter((call) => call.op === 'rect').map((call) => ({ box: call.args as number[] }))

describe('表格副图（照 ATAS Cluster Statistics）', () => {
  it('底色比例：值 ÷（最大值 × 0.6），限在 10%–100%；最大值是 0 取最淡', () => {
    expect([tableRate(0, 10), tableRate(3, 10), tableRate(6, 10), tableRate(9, 10), tableRate(5, 0)]).toEqual([
      0.1, 0.5, 1, 1, 0.1,
    ])
    expect(mixColor('#ff0000', '#000000', 0.5)).toBe('rgb(128,0,0)')
  })

  it('行高平分，除不尽的像素给前几行', () => {
    expect(tableEdges(100, 3)).toEqual([0, 34, 67, 100])
  })

  it('列宽到 30px 写数，按行的格式；行名一列写在左边；没值的格子不铺不写', () => {
    const { ctx, calls } = recorder()
    drawTable(ctx, frame(40), TABLE)
    const written = texts(calls)
    expect(written).toEqual(expect.arrayContaining(['6', '-3', '10', '12', '20', 'Delta', 'Volume']))
    expect(written).toHaveLength(7)
    // 格子底色：Delta 那一行第一根 6 ÷（10 × 0.6）= 100% 涨色，第二根 3 ÷ 6 = 50% 跌色混进背景
    const fills = calls.filter((call) => call.op === 'fill').map((call) => call.fill)
    const { up, down, background } = DEFAULT_OPTIONS.colors
    expect(fills).toContain(mixColor(up, background, 1))
    expect(fills).toContain(mixColor(down, background, 0.5))
  })

  it('列太窄只铺色不写数（行名照写）；指着那格时在旁边显示「行名 数」', () => {
    const narrow = recorder()
    drawTable(narrow.ctx, frame(12), TABLE)
    expect(texts(narrow.calls)).toEqual(['Delta', 'Volume'])
    const hover = recorder()
    const f = frame(12)
    drawTableHover(hover.ctx, f, TABLE, 1, 10)
    expect(texts(hover.calls)).toEqual(['Delta  -3'])
  })

  it('行名设成指着时显示：主层不画行名，上层画', () => {
    const table = { ...TABLE, headers: 'hover' as const }
    const main = recorder()
    drawTable(main.ctx, frame(40), table)
    expect(texts(main.calls)).not.toContain('Delta')
    const hover = recorder()
    drawTableHover(hover.ctx, frame(40), table, 0, 10)
    expect(texts(hover.calls)).toEqual(['Delta', 'Volume'])
  })

  it('深浅按看得见的柱：最大值只取看得见的那几根', () => {
    // 宽 60、间距 40：第一根（100）在画面外，看得见的最大是 10，那一格满色；按全部柱时最大是 100，那一格只有两成。
    const wide = { ...TABLE, rows: [row('delta', 'Delta', [100, -3, 10], [1, -1, 1])] }
    const all = recorder()
    drawTable(all.ctx, frame(40, BARS, 60), wide)
    const visible = recorder()
    drawTable(visible.ctx, frame(40, BARS, 60), { ...wide, scale: 'visible' })
    const { up, background } = DEFAULT_OPTIONS.colors
    expect(visible.calls.filter((call) => call.op === 'fill').map((call) => call.fill)).toContain(
      mixColor(up, background, 1),
    )
    expect(all.calls.filter((call) => call.op === 'fill').map((call) => call.fill)).not.toContain(
      mixColor(up, background, 1),
    )
  })

  it('格子画到最后一根柱的右边为止', () => {
    const { ctx, calls } = recorder()
    const f = frame(40)
    drawTable(ctx, f, TABLE)
    const right = Math.round(f.time.xOf(2) + 20)
    expect(Math.max(...rects(calls).map(({ box }) => box[0] + box[2]))).toBeLessThanOrEqual(right)
  })
})
