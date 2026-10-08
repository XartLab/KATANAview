import { describe, expect, it } from 'vitest'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartOptions, type DeepPartial } from '../model/types'
import type { Frame } from './frame'
import { barPaint, drawMarks } from './study-marks'

type Call = { op: string; args: number[]; fill?: unknown }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      return (...args: number[]) => calls.push({ op: key, args, fill: target.fillStyle })
    },
    set(target, key: string, value) { target[key] = value; return true },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const bars: Bar[] = [0, 1, 2, 3].map((index) => ({ time: index * 60_000, open: 100, high: 104, low: 96, close: 101, volume: 1 }))

function frame(patch: DeepPartial<ChartOptions> = {}, spacing = 20): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, { timeScale: { barSpacing: spacing, rightOffset: 0, maxBarSpacing: 400 }, ...patch, footprint: { tickSize: 1, ...patch.footprint } })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(200)
  price.autoFit(90, 110, 100)
  return { bars, time, price, options, precision: 0, now: 0, layout: { width: 460, height: 228, paneWidth: 400, paneHeight: 200, axisWidth: 60, axisHeight: 28, dpr: 1 } }
}

const extent = { from: 0, to: 3 }

describe('主图标注（指标的 marks）', () => {
  it('价位格子：一档的上下边按价格轴，宽是柱宽；bid 只涂左半', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawMarks(ctx, f, [{ cells: [{ index: 1, price: 100, color: 'c1' }, { index: 2, price: 100, color: 'c2', side: 'bid' }] }], extent)
    const [full, half] = calls.filter((call) => call.op === 'fillRect')
    expect(full.fill).toBe('c1')
    expect(full.args[1]).toBe(Math.round(f.price.yOf(100.5)))
    expect(full.args[3]).toBe(Math.round(f.price.yOf(99.5)) - Math.round(f.price.yOf(100.5)))
    expect(half.args[2]).toBe(Math.floor(full.args[2] / 2))
  })

  it('足迹里格子跟足迹的行对齐：几个最小价位并一行时整行涂', () => {
    const { ctx, calls } = recorder()
    const f = frame({ seriesType: 'footprint', footprint: { rows: 5 } }, 120)
    drawMarks(ctx, f, [{ cells: [{ index: 1, price: 101, color: 'c' }] }], extent)
    const [cell] = calls.filter((call) => call.op === 'fillRect')
    // 行从 0 起每 5 档一行：101 在 [100, 105) 那一行，占 [99.5, 104.5]
    expect(cell.args[1]).toBe(Math.round(f.price.yOf(104.5)))
    expect(cell.args[2]).toBe(118)
  })

  it('水平线从起点那根的中线画到终点那根；没有终点画到右边；看不见的不画', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawMarks(ctx, f, [{ lines: [{ from: 1, to: 2, price: 102, color: 'a', width: 4 }, { from: 2, to: null, price: 98, color: 'b', width: 1 }, { from: 40, to: 50, price: 98, color: 'x', width: 1 }] }], extent)
    const lines = calls.filter((call) => call.op === 'fillRect')
    expect(lines.map((call) => call.fill)).toEqual(['a', 'b'])
    expect(lines[0].args).toEqual([Math.round(f.time.xOf(1)), Math.round(f.price.yOf(102) - 2), Math.round(f.time.xOf(2)) - Math.round(f.time.xOf(1)), 4])
    expect(lines[1].args[0] + lines[1].args[2]).toBe(400)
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
})
