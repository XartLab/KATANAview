import { describe, expect, it } from 'vite-plus/test'
import { ChartModel } from './chart-model'
import { PRICE_VOLUME, type Bar, type ChartOptions, type DeepPartial } from './types'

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
