// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { liveCharts } from './live-charts'
import { chartPriceAt, chartPricePending } from './LiveChart'

// #977：价格轴还没按第一批 K 线排好时（visiblePriceRange() 是 null），coordinateToPrice 用的是初始的 0 到 1 的范围，
// 在 y=646 / 高 732 处算出 0.117（现场抓到的值），右键菜单把它写成「在 0.1 添加告警」。

const HEIGHT = 732

/** 引擎只给取价用到的几个接口：价轴没排好是 0 到 1 的范围，排好是 95778 到 98867（现场抓到的值）。 */
function fakeChart(fitted: boolean): ChartApi {
  const [low, high] = fitted ? [95778.56666666667, 98867.23333333334] : [0, 1]
  return {
    element: { getBoundingClientRect: () => ({ top: 0 }) },
    panes: () => [{ id: 'main', top: 0, height: HEIGHT }],
    coordinateToPrice: (y: number) => high - (y / HEIGHT) * (high - low),
    visiblePriceRange: () => (fitted ? { low, high } : null),
    options: () => ({ precision: 1 }),
    mainSeries: () => ({ bars: () => [] }),
  } as unknown as ChartApi
}

afterEach(() => liveCharts.clear())

describe('chartPriceAt（右键菜单取指针所在的价）', () => {
  it('价格轴还没排好时不给价，不给 0.1 这种假价', () => {
    liveCharts.set('p1', fakeChart(false))
    expect(chartPriceAt('p1', 646)).toBeNull()
  })

  it('价格轴排好了照常给价', () => {
    liveCharts.set('p1', fakeChart(true))
    expect(chartPriceAt('p1', 646)).toBe(96141.4)
  })

  it('chartPricePending：图建出来了、价轴没排好才是 true；没有图或排好了是 false', () => {
    expect(chartPricePending('p1')).toBe(false)
    liveCharts.set('p1', fakeChart(false))
    expect(chartPricePending('p1')).toBe(true)
    liveCharts.set('p1', fakeChart(true))
    expect(chartPricePending('p1')).toBe(false)
  })
})
