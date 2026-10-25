// SPDX-License-Identifier: AGPL-3.0-only
import '@fontsource-variable/inter'
import { createChart, drawingLayer, type Bar, type ChartApi, type ChartOptions, type DeepPartial } from '../../src'
import { CVD, FIVE_MINUTE, HISTORY, SAMPLES } from '../fixtures/btcusdt-1m'

// e2e 测试台：测试经 window.harness 挂图表、喂数据、读状态。数据是录下的真实行情（见 fixtures），只用于测试。
// 为了截图稳定，默认关掉倒计时（随时间变）和线图脉冲（一直在动），也不挂图上的按钮（它们跟着指针出没，
// 浏览器启动时指针默认落在左上角、正好在图上）；测按钮的用例自己打开。

const STILL: DeepPartial<ChartOptions> = {
  font: '11px "Inter Variable", system-ui, sans-serif',
  intervalMs: null,
  timeZone: 'utc',
  precision: 2,
  lastPrice: { pulse: false },
  buttons: { navigation: 'hidden', pane: 'hidden' },
}

export type Harness = {
  chart: ChartApi | null
  /** 最近一次可见范围（整根序号）。 */
  range: { from: number; to: number; count: number } | null
  history: readonly Bar[]
  samples: readonly { at: number; bar: Bar }[]
  /** 加序列用：同一份行情合成的 5 分钟柱、累计 Delta（见 fixtures）。 */
  fiveMinute: readonly Bar[]
  cvd: readonly Bar[]
  /** 绘图层的工厂（测绘图手势用）。 */
  drawingLayer: typeof drawingLayer
  /** 重新挂一张图；spacing：每根间距（CSS 像素）。字体载完、画完两帧才返回。 */
  mount(options?: DeepPartial<ChartOptions>, setup?: { spacing?: number }): Promise<void>
  /** 等两帧（让一次重画落地）。 */
  frames(count?: number): Promise<void>
}

const frames = (count = 2) =>
  new Promise<void>((resolve) => {
    let left = count
    const tick = () => {
      if (--left <= 0) resolve()
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })

const harness: Harness = {
  chart: null,
  range: null,
  history: HISTORY,
  samples: SAMPLES,
  fiveMinute: FIVE_MINUTE,
  cvd: CVD,
  drawingLayer,
  async mount(options = {}, setup = {}) {
    harness.chart?.remove()
    await Promise.all(
      ['400 11px', '600 11px', '700 12px'].map((font) => document.fonts.load(`${font} "Inter Variable"`)),
    )
    const chart = createChart(document.getElementById('chart')!, {
      ...STILL,
      ...options,
      lastPrice: { ...STILL.lastPrice, ...options.lastPrice },
      buttons: { ...STILL.buttons, ...options.buttons },
      timeScale: { ...options.timeScale, ...(setup.spacing ? { barSpacing: setup.spacing } : {}) },
    })
    chart.subscribeVisibleRange((range) => {
      harness.range = range
    })
    chart.mainSeries().setData(HISTORY)
    harness.chart = chart
    await frames(3)
  },
  frames,
}

Object.assign(window, { harness })
