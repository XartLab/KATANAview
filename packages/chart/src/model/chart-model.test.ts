import { describe, expect, it } from 'vite-plus/test'
import { ChartModel } from './chart-model'
import { COLLAPSED_HEIGHT } from './panes'
import { DEFAULT_COLORS, DEFAULT_OPTIONS, mergeOptions, PRICE_VOLUME, type Bar } from './types'

/** 第 index 根在价位 100 + index 有一笔主动买。 */
const bars: Bar[] = Array.from({ length: 50 }, (_, index) => {
  const price = 100 + index
  const levels = new Float64Array(PRICE_VOLUME.stride)
  levels.set([price, 1, 1, 1, 0])
  return { time: index * 60_000, open: price, high: price, low: price, close: price, volume: 1, priceVolumes: levels }
})

describe('按可见范围算的指标', () => {
  it('可见范围变了（平移）才重算，别的指标不跟着重算', () => {
    const model = new ChartModel({ footprint: { tickSize: 1 }, timeScale: { barSpacing: 10, rightOffset: 0 } })
    model.time.setWidth(100)
    model.setData(bars)
    model.setStudies([
      { id: 'vp', type: 'volume-profile-visible', inputs: { layout: 'ticks', rows: 1 } },
      { id: 'sma', type: 'sma' },
    ])
    model.ensureStudies()
    const [vp, sma] = model.studies
    const prices = () => vp.output!.marks!.profiles![0].rows.map((row) => row.price)
    const { from, to } = model.time.visibleRange()
    expect(prices()).toEqual(bars.slice(from, to + 1).map((bar) => bar.close))
    const before = sma.output
    model.time.scrollBars(-20)
    model.ensureStudies()
    const moved = model.time.visibleRange()
    expect(moved.from).toBeLessThan(from)
    expect(prices()).toEqual(bars.slice(moved.from, moved.to + 1).map((bar) => bar.close))
    expect(sma.output).toBe(before)
  })
})

describe('画布外观选项', () => {
  it('十字线只改线宽，模式和线型保留；水印、坐标轴文字色、分隔线色设了又能复位成默认（null）', () => {
    const model = new ChartModel({})
    expect(model.options.crosshair).toEqual({ mode: 'normal', snap: 'off', width: 1, style: 'dashed' })
    expect(model.options.watermark).toBeNull()
    expect(model.options.colors.axisText).toBeNull()
    expect(model.options.colors.paneSeparator).toBeNull()
    model.applyOptions({
      crosshair: { width: 3 },
      watermark: 'SIM1, M5',
      colors: { axisText: '#ffffff', paneSeparator: '#000000' },
    })
    expect(model.options.crosshair).toEqual({ mode: 'normal', snap: 'off', width: 3, style: 'dashed' })
    expect(model.options.watermark).toBe('SIM1, M5')
    expect(model.options.colors).toMatchObject({ axisText: '#ffffff', paneSeparator: '#000000' })
    model.applyOptions({
      crosshair: { mode: 'hidden' },
      watermark: null,
      colors: { axisText: null, paneSeparator: null },
    })
    expect(model.options.crosshair).toEqual({ mode: 'hidden', snap: 'off', width: 3, style: 'dashed' })
    expect(model.options.watermark).toBeNull()
    expect(model.options.colors.axisText).toBeNull()
    expect(model.options.colors.paneSeparator).toBeNull()
    expect(model.options.colors.crosshair).toBe(DEFAULT_COLORS.crosshair)
  })
})

describe('指标逐根的原值（导出数据）', () => {
  const closes = [10, 11, 12, 13, 14, 15]
  const series: Bar[] = closes.map((close, index) => ({
    time: index * 60_000,
    open: close,
    high: close,
    low: close,
    close,
    volume: 20_000 + index,
  }))
  const modelWith = (specs: Parameters<ChartModel['setStudies']>[0]) => {
    const model = new ChartModel({})
    model.setData(series)
    model.setStudies(specs)
    return model
  }

  it('每条线一列、长度等于 K 线数；没有值的那几根是 null', () => {
    const [sma] = modelWith([{ id: 'ma', type: 'sma', inputs: { length: 3 } }]).studyData()
    // 叠加在主图的指标跟价格同一个小数位（这里的价都是整数，图的精度是 0）。
    expect(sma).toMatchObject({ id: 'ma', pane: 'main', precision: 0 })
    expect(sma.plots).toHaveLength(1)
    expect(sma.plots[0]).toMatchObject({ key: 'sma', title: 'SMA' })
    expect(sma.plots[0].values).toEqual([null, null, 11, 12, 13, 14])
  })

  it('副图指标给原值，不做图例上的 K / M 缩写；precision 是指标自己的小数位', () => {
    const model = modelWith([{ id: 'obv', type: 'obv' }])
    const [obv] = model.studyData()
    expect(obv).toMatchObject({ id: 'obv', pane: 'obv', precision: 0 })
    const last = obv.plots[0].values.at(-1)!
    expect(last).toBeGreaterThanOrEqual(10_000)
    expect(Number.isInteger(last)).toBe(true)
    // 图例读数这时已经缩写成 "xxK"：导出不能拿它当值。
    expect(model.studyReadout(null)[0].values[0].text).toMatch(/K$/)
  })

  it('平移过的线（一目均衡表的迟行线、先行带）按图例读数的意思对齐到它显示的那根', () => {
    const model = modelWith([
      { id: 'ich', type: 'ichimoku', inputs: { conversion: 2, base: 3, spanB: 4, displacement: 3 } },
    ])
    const [ichimoku] = model.studyData()
    const lagging = ichimoku.plots.find((plot) => plot.key === 'lagging')!
    const spanA = ichimoku.plots.find((plot) => plot.key === 'spanA')!
    // 迟行线是收盘价往左挪 2 根：第 k 根上显示的是第 k + 2 根的收盘价，最后两根没有。
    expect(lagging.values).toEqual([12, 13, 14, 15, null, null])
    // 先行带往右挪 2 根：前两根没有；每一根上每条线的值都跟图例读数写的一致。
    expect(spanA.values.slice(0, 2)).toEqual([null, null])
    for (let index = 0; index < series.length; index++)
      for (const plot of ichimoku.plots) {
        const value = plot.values[index]
        const text = model.studyReadout(index)[0].values.find((item) => item.key === plot.key)!.text
        expect(text).toBe(value === null ? '—' : value.toFixed(ichimoku.precision))
      }
  })

  it('隐藏的指标（visible: false）不在里面', () => {
    const model = modelWith([
      { id: 'a', type: 'sma', inputs: { length: 2 } },
      { id: 'b', type: 'sma', inputs: { length: 3 }, visible: false },
    ])
    expect(model.studyData().map((study) => study.id)).toEqual(['a'])
  })

  it('没有数据时每条线是空的', () => {
    const model = new ChartModel({})
    model.setStudies([{ id: 'ma', type: 'sma' }])
    expect(model.studyData()[0].plots[0].values).toEqual([])
  })
})

describe('副图窗格的顺序、折叠与最大化', () => {
  function modelWithPanes() {
    const model = new ChartModel({ timeScale: { barSpacing: 10, rightOffset: 0 } })
    model.time.setWidth(100)
    model.setData(bars)
    model.setStudies([
      { id: 'rsi', type: 'rsi' },
      { id: 'sma', type: 'sma' },
      { id: 'macd', type: 'macd' },
      { id: 'cci', type: 'cci' },
    ])
    model.layoutPanes(401)
    return model
  }
  const ids = (model: ChartModel) => model.panes.map((pane) => pane.id)

  it('副图在指标的先后里排，叠加指标不占窗格', () => {
    expect(ids(modelWithPanes())).toEqual(['main', 'rsi', 'macd', 'cci'])
  })

  it('上移 / 下移：跟相邻的副图换位，返回换位的那一格；在头 / 尾、不认识的返回 null；叠加指标的先后不变', () => {
    const model = modelWithPanes()
    expect(model.movePane('macd', -1)).toBe('rsi')
    expect(ids(model)).toEqual(['main', 'macd', 'rsi', 'cci'])
    expect(model.studies.map((state) => state.spec.id)).toEqual(['macd', 'sma', 'rsi', 'cci'])
    expect(model.movePane('macd', -1)).toBeNull()
    expect(model.movePane('cci', 1)).toBeNull()
    expect(model.movePane('nope', 1)).toBeNull()
    expect(model.movePane('rsi', 1)).toBe('cci')
    expect(ids(model)).toEqual(['main', 'macd', 'cci', 'rsi'])
    // 格顶对着新的先后重排了。
    const tops = model.panes.map((pane) => pane.box.top)
    expect(tops).toEqual([...tops].sort((a, b) => a - b))
  })

  it('换位后各格带着自己的高度（拖过的伸缩系数）与价格轴走', () => {
    const model = modelWithPanes()
    // main、rsi、macd、cci
    model.setStretches([3, 2, 1, 4])
    const scale = model.paneById('cci')!.price
    model.movePane('cci', -1)
    expect(model.panes.map((pane) => pane.id)).toEqual(['main', 'rsi', 'cci', 'macd'])
    expect(model.panes.map((pane) => pane.stretch)).toEqual([3, 2, 4, 1])
    expect(model.paneById('cci')!.price).toBe(scale)
  })

  it('折叠：这一格收成细条，别的格分走空出来的高度，展开后高度回来', () => {
    const model = modelWithPanes()
    const before = model.panes.map((pane) => pane.box.height)
    model.setPaneLayout({ collapsed: ['macd'], maximized: null })
    expect(model.paneById('macd')!.collapsed).toBe(true)
    expect(model.paneById('macd')!.box.height).toBe(COLLAPSED_HEIGHT)
    expect(model.paneById('rsi')!.collapsed).toBe(false)
    expect(model.paneById('rsi')!.box.height).toBeGreaterThan(before[1])
    const last = model.panes[model.panes.length - 1]
    expect(last.box.top + last.box.height).toBe(401)
    model.setPaneLayout({ collapsed: [], maximized: null })
    expect(model.panes.map((pane) => pane.box.height)).toEqual(before)
  })

  it('最大化：其余格（含主图）都收成细条，这一格占满；还原后恢复，各格自己的折叠还在', () => {
    const model = modelWithPanes()
    model.setPaneLayout({ collapsed: ['cci'], maximized: 'macd' })
    expect(model.panes.map((pane) => pane.collapsed)).toEqual([true, true, false, true])
    expect(model.paneById('macd')!.box.height).toBe(401 - 3 - 3 * COLLAPSED_HEIGHT)
    expect(model.paneInfo(0).map((pane) => pane.maximized)).toEqual([false, false, true, false])
    model.setPaneLayout({ collapsed: ['cci'], maximized: null })
    expect(model.panes.map((pane) => pane.collapsed)).toEqual([false, false, false, true])
  })

  it('主图自己不能折叠；id 不认识的（指标已删、还没建出来）不起作用，建出来就生效', () => {
    const model = modelWithPanes()
    model.setPaneLayout({ collapsed: ['main', 'later'], maximized: 'gone' })
    expect(model.panes.map((pane) => pane.collapsed)).toEqual([false, false, false, false])
    expect(model.paneLayout().maximized).toBeNull()
    model.setStudies([
      { id: 'rsi', type: 'rsi' },
      { id: 'later', type: 'macd' },
    ])
    expect(model.paneById('later')!.collapsed).toBe(true)
  })

  it('指标换了：留下的格保留折叠与高度；最大化的指标删了，其余格回来', () => {
    const model = modelWithPanes()
    model.setPaneLayout({ collapsed: [], maximized: 'macd' })
    model.setStudies([
      { id: 'rsi', type: 'rsi' },
      { id: 'cci', type: 'cci' },
    ])
    expect(model.panes.map((pane) => pane.collapsed)).toEqual([false, false, false])
  })
})

describe('图上的按钮', () => {
  it('默认都是悬停时显示；改一个不动另一个', () => {
    expect(DEFAULT_OPTIONS.buttons).toEqual({ navigation: 'hover', pane: 'hover' })
    const merged = mergeOptions(DEFAULT_OPTIONS, { buttons: { pane: 'hidden' } })
    expect(merged.buttons).toEqual({ navigation: 'hover', pane: 'hidden' })
  })
})

describe('样式补齐选项', () => {
  it('线类图色与线宽、现价线色与线型、十字线标签色：默认值不变，设了又能复位成默认（null）', () => {
    const model = new ChartModel({})
    expect(model.options.lineWidth).toBe(2)
    expect(model.options.lastPrice).toEqual({
      line: true,
      lineStyle: 'dashed',
      label: 'both',
      countdown: true,
      note: null,
      pulse: true,
      momentum: true,
    })
    expect(model.options.colors).toMatchObject({
      lineSeries: null,
      lastPrice: null,
      crosshairAxisLabel: null,
      crosshairAxisLabelText: null,
      grid: DEFAULT_COLORS.grid,
      line: DEFAULT_COLORS.line,
    })
    model.applyOptions({
      lineWidth: 4,
      lastPrice: { lineStyle: 'dotted' },
      colors: {
        lineSeries: '#336699',
        lastPrice: '#ffcc00',
        crosshairAxisLabel: '#101010',
        crosshairAxisLabelText: '#fefefe',
      },
    })
    expect(model.options.lineWidth).toBe(4)
    // 现价线只改线型，别的现价选项保留。
    expect(model.options.lastPrice).toMatchObject({ line: true, lineStyle: 'dotted', label: 'both', countdown: true })
    expect(model.options.colors).toMatchObject({
      lineSeries: '#336699',
      lastPrice: '#ffcc00',
      crosshairAxisLabel: '#101010',
      crosshairAxisLabelText: '#fefefe',
      line: DEFAULT_COLORS.line,
    })
    model.applyOptions({
      lineWidth: 2,
      lastPrice: { lineStyle: 'dashed' },
      colors: { lineSeries: null, lastPrice: null, crosshairAxisLabel: null, crosshairAxisLabelText: null },
    })
    expect(model.options.lineWidth).toBe(2)
    expect(model.options.lastPrice.lineStyle).toBe('dashed')
    expect(model.options.colors).toMatchObject({
      lineSeries: null,
      lastPrice: null,
      crosshairAxisLabel: null,
      crosshairAxisLabelText: null,
    })
  })
})
