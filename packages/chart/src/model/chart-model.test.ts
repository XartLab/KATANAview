import { describe, expect, it } from 'vite-plus/test'
import { ChartModel } from './chart-model'
import { PRICE_VOLUME, type Bar } from './types'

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
