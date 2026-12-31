// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { ChartModel } from './chart-model'
import { COLLAPSED_HEIGHT } from './panes'
import { emptyOutput, type StudyOutput, type StudySpec } from '../studies/types'
import {
  DEFAULT_COLORS,
  DEFAULT_OPTIONS,
  mergeOptions,
  PRICE_VOLUME,
  type Bar,
  type ChartOptions,
  type DeepPartial,
} from './types'

/** 第 index 根在价位 100 + index 有一笔主动买。 */
const bars: Bar[] = Array.from({ length: 50 }, (_, index) => {
  const price = 100 + index
  const levels = new Float64Array(PRICE_VOLUME.stride)
  levels.set([price, 1, 1, 1, 0])
  return { time: index * 60_000, open: price, high: price, low: price, close: price, volume: 1, priceVolumes: levels }
})

describe('拿掉最右边的柱', () => {
  it('pop：柱、显示和时间轴一起变少，指标重算', () => {
    const model = new ChartModel({})
    model.setData(bars)
    model.setStudies([{ id: 'sma', type: 'sma' }])
    model.ensureStudies()
    model.pop(1)
    expect(model.raw).toEqual(bars.slice(0, -1))
    expect(model.display).toHaveLength(bars.length - 1)
    expect(model.studies[0].output).toBeNull()
  })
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

describe('自动缩放看什么', () => {
  /** 画面里这几根的高低各比收盘价宽出去一截：只看收盘价的图型缩不到高低，别的要缩到。 */
  const wide: Bar[] = Array.from({ length: 5 }, (_, index) => ({
    time: index * 60_000,
    open: 100,
    high: 120,
    low: 80,
    close: 100 + index,
    volume: 1,
  }))
  const extent = (seriesType: 'line' | 'candles' | 'hidden') => {
    const model = new ChartModel({ seriesType, timeScale: { barSpacing: 10, rightOffset: 0 } })
    model.time.setWidth(100)
    model.setData(wide)
    let seen = { low: 0, high: 0 }
    model.fit(model.display, 'snap', 100, (pane, _from, _to, range) => {
      if (pane === 'main') seen = { low: range.low, high: range.high }
    })
    return seen
  }

  it('隐藏图型照常按 K 线的高低缩放（跟蜡烛一样），不像线类只看收盘价', () => {
    expect(extent('line')).toEqual({ low: 100, high: 104 })
    expect(extent('candles')).toEqual({ low: 80, high: 120 })
    expect(extent('hidden')).toEqual({ low: 80, high: 120 })
  })
})

describe('价格轴选项：锁定比例、只按主图缩放、主价格轴的边', () => {
  const MINUTE = 60_000
  /** 前 10 根平在 100，之后每根涨 10：整段 99 到 201，后 10 根 109 到 201，贴合与锁定的范围差得开。 */
  const closeAt = (index: number) => (index < 10 ? 100 : 100 + (index - 9) * 10)
  const ramp = (): Bar[] =>
    Array.from({ length: 20 }, (_, index) => {
      const close = closeAt(index)
      return { time: index * MINUTE, open: close, high: close + 1, low: close - 1, close, volume: 1 }
    })
  /** 画面正好放下 20 根（每根 10 像素、右边不留白），主图高 300。 */
  function chart(priceScale: DeepPartial<ChartOptions['priceScale']> = {}) {
    const model = new ChartModel({ priceScale, timeScale: { barSpacing: 10, rightOffset: 0 } })
    model.time.setWidth(200)
    model.layoutPanes(300)
    model.setData(ramp())
    return model
  }
  const fit = (model: ChartModel, extra: Parameters<ChartModel['fit']>[3] = () => {}) =>
    model.fit(model.display, 'snap', 200, extra)
  const top = (model: ChartModel) => model.price.priceAt(0)
  const bottom = (model: ChartModel) => model.price.priceAt(300)
  const span = (model: ChartModel) => top(model) - bottom(model)
  const centre = (model: ChartModel) => (top(model) + bottom(model)) / 2

  it('可画层只影响自动贴合，不覆盖手动、只按主图缩放和锁定比例', () => {
    const extra: Parameters<ChartModel['fit']>[3] = (_id, _from, _to, range) => {
      range.margins = { above: 30, below: 60 }
    }
    const model = chart()
    fit(model, extra)
    expect(model.price.yOf(99)).toBeCloseTo(240)
    expect(model.price.yOf(201)).toBeCloseTo(30)
    fit(model)
    expect(model.price.yOf(99)).toBeCloseTo(285)
    for (const option of [{ autoScale: false }, { mainOnly: true }, { lockRatio: true }]) {
      const fixed = chart(option)
      fit(fixed, extra)
      expect(fixed.price.yOf(99)).toBeCloseTo(285)
      expect(fixed.price.yOf(201)).toBeCloseTo(15)
    }
  })

  it('手动缩放重载后只在没有价格范围时贴合一次，后续缩放时间轴不追价', () => {
    const model = chart({ autoScale: false })
    fit(model)
    expect(model.price.isFitted).toBe(true)
    expect(span(model)).toBeCloseTo((201 - 99) / 0.9)
    expect(centre(model)).toBeCloseTo(150)
    expect(model.price.autoScale).toBe(false)
    const first = model.price.priceRange()
    model.time.zoom(2, 200)
    fit(model)
    expect(model.price.priceRange()).toEqual(first)
  })

  it('手动缩放先恢复了价格范围，随后到达的 K 线不覆盖它', () => {
    const model = chart({ autoScale: false })
    model.price.setPriceRange(110, 160)
    fit(model)
    expect(model.price.priceRange()).toEqual({ low: 110, high: 160 })
    model.setData(ramp())
    fit(model)
    expect(model.price.priceRange()).toEqual({ low: 110, high: 160 })
    expect(model.price.isFitted).toBe(true)
    expect(model.price.autoScale).toBe(false)
  })

  it('锁定比例：时间轴缩放时价格范围按 K 线间距反比伸缩、中心不动；不锁则贴合可见的 K 线', () => {
    const free = chart()
    fit(free)
    free.time.zoom(2, 200)
    fit(free)
    // 不锁：只剩后 10 根（109 到 201 再加上下边距）。
    expect(span(free)).toBeCloseTo((201 - 109) / 0.9)

    const locked = chart({ lockRatio: true })
    fit(locked)
    const [first, firstCentre] = [span(locked), centre(locked)]
    expect(first).toBeCloseTo((201 - 99) / 0.9)
    locked.time.zoom(2, 200)
    fit(locked)
    expect(span(locked)).toBeCloseTo(first / 2)
    expect(centre(locked)).toBeCloseTo(firstCentre)
    locked.time.zoom(0.25, 200)
    fit(locked)
    expect(span(locked)).toBeCloseTo(first * 2)
  })

  it('锁定比例：竖直拖图（平移价格）不改比例；拉伸价格轴改的就是被锁的比例；重置回到贴合并且仍锁着', () => {
    const model = chart({ lockRatio: true })
    fit(model)
    const [first, firstCentre] = [span(model), centre(model)]
    model.price.shift(60)
    fit(model)
    expect(span(model)).toBeCloseTo(first)
    expect(centre(model)).not.toBeCloseTo(firstCentre)
    model.stretchPane(0, 2)
    const stretched = span(model)
    expect(stretched).toBeCloseTo(first * 2)
    model.time.zoom(2, 200)
    fit(model)
    expect(span(model)).toBeCloseTo(stretched / 2)
    model.resetPane(0)
    model.time.zoom(0.5, 200)
    fit(model)
    // 重置：按现在的画面重新贴合（20 根都可见，范围 99 到 201）并重新量比例，但没有解锁。
    expect(span(model)).toBeCloseTo((201 - 99) / 0.9)
    expect(centre(model)).toBeCloseTo((201 + 99) / 2)
    expect(model.price.autoScale).toBe(false)
    model.time.zoom(2, 200)
    fit(model)
    expect(span(model)).toBeCloseTo((201 - 99) / 0.9 / 2)
  })

  it('锁定比例：解锁后自动缩放回到贴合；换坐标模式后重新量比例', () => {
    const model = chart({ lockRatio: true })
    fit(model)
    const first = span(model)
    model.applyOptions({ priceScale: { lockRatio: false, autoScale: true } })
    model.time.zoom(2, 200)
    fit(model)
    expect(span(model)).toBeCloseTo((201 - 109) / 0.9)
    model.applyOptions({ priceScale: { lockRatio: true, autoScale: true } })
    fit(model)
    const relocked = span(model)
    expect(relocked).not.toBeCloseTo(first)
    model.applyOptions({ priceScale: { mode: 'percent' } })
    fit(model)
    const percent = model.price.ratio(model.time.barSpacing)
    model.time.zoom(2, 200)
    fit(model)
    expect(model.price.ratio(model.time.barSpacing)).toBeCloseTo(percent)
  })

  it('锁定比例：主图被别的格最大化收成细条时不记比例，展开后照常量（跟一直展开着量出来的一样）', () => {
    const make = () => {
      const model = chart({ lockRatio: true })
      model.setStudies([{ id: 'rsi', type: 'rsi' }])
      model.layoutPanes(300)
      return model
    }
    const squeezed = make()
    squeezed.setPaneLayout({ collapsed: [], maximized: 'rsi' })
    fit(squeezed)
    expect(squeezed.mainPane.collapsed).toBe(true)
    squeezed.setPaneLayout({ collapsed: [], maximized: null })
    fit(squeezed)
    const plain = make()
    fit(plain)
    expect(span(squeezed)).toBeCloseTo(span(plain))
    squeezed.time.zoom(2, 200)
    plain.time.zoom(2, 200)
    fit(squeezed)
    fit(plain)
    expect(span(squeezed)).toBeCloseTo(span(plain))
  })

  it('只按主图缩放：共用主价格轴的序列与可画层给的范围都不并进主价格轴', () => {
    const wide = (model: ChartModel) => {
      const series = model.addSeries('line', {})
      series.setData(
        ramp().map((item) => ({ ...item, close: item.close + 1000 })),
        model.raw,
      )
      return series
    }
    const stretch: Parameters<ChartModel['fit']>[3] = (id, _from, _to, range) => {
      if (id === 'main') range.high = Math.max(range.high, 5000)
    }
    const all = chart()
    wide(all)
    fit(all, stretch)
    expect(top(all)).toBeGreaterThan(5000)

    const only = chart({ mainOnly: true })
    const series = wide(only)
    fit(only, stretch)
    expect(top(only)).toBeLessThan(250)
    expect(span(only)).toBeCloseTo((201 - 99) / 0.9)
    // 序列仍在主价格轴上（画在轴外也不挪到别的轴），只是不参与定范围。
    expect(only.scaleOf(series)).toBe(only.price)
  })

  it('主价格轴的边：priceScaleId 指的是边，跟主价格轴同一边的序列共用主轴，另一边的是副价格轴', () => {
    const model = chart()
    expect(model.mainSide()).toBe('right')
    const same = model.addSeries('line', { priceScaleId: 'right' })
    const other = model.addSeries('line', { priceScaleId: 'left' })
    for (const series of [same, other]) series.setData(ramp(), model.raw)
    fit(model)
    expect(model.scaleOf(same)).toBe(model.price)
    expect(model.scaleOf(other)).toBe(model.secondaryScale())
    expect(model.seriesLabel(same)!.axis).toBe('primary')
    expect(model.seriesLabel(other)!.axis).toBe('secondary')

    // 主价格轴挪到左边：id 指的边没变，谁是主轴、谁是副轴换过来。
    model.applyOptions({ priceScale: { side: 'left' } })
    fit(model)
    expect(model.mainSide()).toBe('left')
    expect(model.secondarySide()).toBe('right')
    expect(model.scaleOf(other)).toBe(model.price)
    expect(model.scaleOf(same)).toBe(model.secondaryScale())
    expect(model.seriesLabel(other)!.axis).toBe('primary')
    expect(model.seriesLabel(same)!.axis).toBe('secondary')
    // 副价格轴上下留的边距跟着主价格轴。
    model.applyOptions({ priceScale: { marginTop: 0.2 } })
    expect(model.secondaryScale()!.marginTop).toBe(0.2)

    // 副价格轴上没有序列了就没有这条轴。
    model.removeSeries(same)
    expect(model.secondaryScale()).toBeNull()
  })

  it('重置所有窗格：没锁的回到自动缩放', () => {
    const model = chart()
    fit(model)
    model.stretchPane(0, 2)
    expect(model.price.autoScale).toBe(false)
    model.resetPanes()
    expect(model.price.autoScale).toBe(true)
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

  it('宿主给了线名的文字：图例读数与导出数据用它，没给的回到包里的英文默认', () => {
    const model = new ChartModel({
      localization: {
        locale: 'zh-CN',
        labels: (id) => (id === 'study.ichimoku.plot.conversion' ? '转换线' : undefined),
      },
    })
    model.setData(series)
    model.setStudies([{ id: 'ich', type: 'ichimoku', inputs: { conversion: 2, base: 3, spanB: 4, displacement: 3 } }])
    const titles = (plots: { key: string; title: string }[]) => Object.fromEntries(plots.map((p) => [p.key, p.title]))
    expect(titles(model.studyData()[0].plots)).toMatchObject({ conversion: '转换线', base: 'Base line' })
    expect(titles(model.studyReadout(null)[0].values)).toMatchObject({ conversion: '转换线', base: 'Base line' })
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
    expect(model.paneInfo(0, 0).map((pane) => pane.maximized)).toEqual([false, false, true, false])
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

describe('指标关掉副图输出后收起空窗格（#1123）', () => {
  const model = () => {
    const chart = new ChartModel({ timeScale: { barSpacing: 10, rightOffset: 0 } })
    chart.time.setWidth(100)
    chart.setData(bars)
    return chart
  }
  const ids = (chart: ChartModel) => chart.panes.map((pane) => pane.id)
  /** 宿主给的指标：不叠加，输出由 make 给。 */
  const own = (id: string, make: () => StudyOutput): StudySpec => ({
    id,
    type: id,
    def: { id, title: id, short: id, overlay: false, precision: 2, inputs: [], compute: make },
  })

  it('成交量异动关掉「副图柱」：算完副图收起，图例进主图；再打开副图回来', () => {
    const chart = model()
    chart.setStudies([{ id: 'spike', type: 'volume-spike', inputs: { length: 5, histogram: false } }])
    // 还没算：先按占着排。
    expect(ids(chart)).toEqual(['main', 'spike'])
    chart.ensureStudies()
    expect(ids(chart)).toEqual(['main'])
    expect(chart.studyReadout(null).map((item) => item.pane)).toEqual(['main'])
    expect(chart.studyData().map((item) => item.pane)).toEqual(['main'])
    // 主图那一格的高度占满：没有留一块空副图。
    chart.layoutPanes(400)
    expect(chart.panes.map((pane) => pane.box.height)).toEqual([400])
    chart.setStudies([{ id: 'spike', type: 'volume-spike', inputs: { length: 5, histogram: true } }])
    chart.ensureStudies()
    expect(ids(chart)).toEqual(['main', 'spike'])
    expect(chart.studyReadout(null).map((item) => item.pane)).toEqual(['spike'])
  })

  it('输出没有线、带、水平线、水平带、背景、表格的不占副图；有其中一样的照占', () => {
    const chart = model()
    chart.setStudies([
      own('marks-only', () => ({ ...emptyOutput(), marks: { shapes: [] } })),
      own('levels-only', () => ({ ...emptyOutput(), levels: [{ value: 1, color: 'x' }] })),
      own('nothing', emptyOutput),
      { id: 'rsi', type: 'rsi' },
    ])
    chart.ensureStudies()
    expect(ids(chart)).toEqual(['main', 'levels-only', 'rsi'])
  })

  it('要逐笔的指标在没有逐笔的柱上（computeStudy 给空输出）副图照留，图例在副图里写缺逐笔', () => {
    const chart = new ChartModel({ timeScale: { barSpacing: 10, rightOffset: 0 } })
    chart.time.setWidth(100)
    chart.setData(bars.map(({ priceVolumes: _levels, ...bar }) => bar))
    const delta = own('delta', () => ({
      ...emptyOutput(),
      plots: [{ key: 'd', title: 'd', kind: 'line', values: [], color: 'x' }],
    }))
    chart.setStudies([{ ...delta, def: { ...delta.def!, needs: 'trades' } }])
    chart.ensureStudies()
    expect(chart.studies[0].output!.plots).toEqual([])
    expect(ids(chart)).toEqual(['main', 'delta'])
    expect(chart.studyReadout(null)).toMatchObject([{ pane: 'delta', missing: 'trades' }])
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
      format: 'scale',
      name: null,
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

describe('priceFormatter 选项', () => {
  it('建图与改选项都落到主价格轴上；给 null 退回按精度写；百分比坐标不用它', () => {
    const format = (price: number) => `<${price.toFixed(1)}>`
    const model = new ChartModel({ priceFormatter: format })
    expect(model.price.format(1234.5, 2)).toBe('<1234.5>')
    expect(model.paneFormat(model.mainPane)(2)).toBe('<2.0>')
    model.applyOptions({ priceFormatter: null })
    expect(model.price.format(1234.5, 2)).toBe('1234.50')
    model.applyOptions({ priceFormatter: format, priceScale: { mode: 'percent' } })
    expect(model.price.format(1234.5, 2).startsWith('<')).toBe(false)
    model.applyOptions({ priceScale: { mode: 'normal' } })
    expect(model.price.format(7, 2)).toBe('<7.0>')
  })
})

describe('序列放进新的副图（比较品种的「新面板」）', () => {
  function modelWithSeriesPane() {
    const model = new ChartModel({ timeScale: { barSpacing: 10, rightOffset: 0 } })
    model.time.setWidth(100)
    model.setData(bars)
    model.setStudies([
      { id: 'rsi', type: 'rsi' },
      { id: 'macd', type: 'macd' },
    ])
    model.layoutPanes(401)
    const other = bars.map((bar) => ({
      ...bar,
      open: bar.open * 10,
      high: bar.high * 10,
      low: bar.low * 10,
      close: bar.close * 10,
    }))
    const series = model.addSeries('line', { pane: 'cmp-1' })
    series.setData(other, model.raw)
    return { model, series }
  }
  const ids = (model: ChartModel) => model.panes.map((pane) => pane.id)

  it('序列要的副图排在指标的副图后面，有自己的高度；拿掉序列副图跟着收掉', () => {
    const { model, series } = modelWithSeriesPane()
    expect(ids(model)).toEqual(['main', 'rsi', 'macd', 'cmp-1'])
    const pane = model.paneById('cmp-1')!
    expect(pane.series).toBe(true)
    expect(pane.box.height).toBeGreaterThan(0)
    const last = model.panes[model.panes.length - 1]
    expect(last.box.top + last.box.height).toBe(401)
    model.removeSeries(series)
    expect(ids(model)).toEqual(['main', 'rsi', 'macd'])
  })

  it('同一个 pane id 的序列共用一格；换窗格（applyOptions）时副图跟着挪', () => {
    const { model, series } = modelWithSeriesPane()
    const second = model.addSeries('area', { pane: 'cmp-1' })
    expect(ids(model)).toEqual(['main', 'rsi', 'macd', 'cmp-1'])
    model.applySeriesOptions(second, { pane: 'cmp-2' })
    expect(ids(model)).toEqual(['main', 'rsi', 'macd', 'cmp-1', 'cmp-2'])
    model.applySeriesOptions(series, { pane: null })
    expect(ids(model)).toEqual(['main', 'rsi', 'macd', 'cmp-2'])
  })

  it('副图自己缩放：不并进主图价格轴，价格轴在自己那一格，最新值标在副图轴上', () => {
    const { model, series } = modelWithSeriesPane()
    model.fit(model.display, 'snap', 100, () => {})
    const pane = model.paneById('cmp-1')!
    expect(model.scaleOf(series)).toBe(pane.price)
    // 序列的价格是主序列的 10 倍，主图的范围不受影响。
    expect(model.price.priceAt(0)).toBeLessThan(300)
    expect(pane.price.priceAt(0)).toBeGreaterThan(1000)
    expect(model.seriesLabel(series)).toMatchObject({
      axis: 'primary',
      text: series.last()!.close.toFixed(series.precision),
    })
    expect(model.paneFormat(pane)(1234.5)).toBe((1234.5).toFixed(series.precision))
    // 没有叠加轴，也没有副价格轴。
    expect(model.secondaryScale()).toBeNull()
    expect(model.overlays.size).toBe(0)
  })

  it('折叠、最大化对序列的副图也起作用；它和主图一样不能上移下移，指标的副图也不能换到它后面', () => {
    const { model } = modelWithSeriesPane()
    model.setPaneLayout({ collapsed: ['cmp-1'], maximized: null })
    expect(model.paneById('cmp-1')!.collapsed).toBe(true)
    expect(model.paneById('cmp-1')!.box.height).toBe(COLLAPSED_HEIGHT)
    model.setPaneLayout({ collapsed: [], maximized: 'cmp-1' })
    expect(model.panes.map((pane) => pane.collapsed)).toEqual([true, true, true, false])
    expect(model.paneLayout().maximized).toBe('cmp-1')
    expect(model.paneInfo(0, 0).map((pane) => [pane.up, pane.down])).toEqual([
      [false, false],
      [false, true],
      [true, false],
      [false, false],
    ])
    expect(model.movePane('macd', 1)).toBeNull()
    expect(model.movePane('cmp-1', -1)).toBeNull()
  })

  it('画在主图上的序列（pane 为 null）不开副图', () => {
    const model = new ChartModel({})
    model.setData(bars)
    model.addSeries('line', {})
    expect(model.panes.map((pane) => pane.id)).toEqual(['main'])
  })
})

describe('forceOverlay 拆分与副图绘图对象（#3731）', () => {
  const own = (id: string, make: () => StudyOutput): StudySpec => ({
    id,
    type: id,
    def: { id, title: id, short: id, overlay: false, precision: 2, inputs: [], compute: make },
  })

  it('副图指标里的 forceOverlay 线并入主图缩放，副图保持独立 RSI 坐标轴不被主图价格压扁', () => {
    const model = new ChartModel({ timeScale: { barSpacing: 10, rightOffset: 0 } })
    model.time.setWidth(200)
    // 主图价格在 50000 附近，副图 RSI 在 30..70 之间：差距近千倍，若混在一起 RSI 会被压成直线。
    const highBars: Bar[] = Array.from({ length: 30 }, (_, index) => {
      const price = 50000 + index * 10
      return { time: index * 60_000, open: price, high: price + 5, low: price - 5, close: price, volume: 1 }
    })
    model.setData(highBars)
    const rsiValues = highBars.map((_, index) => 30 + (index % 41))
    const emaValues = highBars.map((bar) => bar.close + 500)
    model.setStudies([
      own('parity', () => ({
        ...emptyOutput(),
        plots: [
          { key: 'rsi', title: 'RSI', kind: 'line', values: rsiValues, color: '#2962ffff' },
          { key: 'ema', title: 'EMA', kind: 'line', values: emaValues, color: '#ff9800ff', forceOverlay: true },
        ],
        labels: [
          {
            id: 'l1',
            index: highBars.length - 1,
            y: highBars[highBars.length - 1].high,
            yloc: 'price',
            text: 'High',
            color: '#2196f3ff',
            textColor: '#ffffffff',
            style: 'label_down',
            forceOverlay: true,
          },
        ],
        tables: [
          {
            id: 't1',
            position: 'top_right',
            columns: 1,
            rows: 1,
            forceOverlay: true,
            cells: [
              {
                column: 0,
                row: 0,
                text: 'Last',
                textColor: '#ffffffff',
                backgroundColor: '#2196f3ff',
              },
            ],
          },
        ],
      })),
    ])
    model.ensureStudies()
    expect(model.panes.map((pane) => pane.id)).toEqual(['main', 'parity'])
    model.layoutPanes(400)
    model.fit()
    const mainRange = model.mainPane.price.range()
    const subRange = model.panes[1].price.range()
    // EMA (+500) 被并进主图价格轴；副图范围严格留在 RSI 区间内，不受 50500 影响。
    expect(mainRange.high).toBeGreaterThanOrEqual(highBars[highBars.length - 1].close + 500)
    expect(subRange.low).toBeGreaterThanOrEqual(0)
    expect(subRange.high).toBeLessThan(100)
    // 读数中 forceOverlay 线按主图精度写，非 forceOverlay 线按副图精度写。
    const [readout] = model.studyReadout(null)
    expect(readout.pane).toBe('parity')
    expect(readout.values.map((item) => item.key)).toEqual(['rsi', 'ema'])
  })

  it('只剩 forceOverlay 输出时收起空副图；有副图本地 table/label 时照占副图；删掉指标后全部清空', () => {
    const model = new ChartModel({ timeScale: { barSpacing: 10, rightOffset: 0 } })
    model.time.setWidth(200)
    model.setData(bars)
    model.setStudies([
      own('forced-only', () => ({
        ...emptyOutput(),
        plots: [
          {
            key: 'ema',
            title: 'EMA',
            kind: 'line',
            values: bars.map((bar) => bar.close),
            color: '#f00',
            forceOverlay: true,
          },
        ],
        tables: [
          {
            id: 't1',
            position: 'top_right',
            columns: 1,
            rows: 1,
            forceOverlay: true,
            cells: [{ column: 0, row: 0, text: 'Last', textColor: '#fff', backgroundColor: '#2196f3ff' }],
          },
        ],
      })),
      own('pane-table', () => ({
        ...emptyOutput(),
        tables: [
          {
            id: 't2',
            position: 'bottom_left',
            columns: 1,
            rows: 1,
            cells: [{ column: 0, row: 0, text: 'Sub', textColor: '#fff', backgroundColor: '#2196f3ff' }],
          },
        ],
      })),
    ])
    model.ensureStudies()
    expect(model.panes.map((pane) => pane.id)).toEqual(['main', 'pane-table'])
    model.setStudies([])
    model.ensureStudies()
    expect(model.panes.map((pane) => pane.id)).toEqual(['main'])
    expect(model.studyReadout(null)).toEqual([])
  })
})
