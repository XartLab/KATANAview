// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartGPUInstance, ChartGPUOptions, OHLCDataPoint } from '@chartgpu/chartgpu'
import type { Bar } from '../../src/model/types'
import { HEAT_LEVELS, HEAT_LOWER, HEAT_STOPS, HEAT_UPPER, generateHeat } from './heatmap'

// ChartGPU（MIT，npm @chartgpu/chartgpu 0.4.0，WebGPU）的 K 线与热力图系列，喂跟引擎基准同一份数据（#1930）。
// 外部渲染模式：每一步由基准自己「改视窗 → renderFrame → 等 GPU 提交完成」，不靠它自己的 rAF，这样量得到每步的 JS 时间与 GPU 完成时间。
// 视窗的改法：dataZoom 的百分比窗口（setZoomRange），跟 #1900 一样。

async function gpuDevice() {
  const adapter = await navigator.gpu.requestAdapter()
  if (!adapter) throw new Error('没有 WebGPU 适配器')
  // 默认限额下 1e6 根可能放不进一个缓冲，跟适配器要它支持的最大值。
  const device = await adapter.requestDevice({
    requiredLimits: {
      maxBufferSize: adapter.limits.maxBufferSize,
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
      maxTextureDimension2D: adapter.limits.maxTextureDimension2D,
    },
  })
  return {
    adapter,
    device,
    maxTexture: adapter.limits.maxTextureDimension2D,
    info: { vendor: adapter.info.vendor, architecture: adapter.info.architecture },
  }
}

export type GpuSession = {
  adapter: { vendor: string; architecture: string }
  chart: ChartGPUInstance
  /** 把视窗设成最后 visible 根（列），画一帧。 */
  show: (visible: number) => void
  frame: () => void
  /** 等到这一帧的 GPU 命令执行完。 */
  done: () => Promise<void>
  zoomRange: () => { start: number; end: number } | null
  dispose: () => void
}

function frameFns(chart: ChartGPUInstance, device: GPUDevice) {
  return {
    frame: () => void chart.renderFrame(),
    done: async () => {
      await Promise.resolve()
      await device.queue.onSubmittedWorkDone()
    },
  }
}

const theme = {
  colorPalette: ['#2ecc71', '#e74c3c'],
  backgroundColor: '#0e0f12',
  textColor: '#9a9ca3',
  axisLineColor: '#2a2c33',
  axisTickColor: '#2a2c33',
  gridLineColor: '#1c1e24',
  fontFamily: 'system-ui',
  fontSize: 10,
}

export async function setupChartGpuCandles(
  host: HTMLElement,
  bars: readonly Bar[],
  options: { sampling: 'none' | 'ohlc' },
): Promise<GpuSession & { append: (bar: Bar) => void; scrollBars: (count: number) => void; visible: () => number }> {
  const { ChartGPU } = await import('@chartgpu/chartgpu')
  const { adapter, device, info } = await gpuDevice()
  const container = document.createElement('div')
  container.style.cssText = `width:${host.clientWidth}px;height:${host.clientHeight}px`
  host.append(container)
  // 时间戳、开、收、低、高（ECharts 次序）。
  const data: OHLCDataPoint[] = bars.map((bar) => [bar.time, bar.open, bar.close, bar.low, bar.high] as const)
  const total = { n: data.length }
  const config: ChartGPUOptions = {
    theme,
    animation: false,
    legend: { show: false },
    tooltip: { show: false },
    renderMode: 'external',
    grid: { left: 56, right: 64, top: 12, bottom: 28 },
    xAxis: { type: 'time' },
    yAxis: { type: 'value', autoBounds: 'visible' },
    // minSpan 0：1e6 根里看 100 根只占 0.01%，默认的最小跨度会把窗口撑大。
    dataZoom: [{ type: 'inside', xAxisIndex: 0, minSpan: 0 }],
    series: [{ type: 'candlestick', data, sampling: options.sampling, priceLabel: false }],
  }
  const chart = await ChartGPU.create(container, config, { adapter, device })
  let view = 200
  let end = 100
  const range = (visible: number, endPercent: number) => {
    view = visible
    end = endPercent
    const span = (visible / total.n) * 100
    chart.setZoomRange(Math.max(0, end - span), end)
  }
  const fns = frameFns(chart, device)
  return {
    adapter: info,
    chart,
    show: (visible) => range(visible, 100),
    ...fns,
    zoomRange: () => chart.getZoomRange(),
    visible: () => view,
    scrollBars(count) {
      range(view, Math.min(100, Math.max(0, end + (count / total.n) * 100)))
    },
    append(bar) {
      chart.appendData(0, [[bar.time, bar.open, bar.close, bar.low, bar.high]])
      total.n++
    },
    dispose() {
      chart.dispose()
      container.remove()
      device.destroy()
    },
  }
}

export async function setupChartGpuHeatmap(
  host: HTMLElement,
  size: number,
  { width, height }: { width: number; height: number },
): Promise<
  GpuSession & {
    /** 看最后 visible 列往历史挪 count 列。 */
    pan: (count: number) => void
    /** 实时：追加第 i 条预先造好的列。 */
    live: (i: number) => void
    rows: number
  }
> {
  const { ChartGPU } = await import('@chartgpu/chartgpu')
  const { adapter, device, info, maxTexture } = await gpuDevice()
  // ChartGPU 的热力图把 z 放进一张纹理（宽 = 列数），不分块；超过适配器的单边上限就画不了（2026-11-14 实测：0.4.0 报 Texture size exceeded）。
  if (size > maxTexture) {
    device.destroy()
    throw new Error(`ChartGPU 热力图画不了 ${size} 列：纹理单边上限 ${maxTexture}`)
  }
  // 第一遍只量价格范围，第二遍填 z：生成器是确定的，两遍逐位相同。
  let low = Infinity
  let high = -Infinity
  generateHeat(size, (_c, _center, levels) => {
    for (const [price] of levels) {
      if (price < low) low = price
      if (price > high) high = price
    }
  })
  const rows = high - low + 1
  const z = new Float32Array(size * rows)
  const { centers, rnd } = generateHeat(size, (column, _center, levels) => {
    for (const [price, qty] of levels) z[(price - low) * size + column] = qty
  })
  const container = document.createElement('div')
  container.style.cssText = `width:${width}px;height:${height}px`
  host.append(container)
  const config: ChartGPUOptions = {
    theme,
    animation: false,
    legend: { show: false },
    tooltip: { show: false },
    renderMode: 'external',
    grid: { left: 56, right: 16, top: 12, bottom: 28 },
    xAxis: { type: 'value', min: 0, max: size },
    // 价格窗口：定在末尾那一列的中心上下各一半档数（引擎里跟着画面正中那一列走；这里只量像素与上传，不量跟随）。
    yAxis: { type: 'value', min: centers[size - 1] - HEAT_LEVELS / 2, max: centers[size - 1] + HEAT_LEVELS / 2 },
    dataZoom: [{ type: 'inside', xAxisIndex: 0, minSpan: 0 }],
    series: [
      {
        type: 'heatmap',
        data: { xStart: 0, xStep: 1, yStart: low, yStep: 1, columns: size, rows, z },
        colormap: HEAT_STOPS.map(([, color]) => color),
        zMin: HEAT_LOWER,
        zMax: HEAT_UPPER,
        cellAnchor: 'corner',
      },
    ],
  }
  const chart = await ChartGPU.create(container, config, { adapter, device })
  let view = 200
  let end = 100
  const apply = () => chart.setZoomRange(Math.max(0, end - (view / size) * 100), end)
  const lives = Array.from({ length: 300 }, () => {
    const column = new Float32Array(rows)
    const center = centers[size - 1]
    for (let offset = -60; offset < 60; offset++)
      column[center + offset - low] = Math.round(rnd() * 60 * (1 - Math.abs(offset) / 80))
    return column
  })
  return {
    adapter: info,
    chart,
    rows,
    show(visible) {
      view = visible
      end = 100
      apply()
    },
    pan(count) {
      end = Math.min(100, Math.max(0, end + (count / size) * 100))
      apply()
    },
    // ChartGPU 没有「改某一列」；原生的流式是 appendColumns，一帧追加一列（scrollX 不开，窗口不挪）。
    live: (i) => chart.updateHeatmap?.(0, { mode: 'appendColumns', columns: 1, z: lives[i], scrollX: false }),
    ...frameFns(chart, device),
    zoomRange: () => chart.getZoomRange(),
    dispose() {
      chart.dispose()
      container.remove()
      device.destroy()
    },
  }
}
