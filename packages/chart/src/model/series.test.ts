// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { ChartModel } from './chart-model'
import { AddedSeries, DEFAULT_SERIES_OPTIONS, alignBars } from './series'
import type { Bar } from './types'

const MINUTE = 60_000
const bar = (time: number, close: number, extra: Partial<Bar> = {}): Bar => ({
  time,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
  ...extra,
})
/** 主序列：第 i 根在 i 分钟、收盘 100 + i。 */
const mainBars = (count: number, from = 0) =>
  Array.from({ length: count }, (_, index) => bar((from + index) * MINUTE, 100 + from + index))

describe('加上的序列对到主序列的 K 线上', () => {
  it('时间一样的一一对上；主序列有、序列没有的那根是空的', () => {
    const main = mainBars(4)
    const aligned = alignBars(main, [bar(0, 10), bar(2 * MINUTE, 12), bar(3 * MINUTE, 13)])
    expect(aligned.map((item) => item?.close ?? null)).toEqual([10, null, 12, 13])
    expect(aligned[2]!.time).toBe(2 * MINUTE)
  })

  it('落在两根之间的那根归包含它的那根（开盘时间不晚于它的最后一根）；几根落进同一根并成一根', () => {
    const main = [bar(0, 1), bar(5 * MINUTE, 1), bar(10 * MINUTE, 1)]
    const minutes = [
      bar(0, 10, { open: 9, high: 11, low: 8, volume: 2 }),
      bar(1 * MINUTE, 12, { open: 10, high: 15, low: 10, volume: 3 }),
      bar(4 * MINUTE, 11, { open: 12, high: 12, low: 7, volume: 1 }),
      bar(7 * MINUTE, 20),
    ]
    const aligned = alignBars(main, minutes)
    // 0–4 分钟并进第 0 根：开取第一根、收取最后一根、高低取最大最小、量相加；时间是主序列那根的。
    expect(aligned[0]).toEqual({ time: 0, open: 9, high: 15, low: 7, close: 11, volume: 6 })
    expect(aligned[1]).toEqual({ time: 5 * MINUTE, open: 20, high: 20, low: 20, close: 20, volume: 1 })
    expect(aligned[2]).toBeNull()
  })

  it('早于主序列第一根的不显示；晚于最后一根的都落在最后一根里', () => {
    const main = mainBars(3, 10)
    const aligned = alignBars(main, [
      bar(5 * MINUTE, 1),
      bar(11 * MINUTE, 2),
      bar(12 * MINUTE, 3),
      bar(13 * MINUTE, 4),
      bar(20 * MINUTE, 5),
    ])
    expect(aligned.map((item) => item?.close ?? null)).toEqual([null, 2, 5])
  })

  it('非时间柱：几根主序列 K 线同一时间开时，落在最后那一根', () => {
    const main = [bar(0, 1), bar(MINUTE, 1), bar(MINUTE, 1), bar(2 * MINUTE, 1)]
    expect(alignBars(main, [bar(MINUTE, 7)]).map((item) => item?.close ?? null)).toEqual([null, null, 7, null])
  })

  it('序列补历史、实时更新后重新对齐；比最后一根早的更新忽略', () => {
    const main = mainBars(5)
    const series = new AddedSeries('line', DEFAULT_SERIES_OPTIONS)
    series.setData([bar(3 * MINUTE, 3)], main)
    expect(series.prependData([bar(MINUTE, 1), bar(3 * MINUTE, 99)], main)).toBe(1)
    expect(series.update(bar(4 * MINUTE, 4), undefined, main)).toBe(true)
    expect(series.update(bar(4 * MINUTE, 5), undefined, main)).toBe(true)
    expect(series.update(bar(2 * MINUTE, 2), undefined, main)).toBe(false)
    expect(series.aligned.map((item) => item?.close ?? null)).toEqual([null, 1, null, 3, 5])
  })
})

describe('加上的序列在图上', () => {
  /** 主序列 20 根，画面正好放下（每根 10 像素、右边不留白）。 */
  function chart(mode: 'normal' | 'percent' | 'indexed' = 'normal') {
    const model = new ChartModel({ priceScale: { mode }, timeScale: { barSpacing: 10, rightOffset: 0 } })
    model.time.setWidth(200)
    model.layoutPanes(300)
    model.setData(mainBars(20))
    return model
  }
  const fit = (model: ChartModel) => model.fit(model.display, 'snap', 200, () => {})

  it('主序列补历史、实时更新后，序列重新对齐', () => {
    const model = chart()
    const series = model.addSeries('line', {})
    series.setData([bar(19 * MINUTE, 50), bar(20 * MINUTE, 51)], model.raw)
    expect(series.aligned.at(-1)!.close).toBe(51)
    model.update(bar(20 * MINUTE, 120))
    expect(series.aligned.slice(-2).map((item) => item?.close ?? null)).toEqual([50, 51])
    model.prependData(mainBars(5, -5))
    expect(series.aligned).toHaveLength(26)
    expect(series.aligned.at(-1)!.close).toBe(51)
  })

  it('跟主序列共用主图价格轴的序列算进自动缩放；叠加轴自己缩放，不影响主图', () => {
    const model = chart()
    fit(model)
    const before = [model.price.priceAt(300), model.price.priceAt(0)]
    const high = model.addSeries('line', {})
    high.setData(
      mainBars(20).map((item) => ({ ...item, close: item.close + 1000 })),
      model.raw,
    )
    fit(model)
    expect(model.price.priceAt(0)).toBeGreaterThan(1100)
    model.removeSeries(high)
    const overlay = model.addSeries('line', { priceScaleId: 'cvd' })
    overlay.setData(
      mainBars(20).map((item, index) => ({ ...item, close: -index })),
      model.raw,
    )
    fit(model)
    expect([model.price.priceAt(300), model.price.priceAt(0)]).toEqual(before)
    const scale = model.scaleOf(overlay)
    expect(scale).not.toBe(model.price)
    // 叠加轴上下各留 10%：最低 −19 在下边往上 10%，最高 0 在上边往下 10%。
    expect(scale.yOf(-19)).toBeCloseTo(270)
    expect(scale.yOf(0)).toBeCloseTo(30)
    // 没人用的叠加轴去掉。
    model.removeSeries(overlay)
    expect(model.overlays.size).toBe(0)
  })

  it('百分比坐标：序列按自己可见的第一个值算百分比，跟主序列在同一个轴上从 0% 比涨跌', () => {
    const model = chart('percent')
    const series = model.addSeries('line', {})
    // 序列从 50 起每根涨 1%：可见第一根是 0%，第 10 根是 +10%（主序列第 10 根是 110 / 100，也是 +10%）。
    series.setData(
      mainBars(20).map((item, index) => ({ ...item, close: 50 * (1 + index / 100) })),
      model.raw,
    )
    fit(model)
    const first = series.points.find((point) => point.index === 0)!
    const tenth = series.points.find((point) => point.index === 10)!
    expect(model.price.yOf(first.bar.close)).toBeCloseTo(model.price.yOf(model.display[0].close))
    expect(model.price.format(tenth.bar.close, 2)).toBe('+10.00%')
    expect(model.seriesLabel(series)!.text).toBe('+19.00%')
    // 常规坐标下是原价、按序列自己的精度写。
    model.applyOptions({ priceScale: { mode: 'normal' } })
    fit(model)
    expect(series.points.find((point) => point.index === 10)!.bar.close).toBeCloseTo(55)
    expect(model.seriesLabel(series)!.text).toBe('59.5')
  })

  it('以 100 为基准：序列按自己可见的第一个值记为 100，跟主序列在同一个轴上比涨跌', () => {
    const model = chart('indexed')
    const series = model.addSeries('line', {})
    // 序列从 50 起每根涨 1%：可见第一根是 100，第 10 根是 110（主序列第 10 根是 110 / 100，也是 110）。
    series.setData(
      mainBars(20).map((item, index) => ({ ...item, close: 50 * (1 + index / 100) })),
      model.raw,
    )
    fit(model)
    const first = series.points.find((point) => point.index === 0)!
    const tenth = series.points.find((point) => point.index === 10)!
    expect(model.price.yOf(first.bar.close)).toBeCloseTo(model.price.yOf(model.display[0].close))
    expect(model.price.format(tenth.bar.close, 2)).toBe('110.00')
    expect(model.seriesLabel(series)!.text).toBe('119.00')
    expect(model.price.format(model.display[0].close, 2)).toBe('100.00')
  })

  it('这一帧画的点：可见范围里对上了的，加上两边各最近的一个；关掉的不画、不标', () => {
    const model = chart()
    model.setData(mainBars(40))
    model.time.scrollBars(-10)
    const { from, to } = model.time.visibleRange()
    expect(from).toBeGreaterThan(4)
    expect(to).toBeLessThan(36)
    const series = model.addSeries('line', {})
    // 每 4 根一个点。
    series.setData(
      mainBars(40).filter((_, index) => index % 4 === 0),
      model.raw,
    )
    fit(model)
    const indexes = series.points.map((point) => point.index)
    const inside = indexes.filter((index) => index >= from && index <= to)
    expect(inside.every((index) => index % 4 === 0)).toBe(true)
    expect(indexes[0]).toBeLessThan(from)
    expect(indexes.at(-1)).toBeGreaterThan(to)
    model.applySeriesOptions(series, { visible: false })
    fit(model)
    expect(series.points).toEqual([])
    expect(model.seriesLabel(series)).toBeNull()
  })

  it('最新值标签在主图价格轴或左价格轴上：叠加轴、关了 lastValueVisible 的不标', () => {
    const model = chart()
    const series = model.addSeries('line', { priceScaleId: 'other' })
    series.setData(mainBars(20), model.raw)
    fit(model)
    expect(model.seriesLabel(series)).toBeNull()
    model.applySeriesOptions(series, { priceScaleId: 'right', lastValueVisible: false })
    fit(model)
    expect(model.seriesLabel(series)).toBeNull()
    model.applySeriesOptions(series, { lastValueVisible: true })
    fit(model)
    expect(model.seriesLabel(series)).toEqual({ price: 119, text: '119', axis: 'primary' })
    model.applySeriesOptions(series, { priceScaleId: 'left' })
    fit(model)
    expect(model.seriesLabel(series)).toEqual({ price: 119, text: '119', axis: 'secondary' })
  })

  it('左价格轴：有序列放在左轴上才有；常规坐标、自己缩放，上下边距跟主图价格轴一样；数字按左轴上的序列里最多的小数位', () => {
    const model = chart('percent')
    expect(model.secondaryScale()).toBeNull()
    const series = model.addSeries('line', { priceScaleId: 'left' })
    series.setData(
      mainBars(20).map((item) => ({ ...item, close: item.close / 100 })),
      model.raw,
    )
    const left = model.secondaryScale()!
    expect(left.mode).toBe('normal')
    expect([left.marginTop, left.marginBottom]).toEqual([
      model.options.priceScale.marginTop,
      model.options.priceScale.marginBottom,
    ])
    fit(model)
    // 百分比坐标只在主图价格轴上；左轴上的序列按原价、不换算。
    expect(series.points.find((point) => point.index === 0)!.bar.close).toBe(1)
    const inner = 1 - left.marginTop - left.marginBottom
    expect(left.yOf(1.19)).toBeCloseTo(300 * left.marginTop)
    expect(left.yOf(1)).toBeCloseTo(300 * (left.marginTop + inner))
    expect(model.secondaryFormat()(1.5)).toBe('1.50')
    model.applyOptions({ priceScale: { marginTop: 0.2 } })
    expect(left.marginTop).toBe(0.2)
    model.removeSeries(series)
    expect(model.secondaryScale()).toBeNull()
  })
})
