// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import {
  DEFAULT_OPTIONS,
  mergeOptions,
  PRICE_VOLUME,
  type Bar,
  type ChartOptions,
  type DeepPartial,
} from '../model/types'
import { drawFootprint } from './footprint'
import type { Frame } from './frame'

// 记录型画布：只记调用，不画像素。
type Call = { op: string; args: unknown[]; fill?: unknown; stroke?: unknown; font?: unknown }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      return (...args: unknown[]) =>
        calls.push({ op: key, args, fill: target.fillStyle, stroke: target.strokeStyle, font: target.font })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

/** 一根柱：[价位, 主动买, 主动卖]。 */
function bar(time: number, rows: readonly (readonly [number, number, number])[]): Bar {
  const levels = new Float64Array(rows.length * PRICE_VOLUME.stride)
  rows.forEach(([price, buy, sell], index) =>
    levels.set([price, buy + sell, 1, buy, sell], index * PRICE_VOLUME.stride),
  )
  const prices = rows.map(([price]) => price)
  return {
    time,
    open: prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: prices[prices.length - 1],
    volume: rows.reduce((sum, [, b, s]) => sum + b + s, 0),
    priceVolumes: levels,
  }
}

const BARS = [
  bar(0, [
    [100, 0, 10],
    [101, 15, 3],
    [102, 2, 0],
  ]),
  bar(60_000, [
    [101, 4, 4],
    [102, 9, 1],
  ]),
]

function frame(spacing: number, patch: DeepPartial<ChartOptions> = {}, bars: Bar[] = BARS): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    seriesType: 'footprint',
    timeScale: { barSpacing: spacing, maxBarSpacing: 400, rightOffset: 0 },
    ...patch,
    footprint: { rows: 1, tickSize: 1, ...patch.footprint },
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(300)
  price.autoFit(99, 103, 102)
  return {
    bars,
    time,
    price,
    options,
    precision: 0,
    now: 0,
    layout: {
      width: 460,
      height: 328,
      paneWidth: 400,
      paneHeight: 300,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
  }
}

const extent = (f: Frame) => ({ ...f.time.visibleRange(), volume: 0 })
const texts = (calls: Call[]) => calls.filter((call) => call.op === 'fillText').map((call) => [call.args[0], call.fill])

describe('足迹画法', () => {
  it('Bid × Ask：左边写主动卖、右边写主动买；失衡的数用涨跌色', () => {
    const { ctx, calls } = recorder()
    const f = frame(120)
    drawFootprint(ctx, f, extent(f))
    const written = texts(calls)
    const { up, down, text } = DEFAULT_OPTIONS.colors
    // 第一根：101 的买 15 ≥ 1.5 × 100 的卖 10（买方失衡），101 的卖 3 ≥ 1.5 × 102 的买 2（卖方失衡）
    expect(written.slice(0, 6)).toEqual([
      ['10', text],
      ['0', text],
      ['3', down],
      ['15', up],
      ['0', text],
      ['2', text],
    ])
  })

  it('底色按 Delta 分涨跌色；POC 那一行描框', () => {
    const { ctx, calls } = recorder()
    const f = frame(120)
    drawFootprint(ctx, f, extent(f))
    const fills = calls.filter((call) => call.op === 'fill').map((call) => String(call.fill))
    expect(fills.some((color) => color.startsWith('rgba(91,211,107'))).toBe(true)
    expect(fills.some((color) => color.startsWith('rgba(255,90,90'))).toBe(true)
    expect(calls.filter((call) => call.op === 'stroke').map((call) => call.stroke)).toContain(
      DEFAULT_OPTIONS.colors.line,
    )
  })

  it('POC 描框用 colors.line，不随线类图的颜色 colors.lineSeries 变', () => {
    const strokes = (colors: Partial<ChartOptions['colors']>) => {
      const { ctx, calls } = recorder()
      const f = frame(120)
      drawFootprint(ctx, { ...f, options: mergeOptions(f.options, { colors }) }, extent(f))
      return calls.filter((call) => call.op === 'stroke').map((call) => call.stroke)
    }
    expect(strokes({ lineSeries: '#336699' })).toContain(DEFAULT_OPTIONS.colors.line)
    expect(strokes({ lineSeries: '#336699' })).not.toContain('#336699')
    expect(strokes({ line: '#00ff00' })).toContain('#00ff00')
  })

  it('Delta、成交量两种内容', () => {
    const delta = recorder()
    const f = frame(120, { footprint: { content: 'delta' } })
    drawFootprint(delta.ctx, f, extent(f))
    expect(
      texts(delta.calls)
        .slice(0, 3)
        .map(([value]) => value),
    ).toEqual(['-10', '+12', '+2'])
    const volume = recorder()
    const g = frame(120, { footprint: { content: 'volume' } })
    drawFootprint(volume.ctx, g, extent(g))
    expect(
      texts(volume.calls)
        .slice(0, 3)
        .map(([value]) => value),
    ).toEqual(['10', '18', '2'])
  })

  it('柱窄到写不下字只留色块；再窄画蜡烛', () => {
    const blocks = recorder()
    const f = frame(30)
    drawFootprint(blocks.ctx, f, extent(f))
    expect(texts(blocks.calls)).toEqual([])
    expect(blocks.calls.some((call) => call.op === 'rect')).toBe(true)
    const candles = recorder()
    const g = frame(10)
    drawFootprint(candles.ctx, g, extent(g))
    expect(candles.calls.some((call) => call.op === 'roundRect' || call.op === 'rect')).toBe(true)
    expect(candles.calls.filter((call) => call.op === 'stroke')).toEqual([])
  })

  it('整根都在画面外面的柱不画', () => {
    const { ctx, calls } = recorder()
    const f = frame(120)
    f.price.autoFit(200, 210, 205)
    drawFootprint(ctx, f, extent(f))
    expect(calls.filter((call) => call.op === 'rect' || call.op === 'fillText')).toEqual([])
  })

  it('没有价位明细的柱画成蜡烛', () => {
    const { ctx, calls } = recorder()
    const plain: Bar = { time: 0, open: 100, high: 102, low: 99, close: 101, volume: 5 }
    const f = frame(120, {}, [plain])
    drawFootprint(ctx, f, extent(f))
    expect(texts(calls)).toEqual([])
    expect(calls.some((call) => call.op === 'fill' && call.fill === DEFAULT_OPTIONS.colors.up)).toBe(true)
  })
})

describe('足迹里的价位格子（指标的 marks.cells，照 ATAS 的价位选择）', () => {
  it('涂在格子底色之上、数字之下；bid 涂左半、ask 涂右半，宽是格子宽', () => {
    const { ctx, calls } = recorder()
    const f = frame(120)
    drawFootprint(
      ctx,
      f,
      extent(f),
      undefined,
      new Map([
        [
          0,
          [
            { index: 0, price: 101, color: 'sel' },
            { index: 0, price: 100, color: 'bid', side: 'bid' as const },
          ],
        ],
      ]),
    )
    const at = (fill: string) => calls.findIndex((call) => call.op === 'fillRect' && call.fill === fill)
    const lastBackground = calls
      .map((call) => call.op)
      .lastIndexOf(
        'fill',
        calls.findIndex((call) => call.op === 'fillText'),
      )
    expect(at('sel')).toBeGreaterThan(lastBackground)
    expect(at('sel')).toBeLessThan(calls.findIndex((call) => call.op === 'fillText'))
    const [sel, bid] = [calls[at('sel')], calls[at('bid')]]
    expect([sel.args[2], bid.args[2], bid.args[0]]).toEqual([118, 59, sel.args[0]])
    // 101 那一行占 [100.5, 101.5]，行间留 1px
    expect(sel.args[1]).toBe(Math.round(f.price.yOf(101.5)))
  })

  it('几个最小价位并一行时整行涂，同一行同一边同一种颜色只涂一次（不叠深）', () => {
    const { ctx, calls } = recorder()
    const f = frame(120, { footprint: { rows: 5 } })
    const cells = [100, 101, 102].map((price) => ({ index: 0, price, color: 'sel' }))
    drawFootprint(ctx, f, extent(f), undefined, new Map([[0, [...cells, { index: 0, price: 102, color: 'other' }]]]))
    expect(
      calls
        .filter((call) => call.op === 'fillRect' && ['sel', 'other'].includes(String(call.fill)))
        .map((call) => call.fill),
    ).toEqual(['sel', 'other'])
  })
})

describe('足迹画法：对数轴', () => {
  it('对数轴按价格轴现画：差得很远的两个价位，格子都落在各自的价上', () => {
    const { ctx, calls } = recorder()
    const f = frame(120, { priceScale: { mode: 'log' } }, [
      bar(0, [
        [10, 1, 2],
        [1000, 3, 1],
      ]),
    ])
    f.price.setOptions({ mode: 'log' })
    f.price.autoFit(5, 2000, 1000)
    drawFootprint(ctx, f, extent(f), undefined)
    const tops = calls.filter((call) => call.op === 'rect').map((call) => call.args[1] as number)
    expect(tops).toContain(Math.round(f.price.yOf(10.5)))
    expect(tops).toContain(Math.round(f.price.yOf(1000.5)))
  })
})

describe('足迹：显示方式、配色、内容（照 ATAS 的 Mode / Color scheme / Content）', () => {
  // 只看一根柱：100 卖 10；101 买 15、卖 3；102 买 2。柱宽 118（间距 120 减 2），中线在 left + 59。
  const one = [BARS[0]]
  const draw = (patch: DeepPartial<ChartOptions['footprint']>) => {
    const { ctx, calls } = recorder()
    const f = frame(120, { footprint: { valueArea: null, poc: false, ...patch } }, one)
    drawFootprint(ctx, f, extent(f))
    const rects = calls.filter((call) => call.op === 'rect').map((call) => call.args as number[])
    return { calls, rects, left: Math.min(...rects.map(([x]) => x)) }
  }

  it('Bid/Ask Profile：从中线往左画主动卖、往右画主动买，长短按这根里单边最大的量', () => {
    const { rects } = draw({ mode: 'bidAskProfile' })
    const widths = rects.map(([, , w]) => w)
    // 单边最大是 15：卖 10 → 半宽 59 的 2/3、买 15 → 满半宽、卖 3 → 1/5、买 2 → 2/15
    expect(widths).toEqual(
      expect.arrayContaining([Math.round((59 * 10) / 15), 59, Math.round((59 * 3) / 15), Math.round((59 * 2) / 15)]),
    )
  })

  it('Positive/Negative Delta Profile：正 Delta 往右、负的往左', () => {
    const { rects } = draw({ mode: 'posNegDelta' })
    const center = rects.find(([, , w]) => w === 59)![0]
    const left = rects.filter(([x]) => x < center)
    const right = rects.filter(([x]) => x >= center)
    expect(left).toHaveLength(1) // 100 的 Delta −10
    expect(right).toHaveLength(2) // 101 的 +12、102 的 +2
  })

  it('Volume / Trades Profile：从左边画，长短按成交量、笔数', () => {
    const volume = draw({ mode: 'volumeProfile' }).rects.map(([, , w]) => w)
    expect(volume).toEqual(expect.arrayContaining([118, Math.round((118 * 10) / 18), Math.round((118 * 2) / 18)]))
    const trades = draw({ mode: 'tradesProfile' }).rects.map(([, , w]) => w)
    expect(trades.every((w) => w === 118)).toBe(true) // 每行都是 1 笔
  })

  it('Bid/Ask Ladder：左右两列各一个格子', () => {
    expect(draw({ mode: 'bidAskLadder' }).rects).toHaveLength(6)
  })

  it('配色：热力按色板上色；None 时整格不铺、长条类照画', () => {
    const heat = draw({ colors: 'heatVolume' })
      .calls.filter((call) => call.op === 'fill')
      .map((call) => String(call.fill))
    expect(heat.every((color) => color.startsWith('rgba(') && color.endsWith(',0.85)'))).toBe(true)
    expect(new Set(heat).size).toBeGreaterThan(1)
    expect(draw({ colors: 'none' }).rects).toEqual([])
    expect(draw({ colors: 'none', mode: 'volumeProfile' }).rects).toHaveLength(3)
  })

  it('内容：Centered Bid × Ask 中间写 ×，Volume and Delta 左量右 Delta，Trades 写笔数', () => {
    const texts = (patch: DeepPartial<ChartOptions['footprint']>) =>
      draw(patch)
        .calls.filter((call) => call.op === 'fillText')
        .map((call) => call.args[0])
    expect(texts({ content: 'centeredBidAsk' }).slice(0, 3)).toEqual(['×', '10', '0'])
    expect(texts({ content: 'bidAskSlash' })[0]).toBe('/')
    expect(texts({ content: 'volumeDelta' }).slice(0, 2)).toEqual(['10', '-10'])
    expect(texts({ content: 'volumeTrades' }).slice(0, 2)).toEqual(['10', '1'])
    expect(texts({ content: 'trades' })).toEqual(['1', '1', '1'])
  })

  it('叠加第二足迹：同一根柱再画一层，数字也写两层', () => {
    const base = draw({})
    const both = draw({ additional: { content: 'volume', mode: 'volumeProfile', colors: 'solid' } })
    expect(both.rects.length).toBe(base.rects.length + 3)
    expect(both.calls.filter((call) => call.op === 'fillText').length).toBe(
      base.calls.filter((call) => call.op === 'fillText').length + 3,
    )
  })
})
