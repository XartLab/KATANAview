// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartGPUInstance, ChartGPUOptions } from '@chartgpu/chartgpu'
import * as vega from 'vega'
import type { Row } from '../tables'
import { plotConfig, readTokens, type ReadToken } from '../vega/plot-theme'
import { createTooltip } from '../vega/plot-tooltip'
import { groupRows, type Field, type Group, type ScatterPlan } from './scatter-plan'

// ChartGPU（WebGPU，MIT，https://github.com/ChartGPU/ChartGPU ，npm @chartgpu/chartgpu 0.4.0）画一张散点（#1900）。
// 与 React 无关：PlotView 旁边的 ScatterGpuView 只管挂载；这里管选项、数据、悬停与卸载。
// - 选项由 scatterOptions 纯函数算出（测试与基准脚本直接用它）。
// - 主题颜色照 plot-theme.ts 读 CSS 变量，换主题由上层重建。
// - 悬停提示不用 ChartGPU 自带的，用 Vega 版同一件（plot-tooltip.ts 的 .k-tip），行内容也一样（品种与数值）。
// - 数据按色字段分成几个系列，一次 setOption / create 灌入；不开降采样（sampling 'none'）：散点每个点都是一只品种，不能丢。

export type GpuTheme = {
  background: string
  text: string
  axis: string
  tick: string
  grid: string
  fontFamily: string
}

export function gpuTheme(element: Element): { theme: GpuTheme; read: ReadToken; font: string; mono: string } {
  const { read, font, mono } = readTokens(element)
  return {
    read,
    font,
    mono,
    theme: {
      background: read('--bg-300'),
      text: read('--chart-axis'),
      axis: read('--line-100'),
      tick: read('--line-100'),
      grid: read('--chart-grid'),
      fontFamily: mono,
    },
  }
}

/** 色字段每一组用哪个颜色：规格写了 range 名（tone / soft / category / ramp …）取 config.range 里同名的，写了色数组直接用，没写取分类色。 */
export function groupColors(plan: ScatterPlan, groups: readonly Group[], read: ReadToken, font: string, mono: string) {
  const range = plotConfig(read, font, mono).range as Record<string, string[]>
  const palette = plan.color?.range
  const colors = typeof palette === 'string' ? range[palette] : palette
  const fallback = range.category
  const accent = read('--signal-orange')
  return groups.map((group, i) => {
    if (!plan.color) return accent
    const index = plan.color.domain ? plan.color.domain.indexOf(group.key) : i
    const list = colors ?? fallback
    return list[(index < 0 ? i : index) % list.length]
  })
}

// 数字格式用 Vega 的默认区域（d3-format）：跟 Vega 版的轴与提示逐字一样。vega-typings 没声明 defaultLocale，运行时有（2026-11-14 实测 vega 6.4.0 的导出）。
const numberLocale = (
  vega as unknown as { defaultLocale: () => { format: (specifier: string) => (n: number) => string } }
).defaultLocale
const formatter = (field: Field): ((value: number) => string) | undefined =>
  field.format ? numberLocale().format(field.format) : undefined

export function scatterOptions(
  plan: ScatterPlan,
  groups: readonly Group[],
  look: { theme: GpuTheme; colors: readonly string[] },
): ChartGPUOptions {
  const { theme, colors } = look
  const xFormat = formatter(plan.x)
  const yFormat = formatter(plan.y)
  return {
    theme: {
      backgroundColor: theme.background,
      textColor: theme.text,
      axisLineColor: theme.axis,
      axisTickColor: theme.tick,
      gridLineColor: theme.grid,
      colorPalette: [...colors],
      fontFamily: theme.fontFamily,
      fontSize: 10,
    },
    animation: false,
    legend: { show: false },
    // 自带提示关掉，悬停由 openScatterGpu 用 Vega 版那件提示接。
    tooltip: { show: false },
    grid: { left: 56, right: 16, top: 12, bottom: 40 },
    xAxis: {
      type: 'value',
      name: plan.x.title ?? plan.x.field,
      ...(xFormat && { tickFormatter: xFormat }),
    },
    yAxis: {
      type: 'value',
      name: plan.y.title ?? plan.y.field,
      ...(yFormat && { tickFormatter: yFormat }),
    },
    // 横向缩放与平移（滚轮、拖动）：大数据量的散点没有它就只能看个概貌。
    dataZoom: [{ type: 'inside', xAxisIndex: 0 }],
    series: groups.map((group, i) => ({
      type: 'scatter' as const,
      name: group.key,
      data: group.points,
      color: colors[i],
      symbolSize: plan.diameter,
      sampling: 'none' as const,
    })),
  }
}

const cell = (value: unknown, format: ((value: number) => string) | undefined) =>
  typeof value === 'number' && format ? format(value) : value

/** 提示里的内容：{ 标题: 已按 format 写好的值 }，跟 Vega-Lite 编译出的 tooltip 对象同一形状（plot-tooltip.ts 的 tooltipRows 认它）。 */
export function tooltipValue(plan: ScatterPlan, row: Row): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const item of plan.tooltip) out[item.title ?? item.field] = cell(row[item.field], formatter(item))
  return out
}

export type ScatterGpuHandle = {
  /** 换数据：整张重灌（setOption）。 */
  setRows: (rows: readonly Row[]) => void
  dispose: () => void
}

export async function openScatterGpu(options: {
  container: HTMLElement
  plan: ScatterPlan
  rows: readonly Row[]
}): Promise<ScatterGpuHandle> {
  const { container, plan } = options
  const { ChartGPU } = await import('@chartgpu/chartgpu')
  const look = gpuTheme(container)
  let groups = groupRows(plan, options.rows)
  const build = () => {
    const colors = groupColors(plan, groups, look.read, look.font, look.mono)
    return scatterOptions(plan, groups, { theme: look.theme, colors })
  }
  container.style.height = `${plan.height}px`
  const chart: ChartGPUInstance = await ChartGPU.create(container, build())
  const tooltip = createTooltip(container)
  const over = (payload: { seriesIndex: number | null; dataIndex: number | null; event: PointerEvent }) => {
    const row =
      payload.seriesIndex === null || payload.dataIndex === null
        ? undefined
        : groups[payload.seriesIndex]?.rows[payload.dataIndex]
    tooltip.handler(null, row ? payload.event : null, null, row ? tooltipValue(plan, row) : null)
  }
  const out = () => tooltip.handler(null, null, null, null)
  chart.on('mouseover', over)
  chart.on('mouseout', out)
  return {
    setRows(rows) {
      groups = groupRows(plan, rows)
      chart.setOption(build())
    },
    dispose() {
      chart.off('mouseover', over)
      chart.off('mouseout', out)
      tooltip.dispose()
      chart.dispose()
    },
  }
}
