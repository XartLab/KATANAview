// SPDX-License-Identifier: AGPL-3.0-only
import { changeset, type TooltipHandler, type View } from 'vega'
import type { Row } from '../tables'
import { DOT_PARAMS, type DotFactory, PERIOD } from './plot-dots'
import { compileSpec, createView } from './runtime'

// 一张 Plot 的生命周期（决策记录 0039）：编译 → 建 View → 灌数据 → 改参数 → 改宽度。
// 与 React 无关，PlotView 只管挂载；测试用 renderer 'none' 跑数据流，断言场景图里的标记。

export const DEFAULT_HEIGHT = 240
const LAYOUTS = ['hconcat', 'vconcat', 'concat', 'facet', 'repeat']

export type PlotHandle = {
  view: View
  /** 规格没写数字宽度（用容器宽）时，宽度变了调它。 */
  fluid: boolean
  setData: (tables: Readonly<Record<string, readonly Row[]>>) => Promise<void>
  setParams: (params: Readonly<Record<string, unknown>>) => Promise<void>
  setWidth: (width: number) => Promise<void>
  finalize: () => void
}

/** 宽度没写数字的单图 / 图层：按容器宽度画，总尺寸含轴和边距（autosize fit），这样不会比面板宽。 */
export function sizedSpec(
  spec: Record<string, unknown>,
  width: number,
  height: number,
): { spec: Record<string, unknown>; fluid: boolean } {
  const fluid = !LAYOUTS.some((key) => key in spec) && (spec.width === undefined || spec.width === 'container')
  if (!fluid) return { spec, fluid }
  return {
    spec: {
      ...spec,
      width,
      height: typeof spec.height === 'number' ? spec.height : height,
      autosize: { type: 'fit', contains: 'padding' },
    },
    fluid,
  }
}

export function openPlot(options: {
  spec: Record<string, unknown>
  config: object
  renderer: 'none' | 'canvas'
  container?: HTMLElement | null
  width: number
  height?: number
  tooltip?: TooltipHandler
  /** 点阵纹理的工厂（plot-dots.ts）；不给就没有纹理。 */
  dots?: DotFactory
}): PlotHandle {
  const { spec, fluid } = sizedSpec(options.spec, options.width, options.height ?? DEFAULT_HEIGHT)
  const params = [...(Array.isArray(spec.params) ? spec.params : []), ...DOT_PARAMS]
  const view = createView(compileSpec({ ...spec, params, config: options.config }), options.renderer, {
    tooltip: options.tooltip,
  })
  if (options.container) view.initialize(options.container)
  // 纹理按图高对齐基线：高度要等布局算完才知道，所以每次跑完看一眼，变了就换一套纹理再跑一次。
  let phase = -1
  const retile = async () => {
    if (!options.dots) return
    const next = Math.round(Number(view.signal('height'))) % PERIOD
    if (next === phase) return
    phase = next
    for (const [name, value] of Object.entries(options.dots(next))) view.signal(name, value)
    await view.runAsync()
  }
  void retile()
  return {
    view,
    fluid,
    async setData(tables) {
      for (const [name, rows] of Object.entries(tables)) {
        // 规格里没用到的名字（Plot 的 data 多给了）编译后不存在，跳过。
        try {
          view.data(name)
        } catch {
          continue
        }
        // 行要复制一份：Vega 会往行上写内部标记。
        view.change(
          name,
          changeset()
            .remove(() => true)
            .insert(rows.map((row) => ({ ...row }))),
        )
      }
      await view.runAsync()
      await retile()
    },
    async setParams(params) {
      for (const [name, value] of Object.entries(params)) {
        try {
          view.signal(name, value)
        } catch {
          /* 规格里没声明这个参数：跳过 */
        }
      }
      await view.runAsync()
    },
    async setWidth(width) {
      view.width(width)
      await view.runAsync()
      await retile()
    },
    finalize: () => view.finalize(),
  }
}
