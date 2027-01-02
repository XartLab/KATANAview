// SPDX-License-Identifier: AGPL-3.0-only
import { writeText } from './canvas'
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { builtinPrimitives } from '../primitives/builtins'
import type { ChartPrimitive } from '../primitives/primitive'
import { readableOn, withAlpha } from './canvas'
import { formatCountdown, formatValue } from '../model/format'
import { lastPriceColor, panesOf, tickCandidates, type Frame, type PaneView, type SeriesView } from './frame'
import { drawAddedSeries } from './added-series'
import { drawMain } from './main-layer'
import { drawOverlay } from './overlay-layer'
import { primitiveScope } from './primitive-layer'
import { tickHidden } from './axes'
import { PILL, placeLabels, studyLabelName } from './price-labels'
import type { StudyOutput } from '../studies/types'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartOptions, type DeepPartial } from '../model/types'

// 记录型画布：只记调用，不画像素。用来断言「画了什么、用什么颜色」。
type Call = { op: string; args: unknown[]; fill?: unknown; stroke?: unknown; width?: unknown; font?: unknown }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      if (key === 'createLinearGradient')
        return () => ({ addColorStop: (...args: unknown[]) => calls.push({ op: 'addColorStop', args }) })
      return (...args: unknown[]) =>
        calls.push({
          op: key,
          args,
          fill: target.fillStyle,
          stroke: target.strokeStyle,
          width: target.lineWidth,
          font: target.font,
        })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const MIN = 60_000
const bars: Bar[] = [
  { time: 0, open: 100, high: 110, low: 95, close: 108, volume: 10 },
  { time: MIN, open: 108, high: 109, low: 90, close: 92, volume: 30 },
  { time: 2 * MIN, open: 92, high: 100, low: 91, close: 99, volume: 20 },
]

function frame(patch: DeepPartial<ChartOptions> = {}, now = 2 * MIN + 15_000): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, { intervalMs: MIN, timeZone: 'utc', snapText: false, ...patch })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(300)
  price.autoFit(90, 110, 108)
  // 跟引擎一样带上内置的可画层（极值、最高最低、动量箭头、脉冲）。
  return {
    bars,
    time,
    price,
    options,
    precision: 2,
    now,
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
    primitives: builtinPrimitives(),
  }
}

describe('主层', () => {
  it('蜡烛：涨跌各用自己的颜色画实体', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, frame())
    const fills = calls.filter((call) => call.op === 'fill').map((call) => call.fill)
    expect(fills).toContain(DEFAULT_OPTIONS.colors.up)
    expect(fills).toContain(DEFAULT_OPTIONS.colors.down)
  })

  it('蜡烛照 OpenMarket：够宽时实体是圆角矩形，上下边不取整；同色的一次画完', () => {
    const { ctx, calls } = recorder()
    const view = frame({ maxima: 'off' })
    view.time.barSpacing = 30
    drawMain(ctx, { ...view, layout: { ...view.layout, dpr: 1.75 } })
    const bodies = calls.filter((call) => call.op === 'roundRect')
    expect(bodies).toHaveLength(bars.length)
    expect(bodies.every((call) => (call.args[4] as number) > 0)).toBe(true)
    expect(bodies.some((call) => !Number.isInteger(call.args[1]))).toBe(true)
    const batches = calls.filter((call) => call.op === 'fill' && call.args[0] === 'evenodd').map((call) => call.fill)
    expect(batches).toEqual([DEFAULT_OPTIONS.colors.up, DEFAULT_OPTIONS.colors.down])
  })

  it('空心蜡烛：涨的实体只画一圈，中间不填底色', () => {
    const { ctx, calls } = recorder()
    const view = frame({ seriesType: 'hollow', maxima: 'off' })
    view.time.barSpacing = 30
    drawMain(ctx, view)
    expect(calls.some((call) => call.op === 'fill' && call.args[0] === 'evenodd')).toBe(true)
    expect(calls.filter((call) => call.op === 'roundRect').length).toBeGreaterThan(bars.length)
    expect(
      calls.some(
        (call) =>
          call.op === 'fillRect' && call.fill === DEFAULT_OPTIONS.colors.background && (call.args[2] as number) < 50,
      ),
    ).toBe(false)
  })

  it('隐藏：不画主图的价格（蜡烛、极值标注），价格轴上的现价标签还在', () => {
    // 现价线和标签也用涨跌色：对照时先关掉，才看得出主图上有没有画。
    const noLast = { lastPrice: { ...DEFAULT_OPTIONS.lastPrice, line: false, label: 'off' as const } }
    const shown = recorder()
    drawMain(shown.ctx, frame(noLast))
    const hidden = recorder()
    drawMain(hidden.ctx, frame({ seriesType: 'hidden', ...noLast }))
    const paintedWith = (calls: Call[], color: string) =>
      calls.filter((call) => (call.op === 'fill' || call.op === 'fillRect') && call.fill === color)
    // 对照：蜡烛图型下涨跌两色的实体、影线都画了，极值标注的圆点也有。
    expect(paintedWith(shown.calls, DEFAULT_OPTIONS.colors.up).length).toBeGreaterThan(0)
    expect(paintedWith(shown.calls, DEFAULT_OPTIONS.colors.down).length).toBeGreaterThan(0)
    expect(shown.calls.filter((call) => call.op === 'arc')).toHaveLength(2)
    // 隐藏：涨跌色一笔也没画，极值标注也没有。
    expect(paintedWith(hidden.calls, DEFAULT_OPTIONS.colors.up)).toHaveLength(0)
    expect(paintedWith(hidden.calls, DEFAULT_OPTIONS.colors.down)).toHaveLength(0)
    expect(hidden.calls.filter((call) => call.op === 'arc')).toHaveLength(0)
    // 价格轴不受影响：现价标签照写。
    const labelled = recorder()
    drawMain(labelled.ctx, frame({ seriesType: 'hidden' }))
    expect(labelled.calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toContain('99.00')
  })

  it('现价标签带倒计时', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, frame())
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    expect(texts).toContain('99.00')
    expect(texts).toContain('00:45')
  })

  it('倒计时按这一根真正收柱的时间数：7 分钟周期当天最后一根（23:55）只剩 5 分钟，不是 7 分钟', () => {
    const DAY = 86_400_000
    const tail = [DAY - 19 * MIN, DAY - 12 * MIN, DAY - 5 * MIN].map((time, index) => ({ ...bars[index], time }))
    const texts = (now: number) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, { ...frame({ intervalMs: 7 * MIN }, now), bars: tail })
      return calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    }
    // 23:56：这一根 23:55 开、24:00 收，还剩 4 分钟（按周期算会是 6 分钟）。
    expect(texts(DAY - 4 * MIN)).toContain('04:00')
    expect(texts(DAY - 4 * MIN)).not.toContain('06:00')
    // 不整除一天的周期，当天中间的一根照整根数。
    const middle = [0, 7 * MIN, 14 * MIN].map((time, index) => ({ ...bars[index], time }))
    const { ctx, calls } = recorder()
    drawMain(ctx, { ...frame({ intervalMs: 7 * MIN }, 14 * MIN + 60_000), bars: middle })
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toContain('06:00')
  })

  it('宿主给了第二行（非时间柱还差多少收柱）就写它，不写倒计时；没有周期时也写；倒计时关着时不写', () => {
    const text = (patch: Parameters<typeof frame>[0]) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, frame(patch))
      return calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    }
    const note = { ...DEFAULT_OPTIONS.lastPrice, note: '还差 12 笔' }
    expect(text({ lastPrice: note })).toContain('还差 12 笔')
    expect(text({ lastPrice: note })).not.toContain('00:45')
    expect(text({ lastPrice: note, intervalMs: null })).toContain('还差 12 笔')
    expect(text({ lastPrice: { ...note, countdown: false } })).not.toContain('还差 12 笔')
  })

  it('现价标签的数字：根据坐标值时跟轴走（百分比轴写百分比）；价格和百分比值写价格再写一行百分比，轴是什么坐标都一样；名字写在价格前面', () => {
    const text = (patch: Parameters<typeof frame>[0]) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, frame(patch))
      return calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    }
    const percent = { priceScale: { ...DEFAULT_OPTIONS.priceScale, mode: 'percent' as const } }
    expect(text(percent).some((item) => String(item).endsWith('%') && !String(item).startsWith('99'))).toBe(true)
    expect(text(percent)).not.toContain('99.00')
    const both = { ...DEFAULT_OPTIONS.lastPrice, format: 'priceAndPercent' as const }
    // 百分比坐标下：价格照写，百分比（跟坐标那一行一样）也在。
    const onPercentAxis = text({ ...percent, lastPrice: both })
    expect(onPercentAxis).toContain('99.00')
    expect(onPercentAxis.some((item) => /^[+-]?\d+\.\d\d%$/.test(String(item)))).toBe(true)
    // 常规坐标下：只有「价格和百分比值」才多一行百分比，「根据坐标值」只有价格。
    const percentLines = (items: unknown[]) => items.filter((item) => /^[+-]?\d+\.\d\d%$/.test(String(item)))
    expect(text({ lastPrice: both })).toContain('99.00')
    expect(percentLines(text({ lastPrice: both }))).toHaveLength(1)
    expect(percentLines(text({}))).toHaveLength(0)
    expect(text({ lastPrice: { ...DEFAULT_OPTIONS.lastPrice, name: 'SIM1USDT.P' } })).toEqual(
      expect.arrayContaining(['SIM1USDT.P', '99.00']),
    )
    expect(text({})).not.toContain('SIM1USDT.P')
  })

  it('priceFormatter：宿主给了函数，价格轴刻度、十字线价格标签、现价标签都用它写；不给就按精度写', () => {
    const thousands = (price: number) => `¥${price.toLocaleString('en-US', { minimumFractionDigits: 2 })}`
    const texts = (use: boolean, draw: 'main' | 'cross') => {
      const { ctx, calls } = recorder()
      const view = frame({ maxima: 'off' })
      if (use) view.price.formatter = thousands
      if (draw === 'main') drawMain(ctx, view)
      else drawOverlay(ctx, view, { index: 1, y: 150 })
      return calls.filter((call) => call.op === 'fillText').map((call) => String(call.args[0]))
    }
    const priced = (items: string[]) => items.filter((item) => /\d\.\d\d$/.test(item))
    // 不给：跟之前一样，纯数字。
    expect(priced(texts(false, 'main')).every((item) => /^\d+\.\d\d$/.test(item))).toBe(true)
    // 给了：刻度与现价标签（99）都带 ¥ 与千分位，没有一个裸数字。
    const main = texts(true, 'main')
    expect(main).toContain('¥99.00')
    expect(priced(main).length).toBeGreaterThan(2)
    expect(priced(main).every((item) => item.startsWith('¥'))).toBe(true)
    expect(priced(texts(true, 'cross')).every((item) => item.startsWith('¥'))).toBe(true)
    expect(priced(texts(true, 'cross')).length).toBeGreaterThan(0)
    // 价格和百分比值的第一行也走它。
    const { ctx, calls } = recorder()
    const both = frame({ lastPrice: { ...DEFAULT_OPTIONS.lastPrice, format: 'priceAndPercent' as const } })
    both.price.formatter = thousands
    drawMain(ctx, both)
    expect(calls.map((call) => call.args[0])).toContain('¥99.00')
    // 百分比坐标不用它。
    const percent = frame({ priceScale: { ...DEFAULT_OPTIONS.priceScale, mode: 'percent' as const } })
    percent.price.formatter = thousands
    const out = recorder()
    drawMain(out.ctx, percent)
    expect(out.calls.map((call) => String(call.args[0])).some((item) => item.startsWith('¥'))).toBe(false)
  })

  it('关掉倒计时就只有价格', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, frame({ lastPrice: { ...DEFAULT_OPTIONS.lastPrice, countdown: false } }))
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).not.toContain('00:45')
  })

  it('价格轴上被标签盖住的刻度文字不画，标签优先（照 lightweight-charts / TradingView，#4）', () => {
    const ticksDrawn = (view: Frame) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, view)
      return calls
        .filter(
          (call) =>
            call.op === 'fillText' &&
            call.fill === DEFAULT_OPTIONS.colors.text &&
            call.args[1] === 400 + PILL.notch + PILL.padding,
        )
        .map((call) => ({ text: call.args[0] as string, y: call.args[2] as number }))
    }
    const plain = frame({ lastPrice: { ...DEFAULT_OPTIONS.lastPrice, label: 'line' } })
    const all = ticksDrawn(plain)
    const shown = ticksDrawn(frame())
    // 现价 99 的标签（价格 + 倒计时两行，高 32px）盖住的那几条刻度没了，其余照画。
    const y = plain.price.yOf(99)
    const covered = all.filter((tick) => tick.y + 5.5 > y - 16 && tick.y - 5.5 < y + 16)
    expect(covered.length).toBeGreaterThan(0)
    expect(shown).toEqual(all.filter((tick) => !covered.includes(tick)))
  })

  it('坐标轴文字颜色：colors.axisText 只管价格轴与时间轴的刻度字，默认（null）跟 colors.text', () => {
    // 价格轴刻度写在 x = 400 + 三角 + 留白处，时间轴刻度写在时间轴正中（y = 300 + 14）；标签（现价等）的字不在其中，按自己的底色取字色。
    const ticks = (view: Frame, fill: string) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, view)
      return calls
        .filter(
          (call) =>
            call.op === 'fillText' &&
            call.fill === fill &&
            (call.args[1] === 400 + PILL.notch + PILL.padding || call.args[2] === 300 + 14),
        )
        .map((call) => call.args)
    }
    const base = frame({ maxima: 'off' })
    const text = DEFAULT_OPTIONS.colors.text
    const plain = ticks(base, text)
    expect(plain.length).toBeGreaterThan(3)
    const custom = { ...base, options: mergeOptions(base.options, { colors: { axisText: '#336699' } }) }
    expect(ticks(custom, '#336699')).toEqual(plain)
    expect(ticks(custom, text)).toEqual([])
  })

  it('没有数据时只画背景', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, { ...frame(), bars: [] })
    expect(calls.map((call) => call.op)).toEqual(['fillRect'])
  })

  it('每种图型都能画，不抛错', () => {
    for (const seriesType of [
      'candles',
      'hollow',
      'heikinAshi',
      'bars',
      'volumeBars',
      'columns',
      'highLow',
      'line',
      'lineMarkers',
      'step',
      'hlcArea',
      'area',
      'baseline',
    ] as const) {
      const { ctx, calls } = recorder()
      drawMain(ctx, frame({ seriesType }))
      expect(calls.length, seriesType).toBeGreaterThan(5)
    }
  })
})

describe('品种水印', () => {
  const family = DEFAULT_OPTIONS.font.replace(/^.*?\d+px\s*/, '')
  const marks = (view: Frame) => {
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    return calls
  }
  const watermarkOf = (calls: ReturnType<typeof marks>, text: string) =>
    calls.find((call) => call.op === 'fillText' && call.args[0] === text)

  it('默认不画：一笔都不多画', () => {
    const plain = marks(frame())
    expect(marks(frame({ watermark: null })).map((call) => call.op)).toEqual(plain.map((call) => call.op))
    expect(marks(frame({ watermark: '' })).map((call) => call.op)).toEqual(plain.map((call) => call.op))
  })

  it('写在主图正中，48px、600 粗、用 colors.watermark 的颜色；画在背景之上、K 线之下', () => {
    const color = 'rgba(10,20,30,0.2)'
    const view = frame({ watermark: 'BTCUSDT, 5m' })
    const calls = marks({ ...view, options: mergeOptions(view.options, { colors: { watermark: color } }) })
    const mark = watermarkOf(calls, 'BTCUSDT, 5m')!
    expect(mark.args.slice(1)).toEqual([200, 150])
    expect(mark.fill).toBe(color)
    expect(mark.font).toBe(`600 48px ${family}`)
    const at = calls.indexOf(mark)
    expect(at).toBeGreaterThan(
      calls.findIndex((call) => call.op === 'fillRect' && call.fill === DEFAULT_OPTIONS.colors.background),
    )
    expect(at).toBeLessThan(calls.findIndex((call) => call.op === 'fill' && call.fill === DEFAULT_OPTIONS.colors.up))
  })

  it('字太长就缩小到绘图区宽的 80%，不高过主图的 40%，最小 12px；按缩放放大字号', () => {
    const size = (text: string, patch: Partial<Frame['layout']> = {}) => {
      const view = frame({ watermark: text })
      const calls = marks({ ...view, layout: { ...view.layout, ...patch } })
      return Number(String(watermarkOf(calls, text)!.font).match(/^600 ([\d.]+)px/)![1])
    }
    // 记录型画布按每字 6px 量宽：100 个字 600px，放进 400 × 0.8 = 320px 要缩到 48 × 320 / 600。
    expect(size('x'.repeat(100))).toBeCloseTo(25.6, 5)
    expect(size('x'.repeat(2000))).toBe(12)
    expect(size('BTC', { paneHeight: 80 })).toBe(32)
    expect(size('BTC', { dpr: 2 })).toBe(96)
  })

  it('没有数据时也画（只有背景和水印）；有左价格轴时在绘图区正中，不是整张图正中', () => {
    const empty = marks({ ...frame({ watermark: 'SIM1' }), bars: [] })
    expect(empty.map((call) => call.op)).toContain('fillText')
    const view = frame({ watermark: 'SIM1' })
    const left = marks({ ...view, layout: { ...view.layout, width: 520, leftWidth: 60 } })
    expect(watermarkOf(left, 'SIM1')!.args.slice(1)).toEqual([260, 150])
  })
})

describe('线类图的颜色与线宽', () => {
  const line = DEFAULT_OPTIONS.colors.line
  const draw = (patch: Partial<ChartOptions>, colors: Partial<ChartOptions['colors']> = {}, dpr = 1) => {
    const { ctx, calls } = recorder()
    const view = frame({ maxima: 'off', ...patch })
    drawMain(ctx, {
      ...view,
      options: mergeOptions(view.options, { colors }),
      layout: { ...view.layout, dpr },
    })
    return calls
  }
  /** 主序列那条线：描边色是线色的那几笔（现价线是涨跌色，不会混进来）。 */
  const strokes = (calls: Call[], color: string) =>
    calls.filter((call) => call.op === 'stroke' && call.stroke === color).map((call) => call.width)

  it('默认（lineSeries 与 lineWidth 都没改）跟加这两个选项之前画的一样：线色 colors.line、线宽 2，按缩放放大', () => {
    for (const seriesType of ['line', 'lineMarkers', 'step', 'area'] as const) {
      expect(strokes(draw({ seriesType }), line)).toEqual([2])
      expect(strokes(draw({ seriesType }, {}, 1.75), line)).toEqual([3.5])
    }
  })

  it('lineSeries 换线类图的线色，lineWidth 换线宽；原来的线色不再出现', () => {
    for (const seriesType of ['line', 'lineMarkers', 'step', 'area'] as const) {
      const calls = draw({ seriesType, lineWidth: 4 }, { lineSeries: '#336699' })
      expect(strokes(calls, '#336699')).toEqual([4])
      expect(strokes(calls, line)).toEqual([])
      expect(strokes(draw({ seriesType, lineWidth: 1 }, { lineSeries: '#336699' }, 2), '#336699')).toEqual([2])
    }
  })

  it('带标记折线的标记、面积图的渐变也跟着 lineSeries 走；标记不小于线宽', () => {
    const markers = draw({ seriesType: 'lineMarkers', lineWidth: 4 }, { lineSeries: '#336699' })
    const dots = markers.filter((call) => call.op === 'arc')
    expect(dots).toHaveLength(bars.length)
    expect(markers.filter((call) => call.op === 'fill' && call.fill === '#336699')).toHaveLength(bars.length)
    // 柱距 8px：标记半径本来是 2px；线宽 4 时不小于 4。
    expect(dots.every((call) => call.args[2] === 4)).toBe(true)
    const thin = draw({ seriesType: 'lineMarkers' })
    expect(thin.filter((call) => call.op === 'arc').every((call) => call.args[2] === 2)).toBe(true)
    const area = draw({ seriesType: 'area' }, { lineSeries: '#336699' })
    expect(area.filter((call) => call.op === 'addColorStop').map((call) => call.args[1])).toEqual([
      'rgba(51,102,153,0.28)',
      'rgba(51,102,153,0)',
    ])
    const plain = draw({ seriesType: 'area' })
    expect(plain.filter((call) => call.op === 'addColorStop').map((call) => call.args[1])).toEqual([
      'rgba(255,106,31,0.28)',
      'rgba(255,106,31,0)',
    ])
  })

  it('只管线类图：蜡烛、基线图不读 lineSeries 与 lineWidth', () => {
    const base = draw({ seriesType: 'candles' }).map((call) => call.op)
    expect(draw({ seriesType: 'candles', lineWidth: 4 }, { lineSeries: '#336699' }).map((call) => call.op)).toEqual(
      base,
    )
    const baseline = draw({ seriesType: 'baseline' })
    const changed = draw({ seriesType: 'baseline', lineWidth: 4 }, { lineSeries: '#336699' })
    expect(changed.map((call) => [call.op, call.stroke, call.width])).toEqual(
      baseline.map((call) => [call.op, call.stroke, call.width]),
    )
  })
})

describe('基线图的基准价', () => {
  const baseLine = (patch: Partial<ChartOptions>) => {
    const { ctx, calls } = recorder()
    drawMain(ctx, frame({ seriesType: 'baseline', maxima: 'off', ...patch }))
    // 基准那条虚线：moveTo(0, y) 接 lineTo(窗格宽, y)，y 是取整后加 0.5 的像素行。
    const move = calls.filter(
      (call) => call.op === 'moveTo' && call.args[0] === 0 && call.stroke === DEFAULT_OPTIONS.colors.axisLine,
    )
    return move.at(-1)!.args[1] as number
  }

  it('没给基准价，基准线在窗格正中；给了，就在价格轴上那个价的位置', () => {
    expect(baseLine({})).toBe(150.5)
    const view = frame()
    expect(baseLine({ baselinePrice: 95 })).toBe(Math.round(view.price.yOf(95)) + 0.5)
    expect(baseLine({ baselinePrice: 95 })).not.toBe(150.5)
  })
})

describe('一字板（开高低收同价，A 股涨停、跌停封死）', () => {
  const DAY = 86_400_000
  const WEEK = 7 * DAY
  const NEUTRAL = DEFAULT_OPTIONS.colors.prevClose
  const bar = (time: number, close: number, extra: Partial<Bar> = {}): Bar => ({
    time,
    open: close,
    high: close,
    low: close,
    close,
    volume: 10,
    ...extra,
  })
  const normal = (time: number, close: number): Bar => ({
    time,
    open: close - 0.2,
    high: close + 0.3,
    low: close - 0.4,
    close,
    volume: 10,
  })
  const draw = (series: Bar[], patch: DeepPartial<ChartOptions> = {}, spacing = 8, dpr = 1) => {
    const base = frame({ maxima: 'off', limitBoard: true, ...patch })
    base.time.setCount(series.length)
    base.time.barSpacing = spacing
    base.price.autoFit(
      Math.min(...series.map((b) => b.low)) - 1,
      Math.max(...series.map((b) => b.high)) + 1,
      series[0].close,
    )
    const view = { ...base, bars: series, layout: { ...base.layout, dpr } }
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    return { calls, view }
  }
  /** 第 index 根的一字横条（实体或简化画法里的那一笔）：高度 ≤ 9 的矩形，中心在这根的收盘价上。 */
  const bodyOf = (calls: Call[], view: Frame, index: number) => {
    const y = view.price.yOf(view.bars[index].close) * view.layout.dpr
    return calls.find(
      (call) =>
        (call.op === 'rect' || call.op === 'roundRect') &&
        (call.args[1] as number) <= y + 1 &&
        (call.args[1] as number) + (call.args[3] as number) >= y - 1 &&
        (call.args[3] as number) <= 9,
    )
  }
  const labelFill = (calls: Call[]) => calls.filter((call) => call.op === 'fill' && call.args.length === 0).at(-1)!.fill
  const UP = DEFAULT_OPTIONS.colors.up
  const DOWN = DEFAULT_OPTIONS.colors.down

  /** 上一根（日线）或上一个交易日最后一根（分钟线）收 prev，下一根（今天）一字 at：实体与现价标签的颜色。 */
  const colorOf = (prev: number, at: number, patch: DeepPartial<ChartOptions> = { intervalMs: DAY }) => {
    const intraday = patch.intervalMs === MIN
    const { calls, view } = draw([normal(intraday ? DAY - MIN : 0, prev), bar(intraday ? DAY + MIN : DAY, at)], patch)
    const body = bodyOf(calls, view, 1)?.fill
    expect(labelFill(calls), `${prev}→${at} 现价标签跟实体同色`).toBe(body)
    return body
  }

  it('日线：昨收 10，一字 11 是涨停涨色、9 是跌停跌色；蜡烛与现价标签同色', () => {
    expect(colorOf(10, 11)).toBe(UP)
    expect(colorOf(10, 9)).toBe(DOWN)
  })

  it('分钟线：昨收 10，今天连续两根分钟线都是 9，两根都跌色，现价标签也是（不跟上一根分钟比）', () => {
    const series = [normal(DAY - MIN, 10), bar(DAY + MIN, 9), bar(DAY + 2 * MIN, 9)]
    const { calls, view } = draw(series, { intervalMs: MIN })
    expect(bodyOf(calls, view, 1)?.fill).toBe(DOWN)
    expect(bodyOf(calls, view, 2)?.fill).toBe(DOWN)
    expect(labelFill(calls)).toBe(DOWN)
    expect(colorOf(10, 11, { intervalMs: MIN })).toBe(UP)
  })

  it('除权日：前收 20 每股送 1 股、参考价 10、一字 11：不在 20 的涨跌停价上，中性色，绝不画成跌（日线、分钟线都是）', () => {
    expect(colorOf(20, 11)).toBe(NEUTRAL)
    expect(colorOf(20, 11, { intervalMs: MIN })).toBe(NEUTRAL)
  })

  it('低价股、复权后只剩几分钱：一分钱就跨过两边的容差，方向仍以收盘比昨收为准，跌停不会画成涨', () => {
    expect(colorOf(0.09, 0.08)).toBe(DOWN)
    expect(colorOf(0.09, 0.1)).toBe(UP)
    expect(colorOf(0.1, 0.09, { intervalMs: DAY, limitTolerance: 0.02 })).toBe(DOWN)
    expect(colorOf(0.1, 0.11, { intervalMs: DAY, limitTolerance: 0.02 })).toBe(UP)
    expect(colorOf(0.09, 0.09)).toBe(NEUTRAL)
  })

  it('各档涨跌幅：ST 5%、创业板与科创板 20%、北交所 30%，四舍五入到分', () => {
    expect(colorOf(10, 10.5)).toBe(UP)
    expect(colorOf(10, 9.5)).toBe(DOWN)
    expect(colorOf(10, 12)).toBe(UP)
    expect(colorOf(10, 8)).toBe(DOWN)
    expect(colorOf(10, 13)).toBe(UP)
    expect(colorOf(10, 7)).toBe(DOWN)
    // 10.36 的 10% 是 11.396，到分是 11.40；
    expect(colorOf(10.36, 11.4)).toBe(UP)
    expect(colorOf(10.36, 9.32)).toBe(DOWN)
  })

  it('一字但没到板（普通的一字价）：中性色', () => {
    expect(colorOf(10, 10.3)).toBe(NEUTRAL)
    expect(colorOf(10, 10)).toBe(NEUTRAL)
    expect(colorOf(10, 11.5)).toBe(NEUTRAL)
  })

  it('容差：不复权差 1 分算到板、差 2 分不算；前后复权（limitTolerance 0.02）差 2 分也算', () => {
    expect(colorOf(10, 11.01)).toBe(UP)
    expect(colorOf(10, 11.02)).toBe(NEUTRAL)
    expect(colorOf(10, 11.02, { intervalMs: DAY, limitTolerance: 0.02 })).toBe(UP)
    expect(colorOf(10, 8.98, { intervalMs: DAY, limitTolerance: 0.02 })).toBe(DOWN)
    expect(colorOf(10, 11.03, { intervalMs: DAY, limitTolerance: 0.02 })).toBe(NEUTRAL)
  })

  it('周线、月线：不判涨跌停，收盘跟上一根的收盘比（涨色、跌色、相等中性）', () => {
    expect(colorOf(10, 10.3, { intervalMs: WEEK })).toBe(UP)
    expect(colorOf(10, 9.7, { intervalMs: WEEK })).toBe(DOWN)
    expect(colorOf(10, 10, { intervalMs: WEEK })).toBe(NEUTRAL)
    const month = draw([normal(0, 100), bar(31 * DAY, 105)], { intervalMs: null, dayBars: true })
    expect(bodyOf(month.calls, month.view, 1)?.fill).toBe(UP)
  })

  it('没有上一根收盘（新股首日、第一根）：中性色，不猜涨跌；现价标签同色', () => {
    for (const patch of [{ intervalMs: DAY }, { intervalMs: MIN }, { intervalMs: WEEK }]) {
      const { calls, view } = draw([bar(DAY, 9)], patch)
      expect(bodyOf(calls, view, 0)?.fill, JSON.stringify(patch)).toBe(NEUTRAL)
      expect(labelFill(calls), JSON.stringify(patch)).toBe(NEUTRAL)
    }
  })

  it('缩小后的简化画法（柱距 2 和 1.5）：一字跌停仍是跌色、涨停仍是涨色，至少 3 个 CSS 像素高', () => {
    for (const spacing of [2, 1.5]) {
      for (const [at, color] of [
        [95, DOWN],
        [105, UP],
      ] as const) {
        const { calls, view } = draw([normal(0, 100), bar(DAY, at)], { intervalMs: DAY }, spacing)
        const body = bodyOf(calls, view, 1)
        expect(body?.fill, `${spacing} ${at}`).toBe(
          color === UP ? DEFAULT_OPTIONS.colors.upWick : DEFAULT_OPTIONS.colors.downWick,
        )
        expect(body?.args[3] as number).toBeGreaterThanOrEqual(3)
      }
    }
  })

  it('别的市场（不开 limitBoard，加密等）：一字线颜色、高度、现价线画法跟改之前一样', () => {
    // 前一根收 92，下一根开高低收都是 91。原来的规则：开收比，开收相同算涨；实体 1 个 CSS 像素高；现价线一整条、画在 K 线后面。
    for (const spacing of [8, 2]) {
      const series = [normal(0, 92), bar(DAY, 91)]
      const { calls, view } = draw(series, { intervalMs: DAY, limitBoard: false }, spacing)
      const y = Math.round(view.price.yOf(91)) + 0.5
      const body = bodyOf(calls, view, 1)!
      expect(body.fill, `${spacing}`).toBe(spacing === 8 ? UP : DEFAULT_OPTIONS.colors.upWick)
      expect(body.args[3], `${spacing} 高`).toBe(1)
      expect(labelFill(calls)).toBe(UP)
      const line = calls.filter((call) => call.op === 'lineTo' && call.args[1] === y)
      expect(line, `${spacing} 现价线`).toHaveLength(1)
      expect(line[0].args[0]).toBe(400)
      // 现价线在 K 线之后画。
      expect(calls.indexOf(line[0])).toBeGreaterThan(calls.indexOf(body))
    }
  })

  it('至少 3 个 CSS 像素高：dpr 1 是 3，dpr 2 是 6，跟别的实体同宽', () => {
    for (const [dpr, height] of [
      [1, 3],
      [2, 6],
    ] as const) {
      const { calls, view } = draw([normal(0, 100), bar(DAY, 105)], { intervalMs: DAY }, 8, dpr)
      expect(bodyOf(calls, view, 1)?.args[3]).toBe(height)
    }
  })

  it('最后一根正好在现价线上：现价线先画、K 线后画，并且线在一字左右断开', () => {
    const { calls, view } = draw([normal(0, 100), bar(DAY, 105)], { intervalMs: DAY })
    const y = Math.round(view.price.yOf(105)) + 0.5
    const segments = calls
      .map((call, index) => ({ call, index }))
      .filter(({ call }) => call.op === 'lineTo' && call.args[1] === y)
    expect(segments).toHaveLength(2)
    const x = view.time.xOf(1)
    const [left, right] = segments.map(({ call }) => call.args[0] as number)
    expect(left).toBeLessThan(x - 2)
    const moves = calls
      .filter((call) => call.op === 'moveTo' && call.args[1] === y)
      .map((call) => call.args[0] as number)
    expect(moves[0]).toBe(0)
    expect(moves[1]).toBeGreaterThan(x + 2)
    expect(right).toBe(400)
    const body = bodyOf(calls, view, 1)!
    expect(calls.findIndex((call) => call === body)).toBeGreaterThan(segments[1].index)
  })

  it('最后一根不是一字：现价线整条不断', () => {
    const { calls, view } = draw([bar(0, 100), normal(DAY, 105)], { intervalMs: DAY })
    const y = Math.round(view.price.yOf(105)) + 0.5
    expect(calls.filter((call) => call.op === 'lineTo' && call.args[1] === y)).toHaveLength(1)
  })
})

describe('现价线的颜色与线型', () => {
  const draw = (patch: Partial<ChartOptions> = {}, colors: Partial<ChartOptions['colors']> = {}) => {
    const { ctx, calls } = recorder()
    const view = frame({ maxima: 'off', ...patch })
    drawMain(ctx, { ...view, options: mergeOptions(view.options, { colors }) })
    return calls
  }
  /** 现价线：横贯整个绘图区（0 → 400）的那一笔 moveTo / lineTo 之后的描边。 */
  const lastLine = (calls: Call[]) => {
    const at = calls.findIndex((call) => call.op === 'lineTo' && call.args[0] === 400)
    const stroke = calls.slice(at).find((call) => call.op === 'stroke')!
    const dash = calls
      .slice(0, at)
      .filter((call) => call.op === 'setLineDash')
      .at(-1)!.args[0]
    return { color: stroke.stroke, width: stroke.width, dash }
  }
  /** 价格轴上现价标签的底色：画标签外形之后的第一笔 fill。 */
  const labelFill = (calls: Call[]) => calls.filter((call) => call.op === 'fill' && call.args.length === 0).at(-1)!.fill

  it('默认：线与标签都跟最新一根的涨跌色（这里最新一根涨），虚线 2 + 3，1px', () => {
    const calls = draw()
    expect(lastLine(calls)).toEqual({ color: DEFAULT_OPTIONS.colors.up, width: 1, dash: [2, 3] })
    expect(labelFill(calls)).toBe(DEFAULT_OPTIONS.colors.up)
  })

  it('colors.lastPrice 给了：线与价格轴上的现价标签都用它，涨跌色不再用；标签字色跟着底色挑', () => {
    const calls = draw({}, { lastPrice: '#336699' })
    expect(lastLine(calls).color).toBe('#336699')
    expect(labelFill(calls)).toBe('#336699')
    expect(calls.some((call) => call.op === 'fillText' && call.args[0] === '99.00' && call.fill === '#ffffff')).toBe(
      true,
    )
    const pale = draw({}, { lastPrice: '#f0e68c' })
    expect(pale.some((call) => call.op === 'fillText' && call.args[0] === '99.00' && call.fill === '#141311')).toBe(
      true,
    )
    // 最新一根跌了，也还是这个颜色。
    const falling = frame({ maxima: 'off' })
    const down: Bar = { time: 2 * MIN, open: 100, high: 101, low: 90, close: 92, volume: 1 }
    expect(lastPriceColor(falling.options, [down])).toBe(DEFAULT_OPTIONS.colors.down)
    expect(lastPriceColor(mergeOptions(falling.options, { colors: { lastPrice: '#336699' } }), [down])).toBe('#336699')
  })

  it('lineStyle：实线没有间隔，虚线 2 + 3，点线 1 + 2；线宽不变', () => {
    const style = (lineStyle: ChartOptions['lastPrice']['lineStyle']) =>
      lastLine(draw({ lastPrice: { ...DEFAULT_OPTIONS.lastPrice, lineStyle } }))
    expect(style('solid')).toMatchObject({ width: 1, dash: [] })
    expect(style('dashed')).toMatchObject({ width: 1, dash: [2, 3] })
    expect(style('dotted')).toMatchObject({ width: 1, dash: [1, 2] })
  })

  it('线关着（只开标签）时不画线，lineStyle 没有可画的；颜色照样管标签', () => {
    const calls = draw(
      { lastPrice: { ...DEFAULT_OPTIONS.lastPrice, label: 'label', lineStyle: 'solid' } },
      { lastPrice: '#336699' },
    )
    // 现价线是图上唯一画虚线的（描边前总要设一次线型）。
    expect(calls.some((call) => call.op === 'setLineDash')).toBe(false)
    expect(labelFill(calls)).toBe('#336699')
  })
})

describe('极值与最高最低价', () => {
  const texts = (calls: Call[]) => calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
  const dots = (calls: Call[]) => calls.filter((call) => call.op === 'arc')
  const boxes = (calls: Call[]) => calls.filter((call) => call.op === 'roundRect')

  it('默认标出可见范围的最高价与最低价：圆点落在最高（最低）价上，引线连到价格框', () => {
    const { ctx, calls } = recorder()
    const view = frame()
    drawMain(ctx, view)
    expect(dots(calls)).toHaveLength(2)
    const off = recorder()
    drawMain(off.ctx, frame({ maxima: 'off' }))
    const count = (list: unknown[], text: string) => list.filter((item) => item === text).length
    expect(count(texts(calls), '110.00')).toBe(count(texts(off.calls), '110.00') + 1)
    expect(count(texts(calls), '90.00')).toBe(count(texts(off.calls), '90.00') + 1)
    const [high] = dots(calls)
    expect(Math.abs((high.args[1] as number) - view.price.yOf(110))).toBeLessThan(1)
  })

  it('价格框标在点的左边；离左边不到 100px 时改标在右边', () => {
    const left = recorder()
    drawMain(left.ctx, frame())
    expect(boxes(left.calls)).toHaveLength(2)
    for (const [index, box] of boxes(left.calls).entries())
      expect((box.args[0] as number) + (box.args[2] as number)).toBeLessThan(dots(left.calls)[index].args[0] as number)
    const right = recorder()
    const view = frame()
    view.time.rightOffset = 45
    drawMain(right.ctx, view)
    expect(boxes(right.calls)).toHaveLength(2)
    for (const [index, box] of boxes(right.calls).entries())
      expect(box.args[0] as number).toBeGreaterThan(dots(right.calls)[index].args[0] as number)
  })

  it('价格写全，不缩成 K', () => {
    const { ctx, calls } = recorder()
    const view = frame()
    const big = bars.map((bar) => ({
      ...bar,
      open: bar.open * 1000,
      high: bar.high * 1000,
      low: bar.low * 1000,
      close: bar.close * 1000,
    }))
    view.price.autoFit(90_000, 110_000, 108_000)
    drawMain(ctx, { ...view, bars: big })
    expect(texts(calls)).toEqual(expect.arrayContaining(['110000.00', '90000.00']))
  })

  it('关掉就不标', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, frame({ maxima: 'off' }))
    expect(dots(calls)).toHaveLength(0)
  })

  it('价格轴「最高 / 最低」：标签带名字，线是虚线；默认不显示', () => {
    const shown = recorder()
    drawMain(shown.ctx, frame({ highLow: 'both' }))
    expect(texts(shown.calls)).toEqual(expect.arrayContaining(['High', 'Low']))
    const dashes = (calls: Call[]) =>
      calls.filter((call) => call.op === 'setLineDash' && (call.args[0] as number[]).length > 0).length
    const hidden = recorder()
    drawMain(hidden.ctx, frame())
    expect(texts(hidden.calls)).not.toContain('High')
    expect(dashes(shown.calls)).toBe(dashes(hidden.calls) + 2)
  })

  it('价格轴「最高 / 最低」的名字：localization.labels 的返回值盖掉英文默认；返回 undefined 的回到默认', () => {
    const labelsOf = (labels: (id: string) => string | undefined) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, frame({ highLow: 'both', localization: { labels } }))
      return texts(calls)
    }
    const zh = labelsOf((id) => ({ 'line.high': '最高', 'line.low': '最低' })[id])
    expect(zh).toEqual(expect.arrayContaining(['最高', '最低']))
    expect(zh).not.toContain('High')
    const half = labelsOf((id) => (id === 'line.high' ? '最高' : undefined))
    expect(half).toContain('最高')
    expect(half).toContain('Low')
  })

  it('价格轴「最高 / 最低」的颜色：没给时最高涨色、最低跌色，给了两条都用它', () => {
    const fills = (colors?: Partial<ChartOptions['colors']>) => {
      const { ctx, calls } = recorder()
      const base = frame({ highLow: 'label' })
      drawMain(ctx, { ...base, options: { ...base.options, colors: { ...base.options.colors, ...colors } } })
      return calls.filter((call) => call.op === 'fill').map((call) => call.fill)
    }
    expect(fills()).toEqual(expect.arrayContaining([DEFAULT_OPTIONS.colors.up, DEFAULT_OPTIONS.colors.down]))
    const custom = fills({ highLow: '#abcdef' })
    expect(custom.filter((fill) => fill === '#abcdef')).toHaveLength(2)
  })
})

describe('动效', () => {
  it('现价标签换色：新底色上叠一层按进度淡出的旧底色', () => {
    const { ctx, calls } = recorder()
    const alphas: unknown[] = []
    const proxy = new Proxy(ctx, {
      get: (target, key) =>
        key === 'fill'
          ? (...args: unknown[]) => {
              alphas.push([target.fillStyle, target.globalAlpha])
              return (target.fill as (...a: unknown[]) => void)(...args)
            }
          : Reflect.get(target, key),
      set: (target, key, value) => Reflect.set(target, key, value),
    })
    drawMain(proxy, { ...frame(), labelFade: { from: '#123456', progress: 0.25 } })
    expect(alphas).toContainEqual(['#123456', 0.75])
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toContain('99.00')
  })

  it('补历史淡入：刚补进来的那段盖一层半透明背景', () => {
    // 遮罩用背景色整块填、按 globalAlpha 叠：比不淡入时多一块背景色的 fillRect。
    const filled = (reveal?: { before: number; alpha: number }) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, { ...frame(), reveal })
      return calls.filter((call) => call.op === 'fillRect' && call.fill === DEFAULT_OPTIONS.colors.background).length
    }
    expect(filled({ before: 2, alpha: 0.5 })).toBe(filled() + 1)
  })

  it('刻度带透明度：淡出中的标签按它的透明度画', () => {
    const { ctx, calls } = recorder()
    const alphas: unknown[] = []
    const proxy = new Proxy(ctx, {
      get: (target, key) =>
        key === 'fillText'
          ? (...args: unknown[]) => {
              alphas.push(target.globalAlpha)
              return (target.fillText as (...a: unknown[]) => void)(...args)
            }
          : Reflect.get(target, key),
      set: (target, key, value) => Reflect.set(target, key, value),
    })
    // 105 离现价标签（99）够远，不会被它盖住而不画。
    drawMain(proxy, { ...frame(), ticks: { price: [[{ price: 105, alpha: 0.25 }]], time: [] } })
    expect(alphas).toContain(0.25)
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toContain('105.00')
  })
})

describe('十字线层', () => {
  it('价格标签与完整时间', () => {
    const { ctx, calls } = recorder()
    drawOverlay(ctx, frame(), { index: 1, y: 150 })
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    expect(texts).toContain('Thu 1970-01-01 00:01')
    expect(texts.some((text) => /^\d+\.\d{2}$/.test(String(text)))).toBe(true)
  })

  it('时间标签下面一行小字写离「现在」多久（现在是 frame.now，回放时宿主给回放时刻）', () => {
    const relative = (now: number) => {
      const { ctx, calls } = recorder()
      drawOverlay(ctx, frame({}, now), { index: 1, y: null })
      const texts = calls.filter((call) => call.op === 'fillText').map((call) => String(call.args[0]))
      return texts.slice(texts.indexOf('Thu 1970-01-01 00:01'))
    }
    // 柱的时间是 60 秒，现在 2 分 15 秒：1 分 15 秒前。
    expect(relative(2 * MIN + 15_000)).toEqual(['Thu 1970-01-01 00:01', '1 minute 15 seconds ago'])
    expect(relative(MIN + 30_000)).toEqual(['Thu 1970-01-01 00:01', 'now'])
    expect(relative(60_000 + 3 * 3_600_000)[1]).toBe('3 hours ago')
    // 现在在柱的前面（柱在未来）：写「后」。
    expect(relative(0)[1]).toBe('in 1 minute')
  })

  it('localization.locale 管十字线的星期与「多久之前」：zh-CN 写中文，en-US 写英文', () => {
    const texts = (locale: string) => {
      const { ctx, calls } = recorder()
      drawOverlay(ctx, frame({ localization: { locale } }, 2 * MIN + 15_000), { index: 1, y: null })
      return calls.filter((call) => call.op === 'fillText').map((call) => String(call.args[0]))
    }
    expect(texts('zh-CN')).toEqual(expect.arrayContaining(['周四 1970-01-01 00:01', '1分钟 15秒钟前']))
    expect(texts('en-US')).toEqual(expect.arrayContaining(['Thu 1970-01-01 00:01', '1 minute 15 seconds ago']))
  })

  it('时间标签两行都在时间轴那一块里：底板高度还是时间轴的高度，小字比第一行小、颜色淡一档', () => {
    const { ctx, calls } = recorder()
    drawOverlay(ctx, frame({ maxima: 'off' }), { index: 1, y: null })
    const plate = calls.find((call) => call.op === 'fillRect' && call.args[1] === 300)!
    expect(plate.args[3]).toBe(28)
    const texts = calls.filter((call) => call.op === 'fillText')
    expect(texts).toHaveLength(2)
    const [clock, ago] = texts
    expect(Number(clock.args[2])).toBeGreaterThan(300)
    expect(Number(ago.args[2])).toBeGreaterThan(Number(clock.args[2]))
    expect(Number(ago.args[2])).toBeLessThan(328)
    expect(ago.fill).not.toBe(clock.fill)
    expect(String(ago.font)).not.toBe(String(clock.font))
  })

  it('只有竖线（宿主摆的十字线没给价格）：竖线和时间标签在，横线和价格标签没有', () => {
    const withPrice = recorder()
    drawOverlay(withPrice.ctx, frame(), { index: 1, y: 150 })
    const verticalOnly = recorder()
    drawOverlay(verticalOnly.ctx, frame(), { index: 1, y: null })
    const lines = (calls: { op: string }[]) => calls.filter((call) => call.op === 'lineTo').length
    // 有价格：竖线、横线，还有价格标签的外框；没有价格：只有一条竖线。
    expect(lines(withPrice.calls)).toBeGreaterThan(2)
    expect(lines(verticalOnly.calls)).toBe(1)
    const texts = verticalOnly.calls.filter((call) => call.op === 'fillText').map((call) => String(call.args[0]))
    expect(texts).toContain('Thu 1970-01-01 00:01')
    expect(texts.some((text) => /^\d+\.\d{2}$/.test(text))).toBe(false)
  })

  it('线宽与线型：默认 1px 虚线 4 + 4，跟加选项之前画的一样；实线没有间隔，点线 1 + 2；都按线宽和缩放放大', () => {
    const crosshairStroke = (patch: Partial<ChartOptions['crosshair']>, dpr = 1) => {
      const { ctx, calls } = recorder()
      const view = frame({ crosshair: { ...DEFAULT_OPTIONS.crosshair, ...patch } })
      drawOverlay(ctx, { ...view, layout: { ...view.layout, dpr } }, { index: 1, y: 150 })
      return {
        width: calls.find((call) => call.op === 'stroke')!.width,
        dash: calls.find((call) => call.op === 'setLineDash')!.args[0],
      }
    }
    expect(crosshairStroke({})).toEqual({ width: 1, dash: [4, 4] })
    // 1.75 倍：线宽取整到 1 个设备像素，虚线 7 + 7（4 × 1.75）。
    expect(crosshairStroke({}, 1.75)).toEqual({ width: 1, dash: [7, 7] })
    expect(crosshairStroke({ width: 3 })).toEqual({ width: 3, dash: [12, 12] })
    expect(crosshairStroke({ width: 3, style: 'solid' })).toEqual({ width: 3, dash: [] })
    expect(crosshairStroke({ width: 2, style: 'dotted' }, 2)).toEqual({ width: 4, dash: [4, 8] })
  })

  it('十字线用 colors.crosshair 的颜色画（透明度写在颜色里）', () => {
    const color = 'rgba(10,200,30,0.5)'
    const { ctx, calls } = recorder()
    const view = frame()
    drawOverlay(
      ctx,
      { ...view, options: mergeOptions(view.options, { colors: { crosshair: color } }) },
      { index: 1, y: 150 },
    )
    expect(calls.find((call) => call.op === 'stroke')!.stroke).toBe(color)
  })

  it('标签的颜色：默认用 crosshairLabel / crosshairLabelText；crosshairAxisLabel / crosshairAxisLabelText 给了就换成它们（价格标签与时间标签）', () => {
    const paint = (colors: Partial<ChartOptions['colors']> = {}) => {
      const { ctx, calls } = recorder()
      const view = frame({ maxima: 'off' })
      drawOverlay(ctx, { ...view, options: mergeOptions(view.options, { colors }) }, { index: 1, y: 150 })
      return {
        // 价格标签的胶囊是一笔 fill，时间标签是时间轴那一行（y = 300）上的 fillRect；字都是 fillText。
        price: calls.filter((call) => call.op === 'fill' && call.args.length === 0).map((call) => call.fill),
        time: calls.filter((call) => call.op === 'fillRect' && call.args[1] === 300).map((call) => call.fill),
        // 价格标签的字、时间标签的第一行；时间标签第二行（离现在多久）是同一个字色淡到 62%，另外断言。
        texts: calls
          .filter((call) => call.op === 'fillText')
          .map((call) => call.fill)
          .slice(0, 2),
        ago: calls.filter((call) => call.op === 'fillText').map((call) => call.fill)[2],
      }
    }
    const { crosshairLabel, crosshairLabelText } = DEFAULT_OPTIONS.colors
    const dim = (color: string) => withAlpha(color, 0.62)
    expect(paint()).toEqual({
      price: [crosshairLabel],
      time: [crosshairLabel],
      texts: [crosshairLabelText, crosshairLabelText],
      ago: dim(crosshairLabelText),
    })
    const custom = paint({ crosshairAxisLabel: '#336699', crosshairAxisLabelText: '#ffcc00' })
    expect(custom).toEqual({
      price: ['#336699'],
      time: ['#336699'],
      texts: ['#ffcc00', '#ffcc00'],
      ago: dim('#ffcc00'),
    })
    // 底色与字色各管各的。
    expect(paint({ crosshairAxisLabel: '#336699' })).toEqual({
      price: ['#336699'],
      time: ['#336699'],
      texts: [crosshairLabelText, crosshairLabelText],
      ago: dim(crosshairLabelText),
    })
    expect(paint({ crosshairAxisLabelText: '#ffcc00' })).toEqual({
      price: [crosshairLabel],
      time: [crosshairLabel],
      texts: ['#ffcc00', '#ffcc00'],
      ago: dim('#ffcc00'),
    })
    // 老用法不变：只改 crosshairLabel / crosshairLabelText（它们没被新选项盖住）照样生效。
    expect(paint({ crosshairLabel: '#101010', crosshairLabelText: '#fefefe' })).toEqual({
      price: ['#101010'],
      time: ['#101010'],
      texts: ['#fefefe', '#fefefe'],
      ago: dim('#fefefe'),
    })
  })

  it('十字线标签的新颜色不动图上别的标签：极值标注的底与字、动量箭头仍用 crosshairLabel / crosshairLabelText', () => {
    const used = (colors: Partial<ChartOptions['colors']>) => {
      const { ctx, calls } = recorder()
      const view = frame({ maxima: 'basic' })
      drawMain(ctx, { ...view, options: mergeOptions(view.options, { colors }) })
      return calls.flatMap((call) => [call.fill, call.stroke]).map(String)
    }
    const colors = { crosshairAxisLabel: '#336699', crosshairAxisLabelText: '#ffcc00' }
    const seen = used(colors)
    expect(seen).not.toContain('#336699')
    expect(seen).not.toContain('#ffcc00')
    // 极值标注的字与引线用的是 crosshairLabelText，没被换掉；换 crosshairLabelText 才会变。
    expect(seen).toContain(DEFAULT_OPTIONS.colors.crosshairLabelText)
    expect(used({ crosshairLabelText: '#fefefe' })).toContain('#fefefe')
  })

  it('箭头（hidden）、圆点（dot）不画十字线（上层只清空，没有可见的笔画）；十字线（normal）画', () => {
    for (const mode of ['hidden', 'dot'] as const) {
      const { ctx, calls } = recorder()
      drawOverlay(ctx, frame({ crosshair: { ...DEFAULT_OPTIONS.crosshair, mode } }), { index: 1, y: 150 })
      expect(calls[0].op).toBe('clearRect')
      expect(calls.filter((call) => ['stroke', 'fill', 'fillRect', 'fillText'].includes(call.op))).toEqual([])
    }
    const shown = recorder()
    drawOverlay(shown.ctx, frame({ crosshair: { ...DEFAULT_OPTIONS.crosshair, mode: 'normal' } }), { index: 1, y: 150 })
    expect(shown.calls.filter((call) => call.op === 'stroke').length).toBeGreaterThan(0)
  })
})

describe('窗格', () => {
  const rsi: StudyOutput = {
    plots: [{ key: 'rsi', title: 'RSI', kind: 'line', values: [null, 40, 62.5], color: '#9a6fe0' }],
    bands: [],
    levels: [{ value: 70, color: 'gray', dashed: true }],
    levelBands: [{ from: 30, to: 70, color: 'violet' }],
  }
  function withPanes(): Frame {
    const base = frame()
    const studyPrice = new PriceScale({
      mode: 'normal',
      inverted: false,
      autoScale: true,
      marginTop: 0.1,
      marginBottom: 0.1,
    })
    studyPrice.setHeight(99)
    studyPrice.autoFit(30, 70, 30)
    const panes: PaneView[] = [
      {
        id: 'main',
        top: 0,
        height: 200,
        price: base.price,
        format: (value) => value.toFixed(2),
        main: true,
        collapsed: false,
        studies: [],
      },
      {
        id: 'rsi',
        top: 201,
        height: 99,
        price: studyPrice,
        format: (value) => formatValue(value, 2),
        main: false,
        collapsed: false,
        studies: [{ id: 'rsi', name: 'RSI', output: rsi, visible: true }],
      },
    ]
    base.price.setHeight(200)
    return { ...base, panes }
  }

  it('可画层的 overlayValues：主图叠加指标的线、阶梯、圆点在那一根的值，跳过空值、NaN、隐藏的和柱状图；副图那格是空', () => {
    const plot = (
      key: string,
      kind: 'line' | 'step' | 'circles' | 'histogram',
      values: (number | null)[],
      offset = 0,
    ) => ({
      key,
      title: key,
      kind,
      values,
      color: '#fff',
      offset,
    })
    const output: StudyOutput = {
      plots: [
        plot('ma', 'line', [10, 11, Number.NaN, 13]),
        plot('up', 'step', [20, null, 22, 23]),
        plot('dot', 'circles', [30, 31, 32, 33], 1),
        plot('vol', 'histogram', [40, 41, 42, 43]),
      ],
      bands: [],
      levels: [],
      levelBands: [],
    }
    const view = withPanes()
    const main = (visible: boolean): Frame => ({
      ...view,
      panes: [{ ...view.panes![0], studies: [{ id: 'bundle', name: 'x', output, visible }] }, view.panes![1]],
    })
    const { ctx } = recorder()
    const at = (frame: Frame, pane: number, index: number) =>
      primitiveScope(ctx, frame, frame.panes![pane]).overlayValues(index)
    expect(at(main(true), 0, 1)).toEqual([11, 30])
    expect(at(main(true), 0, 2)).toEqual([22, 31])
    expect(at(main(true), 0, 0)).toEqual([10, 20])
    expect(at(main(true), 0, 9)).toEqual([])
    expect(at(main(false), 0, 1)).toEqual([])
    const sub = { ...view, panes: [view.panes![0], { ...view.panes![1], studies: main(true).panes![0].studies }] }
    expect(at(sub, 1, 1)).toEqual([])
  })

  it('副图在自己那格画：平移到格顶，画区间底色、水平线、线，价格轴上有最新值标签', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, withPanes())
    expect(calls.some((call) => call.op === 'translate' && call.args[1] === 201)).toBe(true)
    expect(calls.some((call) => call.op === 'fillRect' && call.fill === 'violet')).toBe(true)
    expect(calls.some((call) => call.op === 'stroke' && call.stroke === '#9a6fe0')).toBe(true)
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toContain('62.50')
  })

  it('放着序列的副图：序列画在副图那一格（平移到格顶），不画在主图上；最新值标在副图自己的价格轴上', () => {
    const base = withPanes()
    const own = new PriceScale({ mode: 'normal', inverted: false, autoScale: true, marginTop: 0.1, marginBottom: 0.1 })
    own.setHeight(99)
    own.autoFit(1000, 2000, 1000)
    const panes: PaneView[] = [
      base.panes![0],
      { ...base.panes![1], id: 'cmp', price: own, format: (value) => value.toFixed(1), studies: [] },
    ]
    const point = (index: number, close: number) => ({
      index,
      bar: { time: index * MIN, open: close, high: close, low: close, close, volume: 1 },
    })
    const view: SeriesView = {
      id: 's',
      pane: 'cmp',
      type: 'line',
      price: own,
      color: '#12ab34',
      up: '#00aa00',
      down: '#aa0000',
      points: [point(0, 1200), point(2, 1800)],
      label: { price: 1800, text: '1800.5', background: '#12ab34', axis: 'primary' },
    }
    const strokes = (series: SeriesView[]) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, { ...base, panes, series })
      const stroke = calls.findIndex((call) => call.op === 'stroke' && call.stroke === '#12ab34')
      const shifts = calls.slice(0, stroke).filter((call) => call.op === 'translate' && call.args[0] === 0)
      return { calls, stroke, top: shifts[shifts.length - 1]?.args[1] }
    }
    const inPane = strokes([view])
    expect(inPane.stroke).toBeGreaterThan(-1)
    expect(inPane.top).toBe(201)
    expect(inPane.calls.filter((call) => call.op === 'stroke' && call.stroke === '#12ab34')).toHaveLength(1)
    expect(inPane.calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toContain('1800.5')
    // 同一条序列没有指到副图（pane 为 null）时画在主图，不平移到副图格顶。
    expect(strokes([{ ...view, pane: null }]).top).not.toBe(201)
  })

  it('指标标签：默认只写值；名称与值都开，名字作值标签的标题；只开名称是一块只写名字的标签；都关一块都没有', () => {
    const labels = (studyLabels: { name: boolean; value: boolean }) => {
      const { ctx, calls } = recorder()
      const base = withPanes()
      drawMain(ctx, { ...base, options: { ...base.options, studyLabels } })
      return calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    }
    const both = labels({ name: true, value: true })
    expect(labels({ name: false, value: true })).toContain('62.50')
    expect(labels({ name: false, value: true })).not.toContain('RSI')
    expect(both).toEqual(expect.arrayContaining(['RSI', '62.50']))
    const nameOnly = labels({ name: true, value: false })
    expect(nameOnly).toContain('RSI')
    expect(nameOnly).not.toContain('62.50')
    const hidden = labels({ name: false, value: false })
    expect(hidden).not.toContain('RSI')
    expect(hidden).not.toContain('62.50')
  })

  it('一个指标有几条线时，名字后面跟这条线的名字（线名就是短名的不重复）', () => {
    const output: StudyOutput = {
      plots: [
        { key: 'macd', title: 'DIF', kind: 'line', values: [1, 2], color: 'red' },
        { key: 'hist', title: '柱', kind: 'histogram', values: [1, 3], color: 'green' },
      ],
      bands: [],
      levels: [],
      levelBands: [],
    }
    const study = { name: 'MACD', output }
    expect(output.plots.map((plot) => studyLabelName(study, plot))).toEqual(['MACD DIF', 'MACD 柱'])
    // 线名就是短名时不重复写。
    const same: StudyOutput = { ...output, plots: [{ ...output.plots[0], title: 'MACD' }, output.plots[1]] }
    expect(same.plots.map((plot) => studyLabelName({ name: 'MACD', output: same }, plot))).toEqual(['MACD', 'MACD 柱'])
    expect(studyLabelName({ name: 'RSI', output: rsi }, rsi.plots[0])).toBe('RSI')
  })

  it('收成细条的副图不画内容：没有线、区间底色和价格轴上的值，分隔线还在；展开的格照画', () => {
    const base = withPanes()
    const open = recorder()
    drawMain(open.ctx, base)
    const strip = recorder()
    drawMain(strip.ctx, { ...base, panes: [base.panes![0], { ...base.panes![1], collapsed: true }] })
    expect(open.calls.some((call) => call.op === 'stroke' && call.stroke === '#9a6fe0')).toBe(true)
    expect(strip.calls.some((call) => call.op === 'stroke' && call.stroke === '#9a6fe0')).toBe(false)
    expect(strip.calls.some((call) => call.op === 'fillRect' && call.fill === 'violet')).toBe(false)
    expect(strip.calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).not.toContain('62.50')
    // 主图那一格没受影响：K 线还在画。
    expect(strip.calls.filter((call) => call.op === 'fillText').length).toBeGreaterThan(0)
    const separators = (calls: typeof open.calls) =>
      calls.filter((call) => call.op === 'fillRect' && call.args[1] === 200).length
    expect(separators(strip.calls)).toBe(separators(open.calls))
    expect(separators(strip.calls)).toBeGreaterThan(0)
  })

  it('副图里的蜡烛（ATAS 的 Delta 蜡烛）：按开收用涨跌色，给了颜色的那根用它，收是空的那根不画；线可以按段换色', () => {
    const base = withPanes()
    const delta: StudyOutput = {
      plots: [
        {
          key: 'delta',
          title: 'Delta',
          kind: 'candles',
          values: [5, -4, null],
          color: 'green',
          colors: [null, '#ffa500', null],
          ohlc: { open: [0, 0, 0], high: [6, 1, 0], low: [-1, -4, 0] },
        },
        { key: 'cvd', title: 'CVD', kind: 'line', values: [1, 2, -1], color: 'green', colors: ['up', 'up', 'down'] },
      ],
      bands: [],
      levels: [],
      levelBands: [],
    }
    const scale = base.panes![1].price
    scale.autoFit(-5, 7, 0)
    const panes = [
      base.panes![0],
      { ...base.panes![1], studies: [{ id: 'delta', name: 'Delta', output: delta, visible: true }] },
    ]
    const { ctx, calls } = recorder()
    drawMain(ctx, { ...base, panes })
    const bodies = calls.filter((call) => call.op === 'roundRect' || call.op === 'rect').length
    expect(bodies).toBeGreaterThan(0)
    const fills = calls.filter((call) => call.op === 'fill').map((call) => call.fill)
    expect(fills).toContain(DEFAULT_OPTIONS.colors.up)
    expect(fills).toContain('#ffa500')
    // 线按段：第二段（到 2）用 up，第三段（到 −1）用 down
    const strokes = calls.filter((call) => call.op === 'stroke').map((call) => call.stroke)
    expect(strokes).toEqual(expect.arrayContaining(['up', 'down']))
  })

  it('副图指标的主图标注画在主图上：点画在主图，K 线按它涂色；隐藏了就不画', () => {
    const base = withPanes()
    const output: StudyOutput = {
      ...rsi,
      marks: { dots: [{ index: 1, price: 105, color: 'dot', size: 8 }], barColors: [null, 'paint', null] },
    }
    const panes = [base.panes![0], { ...base.panes![1], studies: [{ id: 'rsi', name: 'RSI', output, visible: true }] }]
    const shown = recorder()
    drawMain(shown.ctx, { ...base, panes })
    expect(shown.calls.some((call) => call.op === 'fill' && call.fill === 'dot')).toBe(true)
    expect(shown.calls.some((call) => call.op === 'fill' && call.fill === 'paint')).toBe(true)
    const hidden = recorder()
    drawMain(hidden.ctx, {
      ...base,
      panes: [base.panes![0], { ...panes[1], studies: [{ id: 'rsi', name: 'RSI', output, visible: false }] }],
    })
    expect(hidden.calls.some((call) => call.fill === 'dot' || call.fill === 'paint')).toBe(false)
  })

  it('隐藏的指标不画', () => {
    const frame = withPanes()
    const hidden = {
      ...frame,
      panes: frame.panes!.map((pane) => ({
        ...pane,
        studies: pane.studies.map((study) => ({ ...study, visible: false })),
      })),
    }
    const { ctx, calls } = recorder()
    drawMain(ctx, hidden)
    expect(calls.some((call) => call.op === 'stroke' && call.stroke === '#9a6fe0')).toBe(false)
  })

  it('十字线在副图里：价格标签用副图的格式，横线只画一条', () => {
    const { ctx, calls } = recorder()
    drawOverlay(ctx, withPanes(), { index: 1, y: 250 })
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => String(call.args[0]))
    expect(texts.some((text) => /^\d{2}\.\d{2}$/.test(text))).toBe(true)
    expect(calls.filter((call) => call.op === 'moveTo' && call.args[0] === 0).length).toBe(1)
  })

  it('窗格分隔线：默认跟坐标轴线同色；colors.paneSeparator 单独设，坐标轴线不受影响；左价格轴上接过来的那段也一样', () => {
    const withLeft = (view: Frame): Frame => ({
      ...view,
      layout: { ...view.layout, width: 520, leftWidth: 60 },
      secondaryAxis: { price: view.price, format: (value) => value.toFixed(2) },
    })
    const colorsOf = (patch: Partial<ChartOptions['colors']>) => {
      const view = withPanes()
      return { ...view, options: mergeOptions(view.options, { colors: patch }) }
    }
    // 副图顶在 y = 201，分隔线在主图底边 y = 200：右轴那段从 0 画满整张图宽，左轴那段只画左轴宽。
    const separators = (view: Frame) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, view)
      const rows = calls.filter((call) => call.op === 'fillRect' && call.args[1] === 200 && call.args[3] === 1)
      return {
        right: rows.find((call) => call.args[2] === view.layout.width)?.fill,
        left: rows.find((call) => call.args[2] === 60)?.fill,
      }
    }
    const axisLine = DEFAULT_OPTIONS.colors.axisLine
    expect(separators(withPanes()).right).toBe(axisLine)
    expect(separators(colorsOf({ axisLine: 'red' })).right).toBe('red')
    expect(separators(colorsOf({ paneSeparator: 'rgba(255,0,0,0.5)' })).right).toBe('rgba(255,0,0,0.5)')
    // 分隔线单独设了，坐标轴自己的线还是原色。
    const { ctx, calls } = recorder()
    drawMain(ctx, colorsOf({ paneSeparator: 'rgba(255,0,0,0.5)' }))
    expect(calls.some((call) => call.op === 'fillRect' && call.args[0] === 400 && call.fill === axisLine)).toBe(true)
    const left = withLeft(colorsOf({ paneSeparator: 'rgba(255,0,0,0.5)' }))
    expect(separators(left)).toEqual({ right: 'rgba(255,0,0,0.5)', left: 'rgba(255,0,0,0.5)' })
    expect(separators(withLeft(colorsOf({ axisLine: 'red' })))).toEqual({ right: 'red', left: 'red' })
  })

  it('光标在分隔线上：只有竖线', () => {
    const { ctx, calls } = recorder()
    drawOverlay(ctx, withPanes(), { index: 1, y: 200.5 })
    expect(calls.filter((call) => call.op === 'moveTo' && call.args[0] === 0).length).toBe(0)
    expect(calls.filter((call) => call.op === 'stroke').length).toBe(1)
  })
})

describe('加上的序列', () => {
  const BLUE = '#4fa3ff'
  const point = (index: number, close: number, open = close) => ({
    index,
    bar: { time: index * MIN, open, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, close, volume: 1 },
  })
  const series = (patch: Partial<SeriesView>, base: Frame): SeriesView => ({
    id: 's',
    type: 'line',
    price: base.price,
    color: BLUE,
    up: '#00aa00',
    down: '#aa0000',
    points: [point(0, 100), point(2, 104)],
    label: null,
    ...patch,
  })

  it('线：画在主序列之后，用序列的颜色，跨过没对上的那根直接连过去', () => {
    const { ctx, calls } = recorder()
    const base = frame({ maxima: 'off' })
    drawMain(ctx, { ...base, series: [series({}, base)] })
    const stroke = calls.findIndex((call) => call.op === 'stroke' && call.stroke === BLUE)
    expect(stroke).toBeGreaterThan(
      calls.findIndex((call) => call.op === 'fill' && call.fill === DEFAULT_OPTIONS.colors.up),
    )
    // 这条路径：moveTo 第 0 根、lineTo 第 2 根，中间没有点。
    const path = calls.slice(
      calls.lastIndexOf(
        calls
          .slice(0, stroke)
          .reverse()
          .find((call) => call.op === 'beginPath')!,
      ),
      stroke,
    )
    const moves = path.filter((call) => call.op === 'moveTo' || call.op === 'lineTo')
    expect(moves.map((call) => [call.op, call.args[0]])).toEqual([
      ['moveTo', base.time.xOf(0)],
      ['lineTo', base.time.xOf(2)],
    ])
    expect(moves[1].args[1]).toBeCloseTo(base.price.yOf(104))
  })

  it.each(['candles', 'bars'] as const)(
    'A 股主图上叠加别的品种（%s）：缺柱、一字都照平常画，不套一字板规则',
    (type) => {
      const own = (limitBoard: boolean) => {
        const { ctx, calls } = recorder()
        const base = frame({ maxima: 'off', intervalMs: MIN, limitBoard })
        const flat = { index: 2, bar: { time: 2 * MIN, open: 91, high: 91, low: 91, close: 91, volume: 1 } }
        drawAddedSeries(ctx, base, [series({ type, points: [point(1, 92), flat] }, base)])
        return calls
      }
      expect(own(true)).toEqual(own(false))
      expect(own(true).length).toBeGreaterThan(0)
    },
  )

  it('叠加轴上的序列按它自己的价格轴算 y', () => {
    const { ctx, calls } = recorder()
    const base = frame({ maxima: 'off' })
    const own = new PriceScale({ mode: 'normal', inverted: false, autoScale: true, marginTop: 0.1, marginBottom: 0.1 })
    own.setHeight(300)
    own.autoFit(-10, 10, -10)
    drawMain(ctx, { ...base, series: [series({ price: own, points: [point(0, -10), point(1, 10)] }, base)] })
    const lines = calls.filter((call) => call.op === 'lineTo' && call.args[0] === base.time.xOf(1))
    expect(lines.some((call) => Math.abs((call.args[1] as number) - own.yOf(10)) < 1e-9)).toBe(true)
  })

  it('蜡烛：没对上的那根不画，涨跌用序列的颜色', () => {
    const { ctx, calls } = recorder()
    const base = frame({ maxima: 'off' })
    base.time.barSpacing = 30
    drawMain(ctx, {
      ...base,
      series: [series({ type: 'candles', points: [point(0, 104, 100), point(2, 96, 100)] }, base)],
    })
    const own = calls.filter((call) => call.op === 'fill' && (call.fill === '#00aa00' || call.fill === '#aa0000'))
    expect(own.map((call) => call.fill)).toEqual(expect.arrayContaining(['#00aa00', '#aa0000']))
    // 主序列 3 根、序列 2 根实体。
    expect(calls.filter((call) => call.op === 'roundRect')).toHaveLength(bars.length + 2)
  })

  it('最新值标签在主图价格轴上，底色是序列给的，跟现价标签一起让位', () => {
    const { ctx, calls } = recorder()
    const base = frame({ maxima: 'off' })
    drawMain(ctx, {
      ...base,
      series: [series({ label: { price: 104, text: '104.00', background: BLUE, axis: 'primary' } }, base)],
    })
    const label = calls.find((call) => call.op === 'fillText' && call.args[0] === '104.00')!
    expect(label.fill).toBe(readableOn(withAlpha(BLUE, 1)))
    expect(calls.some((call) => call.op === 'fill' && call.fill === withAlpha(BLUE, 1))).toBe(true)
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toContain('99.00')
  })
})

describe('左价格轴', () => {
  const BLUE = '#4fa3ff'
  /** 左轴宽 60：整张图 520 宽，绘图区还是 400。左轴上一条线，最新值 1.80。 */
  function withLeft(): Frame {
    const base = frame({ maxima: 'off' })
    const left = new PriceScale({
      mode: 'normal',
      inverted: false,
      autoScale: true,
      marginTop: 0.05,
      marginBottom: 0.05,
    })
    left.setHeight(300)
    left.autoFit(1, 2, 1)
    const points = [0, 2].map((index) => ({
      index,
      bar: { time: index * MIN, open: 1.2, high: 1.8, low: 1.2, close: index === 0 ? 1.2 : 1.8, volume: 1 },
    }))
    const series: SeriesView = {
      id: 's',
      type: 'line',
      price: left,
      color: BLUE,
      up: '#0a0',
      down: '#a00',
      points,
      label: { price: 1.8, text: '1.80', background: BLUE, axis: 'secondary' },
    }
    return {
      ...base,
      layout: { ...base.layout, width: 520, leftWidth: 60 },
      secondaryAxis: { price: left, format: (value: number) => value.toFixed(2) },
      series: [series],
    }
  }

  it('一切都平移到绘图区左边画，左列在平移后的负坐标里；左轴整列的底色在主序列之后铺，刻度与标签的字靠绘图区右对齐', () => {
    const { ctx, calls } = recorder()
    const view = withLeft()
    drawMain(ctx, view)
    expect(calls.find((call) => call.op === 'translate')!.args).toEqual([60, 0])
    // 左轴整列（平移后从 −60 到 0）的底色在主序列之后铺（盖住伸进来的东西）。
    const column = calls.findIndex(
      (call) =>
        call.op === 'fillRect' &&
        call.args[0] === -60 &&
        call.args[2] === 60 &&
        call.fill === DEFAULT_OPTIONS.colors.background,
    )
    expect(column).toBeGreaterThan(calls.findIndex((call) => call.op === 'stroke' && call.stroke === BLUE))
    // 刻度与最新值都写在整张图的 60 − 6（三角）− 5（留白）= 49 处、也就是平移后的 49 − 60 = −11，右对齐。
    const texts = calls.slice(column).filter((call) => call.op === 'fillText')
    expect(texts.find((call) => call.args[0] === '1.80')!.args[1]).toBe(-11)
    expect(
      texts
        .filter((call) => /^\d\.\d{2}$/.test(String(call.args[0])) && call.args[0] !== '1.80')
        .every((call) => call.args[1] === -11),
    ).toBe(true)
    // 标签底色是序列的颜色，右轴上照样有主序列的现价。
    expect(calls.slice(column).some((call) => call.op === 'fill' && call.fill === withAlpha(BLUE, 1))).toBe(true)
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toContain('99.00')
  })

  it('主图收成细条（别的格最大化了）时，副价格轴只留底色，刻度与最新值标签不画', () => {
    const view = withLeft()
    const open = recorder()
    drawMain(open.ctx, view)
    const strip = recorder()
    drawMain(strip.ctx, { ...view, panes: [{ ...panesOf(view)[0], collapsed: true }] })
    const onLeft = (calls: typeof open.calls) =>
      calls.filter((call) => call.op === 'fillText' && call.args[1] === -11).map((call) => call.args[0])
    expect(onLeft(open.calls)).toContain('1.80')
    expect(onLeft(strip.calls)).toEqual([])
    const column = (calls: typeof open.calls) =>
      calls.some((call) => call.op === 'fillRect' && call.args[0] === -60 && call.args[2] === 60)
    expect(column(strip.calls)).toBe(true)
  })

  it('没有左轴时不平移、不画左轴', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, frame({ maxima: 'off' }))
    expect(calls.find((call) => call.op === 'translate')!.args).toEqual([0, 0])
  })

  it('十字线在主图里时左轴上也有价格标签', () => {
    const { ctx, calls } = recorder()
    const view = withLeft()
    drawOverlay(ctx, view, { index: 1, y: 150 })
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    expect(texts).toContain(view.secondaryAxis!.price.priceAt(150).toFixed(2))
  })

  it('副价格轴（左）上的十字线价格标签也用十字线标签的新颜色', () => {
    const { ctx, calls } = recorder()
    const view = withLeft()
    drawOverlay(
      ctx,
      {
        ...view,
        options: mergeOptions(view.options, {
          colors: { crosshairAxisLabel: '#336699', crosshairAxisLabelText: '#ffcc00' },
        }),
      },
      { index: 1, y: 150 },
    )
    const left = view.secondaryAxis!.price.priceAt(150).toFixed(2)
    expect(calls.find((call) => call.op === 'fillText' && call.args[0] === left)!.fill).toBe('#ffcc00')
    // 左轴那个标签在整张图的坐标系里画；它的胶囊跟右轴那个一样用新底色。
    expect(calls.filter((call) => call.op === 'fill' && call.args.length === 0).map((call) => call.fill)).toEqual([
      '#336699',
      '#336699',
    ])
  })
})

describe('主价格轴在左边', () => {
  /** 主价格轴在左：左列宽 60、右列没有（宽 0），绘图区还是 400。 */
  function onLeft(): Frame {
    const base = frame({ maxima: 'off', priceScale: { side: 'left' } })
    return { ...base, layout: { ...base.layout, width: 460, axisWidth: 0, leftWidth: 60 } }
  }

  it('刻度字、现价标签画在左列：平移后的负坐标里，字靠绘图区右对齐；右边没有价格轴的底色', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, onLeft())
    expect(calls.find((call) => call.op === 'translate')!.args).toEqual([60, 0])
    const texts = calls.filter((call) => call.op === 'fillText')
    // 刻度与现价都写在整张图的 60 − 6 − 5 = 49 处、也就是平移后的 −11。
    expect(texts.find((call) => call.args[0] === '99.00')!.args[1]).toBe(-11)
    const ticks = texts.filter((call) => /^\d+\.\d{2}$/.test(String(call.args[0])))
    expect(ticks.length).toBeGreaterThan(3)
    expect(ticks.every((call) => call.args[1] === -11)).toBe(true)
    // 右列宽是 0：不在绘图区右边铺底色、画轴线。
    expect(calls.some((call) => call.op === 'fillRect' && call.args[0] === 400)).toBe(false)
    // 左列整列的底色在平移后从 −60 铺到 0。
    expect(calls.some((call) => call.op === 'fillRect' && call.args[0] === -60 && call.args[2] === 60)).toBe(true)
  })

  it('十字线在主图里时，价格标签在左列', () => {
    const { ctx, calls } = recorder()
    const view = onLeft()
    drawOverlay(ctx, view, { index: 1, y: 150 })
    const label = calls.find((call) => call.op === 'fillText' && call.args[0] === view.price.priceAt(150).toFixed(2))
    expect(label).toBeDefined()
    expect(label!.args[1]).toBeLessThan(0)
  })
})

describe('小工具', () => {
  it('副图数值：大数缩写', () => {
    expect(formatValue(1234.5, 2)).toBe('1234.50')
    expect(formatValue(12_345, 2)).toBe('12.35K')
    expect(formatValue(-2_500_000, 0)).toBe('-2.5M')
  })

  it('刻度文字按字号高跟标签比：碰到就不画，挨着不算', () => {
    const bands = [{ top: 100, bottom: 120 }]
    expect(tickHidden(110, 11, bands)).toBe(true)
    expect(tickHidden(96, 11, bands)).toBe(true)
    expect(tickHidden(94, 11, bands)).toBe(false)
    expect(tickHidden(125.5, 11, bands)).toBe(false)
    expect(tickHidden(110, 11, [])).toBe(false)
  })

  it('价格轴标签互相让位，不出格', () => {
    expect(
      placeLabels(
        [
          { y: 100, lines: ['a'] },
          { y: 105, lines: ['b'] },
        ],
        300,
      ),
    ).toEqual([91, 109])
    expect(
      placeLabels(
        [
          { y: 295, lines: ['a'] },
          { y: 298, lines: ['b'] },
        ],
        300,
      ),
    ).toEqual([264, 282])
  })

  it('标签文字颜色跟底色反差', () => {
    expect(readableOn('#ffcdd2')).toBe('#141311')
    expect(readableOn('#3c86d8')).toBe('#ffffff')
  })

  it('倒计时格式', () => {
    expect(formatCountdown(45_000)).toBe('00:45')
    expect(formatCountdown(3_725_000)).toBe('1:02:05')
  })

  it('颜色加透明度', () => {
    expect(withAlpha('#5bd36b', 0.5)).toBe('rgba(91,211,107,0.5)')
    expect(withAlpha('rgba(1, 2, 3, 0.9)', 0.2)).toBe('rgba(1,2,3,0.2)')
  })
})

describe('可画层（照 lightweight-charts 的 primitive）', () => {
  const marker = (layer: ChartPrimitive['layer'], color: string): ChartPrimitive => ({
    layer,
    draw: (scope) => {
      scope.ctx.fillStyle = color
      scope.ctx.fillRect(0, 0, 1, 1)
    },
  })
  const order = (calls: Call[]) =>
    calls.filter((call) => call.op === 'fillRect' || call.op === 'fill').map((call) => call.fill)

  it('底层画在 K 线下面，中层画在 K 线上面；顶层只在上层画布', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, {
      ...frame({ maxima: 'off' }),
      primitives: [marker('bottom', '#000001'), marker('normal', '#000002'), marker('top', '#000003')],
    })
    const fills = order(calls)
    const candle = fills.indexOf(DEFAULT_OPTIONS.colors.up)
    expect(fills.indexOf('#000001')).toBeGreaterThan(-1)
    expect(fills.indexOf('#000001')).toBeLessThan(candle)
    expect(fills.indexOf('#000002')).toBeGreaterThan(candle)
    expect(fills).not.toContain('#000003')
    const top = recorder()
    drawOverlay(top.ctx, { ...frame(), primitives: [marker('top', '#000003')] }, null)
    expect(order(top.calls)).toContain('#000003')
  })

  it('画的时候拿到的坐标跟价格轴、时间轴一致；不是这格的不画', () => {
    const seen: number[] = []
    const probe: ChartPrimitive = {
      draw: (scope) => {
        seen.push(scope.x(1), scope.y(100), scope.width, scope.height)
      },
    }
    const view = frame()
    drawMain(recorder().ctx, { ...view, primitives: [probe, { ...probe, pane: 'nope' }] })
    expect(seen).toEqual([view.time.xOf(1), view.price.yOf(100), 400, 300])
  })

  it('价格轴标签跟现价标签一起让位，带名字的往左伸进图里', () => {
    const { ctx, calls } = recorder()
    const label: ChartPrimitive = {
      axisLabels: () => [{ price: 99, text: '99.00', title: '委托', background: '#123456' }],
    }
    drawMain(ctx, { ...frame(), primitives: [label] })
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    expect(texts).toEqual(expect.arrayContaining(['委托', '99.00']))
    expect(calls.some((call) => call.op === 'fill' && call.fill === '#123456')).toBe(true)
  })
})

describe('日线以上的时间刻度', () => {
  it('dayBars（月线、年线没有定长周期）的刻度按 UTC 写，跟日线一样不随显示时区差一天', () => {
    const labels = (patch: DeepPartial<ChartOptions>) =>
      tickCandidates(frame({ timeZone: 'America/New_York', ...patch })).time.map((tick) => tick.label)
    const daily = labels({ intervalMs: 86_400_000 })
    expect(daily.join()).toContain('1970')
    expect(labels({ intervalMs: null, dayBars: true })).toEqual(daily)
    expect(labels({ intervalMs: null, dayBars: false })).not.toEqual(daily)
  })
})

describe('图表设置（一）：背景淡入、着色方式、美国线', () => {
  const rects = (calls: Call[]) => calls.filter((call) => call.op === 'fillRect').map((call) => [call.fill, call.args])

  it('补历史淡入的遮罩跟着背景渐变：用渐变填充再按 reveal.alpha 叠，不是纯色', () => {
    const { ctx, calls } = recorder()
    const seen: { fill: unknown; alpha: unknown }[] = []
    const proxy = new Proxy(ctx, {
      get: (target, key) =>
        key === 'fillRect'
          ? (...args: unknown[]) => {
              seen.push({ fill: target.fillStyle, alpha: target.globalAlpha })
              return (target.fillRect as (...a: unknown[]) => void)(...args)
            }
          : Reflect.get(target, key),
      set: (target, key, value) => Reflect.set(target, key, value),
    })
    drawMain(proxy, { ...frame({ colors: { backgroundEnd: '#401818' } }), reveal: { before: 2, alpha: 0.5 } })
    expect(calls.some((call) => call.op === 'addColorStop' && call.args[1] === '#401818')).toBe(true)
    const masked = seen.filter((entry) => entry.alpha === 0.5)
    expect(masked.length).toBeGreaterThan(0)
    expect(masked.every((entry) => typeof entry.fill === 'object')).toBe(true)
  })

  it('现价色跟着着色方式：收盘比上一根收盘时，开收算涨、比上一根算跌的最新一根用跌色', () => {
    const opts = (candleDirection: 'openClose' | 'prevClose') => mergeOptions(DEFAULT_OPTIONS, { candleDirection })
    const last: Bar = { time: 2, open: 90, high: 101, low: 89, close: 100, volume: 1 }
    const previous: Bar = { time: 1, open: 95, high: 120, low: 90, close: 110, volume: 1 }
    expect(lastPriceColor(opts('openClose'), [previous, last])).toBe(DEFAULT_OPTIONS.colors.up)
    expect(lastPriceColor(opts('prevClose'), [previous, last])).toBe(DEFAULT_OPTIONS.colors.down)
  })

  it('美国线：开盘、收盘短横各自能关（主序列）', () => {
    const count = (ohlcBars: { openTick: boolean; closeTick: boolean }) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, frame({ seriesType: 'bars', maxima: 'off', volume: { visible: false }, ohlcBars }))
      return rects(calls).length
    }
    const both = count({ openTick: true, closeTick: true })
    expect(count({ openTick: false, closeTick: true })).toBeLessThan(both)
    expect(count({ openTick: false, closeTick: false })).toBeLessThan(count({ openTick: false, closeTick: true }))
  })

  it('对比品种的美国线、蜡烛不吃主序列的着色方式、短横、十字星色设置', () => {
    const base = frame({ maxima: 'off' })
    const item: SeriesView = {
      id: 's',
      type: 'bars',
      price: base.price,
      color: '#4fa3ff',
      up: '#00aa00',
      down: '#aa0000',
      points: [
        { index: 0, bar: { time: 0, open: 100, high: 104, low: 98, close: 102, volume: 1 } },
        { index: 1, bar: { time: MIN, open: 102, high: 106, low: 100, close: 101, volume: 1 } },
        { index: 2, bar: { time: 2 * MIN, open: 101, high: 105, low: 99, close: 101, volume: 1 } },
      ],
      label: null,
    }
    for (const type of ['bars', 'candles'] as const) {
      const draw = (patch: DeepPartial<ChartOptions>) => {
        const { ctx, calls } = recorder()
        drawAddedSeries(ctx, { ...frame({ maxima: 'off', ...patch }), series: [{ ...item, type }] }, [
          { ...item, type },
        ])
        return calls
      }
      const plain = draw({})
      const tweaked = draw({
        candleDirection: 'prevClose',
        ohlcBars: { width: 4, openTick: false, closeTick: false },
        colors: { doji: '#ff00ff' },
      })
      expect(tweaked, type).toEqual(plain)
    }
  })
})

describe('文字对齐整像素', () => {
  it('右对齐、居中的字换成左对齐、起点取整；关了原样画', () => {
    const seen: [number, CanvasTextAlign][] = []
    const ctx = {
      textAlign: 'right' as CanvasTextAlign,
      measureText: () => ({ width: 10.3 }),
      fillText(_text: string, x: number) {
        seen.push([x, ctx.textAlign])
      },
    }
    const target = ctx as unknown as CanvasRenderingContext2D
    writeText(target, '1', 100, 0, true)
    ctx.textAlign = 'center'
    writeText(target, '1', 100, 0, true)
    writeText(target, '1', 100, 0, false)
    expect(seen).toEqual([
      [90, 'left'],
      [95, 'left'],
      [100, 'center'],
    ])
    expect(ctx.textAlign).toBe('center')
  })
})

describe('Pine 表格、折线与线间填充渲染', () => {
  const withStudy = (output: StudyOutput, patch: DeepPartial<ChartOptions> = {}): Frame => {
    const base = frame(patch)
    const pane: PaneView = {
      id: 'main',
      top: 0,
      height: base.layout.paneHeight,
      price: base.price,
      format: (value) => value.toFixed(2),
      main: true,
      collapsed: false,
      studies: [{ id: 'pine', name: 'Pine', output, visible: true }],
    }
    return { ...base, panes: [pane] }
  }

  it('table：可见、按九宫格定位与避让图例、更新与删除后无残留且清掉旧悬停', () => {
    const empty: StudyOutput = { plots: [], bands: [], levels: [], levelBands: [] }
    const tableV1: StudyOutput = {
      ...empty,
      tables: [
        {
          id: 1,
          position: 'top_right',
          columns: 2,
          rows: 1,
          backgroundColor: '#112233ff',
          borderColor: '#445566ff',
          borderWidth: 1,
          cells: [
            {
              column: 0,
              row: 0,
              text: '旧表头',
              textColor: '#ffffff',
              backgroundColor: '#223344ff',
              columnSpan: 2,
              tooltip: '旧提示',
            },
          ],
        },
        {
          id: 2,
          position: 'top_left',
          columns: 1,
          rows: 1,
          cells: [{ column: 0, row: 0, text: '左上', textColor: '#ffffff' }],
        },
      ],
    }
    const f1 = withStudy(tableV1, { legendBox: { left: 0, top: 0, width: 120, height: 40 } })
    const r1 = recorder()
    drawMain(r1.ctx, f1)
    const rightText = r1.calls.find((call) => call.op === 'fillText' && call.args[0] === '旧表头')
    const leftText = r1.calls.find((call) => call.op === 'fillText' && call.args[0] === '左上')
    expect(rightText).toBeDefined()
    expect(Number(rightText!.args[1])).toBeGreaterThan(f1.layout.paneWidth / 2)
    expect(Number(rightText!.args[2])).toBeLessThan(f1.layout.paneHeight / 2)
    expect(leftText).toBeDefined()
    expect(Number(leftText!.args[2])).toBeGreaterThan(40)
    expect(r1.calls.some((call) => call.op === 'fillRect' && call.fill === '#223344ff')).toBe(true)
    expect(r1.calls.some((call) => call.op === 'strokeRect' && call.stroke === '#445566ff')).toBe(true)

    // 悬停命中单元格 tooltip，删除表格后命中清空且旧悬停不再残留
    const hits = f1.primitives!.find((item) => item.hitTest && item.hoverChanged)!
    const shapes = primitiveScope(r1.ctx, f1, f1.panes![0]).studyShapes()
    const box = shapes.find((item) => item.tooltip === '旧提示')!
    expect(box).toBeDefined()
    const hit = hits.hitTest!((box.box.left + box.box.right) / 2, (box.box.top + box.box.bottom) / 2)
    expect(hit).not.toBeNull()
    hits.hoverChanged!(hit!.id)

    const tableV2: StudyOutput = {
      ...empty,
      tables: [
        {
          id: 1,
          position: 'bottom_left',
          columns: 1,
          rows: 1,
          cells: [{ column: 0, row: 0, text: '新表头', textColor: '#ffffff' }],
        },
      ],
    }
    const r2 = recorder()
    drawMain(r2.ctx, withStudy(tableV2))
    expect(r2.calls.some((call) => call.op === 'fillText' && call.args[0] === '旧表头')).toBe(false)
    const movedText = r2.calls.find((call) => call.op === 'fillText' && call.args[0] === '新表头')
    expect(movedText).toBeDefined()
    expect(Number(movedText!.args[1])).toBeLessThan(f1.layout.paneWidth / 2)
    expect(Number(movedText!.args[2])).toBeGreaterThan(f1.layout.paneHeight / 2)

    const r3 = recorder()
    const f3 = { ...withStudy(empty), primitives: f1.primitives }
    drawMain(r3.ctx, f3)
    expect(r3.calls.some((call) => call.op === 'fillText' && call.args[0] === '新表头')).toBe(false)
    expect(hits.describeHit!(hit!.id)).toBeNull()
  })

  it('polyline：可见、坐标对齐、平滑曲线，更新与删除后无残留', () => {
    const empty: StudyOutput = { plots: [], bands: [], levels: [], levelBands: [] }
    const polyV1: StudyOutput = {
      ...empty,
      marks: {
        polylines: [
          {
            points: [
              { index: 0, price: 98 },
              { index: 1, price: 106 },
              { index: 2, price: 100 },
            ],
            closed: true,
            curved: true,
            lineColor: '#12ab34ff',
            fillColor: '#12ab3440',
            width: 2,
          },
        ],
      },
    }
    const f1 = withStudy(polyV1)
    const r1 = recorder()
    drawMain(r1.ctx, f1)
    expect(r1.calls.some((call) => call.op === 'fill' && call.fill === '#12ab3440')).toBe(true)
    expect(r1.calls.some((call) => call.op === 'stroke' && call.stroke === '#12ab34ff')).toBe(true)
    expect(r1.calls.some((call) => call.op === 'bezierCurveTo')).toBe(true)
    const startMove = r1.calls.find(
      (call) =>
        call.op === 'moveTo' &&
        Math.abs(Number(call.args[0]) - f1.time.xOf(0)) < 1 &&
        Math.abs(Number(call.args[1]) - f1.price.yOf(98)) < 1,
    )
    expect(startMove).toBeDefined()

    const polyV2: StudyOutput = {
      ...empty,
      marks: {
        polylines: [
          {
            points: [
              { index: 0, price: 95 },
              { index: 2, price: 105 },
            ],
            lineColor: '#ff00aaff',
            width: 2,
          },
        ],
      },
    }
    const r2 = recorder()
    drawMain(r2.ctx, withStudy(polyV2))
    expect(r2.calls.some((call) => call.op === 'stroke' && call.stroke === '#12ab34ff')).toBe(false)
    expect(r2.calls.some((call) => call.op === 'stroke' && call.stroke === '#ff00aaff')).toBe(true)

    const r3 = recorder()
    drawMain(r3.ctx, withStudy(empty))
    expect(r3.calls.some((call) => call.op === 'stroke' && call.stroke === '#ff00aaff')).toBe(false)
  })

  it('linefill：可见、支持右延伸定位，改色与删除后无残留', () => {
    const empty: StudyOutput = { plots: [], bands: [], levels: [], levelBands: [] }
    const fillV1: StudyOutput = {
      ...empty,
      marks: {
        linefills: [
          {
            line1: { from: { index: 0, price: 106 }, to: { index: 1, price: 108 }, extend: 'right' },
            line2: { from: { index: 0, price: 96 }, to: { index: 1, price: 98 }, extend: 'right' },
            color: '#2962ff55',
          },
        ],
      },
    }
    const f1 = withStudy(fillV1)
    const r1 = recorder()
    drawMain(r1.ctx, f1)
    const fillIdx = r1.calls.findIndex((call) => call.op === 'fill' && call.fill === '#2962ff55')
    expect(fillIdx).toBeGreaterThan(-1)
    const extendedVertex = r1.calls
      .slice(0, fillIdx)
      .some((call) => call.op === 'lineTo' && Math.abs(Number(call.args[0]) - f1.layout.paneWidth) < 1)
    expect(extendedVertex).toBe(true)

    const fillV2: StudyOutput = {
      ...empty,
      marks: {
        linefills: [
          {
            line1: { from: { index: 0, price: 106 }, to: { index: 1, price: 108 } },
            line2: { from: { index: 0, price: 96 }, to: { index: 1, price: 98 } },
            color: '#ff980055',
          },
        ],
      },
    }
    const r2 = recorder()
    drawMain(r2.ctx, withStudy(fillV2))
    expect(r2.calls.some((call) => call.op === 'fill' && call.fill === '#2962ff55')).toBe(false)
    expect(r2.calls.some((call) => call.op === 'fill' && call.fill === '#ff980055')).toBe(true)

    const r3 = recorder()
    drawMain(r3.ctx, withStudy(empty))
    expect(r3.calls.some((call) => call.op === 'fill' && call.fill === '#ff980055')).toBe(false)
  })
})

describe('仅按价格的外部悬停线（跨面板悬停同步）', () => {
  it('index 为 null 时只画主图水平引导线与右侧价格标，不画竖线与底部时间标', () => {
    const view = frame()
    const y = view.price.yOf(102)
    const { ctx, calls } = recorder()
    drawOverlay(ctx, view, { index: null, y })

    const lineMoves = calls
      .map((c, idx) => ({ c, next: calls[idx + 1] }))
      .filter(({ c, next }) => c.op === 'moveTo' && next?.op === 'lineTo')
    const hasHorizontal = lineMoves.some(
      ({ c, next }) =>
        Number(c.args[0]) === 0 &&
        Number(next!.args[0]) === view.layout.paneWidth &&
        Math.abs(Number(c.args[1]) - Number(next!.args[1])) < 0.01,
    )
    const hasVertical = lineMoves.some(
      ({ c, next }) =>
        Math.abs(Number(c.args[0]) - Number(next!.args[0])) < 0.01 &&
        Number(c.args[1]) === 0 &&
        Number(next!.args[1]) === view.layout.paneHeight,
    )
    expect(hasHorizontal).toBe(true)
    expect(hasVertical).toBe(false)

    const texts = calls.filter((c) => c.op === 'fillText')
    const hasPriceLabel = texts.some(
      (c) => String(c.args[0]).includes('102') && Number(c.args[1]) >= view.layout.paneWidth,
    )
    const hasTimeLabel = texts.some((c) => Number(c.args[2]) > view.layout.paneHeight)
    expect(hasPriceLabel).toBe(true)
    expect(hasTimeLabel).toBe(false)
  })
})
