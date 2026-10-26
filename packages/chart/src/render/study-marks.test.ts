// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartOptions, type DeepPartial } from '../model/types'
import type { Frame } from './frame'
import { barPaint, cellsByBar, drawMarks, drawRects, edgeLabels } from './study-marks'

type Call = { op: string; args: number[]; fill?: unknown; font?: unknown; align?: unknown }
/** 记录型画布：量字宽按字号的 0.6 倍一个字。 */
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText')
        return (text: string) => ({
          width: text.length * 0.6 * Number(String(target.font).match(/(\d+(?:\.\d+)?)px/)![1]),
        })
      return (...args: number[]) =>
        calls.push({ op: key, args, fill: target.fillStyle, font: target.font, align: target.textAlign })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const bars: Bar[] = [0, 1, 2, 3].map((index) => ({
  time: index * 60_000,
  open: 100,
  high: 104,
  low: 96,
  close: 101,
  volume: 1,
}))

function frame(patch: DeepPartial<ChartOptions> = {}, spacing = 20): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    timeScale: { barSpacing: spacing, rightOffset: 0, maxBarSpacing: 400 },
    ...patch,
    footprint: { tickSize: 1, ...patch.footprint },
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(200)
  price.autoFit(90, 110, 100)
  return {
    bars,
    time,
    price,
    options,
    precision: 0,
    now: 0,
    layout: {
      width: 460,
      height: 228,
      paneWidth: 400,
      paneHeight: 200,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
  }
}

const extent = { from: 0, to: 3 }

describe('主图标注（指标的 marks）', () => {
  it('数框：一行的上下边按价格轴，能往上下挪几行；宽是柱间距减缝，什么图型都画', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawMarks(ctx, f, [{ boxes: [{ index: 1, price: 100, color: 'box', rows: -2 }] }], extent)
    const [box] = calls.filter((call) => call.op === 'fillRect')
    expect(box.fill).toBe('box')
    expect(box.args[1]).toBe(Math.round(f.price.yOf(98.5)))
    expect(box.args[3]).toBe(Math.round(f.price.yOf(97.5)) - Math.round(f.price.yOf(98.5)))
    expect(box.args[2]).toBe(18)
  })

  it('画成足迹时数框跟足迹的行对齐：几个最小价位并一行时按行挪', () => {
    const { ctx, calls } = recorder()
    const g = frame({ seriesType: 'footprint', footprint: { rows: 5 } }, 120)
    drawMarks(ctx, g, [{ boxes: [{ index: 1, price: 101, color: 'c', rows: 1 }] }], extent)
    // 101 在 [100, 105) 那一行，往上一行是 [105, 110)，占 [104.5, 109.5]
    const [box] = calls.filter((call) => call.op === 'fillRect')
    expect([box.args[1], box.args[2]]).toEqual([Math.round(g.price.yOf(109.5)), 118])
  })

  it('价位格子不在这里画，按柱分好交给足迹', () => {
    const { ctx, calls } = recorder()
    const list = [
      {
        cells: [
          { index: 1, price: 100, color: 'a' },
          { index: 2, price: 100, color: 'b' },
        ],
      },
      { cells: [{ index: 1, price: 101, color: 'c' }] },
    ]
    drawMarks(ctx, frame({ seriesType: 'footprint', footprint: { rows: 1 } }, 120), list, extent)
    expect(calls.filter((call) => call.op === 'fillRect')).toEqual([])
    const byBar = cellsByBar(list)!
    expect([byBar.get(1)!.map((cell) => cell.color), byBar.get(2)!.map((cell) => cell.color)]).toEqual([
      ['a', 'c'],
      ['b'],
    ])
    expect(cellsByBar([{ dots: [] }])).toBeUndefined()
  })

  it('水平线从起点那根的中线画到终点那根；没有终点画到右边；看不见的不画', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawMarks(
      ctx,
      f,
      [
        {
          lines: [
            { from: 1, to: 2, price: 102, color: 'a', width: 4 },
            { from: 2, to: null, price: 98, color: 'b', width: 1 },
            { from: 40, to: 50, price: 98, color: 'x', width: 1 },
          ],
        },
      ],
      extent,
    )
    const lines = calls.filter((call) => call.op === 'fillRect')
    expect(lines.map((call) => call.fill)).toEqual(['a', 'b'])
    expect(lines[0].args).toEqual([
      Math.round(f.time.xOf(1)),
      Math.round(f.price.yOf(102) - 2),
      Math.round(f.time.xOf(2)) - Math.round(f.time.xOf(1)),
      4,
    ])
    expect(lines[1].args[0] + lines[1].args[2]).toBe(400)
  })

  it('水平线上的字：写在线上方、用线的颜色，贴着起点左对齐或贴着终点右对齐', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawMarks(
      ctx,
      f,
      [
        {
          lines: [
            { from: 1, to: 2, price: 102, color: 'orange', width: 1, text: 'P (102)' },
            { from: 1, to: 2, price: 98, color: 'blue', width: 1, text: 'S1', textSide: 'right' },
          ],
        },
      ],
      extent,
    )
    const [p, s1] = calls.filter((call) => call.op === 'fillText')
    expect([p.args[0], p.args[1], p.align, p.fill]).toEqual([
      'P (102)',
      Math.round(f.time.xOf(1)) + 2,
      'left',
      'orange',
    ])
    expect(p.args[2]).toBeLessThan(f.price.yOf(102))
    expect([s1.args[0], s1.args[1], s1.align, s1.fill]).toEqual(['S1', Math.round(f.time.xOf(2)) - 2, 'right', 'blue'])
  })

  it('价格区间块：从起点那根的中线到终点那根的中线（没有终点到右边），上下边按价格轴', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawRects(
      ctx,
      f,
      [
        {
          rects: [
            { from: 1, to: 2, low: 98, high: 102, color: 'green' },
            { from: 2, to: null, low: 100, high: 104, color: 'red' },
          ],
        },
      ],
      extent,
    )
    const [a, b] = calls.filter((call) => call.op === 'fillRect')
    const x1 = Math.round(f.time.xOf(1))
    const x2 = Math.round(f.time.xOf(2))
    const top = Math.round(f.price.yOf(102))
    expect(a.args).toEqual([x1, top, x2 - x1, Math.round(f.price.yOf(98)) - top])
    expect([a.fill, b.fill]).toEqual(['green', 'red'])
    expect(b.args[0] + b.args[2]).toBe(400)
  })

  it('斜线段：两端各自按价格轴换算后连直线，对数轴上也是直的；首尾相接、同色同宽的几段连成一条路径', () => {
    const { ctx, calls } = recorder()
    const f = frame({ priceScale: { mode: 'log' } })
    f.price.autoFit(90, 410, 100)
    drawMarks(
      ctx,
      f,
      [
        {
          segments: [
            { from: 0, fromPrice: 100, to: 2, toPrice: 400, color: 'blue', width: 2 },
            { from: 2, fromPrice: 400, to: 3, toPrice: 200, color: 'blue', width: 2 },
          ],
        },
      ],
      extent,
    )
    const path = calls.filter((call) => ['moveTo', 'lineTo', 'stroke'].includes(call.op))
    const y = (price: number) => f.price.yOf(price)
    expect(path.map((call) => [call.op, ...call.args])).toEqual([
      ['moveTo', f.time.xOf(0), y(100)],
      ['lineTo', f.time.xOf(2), y(400)],
      ['lineTo', f.time.xOf(3), y(200)],
      ['stroke'],
    ])
    // 屏幕上的直线：100 到 400 这一段画面上的中点是 200（对数轴上等比的中点），不是按价格插值的 250
    expect((y(100) + y(400)) / 2).toBeCloseTo(y(200), 6)
    expect(Math.abs((y(100) + y(400)) / 2 - y(250))).toBeGreaterThan(5)
  })

  it('点：在那根的中线、价格处再挪几个像素；K 线涂色后挂的盖前面的', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawMarks(ctx, f, [{ dots: [{ index: 1, price: 104, color: 'red', size: 8, offset: -10 }] }], extent)
    const arc = calls.find((call) => call.op === 'arc')!
    expect(arc.args.slice(0, 3)).toEqual([Math.round(f.time.xOf(1)), f.price.yOf(104) - 10, 4])
    const paint = barPaint([{ barColors: ['a', null, 'b'] }, { barColors: [null, null, 'c'] }])!
    expect([paint(0), paint(1), paint(2)]).toEqual(['a', null, 'c'])
    expect(barPaint([{ dots: [] }])).toBeUndefined()
  })

  it('框里的字放不下就缩小（照 ATAS 的 GetFittingFont），小到 6px 还放不下就不写', () => {
    const write = (spacing: number, text: string) => {
      const { ctx, calls } = recorder()
      drawMarks(
        ctx,
        frame({ seriesType: 'footprint', footprint: { rows } }, spacing),
        [{ boxes: [{ index: 1, price: 100, color: 'c', text }] }],
        extent,
      )
      return calls.find((call) => call.op === 'fillText')
    }
    // 一行 5 档（四十多 px 高），默认字号 11px：「3x1」宽 3 × 6.6 = 19.8，框宽 118 时照原样写
    let rows = 5
    expect(write(120, '3x1')!.font).toMatch(/^11px/)
    // 框宽 18 − 2 留边 = 16：缩到 floor(11 × 16 / 19.8) = 8px；「12x10」要缩到 5px，不写
    expect(write(20, '3x1')!.font).toMatch(/^8px/)
    expect(write(20, '12x10')).toBeUndefined()
    // 一档一行（不到 10px 高）：字不超过框高
    rows = 1
    expect(Number(String(write(120, '3x1')!.font).match(/^(\d+)px/)![1])).toBeLessThan(10)
  })

  it('贴着右边的水平线：从右边往左画定长，字在线上方右对齐；要价格轴标签的交给价格轴', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    const edges = [
      { price: 102, color: 'blue', width: 2, length: 300, text: '今天', value: 12_345, textOffset: 6, axis: true },
      { price: 98, color: 'x', width: 1, length: 1000 },
    ]
    drawMarks(ctx, f, [{ edges }], extent)
    const [line, long] = calls.filter((call) => call.op === 'fillRect')
    expect(line.args).toEqual([100, Math.round(f.price.yOf(102) - 1), 300, 2])
    expect(long.args[0]).toBe(0)
    const text = calls.find((call) => call.op === 'fillText')!
    expect([text.args[0], text.args[1], text.align]).toEqual(['今天 12.3K', 400 - 4 - 6, 'right'])
    expect(text.args[2]).toBeLessThan(line.args[1])
    expect(edgeLabels([{ edges }, { dots: [] }])).toEqual([{ price: 102, color: 'blue' }])
  })

  it('形状：标签画在高点之上、尖角朝下，字写在框里；同一根同一边第二个往外排；低点之下的往下', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    const shapes = [
      { index: 1, position: 'above' as const, shape: 'label' as const, color: 'red', text: 'BE' },
      { index: 1, position: 'above' as const, shape: 'triangle-down' as const, color: 'blue' },
      { index: 2, position: 'below' as const, shape: 'label' as const, color: 'green', text: 'D' },
    ]
    drawMarks(ctx, f, [{ shapes }], extent)
    const texts = calls.filter((call) => call.op === 'fillText')
    const high = f.price.yOf(104)
    const low = f.price.yOf(96)
    const be = texts.find((call) => call.args[0] === ('BE' as unknown as number))!
    const d = texts.find((call) => call.args[0] === ('D' as unknown as number))!
    expect(be.args[1]).toBe(f.time.xOf(1))
    expect(be.args[2]).toBeLessThan(high)
    expect(d.args[2]).toBeGreaterThan(low)
    // 三角在标签外面（更高）。
    const moves = calls.filter((call) => call.op === 'moveTo' && call.fill === 'blue')
    expect(Math.max(...moves.map((call) => call.args[1]))).toBeLessThan(be.args[2])
  })
})
