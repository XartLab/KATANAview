import { describe, expect, it } from 'vite-plus/test'
import { ChartModel } from './chart-model'
import { DEFAULT_COLORS, PRICE_VOLUME, type Bar } from './types'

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
    expect(model.options.crosshair).toEqual({ mode: 'normal', width: 1, style: 'dashed' })
    expect(model.options.watermark).toBeNull()
    expect(model.options.colors.axisText).toBeNull()
    expect(model.options.colors.paneSeparator).toBeNull()
    model.applyOptions({
      crosshair: { width: 3 },
      watermark: 'SIM1, M5',
      colors: { axisText: '#ffffff', paneSeparator: '#000000' },
    })
    expect(model.options.crosshair).toEqual({ mode: 'normal', width: 3, style: 'dashed' })
    expect(model.options.watermark).toBe('SIM1, M5')
    expect(model.options.colors).toMatchObject({ axisText: '#ffffff', paneSeparator: '#000000' })
    model.applyOptions({
      crosshair: { mode: 'hidden' },
      watermark: null,
      colors: { axisText: null, paneSeparator: null },
    })
    expect(model.options.crosshair).toEqual({ mode: 'hidden', width: 3, style: 'dashed' })
    expect(model.options.watermark).toBeNull()
    expect(model.options.colors.axisText).toBeNull()
    expect(model.options.colors.paneSeparator).toBeNull()
    expect(model.options.colors.crosshair).toBe(DEFAULT_COLORS.crosshair)
  })
})
