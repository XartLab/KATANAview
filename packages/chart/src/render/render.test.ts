import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { builtinPrimitives } from '../primitives/builtins'
import type { ChartPrimitive } from '../primitives/primitive'
import { readableOn, withAlpha } from './canvas'
import { formatCountdown, formatValue } from '../model/format'
import type { Frame, PaneView, SeriesView } from './frame'
import { drawMain } from './main-layer'
import { drawOverlay } from './overlay-layer'
import { tickHidden } from './axes'
import { PILL, placeLabels } from './price-labels'
import type { StudyOutput } from '../studies/types'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartOptions, type DeepPartial } from '../model/types'

// 记录型画布：只记调用，不画像素。用来断言「画了什么、用什么颜色」。
type Call = { op: string; args: unknown[]; fill?: unknown; stroke?: unknown }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      if (key === 'createLinearGradient') return () => ({ addColorStop() {} })
      return (...args: unknown[]) => calls.push({ op: key, args, fill: target.fillStyle, stroke: target.strokeStyle })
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
  const options = mergeOptions(DEFAULT_OPTIONS, { intervalMs: MIN, timeZone: 'utc', ...patch })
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

  it('现价标签带倒计时', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, frame())
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    expect(texts).toContain('99.00')
    expect(texts).toContain('00:45')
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

  it('关掉倒计时就只有价格', () => {
    const { ctx, calls } = recorder()
    drawMain(
      ctx,
      frame({ lastPrice: { line: true, label: 'both', countdown: false, note: null, pulse: true, momentum: true } }),
    )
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
    const plain = frame({
      lastPrice: { line: true, label: 'line', countdown: true, note: null, pulse: true, momentum: true },
    })
    const all = ticksDrawn(plain)
    const shown = ticksDrawn(frame())
    // 现价 99 的标签（价格 + 倒计时两行，高 32px）盖住的那几条刻度没了，其余照画。
    const y = plain.price.yOf(99)
    const covered = all.filter((tick) => tick.y + 5.5 > y - 16 && tick.y - 5.5 < y + 16)
    expect(covered.length).toBeGreaterThan(0)
    expect(shown).toEqual(all.filter((tick) => !covered.includes(tick)))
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
    expect(texts(shown.calls)).toEqual(expect.arrayContaining(['最高', '最低']))
    const dashes = (calls: Call[]) =>
      calls.filter((call) => call.op === 'setLineDash' && (call.args[0] as number[]).length > 0).length
    const hidden = recorder()
    drawMain(hidden.ctx, frame())
    expect(texts(hidden.calls)).not.toContain('最高')
    expect(dashes(shown.calls)).toBe(dashes(hidden.calls) + 2)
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
    const { ctx, calls } = recorder()
    drawMain(ctx, { ...frame(), reveal: { before: 2, alpha: 0.5 } })
    expect(calls.some((call) => call.op === 'fillRect' && call.fill === 'rgba(20,19,17,0.5)')).toBe(true)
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
    expect(texts).toContain('1970-01-01 周四 00:01')
    expect(texts.some((text) => /^\d+\.\d{2}$/.test(String(text)))).toBe(true)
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
    expect(texts).toContain('1970-01-01 周四 00:01')
    expect(texts.some((text) => /^\d+\.\d{2}$/.test(text))).toBe(false)
  })

  it('隐藏模式不画十字线（上层只清空，没有可见的笔画）', () => {
    const { ctx, calls } = recorder()
    drawOverlay(ctx, frame({ crosshair: { mode: 'hidden' } }), { index: 1, y: 150 })
    expect(calls[0].op).toBe('clearRect')
    expect(calls.filter((call) => ['stroke', 'fill', 'fillRect', 'fillText'].includes(call.op))).toEqual([])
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
        studies: [],
      },
      {
        id: 'rsi',
        top: 201,
        height: 99,
        price: studyPrice,
        format: (value) => formatValue(value, 2),
        main: false,
        studies: [{ id: 'rsi', output: rsi, visible: true }],
      },
    ]
    base.price.setHeight(200)
    return { ...base, panes }
  }

  it('副图在自己那格画：平移到格顶，画区间底色、水平线、线，价格轴上有最新值标签', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, withPanes())
    expect(calls.some((call) => call.op === 'translate' && call.args[1] === 201)).toBe(true)
    expect(calls.some((call) => call.op === 'fillRect' && call.fill === 'violet')).toBe(true)
    expect(calls.some((call) => call.op === 'stroke' && call.stroke === '#9a6fe0')).toBe(true)
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toContain('62.50')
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
    const panes = [base.panes![0], { ...base.panes![1], studies: [{ id: 'delta', output: delta, visible: true }] }]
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
    const panes = [base.panes![0], { ...base.panes![1], studies: [{ id: 'rsi', output, visible: true }] }]
    const shown = recorder()
    drawMain(shown.ctx, { ...base, panes })
    expect(shown.calls.some((call) => call.op === 'fill' && call.fill === 'dot')).toBe(true)
    expect(shown.calls.some((call) => call.op === 'fill' && call.fill === 'paint')).toBe(true)
    const hidden = recorder()
    drawMain(hidden.ctx, {
      ...base,
      panes: [base.panes![0], { ...panes[1], studies: [{ id: 'rsi', output, visible: false }] }],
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
